// @ts-check
// 插件后台：点工具栏图标打开工作页；处理工作页发来的指令。
// 填写流程跑在这里，关掉工作页也不会中断。

import { MSG } from '../shared/messages.js';
import { PLATFORM, PLATFORM_LABEL } from '../shared/status.js';
import { probePath } from './probe.js';
import * as job from './job.js';
import { checkLogin } from './login.js';

const WORKSPACE_PATH = 'src/sidepanel/index.html';
let openingWorkspace = null;

async function openWorkspace(tab) {
  const url = chrome.runtime.getURL(WORKSPACE_PATH);
  const matches = (await chrome.tabs.query({ url })).filter(t => t.incognito === tab.incognito);
  const existing = matches.find(t => t.windowId === tab.windowId) || matches[0];
  if (existing?.id != null) {
    await chrome.tabs.update(existing.id, { active: true });
    if (existing.windowId !== tab.windowId) await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ windowId: tab.windowId, url, active: true });
  }
}

chrome.action.onClicked.addListener(async (tab) => {
  openingWorkspace ??= openWorkspace(tab).finally(() => { openingWorkspace = null; });
  await openingWorkspace;
});

const SNAPSHOT_KEY = 'job';

// ---------- 状态同步：存进 session 存储（后台被回收后可恢复），并推给工作页 ----------

/** @type {ReturnType<typeof setTimeout> | null} */
let pending = null;
job.setHooks({
  onChange() {
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      const snap = job.getJob();
      if (!snap) return;
      chrome.storage.session.set({ [SNAPSHOT_KEY]: snap }).catch(() => {});
      chrome.runtime.sendMessage({ type: MSG.JOB_UPDATE, job: snap }).catch(() => { /* 工作页没开 */ });
      updateBadge(snap);
      keepAlive(snap.running);
    }, 150);
  },
  onFinish(snap) {
    notify(snap);
  },
});

const ready = chrome.storage.session.get(SNAPSHOT_KEY).then((r) => job.restore(r[SNAPSHOT_KEY] || null)).catch(() => {});

// ---------- 消息 ----------

/** @type {Record<string, (msg: any) => Promise<any>>} */
const handlers = {
  [MSG.PROBE_PATH]: async (msg) => ({ ok: true, ...(await probePath(msg.path)) }),
  [MSG.CHECK_LOGIN]: async (msg) => ({ ok: true, result: await checkLogin(msg.platforms) }),
  [MSG.START]: async (msg) => { job.start(msg.job); return { ok: true }; },
  [MSG.STOP]: async () => { job.stop(); return { ok: true }; },
  [MSG.RETRY_PLATFORM]: async (msg) => { await job.retryPlatform(msg.platform); return { ok: true }; },
  [MSG.RETRY_STEP]: async (msg) => { await job.retryStep(msg.platform, msg.step); return { ok: true }; },
  [MSG.RESET]: async () => {
    job.reset();
    if (pending) clearTimeout(pending);
    pending = null;
    keepAlive(false);
    await Promise.all([
      chrome.storage.session.remove(SNAPSHOT_KEY),
      chrome.action.setBadgeText({ text: '' }),
      chrome.notifications.clear('job-done'),
    ]);
    return { ok: true };
  },
  [MSG.GET_JOB]: async () => ({ ok: true, job: job.getJob() }),
  [MSG.FOCUS_TAB]: async (msg) => {
    const tabId = job.getJob()?.platforms[msg.platform]?.tabId;
    if (tabId == null) throw new Error('这个平台还没有打开标签页');
    const tab = await chrome.tabs.update(tabId, { active: true });
    if (tab?.windowId != null) await chrome.windows.update(tab.windowId, { focused: true });
    return { ok: true };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handler = handlers[msg?.type];
  if (!handler) return false;
  ready
    .then(() => handler(msg))
    .then(sendResponse)
    .catch((e) => sendResponse({ ok: false, error: String(e?.message || e) }));
  return true; // 异步回复
});

// ---------- 工具栏徽标：进行中显示「完成数/总数」，结束显示 ✓ 或 ! ----------

/** @param {import('./job.js').JobSnapshot} snap */
function updateBadge(snap) {
  const all = Object.values(snap.platforms);
  const done = all.filter((p) => [PLATFORM.READY, PLATFORM.CHECK].includes(/** @type {any} */ (p.status))).length;
  const bad = all.some((p) => p.status !== PLATFORM.READY);
  if (snap.running) {
    chrome.action.setBadgeText({ text: `${done}/${all.length}` });
    chrome.action.setBadgeBackgroundColor({ color: '#2563eb' });
  } else {
    chrome.action.setBadgeText({ text: bad ? '!' : '✓' });
    chrome.action.setBadgeBackgroundColor({ color: bad ? '#b91c1c' : '#15803d' });
  }
}

// ---------- 结束通知 ----------

/** @param {import('./job.js').JobSnapshot} snap */
function notify(snap) {
  const all = Object.values(snap.platforms);
  const ready = all.filter((p) => p.status === PLATFORM.READY).map((p) => p.name);
  const other = all.filter((p) => p.status !== PLATFORM.READY)
    .map((p) => `${p.name}（${/** @type {Record<string, string>} */ (PLATFORM_LABEL)[p.status] || p.status}）`);
  chrome.notifications.create('job-done', {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    priority: 2,
    title: other.length ? `${snap.title}：${other.length} 个平台需要处理` : `${snap.title}：全部待你发布`,
    message: [ready.length ? `待你发布：${ready.join('、')}` : '', other.length ? `需要处理：${other.join('、')}` : ''].filter(Boolean).join('\n'),
  }).catch?.(() => {});
}

// 点通知：切到第一个需要看的平台
chrome.notifications.onClicked.addListener(async (id) => {
  if (id !== 'job-done') return;
  const snap = job.getJob();
  if (!snap) return;
  const list = Object.values(snap.platforms);
  const target = list.find((p) => p.status !== PLATFORM.READY && p.tabId != null) || list.find((p) => p.tabId != null);
  if (target?.tabId == null) return;
  const tab = await chrome.tabs.update(target.tabId, { active: true }).catch(() => null);
  if (tab?.windowId != null) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
});

// ---------- 任务进行中保持后台不被回收 ----------

/** @type {ReturnType<typeof setInterval> | null} */
let heartbeat = null;
/** @param {boolean} running */
function keepAlive(running) {
  if (running && !heartbeat) heartbeat = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
  if (!running && heartbeat) { clearInterval(heartbeat); heartbeat = null; }
}
