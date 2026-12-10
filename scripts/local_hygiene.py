#!/usr/bin/env python3
"""
Aibo — Local Gemma Correlation & Corpus Hygiene Engine (100% Python stdlib)

Connects strictly to local Ollama (http://127.0.0.1:11434) using local Gemma embedding
and language models to compute:
  1. Buyer-Problem Wedge Clustering & Semantic Correlation Pairs (0.72 < cos <= 0.88)
     + Near-Duplicate Detection (cos > 0.88)
  2. Cross-Project Resource / Component Family Canonicalization (cos > 0.82)
  3. Dynamic Knockout Pre-Screening driven by active meta/knockouts.json rules

Zero external API calls. Safe read-only SQLite reads; mutations only happen when
--apply is passed (delegating to db.apply_hygiene_report).
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import random
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
APP_DIR = SCRIPT_DIR.parent
DEFAULT_OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
DEFAULT_REPORT_PATH = Path(os.environ.get("AIBO_DATA_DIR") or (APP_DIR / "data")).resolve() / "hygiene_report.json"

DEFAULT_EMBED_PREF = (
    "embeddinggemma-2",
    "embeddinggemma",
    "nomic-embed-text",
    "mxbai-embed-large",
    "snowflake-arctic-embed",
    "all-minilm",
    "bge-m3",
)
DEFAULT_LLM_PREF = ("gemma4", "gemma3n", "gemma3", "gemma2", "gemma")

MEMORY_PROFILES: dict[str, dict[str, Any]] = {
    "compact_16gb": {
        "id": "compact_16gb",
        "label": "16GB MacBook Pro (Compact Quantized)",
        "maxRamGb": 18.0,
        "maxLlmRamGb": 9.5,
        "numCtx": 4096,
        "embedBatchSize": 16,
        "leakBatchSize": 3,
        "unloadEmbedAfter": True,
        "note": "Keeps quantized Gemma (e2b / e4b / 4b-qat) + 4K context safely inside 16GB unified memory and unloads embed model before LLM synthesis.",
    },
    "balanced_24gb": {
        "id": "balanced_24gb",
        "label": "24GB Unified Memory (Balanced)",
        "maxRamGb": 30.0,
        "maxLlmRamGb": 15.5,
        "numCtx": 8192,
        "embedBatchSize": 24,
        "leakBatchSize": 4,
        "unloadEmbedAfter": False,
        "note": "Runs 4B–12B quantized Gemma variants with 8K context.",
    },
    "full_32gb_plus": {
        "id": "full_32gb_plus",
        "label": "32GB+ Workstation (Full Context)",
        "maxRamGb": 1024.0,
        "maxLlmRamGb": 48.0,
        "numCtx": 16384,
        "embedBatchSize": 32,
        "leakBatchSize": 5,
        "unloadEmbedAfter": False,
        "note": "Runs full-context 12B–31B Gemma variants with 16K context.",
    },
}

RECOMMENDED_MODEL_CATALOG: dict[str, Any] = {
    "compact_16gb": {
        "embed": [
            {"tag": "embeddinggemma:300m-qat-q8_0", "approxRamGb": 0.4, "note": "Quantized 300M QAT embedder (fastest for 16GB)"},
            {"tag": "embeddinggemma:300m-qat-q4_0", "approxRamGb": 0.3, "note": "Ultra-light Q4 embedding variant"},
            {"tag": "embeddinggemma", "approxRamGb": 0.6, "note": "Standard EmbeddingGemma"},
            {"tag": "embeddinggemma-2", "approxRamGb": 0.8, "note": "EmbeddingGemma 2"},
        ],
        "llm": [
            {"tag": "gemma4:e4b", "approxRamGb": 5.5, "note": "Gemma 4 Edge 4B (recommended default for 16GB MacBook Pro, 128K ctx)"},
            {"tag": "gemma4:e2b", "approxRamGb": 3.5, "note": "Gemma 4 Edge 2B (ultra-fast, smallest RAM footprint, 128K ctx)"},
            {"tag": "gemma3:4b-it-qat", "approxRamGb": 4.2, "note": "Gemma 3 4B QAT instruct (fallback)"},
            {"tag": "gemma3n:e4b", "approxRamGb": 5.2, "note": "Gemma 3n mobile/laptop optimized E4B (fallback)"},
        ],
    },
    "balanced_24gb": {
        "embed": [
            {"tag": "embeddinggemma-2", "approxRamGb": 0.8, "note": "EmbeddingGemma 2"},
            {"tag": "embeddinggemma", "approxRamGb": 0.6, "note": "Standard EmbeddingGemma"},
        ],
        "llm": [
            {"tag": "gemma4:12b", "approxRamGb": 8.5, "note": "Gemma 4 12B (recommended default for 24GB, 256K ctx)"},
            {"tag": "gemma4:e4b", "approxRamGb": 5.5, "note": "Fast Gemma 4 Edge 4B"},
            {"tag": "gemma3:12b-it-qat", "approxRamGb": 10.5, "note": "Gemma 3 12B QAT instruct (fallback)"},
        ],
    },
    "full_32gb_plus": {
        "embed": [
            {"tag": "embeddinggemma-2", "approxRamGb": 0.8, "note": "EmbeddingGemma 2"},
            {"tag": "embeddinggemma", "approxRamGb": 0.6, "note": "Standard EmbeddingGemma"},
        ],
        "llm": [
            {"tag": "gemma4:26b", "approxRamGb": 17.0, "note": "Gemma 4 26B MoE (4B active, fastest flagship, 256K ctx)"},
            {"tag": "gemma4:31b", "approxRamGb": 21.0, "note": "Gemma 4 31B Dense flagship (256K ctx)"},
            {"tag": "gemma4:12b", "approxRamGb": 8.5, "note": "Gemma 4 12B (fast balanced)"},
            {"tag": "gemma4", "approxRamGb": 18.0, "note": "Full Gemma 4"},
        ],
    },
}

_QUANT_BYTES_PER_PARAM = {
    "q2_k": 0.35,
    "q3_k_s": 0.42,
    "q3_k_m": 0.46,
    "q4_0": 0.56,
    "q4_1": 0.60,
    "q4_k_s": 0.56,
    "q4_k_m": 0.60,
    "qat": 0.62,
    "q5_0": 0.68,
    "q5_k_s": 0.68,
    "q5_k_m": 0.72,
    "q6_k": 0.82,
    "q8_0": 1.08,
    "fp16": 2.05,
    "f16": 2.05,
    "bf16": 2.05,
}

NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))

sys.path.insert(0, str(APP_DIR))
import db  # noqa: E402
import meta_loader  # noqa: E402


class OllamaSetupError(RuntimeError):
    def __init__(self, message: str, commands: list[str] | None = None) -> None:
        super().__init__(message)
        self.commands = commands or [
            "ollama serve",
            "ollama pull embeddinggemma:300m-qat-q8_0",
            "ollama pull gemma4:e4b",
        ]


def utc_now_iso() -> str:
    return dt.datetime.now(dt.UTC).isoformat(timespec="seconds")


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(json.dumps(payload, ensure_ascii=False, indent=2) + "\n")
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def ollama_request_json(
    base_url: str,
    path: str,
    payload: dict[str, Any] | None = None,
    timeout: float = 120.0,
) -> dict[str, Any]:
    url = base_url.rstrip("/") + path
    headers = {"Accept": "application/json"}
    data = None
    method = "GET"
    if payload is not None:
        method = "POST"
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with NO_PROXY_OPENER.open(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        code = exc.code
        exc.close()
        raise RuntimeError(f"Ollama HTTP {code} at {path}: {raw[:300]}") from None
    except (urllib.error.URLError, ConnectionError, TimeoutError, OSError) as exc:
        raise OllamaSetupError(
            f"Local Ollama daemon unreachable at {base_url}: {exc}",
            commands=["ollama serve", "ollama pull embeddinggemma", "ollama pull gemma4"],
        ) from None


def detect_host_ram_gb() -> float | None:
    """Detect total host physical RAM in GB using Python stdlib / OS sysctls."""
    override = os.environ.get("AIBO_HOST_RAM_GB")
    if override:
        try:
            val = float(override)
            if val > 0:
                return round(val, 1)
        except ValueError:
            pass
    try:
        if sys.platform == "darwin":
            out = subprocess.check_output(["sysctl", "-n", "hw.memsize"], text=True, timeout=1.5).strip()
            bytes_val = int(out)
            if bytes_val > 0:
                return round(bytes_val / (1024 ** 3), 1)
    except Exception:
        pass
    try:
        meminfo = Path("/proc/meminfo")
        if meminfo.is_file():
            for line in meminfo.read_text(encoding="utf-8", errors="ignore").splitlines():
                if line.startswith("MemTotal:"):
                    kb = int(line.split()[1])
                    return round(kb / (1024 ** 2), 1)
    except Exception:
        pass
    try:
        pages = os.sysconf("SC_PHYS_PAGES")
        page_size = os.sysconf("SC_PAGE_SIZE")
        if pages > 0 and page_size > 0:
            return round((pages * page_size) / (1024 ** 3), 1)
    except Exception:
        pass
    return None


def resolve_memory_profile(
    requested: str | None = None,
    host_ram_gb: float | None = None,
) -> dict[str, Any]:
    req = str(requested or "auto").strip().lower()
    if req in MEMORY_PROFILES:
        return dict(MEMORY_PROFILES[req])
    if host_ram_gb is not None:
        if host_ram_gb <= 18.0:
            return dict(MEMORY_PROFILES["compact_16gb"])
        if host_ram_gb <= 30.0:
            return dict(MEMORY_PROFILES["balanced_24gb"])
    return dict(MEMORY_PROFILES["full_32gb_plus"])


def _parse_param_billions(text: str) -> float | None:
    s = str(text or "").lower()
    m_m = re.search(r"(\d+(?:\.\d+)?)\s*m\b", s)
    if m_m:
        return round(float(m_m.group(1)) / 1000.0, 3)
    m_eb = re.search(r":?e(\d+(?:\.\d+)?)b\b", s)
    if m_eb:
        return float(m_eb.group(1))
    m_b = re.search(r"(\d+(?:\.\d+)?)\s*b\b", s)
    if m_b:
        return float(m_b.group(1))
    return None


def _parse_quantization(name: str, details_quant: str = "") -> str:
    if details_quant:
        return str(details_quant).upper()
    low = str(name or "").lower()
    for q in ("q4_k_m", "q4_k_s", "q5_k_m", "q5_k_s", "q6_k", "q3_k_m", "q3_k_s", "q2_k", "q8_0", "q4_0", "q4_1", "qat", "fp16", "bf16", "f16"):
        if q in low:
            return q.upper()
    if ":e2b" in low or ":e4b" in low:
        return "Q4_K_M"
    return "DEFAULT"


def parse_model_metadata(model_entry: dict[str, Any] | str) -> dict[str, Any]:
    """Parse name, Gemma variant family, parameter size, quantization, and estimated 16GB RAM fit."""
    if isinstance(model_entry, str):
        entry: dict[str, Any] = {"name": model_entry}
    else:
        entry = model_entry or {}
    name = str(entry.get("name") or entry.get("model") or "").strip()
    low = name.lower()
    raw_details = entry.get("details")
    details: dict[str, Any] = raw_details if isinstance(raw_details, dict) else {}

    param_raw = str(details.get("parameter_size") or "").strip()
    param_b = _parse_param_billions(param_raw) or _parse_param_billions(low)
    quant = _parse_quantization(low, str(details.get("quantization_level") or ""))
    size_bytes = int(entry.get("size") or 0)
    disk_gb: float | None = round(size_bytes / (1024 ** 3), 2) if size_bytes > 0 else None

    if disk_gb is None and param_b is not None:
        bpp = _QUANT_BYTES_PER_PARAM.get(quant.lower(), 0.65)
        disk_gb = round(max(0.25, param_b * bpp), 2)

    if param_b is None and "embeddinggemma" in low:
        param_b = 0.308
        disk_gb = disk_gb or 0.45

    is_embed = any(p in low for p in DEFAULT_EMBED_PREF) or "embed" in low
    is_gemma_llm = (not is_embed) and any(low == f or low.startswith((f"{f}:", f"{f}-")) for f in DEFAULT_LLM_PREF)

    if disk_gb is not None:
        kv_overhead = 0.4 if is_embed else max(1.1, min(3.5, (param_b or 4.0) * 0.28))
        est_ram_gb: float | None = round(disk_gb * 1.2 + kv_overhead, 1)
    else:
        est_ram_gb = None

    fits_16gb = True if est_ram_gb is None else (est_ram_gb <= 9.8)
    fits_24gb = True if est_ram_gb is None else (est_ram_gb <= 16.0)
    tier = "compact_16gb" if fits_16gb else ("balanced_24gb" if fits_24gb else "full_32gb_plus")

    return {
        "name": name,
        "family": str(details.get("family") or low.split(":")[0]),
        "role": "embed" if is_embed else ("llm" if is_gemma_llm else "other"),
        "parameterSize": param_raw or (f"{param_b}B" if param_b and param_b >= 1 else (f"{round(param_b * 1000)}M" if param_b else "auto")),
        "paramBillions": param_b,
        "quantization": quant,
        "diskGb": disk_gb,
        "estimatedRamGb": est_ram_gb,
        "fits16gb": fits_16gb,
        "fits24gb": fits_24gb,
        "recommendedProfile": tier,
    }


def list_ollama_model_details(base_url: str) -> list[dict[str, Any]]:
    data = ollama_request_json(base_url, "/api/tags", payload=None, timeout=5.0)
    models = data.get("models") or []
    out: list[dict[str, Any]] = []
    for m in models:
        if not isinstance(m, dict) or not m.get("name"):
            continue
        out.append(parse_model_metadata(m))
    return out


def list_ollama_models(base_url: str) -> list[str]:
    return [m["name"] for m in list_ollama_model_details(base_url)]


def _matches_pref(model_name: str, pref: str) -> bool:
    low = model_name.lower()
    p = pref.lower()
    return low == p or low.startswith((f"{p}:", f"{p}-"))


def resolve_model(
    installed: list[str],
    requested: str | None,
    preferences: tuple[str, ...],
) -> str | None:
    if requested:
        req = requested.strip()
        req_low = req.lower()
        for m in installed:
            if m == req or m.lower() == req_low:
                return m
        for m in installed:
            if m.lower().startswith(f"{req_low}:"):
                return m
        for m in installed:
            if req_low in m.lower():
                return m
        return None
    for pref in preferences:
        for m in installed:
            if _matches_pref(m, pref):
                return m
    return None


def resolve_model_for_profile(
    model_details: list[dict[str, Any]],
    requested: str | None,
    preferences: tuple[str, ...],
    profile: dict[str, Any],
) -> str | None:
    installed_names = [m["name"] for m in model_details]
    if requested:
        return resolve_model(installed_names, requested, preferences)

    max_ram = float(profile.get("maxLlmRamGb") or 48.0)
    candidates: list[tuple[int, int, float, int, str]] = []
    for meta_m in model_details:
        name = meta_m["name"]
        pref_idx = next((idx for idx, p in enumerate(preferences) if _matches_pref(name, p)), None)
        if pref_idx is None:
            continue
        est_ram = meta_m.get("estimatedRamGb")
        fits = 0 if (est_ram is None or est_ram <= max_ram) else 1
        param_b = float(meta_m.get("paramBillions") or (4.0 if fits == 0 else 12.0))
        quant = str(meta_m.get("quantization") or "")
        q_bonus = 0 if ("QAT" in quant or "Q4" in quant) else 1
        # Under compact_16gb prefer well-sized small models (~4B before 2B before tiny 1B) that still fit; under full prefer larger param_b
        size_rank = -param_b if profile.get("id") != "compact_16gb" else abs(param_b - 4.0)
        candidates.append((fits, pref_idx, size_rank, q_bonus, name))

    if not candidates:
        return None
    candidates.sort(key=lambda item: (item[0], item[1], item[2], item[3], item[4]))
    return candidates[0][4]


def check_ollama_status(
    ollama_url: str = DEFAULT_OLLAMA_URL,
    embed_model: str | None = None,
    llm_model: str | None = None,
    memory_profile: str = "auto",
) -> dict[str, Any]:
    """Non-throwing status inspection with 16GB/24GB/32GB variant & quantization awareness."""
    url = str(ollama_url or DEFAULT_OLLAMA_URL).rstrip("/")
    host_ram_gb = detect_host_ram_gb()
    profile = resolve_memory_profile(memory_profile, host_ram_gb=host_ram_gb)
    prof_id = profile["id"]
    is_compact = prof_id == "compact_16gb"

    default_embed_pull = "embeddinggemma:300m-qat-q8_0" if is_compact else "embeddinggemma"
    default_llm_pull = "gemma4:e4b" if is_compact else "gemma4"
    setup_cmds = [
        "ollama serve",
        f"ollama pull {default_embed_pull}",
        f"ollama pull {default_llm_pull}",
    ]
    try:
        model_details = list_ollama_model_details(url)
    except OllamaSetupError as exc:
        return {
            "ok": False,
            "reachable": False,
            "ollamaUrl": url,
            "hostRamGb": host_ram_gb,
            "activeProfile": profile,
            "recommendedNumCtx": profile["numCtx"],
            "recommendedEmbedBatch": profile["embedBatchSize"],
            "installedModels": [],
            "availableEmbedModels": [],
            "availableLlmModels": [],
            "recommendedCatalog": RECOMMENDED_MODEL_CATALOG,
            "embedModel": None,
            "llmModel": None,
            "embedReady": False,
            "llmReady": False,
            "missingModels": [default_embed_pull, default_llm_pull],
            "setupCommands": setup_cmds,
            "error": str(exc),
        }
    except Exception as exc:
        return {
            "ok": False,
            "reachable": False,
            "ollamaUrl": url,
            "hostRamGb": host_ram_gb,
            "activeProfile": profile,
            "recommendedNumCtx": profile["numCtx"],
            "recommendedEmbedBatch": profile["embedBatchSize"],
            "installedModels": [],
            "availableEmbedModels": [],
            "availableLlmModels": [],
            "recommendedCatalog": RECOMMENDED_MODEL_CATALOG,
            "embedModel": None,
            "llmModel": None,
            "embedReady": False,
            "llmReady": False,
            "missingModels": [default_embed_pull, default_llm_pull],
            "setupCommands": setup_cmds,
            "error": str(exc),
        }

    installed = [m["name"] for m in model_details]
    avail_embed = [m for m in model_details if any(_matches_pref(m["name"], p) for p in DEFAULT_EMBED_PREF)]
    avail_llm = [m for m in model_details if any(_matches_pref(m["name"], p) for p in DEFAULT_LLM_PREF)]

    resolved_embed = resolve_model_for_profile(model_details, embed_model, DEFAULT_EMBED_PREF, profile)
    resolved_llm = resolve_model_for_profile(model_details, llm_model, DEFAULT_LLM_PREF, profile)
    missing: list[str] = []
    if not resolved_embed:
        missing.append(embed_model or default_embed_pull)
    if not resolved_llm:
        missing.append(llm_model or default_llm_pull)

    selected_llm_meta = next((m for m in model_details if m["name"] == resolved_llm), None)

    return {
        "ok": bool(resolved_embed and resolved_llm),
        "reachable": True,
        "ollamaUrl": url,
        "hostRamGb": host_ram_gb,
        "activeProfile": profile,
        "recommendedNumCtx": profile["numCtx"],
        "recommendedEmbedBatch": profile["embedBatchSize"],
        "installedModels": installed,
        "availableEmbedModels": avail_embed,
        "availableLlmModels": avail_llm,
        "recommendedCatalog": RECOMMENDED_MODEL_CATALOG,
        "embedModel": resolved_embed,
        "llmModel": resolved_llm,
        "embedReady": bool(resolved_embed),
        "llmReady": bool(resolved_llm),
        "selectedLlmMeta": selected_llm_meta,
        "missingModels": missing,
        "setupCommands": [f"ollama pull {m}" for m in missing] if missing else [],
        "error": None if not missing else f"Missing local Ollama model(s): {', '.join(missing)}",
    }


def check_ollama_preflight(
    ollama_url: str,
    embed_model: str | None = None,
    llm_model: str | None = None,
    memory_profile: str = "auto",
) -> tuple[list[str], str, str, dict[str, Any]]:
    status = check_ollama_status(
        ollama_url=ollama_url,
        embed_model=embed_model,
        llm_model=llm_model,
        memory_profile=memory_profile,
    )
    if not status["reachable"]:
        raise OllamaSetupError(str(status.get("error") or "Ollama unreachable"), commands=status.get("setupCommands"))
    if not status["ok"]:
        raise OllamaSetupError(str(status.get("error") or "Missing Gemma models"), commands=status.get("setupCommands"))
    return status["installedModels"], str(status["embedModel"]), str(status["llmModel"]), status


def normalize_vec(vec: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in vec))
    if norm <= 1e-12:
        return [0.0 for _ in vec]
    return [v / norm for v in vec]


def dot(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b, strict=False))


def embed_texts_batched(
    texts: list[str],
    ollama_url: str,
    model: str,
    batch_size: int = 32,
    keep_alive: str | None = None,
) -> list[list[float]]:
    if not texts:
        return []
    vectors: list[list[float]] = []
    step = max(1, int(batch_size or 32))
    total_batches = (len(texts) + step - 1) // step
    for b_idx, i in enumerate(range(0, len(texts), step)):
        chunk = [str(t or "").strip()[:4000] or "empty" for t in texts[i : i + step]]
        payload: dict[str, Any] = {"model": model, "input": chunk}
        if keep_alive is not None and b_idx == total_batches - 1:
            payload["keep_alive"] = keep_alive
        try:
            resp = ollama_request_json(
                ollama_url,
                "/api/embed",
                payload=payload,
                timeout=120.0,
            )
            embs = resp.get("embeddings") or []
            if len(embs) != len(chunk):
                raise RuntimeError(f"Expected {len(chunk)} embeddings from /api/embed, got {len(embs)}")
            for e in embs:
                vectors.append(normalize_vec([float(x) for x in e]))
        except RuntimeError as exc:
            # Compatibility fallback for older Ollama servers supporting /api/embeddings
            if "404" in str(exc):
                for item_txt in chunk:
                    single = ollama_request_json(
                        ollama_url,
                        "/api/embeddings",
                        payload={"model": model, "prompt": item_txt},
                        timeout=60.0,
                    )
                    emb = single.get("embedding") or []
                    vectors.append(normalize_vec([float(x) for x in emb]))
            else:
                raise
    return vectors


def _parse_json_object(text: str) -> dict[str, Any]:
    raw = str(text or "").strip()
    if not raw:
        return {}
    if raw.startswith("```"):
        raw = re.sub(r"^```(?:json)?\s*", "", raw, flags=re.IGNORECASE)
        raw = re.sub(r"\s*```$", "", raw)
    try:
        obj = json.loads(raw)
        return obj if isinstance(obj, dict) else {"items": obj}
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", raw, flags=re.DOTALL)
        if m:
            try:
                obj = json.loads(m.group(0))
                return obj if isinstance(obj, dict) else {}
            except json.JSONDecodeError:
                pass
    return {}


def chat_json(
    prompt: str,
    ollama_url: str,
    model: str,
    *,
    temperature: float = 0.2,
    num_ctx: int = 8192,
    keep_alive: str | None = None,
) -> dict[str, Any]:
    req_payload: dict[str, Any] = {
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "stream": False,
        "format": "json",
        "options": {
            "temperature": temperature,
            "num_ctx": int(num_ctx or 8192),
        },
    }
    if keep_alive is not None:
        req_payload["keep_alive"] = keep_alive
    resp = ollama_request_json(
        ollama_url,
        "/api/chat",
        payload=req_payload,
        timeout=180.0,
    )
    msg = resp.get("message") or {}
    return _parse_json_object(msg.get("content") or "")


def spherical_kmeans(vectors: list[list[float]], k: int, seed: int = 42, max_iter: int = 30) -> list[int]:
    n = len(vectors)
    if n == 0:
        return []
    k = max(1, min(k, n))
    if k == 1:
        return [0] * n
    rng = random.Random(seed)
    chosen_indices = rng.sample(range(n), k)
    centroids = [list(vectors[idx]) for idx in chosen_indices]
    assignments = [0] * n

    for _ in range(max_iter):
        changed = False
        for i, vec in enumerate(vectors):
            best_c = 0
            best_sim = -2.0
            for c_idx, cent in enumerate(centroids):
                sim = dot(vec, cent)
                if sim > best_sim:
                    best_sim = sim
                    best_c = c_idx
            if assignments[i] != best_c:
                assignments[i] = best_c
                changed = True
        dim = len(vectors[0])
        new_sums = [[0.0] * dim for _ in range(k)]
        counts = [0] * k
        for i, c_idx in enumerate(assignments):
            counts[c_idx] += 1
            vec = vectors[i]
            acc = new_sums[c_idx]
            for d_idx in range(dim):
                acc[d_idx] += vec[d_idx]
        for c_idx in range(k):
            if counts[c_idx] > 0:
                centroids[c_idx] = normalize_vec(new_sums[c_idx])
            else:
                centroids[c_idx] = list(vectors[rng.randrange(n)])
        if not changed:
            break
    return assignments


def find_exact_cosine_pairs(
    vectors: list[list[float]],
    items: list[dict[str, Any]],
    *,
    corr_threshold: float = 0.72,
    dup_threshold: float = 0.88,
    max_pairs: int = 120,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Return (near_duplicates, correlated_pairs) across unit-normalized vectors."""
    n = len(vectors)
    near_dups: list[dict[str, Any]] = []
    correlated: list[dict[str, Any]] = []
    for i in range(n):
        vi = vectors[i]
        a = items[i]
        a_id = str(a.get("id") or "")
        a_name = str(a.get("name") or "")
        a_track = str(a.get("track") or "")
        for j in range(i + 1, n):
            sim = dot(vi, vectors[j])
            if sim <= corr_threshold:
                continue
            b = items[j]
            entry = {
                "ideaA": a_id,
                "nameA": a_name,
                "trackA": a_track,
                "ideaB": str(b.get("id") or ""),
                "nameB": str(b.get("name") or ""),
                "trackB": str(b.get("track") or ""),
                "cosine": round(sim, 4),
                "crossTrack": bool(a_track and b.get("track") and a_track != b.get("track")),
            }
            if sim > dup_threshold:
                entry["relation"] = "near_duplicate"
                near_dups.append(entry)
            else:
                entry["relation"] = "semantic_synergy"
                correlated.append(entry)

    near_dups.sort(key=lambda p: -p["cosine"])
    correlated.sort(key=lambda p: -p["cosine"])
    return near_dups[:max_pairs], correlated[:max_pairs]


