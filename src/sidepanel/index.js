// @ts-check
// 侧边栏：选根目录、填本机路径、列出各期；选中一期后开始填写、看进度。

import { MSG } from '../shared/messages.js';
import { STEP_LABEL, PLATFORM_LABEL, PLATFORM_FINAL } from '../shared/status.js';
import { normalizeConf, PLATFORM_IDS, PLATFORM_NAMES } from '../conf/load.js';
import { buildDebugReport, countProblems } from '../shared/debug-report.js';
import { commonRange, checkSchedule, fmt, SCHEDULE_LIMITS } from '../conf/schedule-limits.js';
import {
  CONF_NAME, pickRoot, loadRoot, regrant, loadPath, savePath,
  normalizePath, checkPath, absolutePath, scanEpisodes, fileExists,
} from './folder.js';

/** @param {string} id */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
const pathInput = /** @type {HTMLInputElement} */ ($('rootPath'));
const modeSelect = /** @type {HTMLSelectElement} */ ($('mode'));
const debugToggle = /** @type {HTMLInputElement} */ ($('debug'));

/** @type {FileSystemDirectoryHandle | null} */
let root = null;
/** @type {import('./folder.js').Episode[]} */
let episodes = [];
/** @type {import('./folder.js').Episode | null} */
let current = null;
/** @type {import('../conf/load.js').NormalizedConf | null} */
let conf = null;
/** @type {Record<string, string[]>} 平台 → 缺失的文件 */
let missing = {};
/** @type {Set<string>} 勾选的平台 */
let picked = new Set();
/** @type {any} 后台的任务快照 */
let jobSnap = null;

const themeSelect = /** @type {HTMLSelectElement} */ ($('theme'));
/** @param {string | null} value */
function applyTheme(value) {
  const theme = value === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  themeSelect.value = theme;
}
applyTheme(localStorage.getItem('theme'));
themeSelect.addEventListener('change', () => {
  applyTheme(themeSelect.value);
  localStorage.setItem('theme', themeSelect.value);
});
window.addEventListener('storage', (event) => {
  if (event.key === 'theme' || event.key === null) applyTheme(localStorage.getItem('theme'));
});

// ---------- 根目录 ----------

/** @param {FileSystemDirectoryHandle} handle */
async function useRoot(handle) {
  root = handle;
  $('aiGuide').removeAttribute('open');
  $('rootName').textContent = handle.name;
  $('btnRegrant').classList.add('hidden');
  $('btnRescan').classList.remove('hidden');
  renderPathHint();
  await rescan();
}

async function rescan() {
  if (!root) return;
  setEpisodesMessage('扫描中…');
  try {
    episodes = await scanEpisodes(root);
  } catch (e) {
    setEpisodesMessage(`扫描失败：${errMsg(e)}`);
    return;
  }
  if (!episodes.length) {
    setEpisodesMessage(`没找到 ${CONF_NAME}（会往下找 3 层）`);
    await selectEpisode(null);
    return;
  }
  const key = current?.segments.join('/');
  await selectEpisode(episodes.find((e) => e.segments.join('/') === key) || null);
}

function renderPathHint() {
  const problem = checkPath(pathInput.value, root);
  $('pathHint').textContent = problem;
  $('pathHint').className = problem ? 'hint warn' : 'hint';
}

// ---------- 各期列表 ----------

/** @param {string} text */
function setEpisodesMessage(text) {
  $('episodes').replaceChildren(el('li', 'empty', text));
}

function renderEpisodes() {
  const list = $('episodes');
  list.replaceChildren();
  for (const ep of episodes) {
    const li = el('li');
    li.append(el('div', 'name', episodeTitle(ep)));
    li.append(el('div', 'meta', `${ep.segments.join(' / ') || '（根目录）'} · ${new Date(ep.mtime).toLocaleString('zh-CN')}`));
    if (ep.error) li.append(el('div', 'bad', ep.error));
    if (ep === current) li.classList.add('active');
    li.onclick = () => selectEpisode(ep);
    list.append(li);
  }
}

