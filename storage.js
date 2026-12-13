'use strict';

// Every heart rate reading is kept in IndexedDB so nothing is lost when the
// page reloads. Readings are keyed by time (Unix ms).
//
// Stores:
//   samples  real readings from the strap: { t, bpm, contact, rr, dev }
//   demo     simulated readings from demo mode (cleared when demo starts)
//   rsc      running speed & cadence from the strap, if it sends them:
//            { t, speed (m/s), cadence, stride (m), distance (m), running }

const SampleStore = (() => {
  const DB_NAME = 'heart-rate-display';
  const STORES = ['samples', 'demo', 'rsc'];
  let dbPromise = null;

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 2);
        req.onupgradeneeded = () => {
          for (const name of STORES) {
            if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: 't' });
          }
        };
        req.onsuccess = () => {
          // Let a newer version of the page (in another tab) upgrade the database.
          req.result.onversionchange = () => { req.result.close(); dbPromise = null; };
          resolve(req.result);
        };
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error('another tab has an older version of this page open. Reload or close it.'));
      });
      dbPromise.catch(() => { dbPromise = null; });
    }
    return dbPromise;
  }

  async function put(store, sample) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite', { durability: 'strict' });
      tx.objectStore(store).put(sample);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Write aborted'));
    });
  }

  // All samples with from <= t <= to, oldest first.
  async function range(store, from, to) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const req = db.transaction(store).objectStore(store).getAll(IDBKeyRange.bound(from, to));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function clear(store) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // Ask the browser not to clear this site's storage when disk space is low.
  async function requestPersistence() {
    try {
      if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
    } catch { /* ignore */ }
    return false;
  }

  async function info() {
    const out = { usage: null, persisted: null };
    try {
      if (navigator.storage && navigator.storage.estimate) out.usage = (await navigator.storage.estimate()).usage;
      if (navigator.storage && navigator.storage.persisted) out.persisted = await navigator.storage.persisted();
    } catch { /* ignore */ }
    return out;
  }

  return { put, range, clear, requestPersistence, info };
})();
