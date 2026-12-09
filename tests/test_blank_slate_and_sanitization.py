#!/usr/bin/env python3
"""
Blank-Slate State & Personal-Data Sanitization Verification Tests.
Asserts that Aibo starts completely empty and contains ZERO personal,
regional, company, legacy project, or legacy currency references in any file or SQLite dump.
"""

from __future__ import annotations

import contextlib
import json
import re
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

TESTS_DIR = Path(__file__).resolve().parent
APP_DIR = TESTS_DIR.parent
sys.path.insert(0, str(APP_DIR))

import db  # noqa: E402
import meta_loader  # noqa: E402


def _b(*parts: str) -> str:
    return "".join(parts)


# Construct banned search tokens dynamically so this test file itself contains zero literal leaked terms.
BANNED_LITERAL_PATTERNS: list[str] = [
    r"\b" + _b("sim", "ha") + r"\b",
    _b("hyd", "-", "01"),
    _b("hyder", "abad"),
    _b("balan", "agar"),
    _b("jeedi", "metla"),
    _b("cherla", "pally"),
    _b("genome", " valley"),
    _b("benga", "luru"),
    r"\b" + _b("pu", "ne") + r"\b",
    _b("percep", "tyne"),
    _b("sky", "root"),
    _b("mech", "ta"),
    r"\b" + _b("sri", " sai") + r"\b",
    r"\b" + _b("ro", "bu") + r"\b",
    _b("eve", "lta"),
    _b("him", "tex"),
    _b("ind", "ia", "mart"),
    r"\b" + _b("na", "bl") + r"\b",
    _b("factory", " act"),
    _b("legal ", "metrology"),
    _b("pie", "zo"),
    _b("1,", "212"),
    r"\b" + _b("12", "12") + r"\b",
    _b("cube", "mars"),
    _b("my", "actuator"),
    _b("ex-", "microsoft"),
    _b("ex-", "amazon"),
    _b("ex-", "faang"),
    _b("cold ", "ambush"),
    _b("silent ", "abundance"),
    _b("zero-", "mob"),
    _b("oss-", "cad"),
    _b("free", "cad"),
    "\u20b9",
    r"(?:\b|_)" + _b("i", "n", "r") + r"\b",
    _b("rup", "ee"),
    _b("la", "kh"),
    _b("12", "l", "pa"),
    _b("12 ", "l", "pa"),
    _b("safe_", "12", "l", "pa"),
    _b("family_", "floor"),
    _b("capex_above_", "20l"),
    _b("en-", "in"),
    _b("1,", "344"),
    r"\b" + _b("13", "44") + r"\b",
    _b("1,", "326"),
    r"\b" + _b("13", "26") + r"\b",
    _b("rfq_", "kit"),
    _b("format", "I", "N", "R"),
    _b("format", "La", "khs"),
    _b("local_", "gemma4"),
]

# Standalone country & camelCase currency-suffix checks (avoids matching "minRawScore")
BANNED_CASE_SENSITIVE_PATTERNS: list[str] = [
    r"[a-z]" + _b("In", "r") + r"(?:\b|_)",
]
BANNED_COUNTRY_WORD = r"\b" + _b("ind", "ia") + r"\b"

TEXT_EXTENSIONS = {
    ".py", ".js", ".mjs", ".html", ".css", ".json", ".md", ".sh", ".command", ".txt", ".yml", ".yaml",
}


class BlankSlateAndSanitizationTests(unittest.TestCase):
    def test_01_seed_and_cursor_are_blank_slate(self) -> None:
        seed_json = json.loads((APP_DIR / "data" / "seed_data.json").read_text(encoding="utf-8"))
        for list_key in ("candidates", "entities", "ecosystemEntities", "buyers", "experiments", "ledger", "ideaNotes", "beliefUpdates", "resources", "weeklyRetros"):
            self.assertEqual(seed_json.get(list_key) or [], [], f"seed_data.json {list_key} must be empty")

        cursor = json.loads((APP_DIR / "research" / "research_cursor.json").read_text(encoding="utf-8"))
        self.assertEqual(cursor.get("runCount"), 0)
        self.assertEqual(cursor.get("completedCells"), [])

        batch_jsons = list((APP_DIR / "research" / "batches").glob("*.json"))
        self.assertEqual(batch_jsons, [], f"Expected 0 batch JSONs, found {batch_jsons}")

    def test_02_sqlite_database_is_blank_slate(self) -> None:
        orig = (db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR)
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)
            try:
                db.DATA_DIR = tmp_path
                db.DB_PATH = tmp_path / "aibo.db"
                db.SNAPSHOT_PATH = tmp_path / "aibo_snapshot.json"
                db.BACKUPS_DIR = tmp_path / "backups"
                db.reset_to_seed()
                stats = db.get_stats()
                self.assertEqual(stats["ideasCount"], 0)
                self.assertEqual(stats["entitiesCount"], 0)
                self.assertEqual(stats["notesCount"], 0)
                self.assertEqual(stats["linksCount"], 0)
                self.assertEqual(stats["resourcesCount"], 0)
                self.assertEqual(stats["beliefUpdatesCount"], 0)
                self.assertEqual(stats["evidenceCount"], 0)
                self.assertEqual(stats["validationBetsCount"], 0)

                state = db.read_state_readonly()
                for k in (
                    "candidates", "entities", "buyers", "experiments", "ledger",
                    "ideaNotes", "beliefUpdates", "resources", "evidenceLedger", "validationBets",
                ):
                    self.assertEqual(state.get(k), [], f"DB state.{k} must start empty after blank-slate reset")
            finally:
                db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR = orig

    def test_03_currency_is_neutral_usd_default(self) -> None:
        meta = meta_loader.load_meta_bundle()
        cur = meta_loader.get_currency_config(meta)
        self.assertEqual(cur["code"], "USD")
        self.assertEqual(cur["symbol"], "$")

    def test_04_zero_personal_leakage_across_all_files_and_db_dump(self) -> None:
        compiled_icase = [re.compile(pat, flags=re.IGNORECASE) for pat in BANNED_LITERAL_PATTERNS + [BANNED_COUNTRY_WORD]]
        compiled_cs = [re.compile(pat) for pat in BANNED_CASE_SENSITIVE_PATTERNS]
        compiled_all = compiled_icase + compiled_cs
        findings: list[str] = []

        for path in sorted(APP_DIR.rglob("*")):
            if not path.is_file():
                continue
            if "__pycache__" in path.parts or ".git" in path.parts:
                continue
            if path.suffix.lower() not in TEXT_EXTENSIONS:
                continue
            try:
                content = path.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                continue
            for rx in compiled_all:
                m = rx.search(content)
                if m:
                    rel = path.relative_to(APP_DIR)
                    findings.append(f"{rel}: matched {rx.pattern!r} -> {m.group(0)!r}")

        if db.DB_PATH.exists():
            with contextlib.closing(sqlite3.connect(str(db.DB_PATH))) as conn:
                dump_text = "\n".join(conn.iterdump())
            for rx in compiled_all:
                m = rx.search(dump_text)
                if m:
                    findings.append(f"sqlite_dump: matched {rx.pattern!r} -> {m.group(0)!r}")

        self.assertEqual(findings, [], "Sanitization leakage detected:\n" + "\n".join(findings))


if __name__ == "__main__":
    unittest.main()
