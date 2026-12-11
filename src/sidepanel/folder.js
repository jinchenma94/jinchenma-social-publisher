// @ts-check
// 成品根目录：文件夹授权的保存与恢复、本机路径、扫描各期。

import { idbGet, idbSet } from '../shared/idb.js';

const HANDLE_KEY = 'rootHandle';
const PATH_KEY = 'rootPath';
export const CONF_NAME = 'pub-conf.json';
const MAX_DEPTH = 3;

/**
 * @typedef {object} Episode
 * @property {string[]} segments     相对于根目录的目录名序列
 * @property {FileSystemDirectoryHandle} handle
 * @property {number} mtime          pub-conf.json 的修改时间
 * @property {number} confSize       pub-conf.json 的字节数（检查路径时用）
 * @property {any} [conf]            解析后的配置
 * @property {string} [error]        解析失败的原因
 */

/** 让用户选择根目录，并保存授权。 */
export async function pickRoot() {
  // @ts-ignore showDirectoryPicker 在 Chrome 里可用
  const handle = /** @type {FileSystemDirectoryHandle} */ (await window.showDirectoryPicker({ id: 'pub-root', mode: 'read' }));
  await idbSet(HANDLE_KEY, handle);
  return handle;
}

/**
 * 读取保存过的根目录及其授权状态。
 * @returns {Promise<{ handle: FileSystemDirectoryHandle | null, permission: PermissionState | null }>}
 */
export async function loadRoot() {
  /** @type {FileSystemDirectoryHandle | undefined} */
  const handle = await idbGet(HANDLE_KEY);
  if (!handle) return { handle: null, permission: null };
  // @ts-ignore queryPermission 在 Chrome 里可用
  const permission = await handle.queryPermission({ mode: 'read' });
  return { handle, permission };
}

/**
 * 重新授权（必须在用户点击里调用）。
 * @param {FileSystemDirectoryHandle} handle
 */
export async function regrant(handle) {
  // @ts-ignore requestPermission 在 Chrome 里可用
  return (await handle.requestPermission({ mode: 'read' })) === 'granted';
}

export async function loadPath() {
  const r = await chrome.storage.local.get(PATH_KEY);
  return /** @type {string} */ (r[PATH_KEY] || '');
}

/** @param {string} path */
export async function savePath(path) {
  await chrome.storage.local.set({ [PATH_KEY]: normalizePath(path) });
}

/** 去掉首尾空白和末尾的斜杠（根目录 "/" 除外）。 @param {string} path */
export function normalizePath(path) {
  const p = path.trim();
  if (/^[A-Za-z]:[\\/]/.test(p)) {
    return p.slice(0, 3) + p.slice(3).replace(/[\\/]+$/, '');
  }
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

/**
 * 粗查路径：返回问题描述，没问题返回空字符串。
 * @param {string} path
 * @param {FileSystemDirectoryHandle | null} handle
 */
export function checkPath(path, handle) {
  const p = normalizePath(path);
  if (!p) return '还没有填本机路径';
  if (!p.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(p)) return '要填绝对路径，比如 /Volumes/NAS/视频导出';
  if (handle) {
    const last = p.split(/[\\/]/).pop();
    if (last !== handle.name) return `路径最后一级是「${last}」，但选中的文件夹叫「${handle.name}」`;
  }
  return '';
}

/**
 * 拼出某期里某个文件的本机绝对路径。
 * @param {string} rootPath
 * @param {string[]} segments
 * @param {string} fileName
 */
export function absolutePath(rootPath, segments, fileName) {
  const sep = rootPath.includes('\\') ? '\\' : '/';
  return [normalizePath(rootPath), ...segments, fileName].join(sep);
}

/**
 * 从根目录往下找所有含 pub-conf.json 的目录，按修改时间倒序。
 * 找到 pub-conf.json 的目录不再往下找。
 * @param {FileSystemDirectoryHandle} root
 * @returns {Promise<Episode[]>}
 */
export async function scanEpisodes(root) {
  /** @type {Episode[]} */
  const out = [];
  /** @param {FileSystemDirectoryHandle} dir @param {string[]} segments */
  async function walk(dir, segments) {
    /** @type {FileSystemFileHandle | null} */
    let confHandle = null;
    /** @type {[string, FileSystemDirectoryHandle][]} */
    const subdirs = [];
    // @ts-ignore entries() 在 Chrome 里可用
    for await (const [name, h] of dir.entries()) {
      if (name.startsWith('.')) continue;
      if (h.kind === 'file' && name === CONF_NAME) confHandle = h;
      else if (h.kind === 'directory') subdirs.push([name, h]);
    }
    if (confHandle) {
      const file = await confHandle.getFile();
      /** @type {Episode} */
      const ep = { segments, handle: dir, mtime: file.lastModified, confSize: file.size };
      try {
        ep.conf = JSON.parse(await file.text());
      } catch (e) {
        ep.error = `${CONF_NAME} 不是合法的 JSON：${/** @type {Error} */ (e).message}`;
      }
      out.push(ep);
      return;
    }
    if (segments.length >= MAX_DEPTH) return;
    for (const [name, h] of subdirs) await walk(h, [...segments, name]);
  }
  await walk(root, []);
  return out.sort((a, b) => b.mtime - a.mtime);
}

/**
 * 某期目录里的相对路径是否存在。
 * @param {FileSystemDirectoryHandle} dir
 * @param {string} relPath 用 / 分隔
 */
export async function fileExists(dir, relPath) {
  const parts = relPath.split('/').filter((p) => p && p !== '.');
  if (parts.some((p) => p === '..')) return false;
  try {
    let cur = dir;
    for (const p of parts.slice(0, -1)) cur = await cur.getDirectoryHandle(p);
    await cur.getFileHandle(/** @type {string} */ (parts.at(-1)));
    return true;
  } catch {
    return false;
  }
}