def _build_idea_embed_text(cand: dict[str, Any]) -> str:
    raw_dos = cand.get("dossier")
    dossier: dict[str, Any] = raw_dos if isinstance(raw_dos, dict) else {}
    parts = [
        str(cand.get("name") or ""),
        f"Buyer: {cand.get('buyer') or ''}",
        f"Track: {cand.get('track') or ''}",
        f"Problem: {dossier.get('problemSolved') or cand.get('whatItIs') or ''}",
        f"Solution: {dossier.get('solutionDetail') or cand.get('blackbox') or ''}",
        f"Tags: {', '.join(str(t) for t in (cand.get('tags') or []))}",
    ]
    return " | ".join(p for p in parts if p.strip())


def run_wedge_discovery(
    *,
    ideas: list[dict[str, Any]],
    ollama_url: str,
    embed_model: str,
    llm_model: str,
    target_wedges: int = 12,
    corr_threshold: float = 0.72,
    dup_threshold: float = 0.88,
    batch_size: int = 32,
    num_ctx: int = 8192,
    unload_embed_after: bool = False,
) -> dict[str, Any]:
    if not ideas:
        return {
            "embeddedCount": 0,
            "clusterCount": 0,
            "corrThreshold": corr_threshold,
            "dupThreshold": dup_threshold,
            "wedges": [],
            "correlatedPairs": [],
            "nearDuplicates": [],
            "note": "No ideas in workspace yet. Add ideas to discover Buyer-Problem Wedges and local Gemma correlations.",
        }

    texts = [_build_idea_embed_text(c) for c in ideas]
    vectors = embed_texts_batched(
        texts,
        ollama_url=ollama_url,
        model=embed_model,
        batch_size=batch_size,
        keep_alive="0" if unload_embed_after else None,
    )

    near_dups, correlated = find_exact_cosine_pairs(
        vectors,
        ideas,
        corr_threshold=corr_threshold,
        dup_threshold=dup_threshold,
    )

    k = max(1, min(target_wedges, len(ideas)))
    assignments = spherical_kmeans(vectors, k=k, seed=42)

    clusters: dict[int, list[dict[str, Any]]] = {idx: [] for idx in range(k)}
    for item_idx, cluster_idx in enumerate(assignments):
        clusters[cluster_idx].append(ideas[item_idx])

    wedges: list[dict[str, Any]] = []
    for c_idx in sorted(clusters.keys()):
        members = clusters[c_idx]
        if not members:
            continue
        sample_lines = [
            f"- {m.get('id')}: {m.get('name')} (Buyer: {m.get('buyer') or 'n/a'} | Problem: {str(m.get('whatItIs') or '')[:140]})"
            for m in members[:12]
        ]
        prompt = (
            "You are categorizing a cluster of venture ideas into one concise Buyer-Problem Wedge.\n"
            "Return ONLY a JSON object with keys: wedgeName (short 3-6 word title), "
            "wedgeThesis (1 sentence explaining the shared commercial pattern), "
            "buyerProfile (who buys), sharedPain (core bottleneck).\n\n"
            "Cluster members:\n" + "\n".join(sample_lines)
        )
        try:
            meta_lbl = chat_json(prompt, ollama_url=ollama_url, model=llm_model, temperature=0.2, num_ctx=num_ctx)
        except Exception:
            meta_lbl = {}
        wedges.append({
            "wedgeId": f"wedge-{c_idx + 1:02d}",
            "wedgeName": str(meta_lbl.get("wedgeName") or f"Cluster {c_idx + 1}"),
            "wedgeThesis": str(meta_lbl.get("wedgeThesis") or f"Semantic grouping of {len(members)} related venture concepts."),
            "buyerProfile": str(meta_lbl.get("buyerProfile") or ""),
            "sharedPain": str(meta_lbl.get("sharedPain") or ""),
            "ideaCount": len(members),
            "ideaIds": [str(m.get("id") or "") for m in members],
            "sampleTitles": [str(m.get("name") or "") for m in members[:5]],
        })

    wedges.sort(key=lambda w: (-w["ideaCount"], w["wedgeId"]))
    return {
        "embeddedCount": len(ideas),
        "clusterCount": len(wedges),
        "corrThreshold": corr_threshold,
        "dupThreshold": dup_threshold,
        "wedges": wedges,
        "correlatedPairs": correlated,
        "nearDuplicates": near_dups,
    }


