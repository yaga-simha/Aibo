#!/usr/bin/env python3
"""
Version-controlled Markdown prompt template loader with lightweight YAML frontmatter
and safe {{variable}} interpolation (preserves literal JSON braces cleanly).
Reads directly from ./prompts/*.md on every call so tuning templates requires no restart.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

APP_DIR = Path(__file__).resolve().parent
PROMPTS_DIR = APP_DIR / "prompts"

_VAR_RX = re.compile(r"\{\{\s*([a-zA-Z0-9_]+)\s*\}\}")


def _parse_frontmatter(raw_text: str) -> tuple[dict[str, str], str]:
    text = raw_text.lstrip("\ufeff")
    if not text.startswith("---"):
        return {}, text
    lines = text.splitlines()
    if len(lines) < 3 or lines[0].strip() != "---":
        return {}, text
    end_idx = None
    for idx in range(1, len(lines)):
        if lines[idx].strip() == "---":
            end_idx = idx
            break
    if end_idx is None:
        return {}, text

    meta: dict[str, str] = {}
    for line in lines[1:end_idx]:
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or ":" not in stripped:
            continue
        k, v = stripped.split(":", 1)
        meta[k.strip()] = v.strip().strip('"').strip("'")
    body = "\n".join(lines[end_idx + 1 :]).lstrip("\n")
    return meta, body


def load_template(template_name: str, fallback_body: str = "") -> dict[str, Any]:
    clean_name = template_name[:-3] if template_name.endswith(".md") else template_name
    path = PROMPTS_DIR / f"{clean_name}.md"
    if path.is_file():
        raw = path.read_text(encoding="utf-8")
        meta, body = _parse_frontmatter(raw)
        return {
            "name": clean_name,
            "path": str(path),
            "meta": meta,
            "body": body,
            "exists": True,
        }
    return {
        "name": clean_name,
        "path": str(path),
        "meta": {"id": clean_name},
        "body": fallback_body,
        "exists": False,
    }


def render_template(
    template_name: str,
    variables: dict[str, Any],
    fallback_body: str = "",
) -> dict[str, Any]:
    tpl = load_template(template_name, fallback_body=fallback_body)
    body = tpl["body"]

    def _replace(match: re.Match[str]) -> str:
        key = match.group(1)
        if key not in variables:
            return match.group(0)
        val = variables[key]
        return "" if val is None else str(val)

    rendered = _VAR_RX.sub(_replace, body)
    return {
        "name": tpl["name"],
        "path": tpl["path"],
        "meta": tpl["meta"],
        "rendered": rendered,
        "exists": tpl["exists"],
    }


def list_templates() -> list[dict[str, Any]]:
    if not PROMPTS_DIR.is_dir():
        return []
    out: list[dict[str, Any]] = []
    for p in sorted(PROMPTS_DIR.glob("*.md")):
        meta, _ = _parse_frontmatter(p.read_text(encoding="utf-8"))
        out.append({
            "name": p.stem,
            "path": str(p),
            "meta": meta,
            "mtime": p.stat().st_mtime,
        })
    return out
