#!/usr/bin/env python3
"""
Release Hardening, Server Caching/Security, Bug-Fix & Live Site Operations (LSO) Tests.

Verifies in isolated temporary workspaces:
  1. Fixed production endpoints: PUT /api/state (savedAt), GET /api/entities?role=...,
     DELETE /api/ideas/<id>, ServerCache SWR HIT/MISS/invalidation + gzip + 304.
  2. Live Ollama Gemma pre-processor path (local_hygiene.chat_json signature & llmReady).
  3. Security & deployment hardening: static allowlist blocks DB/source/.git, security
     headers, ETag/304/gzip on static assets, 413 on oversized body, GET /api/ready.
  4. Live Site Operations (scripts/aibo_ops.py):
     - doctor healthy vs degraded vs critical detection
     - recover from corrupted/truncated SQLite DB via newest verified backup
     - recover from corrupted SQLite DB via aibo_snapshot.json when no backups exist
     - recover expired leases, stale workers, drifted outbox, corrupt cursor, stale lock
     - restore --from backup, queue-repair --retry-failed-inbox, db-maintain, bundle
"""

from __future__ import annotations

import datetime as dt
import gzip
import http.server
import json
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

TESTS_DIR = Path(__file__).resolve().parent
APP_DIR = TESTS_DIR.parent
for p in (APP_DIR, APP_DIR / "research", APP_DIR / "scripts"):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

import aibo_ops  # noqa: E402
import db  # noqa: E402
import domain_service  # noqa: E402
import gemma_preprocessor  # noqa: E402
import ingest_research  # noqa: E402
import research_queue  # noqa: E402
import server  # noqa: E402

NO_PROXY = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _req(
    url: str,
    *,
    method: str = "GET",
    body: Any = None,
    headers: dict[str, str] | None = None,
) -> tuple[int, dict[str, str], bytes]:
    hdrs = dict(headers or {})
    data = None
    if body is not None:
        if isinstance(body, (bytes, bytearray)):
            data = bytes(body)
        else:
            data = json.dumps(body).encode("utf-8")
            hdrs.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with NO_PROXY.open(req, timeout=8) as resp:
            return resp.status, {k.lower(): v for k, v in resp.headers.items()}, resp.read()
    except urllib.error.HTTPError as exc:
        raw = exc.read()
        hdr = {k.lower(): v for k, v in exc.headers.items()}
        exc.close()
        return exc.code, hdr, raw


