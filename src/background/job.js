// @ts-check
// 一次填写任务：多平台调度（并行 / 逐个）、逐步执行与校验、状态汇总、重试、停止。

import { ADAPTERS } from '../platforms/index.js';
import { Page, sleep } from '../platforms/page.js';
import { detach } from '../cdp/session.js';
import { checkSchedule, SCHEDULE_LIMITS } from '../conf/schedule-limits.js';
import { STEP, PLATFORM, PLATFORM_FINAL, PLATFORM_LABEL } from '../shared/status.js';
import { openBackgroundTab } from './tabs.js';
import { pageSnapshot, keywordsOf } from '../platforms/debug-snapshot.js';
import { closeLeftoverDialogs } from '../platforms/steps.js';

/**
 * 工作页发来的任务。
 * @typedef {object} JobRequest
 * @property {string} title
 * @property {'parallel' | 'sequential'} mode
 * @property {boolean} [debug]
 * @property {Record<string, PlatformRequest>} platforms
 *
 * @typedef {object} PlatformRequest
 * @property {Record<string, any>} fields
 * @property {Record<string, string>} files     用途 → 本机绝对路径
 * @property {Record<string, string>} relFiles  用途 → 相对路径（报错时显示）
 * @property {string[]} missingFiles            文件夹里找不到的文件（相对路径）
 * @property {string | null} schedule
 *
 * 调试记录（只在打开调试开关时记）
 * @typedef {object} DebugEntry
 * @property {string} time
 * @property {string} platform
 * @property {string} [step]
 * @property {string} kind      step / login / upload / recheck / platform
 * @property {string} [status]
 * @property {string} message
 * @property {number} [ms]
 * @property {string} [stack]
 * @property {string[]} [trace]  这一步之前最近的页面操作
 * @property {any} [snapshot]   出问题时的页面结构
 *
 * @typedef {object} StepState
 * @property {string} id
 * @property {string} name
 * @property {string} status
 * @property {string} [detail]
 *
 * @typedef {object} PlatformState
 * @property {string} id
 * @property {string} name
 * @property {string} status
 * @property {number | null} tabId
 * @property {number | null} progress
 * @property {string} [detail]
 * @property {StepState[]} steps
 *
 * @typedef {object} JobSnapshot
 * @property {string} title
 * @property {string} mode
 * @property {boolean} running
 * @property {number} startedAt
 * @property {number | null} finishedAt
 * @property {Record<string, PlatformState>} platforms
 * @property {JobRequest} request
 * @property {DebugEntry[]} [debugLog]
 */

const DEFAULT_STEP_TIMEOUT = 60000;
const UPLOAD_TIMEOUT = 3 * 3600_000;

/** @type {JobSnapshot | null} */
let job = null;
let controller = new AbortController();
/** @type {Set<string>} 正在执行的平台 */
const active = new Set();
/** @type {(snap: JobSnapshot) => void} */
let onChange = () => {};
/** @type {(snap: JobSnapshot) => void} */
let onFinish = () => {};

/** 「逐个」模式下的上传排队：同一时间只有一个平台在传视频 */
const uploadQueue = {
  busy: false,
  /** @type {(() => void)[]} */
  waiters: [],
  async acquire() {
    if (!this.busy) { this.busy = true; return; }
    await new Promise((resolve) => this.waiters.push(() => resolve(undefined)));
  },
  release() {
    const next = this.waiters.shift();
    if (next) next(); else this.busy = false;
  },
  /** 清空队列；排队中的平台会被放行，它们自己会检查是否已停止 */
  reset() {
    const waiting = this.waiters;
    this.waiters = [];
    this.busy = false;
    for (const go of waiting) go();
  },
};

/**
 * @param {{ onChange: (snap: JobSnapshot) => void, onFinish: (snap: JobSnapshot) => void }} hooks
 */
export function setHooks(hooks) {
  onChange = hooks.onChange;
  onFinish = hooks.onFinish;
}

export const getJob = () => job;

export function reset() {
  if (job?.running) throw new Error('任务进行中，请等任务结束后再重置');
  job = null;
}