def run_entity_and_capability_correlation(
    *,
    entities: list[dict[str, Any]],
    ideas: list[dict[str, Any]],
    ollama_url: str,
    embed_model: str,
    eq_threshold: float = 0.80,
    reuse_threshold: float = 0.72,
    batch_size: int = 32,
    unload_embed_after: bool = False,
    out_vectors: dict[str, dict[str, list[float]]] | None = None,
) -> dict[str, Any]:
    """Embed participants (capabilities/needs) + ideas to discover semantic equivalence candidates & reuse matches."""
    if not entities:
        return {
            "processedEntities": 0,
            "equivalenceCandidates": [],
            "capabilityReuseSuggestions": [],
        }

    ent_texts = [
        " | ".join(
            p for p in [
                str(e.get("name") or ""),
                f"Role: {e.get('role') or ''}",
                f"Offering: {e.get('productOrReq') or ''}",
                f"Provides: {', '.join(str(c.get('name') or '') for c in (e.get('capabilities') or []))}",
                f"Needs: {', '.join(str(n.get('name') or '') for n in (e.get('needs') or []))}",
                f"Tags: {', '.join(str(t) for t in (e.get('tags') or []))}",
            ]
            if p.strip()
        )
        for e in entities
    ]
    ent_vecs = embed_texts_batched(
        ent_texts,
        ollama_url=ollama_url,
        model=embed_model,
        batch_size=batch_size,
        keep_alive="0" if (unload_embed_after and not ideas) else None,
    )
    if out_vectors is not None:
        out_vectors["entity_vectors"] = {
            str(entities[idx].get("id") or ""): ent_vecs[idx]
            for idx in range(len(entities))
            if entities[idx].get("id")
        }

    eq_candidates: list[dict[str, Any]] = []
    n_e = len(entities)
    for i in range(n_e):
        for j in range(i + 1, n_e):
            sim = dot(ent_vecs[i], ent_vecs[j])
            if sim >= eq_threshold:
                ea, eb = entities[i], entities[j]
                eq_candidates.append({
                    "entityAId": str(ea.get("id") or ""),
                    "entityAName": str(ea.get("name") or ""),
                    "entityARole": str(ea.get("role") or ""),
                    "entityBId": str(eb.get("id") or ""),
                    "entityBName": str(eb.get("name") or ""),
                    "entityBRole": str(eb.get("role") or ""),
                    "cosineSimilarity": round(float(sim), 3),
                    "reason": f"Semantic capability/role similarity ({round(float(sim), 2)}) — candidate swap pool pair.",
                })
    eq_candidates.sort(key=lambda x: -x["cosineSimilarity"])

    reuse_suggestions: list[dict[str, Any]] = []
    if ideas:
        idea_texts = [_build_idea_embed_text(c) for c in ideas]
        idea_vecs = embed_texts_batched(
            idea_texts,
            ollama_url=ollama_url,
            model=embed_model,
            batch_size=batch_size,
            keep_alive="0" if unload_embed_after else None,
        )
        if out_vectors is not None:
            out_vectors["idea_vectors"] = {
                str(ideas[idx].get("id") or ""): idea_vecs[idx]
                for idx in range(len(ideas))
                if ideas[idx].get("id")
            }
        for i, ent in enumerate(entities):
            linked = {str(x) for x in (ent.get("linkedIdeaIds") or [])}
            for j, cand in enumerate(ideas):
                cid = str(cand.get("id") or "")
                if not cid or cid in linked:
                    continue
                sim = dot(ent_vecs[i], idea_vecs[j])
                if sim >= reuse_threshold:
                    reuse_suggestions.append({
                        "entityId": str(ent.get("id") or ""),
                        "entityName": str(ent.get("name") or ""),
                        "entityRole": str(ent.get("role") or ""),
                        "targetIdeaId": cid,
                        "targetIdeaTitle": str(cand.get("name") or cid),
                        "cosineSimilarity": round(float(sim), 3),
                        "reason": f"Semantic match ({round(float(sim), 2)}) between entity capabilities/needs and unlinked idea.",
                    })
        reuse_suggestions.sort(key=lambda x: -x["cosineSimilarity"])

    return {
        "processedEntities": n_e,
        "equivalenceCandidates": eq_candidates[:30],
        "capabilityReuseSuggestions": reuse_suggestions[:30],
    }


