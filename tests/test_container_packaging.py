#!/usr/bin/env python3
"""
Container packaging & external-volume persistence tests for Aibo:
  1. Verifies server.py + aibo_ops.py run cleanly against an empty external AIBO_DATA_DIR
     and AIBO_BRIDGE_DIR (simulating a fresh Docker /data volume mount) without touching APP_DIR/data.
  2. Verifies .dockerignore includes every required runtime asset (backend, frontend, meta,
     prompts, bundled seeds, wiki docs) while excluding screenshots, backups, live DBs, tests,
     and .git, keeping the build-context payload under 8 MB.
  3. Verifies Dockerfile compactness and OCI hygiene contracts (python:3.13-alpine, non-root USER,
     VOLUME /data, HEALTHCHECK, STOPSIGNAL SIGTERM, zero pip installs).
"""

from __future__ import annotations

import fnmatch
import json
import os
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from pathlib import Path
from typing import Any

APP_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(APP_DIR))

import server  # noqa: E402

NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _parse_dockerignore_rules(path: Path) -> list[tuple[bool, str]]:
    rules: list[tuple[bool, str]] = []
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        is_neg = line.startswith("!")
        pat = line[1:] if is_neg else line
        rules.append((is_neg, pat))
    return rules


def _is_included_by_dockerignore(rel_posix: str, rules: list[tuple[bool, str]]) -> bool:
    ignored = False
    for is_neg, pat in rules:
        clean_pat = pat.rstrip("/")
        matched = False
        if pat.endswith("/*"):
            prefix = pat[:-2]
            matched = rel_posix.startswith(prefix + "/")
        elif pat.endswith("/"):
            matched = rel_posix == clean_pat or rel_posix.startswith(clean_pat + "/")
        elif "**/" in pat:
            tail = pat.split("**/", 1)[1]
            parts = rel_posix.split("/")
            matched = any(fnmatch.fnmatch(seg, tail) for seg in parts) or fnmatch.fnmatch(rel_posix, tail)
        else:
            matched = fnmatch.fnmatch(rel_posix, pat)
        if matched:
            ignored = not is_neg
    return not ignored