/** 浏览器回收后台后恢复快照：没跑完的平台标为「未完成」，可以重试 */
/** @param {JobSnapshot | null} snap */
export function restore(snap) {
  if (!snap) return;
  job = snap;
  if (job.running) {
    for (const p of Object.values(job.platforms)) {
      if (!PLATFORM_FINAL.includes(p.status)) {
        p.status = PLATFORM.INCOMPLETE;
        p.detail = '插件后台被浏览器中断了，可以点「重试」';
        for (const s of p.steps) if (s.status === STEP.RUNNING || s.status === STEP.PENDING) s.status = STEP.PENDING;
      }
    }
    job.running = false;
    job.finishedAt = Date.now();
  }
}

/**
 * 开始一个新任务。
 * @param {JobRequest} request
 */
export function start(request) {
  if (job?.running) throw new Error('已经有一个任务在进行，先停止它');
  if (controller.signal.aborted) controller = new AbortController();
  uploadQueue.reset();
  job = {
    title: request.title,
    mode: request.mode,
    running: true,
    startedAt: Date.now(),
    finishedAt: null,
    platforms: {},
    request,
    debugLog: [],
  };
  for (const id of Object.keys(request.platforms)) job.platforms[id] = freshState(id);
  changed();
  const ids = Object.keys(request.platforms);
  Promise.all(ids.map((id) => runPlatform(id))).finally(finish);
}

export function stop() {
  controller.abort(new Error('已停止'));
  uploadQueue.reset();
  changed();
}

/**
 * 重试一个平台：在原标签页重新打开上传页，从头填。
 * @param {string} platformId
 */
export async function retryPlatform(platformId) {
  if (!job) throw new Error('没有任务');
  if (job.running && controller.signal.aborted) throw new Error('正在停止');
  if (active.has(platformId)) throw new Error('这个平台还在执行');
  const old = job.platforms[platformId];
  job.platforms[platformId] = { ...freshState(platformId), tabId: old?.tabId ?? null };
  beginRun();
  await runPlatform(platformId, { reuseTab: old?.tabId ?? null }).finally(finish);
}

/**
 * 重试一步：在原标签页里只执行这一步。
 * @param {string} platformId
 * @param {string} stepId
 */
export async function retryStep(platformId, stepId) {
  if (!job) throw new Error('没有任务');
  if (job.running && controller.signal.aborted) throw new Error('正在停止');
  if (active.has(platformId)) throw new Error('这个平台还在执行');
  const st = job.platforms[platformId];
  const ad = ADAPTERS[platformId];
  const step = ad.steps.find((s) => s.id === stepId);
  if (!st?.tabId || !step) throw new Error('找不到这个平台的标签页或步骤');
  beginRun();
  const signal = controller.signal;
  active.add(platformId);
  try {
    await untilStopped(chrome.tabs.get(st.tabId).catch((error) => {
      if (/No tab with id/i.test(error.message)) {
        throw new Error('原上传标签页已关闭，请点平台旁的「重试」重新打开上传页');
      }
      throw error;
    }), signal);
    const page = new Page(st.tabId, signal);
    await untilStopped(page.prepare(), signal);
    const ctx = makeContext(platformId, page);
    if (step.phase === 'afterUpload' && step.id === 'cover' && !step.when?.(ctx)) {
      const upload = await waitUpload(st, ad, ctx);
      if (!upload.ok) {
        setStep(stepState(st, step.id), STEP.FAILED, upload.detail);
        summarize(st);
        return;
      }
    }
    await runStep(st, step, ctx);
    summarize(st);
  } catch (error) {
    if (!signal.aborted) {
      const detail = error instanceof Error ? error.message : String(error);
      setStep(stepState(st, step.id), STEP.FAILED, detail);
      summarize(st);
      throw error;
    }
  } finally {
    if (signal.aborted) markStopped(st);
    await detach(st.tabId);
    active.delete(platformId);
    finish();
  }
}

// ---------- 执行 ----------

/**
 * @param {string} platformId
 * @param {{ reuseTab?: number | null }} [opts]
 */
