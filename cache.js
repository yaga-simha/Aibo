// @ts-check
/**
 * Aibo — Persistent In-Browser IndexedDB Cache (30-Min Stale-While-Revalidate)
 * Eliminates synchronous localStorage 5 MB quota freezes and enables instant UI paint
 * on refresh across ideas and cross-project resources.
 */
/**
 * @typedef {{ key: string, data: any, etag: string | null, savedAtMs: number, savedAtIso: string, ttlMs: number, count: number, source: string }} CacheEntry
 * @typedef {{ etag?: string | null, ttlMs?: number, count?: number, source?: string }} CacheSetMeta
 */
/**
 * @param {any} root
 * @param {(root: any) => Record<string, any>} factory
 */
(function (root, factory) {
  const api = factory(root);
  if (root && typeof root === "object") root.VentureCache = api;
  if (typeof window !== "undefined") window.VentureCache = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : /** @type {any} */ (this), /** @param {any} _root */ function (_root) {
  "use strict";

  const DB_NAME = "AiboCacheV1";
  const DB_VERSION = 1;
  const STORE_NAME = "snapshots";
  const DEFAULT_TTL_MS = 30 * 60 * 1000; // 30 minutes

  /** @type {Map<string, CacheEntry>} */
  const memFallback = new Map();
  /** @type {Promise<IDBDatabase | null> | null} */
  let dbPromise = null;

  function hasIndexedDb() {
    try {
      return typeof indexedDB !== "undefined" && indexedDB !== null;
    } catch (_) {
      return false;
    }
  }

  function openDb() {
    if (!hasIndexedDb()) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const target = /** @type {IDBOpenDBRequest | null} */ (e.target);
          const db = target && target.result;
          if (db && !db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: "key" });
          }
        };
        req.onsuccess = (e) => {
          const target = /** @type {IDBOpenDBRequest | null} */ (e.target);
          const db = target && target.result;
          if (!db) {
            resolve(null);
            return;
          }
          db.onversionchange = () => {
            try {
              db.close();
            } catch (_) {}
            dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  /** @param {string} key @returns {Promise<CacheEntry | null>} */
  async function get(key) {
    const cleanKey = String(key || "");
    if (!cleanKey) return null;
    const db = await openDb();
    if (!db) {
      return memFallback.get(cleanKey) || null;
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(cleanKey);
        req.onsuccess = () => resolve(req.result || memFallback.get(cleanKey) || null);
        req.onerror = () => resolve(memFallback.get(cleanKey) || null);
      } catch (_) {
        resolve(memFallback.get(cleanKey) || null);
      }
    });
  }

  /** @param {string} key @param {any} data @param {CacheSetMeta=} meta @returns {Promise<boolean>} */
  async function set(key, data, meta = {}) {
    const cleanKey = String(key || "");
    if (!cleanKey) return false;
    const now = Date.now();
    const record = {
      key: cleanKey,
      data,
      etag: meta.etag || null,
      savedAtMs: now,
      savedAtIso: new Date(now).toISOString(),
      ttlMs: Number(meta.ttlMs || DEFAULT_TTL_MS),
      count: Number(meta.count ?? (Array.isArray(data?.candidates) ? data.candidates.length : Array.isArray(data) ? data.length : 0)),
      source: meta.source || "server"
    };
    memFallback.set(cleanKey, record);

    const db = await openDb();
    if (!db) return true;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const req = store.put(record);
        req.onsuccess = () => resolve(true);
        req.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  /** @param {string} key @returns {Promise<boolean>} */
  async function del(key) {
    const cleanKey = String(key || "");
    memFallback.delete(cleanKey);
    const db = await openDb();
    if (!db) return true;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const req = tx.objectStore(STORE_NAME).delete(cleanKey);
        req.onsuccess = () => resolve(true);
        req.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  async function clear() {
    memFallback.clear();
    const db = await openDb();
    if (!db) return true;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const req = tx.objectStore(STORE_NAME).clear();
        req.onsuccess = () => resolve(true);
        req.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  /** @param {CacheEntry | null | undefined} entry @param {number=} ttlMs @returns {boolean} */
  function isFresh(entry, ttlMs = DEFAULT_TTL_MS) {
    if (!entry || !entry.savedAtMs) return false;
    const limit = Number(ttlMs || entry.ttlMs || DEFAULT_TTL_MS);
    return Date.now() - Number(entry.savedAtMs) < limit;
  }

  /** @param {number | null | undefined} savedAtMs @returns {string} */
  function formatAge(savedAtMs) {
    if (!savedAtMs) return "cold";
    const sec = Math.max(0, Math.round((Date.now() - Number(savedAtMs)) / 1000));
    if (sec < 60) return `${sec}s`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m`;
    const hr = Math.floor(min / 60);
    return `${hr}h ${min % 60}m`;
  }

  async function getStats() {
    const db = await openDb();
    if (!db) {
      return {
        backend: "memory",
        keys: Array.from(memFallback.keys()),
        ttlMs: DEFAULT_TTL_MS
      };
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => {
          /** @type {CacheEntry[]} */
          const rows = Array.isArray(req.result) ? req.result : [];
          resolve({
            backend: "indexeddb",
            ttlMs: DEFAULT_TTL_MS,
            entries: rows.map((r) => ({
              key: r.key,
              etag: r.etag,
              savedAtIso: r.savedAtIso,
              age: formatAge(r.savedAtMs),
              fresh: isFresh(r),
              count: r.count || 0
            }))
          });
        };
        req.onerror = () => resolve({ backend: "indexeddb", ttlMs: DEFAULT_TTL_MS, entries: [] });
      } catch (_) {
        resolve({ backend: "memory", ttlMs: DEFAULT_TTL_MS, entries: [] });
      }
    });
  }

  return {
    DB_NAME,
    STORE_NAME,
    DEFAULT_TTL_MS,
    get,
    set,
    del,
    clear,
    isFresh,
    formatAge,
    getStats
  };
});
