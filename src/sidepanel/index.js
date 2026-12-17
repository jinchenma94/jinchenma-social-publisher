// @ts-check
// 工作页：选择作品文件夹，读取配置并显示填写进度。

import { MSG } from '../shared/messages.js';
import { STEP_LABEL, PLATFORM_LABEL, PLATFORM_FINAL } from '../shared/status.js';
import { normalizeConf, DEFAULTS, DECLARATION_OPTIONS, PLATFORM_IDS, PLATFORM_NAMES } from '../conf/load.js';
import { buildDebugReport, buildBriefReport, countProblems } from '../shared/debug-report.js';
import { commonRange, checkSchedule, fmt, SCHEDULE_LIMITS } from '../conf/schedule-limits.js';
import {
  CONF_NAME, pickRoot, clearRoot, loadRoot, regrant, loadPath, savePath,
  normalizePath, checkPath, absolutePath, readEpisode, fileExists,
} from './folder.js';

/** @param {string} id */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
$('version').textContent = 'V' + chrome.runtime.getManifest().version;
const pathInput = /** @type {HTMLInputElement} */ ($('rootPath'));
const sequentialMode = /** @type {HTMLInputElement} */ ($('sequential'));
const developerMode = /** @type {HTMLInputElement} */ ($('developerMode'));

function uploadMode() {
  return sequentialMode.checked ? 'sequential' : 'parallel';
}

/** @type {FileSystemDirectoryHandle | null} */
let root = null;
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

const themeSwitch = /** @type {HTMLInputElement} */ ($('theme'));
/** @param {string | null} value */
function applyTheme(value) {
  const theme = value === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  themeSwitch.checked = theme === 'dark';
}
applyTheme(localStorage.getItem('theme'));
themeSwitch.addEventListener('change', () => {
  const theme = themeSwitch.checked ? 'dark' : 'light';
  applyTheme(theme);
  localStorage.setItem('theme', theme);
});
window.addEventListener('storage', (event) => {
  if (event.key === 'theme' || event.key === null) applyTheme(localStorage.getItem('theme'));
});

// ---------- 根目录 ----------

/** @param {FileSystemDirectoryHandle} handle */
async function useRoot(handle) {
  root = handle;
  $('rootName').textContent = handle.name;
  $('btnRegrant').classList.add('hidden');
  $('btnRescan').classList.remove('hidden');
  renderPathHint();
  await rescan();
}

async function rescan() {
  if (!root) return;
  const selected = root;
  await selectEpisode(null);
  setEpisodesMessage('正在读取作品…');
  try {
    const ep = await readEpisode(selected);
    if (selected !== root) return;
    setEpisodesMessage(ep ? '' : '请把 AI 生成的 pub-conf.json 放进这个文件夹，再点刷新。');
    await selectEpisode(ep);
  } catch (e) {
    if (selected === root) setEpisodesMessage('读取失败：' + errMsg(e));
  }
}

function renderPathHint() {
  const problem = checkPath(pathInput.value, root);
  $('pathHint').textContent = problem;
  $('pathHint').className = problem ? 'hint warn' : 'hint';
}

// ---------- 各期列表 ----------