/** @param {import('./folder.js').Episode} ep */
function episodeTitle(ep) {
  return (typeof ep.conf?.title === 'string' && ep.conf.title) || ep.segments.at(-1) || root?.name || '';
}

/** @param {import('./folder.js').Episode | null} ep */
async function selectEpisode(ep) {
  current = ep;
  conf = ep && !ep.error ? normalizeConf(ep.conf) : null;
  missing = {};
  $('detail').classList.toggle('hidden', !ep);
  $('probeResult').textContent = '';
  $('actionResult').textContent = '';
  if (episodes.length) renderEpisodes();
  if (!ep) return;

  $('detailTitle').textContent = episodeTitle(ep);
  $('detailDir').textContent = '/' + [root?.name, ...ep.segments].join('/');

  // 检查配置里写的文件是否都在
  if (conf) {
    for (const [id, p] of Object.entries(conf.platforms)) {
      const lost = [];
      for (const rel of new Set(Object.values(p.files))) if (!(await fileExists(ep.handle, rel))) lost.push(rel);
      if (lost.length) missing[id] = lost;
    }
    picked = new Set(Object.values(conf.platforms).filter((p) => p.enabled).map((p) => p.id));
  } else picked = new Set();
  renderConfMessages();
  renderPicks();
  renderSchedule();
  renderButtons();
}

function renderConfMessages() {
  const list = $('confMessages');
  list.replaceChildren();
  if (current?.error) list.append(el('li', 'err', current.error));
  if (!conf) return;
  for (const e of conf.errors) list.append(el('li', 'err', e));
  for (const w of conf.warnings) list.append(el('li', 'warn', w));
  for (const [id, lost] of Object.entries(missing)) {
    list.append(el('li', 'warn', `${PLATFORM_NAMES[/** @type {keyof typeof PLATFORM_NAMES} */ (id)]}：文件夹里找不到 ${lost.join('、')}`));
  }
}

function renderPicks() {
  const box = $('platformPicks');
  box.replaceChildren();
  for (const id of PLATFORM_IDS) {
    const p = conf?.platforms[id];
    const label = el('label', p ? '' : 'off');
    const input = /** @type {HTMLInputElement} */ (el('input'));
    input.type = 'checkbox';
    input.disabled = !p;
    input.checked = picked.has(id);
    input.onchange = () => {
      if (input.checked) picked.add(id); else picked.delete(id);
      renderSchedule();
      renderButtons();
    };
    label.append(input, document.createTextNode(p ? PLATFORM_NAMES[id] : `${PLATFORM_NAMES[id]}（未配置）`));
    box.append(label);
  }
}

function renderSchedule() {
  const info = $('scheduleInfo');
  info.className = 'hint';
  if (!conf) { info.textContent = ''; return; }
  const ids = [...picked];
  const scheduled = ids.filter((id) => conf?.platforms[/** @type {keyof typeof PLATFORM_NAMES} */ (id)]?.schedule);
  if (!scheduled.length) { info.textContent = ''; return; }
  const lines = [];
  const range = commonRange(scheduled);
  if (range) {
    lines.push(range.earliest <= range.latest
      ? `本期可定时范围：${fmt(range.earliest)} 到 ${fmt(range.latest)}`
      : '所选平台的定时范围没有交集');
  }
  const problems = [];
  for (const id of scheduled) {
    const p = conf.platforms[/** @type {keyof typeof PLATFORM_NAMES} */ (id)];
    const iso = /** @type {string} */ (p?.schedule);
    lines.push(`${p?.name}：${fmt(Date.parse(iso))}${id === 'youtube' ? '（在 Studio 手动设置）' : ''}`);
    const problem = checkSchedule(id, iso);
    if (problem) problems.push(`${p?.name}${problem}`);
  }
  const unverified = scheduled.filter((id) => SCHEDULE_LIMITS[id] && !SCHEDULE_LIMITS[id].verified).map((id) => PLATFORM_NAMES[/** @type {keyof typeof PLATFORM_NAMES} */ (id)]);
  if (unverified.length) lines.push(`（${unverified.join('、')}的定时范围还没实测，按保守值计算）`);
  if (problems.length) { lines.push(...problems); info.className = 'hint warn'; }
  info.textContent = lines.join('\n');
  info.style.whiteSpace = 'pre-line';
}

