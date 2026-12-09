#!/usr/bin/env python3
"""
Aibo — Local Gemma Correlation CLI

Thin entrypoint aliasing scripts/local_hygiene.py for local semantic correlation,
Buyer-Problem Wedge discovery, resource family clustering, and knockout pre-screening.
"""

from __future__ import annotations

import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPT_DIR))
import local_hygiene  # noqa: E402


if __name__ == "__main__":
    raise SystemExit(local_hygiene.main())