async function runPlatform(platformId, { reuseTab = null } = {}) {
  const st = /** @type {JobSnapshot} */ (job).platforms[platformId];
  const ad = ADAPTERS[platformId];
  const req = /** @type {JobSnapshot} */ (job).request.platforms[platformId];
  const signal = controller.signal;
  active.add(platformId);
  let holdsUploadSlot = false;
  /** @type {number | null} */
  let tabId = null;
  try {
    if (/** @type {JobSnapshot} */ (job).mode === 'sequential') {
      st.status = PLATFORM.WAITING;
      changed();
      await uploadQueue.acquire();
      holdsUploadSlot = true;
    }
    if (controller.signal.aborted) return markStopped(st);

    st.status = PLATFORM.RUNNING;
    changed();
    tabId = await untilStopped(openUploadPage(ad.uploadUrl, reuseTab, signal), signal);
    st.tabId = tabId;
    changed();

    const page = new Page(tabId, signal);
    await untilStopped(page.prepare(), signal);
    /** @type {any} */
    let loginErr = null;
    if (!(await untilStopped(ad.isLoggedIn(page).catch((e) => { loginErr = e; return false; }), signal))) {
      await debugEntry(platformId, page, { kind: 'login', status: 'failed', message: '登录检查没通过', error: loginErr });
      st.status = PLATFORM.NOT_LOGGED_IN;
      st.detail = '请先在这个标签页登录，然后点「重试」';
      for (const s of st.steps) setStep(s, STEP.SKIPPED, '未登录');
      return;
    }

    const ctx = makeContext(platformId, page);
    if (req.missingFiles.length) {
      ctx.log(`文件夹里找不到：${req.missingFiles.join('、')}`);
    }

    // 第一阶段：上传视频 + 填写
    const main = ad.steps.filter((s) => (s.phase || 'main') === 'main');
    const later = ad.steps.filter((s) => s.phase === 'afterUpload');
    for (const step of main) {
      const state = stepState(st, step.id);
      await runStep(st, step, ctx);
      signal.throwIfAborted();
      if (step.critical && state.status !== STEP.OK) {
        for (const s of st.steps) if (s.status === STEP.PENDING) setStep(s, STEP.SKIPPED, `「${step.name}」失败，没法继续`);
        st.status = PLATFORM.INCOMPLETE;
        st.detail = `「${step.name}」失败：${state.detail || ''}`;
        return;
      }
      if (controller.signal.aborted) return markStopped(st);
    }

    // 第二阶段：等视频上传完，再做依赖上传结果的步骤
    st.status = PLATFORM.UPLOADING;
    changed();
    const upload = await waitUpload(st, ad, ctx);
    if (holdsUploadSlot) { uploadQueue.release(); holdsUploadSlot = false; }
    if (controller.signal.aborted) return markStopped(st);
    if (!upload.ok) {
      await debugEntry(platformId, page, { kind: 'upload', status: 'failed', message: `等待上传：${upload.detail}` });
      for (const step of later) setStep(stepState(st, step.id), STEP.SKIPPED, upload.detail);
      st.detail = upload.detail;
      st.status = PLATFORM.INCOMPLETE;
      return;
    } else {
      st.status = PLATFORM.RUNNING;
      changed();
      for (const step of later) {
        await runStep(st, step, ctx);
        if (controller.signal.aborted) return markStopped(st);
      }
    }

    // 整页复核：防止后面的操作把前面填好的内容冲掉
    for (const step of ad.steps) {
      const s = stepState(st, step.id);
      const retryMismatch = step.recheckMismatch && s.status === STEP.MISMATCH;
      if (!step.check || (s.status !== STEP.OK && !retryMismatch)) continue;
      const c = await withTimeout(step.check(ctx), 15000, ctx.page.signal).catch((e) => ({ ok: false, detail: `复核出错：${e.message}` }));
      if (retryMismatch && c.ok) {
        setStep(s, STEP.OK, '最终复核已确认');
      } else if (!c.ok) {
        setStep(s, STEP.MISMATCH, `复核时发现：${c.detail || '和配置不一致'}`);
        await debugEntry(platformId, page, { kind: 'recheck', step: step.id, stepName: step.name, status: STEP.MISMATCH, message: s.detail || '' });
      }
    }
    summarize(st);
  } catch (e) {
    if (signal.aborted) return;
    st.status = PLATFORM.INCOMPLETE;
    st.detail = String(/** @type {Error} */ (e).message || e);
    await debugEntry(platformId, tabId != null ? new Page(tabId) : null, { kind: 'platform', status: 'failed', message: st.detail, error: e });
  } finally {
    if (holdsUploadSlot) uploadQueue.release();
    if (signal.aborted) markStopped(st);
    if (tabId != null || reuseTab != null) await detach(tabId ?? reuseTab);
    active.delete(platformId);
    changed();
  }
}