function renderButtons() {
  const running = !!jobSnap?.running;
  const canStart = !!conf && !conf.errors.length && picked.size > 0 && !running;
  /** @type {HTMLButtonElement} */ ($('btnStart')).disabled = !canStart;
  $('btnStop').classList.toggle('hidden', !running);
  /** @type {HTMLButtonElement} */ ($('btnLogin')).disabled = running;
}

// ---------- 检查路径 ----------

async function probe() {
  if (!current) return;
  if (!pathInput.value.trim()) return showHint('probeResult', 'err', '还没有填本机路径');
  const path = absolutePath(pathInput.value, current.segments, CONF_NAME);
  const btn = /** @type {HTMLButtonElement} */ ($('btnProbe'));
  btn.disabled = true;
  showHint('probeResult', '', `正在检查 ${path} …`);
  try {
    const r = await send({ type: MSG.PROBE_PATH, path });
    if (!r.ok) showHint('probeResult', 'err', `检查失败：${r.error}`);
    else if (r.size !== current.confSize) {
      showHint('probeResult', 'err', `路径不对：这个位置的文件是 ${r.size} 字节，文件夹里的 ${CONF_NAME} 是 ${current.confSize} 字节。请检查本机路径。`);
    } else showHint('probeResult', 'ok', `路径正确：上传框收到了 ${r.name}（${r.size} 字节）`);
  } finally {
    btn.disabled = false;
  }
}

// ---------- 开始、停止、检查登录 ----------

async function startJob() {
  if (!current || !conf || conf.errors.length) return;
  const pathProblem = checkPath(pathInput.value, root);
  if (!pathInput.value.trim()) return showHint('actionResult', 'err', '还没有填本机路径');
  if (pathProblem && !confirm(`${pathProblem}\n\n仍然继续吗？`)) return;
  const ep = current;
  /** @type {Record<string, any>} */
  const platforms = {};
  for (const id of PLATFORM_IDS) {
    const p = conf.platforms[id];
    if (!p || !picked.has(id)) continue;
    /** @type {Record<string, string>} */
    const files = {};
    for (const [use, rel] of Object.entries(p.files)) {
      const parts = rel.split('/').filter((x) => x && x !== '.');
      files[use] = absolutePath(pathInput.value, [...ep.segments, ...parts.slice(0, -1)], parts.at(-1) || '');
    }
    platforms[id] = { fields: p.fields, files, relFiles: p.files, missingFiles: missing[id] || [], schedule: p.schedule };
  }
  const r = await send({ type: MSG.START, job: { title: episodeTitle(ep), mode: modeSelect.value, debug: debugToggle.checked, platforms } });
  if (!r.ok) showHint('actionResult', 'err', r.error);
  else showHint('actionResult', '', '已开始：上传页在后台打开，你可以继续做别的');
}

async function checkLoginState() {
  const ids = [...picked].length ? [...picked] : PLATFORM_IDS;
  const btn = /** @type {HTMLButtonElement} */ ($('btnLogin'));
  btn.disabled = true;
  showHint('actionResult', '', '正在检查登录…');
  try {
    const r = await send({ type: MSG.CHECK_LOGIN, platforms: ids });
    if (!r.ok) return showHint('actionResult', 'err', r.error);
    /** @type {[string, { ok: boolean, reason: string }][]} */
    const entries = Object.entries(r.result);
    const parts = entries.map(([id, { ok, reason }]) => `${PLATFORM_NAMES[/** @type {keyof typeof PLATFORM_NAMES} */ (id)]}${ok ? '已登录' : `未登录（${reason}）`}`);
    const allOk = entries.every(([, v]) => v.ok);
    showHint('actionResult', allOk ? 'ok' : 'warn', parts.join('，'));
  } finally {
    btn.disabled = !!jobSnap?.running;
  }
}

