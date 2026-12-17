// @ts-check
// 极简 IndexedDB 键值存储：用来保存文件夹授权（FileSystemDirectoryHandle 不能放进 chrome.storage）。

const DB_NAME = 'content-publisher';
const STORE = 'kv';

/** @returns {Promise<IDBDatabase>} */
function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * @param {'readonly' | 'readwrite'} mode
 * @param {(store: IDBObjectStore) => IDBRequest} fn
 */
async function run(mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

/** @param {string} key */
export const idbGet = (key) => run('readonly', (s) => s.get(key));

/** @param {string} key */
export const idbDelete = (key) => run('readwrite', (s) => s.delete(key));

/** @param {string} key @param {any} value */
export const idbSet = (key, value) => run('readwrite', (s) => s.put(value, key));