/**
 * 执行一步并校验，结果写进状态。
 * @param {PlatformState} st
 * @param {import('../platforms/steps.js').Step} step
 * @param {import('../platforms/steps.js').StepContext} ctx
 */
async function runStep(st, step, ctx) {
  const s = stepState(st, step.id);
  if (controller.signal.aborted) return setStep(s, STEP.SKIPPED, '已停止');
  const reason = step.when?.(ctx);
  if (reason) return setStep(s, STEP.SKIPPED, reason);
  const missing = missingFileFor(step, ctx);
  if (missing) return setStep(s, STEP.FAILED, missing);
  if (step.id === 'schedule' && ctx.schedule) {
    const problem = checkSchedule(st.id, ctx.schedule);
    if (problem && SCHEDULE_LIMITS[st.id]?.verified) return setStep(s, STEP.FAILED, problem);
  }
  setStep(s, STEP.RUNNING);
  // 一步做完再做下一步：上一步要是留下了弹窗（比如失败时没关），先关掉，免得挡住这一步
  // YouTube 的整张填写表单都在上传弹窗里。
  const leftover = st.id === 'youtube' ? [] : await closeLeftoverDialogs(ctx.page).catch(() => []);
  if (leftover.length) ctx.page.note('关掉上一步留下的弹窗', null, [], leftover.join(' / '));
  const started = Date.now();
  const traceFrom = ctx.page.trace.length;
  /** @type {any} */
  let error = null;
  let wantSnap = false;
  try {
    const priorWait = ctx.page.interactionWaitMs;
    const r = (await withTimeout(step.run(ctx), step.timeout || DEFAULT_STEP_TIMEOUT, ctx.page.signal,
      () => ctx.page.interactionWaitMs - priorWait)) || {};
    if (r.status === 'skipped') { setStep(s, STEP.SKIPPED, r.detail); wantSnap = !!r.snap; }
    else if (step.check) {
      await sleep(300);
      const c = await withTimeout(step.check(ctx), 15000, ctx.page.signal);
      setStep(s, c.ok ? STEP.OK : STEP.MISMATCH, c.ok ? r.detail : c.detail);
    } else {
      setStep(s, STEP.OK, r.detail);
    }
  } catch (e) {
    if (ctx.page.signal?.aborted) return;
    error = e;
    setStep(s, STEP.FAILED, String(/** @type {Error} */ (e).message || e));
  }
  if (job?.request.debug) {
    const bad = s.status === STEP.FAILED || s.status === STEP.MISMATCH || wantSnap;
    await debugEntry(st.id, bad ? ctx.page : null, {
      kind: 'step', step: step.id, stepName: step.name, status: s.status, message: s.detail || '',
      ms: Date.now() - started, error, trace: bad ? ctx.page.trace.slice(Math.max(0, traceFrom - 5)) : undefined,
    });
  }
}

/**
 * 这一步要用的文件是否缺失。
 * @param {import('../platforms/steps.js').Step} step
 * @param {import('../platforms/steps.js').StepContext} ctx
 */
function missingFileFor(step, ctx) {
  const req = /** @type {any} */ (ctx).request;
  const map = { video: ['video'], cover: ['cover'], horizontalCover: ['horizontalCover'], covers: ['cover:4:3', 'cover:3:4'] };
  const keys = /** @type {Record<string, string[]>} */ (map)[step.id];
  if (!keys) return '';
  const lost = keys.filter((k) => req.relFiles[k] && req.missingFiles.includes(req.relFiles[k])).map((k) => req.relFiles[k]);
  return lost.length ? `文件夹里找不到：${lost.join('、')}` : '';
}

/**
 * 等视频上传完成，期间更新进度。
 * @param {PlatformState} st
 * @param {import('../platforms/steps.js').PlatformAdapter} ad
 * @param {import('../platforms/steps.js').StepContext} ctx
 */