// ---------- 填写进度 ----------

const STEP_ICON = { pending: '·', running: '…', ok: '✓', mismatch: '≠', skipped: '–', failed: '✕' };

/** @param {any} snap */
function renderJob(snap) {
  jobSnap = snap;
  renderButtons();
  $('jobSection').classList.toggle('hidden', !snap);
  if (!snap) return;
  $('jobTitle').textContent = snap.title;
  const list = Object.values(snap.platforms);
  const doneCount = list.filter((p) => PLATFORM_FINAL.includes(/** @type {any} */ (p).status)).length;
  $('jobState').textContent = snap.running ? `进行中 ${doneCount}/${list.length}` : `已结束 · ${new Date(snap.finishedAt || snap.startedAt).toLocaleTimeString('zh-CN')}`;
  const box = $('jobCards');
  box.replaceChildren();
  for (const p of /** @type {any[]} */ (list)) box.append(platformCard(p));
  renderDebug(snap);
}

/** 调试日志：开始时打开了调试开关才显示；结束后才能复制（进行中也能复制，内容不全） */
/** @param {any} snap */
function renderDebug(snap) {
  const on = !!snap.request?.debug;
  $('debugBox').classList.toggle('hidden', !on);
  if (!on) return;
  const n = countProblems(snap);
  $('debugSummary').textContent = snap.running
    ? `记录中… 已有 ${n} 条问题记录`
    : n ? `共 ${n} 条问题记录（带页面快照）` : '没有失败或不一致的步骤；也可以复制完整步骤记录';
}

async function copyDebug() {
  if (!jobSnap) return;
  const text = buildDebugReport(jobSnap, { version: chrome.runtime.getManifest().version, userAgent: navigator.userAgent });
  const btn = /** @type {HTMLButtonElement} */ ($('btnCopyDebug'));
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = `已复制（${Math.round(text.length / 1024)} KB）`;
  } catch {
    // 剪贴板不可用时退回到选中文本
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    btn.textContent = '已复制';
  }
  setTimeout(() => { btn.textContent = '复制日志'; }, 2500);
}

/** @param {any} p 平台状态 */
function platformCard(p) {
  const card = el('div', `pcard ${p.status}`);
  const head = el('div', 'head');
  head.append(el('span', 'name', p.name), el('span', 'badge', /** @type {Record<string, string>} */ (PLATFORM_LABEL)[p.status] || p.status));
  const finished = PLATFORM_FINAL.includes(p.status);
  if (p.tabId != null) head.append(button('查看', 'ghost', () => send({ type: MSG.FOCUS_TAB, platform: p.id })));
  if (finished) head.append(button('重试', 'ghost', () => sendRetry({ type: MSG.RETRY_PLATFORM, platform: p.id })));
  card.append(head);
  if (p.status === 'uploading' && p.progress != null) {
    const bar = el('div', 'progress');
    const fill = el('div');
    fill.style.width = `${p.progress}%`;
    bar.append(fill);
    card.append(bar);
  }
  if (p.detail) card.append(el('div', 'pdetail', p.detail));
  const steps = el('ul', 'steps');
  for (const s of p.steps) {
    const li = el('li', s.status);
    li.append(el('span', 'icon', /** @type {Record<string, string>} */ (STEP_ICON)[s.status] || '·'));
    li.append(el('span', '', `${s.name}${s.status === 'pending' || s.status === 'ok' ? '' : ` · ${/** @type {Record<string, string>} */ (STEP_LABEL)[s.status]}`}`));
    if (finished && p.tabId != null && (s.status === 'failed' || s.status === 'mismatch')) {
      const retry = button('重试这一步', 'retry', () => sendRetry({ type: MSG.RETRY_STEP, platform: p.id, step: s.id }));
      li.append(retry);
    } else li.append(el('span'));
    if (s.detail) li.append(el('span', 'sdetail', s.detail));
    steps.append(li);
  }
  card.append(steps);
  return card;
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === MSG.JOB_UPDATE) renderJob(msg.job);
});