class TestContainerPackaging(unittest.TestCase):
    def test_01_external_volume_boot_seed_ops_and_graceful_shutdown(self) -> None:
        port = _pick_free_port()
        with tempfile.TemporaryDirectory() as tmpdir:
            vol_dir = Path(tmpdir) / "vol_data"
            bridge_dir = vol_dir / "research_bridge"
            vol_dir.mkdir(parents=True, exist_ok=True)

            env = {
                **os.environ,
                "AIBO_HOST": "127.0.0.1",
                "AIBO_PORT": str(port),
                "AIBO_DATA_DIR": str(vol_dir),
                "AIBO_BRIDGE_DIR": str(bridge_dir),
                "VOS_QUIET_LOGS": "1",
            }
            proc = subprocess.Popen(
                [sys.executable, str(APP_DIR / "server.py")],
                cwd=str(APP_DIR),
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            try:
                base = f"http://127.0.0.1:{port}"
                ready_obj: dict[str, Any] = {}
                deadline = time.monotonic() + 10.0
                while time.monotonic() < deadline:
                    try:
                        with NO_PROXY_OPENER.open(f"{base}/api/ready", timeout=1.5) as resp:
                            if resp.status == 200:
                                ready_obj = json.loads(resp.read().decode("utf-8"))
                                break
                    except Exception:
                        time.sleep(0.15)
                self.assertTrue(ready_obj.get("ready"), f"Server failed to become ready on empty volume: {ready_obj}")

                # Verify static UI and API health
                with NO_PROXY_OPENER.open(f"{base}/", timeout=5) as r_idx:
                    self.assertEqual(r_idx.status, 200)
                    self.assertIn(b"Aibo", r_idx.read())
                with NO_PROXY_OPENER.open(f"{base}/api/health", timeout=5) as r_hlth:
                    hlth = json.loads(r_hlth.read().decode("utf-8"))
                    self.assertEqual(hlth["version"], server.APP_VERSION)

                # Seed sample data into the external volume and confirm persistence is isolated there
                req_seed = urllib.request.Request(
                    f"{base}/api/decision/seed-sample",
                    data=b"{}",
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with NO_PROXY_OPENER.open(req_seed, timeout=10) as r_seed:
                    self.assertEqual(r_seed.status, 200)

                self.assertTrue((vol_dir / "aibo.db").is_file(), "SQLite DB must be created inside AIBO_DATA_DIR")
                self.assertTrue((vol_dir / "aibo_snapshot.json").is_file(), "Snapshot must be written inside AIBO_DATA_DIR")

                # Run aibo_ops doctor against the external volume
                doc_proc = subprocess.run(
                    [sys.executable, str(APP_DIR / "scripts" / "aibo_ops.py"), "doctor", "--skip-http", "--json"],
                    cwd=str(APP_DIR),
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=15,
                    check=False,
                )
                self.assertEqual(doc_proc.returncode, 0, f"aibo_ops doctor failed: {doc_proc.stderr or doc_proc.stdout}")
                doc_out = json.loads(doc_proc.stdout)
                self.assertEqual(doc_out["status"], "healthy")
            finally:
                proc.send_signal(signal.SIGTERM)
                try:
                    rc = proc.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    rc = proc.wait(timeout=5)
                if proc.stdout:
                    proc.stdout.close()
                if proc.stderr:
                    proc.stderr.close()
            self.assertEqual(rc, 0, f"Expected clean SIGTERM exit 0, got {rc}")

    def test_02_dockerignore_completeness_and_compact_payload(self) -> None:
        ignore_path = APP_DIR / ".dockerignore"
        self.assertTrue(ignore_path.is_file())
        rules = _parse_dockerignore_rules(ignore_path)

        must_include = [
            "server.py",
            "db.py",
            "meta_loader.py",
            "domain_service.py",
            "cache_store.py",
            "gemini_bridge.py",
            "gemma_preprocessor.py",
            "prompt_templates.py",
            "research_queue.py",
            "index.html",
            "style.css",
            "styles/tokens.css",
            "favicon.svg",
            "assets/aibo_logo.svg",
            "icons.js",
            "engine.js",
            "app.js",
            "meta/capabilities.json",
            "meta/rubric.json",
            "data/seed_data.json",
            "data/sample_decision_seed.json",
            "scripts/aibo_ops.py",
            "scripts/aibo_mcp.py",
            "research/gap_planner.py",
            "research/research_cursor.json",
            "WIKI.md",
            "docs/OPERATIONS_AND_DEPLOYMENT.md",
        ]
        for rel in must_include:
            self.assertTrue(_is_included_by_dockerignore(rel, rules), f"Required runtime file excluded by .dockerignore: {rel}")

        must_exclude = [
            "docs/screenshots/01_overview.png",
            "data/backups/aibo_20261210_000000.db",
            "data/aibo.db",
            "data/aibo.db-wal",
            "tests/test_container_packaging.py",
            ".git/HEAD",
            "__pycache__/server.cpython-313.pyc",
        ]
        for rel in must_exclude:
            self.assertFalse(_is_included_by_dockerignore(rel, rules), f"Non-runtime bloat included by .dockerignore: {rel}")

        # Measure actual build-context byte size for files on disk
        total_bytes = 0
        included_count = 0
        for p in APP_DIR.rglob("*"):
            if not p.is_file():
                continue
            rel = p.relative_to(APP_DIR).as_posix()
            if rel.startswith(".git/"):
                continue
            if _is_included_by_dockerignore(rel, rules):
                total_bytes += p.stat().st_size
                included_count += 1

        self.assertGreaterEqual(included_count, 40)
        self.assertLess(total_bytes, 8 * 1024 * 1024, f"Docker build context should stay < 8 MB, got {total_bytes} bytes")

    def test_03_dockerfile_and_compose_contracts(self) -> None:
        df = (APP_DIR / "Dockerfile").read_text(encoding="utf-8")
        self.assertIn("FROM python:3.13-alpine", df)
        self.assertIn("USER 10001:10001", df)
        self.assertIn('VOLUME ["/data"]', df)
        self.assertIn("HEALTHCHECK", df)
        self.assertIn("STOPSIGNAL SIGTERM", df)
        self.assertIn("AIBO_DATA_DIR=/data", df)
        self.assertNotIn("pip install", df.lower())

        dc = (APP_DIR / "docker-compose.yml").read_text(encoding="utf-8")
        self.assertIn("aibo_data:/data", dc)
        self.assertIn("127.0.0.1:8790:8790", dc)
        self.assertIn("AIBO_DATA_DIR", dc)


if __name__ == "__main__":
    unittest.main()
