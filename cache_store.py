#!/usr/bin/env python3
"""
Aibo — Thread-Safe In-Memory Cache Layer (30-Minute Stale-While-Revalidate)
Caches pre-serialized JSON bytes, gzipped payloads, and ETags in RAM for fast
browser refreshes at 10,000–100,000+ ideas without SQLite read/JSON serialization overhead.
"""

from __future__ import annotations

import datetime as dt
import gzip
import hashlib
import json
import os
import threading
import time
from dataclasses import dataclass
from typing import Any
from collections.abc import Callable

DEFAULT_TTL_SECONDS = max(
    5,
    int(os.environ.get("AIBO_CACHE_TTL_SEC") or os.environ.get("VENTURE_OS_CACHE_TTL_SEC", "1800")),
)


def _utc_now_iso() -> str:
    return dt.datetime.now(dt.UTC).isoformat(timespec="seconds")


@dataclass
class CacheEntry:
    key: str
    data: Any
    json_bytes: bytes
    gzip_bytes: bytes
    etag: str
    built_at_mono: float
    built_at_iso: str
    db_scope: str
    db_sig: str
    build_ms: float
    version: int


class ServerCache:
    """
    Coalesced in-memory Stale-While-Revalidate cache keyed by logical endpoint key
    and scoped by active DB path (`db_scope`) so ephemeral test DBs stay isolated.
    """

    def __init__(self, ttl_seconds: int = DEFAULT_TTL_SECONDS) -> None:
        self.ttl_seconds = max(5, int(ttl_seconds))
        self._lock = threading.RLock()
        self._entries: dict[str, CacheEntry] = {}
        self._inflight: dict[str, threading.Event] = {}
        self._bg_revalidating: set[str] = set()
        self._version = 0
        self._last_invalidation_reason = "boot"
        self._refresher_stop: threading.Event | None = None
        self._refresher_thread: threading.Thread | None = None

    def set_ttl(self, ttl_seconds: int) -> None:
        with self._lock:
            self.ttl_seconds = max(5, int(ttl_seconds))

    def _serialize(self, key: str, data: Any, db_scope: str, db_sig: str, t0: float, version: int) -> CacheEntry:
        json_str = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        json_bytes = json_str.encode("utf-8")
        gzip_bytes = gzip.compress(json_bytes, compresslevel=5)
        etag = f'"{hashlib.sha1(json_bytes).hexdigest()[:16]}"'
        build_ms = round((time.monotonic() - t0) * 1000.0, 2)
        return CacheEntry(
            key=key,
            data=data,
            json_bytes=json_bytes,
            gzip_bytes=gzip_bytes,
            etag=etag,
            built_at_mono=time.monotonic(),
            built_at_iso=_utc_now_iso(),
            db_scope=db_scope,
            db_sig=db_sig,
            build_ms=build_ms,
            version=version,
        )

    def _build_and_store(
        self,
        key: str,
        builder: Callable[[], Any],
        db_scope: str,
        sig_getter: Callable[[], str] | None,
    ) -> CacheEntry:
        t0 = time.monotonic()
        with self._lock:
            start_ver = self._version
        sig_before = sig_getter() if sig_getter else ""
        data = builder()
        sig_after = sig_getter() if sig_getter else sig_before
        entry = self._serialize(key, data, db_scope, sig_after or sig_before, t0, start_ver)
        with self._lock:
            # Store unless an explicit mutation invalidated the cache mid-build
            if self._version == start_ver or key not in self._entries:
                self._entries[key] = entry
        return entry

    def get_or_build(
        self,
        key: str,
        builder: Callable[[], Any],
        *,
        force_refresh: bool = False,
        db_scope: str = "",
        sig_getter: Callable[[], str] | None = None,
    ) -> tuple[CacheEntry, str]:
        """
        Return `(CacheEntry, cache_status)` where `cache_status` is one of:
          - HIT: fresh RAM hit
          - STALE-REVALIDATING: returned stale RAM instantly while refreshing in background
          - MISS: cold build or DB path changed
          - REFRESHED: explicit synchronous force_refresh
        """
        cur_sig = sig_getter() if sig_getter else ""
        now = time.monotonic()
        wait_ev: threading.Event | None = None
        is_owner = False

        with self._lock:
            entry = self._entries.get(key)
            same_scope = bool(entry is not None and (not db_scope or entry.db_scope == db_scope))
            if entry is not None and not same_scope:
                # Different SQLite DB file (e.g., ephemeral unit test): isolate immediately
                self._entries.pop(key, None)
                entry = None

            if entry is not None and not force_refresh:
                age = now - entry.built_at_mono
                sig_changed = bool(cur_sig and entry.db_sig and cur_sig != entry.db_sig)
                if age < self.ttl_seconds and not sig_changed:
                    return entry, "HIT"

                # SWR: return cached bytes immediately and trigger ONE coalesced background refresh
                if key not in self._bg_revalidating and key not in self._inflight:
                    self._bg_revalidating.add(key)

                    def _bg_job() -> None:
                        try:
                            self._build_and_store(key, builder, db_scope, sig_getter)
                        except Exception:
                            pass
                        finally:
                            with self._lock:
                                self._bg_revalidating.discard(key)

                    t = threading.Thread(target=_bg_job, name=f"vos-swr-{key}", daemon=True)
                    t.start()
                return entry, "STALE-REVALIDATING"

            # Cold miss or explicit force_refresh: coalesce concurrent callers
            if key in self._inflight:
                wait_ev = self._inflight[key]
            else:
                wait_ev = threading.Event()
                self._inflight[key] = wait_ev
                is_owner = True

        if not is_owner and wait_ev is not None:
            wait_ev.wait(timeout=30.0)
            with self._lock:
                built = self._entries.get(key)
            if built is not None and (not db_scope or built.db_scope == db_scope):
                return built, "REFRESHED" if force_refresh else "HIT"

        try:
            built = self._build_and_store(key, builder, db_scope, sig_getter)
            return built, "REFRESHED" if force_refresh else "MISS"
        finally:
            if is_owner and wait_ev is not None:
                with self._lock:
                    cur_ev = self._inflight.get(key)
                    if cur_ev is wait_ev:
                        self._inflight.pop(key, None)
                    wait_ev.set()

    def invalidate_all(self, reason: str = "mutation") -> None:
        with self._lock:
            self._version += 1
            self._last_invalidation_reason = reason
            self._entries.clear()

    def invalidate_keys(self, keys: tuple[str, ...] | list[str], reason: str = "mutation") -> None:
        with self._lock:
            self._version += 1
            self._last_invalidation_reason = reason
            for k in keys:
                self._entries.pop(k, None)

    def start_background_refresher(
        self,
        builders: dict[str, Callable[[], Any]],
        *,
        scope_getter: Callable[[], str],
        sig_getter: Callable[[], str],
        poll_sec: int = 60,
    ) -> None:
        with self._lock:
            if self._refresher_thread and self._refresher_thread.is_alive():
                return
            stop_ev = threading.Event()
            self._refresher_stop = stop_ev

            def _loop() -> None:
                # Warm primary keys immediately without blocking HTTP socket bind
                scope = scope_getter()
                for k, fn in builders.items():
                    if stop_ev.is_set():
                        return
                    try:
                        self.get_or_build(k, fn, force_refresh=False, db_scope=scope, sig_getter=sig_getter)
                    except Exception:
                        pass

                interval = max(10, int(poll_sec))
                while not stop_ev.wait(timeout=interval):
                    cur_scope = scope_getter()
                    cur_sig = sig_getter()
                    now = time.monotonic()
                    for k, fn in builders.items():
                        if stop_ev.is_set():
                            return
                        with self._lock:
                            entry = self._entries.get(k)
                            needs = (
                                entry is None
                                or entry.db_scope != cur_scope
                                or (now - entry.built_at_mono) >= self.ttl_seconds
                                or (cur_sig and entry.db_sig and cur_sig != entry.db_sig)
                            )
                        if needs:
                            try:
                                self._build_and_store(k, fn, cur_scope, sig_getter)
                            except Exception:
                                pass

            th = threading.Thread(target=_loop, name="vos-cache-refresher", daemon=True)
            self._refresher_thread = th
            th.start()

    def stop_background_refresher(self) -> None:
        with self._lock:
            if self._refresher_stop is not None:
                self._refresher_stop.set()

    def status(self, db_scope: str = "") -> dict[str, Any]:
        now = time.monotonic()
        with self._lock:
            entries_out: dict[str, Any] = {}
            for k, e in sorted(self._entries.items()):
                if db_scope and e.db_scope != db_scope:
                    continue
                age = max(0.0, now - e.built_at_mono)
                entries_out[k] = {
                    "etag": e.etag,
                    "ageSec": round(age, 1),
                    "stale": age >= self.ttl_seconds,
                    "builtAt": e.built_at_iso,
                    "buildMs": e.build_ms,
                    "jsonBytes": len(e.json_bytes),
                    "gzipBytes": len(e.gzip_bytes),
                    "dbSig": e.db_sig,
                }
            return {
                "ok": True,
                "ttlSeconds": self.ttl_seconds,
                "version": self._version,
                "lastInvalidationReason": self._last_invalidation_reason,
                "revalidatingKeys": sorted(self._bg_revalidating),
                "entries": entries_out,
            }


DEFAULT_CACHE = ServerCache()


def invalidate_all(reason: str = "mutation") -> None:
    """Invalidate all entries in the default process-wide ServerCache."""
    DEFAULT_CACHE.invalidate_all(reason=reason)
