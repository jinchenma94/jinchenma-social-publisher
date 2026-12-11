// @ts-check
// 后台标签页：打开时不抢焦点，等加载完再返回。

/**
 * @param {string} url
 * @param {{ timeout?: number }} [opts]
 * @returns {Promise<chrome.tabs.Tab>}
 */
export async function openBackgroundTab(url, { timeout = 30000 } = {}) {
  const browser = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
  const tab = await chrome.tabs.create({ url, active: false, windowId: browser.id });
  const tabId = /** @type {number} */ (tab.id);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error(`页面加载超时：${url}`));
    }, timeout);
    /** @param {number} id @param {chrome.tabs.TabChangeInfo} info */
    function onUpdated(id, info) {
      if (id !== tabId || info.status !== 'complete') return;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve(undefined);
    }
    chrome.tabs.onUpdated.addListener(onUpdated);
    // 页面可能在注册监听前就加载完了
    chrome.tabs.get(tabId).then((t) => t.status === 'complete' && onUpdated(tabId, { status: 'complete' }));
  });
  return tab;
}