def _extract_pool_members_pairs(eq: dict[str, Any]) -> list[tuple[str, str]]:
    pairs: list[tuple[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for m in eq.get("members") or []:
        if not isinstance(m, dict):
            continue
        mtype = str(m.get("memberType") or m.get("member_type") or "entity").strip().lower()
        mid = str(m.get("memberId") or m.get("member_id") or "").strip()
        if mid and (mtype, mid) not in seen:
            seen.add((mtype, mid))
            pairs.append((mtype, mid))
    for key, mtype in (
        ("memberEntityIds", "entity"),
        ("memberResourceIds", "resource"),
        ("memberIdeaIds", "idea"),
    ):
        for raw_id in eq.get(key) or []:
            mid = str(raw_id or "").strip()
            if mid and (mtype, mid) not in seen:
                seen.add((mtype, mid))
                pairs.append((mtype, mid))
    return pairs


def run_circuit_hygiene_audit(
    state: dict[str, Any],
    meta: dict[str, Any] | None = None,
    *,
    entity_vectors: dict[str, list[float]] | None = None,
    idea_vectors: dict[str, list[float]] | None = None,
) -> dict[str, Any]:
    """
    RAM-safe circuit hygiene audit operating strictly on in-memory state + meta.
    Reuses entity_vectors / idea_vectors when supplied by run_correlation_pipeline()
    without spawning extra Ollama loads, and falls back deterministically to Jaccard
    token overlap via meta_loader._tokenize_circuit_text when vectors are omitted.
    """
    st = state if isinstance(state, dict) else {}
    m = meta if isinstance(meta, dict) else meta_loader.load_meta_bundle()

    candidates = [c for c in (st.get("candidates") or []) if isinstance(c, dict) and c.get("id")]
    entities = [e for e in (st.get("entities") or []) if isinstance(e, dict) and e.get("id")]
    resources = [r for r in (st.get("resources") or []) if isinstance(r, dict) and r.get("id")]
    eqs = [eq for eq in (st.get("equivalenceClasses") or []) if isinstance(eq, dict) and eq.get("id")]
    sas = [sa for sa in (st.get("stageAssignments") or []) if isinstance(sa, dict) and sa.get("id")]
    flows = [f for f in (st.get("circuitFlows") or []) if isinstance(f, dict)]

    active_ideas = [c for c in candidates if meta_loader._cand_opp_status(c) != "killed"]
    active_idea_ids = {str(c["id"]) for c in active_ideas}
    cand_by_id = {str(c["id"]): c for c in active_ideas}
    entities_by_id = {str(e["id"]): e for e in entities}
    resources_by_id = {str(r["id"]): r for r in resources}
    eq_by_id = {str(eq["id"]): eq for eq in eqs}

    spof_pool_ids: set[str] = set()
    spof_pools_by_entity: dict[str, set[str]] = {}
    for eq_id, eq in eq_by_id.items():
        members = _extract_pool_members_pairs(eq)
        if len(members) <= 1:
            spof_pool_ids.add(eq_id)
            for mtype, mid in members:
                if mtype == "entity":
                    spof_pools_by_entity.setdefault(mid, set()).add(eq_id)

    active_sas = [
        sa for sa in sas
        if str(sa.get("ideaId") or "") in active_idea_ids
        and str(sa.get("status") or "active").strip().lower() not in ("salvaged", "replaced")
    ]

    # 1. Vendor Concentration Risks (>= 2 active ideas OR >= 3 stage slots)
    ent_ideas: dict[str, set[str]] = {}
    ent_slots: dict[str, int] = {}
    ent_spof_pools: dict[str, set[str]] = {}
    for sa in active_sas:
        atype = str(sa.get("assigneeType") or "entity").strip().lower()
        aid = str(sa.get("assigneeId") or "").strip()
        iid = str(sa.get("ideaId") or "").strip()
        if atype != "entity" or not aid:
            continue
        ent_ideas.setdefault(aid, set()).add(iid)
        ent_slots[aid] = ent_slots.get(aid, 0) + 1
        eq_id = str(sa.get("equivalenceClassId") or "").strip()
        if eq_id and eq_id in spof_pool_ids:
            ent_spof_pools.setdefault(aid, set()).add(eq_id)

    vendor_risks: list[dict[str, Any]] = []
    for eid, idea_set in ent_ideas.items():
        slot_cnt = ent_slots.get(eid, 0)
        if len(idea_set) >= 2 or slot_cnt >= 3:
            spofs = sorted(ent_spof_pools.get(eid, set()) | spof_pools_by_entity.get(eid, set()))
            active_cnt = len(idea_set)
            severity = "high" if (spofs or active_cnt >= 3) else "medium"
            ent = entities_by_id.get(eid) or {}
            vendor_risks.append({
                "entityId": eid,
                "entityName": str(ent.get("name") or eid),
                "activeIdeaCount": active_cnt,
                "slotCount": slot_cnt,
                "activeIdeaIds": sorted(idea_set),
                "spofPoolIds": spofs,
                "severity": severity,
            })
    vendor_risks.sort(key=lambda r: (0 if r["severity"] == "high" else 1, -r["activeIdeaCount"], -r["slotCount"], r["entityId"]))

    # 2. Uncalibrated High-Cost Hops (costEstimate >= 250 and actualUnitCost is None)
    uncalibrated_hops: list[dict[str, Any]] = []
    for sa in active_sas:
        raw_cost = sa.get("costEstimate")
        try:
            cost_val = float(raw_cost if raw_cost is not None else 0.0)
        except (TypeError, ValueError):
            cost_val = 0.0
        actual_cost = sa.get("actualUnitCost") if "actualUnitCost" in sa else sa.get("actual_unit_cost")
        if cost_val >= 250.0 and actual_cost is None:
            iid = str(sa.get("ideaId") or "")
            atype = str(sa.get("assigneeType") or "entity").strip().lower()
            aid = str(sa.get("assigneeId") or "").strip()
            if atype == "entity":
                aname = str((entities_by_id.get(aid) or {}).get("name") or aid)
            elif atype == "resource":
                aname = str((resources_by_id.get(aid) or {}).get("name") or aid)
            elif atype == "idea":
                aname = str((cand_by_id.get(aid) or {}).get("name") or aid)
            elif atype == "equivalence_class":
                aname = str((eq_by_id.get(aid) or {}).get("name") or aid)
            else:
                aname = aid
            uncalibrated_hops.append({
                "assignmentId": str(sa.get("id") or ""),
                "ideaId": iid,
                "ideaTitle": str((cand_by_id.get(iid) or {}).get("name") or iid),
                "stage": str(sa.get("stage") or ""),
                "assigneeType": atype,
                "assigneeId": aid,
                "assigneeName": aname,
                "roleInStage": str(sa.get("roleInStage") or ""),
                "costEstimate": round(cost_val, 2),
            })
    uncalibrated_hops.sort(key=lambda h: (-h["costEstimate"], h["assignmentId"]))

    # 3. Unclosed Circuits (OPEN_NO_SUPPLY, OPEN_NO_DEMAND, CASH_STALLED)
    circ_ctx: dict[str, Any] = {
        "meta": m,
        "candidates": candidates,
        "entities": entities,
        "resources": resources,
        "equivalenceClasses": eqs,
        "stageAssignments": sas,
        "circuitFlows": flows,
        "selfGraph": st.get("selfGraph"),
        "profile": st.get("profile"),
    }
    shared_ctx = meta_loader._prepare_circuit_shared_context(circ_ctx)
    unclosed_circuits: list[dict[str, Any]] = []
    for cand in sorted(active_ideas, key=lambda c: str(c.get("id") or "")):
        iid = str(cand["id"])
        ev = meta_loader.evaluate_idea_circuit(cand, circ_ctx, _shared=shared_ctx)
        verdict = str(ev.get("verdict") or "")
        if verdict in ("OPEN_NO_SUPPLY", "OPEN_NO_DEMAND", "CASH_STALLED"):
            defects = ev.get("circuitDefects") or {}
            missing_codes = [
                str(mh.get("code") or "")
                for mh in (defects.get("missingHops") or [])
                if isinstance(mh, dict) and mh.get("code")
            ]
            unclosed_circuits.append({
                "ideaId": iid,
                "ideaTitle": str(cand.get("name") or iid),
                "verdict": verdict,
                "missingHops": missing_codes,
            })

    # 4. Semantic Build-vs.-Buy Swaps
    output_ideas: list[tuple[str, str, str]] = [
        (str(c["id"]), str(c.get("name") or c["id"]), str(c.get("outputCapability") or "").strip())
        for c in active_ideas
        if str(c.get("outputCapability") or "").strip()
    ]
    out_tokens_by_id: dict[str, set[str]] = {
        oid: set(meta_loader._tokenize_circuit_text(ocap))
        for oid, _, ocap in output_ideas
    }
    build_vs_buy_swaps: list[dict[str, Any]] = []
    seen_swap_pairs: set[tuple[str, str]] = set()
    ent_vecs = entity_vectors if isinstance(entity_vectors, dict) else {}
    id_vecs = idea_vectors if isinstance(idea_vectors, dict) else {}

    for sa in active_sas:
        if str(sa.get("assigneeType") or "entity").strip().lower() != "entity":
            continue
        aid = str(sa.get("assigneeId") or "").strip()
        target_iid = str(sa.get("ideaId") or "").strip()
        sa_id = str(sa.get("id") or "")
        if not aid or not target_iid:
            continue
        ent = entities_by_id.get(aid) or {}
        role_toks = set(meta_loader._tokenize_circuit_text(str(sa.get("roleInStage") or "")))
        prod_toks = set(meta_loader._tokenize_circuit_text(str(ent.get("productOrReq") or "")))
        cap_toks_list = [
            set(meta_loader._tokenize_circuit_text(str(cp.get("name") or "")))
            for cp in (ent.get("capabilities") or [])
            if isinstance(cp, dict) and str(cp.get("name") or "").strip()
        ]
        combined_toks = role_toks | prod_toks
        candidate_sets = [s for s in (role_toks, prod_toks, combined_toks, *cap_toks_list) if s]

        for out_iid, out_title, out_cap in output_ideas:
            if out_iid == target_iid or (sa_id, out_iid) in seen_swap_pairs:
                continue
            sim_score: float | None = None
            method = ""
            if aid in ent_vecs and out_iid in id_vecs and ent_vecs[aid] and id_vecs[out_iid]:
                cos = dot(normalize_vec(list(ent_vecs[aid])), normalize_vec(list(id_vecs[out_iid])))
                if cos >= 0.72:
                    sim_score = round(float(cos), 4)
                    method = "embedding_cosine"
            else:
                out_toks = out_tokens_by_id.get(out_iid) or set()
                if out_toks and candidate_sets:
                    best_j = max(len(st & out_toks) / len(st | out_toks) for st in candidate_sets)
                    if best_j >= 0.35:
                        sim_score = round(float(best_j), 4)
                        method = "jaccard_token_overlap"
            if sim_score is not None:
                seen_swap_pairs.add((sa_id, out_iid))
                build_vs_buy_swaps.append({
                    "assignmentId": sa_id,
                    "targetIdeaId": target_iid,
                    "targetIdeaTitle": str((cand_by_id.get(target_iid) or {}).get("name") or target_iid),
                    "stage": str(sa.get("stage") or ""),
                    "currentEntityId": aid,
                    "currentEntityName": str(ent.get("name") or aid),
                    "subIdeaId": out_iid,
                    "subIdeaTitle": out_title,
                    "outputCapability": out_cap,
                    "similarity": sim_score,
                    "method": method,
                })

    build_vs_buy_swaps.sort(key=lambda x: (-x["similarity"], x["assignmentId"], x["subIdeaId"]))
    build_vs_buy_swaps = build_vs_buy_swaps[:30]

    return {
        "ok": True,
        "activeIdeaCount": len(active_ideas),
        "vendorConcentrationRisks": vendor_risks,
        "uncalibratedHighCostHops": uncalibrated_hops,
        "unclosedCircuits": unclosed_circuits,
        "semanticBuildVsBuySwaps": build_vs_buy_swaps,
        "summary": {
            "vendorConcentrationCount": len(vendor_risks),
            "uncalibratedHighCostCount": len(uncalibrated_hops),
            "unclosedCircuitCount": len(unclosed_circuits),
            "buildVsBuySwapCount": len(build_vs_buy_swaps),
        },
    }


def run_resource_canonicalization(
    *,
    resources: list[dict[str, Any]],
    ollama_url: str,
    embed_model: str,
    res_threshold: float = 0.82,
    batch_size: int = 32,
    unload_embed_after: bool = False,
) -> dict[str, Any]:
    if len(resources) < 2:
        return {
            "processedCount": len(resources),
            "threshold": res_threshold,
            "proposedFamilies": [],
        }

    texts = [
        f"{r.get('name') or ''} | group={r.get('expenseGroup') or ''} | category={r.get('category') or ''} | spec={r.get('spec') or ''}"
        for r in resources
    ]
    vectors = embed_texts_batched(
        texts,
        ollama_url=ollama_url,
        model=embed_model,
        batch_size=batch_size,
        keep_alive="0" if unload_embed_after else None,
    )
    n = len(vectors)
    adj: dict[int, list[tuple[int, float]]] = {i: [] for i in range(n)}
    for i in range(n):
        vi = vectors[i]
        for j in range(i + 1, n):
            sim = dot(vi, vectors[j])
            if sim >= res_threshold:
                adj[i].append((j, sim))
                adj[j].append((i, sim))

    visited: set[int] = set()
    families: list[dict[str, Any]] = []
    for i in range(n):
        if i in visited or not adj[i]:
            continue
        comp: list[int] = []
        queue = [i]
        visited.add(i)
        max_sim = 0.0
        while queue:
            cur = queue.pop(0)
            comp.append(cur)
            for nb, sim in adj[cur]:
                if sim > max_sim:
                    max_sim = sim
                if nb not in visited:
                    visited.add(nb)
                    queue.append(nb)
        if len(comp) < 2:
            continue
        members = [resources[idx] for idx in comp]
        members_sorted = sorted(
            members,
            key=lambda r: (-(r.get("dependentIdeaCount") or len(r.get("dependentIdeaIds") or [])), str(r.get("name") or "")),
        )
        canonical = members_sorted[0]
        all_dep_ideas = sorted({
            str(iid)
            for r in members_sorted
            for iid in (r.get("dependentIdeaIds") or [])
            if iid
        })
        families.append({
            "familyId": f"res-fam-{len(families) + 1:02d}",
            "canonicalName": str(canonical.get("name") or ""),
            "expenseGroup": str(canonical.get("expenseGroup") or ""),
            "maxCosine": round(max_sim, 4),
            "sharedAcrossIdeasCount": len(all_dep_ideas),
            "dependentIdeaIds": all_dep_ideas[:25],
            "members": [
                {
                    "id": str(r.get("id") or ""),
                    "name": str(r.get("name") or ""),
                    "avgUnitCost": float(r.get("avgUnitCost") or 0),
                    "dependentIdeaCount": int(r.get("dependentIdeaCount") or len(r.get("dependentIdeaIds") or [])),
                }
                for r in members_sorted
            ],
        })

    families.sort(key=lambda f: (-f["sharedAcrossIdeasCount"], -len(f["members"]), -f["maxCosine"]))
    return {
        "processedCount": len(resources),
        "threshold": res_threshold,
        "proposedFamilies": families,
    }


def _format_active_knockouts_block(meta: dict[str, Any]) -> str:
    ko_cfg = meta.get("knockouts", {}) if isinstance(meta.get("knockouts"), dict) else {}
    ko_list = ko_cfg.get("knockouts") or []
    limit_policy = ko_cfg.get("limitPolicy") or {}
    sym = meta_loader.get_currency_symbol(meta)
    lines = []
    for k in ko_list:
        lines.append(f"- {k.get('code')}: {k.get('label')} — {k.get('rule')}")
    lines.append(
        f"- Financial caps: CapEx <= {sym}{limit_policy.get('maxInLimitCapex', 25000)}, "
        f"Capital at Risk <= {sym}{limit_policy.get('maxInLimitCapitalAtRisk', 25000)}"
    )
    return "\n".join(lines)


def run_leak_prescreener(
    *,
    ideas: list[dict[str, Any]],
    state: dict[str, Any],
    meta: dict[str, Any],
    ollama_url: str,
    llm_model: str,
    min_raw_score: float = 65.0,
    batch_size: int = 5,
    num_ctx: int = 8192,
    max_scan: int | None = None,
) -> dict[str, Any]:
    profile = state.get("profile") or meta_loader.get_default_profile(meta)
    buyers = state.get("buyers") or []
    exps = state.get("experiments") or []

    eligible: list[tuple[dict[str, Any], dict[str, Any]]] = []
    for c in ideas:
        ev = meta_loader.evaluate_candidate(c, profile=profile, meta=meta, buyers=buyers, experiments=exps)
        if ev.get("limitStatus") == "IN_LIMITS" and float(ev.get("rawScore") or 0) >= min_raw_score:
            eligible.append((c, ev))

    if max_scan and max_scan > 0:
        eligible = eligible[:max_scan]

    if not eligible:
        return {
            "scannedCount": 0,
            "minRawScore": min_raw_score,
            "suspects": [],
            "note": "No eligible IN_LIMITS ideas met the raw score threshold.",
        }

    rules_block = _format_active_knockouts_block(meta)
    suspects: list[dict[str, Any]] = []
    step = max(1, int(batch_size or 5))
    for i in range(0, len(eligible), step):
        chunk = eligible[i : i + step]
        items_txt = []
        for cand, ev in chunk:
            econ = cand.get("econ") or {}
            items_txt.append(
                f"ID: {cand.get('id')}\n"
                f"Name: {cand.get('name')}\n"
                f"Buyer: {cand.get('buyer')}\n"
                f"Description: {str(cand.get('whatItIs') or '')[:260]}\n"
                f"RiskCatch: {str(cand.get('riskCatch') or '')[:180]}\n"
                f"Econ: sellPrice={econ.get('sellPrice', 0)}, capex={econ.get('capex', 0)}, initialInventory={econ.get('initialInventory', 0)}, score={ev.get('rawScore')}"
            )
        prompt = (
            "Audit these venture ideas ONLY against the active workspace knockout rules below.\n"
            "Flag ONLY genuine hidden rule violations missed by deterministic scoring.\n"
            "Active Rules:\n"
            f"{rules_block}\n\n"
            "Return JSON: {\"suspects\": [{\"ideaId\": \"...\", \"failedKnockouts\": [\"K1\"], \"reason\": \"concise explanation\"}]}.\n"
            "Return {\"suspects\": []} if none fail.\n\n"
            "Candidates:\n" + "\n---\n".join(items_txt)
        )
        try:
            res = chat_json(prompt, ollama_url=ollama_url, model=llm_model, temperature=0.1, num_ctx=num_ctx)
            for s in res.get("suspects") or []:
                if not isinstance(s, dict):
                    continue
                iid = str(s.get("ideaId") or "").strip()
                if not iid:
                    continue
                failed = s.get("failedKnockouts") or ["K1"]
                if isinstance(failed, str):
                    failed = [failed]
                suspects.append({
                    "ideaId": iid,
                    "failedKnockouts": [str(k).strip().upper() for k in failed if str(k).strip()],
                    "reason": str(s.get("reason") or "Flagged by local Gemma pre-screener.").strip(),
                })
        except Exception:
            continue

    return {
        "scannedCount": len(eligible),
        "minRawScore": min_raw_score,
        "suspects": suspects,
    }


def run_anti_goal_semantic_audit(
    *,
    ideas: list[dict[str, Any]],
    self_graph: dict[str, Any] | None,
    ollama_url: str,
    llm_model: str,
    batch_size: int = 4,
    num_ctx: int = 8192,
    max_scan: int | None = None,
) -> dict[str, Any]:
    """
    Use local Ollama Gemma to semantically verify Anti-Goal conflicts.
    Explicitly distinguishes operational burdens the founder's business must perform
    (TRUE conflict) from customer pain points the product automates or eliminates (FALSE positive).
    """
    sg = self_graph if isinstance(self_graph, dict) else {}
    raw_ags = sg.get("antiGoals") or sg.get("anti_goals") or []
    anti_goals: list[dict[str, str]] = []
    for idx, ag in enumerate(raw_ags):
        if isinstance(ag, dict):
            lbl = str(ag.get("name") or ag.get("label") or "").strip()
            aid = str(ag.get("id") or f"ag-{idx + 1}").strip()
        else:
            lbl = str(ag or "").strip()
            aid = f"ag-{idx + 1}"
        if lbl:
            anti_goals.append({"id": aid, "name": lbl})

    active_ideas = [
        c for c in (ideas or [])
        if str(c.get("oppStatus") or ("killed" if c.get("reviewStatus") == "dismissed" else "exploring")).lower() != "killed"
    ]
    if max_scan and max_scan > 0:
        active_ideas = active_ideas[:max_scan]

    if not anti_goals or not active_ideas:
        return {
            "scannedCount": 0,
            "antiGoalsCount": len(anti_goals),
            "verdicts": [],
            "conflicts": [],
            "cleared": [],
            "model": llm_model,
            "generatedAt": utc_now_iso(),
        }

    ag_block = "\n".join(f"- [{ag['id']}] {ag['name']}" for ag in anti_goals)
    ag_by_id = {ag["id"]: ag["name"] for ag in anti_goals}
    verdicts: list[dict[str, Any]] = []
    step = max(1, int(batch_size or 4))

    for i in range(0, len(active_ideas), step):
        chunk = active_ideas[i : i + step]
        items_txt = []
        for c in chunk:
            raw_dos = c.get("dossier")
            dos: dict[str, Any] = raw_dos if isinstance(raw_dos, dict) else {}
            items_txt.append(
                f"ID: {c.get('id')}\n"
                f"Name: {c.get('name')}\n"
                f"Track: {c.get('track')}\n"
                f"WhatItIs / Solution: {str(dos.get('solutionDetail') or c.get('whatItIs') or '')[:320]}\n"
                f"CustomerProblemBeingEliminated: {str(dos.get('problemSolved') or '')[:220]}\n"
                f"PhysicalForm: {str(dos.get('physicalForm') or '')[:140]}\n"
                f"RiskCatch: {str(c.get('riskCatch') or '')[:180]}"
            )
        prompt = (
            "Audit each venture idea against the founder's Anti-Goals below.\n"
            "CRITICAL RULE: Distinguish carefully between:\n"
            "  (A) Operational burdens THE FOUNDER'S BUSINESS ITSELF must perform (TRUE conflict: conflicts=true).\n"
            "  (B) Customer pain points that the software/product AUTOMATES or ELIMINATES (NOT a conflict: conflicts=false).\n"
            "Example: A self-hosted software tool whose problem statement says customers currently suffer 'manual ops fire drills' "
            "does NOT conflict with 'Low-margin manual labor fulfillment' (conflicts=false).\n\n"
            f"Founder Anti-Goals:\n{ag_block}\n\n"
            "Return strict JSON: "
            "{\"verdicts\": [{\"ideaId\": \"...\", \"antiGoalId\": \"...\", \"antiGoalName\": \"...\", "
            "\"conflicts\": true|false, \"confidence\": 0.0-1.0, \"reason\": \"concise 1-sentence explanation\"}]}.\n"
            "Include a verdict for every (idea, antiGoal) pair that has any plausible topical or keyword overlap.\n\n"
            "Ideas:\n" + "\n---\n".join(items_txt)
        )
        try:
            res = chat_json(prompt, ollama_url=ollama_url, model=llm_model, temperature=0.1, num_ctx=num_ctx)
            for v in res.get("verdicts") or []:
                if not isinstance(v, dict):
                    continue
                iid = str(v.get("ideaId") or "").strip()
                aid = str(v.get("antiGoalId") or "").strip()
                aname = str(v.get("antiGoalName") or ag_by_id.get(aid) or "").strip()
                if not iid or not aname:
                    continue
                try:
                    conf = max(0.0, min(1.0, float(v.get("confidence", 0.85))))
                except (TypeError, ValueError):
                    conf = 0.85
                verdicts.append({
                    "ideaId": iid,
                    "antiGoalId": aid,
                    "antiGoalName": aname,
                    "conflicts": bool(v.get("conflicts")),
                    "confidence": round(conf, 3),
                    "reason": str(v.get("reason") or "").strip()[:280],
                    "source": "local_gemma",
                })
        except Exception:
            continue

    conflicts = [v for v in verdicts if v["conflicts"] and v["confidence"] >= 0.65]
    cleared = [v for v in verdicts if not v["conflicts"] and v["confidence"] >= 0.65]
    return {
        "scannedCount": len(active_ideas),
        "antiGoalsCount": len(anti_goals),
        "verdicts": verdicts,
        "conflicts": conflicts,
        "cleared": cleared,
        "model": llm_model,
        "generatedAt": utc_now_iso(),
    }


def audit_anti_goals_standalone(
    *,
    opportunity_id: str | None = None,
    ollama_url: str = DEFAULT_OLLAMA_URL,
    llm_model: str | None = None,
    memory_profile: str = "auto",
    report_path: Path = DEFAULT_REPORT_PATH,
) -> dict[str, Any]:
    """Run semantic Anti-Goal verification via local Ollama Gemma (with deterministic fallback if offline)."""
    state = db.read_state_readonly()
    meta = meta_loader.load_meta_bundle()
    sg = db.get_self_graph()
    ideas = state.get("candidates") or []
    if opportunity_id:
        ideas = [c for c in ideas if str(c.get("id") or "") == str(opportunity_id).strip()]

    try:
        preflight = check_ollama_status(
            ollama_url=ollama_url,
            llm_model=llm_model,
            memory_profile=memory_profile,
        )
        if not preflight.get("reachable"):
            raise OllamaSetupError(str(preflight.get("error") or "Ollama unreachable"))
        resolved_llm = str(preflight.get("llmModel") or llm_model or "").strip()
        if not resolved_llm:
            raise OllamaSetupError("No local Gemma chat model installed in Ollama.")
        active_profile = preflight.get("activeProfile") or resolve_memory_profile(memory_profile)
        eff_ctx = int(active_profile.get("numCtx") or 8192)
        audit = run_anti_goal_semantic_audit(
            ideas=ideas,
            self_graph=sg,
            ollama_url=ollama_url,
            llm_model=resolved_llm,
            batch_size=int(active_profile.get("leakBatchSize") or 4),
            num_ctx=eff_ctx,
        )
        # Merge into existing hygiene_report.json without clobbering wedge/resource sections
        existing: dict[str, Any] = {}
        if report_path.is_file():
            try:
                existing = json.loads(report_path.read_text(encoding="utf-8"))
                if not isinstance(existing, dict):
                    existing = {}
            except (OSError, json.JSONDecodeError):
                existing = {}
        prev_verdicts = ((existing.get("antiGoalAudit") or {}).get("verdicts") or []) if isinstance(existing.get("antiGoalAudit"), dict) else []
        by_key = {(str(v.get("ideaId") or ""), str(v.get("antiGoalName") or "").lower()): v for v in prev_verdicts if isinstance(v, dict)}
        for v in audit["verdicts"]:
            by_key[(str(v.get("ideaId") or ""), str(v.get("antiGoalName") or "").lower())] = v
        merged_verdicts = list(by_key.values())
        merged_audit = {
            **audit,
            "verdicts": merged_verdicts,
            "conflicts": [v for v in merged_verdicts if v.get("conflicts") and float(v.get("confidence", 0)) >= 0.65],
            "cleared": [v for v in merged_verdicts if not v.get("conflicts") and float(v.get("confidence", 0)) >= 0.65],
        }
        existing["antiGoalAudit"] = merged_audit
        if "ok" not in existing:
            existing["ok"] = True
        _atomic_write_json(report_path, existing)
        return {
            "ok": True,
            "engine": "local_gemma",
            "ollamaReachable": True,
            "llmModel": resolved_llm,
            "antiGoalAudit": merged_audit,
        }
    except Exception as exc:
        # Offline fallback: evaluate deterministically with Layer A pain-context matcher
        verdicts = []
        for c in ideas:
            chk = meta_loader.evaluate_self_graph_constraints(c, self_graph=sg, meta=meta)
            for ad in chk.get("advisories") or []:
                verdicts.append({
                    "ideaId": c.get("id"),
                    "antiGoalId": "",
                    "antiGoalName": ad.get("detail"),
                    "conflicts": True,
                    "confidence": 0.75,
                    "reason": "Matched by deterministic multi-token pain-context filter (Ollama offline).",
                    "source": "deterministic_fallback",
                })
        return {
            "ok": True,
            "engine": "deterministic_fallback",
            "ollamaReachable": False,
            "error": str(exc)[:240],
            "antiGoalAudit": {
                "scannedCount": len(ideas),
                "antiGoalsCount": len(sg.get("antiGoals") or []),
                "verdicts": verdicts,
                "conflicts": verdicts,
                "cleared": [],
                "generatedAt": utc_now_iso(),
            },
            "note": "Local Ollama offline — evaluated with deterministic pain-context filter.",
        }


def build_wedge_champions(
    *,
    wedges: list[dict[str, Any]],
    ideas: list[dict[str, Any]],
    state: dict[str, Any],
    meta: dict[str, Any],
    suspect_ids: set[str],
) -> list[dict[str, Any]]:
    by_id = {str(c.get("id") or ""): c for c in ideas if c.get("id")}
    profile = state.get("profile") or meta_loader.get_default_profile(meta)
    buyers = state.get("buyers") or []
    exps = state.get("experiments") or []

    eval_cache: dict[str, dict[str, Any]] = {}
    for cid, cand in by_id.items():
        eval_cache[cid] = meta_loader.evaluate_candidate(cand, profile=profile, meta=meta, buyers=buyers, experiments=exps)

    champions: list[dict[str, Any]] = []
    for w in wedges:
        m_ids = [iid for iid in (w.get("ideaIds") or []) if iid in by_id]
        if not m_ids:
            continue
        ranked = sorted(
            m_ids,
            key=lambda iid: (
                1 if iid in suspect_ids else 0,
                0 if eval_cache[iid].get("limitStatus") == "IN_LIMITS" else 1,
                -(float(eval_cache[iid].get("effectiveScore") or 0)),
                -(float(eval_cache[iid].get("rawScore") or 0)),
                iid,
            ),
        )
        champ_id = ranked[0]
        champ = by_id[champ_id]
        champ_ev = eval_cache[champ_id]
        champions.append({
            "wedgeId": w["wedgeId"],
            "wedgeName": w["wedgeName"],
            "wedgeThesis": w.get("wedgeThesis", ""),
            "ideaCount": len(m_ids),
            "championId": champ_id,
            "championName": champ.get("name", ""),
            "championRawScore": champ_ev.get("rawScore", 0),
            "championEffectiveScore": champ_ev.get("effectiveScore", 0),
            "championLimitStatus": champ_ev.get("limitStatus", "IN_LIMITS"),
            "championSuspect": champ_id in suspect_ids,
        })
    return champions


def run_correlation_pipeline(
    *,
    ollama_url: str = DEFAULT_OLLAMA_URL,
    embed_model: str | None = None,
    llm_model: str | None = None,
    memory_profile: str = "auto",
    num_ctx: int | None = None,
    limit: int = 0,
    target_wedges: int = 12,
    corr_threshold: float = 0.72,
    dup_threshold: float = 0.88,
    resource_threshold: float = 0.82,
    min_raw_score: float = 65.0,
    actor: str = "local_gemma",
    apply: bool = False,
    apply_duplicates: bool = True,
    apply_correlations: bool = False,
    output_path: Path = DEFAULT_REPORT_PATH,
) -> dict[str, Any]:
    t_start = time.monotonic()
    _, resolved_embed, resolved_llm, preflight_status = check_ollama_preflight(
        ollama_url=ollama_url,
        embed_model=embed_model,
        llm_model=llm_model,
        memory_profile=memory_profile,
    )
    active_profile = preflight_status.get("activeProfile") or resolve_memory_profile(memory_profile)
    eff_num_ctx = int(num_ctx) if (num_ctx and int(num_ctx) >= 1024) else int(active_profile.get("numCtx") or 8192)
    eff_embed_batch = int(active_profile.get("embedBatchSize") or 24)
    eff_leak_batch = int(active_profile.get("leakBatchSize") or 4)
    unload_embed = bool(active_profile.get("unloadEmbedAfter"))
    llm_meta = preflight_status.get("selectedLlmMeta") or parse_model_metadata(resolved_llm)

    state = db.read_state_readonly()
    meta = meta_loader.load_meta_bundle()
    all_ideas = state.get("candidates") or []
    all_resources = state.get("resources") or []

    if limit and limit > 0:
        ideas = all_ideas[:limit]
        sel_ids = {c["id"] for c in ideas}
        linked_res = [r for r in all_resources if any(iid in sel_ids for iid in (r.get("dependentIdeaIds") or []))]
        cap_res = max(60, limit * 4)
        if len(linked_res) < cap_res:
            seen_r = {r["id"] for r in linked_res}
            for r in all_resources:
                if r["id"] not in seen_r:
                    linked_res.append(r)
                    seen_r.add(r["id"])
                if len(linked_res) >= cap_res:
                    break
        resources = linked_res[:cap_res]
    else:
        ideas = all_ideas
        resources = all_resources

    t1 = time.monotonic()
    wedge_res = run_wedge_discovery(
        ideas=ideas,
        ollama_url=ollama_url,
        embed_model=resolved_embed,
        llm_model=resolved_llm,
        target_wedges=target_wedges,
        corr_threshold=corr_threshold,
        dup_threshold=dup_threshold,
        batch_size=eff_embed_batch,
        num_ctx=eff_num_ctx,
        unload_embed_after=False,
    )
    wedge_ms = round((time.monotonic() - t1) * 1000, 1)

    t2 = time.monotonic()
    res_canon = run_resource_canonicalization(
        resources=resources,
        ollama_url=ollama_url,
        embed_model=resolved_embed,
        res_threshold=resource_threshold,
        batch_size=eff_embed_batch,
        unload_embed_after=False,
    )
    res_ms = round((time.monotonic() - t2) * 1000, 1)

    t2b = time.monotonic()
    vec_cache: dict[str, dict[str, list[float]]] = {}
    entity_corr = run_entity_and_capability_correlation(
        entities=state.get("entities") or [],
        ideas=ideas,
        ollama_url=ollama_url,
        embed_model=resolved_embed,
        eq_threshold=0.80,
        reuse_threshold=corr_threshold,
        batch_size=eff_embed_batch,
        unload_embed_after=unload_embed,
        out_vectors=vec_cache,
    )
    ent_corr_ms = round((time.monotonic() - t2b) * 1000, 1)

    t3 = time.monotonic()
    leak_res = run_leak_prescreener(
        ideas=all_ideas,
        state=state,
        meta=meta,
        ollama_url=ollama_url,
        llm_model=resolved_llm,
        min_raw_score=min_raw_score,
        batch_size=eff_leak_batch,
        num_ctx=eff_num_ctx,
        max_scan=limit if (limit and limit > 0) else None,
    )
    leak_ms = round((time.monotonic() - t3) * 1000, 1)

    t4 = time.monotonic()
    anti_goal_res = run_anti_goal_semantic_audit(
        ideas=all_ideas,
        self_graph=db.get_self_graph(),
        ollama_url=ollama_url,
        llm_model=resolved_llm,
        batch_size=eff_leak_batch,
        num_ctx=eff_num_ctx,
        max_scan=limit if (limit and limit > 0) else None,
    )
    anti_goal_ms = round((time.monotonic() - t4) * 1000, 1)

    suspect_id_set = {s["ideaId"] for s in (leak_res.get("suspects") or [])}
    wedge_champions = build_wedge_champions(
        wedges=wedge_res["wedges"],
        ideas=ideas,
        state=state,
        meta=meta,
        suspect_ids=suspect_id_set,
    )

    t5 = time.monotonic()
    circuit_audit = run_circuit_hygiene_audit(
        state,
        meta,
        entity_vectors=vec_cache.get("entity_vectors"),
        idea_vectors=vec_cache.get("idea_vectors"),
    )
    circuit_audit_ms = round((time.monotonic() - t5) * 1000, 1)

    norm_actor = db.normalize_actor(actor, default="local_gemma")
    report: dict[str, Any] = {
        "ok": True,
        "generatedAt": utc_now_iso(),
        "mode": "apply" if apply else "dry-run",
        "actor": norm_actor,
        "models": {
            "ollamaUrl": ollama_url,
            "embedModel": resolved_embed,
            "llmModel": resolved_llm,
            "llmQuantization": llm_meta.get("quantization"),
            "llmParamBillions": llm_meta.get("paramBillions"),
            "llmEstimatedRamGb": llm_meta.get("estimatedRamGb"),
            "llmFits16gb": llm_meta.get("fits16gb"),
            "memoryProfile": active_profile.get("id"),
            "hostRamGb": preflight_status.get("hostRamGb"),
            "llmNumCtx": eff_num_ctx,
            "llmTemperature": 0.2,
        },
        "scope": {
            "ideasTotalInDb": len(all_ideas),
            "ideasProcessed": len(ideas),
            "resourcesTotalInDb": len(all_resources),
            "resourcesProcessed": len(resources),
            "limitFlag": limit or None,
        },
        "timingsMs": {
            "wedgeDiscovery": wedge_ms,
            "resourceCanonicalization": res_ms,
            "entityCorrelation": ent_corr_ms,
            "leakPrescreen": leak_ms,
            "antiGoalAudit": anti_goal_ms,
            "circuitAudit": circuit_audit_ms,
            "total": round((time.monotonic() - t_start) * 1000, 1),
        },
        "wedgeDiscovery": wedge_res,
        "wedgeChampions": wedge_champions,
        "resourceCanonicalization": res_canon,
        "entityCorrelations": entity_corr,
        "leakPrescreen": leak_res,
        "antiGoalAudit": anti_goal_res,
        "circuitAudit": circuit_audit,
        "knockoutSuspects": leak_res["suspects"],
        "correlatedPairs": wedge_res["correlatedPairs"],
        "nearDuplicates": wedge_res["nearDuplicates"],
    }

    _atomic_write_json(output_path, report)

    applied_result = None
    if apply:
        applied_result = db.apply_hygiene_report(
            report,
            actor=norm_actor,
            dry_run=False,
            apply_duplicates=apply_duplicates,
            apply_correlations=apply_correlations,
        )
        report["applied"] = applied_result

    return report


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Local Ollama Gemma correlation & corpus hygiene analyzer for Aibo."
    )
    parser.add_argument("--ollama-url", default=DEFAULT_OLLAMA_URL, help=f"Local Ollama URL (default: {DEFAULT_OLLAMA_URL})")
    parser.add_argument("--embed-model", default=None, help="Explicit Ollama embedding model name or quant tag (e.g. embeddinggemma:300m-qat-q8_0)")
    parser.add_argument("--llm-model", default=None, help="Explicit Ollama Gemma variant/quant tag (e.g. gemma4:e4b, gemma4:12b, gemma4:26b, gemma4:31b)")
    parser.add_argument("--profile", default="auto", choices=["auto", "compact_16gb", "balanced_24gb", "full_32gb_plus"], help="Memory profile for 16GB/24GB/32GB+ systems (default: auto)")
    parser.add_argument("--num-ctx", type=int, default=None, help="Override Ollama context window tokens (default: profile-based 4096/8192/16384)")
    parser.add_argument("--limit", type=int, default=0, help="Process only the first N ideas (0 = all)")
    parser.add_argument("--wedges", type=int, default=12, help="Target Buyer-Problem wedge cluster count")
    parser.add_argument("--corr-threshold", type=float, default=0.72, help="Minimum cosine similarity for synergy correlations")
    parser.add_argument("--dup-threshold", type=float, default=0.88, help="Minimum cosine similarity for near-duplicates")
    parser.add_argument("--resource-threshold", type=float, default=0.82, help="Minimum cosine similarity for resource families")
    parser.add_argument("--min-raw-score", type=float, default=65.0, help="Minimum raw score for knockout pre-screening")
    parser.add_argument("--actor", default="local_gemma", help="Actor recorded in agent_runs")
    parser.add_argument("--output", default=str(DEFAULT_REPORT_PATH), help="Output report JSON path")
    parser.add_argument("--apply", action="store_true", help="Apply reviewable audit notes to SQLite (otherwise dry-run)")
    parser.add_argument("--apply-correlations", action="store_true", help="When used with --apply, also attach synergy correlation notes")
    parser.add_argument("--from-report", default=None, help="Apply an existing hygiene_report.json without re-running Ollama")
    parser.add_argument("--status-only", action="store_true", help="Check local Ollama availability and exit")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.status_only:
        st = check_ollama_status(
            ollama_url=args.ollama_url,
            embed_model=args.embed_model,
            llm_model=args.llm_model,
            memory_profile=args.profile,
        )
        print(json.dumps(st, ensure_ascii=False, indent=2))
        return 0 if st["ok"] else 2

    if args.from_report:
        rep_path = Path(args.from_report)
        report = json.loads(rep_path.read_text(encoding="utf-8"))
        applied = db.apply_hygiene_report(
            report,
            actor=args.actor,
            dry_run=not args.apply,
            apply_correlations=args.apply_correlations,
        )
        print(json.dumps(applied, ensure_ascii=False, indent=2))
        return 0

    try:
        report = run_correlation_pipeline(
            ollama_url=args.ollama_url,
            embed_model=args.embed_model,
            llm_model=args.llm_model,
            memory_profile=args.profile,
            num_ctx=args.num_ctx,
            limit=args.limit,
            target_wedges=args.wedges,
            corr_threshold=args.corr_threshold,
            dup_threshold=args.dup_threshold,
            resource_threshold=args.resource_threshold,
            min_raw_score=args.min_raw_score,
            actor=args.actor,
            apply=bool(args.apply),
            apply_correlations=bool(args.apply_correlations),
            output_path=Path(args.output),
        )
    except OllamaSetupError as exc:
        out = {"ok": False, "error": str(exc), "setupCommands": exc.commands}
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return 2

    summary_out: dict[str, Any] = {
        "ok": True,
        "mode": report["mode"],
        "reportPath": str(Path(args.output)),
        "models": report["models"],
        "scope": report["scope"],
        "timingsMs": report["timingsMs"],
        "counts": {
            "wedges": len(report["wedgeDiscovery"]["wedges"]),
            "correlatedPairs": len(report["correlatedPairs"]),
            "nearDuplicates": len(report["nearDuplicates"]),
            "proposedResourceFamilies": len(report["resourceCanonicalization"]["proposedFamilies"]),
            "leakScanned": report["leakPrescreen"]["scannedCount"],
            "knockoutSuspects": len(report["knockoutSuspects"]),
        },
    }
    if "applied" in report:
        summary_out["applied"] = report["applied"]
    else:
        summary_out["nextStep"] = (
            f"Review {args.output}, then run: python3 scripts/local_hygiene.py --apply --from-report {args.output} --actor {args.actor}"
        )
    print(json.dumps(summary_out, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