async function waitUpload(st, ad, ctx) {
  const started = Date.now();
  const deadline = started + UPLOAD_TIMEOUT;
  let reported = false;
  let lastRecognized = started;
  let lastAdvance = started;
  let highestProgress = -1;
  while (Date.now() < deadline) {
    if (controller.signal.aborted) return { ok: false, detail: '已停止' };
    const u = await withTimeout(ad.uploadState(ctx), 10000, ctx.page.signal).catch(() => null);
    ctx.page.signal?.throwIfAborted();
    if (st.id === 'youtube') {
      if (u?.uploading || u?.progress != null) lastRecognized = Date.now();
      if (u?.progress != null && u.progress > highestProgress) {
        highestProgress = u.progress;
        lastAdvance = Date.now();
      }
      if (!u?.done && !u?.failed && Date.now() - lastAdvance >= 10 * 60000) {
        return { ok: false, detail: 'YouTube 已有 10 分钟没有显示新的上传进度，请查看 Studio；视频可能仍在传输' };
      }
      if (!u?.done && !u?.failed && Date.now() - lastRecognized >= 60000) {
        return { ok: false, detail: '连续 1 分钟未能读取 YouTube 上传进度，请在 Studio 确认' };
      }
    }
    // 调试：等了 1 分钟还没判断出传完，记一份页面快照（看看传完后页面上到底显示什么）
    if (!reported && Date.now() - started > 60000 && !(u && (u.done || u.failed))) {
      reported = true;
      await debugEntry(st.id, ctx.page, { kind: 'upload', stepName: '上传', status: '还在等', message: `等了 1 分钟还没判断出视频传完（插件读到：${JSON.stringify(u)}）` });
    }
    if (u) {
      if (u.failed) return { ok: false, detail: u.detail || '平台提示上传失败' };
      if (u.done) { st.progress = 100; changed(); return { ok: true, detail: '' }; }
      if (u.progress != null && u.progress !== st.progress) { st.progress = u.progress; changed(); }
      // 平台要求用户处理的提示（比如 B 站短信验证），显示在状态卡上
      const note = u.note || '';
      if (note !== (st.uploadNote || '')) { st.uploadNote = note; st.detail = note || undefined; changed(); }
    }
    await untilStopped(sleep(3000), ctx.page.signal);
  }
  return { ok: false, detail: '等了 3 小时视频还没传完' };
}

/**
 * 打开上传页：重试时复用原标签页（先放行「离开此网站？」提示）。
 * @param {string} url
 * @param {number | null} reuseTab
 */
async function openUploadPage(url, reuseTab, signal) {
  if (reuseTab != null) {
    const exists = await chrome.tabs.get(reuseTab).catch(() => null);
    if (exists) {
      const page = new Page(reuseTab, signal);
      await untilStopped(page.prepare(), signal);
      await page.run(() => { window.onbeforeunload = null; return true; }).catch(() => {});
      signal.throwIfAborted();
      allowLeave.add(reuseTab);
      try {
        await untilStopped(chrome.tabs.update(reuseTab, { url }), signal);
        await untilStopped(waitComplete(reuseTab), signal);
      } finally {
        allowLeave.delete(reuseTab);
      }
      return reuseTab;
    }
  }
  const tab = await openBackgroundTab(url);
  return /** @type {number} */ (tab.id);
}

/** 这些标签页里出现「离开此网站？」时自动确认 */
const allowLeave = new Set();
chrome.debugger.onEvent.addListener((source, method, params) => {
  if (method !== 'Page.javascriptDialogOpening' || source.tabId == null) return;
  if (/** @type {any} */ (params).type === 'beforeunload' && allowLeave.has(source.tabId)) {
    chrome.debugger.sendCommand({ tabId: source.tabId }, 'Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
  }
});

/** @param {number} tabId */
async function waitComplete(tabId) {
  const deadline = Date.now() + 30000;
  await sleep(500);
  while (Date.now() < deadline) {
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t || t.status === 'complete') return;
    await sleep(300);
  }
}

// ---------- 状态 ----------

/** @param {string} id @returns {PlatformState} */
function freshState(id) {
  const ad = ADAPTERS[id];
  return {
    id,
    name: ad.name,
    status: PLATFORM.WAITING,
    tabId: null,
    progress: null,
    steps: ad.steps.map((s) => ({ id: s.id, name: s.name, status: STEP.PENDING })),
  };
}

/**
 * @param {string} platformId
 * @param {Page} page
 * @returns {import('../platforms/steps.js').StepContext}
 */
