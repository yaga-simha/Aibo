#!/usr/bin/env python3
"""
Release-quality & coverage tests for Aibo v1.1.0:
  - ServerCache (cache_store.py): cold MISS, warm HIT, SWR background refresh,
    multi-thread single-flight coalescing, db_scope isolation, force_refresh, invalidate_all, status().
  - MCP protocol negotiation (2024-11-05 .. 2026-07-28 + fallback), server/discover RPC,
    and Streamable HTTP POST /mcp dynamic MCP-Protocol-Version header echoing + 202 notification.
  - Gemma 4 2026 catalog & memory-profile selection (zero legacy gemma2 recommendations).
  - research/gap_planner.py and scripts/reindex_all.py on isolated temp SQLite DB.
  - Unified version coherence across pyproject.toml, server.py, aibo_mcp.py, and meta/capabilities.json.
  - Strict zero-warning verification (ResourceWarning / DeprecationWarning) across DB & LSO primitives.
"""

from __future__ import annotations

import gc
import http.server
import json
import sys
import tempfile
import threading
import time
import tomllib
import unittest
import urllib.request
import warnings
from pathlib import Path
from typing import Any

APP_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(APP_DIR))
sys.path.insert(0, str(APP_DIR / "research"))
sys.path.insert(0, str(APP_DIR / "scripts"))

import aibo_mcp  # noqa: E402
import aibo_ops  # noqa: E402
import cache_store  # noqa: E402
import db  # noqa: E402
import domain_service  # noqa: E402
import gap_planner  # noqa: E402
import ingest_research  # noqa: E402
import local_hygiene  # noqa: E402
import reindex_all  # noqa: E402
import research_queue  # noqa: E402
import server  # noqa: E402

NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class TestReleaseQualityAndCoverage(unittest.TestCase):
    def setUp(self) -> None:
        self._orig_paths = (db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR)
        self._orig_outbox = research_queue.OUTBOX_DIR
        self._orig_inbox = ingest_research.DEFAULT_INBOX_DIR
        self._tmpdir = tempfile.TemporaryDirectory()
        self.tmp_path = Path(self._tmpdir.name)
        db.DATA_DIR = self.tmp_path
        db.DB_PATH = self.tmp_path / "aibo.db"
        db.SNAPSHOT_PATH = self.tmp_path / "aibo_snapshot.json"
        db.BACKUPS_DIR = self.tmp_path / "backups"
        research_queue.OUTBOX_DIR = self.tmp_path / "outbox"
        ingest_research.DEFAULT_INBOX_DIR = self.tmp_path / "inbox"
        db.reset_init_cache()
        db.init_db()
        research_queue._ensure_outbox_dirs()

    def tearDown(self) -> None:
        db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR = self._orig_paths
        research_queue.OUTBOX_DIR = self._orig_outbox
        ingest_research.DEFAULT_INBOX_DIR = self._orig_inbox
        db.reset_init_cache()
        self._tmpdir.cleanup()

    def test_01_server_cache_swr_coalescing_scope_and_invalidation(self) -> None:
        cache = cache_store.ServerCache(ttl_seconds=60)
        calls = 0
        calls_lock = threading.Lock()
        sig_box = {"sig": "v1"}

        def _builder() -> dict[str, Any]:
            nonlocal calls
            time.sleep(0.05)
            with calls_lock:
                calls += 1
                n = calls
            return {"ok": True, "build": n}

        # 1. Single-flight coalescing across 8 concurrent threads on cold MISS
        results: list[tuple[cache_store.CacheEntry, str]] = []
        res_lock = threading.Lock()
        barrier = threading.Barrier(8)

        def _worker() -> None:
            barrier.wait()
            entry, st = cache.get_or_build(
                "state",
                _builder,
                db_scope="/tmp/db-a",
                sig_getter=lambda: sig_box["sig"],
            )
            with res_lock:
                results.append((entry, st))

        threads = [threading.Thread(target=_worker) for _ in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=5.0)

        self.assertEqual(len(results), 8)
        self.assertEqual(calls, 1, "Cold concurrent requests must coalesce to a single build")
        self.assertTrue(all(e.data["build"] == 1 for e, _ in results))

        # 2. Warm HIT does not invoke builder
        e_hit, st_hit = cache.get_or_build("state", _builder, db_scope="/tmp/db-a", sig_getter=lambda: sig_box["sig"])
        self.assertEqual(st_hit, "HIT")
        self.assertEqual(e_hit.data["build"], 1)
        self.assertEqual(calls, 1)

        # 3. Signature change triggers STALE-REVALIDATING immediately, then serves fresh data
        sig_box["sig"] = "v2"
        e_swr, st_swr = cache.get_or_build("state", _builder, db_scope="/tmp/db-a", sig_getter=lambda: sig_box["sig"])
        self.assertEqual(st_swr, "STALE-REVALIDATING")
        self.assertEqual(e_swr.data["build"], 1)
        time.sleep(0.18)
        e_fresh, st_fresh = cache.get_or_build("state", _builder, db_scope="/tmp/db-a", sig_getter=lambda: sig_box["sig"])
        self.assertEqual(st_fresh, "HIT")
        self.assertEqual(e_fresh.data["build"], 2)

        # 4. Different db_scope isolates cache immediately
        e_iso, st_iso = cache.get_or_build("state", _builder, db_scope="/tmp/db-b", sig_getter=lambda: sig_box["sig"])
        self.assertEqual(st_iso, "MISS")
        self.assertEqual(e_iso.data["build"], 3)

        # 5. force_refresh and invalidate_all
        e_ref, st_ref = cache.get_or_build(
            "state",
            _builder,
            force_refresh=True,
            db_scope="/tmp/db-b",
            sig_getter=lambda: sig_box["sig"],
        )
        self.assertEqual(st_ref, "REFRESHED")
        self.assertEqual(e_ref.data["build"], 4)

        status_snap = cache.status("/tmp/db-b")
        self.assertIn("state", status_snap["entries"])
        cache.invalidate_all(reason="unit_test")
        self.assertEqual(cache.status("/tmp/db-b")["entries"], {})

    def test_02_mcp_protocol_negotiation_discover_and_http_headers(self) -> None:
        bridge = aibo_mcp.VentureOSBridge(use_http=False, default_actor="antigravity")

        for ver in ("2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25", "2026-07-28"):
            resp = aibo_mcp.handle_rpc_message(
                {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": ver}},
                bridge,
            )
            assert resp is not None
            self.assertEqual(resp["result"]["protocolVersion"], ver)
            self.assertEqual(resp["result"]["serverInfo"]["version"], aibo_mcp.SERVER_VERSION)

        # Unsupported version falls back to latest PROTOCOL_VERSION
        resp_fb = aibo_mcp.handle_rpc_message(
            {"jsonrpc": "2.0", "id": 2, "method": "initialize", "params": {"protocolVersion": "1999-01-01"}},
            bridge,
        )
        assert resp_fb is not None
        self.assertEqual(resp_fb["result"]["protocolVersion"], aibo_mcp.PROTOCOL_VERSION)

        # MCP 2026-07-28 server/discover RPC
        disc = aibo_mcp.handle_rpc_message({"jsonrpc": "2.0", "id": 3, "method": "server/discover"}, bridge)
        assert disc is not None
        self.assertEqual(disc["result"]["protocolVersion"], "2026-07-28")
        self.assertIn("2026-07-28", disc["result"]["supportedProtocolVersions"])
        self.assertEqual(len(disc["result"]["tools"]), 32)
        disc_tool_names = {t["name"] for t in disc["result"]["tools"]}
        for tname in (
            "aibo_synthesize_reverse_circuits",
            "aibo_simulate_cash_cycle",
            "aibo_get_portfolio_leverage_and_salvage",
            "aibo_simulate_node_shock",
            "aibo_plan_portfolio_sequence",
            "aibo_log_circuit_actuals_and_variance",
        ):
            self.assertIn(tname, disc_tool_names)

        # HTTP POST /mcp dynamic MCP-Protocol-Version header echoing + 202 notification
        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), server.AiboHTTPHandler)
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
        try:
            req_init = urllib.request.Request(
                f"http://127.0.0.1:{port}/mcp",
                data=json.dumps(
                    {"jsonrpc": "2.0", "id": 10, "method": "initialize", "params": {"protocolVersion": "2025-11-25"}}
                ).encode(),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with NO_PROXY_OPENER.open(req_init, timeout=5) as r1:
                self.assertEqual(r1.status, 200)
                self.assertEqual(r1.headers.get("MCP-Protocol-Version"), "2025-11-25")

            req_notif = urllib.request.Request(
                f"http://127.0.0.1:{port}/mcp",
                data=json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}).encode(),
                headers={"Content-Type": "application/json", "MCP-Protocol-Version": "2026-07-28"},
                method="POST",
            )
            with NO_PROXY_OPENER.open(req_notif, timeout=5) as r2:
                self.assertEqual(r2.status, 202)
                self.assertEqual(r2.headers.get("MCP-Protocol-Version"), "2026-07-28")

            # Verify Phase 3 read-only MCP tool over Streamable HTTP /mcp
            req_lev = urllib.request.Request(
                f"http://127.0.0.1:{port}/mcp",
                data=json.dumps({
                    "jsonrpc": "2.0",
                    "id": 11,
                    "method": "tools/call",
                    "params": {"name": "aibo_get_portfolio_leverage_and_salvage", "arguments": {}},
                }).encode(),
                headers={"Content-Type": "application/json", "MCP-Protocol-Version": "2026-07-28"},
                method="POST",
            )
            with NO_PROXY_OPENER.open(req_lev, timeout=5) as r3:
                self.assertEqual(r3.status, 200)
                rpc_lev = json.loads(r3.read().decode("utf-8"))
                payload_lev = json.loads(rpc_lev["result"]["content"][0]["text"])
                self.assertTrue(payload_lev["ok"])
                self.assertIn("agencies", payload_lev)
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_03_gemma4_catalog_and_profile_recommendations(self) -> None:
        cat = local_hygiene.RECOMMENDED_MODEL_CATALOG
        for profile_name in ("compact_16gb", "balanced_24gb", "full_32gb_plus"):
            llm_tags = [m["tag"] for m in cat[profile_name]["llm"]]
            self.assertTrue(any(tag.startswith("gemma4") for tag in llm_tags), f"{profile_name} must recommend Gemma 4")
            self.assertFalse(any(tag.startswith("gemma2") for tag in llm_tags), f"{profile_name} must not recommend legacy gemma2")

        self.assertEqual(cat["compact_16gb"]["llm"][0]["tag"], "gemma4:e4b")
        self.assertEqual(cat["balanced_24gb"]["llm"][0]["tag"], "gemma4:12b")
        self.assertEqual(cat["full_32gb_plus"]["llm"][0]["tag"], "gemma4:26b")

    def test_04_gap_planner_and_reindex_all_on_isolated_db(self) -> None:
        domain_service.seed_sample_dataset(actor="founder")
        plan = gap_planner.compute_6d_gap_plan(shards=2, count=4)
        self.assertTrue(plan["ok"])
        self.assertEqual(len(plan["workerShards"]), 2)
        self.assertGreaterEqual(len(plan["axes"]), 4)

        dry = reindex_all.reindex_all(dry_run=True)
        self.assertTrue(dry["ok"])
        self.assertTrue(dry["dryRun"])
        self.assertGreaterEqual(dry["reindexedIdeasCount"], 1)

        live = reindex_all.reindex_all(dry_run=False)
        self.assertTrue(live["ok"])
        self.assertFalse(live["dryRun"])
        self.assertEqual(live["reindexedIdeasCount"], dry["reindexedIdeasCount"])

    def test_05_version_coherence_and_zero_runtime_warnings(self) -> None:
        pyproj = tomllib.loads((APP_DIR / "pyproject.toml").read_text(encoding="utf-8"))
        caps = json.loads((APP_DIR / "meta" / "capabilities.json").read_text(encoding="utf-8"))
        expected_version = "1.1.0"
        self.assertEqual(pyproj["project"]["version"], expected_version)
        self.assertEqual(server.APP_VERSION, expected_version)
        self.assertEqual(aibo_mcp.SERVER_VERSION, expected_version)
        self.assertEqual(caps["version"], expected_version)

        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            tok = db.get_db_version_token()
            self.assertIn("token", tok)
            st = db.read_state_readonly()
            self.assertIsInstance(st, dict)
            aliases = db.get_merged_aliases_readonly()
            self.assertIsInstance(aliases, dict)
            doc = aibo_ops.run_doctor(skip_http=True)
            self.assertEqual(doc["status"], "healthy")
            gc.collect()

        self.assertEqual(
            caught,
            [],
            f"Expected zero runtime warnings, got: {[f'{w.category.__name__}: {w.message}' for w in caught]}",
        )


if __name__ == "__main__":
    unittest.main()
