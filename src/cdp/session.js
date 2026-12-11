// @ts-check
// chrome.debugger 连接管理：每个标签页最多一个连接，按需连接，用完断开。

const PROTOCOL_VERSION = '1.3';

/** @type {Set<number>} 当前已连接的标签页 */
const attached = new Set();

chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId != null) attached.delete(source.tabId);
});

/**
 * 连接到标签页（已连接则直接返回）。
 * @param {number} tabId
 */
export async function attach(tabId) {
  if (attached.has(tabId)) return;
  try {
    await chrome.debugger.attach({ tabId }, PROTOCOL_VERSION);
  } catch (e) {
    const msg = String(/** @type {Error} */ (e).message || e);
    // 已经被本插件连上过（比如 service worker 重启后丢了记录），当作已连接
    if (!/already attached/i.test(msg)) throw new Error(`无法连接标签页：${msg}`);
  }
  attached.add(tabId);
}

/**
 * 断开连接；没连接时什么也不做。
 * @param {number} tabId
 */
export async function detach(tabId) {
  if (!attached.has(tabId)) return;
  attached.delete(tabId);
  await chrome.debugger.detach({ tabId }).catch(() => {});
}

/**
 * 发送一条 CDP 命令（会自动连接）。
 * @param {number} tabId
 * @param {string} method
 * @param {object} [params]
 * @returns {Promise<any>}
 */
export async function send(tabId, method, params = {}) {
  await attach(tabId);
  return chrome.debugger.sendCommand({ tabId }, method, params);
}