function makeContext(platformId, page) {
  const st = /** @type {JobSnapshot} */ (job).platforms[platformId];
  const req = /** @type {JobSnapshot} */ (job).request.platforms[platformId];
  return /** @type {any} */ ({
    page,
    fields: req.fields,
    files: req.files,
    schedule: req.schedule,
    request: req,
    log: (/** @type {string} */ msg) => { st.detail = msg; changed(); },
  });
}

/** @param {PlatformState} st @param {string} id */
function stepState(st, id) {
  let s = st.steps.find((x) => x.id === id);
  if (!s) { s = { id, name: id, status: STEP.PENDING }; st.steps.push(s); }
  return s;
}

/** @param {StepState} s @param {string} status @param {string} [detail] */
function setStep(s, status, detail) {
  s.status = status;
  if (detail) s.detail = detail; else delete s.detail;
  changed();
}

/** @param {PlatformState} st */
function summarize(st) {
  const bad = st.steps.some((s) => s.status === STEP.FAILED || s.status === STEP.MISMATCH);
  const critical = ADAPTERS[st.id].steps.filter((s) => s.critical).map((s) => s.id);
  const criticalFailed = st.steps.some((s) => critical.includes(s.id) && s.status !== STEP.OK);
  st.status = criticalFailed ? PLATFORM.INCOMPLETE : bad ? PLATFORM.CHECK : PLATFORM.READY;
  if (st.status === PLATFORM.READY) delete st.detail;
  changed();
}

/** @param {PlatformState} st */
function markStopped(st) {
  st.status = PLATFORM.STOPPED;
  st.detail = '插件已停止操作。已经提交给网站的视频可在上传页查看或取消。';
  for (const s of st.steps) if (s.status === STEP.PENDING || s.status === STEP.RUNNING) s.status = STEP.SKIPPED;
  changed();
}

function beginRun() {
  if (!job) return;
  if (controller.signal.aborted) controller = new AbortController();
  job.running = true;
  job.finishedAt = null;
  changed();
}

function finish() {
  if (!job?.running || active.size) return;
  job.running = false;
  job.finishedAt = Date.now();
  changed();
  onFinish(job);
}

function changed() {
  if (job) onChange(job);
}

/**
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @returns {Promise<T>}
 */
function withTimeout(promise, ms, signal, interactionWait = () => 0) {
  const deadline = performance.now() + ms;
  return new Promise((resolve, reject) => {
    let timer = setTimeout(checkDeadline, ms);
    function checkDeadline() {
      // 插件主动留出的交互间隔不占用平台响应的超时预算。
      const remaining = deadline + interactionWait() - performance.now();
      if (remaining > 0) timer = setTimeout(checkDeadline, Math.ceil(remaining));
      else reject(new Error(`超时（${Math.round(ms / 1000)} 秒）`));
    }
    untilStopped(promise, signal).then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

function untilStopped(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

// ---------- 调试日志 ----------

/**
 * 记一条调试记录；传了 page 就顺带抓一份页面快照。调试开关关着时什么也不做。
 * @param {string} platformId
 * @param {Page | null} page
 * @param {{ kind: string, step?: string, stepName?: string, status?: string, message: string, ms?: number, error?: any, trace?: string[] }} e
 */
async function debugEntry(platformId, page, e) {
  if (!job?.request.debug) return;
  /** @type {DebugEntry} */
  const entry = {
    time: new Date().toTimeString().slice(0, 8),
    platform: platformId,
    kind: e.kind,
    message: e.message,
  };
  if (e.step) entry.step = e.stepName ? `${e.step}（${e.stepName}）` : e.step;
  if (e.status) entry.status = e.status;
  if (e.ms != null) entry.ms = e.ms;
  if (e.error?.stack) entry.stack = String(e.error.stack).split('\n').slice(0, 6).join('\n');
  if (page) {
    entry.trace = e.trace || page.trace.slice(-15);
    const kw = keywordsOf(e.stepName || '');
    entry.snapshot = await withTimeout(page.run(pageSnapshot, kw), 8000, page.signal)
      .catch((err) => ({ error: `抓取页面快照失败：${err.message}` }));
  }
  job.debugLog?.push(entry);
  changed();
}

export { PLATFORM_LABEL };