class TestOpsAndReleaseHardening(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_dir = Path(self._tmp.name)
        self._orig_db = (db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR)
        self._orig_rq = (research_queue.BRIDGE_DIR, research_queue.OUTBOX_DIR)
        self._orig_in = ingest_research.DEFAULT_INBOX_DIR
        self._orig_cur = aibo_ops.CURSOR_PATH
        self._orig_hyg = server.HYGIENE_REPORT_PATH

        db.DATA_DIR = self.tmp_dir / "data"
        db.DB_PATH = db.DATA_DIR / "aibo.db"
        db.SNAPSHOT_PATH = db.DATA_DIR / "aibo_snapshot.json"
        db.BACKUPS_DIR = db.DATA_DIR / "backups"
        research_queue.BRIDGE_DIR = self.tmp_dir / "research_bridge"
        research_queue.OUTBOX_DIR = research_queue.BRIDGE_DIR / "outbox"
        ingest_research.DEFAULT_INBOX_DIR = research_queue.BRIDGE_DIR / "inbox"
        aibo_ops.CURSOR_PATH = self.tmp_dir / "research" / "research_cursor.json"
        server.HYGIENE_REPORT_PATH = db.DATA_DIR / "hygiene_report.json"

        aibo_ops.CURSOR_PATH.parent.mkdir(parents=True, exist_ok=True)
        aibo_ops.CURSOR_PATH.write_text(
            json.dumps({"version": 1, "runCount": 0, "completedCells": []}),
            encoding="utf-8",
        )
        db.reset_init_cache()
        server.SERVER_CACHE.invalidate_all("test_setup")
        db.init_db()

    def tearDown(self) -> None:
        db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR = self._orig_db
        research_queue.BRIDGE_DIR, research_queue.OUTBOX_DIR = self._orig_rq
        ingest_research.DEFAULT_INBOX_DIR = self._orig_in
        aibo_ops.CURSOR_PATH = self._orig_cur
        server.HYGIENE_REPORT_PATH = self._orig_hyg
        db.reset_init_cache()
        server.SERVER_CACHE.invalidate_all("test_teardown")
        self._tmp.cleanup()

    def _start_server(self) -> tuple[server.ReusableThreadingHTTPServer, str]:
        srv = server.ReusableThreadingHTTPServer(("127.0.0.1", 0), server.AiboHTTPHandler)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        return srv, f"http://127.0.0.1:{port}"

    def test_01_fixed_endpoints_cache_gzip_security_and_readiness(self) -> None:
        domain_service.seed_sample_dataset(actor="founder")
        srv, base = self._start_server()
        try:
            # 1. Health & Readiness probes
            code, hdrs, raw = _req(f"{base}/api/health")
            self.assertEqual(code, 200)
            h_data = json.loads(raw.decode("utf-8"))
            self.assertTrue(h_data["ok"])
            self.assertIn("uptimeSec", h_data)
            self.assertIn("pid", h_data)
            self.assertIn("cache", h_data)
            self.assertEqual(hdrs.get("x-content-type-options"), "nosniff")
            self.assertEqual(hdrs.get("x-frame-options"), "SAMEORIGIN")

            r_code, _, r_raw = _req(f"{base}/api/ready")
            self.assertEqual(r_code, 200)
            self.assertTrue(json.loads(r_raw.decode("utf-8"))["ready"])

            # 2. ServerCache MISS -> HIT + gzip + 304 + invalidation on write & manual refresh
            c1, h1, b1 = _req(f"{base}/api/state", headers={"Accept-Encoding": "gzip"})
            self.assertEqual(c1, 200)
            self.assertEqual(h1.get("x-aibo-cache"), "MISS")
            self.assertEqual(h1.get("content-encoding"), "gzip")
            st1 = json.loads(gzip.decompress(b1).decode("utf-8"))
            self.assertTrue(st1["ok"])
            etag1 = h1.get("etag")
            self.assertIsNotNone(etag1)
            assert etag1 is not None

            c2, h2, _ = _req(f"{base}/api/state", headers={"Accept-Encoding": "gzip"})
            self.assertEqual(c2, 200)
            self.assertEqual(h2.get("x-aibo-cache"), "HIT")

            c304, _, b304 = _req(f"{base}/api/state", headers={"If-None-Match": etag1})
            self.assertEqual(c304, 304)
            self.assertEqual(b304, b"")

            ref_code, _, _ = _req(f"{base}/api/cache/refresh", method="POST", body={})
            self.assertEqual(ref_code, 200)
            c3, h3, _ = _req(f"{base}/api/state")
            self.assertEqual(c3, 200)
            self.assertEqual(h3.get("x-aibo-cache"), "MISS")

            # 3. PUT /api/state returns savedAt (fixes app.js live persistence)
            put_code, _, put_raw = _req(f"{base}/api/state", method="PUT", body=st1["state"])
            self.assertEqual(put_code, 200)
            put_out = json.loads(put_raw.decode("utf-8"))
            self.assertTrue(put_out["ok"])
            self.assertTrue(put_out.get("savedAt"))

            # 4. GET /api/entities & ?role=Buyer filter (fixes TypeError crash)
            db.upsert_entity({"id": "ent-buyer-1", "name": "Acme Clinic", "role": "Buyer"})
            db.upsert_entity({"id": "ent-sup-1", "name": "Widget Co", "role": "Supplier"})
            ec, _, eraw = _req(f"{base}/api/entities?role=Buyer")
            self.assertEqual(ec, 200)
            ents = json.loads(eraw.decode("utf-8"))["entities"]
            self.assertTrue(len(ents) >= 1)
            self.assertTrue(all(e["role"] == "Buyer" for e in ents))
            self.assertTrue(any(e["id"] == "ent-buyer-1" for e in ents))
            self.assertFalse(any(e["id"] == "ent-sup-1" for e in ents))

            # 5. DELETE /api/ideas/<id> (fixes missing db.delete_idea crash)
            first_id = st1["state"]["candidates"][0]["id"]
            dc1, _, draw1 = _req(f"{base}/api/ideas/{first_id}", method="DELETE")
            self.assertEqual(dc1, 200)
            self.assertTrue(json.loads(draw1.decode("utf-8"))["ok"])
            dc2, _, _ = _req(f"{base}/api/ideas/{first_id}", method="DELETE")
            self.assertEqual(dc2, 404)

            # 6. Static allowlist blocks sensitive files (DB, Python source, .git)
            for forbidden in ("/data/aibo.db", "/server.py", "/.git/HEAD", "/scripts/aibo_ops.py", "/../server.py"):
                fc, _, _ = _req(f"{base}{forbidden}")
                self.assertEqual(fc, 404, f"Sensitive path {forbidden} must return 404, got {fc}")

            # 7. Allowed static assets return ETag, no-cache (not no-store), gzip, and 304
            sc, sh, sb = _req(f"{base}/app.js", headers={"Accept-Encoding": "gzip"})
            self.assertEqual(sc, 200)
            self.assertEqual(sh.get("cache-control"), "no-cache")
            self.assertEqual(sh.get("content-encoding"), "gzip")
            self.assertTrue(sh.get("etag"))
            self.assertGreater(len(gzip.decompress(sb)), 10000)

            sc304, _, _ = _req(f"{base}/app.js", headers={"If-None-Match": sh["etag"]})
            self.assertEqual(sc304, 304)

            # 8. Oversized request body returns 413 Payload Too Large
            orig_max = server.MAX_REQUEST_BODY_BYTES
            server.MAX_REQUEST_BODY_BYTES = 128
            try:
                oc, _, _ = _req(f"{base}/api/thoughts", method="POST", body={"title": "x" * 300})
                self.assertEqual(oc, 413)
            finally:
                server.MAX_REQUEST_BODY_BYTES = orig_max
        finally:
            srv.shutdown()
            srv.server_close()

    def test_02_gemma_preprocessor_live_ollama_chat_json_path(self) -> None:
        domain_service.seed_sample_dataset(actor="founder")

        class _MockOllama(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:
                pass

            def do_GET(self) -> None:
                if self.path == "/api/tags":
                    payload = json.dumps({
                        "models": [
                            {"name": "embeddinggemma:300m-qat-q8_0", "size": 400_000_000},
                            {"name": "gemma4:e4b", "size": 4_000_000_000},
                        ]
                    }).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                    return
                self.send_response(404)
                self.end_headers()

            def do_POST(self) -> None:
                n = int(self.headers.get("Content-Length") or 0)
                _ = self.rfile.read(n)
                if self.path == "/api/chat":
                    reply = {
                        "message": {
                            "content": json.dumps({
                                "claims": [
                                    {
                                        "claim": "VP Engineering signed a $500 pilot invoice for SOC2 drift monitoring.",
                                        "belief_id": "new_belief",
                                        "commitment_strength": "Cash",
                                        "stance": "supports",
                                        "category": "pricing",
                                        "rationale": "Signed pilot invoice is a Cash commitment.",
                                    }
                                ]
                            })
                        }
                    }
                    raw = json.dumps(reply).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)
                    return
                self.send_response(404)
                self.end_headers()

        ollama = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _MockOllama)
        o_port = ollama.server_address[1]
        th = threading.Thread(target=ollama.serve_forever, daemon=True)
        th.start()
        try:
            out = gemma_preprocessor.preprocess_raw_notes(
                "VP Engineering signed a $500 pilot invoice.",
                opportunity_id="opp-soc2-drift",
                ollama_url=f"http://127.0.0.1:{o_port}",
                memory_profile="compact_16gb",
            )
            self.assertTrue(out["ok"])
            self.assertEqual(out["engine"], "local_gemma")
            self.assertEqual(out["items"][0]["commitment_strength"], "Cash")
        finally:
            ollama.shutdown()
            ollama.server_close()

    def test_03_ops_doctor_and_recover_corrupt_db_from_backup_and_snapshot(self) -> None:
        domain_service.seed_sample_dataset(actor="founder")
        orig_count = db.get_stats()["ideasCount"]
        self.assertGreater(orig_count, 0)
        db.backup_db()

        # Healthy baseline
        doc0 = aibo_ops.run_doctor(skip_http=True)
        self.assertTrue(doc0["ok"], f"Expected healthy doctor, got {doc0}")
        self.assertEqual(doc0["exitCode"], 0)

        # Scenario A: Corrupt/truncate aibo.db -> recover automatically from newest verified backup
        db.DB_PATH.write_bytes(b"NOT A VALID SQLITE DATABASE HEADER CORRUPT")
        doc_bad = aibo_ops.run_doctor(skip_http=True)
        self.assertEqual(doc_bad["status"], "critical")
        self.assertEqual(doc_bad["exitCode"], 2)

        rec_a = aibo_ops.run_recover()
        self.assertTrue(rec_a["ok"])
        self.assertGreater(len(rec_a["quarantined"]), 0)
        self.assertEqual(db.get_stats()["ideasCount"], orig_count)
        self.assertEqual(rec_a["postDoctor"]["status"], "healthy")

        # Scenario B: Corrupt aibo.db AND remove all backups -> recover from aibo_snapshot.json
        for b in db.BACKUPS_DIR.glob("aibo_*.db"):
            b.unlink()
        db.DB_PATH.write_bytes(b"CORRUPT AGAIN NO BACKUPS")
        rec_b = aibo_ops.run_recover()
        self.assertTrue(rec_b["ok"])
        self.assertEqual(db.get_stats()["ideasCount"], orig_count)
        self.assertEqual(rec_b["postDoctor"]["status"], "healthy")

    def test_04_ops_recover_leases_workers_outbox_cursor_lock_and_inbox_replay(self) -> None:
        domain_service.seed_sample_dataset(actor="founder")

        # Enqueue a job and force its lease into the past
        enq = research_queue.enqueue_job(
            job_type="custom",
            opportunity_id="opp-soc2-drift",
            custom_brief="Verify buyer objections",
            target_runner="antigravity",
        )
        jid = enq["job"]["id"]
        past = (dt.datetime.now(dt.UTC) - dt.timedelta(hours=2)).isoformat(timespec="seconds")
        with db.get_connection() as conn:
            conn.execute(
                "UPDATE research_jobs SET status='running', lease_token='tok-stale', lease_expires_at=?, attempts=1 WHERE id=?",
                (past, jid),
            )
            conn.execute(
                """INSERT OR REPLACE INTO worker_heartbeats
                   (worker_id, runner_type, actor, status, current_job_id, jobs_completed, jobs_failed, last_error, meta_json, last_seen_at)
                   VALUES ('stale-w', 'agy_cli', 'antigravity', 'running', 'job-nonexistent', 0, 0, '', '{}', ?)""",
                (past,),
            )
            conn.commit()

        # Inject orphan outbox file, corrupt research_cursor.json, and stale unlocked lockfile
        orphan_md = research_queue.OUTBOX_DIR / "done" / "job-deadbeef12__orphan.md"
        orphan_md.parent.mkdir(parents=True, exist_ok=True)
        orphan_md.write_text("# orphan\n", encoding="utf-8")
        aibo_ops.CURSOR_PATH.write_text("{broken json", encoding="utf-8")
        lock_p = db.DATA_DIR / ".research_worker.lock"
        lock_p.write_text("stale", encoding="utf-8")

        doc_deg = aibo_ops.run_doctor(skip_http=True)
        self.assertEqual(doc_deg["status"], "degraded")
        self.assertGreaterEqual(len(doc_deg["warnings"]), 4)

        rec = aibo_ops.run_recover()
        self.assertTrue(rec["ok"])
        self.assertEqual(rec["postDoctor"]["status"], "healthy")
        self.assertFalse(orphan_md.exists())
        self.assertFalse(lock_p.exists())
        job_after_rec = db.get_research_job(jid)
        assert job_after_rec is not None
        self.assertEqual(job_after_rec["status"], "queued")
        self.assertEqual(db.list_worker_heartbeats()[0]["status"], "idle")

        # Point-in-time restore, db-maintain, and incident bundle
        maint = aibo_ops.run_db_maintain(vacuum=True, keep_backups=5)
        self.assertTrue(maint["ok"])
        self.assertTrue(maint["integrityOk"])

        rest = aibo_ops.run_restore(source="latest-backup")
        self.assertTrue(rest["ok"])

        bun = aibo_ops.export_incident_bundle(skip_http=True)
        self.assertTrue(bun["ok"])
        self.assertTrue(Path(bun["bundlePath"]).is_file())

        # Queue repair: replay a fixed drop from inbox/failed/
        failed_dir = ingest_research.DEFAULT_INBOX_DIR / "failed"
        failed_dir.mkdir(parents=True, exist_ok=True)
        drop_payload = {
            "schema_version": "1.2",
            "job_id": jid,
            "target_opportunity_id": "opp-soc2-drift",
            "mode": "custom",
            "summary": "Replayed finding.",
            "evidence_atoms": [
                {
                    "opportunity_id": "opp-soc2-drift",
                    "claim": "SOC2 buyers require read-only AWS IAM roles.",
                    "category": "feasibility",
                    "confidence": "Assumed",
                    "risk_weight": 3,
                    "evidence_mode": "desk",
                }
            ],
        }
        (failed_dir / "retry_drop.json").write_text(json.dumps(drop_payload), encoding="utf-8")
        qr = aibo_ops.run_queue_repair(retry_failed_inbox=True, sync_outbox=True)
        self.assertTrue(qr["ok"])
        self.assertEqual(qr["inboxReplay"]["processedCount"], 1, f"Unexpected inboxReplay: {qr['inboxReplay']}")
        job_after_replay = db.get_research_job(jid)
        assert job_after_replay is not None
        self.assertEqual(job_after_replay["status"], "completed")


if __name__ == "__main__":
    unittest.main()