/** @param {string} text */
function setEpisodesMessage(text) {
  $('episodes').textContent = text;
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

  if (!ep) { picked.clear(); renderButtons(); return; }

  $('detailTitle').textContent = episodeTitle(ep);
  $('detailDir').textContent = '/' + [root?.name, ...ep.segments].join('/');

  // 检查配置里写的文件是否都在
  if (conf) {
    for (const [id, p] of Object.entries(conf.platforms)) {
      const lost = [];
      for (const rel of new Set(Object.values(p.files))) if (!(await fileExists(ep.handle, rel))) lost.push(rel);
      if (ep !== current) return;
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
    const label = el('label', p ? 'switch-row' : 'switch-row off');
    const input = /** @type {HTMLInputElement} */ (el('input', 'switch'));
    input.type = 'checkbox';
    input.setAttribute('role', 'switch');
    input.disabled = !p;
    input.checked = picked.has(id);
    input.onchange = () => {
      if (input.checked) picked.add(id); else picked.delete(id);
      renderSchedule();
      renderButtons();
    };
    const logo = document.createElement('img');
    logo.src = new URL(`../../icons/platforms/${id}.png`, import.meta.url).href;
    logo.width = logo.height = 22;
    logo.alt = '';
    label.append(logo, document.createTextNode(p ? PLATFORM_NAMES[id] : `${PLATFORM_NAMES[id]}（未配置）`), input);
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
  const lines = ['北京时间 UTC+8'];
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
  /** @type {HTMLButtonElement} */ ($('btnReset')).disabled = running;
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
  if (pathProblem) return showHint('actionResult', 'err', pathProblem);
  const ep = current;
  const effective = normalizeConf(ep.conf, preferences);
  const bili = effective.platforms.bilibili?.fields;
  if (picked.has('bilibili') && bili?.type === 'repost' && !bili.source) {
    return showHint('actionResult', 'warn', '本期选择了 B 站转载，请让 AI 在配置中补充转载来源（source），再刷新。');
  }
  /** @type {Record<string, any>} */
  const platforms = {};
  for (const id of PLATFORM_IDS) {
    const p = effective.platforms[id];
    if (!p || !picked.has(id)) continue;
    /** @type {Record<string, string>} */
    const files = {};
    for (const [use, rel] of Object.entries(p.files)) {
      const parts = rel.split('/').filter((x) => x && x !== '.');
      files[use] = absolutePath(pathInput.value, [...ep.segments, ...parts.slice(0, -1)], parts.at(-1) || '');
    }
    platforms[id] = { fields: p.fields, files, relFiles: p.files, missingFiles: missing[id] || [], schedule: p.schedule };
  }
  const r = await send({ type: MSG.START, job: { title: episodeTitle(ep), mode: uploadMode(), debug: developerMode.checked, platforms } });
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
  const on = developerMode.checked && !!snap?.request?.debug;
  $('debugBox').classList.toggle('hidden', !on);
  if (!on) {
    $('fullLog').open = false;
    $('logPreview').value = '';
    return;
  }
  if ($('fullLog').open) $('logPreview').value = fullReport();
  const n = countProblems(snap);
  $('debugSummary').textContent = snap.running
    ? `记录中… 已有 ${n} 条问题记录`
    : n ? `共 ${n} 条问题记录（带页面快照）` : '没有失败或不一致的步骤；也可以复制完整步骤记录';
}

function fullReport() {
  return buildDebugReport(jobSnap, { version: chrome.runtime.getManifest().version, userAgent: navigator.userAgent });
}

async function copyDebug(full = false) {
  if (!jobSnap || !developerMode.checked) return;
  const text = full ? $('logPreview').value : buildBriefReport(jobSnap, { version: chrome.runtime.getManifest().version, userAgent: navigator.userAgent });
  const btn = $(full ? 'copyFull' : 'btnCopyDebug');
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
  setTimeout(() => { btn.textContent = full ? '复制完整日志' : '复制精简日志'; }, 2500);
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
    showHint('copyStatus', 'ok', '已复制。粘贴给你的 Agent，生成配置文件后回到这里选择作品文件夹。');
  } catch (e) {
    showHint('copyStatus', 'err', errMsg(e));
  }
};

$('btnReset').onclick = async () => {
  document.body.inert = true;
  try {
    const result = await send({ type: MSG.RESET });
    if (!result.ok) throw new Error(result.error);
    await clearRoot();
    location.reload();
  } catch (e) {
    document.body.inert = false;
    alert('重置失败：' + errMsg(e));
  }
};

$('btnPick').onclick = async () => {
  try {
    const handle = await pickRoot();
    if (!root || !await root.isSameEntry(handle)) {
      pathInput.value = '';
      await savePath('');
    }
    await chrome.storage.local.remove('selectedFolder');
    await useRoot(handle);
  } catch (e) {
    if (/** @type {Error} */ (e).name !== 'AbortError') alert(`选择失败：${errMsg(e)}`);
  }
};
$('btnRegrant').onclick = async () => {
  if (root && await regrant(root)) await useRoot(root);
};
$('btnRescan').onclick = rescan;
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
document.querySelector('.upload-options').addEventListener('change', () => chrome.storage.local.set({ mode: uploadMode() }));
function renderDeveloperMode() {
  $('developerHint').classList.toggle('hidden', !developerMode.checked);
  renderDebug(jobSnap);
}
developerMode.addEventListener('change', () => {
  renderDeveloperMode();
  chrome.storage.local.set({ developerMode: developerMode.checked });
});
/** @type {Record<string, Record<string, boolean | string>>} */
const preferences = {};
$('fullLog').ontoggle = () => {
  $('logPreview').value = $('fullLog').open && developerMode.checked && jobSnap ? fullReport() : '';
};
$('copyFull').onclick = () => copyDebug(true);
$('btnCopyDebug').onclick = () => copyDebug();

(async () => {
  const stored = await chrome.storage.local.get(['mode', 'developerMode', 'preferences']);
  for (const select of /** @type {NodeListOf<HTMLSelectElement>} */ (document.querySelectorAll('select[data-platform]'))) {
    const platform = /** @type {keyof typeof DECLARATION_OPTIONS} */ (select.dataset.platform);
    const field = /** @type {string} */ (select.dataset.field);
    const values = preferences[platform] ||= {};
    const saved = stored.preferences?.[platform]?.[field];
    for (const label of DECLARATION_OPTIONS[platform]) select.add(new Option(label, label));
    if (saved === 'manual') select.add(new Option('到平台手动选择', 'manual'));
    if (Array.from(select.options).some(option => option.value === saved)) {
      select.value = saved;
      values[field] = saved;
    }
    select.addEventListener('change', () => {
      values[field] = select.value;
      chrome.storage.local.set({ preferences });
    });
  }
  const controls = /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('input[data-platform][data-field]'));
  for (const control of controls) {
    const platform = /** @type {keyof typeof DEFAULTS} */ (control.dataset.platform);
    const field = /** @type {string} */ (control.dataset.field);
    const on = control.dataset.on ?? true;
    const off = control.dataset.off ?? false;
    const saved = stored.preferences?.[platform]?.[field];
    const values = preferences[platform] ||= {};
    // 旧的「保持网页现有选项」回到插件默认值。
    if (saved === on || saved === off) values[field] = saved;
    const defaults = /** @type {Record<string, unknown>} */ (DEFAULTS[platform]);
    control.checked = (values[field] ?? defaults[field]) === on;
    control.addEventListener('change', () => {
      values[field] = control.checked ? on : off;
      chrome.storage.local.set({ preferences });
    });
  }
  const savedMode = stored.mode === 'sequential' ? 'sequential' : 'parallel';
  /** @type {HTMLInputElement} */ ($(savedMode)).checked = true;
  developerMode.checked = stored.developerMode === true;
  renderDeveloperMode();
  pathInput.value = await loadPath();
  const r = await send({ type: MSG.GET_JOB });
  if (r.ok) renderJob(r.job);
  const { selectedFolder } = await chrome.storage.local.get('selectedFolder');
  if (selectedFolder?.snapshot) {
    setEpisodesMessage('请重新选择一次本地作品文件夹，授权后可直接刷新。');
    return;
  }
  const { handle, permission } = await loadRoot();
  if (!handle) {
    return;
  }
  if (permission === 'granted') {
    await useRoot(handle);
  } else {
    root = handle;
    $('rootName').textContent = handle.name;
    $('btnRegrant').classList.remove('hidden');
    setEpisodesMessage('浏览器重启后需要重新授权，点「重新授权」');
    renderPathHint();
  }
})();
