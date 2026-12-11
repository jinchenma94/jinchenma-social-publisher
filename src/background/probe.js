// @ts-check
// 检查路径：在后台打开插件自带的测试页，把文件交给它的上传框，读回文件名和大小。
// 侧边栏用读回的大小和文件夹里的实际大小对比，确认用户填的绝对路径是对的。

import { openBackgroundTab } from './tabs.js';
import { detach } from '../cdp/session.js';
import { evaluate } from '../cdp/dom.js';
import { setFiles } from '../cdp/files.js';

/**
 * @param {string} absolutePath
 * @returns {Promise<{ name: string, size: number }>}
 */
export async function probePath(absolutePath) {
  const tab = await openBackgroundTab(chrome.runtime.getURL('src/probe/probe.html'));
  const tabId = /** @type {number} */ (tab.id);
  try {
    await setFiles(tabId, `document.getElementById('file')`, [absolutePath]);
    const result = await evaluate(
      tabId,
      `(() => { const f = document.getElementById('file').files[0]; return f ? { name: f.name, size: f.size } : null; })()`,
    );
    if (!result) throw new Error('上传框没有收到文件');
    return result;
  } finally {
    await detach(tabId);
    await chrome.tabs.remove(tabId).catch(() => {});
  }
}
