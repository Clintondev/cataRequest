/**
 * IndexedDB wrapper for network-auditor.
 * Database: "network-auditor-db" v1
 * Object store: "records"
 */

const DB_NAME = 'network-auditor-db';
const DB_VERSION = 1;
const STORE_NAME = 'records';

let _db = null;

/**
 * Opens (or returns cached) the IndexedDB database.
 * Creates the "records" object store with required indexes on first run.
 * @returns {Promise<IDBDatabase>}
 */
export function openDB() {
  if (_db) return Promise.resolve(_db);

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, {
          keyPath: 'id',
          autoIncrement: false,
        });

        store.createIndex('sessionId',    'sessionId',    { unique: false });
        store.createIndex('timestamp',    'timestamp',    { unique: false });
        store.createIndex('url',          'url',          { unique: false });
        store.createIndex('method',       'method',       { unique: false });
        store.createIndex('status',       'status',       { unique: false });
        store.createIndex('mimeType',     'mimeType',     { unique: false });
        store.createIndex('resourceType', 'resourceType', { unique: false });
        store.createIndex('isBinary',     'isBinary',     { unique: false });
      }
    };

    request.onsuccess = (event) => {
      _db = event.target.result;

      _db.onversionchange = () => {
        _db.close();
        _db = null;
      };

      resolve(_db);
    };

    request.onerror = (event) => {
      reject(new Error(`Failed to open IndexedDB: ${event.target.error}`));
    };
  });
}

/**
 * Wraps an IDBRequest in a Promise.
 * @param {IDBRequest} request
 * @returns {Promise<any>}
 */
function promisifyRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror  = () => reject(request.error);
  });
}

/**
 * Saves a CaptureRecord to the database.
 * @param {Object} record - Must have an `id` field (UUID).
 * @returns {Promise<void>}
 */
export async function saveRecord(record) {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  const store = tx.objectStore(STORE_NAME);
  await promisifyRequest(store.add(record));
}

/**
 * Returns a paginated list of records for a given session, ordered by timestamp DESC.
 * @param {Object} options
 * @param {string} options.sessionId
 * @param {number} [options.offset=0]
 * @param {number} [options.limit=50]
 * @returns {Promise<Object[]>}
 */
export async function getRecords({ sessionId, offset = 0, limit = 50 }) {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, 'readonly');
  const store = tx.objectStore(STORE_NAME);
  const index = store.index('sessionId');

  return new Promise((resolve, reject) => {
    const range = IDBKeyRange.only(sessionId);
    const request = index.getAll(range);

    request.onsuccess = (event) => {
      const allRecords = event.target.result;
      // Sort by timestamp descending (newest first)
      allRecords.sort((a, b) => b.timestamp - a.timestamp);
      // Apply pagination
      const results = allRecords.slice(offset, offset + limit);
      resolve(results);
    };

    request.onerror = () => reject(request.error);
  });
}

/**
 * Deletes all records belonging to a session.
 * @param {string} sessionId
 * @returns {Promise<void>}
 */
export async function deleteSession(sessionId) {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  const store = tx.objectStore(STORE_NAME);
  const index = store.index('sessionId');

  return new Promise((resolve, reject) => {
    const range = IDBKeyRange.only(sessionId);
    const request = index.openCursor(range);

    request.onsuccess = (event) => {
      const cursor = event.target.result;
      if (!cursor) {
        resolve();
        return;
      }
      cursor.delete();
      cursor.continue();
    };

    request.onerror = () => reject(request.error);
  });
}

/**
 * Deletes all records with a timestamp older than the given threshold.
 * @param {number} olderThanMs - Epoch milliseconds threshold
 * @returns {Promise<number>} Number of deleted records
 */
export async function deleteOldSessions(olderThanMs) {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  const store = tx.objectStore(STORE_NAME);
  const index = store.index('timestamp');

  return new Promise((resolve, reject) => {
    let deleted = 0;
    const range = IDBKeyRange.upperBound(olderThanMs, false);
    const request = index.openCursor(range);

    request.onsuccess = (event) => {
      const cursor = event.target.result;
      if (!cursor) {
        resolve(deleted);
        return;
      }
      cursor.delete();
      deleted++;
      cursor.continue();
    };

    request.onerror = () => reject(request.error);
  });
}

/**
 * Counts the number of records for a given session.
 * @param {string} sessionId
 * @returns {Promise<number>}
 */
export async function countRecords(sessionId) {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, 'readonly');
  const store = tx.objectStore(STORE_NAME);
  const index = store.index('sessionId');
  const range = IDBKeyRange.only(sessionId);
  return promisifyRequest(index.count(range));
}

/**
 * Returns an array of all unique session IDs in the database.
 * @returns {Promise<string[]>}
 */
export async function getAllSessionIds() {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, 'readonly');
  const store = tx.objectStore(STORE_NAME);
  const index = store.index('sessionId');

  return new Promise((resolve, reject) => {
    const ids = [];
    const seen = new Set();
    const request = index.openCursor();

    request.onsuccess = (event) => {
      const cursor = event.target.result;
      if (!cursor) {
        resolve(ids);
        return;
      }
      const sid = cursor.value.sessionId;
      if (!seen.has(sid)) {
        seen.add(sid);
        ids.push(sid);
      }
      cursor.continue();
    };

    request.onerror = () => reject(request.error);
  });
}
