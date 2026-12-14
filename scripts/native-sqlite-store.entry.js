import { Capacitor } from '@capacitor/core';
import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';

(async function installVtbSQLiteBridge() {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;

  const DATABASE = 'vtb_inspection';
  const LEGACY_NAME = 'VTB_InspectionDB';
  const STORES = ['formData', 'referentielStore', 'photoStore'];
  const originalFactory = window.indexedDB;
  const originalOpen = originalFactory.open.bind(originalFactory);
  const sqlite = new SQLiteConnection(CapacitorSQLite);
  let connection;
  // IndexedDB serializes overlapping transactions; keep the native SQLite connection serialized too.
  let sqliteTransactionTail = Promise.resolve();

  const request = () => ({ result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null });
  const fire = (handler, target) => { if (typeof handler === 'function') handler({ target, preventDefault() {} }); };
  let resolveBridge, rejectBridge;
  const bridgeReady = new Promise((resolve, reject) => { resolveBridge = resolve; rejectBridge = reject; });
  function replaceIndexedDBOpen(openHandler) {
    try { originalFactory.open = openHandler; } catch (_) {}
    if (originalFactory.open !== openHandler) {
      Object.defineProperty(Object.getPrototypeOf(originalFactory), 'open', {
        configurable: true, writable: true, value: openHandler
      });
    }
  }
  // Install synchronously before app.js runs: its first indexedDB.open waits for native initialization.
  replaceIndexedDBOpen(function () {
    const req = request();
    bridgeReady.then(database => { req.result = database; fire(req.onsuccess, req); }).catch(error => { req.error = error; fire(req.onerror, req); });
    return req;
  });

  function toBase64(bytes) {
    let binary = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) binary += String.fromCharCode(...bytes.subarray(i, i + step));
    return btoa(binary);
  }
  function fromBase64(value) {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  async function pack(value) {
    if (value === undefined) return { __vtb_type: 'Undefined' };
    if (value instanceof Date) return { __vtb_type: 'Date', data: value.toISOString() };
    if (value instanceof Blob) return { __vtb_type: 'Blob', type: value.type, data: toBase64(new Uint8Array(await value.arrayBuffer())) };
    if (value instanceof ArrayBuffer) return { __vtb_type: 'ArrayBuffer', data: toBase64(new Uint8Array(value)) };
    if (ArrayBuffer.isView(value)) return { __vtb_type: 'TypedArray', name: value.constructor.name, data: toBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) };
    if (Array.isArray(value)) return Promise.all(value.map(pack));
    if (value && typeof value === 'object') {
      const out = {};
      for (const [key, item] of Object.entries(value)) out[key] = await pack(item);
      return out;
    }
    return value;
  }
  function unpack(value) {
    if (Array.isArray(value)) return value.map(unpack);
    if (value && typeof value === 'object') {
      if (value.__vtb_type === 'Undefined') return undefined;
      if (value.__vtb_type === 'Date') return new Date(value.data);
      if (value.__vtb_type === 'Blob') return new Blob([fromBase64(value.data)], { type: value.type || '' });
      if (value.__vtb_type === 'ArrayBuffer') return fromBase64(value.data).buffer;
      if (value.__vtb_type === 'TypedArray') {
        const bytes = fromBase64(value.data);
        const Ctor = window[value.name] || Uint8Array;
        return new Ctor(bytes.buffer);
      }
      const out = {};
      for (const [key, item] of Object.entries(value)) out[key] = unpack(item);
      return out;
    }
    return value;
  }
  const keyOf = value => String(value);

  async function openConnection() {
    const state = await sqlite.isConnection(DATABASE, false);
    if (state.result) {
      connection = await sqlite.retrieveConnection(DATABASE, false);
    } else {
      // A WebView reload can reset the JS connection registry while the native plugin
      // still holds the old connection. Close that stale native handle before recreating it.
      await sqlite.closeConnection(DATABASE, false).catch(() => {});
      connection = await sqlite.createConnection(DATABASE, false, 'no-encryption', 1, false);
    }
    const opened = await connection.isDBOpen();
    if (!opened.result) await connection.open();
    await connection.execute(
      'CREATE TABLE IF NOT EXISTS vtb_records (store_name TEXT NOT NULL, record_key TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (store_name, record_key));' +
      'CREATE TABLE IF NOT EXISTS vtb_meta (meta_key TEXT PRIMARY KEY, meta_value TEXT NOT NULL);'
    );
  }

  function idbRequestResult(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = event => resolve(event.target.result);
      req.onerror = event => reject(event.target.error || req.error || new Error('Lecture IndexedDB impossible'));
    });
  }
  async function readLegacyStore(database, storeName) {
    if (!database.objectStoreNames.contains(storeName)) return [];
    const tx = database.transaction(storeName, 'readonly');
    return idbRequestResult(tx.objectStore(storeName).getAll());
  }
  async function migrateLegacyDatabase() {
    const marker = await connection.query('SELECT meta_value FROM vtb_meta WHERE meta_key = ?', ['legacy_migration_v1']);
    if (marker.values && marker.values.length) return;

    const legacyRequest = originalOpen(LEGACY_NAME);
    const legacyDb = await new Promise((resolve, reject) => {
      legacyRequest.onupgradeneeded = event => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains('formData')) db.createObjectStore('formData', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('referentielStore')) db.createObjectStore('referentielStore', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('photoStore')) {
          const photos = db.createObjectStore('photoStore', { keyPath: 'id' });
          photos.createIndex('inspectionId', 'inspectionId', { unique: false });
        }
      };
      legacyRequest.onsuccess = event => resolve(event.target.result);
      legacyRequest.onerror = () => reject(legacyRequest.error || new Error('Impossible de lire l’ancienne base locale'));
      legacyRequest.onblocked = () => reject(new Error('Fermez les autres fenêtres VTB avant la migration.'));
    });

    try {
      await connection.beginTransaction();
      let expectedRows = 0;
      try {
        // Serialize and insert one record at a time: photos stay as Blob objects in memory
        // until each one is written, instead of accumulating every base64 payload at once.
        for (const storeName of STORES) {
          const records = await readLegacyStore(legacyDb, storeName);
          for (const record of records) {
            if (!record || record.id == null) continue;
            const payload = JSON.stringify(await pack(record));
            await connection.run(
              'INSERT OR REPLACE INTO vtb_records (store_name, record_key, payload) VALUES (?, ?, ?)',
              [storeName, keyOf(record.id), payload], false
            );
            expectedRows++;
          }
        }
        const check = await connection.query('SELECT COUNT(*) AS total FROM vtb_records');
        const total = Number(check.values?.[0]?.total || 0);
        if (total !== expectedRows) throw new Error('Vérification de migration invalide : nombre d’enregistrements différent.');
        await connection.run('INSERT OR REPLACE INTO vtb_meta (meta_key, meta_value) VALUES (?, ?)', ['legacy_migration_v1', JSON.stringify({ migratedAt: Date.now(), records: expectedRows })], false);
        await connection.commitTransaction();
      } catch (error) {
        await connection.rollbackTransaction().catch(() => {});
        throw error;
      }
    } finally {
      legacyDb.close();
    }
  }

  class VtbTransaction {
    constructor(database, names, mode) {
      this.db = database;
      this.names = Array.isArray(names) ? names : [names];
      this.mode = mode || 'readonly';
      this.error = null;
      this.oncomplete = null;
      this.onerror = null;
      this.onabort = null;
      this._tail = Promise.resolve();
      this._pending = 0;
      this._holds = 0;
      this._started = false;
      this._finished = false;
      this._failed = false;
      this._lockPromise = null;
      this._unlock = null;
    }
    objectStore(name) {
      if (!this.names.includes(name)) throw new Error('Object store hors transaction : ' + name);
      return new VtbObjectStore(this, name);
    }
    _enqueue(operation, req, callback) {
      this._pending++;
      if (!this._lockPromise) {
        this._lockPromise = sqliteTransactionTail;
        sqliteTransactionTail = new Promise(resolve => { this._unlock = resolve; });
      }
      this._tail = this._tail.then(async () => {
        await this._lockPromise;
        if (this._failed) throw this.error || new Error('Transaction annulée');
        if (this.mode === 'readwrite' && !this._started) {
          await connection.beginTransaction();
          this._started = true;
        }
        const result = await operation();
        if (req) {
          req.result = result;
          req.error = null;
          if (callback) callback(result);
          fire(req.onsuccess, req);
        }
      }).catch(error => {
        this._failed = true;
        this.error = error;
        if (req) { req.error = error; fire(req.onerror, req); }
        fire(this.onerror, this);
      }).finally(() => {
        this._pending--;
        this._maybeFinish();
      });
      return req;
    }
    _hold() { this._holds++; }
    _release() { this._holds = Math.max(0, this._holds - 1); this._maybeFinish(); }
    _maybeFinish() {
      if (this._finished || this._pending || this._holds) return;
      this._finished = true;
      setTimeout(async () => {
        try {
          await this._tail;
          if (this._failed) {
            if (this._started) await connection.rollbackTransaction().catch(() => {});
            fire(this.onabort, this);
          } else {
            if (this._started) await connection.commitTransaction();
            fire(this.oncomplete, this);
          }
        } catch (error) {
          this.error = error;
          if (this._started) await connection.rollbackTransaction().catch(() => {});
          fire(this.onerror, this);
          fire(this.onabort, this);
        } finally {
          if (this._unlock) { this._unlock(); this._unlock = null; }
        }
      }, 0);
    }
  }

  class VtbObjectStore {
    constructor(tx, name) { this.tx = tx; this.name = name; this.keyPath = 'id'; }
    get(key) {
      const req = request();
      return this.tx._enqueue(async () => {
        const result = await connection.query('SELECT payload FROM vtb_records WHERE store_name = ? AND record_key = ?', [this.name, keyOf(key)]);
        return result.values?.length ? unpack(JSON.parse(result.values[0].payload)) : undefined;
      }, req);
    }
    put(value) {
      const req = request();
      return this.tx._enqueue(async () => {
        if (!value || value.id == null) throw new Error('Clé id manquante pour ' + this.name);
        const payload = JSON.stringify(await pack(value));
        await connection.run('INSERT OR REPLACE INTO vtb_records (store_name, record_key, payload) VALUES (?, ?, ?)', [this.name, keyOf(value.id), payload], false);
        return value.id;
      }, req);
    }
    delete(key) {
      const req = request();
      return this.tx._enqueue(async () => {
        await connection.run('DELETE FROM vtb_records WHERE store_name = ? AND record_key = ?', [this.name, keyOf(key)], false);
        return undefined;
      }, req);
    }
    getAll() {
      const req = request();
      return this.tx._enqueue(async () => {
        const result = await connection.query('SELECT payload FROM vtb_records WHERE store_name = ? ORDER BY record_key', [this.name]);
        return (result.values || []).map(row => unpack(JSON.parse(row.payload)));
      }, req);
    }
    getAllKeys() {
      const req = request();
      return this.tx._enqueue(async () => {
        const result = await connection.query('SELECT record_key FROM vtb_records WHERE store_name = ? ORDER BY record_key', [this.name]);
        return (result.values || []).map(row => row.record_key);
      }, req);
    }
    index(indexName) {
      if (this.name !== 'photoStore' || indexName !== 'inspectionId') throw new Error('Index non pris en charge : ' + indexName);
      return { openKeyCursor: range => this._openCursor(range, true) };
    }
    openCursor() { return this._openCursor(null, false); }
    _openCursor(range, keysOnly) {
      const req = request();
      const tx = this.tx;
      tx._hold();
      let rows = [], position = 0;
      const emit = () => {
        if (position >= rows.length) {
          req.result = null;
          fire(req.onsuccess, req);
          tx._release();
          return;
        }
        const row = rows[position];
        req.result = {
          key: row.record_key,
          primaryKey: row.record_key,
          value: keysOnly ? undefined : unpack(JSON.parse(row.payload)),
          delete: () => {
            const del = request();
            tx._enqueue(async () => {
              await connection.run('DELETE FROM vtb_records WHERE store_name = ? AND record_key = ?', [this.name, row.record_key], false);
            }, del);
            return del;
          },
          continue: () => {
            position++;
            tx._tail = tx._tail.then(() => new Promise(resolve => setTimeout(() => { emit(); resolve(); }, 0)));
          }
        };
        fire(req.onsuccess, req);
      };
      tx._enqueue(async () => {
        try {
          const result = await connection.query('SELECT record_key, payload FROM vtb_records WHERE store_name = ? ORDER BY record_key', [this.name]);
          rows = (result.values || []).filter(row => {
            if (!range) return true;
            const item = unpack(JSON.parse(row.payload));
            const wanted = range.__vtbOnly !== undefined ? range.__vtbOnly : range.lower;
            return item && item.inspectionId === wanted;
          });
          setTimeout(emit, 0);
        } catch (error) {
          req.error = error;
          fire(req.onerror, req);
          tx._release();
          throw error;
        }
      }, null);
      return req;
    }
  }

  class VtbDatabase {
    constructor() {
      this.name = LEGACY_NAME;
      this.version = 4;
      this.onversionchange = null;
      this.objectStoreNames = { contains: name => STORES.includes(name), length: STORES.length };
    }
    transaction(names, mode) { return new VtbTransaction(this, names, mode); }
    createObjectStore(name) { return new VtbObjectStore(new VtbTransaction(this, [name], 'readwrite'), name); }
    close() {}
  }

  try {
    await openConnection();
    await migrateLegacyDatabase();
    const database = new VtbDatabase();
    resolveBridge(database);
    window.__VTB_SQLITE_ACTIVE__ = true;
    console.info('[VTB] Stockage SQLite natif Android actif.');
  } catch (error) {
    console.error('[VTB] Initialisation SQLite impossible :', error);
    window.__VTB_SQLITE_ERROR__ = error;
    rejectBridge(error);
  }
})();
