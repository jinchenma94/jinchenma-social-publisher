// @ts-check

import { ADAPTERS } from '../platforms/index.js';
import { Page } from '../platforms/page.js';
import { detach } from '../cdp/session.js';
import { openBackgroundTab } from './tabs.js';

/**
 * 检查登录：打开上传页看是否被跳到登录页，看完就关掉。
 * 结果里带原因，方便判断是真没登录还是页面变了。
 * @param {string[]} platforms
 */
export async function checkLogin(platforms) {
  /** @type {Record<string, { ok: boolean, reason: string }>} */
  const out = {};
  await Promise.all(platforms.map(async (id) => {
    const ad = ADAPTERS[id];
    if (!ad) return;
    /** @type {number | null} */
    let tabId = null;
    try {
      const tab = await openBackgroundTab(ad.uploadUrl);
      tabId = /** @type {number} */ (tab.id);
      const page = new Page(tabId);
      await page.prepare();
      const ok = await ad.isLoggedIn(page);
      let reason = '';
      if (!ok) {
        const url = await page.url().catch(() => '');
        reason = /login|passport|signin|sign_in/i.test(url)
          ? '被跳到了登录页'
          : `页面上没找到视频上传框（停在 ${url.slice(0, 80)}）`;
      }
      out[id] = { ok, reason };
    } catch (e) {
      out[id] = { ok: false, reason: `检查出错：${/** @type {Error} */ (e).message}` };
    } finally {
      if (tabId != null) {
        await detach(tabId);
        await chrome.tabs.remove(tabId).catch(() => {});
      }
    }
  }));
  return out;
}