// ---------- 工具 ----------

/**
 * 发消息给后台，统一成 { ok, ... } 的回复。
 * @param {any} msg
 * @returns {Promise<any>}
 */
async function send(msg) {
  try {
    return (await chrome.runtime.sendMessage(msg)) || { ok: false, error: '后台没有响应' };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

/** @param {any} msg */
async function sendRetry(msg) {
  showHint('retryError', '', '');
  const result = await send(msg);
  if (!result.ok) showHint('retryError', 'err', result.error);
}

/** @param {string} id @param {string} kind @param {string} text */
function showHint(id, kind, text) {
  $(id).className = kind ? `hint ${kind}` : 'hint';
  $(id).textContent = text;
}

/**
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 */
function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** @param {string} text @param {string} className @param {() => any} onClick */
function button(text, className, onClick) {
  const b = /** @type {HTMLButtonElement} */ (el('button', className, text));
  b.onclick = (e) => { e.stopPropagation(); onClick(); };
  return b;
}

/** @param {unknown} e */
const errMsg = (e) => String(/** @type {Error} */ (e)?.message || e);

// ---------- 初始化 ----------

$('copyPrompt').onclick = async () => {
  try {
    const response = await fetch(new URL('../../docs/ai-publishing-prompt.md', import.meta.url));
    if (!response.ok) throw new Error('未能读取提示词');
    await navigator.clipboard.writeText(await response.text());
    showHint('copyStatus', 'ok', '已复制。作品准备好后，回来选择文件夹。');
  } catch (e) {
    showHint('copyStatus', 'err', errMsg(e));
  }
};

$('btnPick').onclick = async () => {
  try {
    await useRoot(await pickRoot());
  } catch (e) {
    if (/** @type {Error} */ (e).name !== 'AbortError') alert(`选择失败：${errMsg(e)}`);
  }
};
$('btnRegrant').onclick = async () => {
  const { handle } = await loadRoot();
  if (handle && (await regrant(handle))) await useRoot(handle);
};
$('btnRescan').onclick = () => rescan();
$('btnProbe').onclick = () => probe();
$('btnStart').onclick = () => startJob();
$('btnStop').onclick = async () => {
  const result = await send({ type: MSG.STOP });
  showHint('actionResult', result.ok ? '' : 'err', result.ok ? '已请求停止插件操作' : result.error);
};
$('btnLogin').onclick = () => checkLoginState();

pathInput.addEventListener('input', renderPathHint);
pathInput.addEventListener('change', async () => {
  pathInput.value = normalizePath(pathInput.value);
  await savePath(pathInput.value);
  renderPathHint();
});
modeSelect.addEventListener('change', () => chrome.storage.local.set({ mode: modeSelect.value }));
debugToggle.addEventListener('change', () => chrome.storage.local.set({ debug: debugToggle.checked }));
$('btnCopyDebug').onclick = () => copyDebug();

(async () => {
  const stored = await chrome.storage.local.get(['mode', 'debug']);
  modeSelect.value = stored.mode === 'sequential' ? 'sequential' : 'parallel';
  debugToggle.checked = stored.debug === true;
  pathInput.value = await loadPath();
  const r = await send({ type: MSG.GET_JOB });
  if (r.ok) renderJob(r.job);
  const { handle, permission } = await loadRoot();
  if (!handle) {
    return;
  }
  if (permission === 'granted') {
    await useRoot(handle);
  } else {
    $('rootName').textContent = handle.name;
    $('btnRegrant').classList.remove('hidden');
    setEpisodesMessage('浏览器重启后需要重新授权，点「重新授权」');
    renderPathHint();
  }
})();
