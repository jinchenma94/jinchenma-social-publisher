// @ts-check
// 适配器接口和各平台通用的操作步骤。
//
// 一个适配器 = 一串步骤。每一步：
//   run(ctx)   执行；抛错 = 失败；返回 { status: 'skipped', detail } = 跳过
//   check(ctx) 可选，把页面上的实际状态读回来和配置对比；返回 { ok, detail }
//   when(ctx)  可选，返回字符串表示「不需要做这一步」及原因
// 执行器（background/job.js）在全部步骤完成后，会再调一遍所有成功步骤的 check，防止被后面的操作冲掉。

import { sleep } from './page.js';

/**
 * @typedef {import('./page.js').Page} Page
 *
 * @typedef {object} StepContext
 * @property {Page} page
 * @property {Record<string, any>} fields  本平台字段（已补全默认值）
 * @property {Record<string, string>} files 用途 → 本机绝对路径
 * @property {string | null} schedule      定时时间（ISO，北京时间）
 * @property {(msg: string) => void} log
 *
 * @typedef {{ status?: 'ok' | 'skipped', detail?: string } | void} StepResult
 * @typedef {{ ok: boolean, detail?: string }} CheckResult
 *
 * @typedef {object} Step
 * @property {string} id
 * @property {string} name
 * @property {'main' | 'afterUpload'} [phase]  afterUpload = 等视频上传完再做
 * @property {boolean} [recheckMismatch]    最终复核时重新读取初次检查未匹配的字段
 * @property {boolean} [critical]              失败则本平台后续步骤全部跳过
 * @property {number} [timeout]                毫秒，默认 60 秒
 * @property {(ctx: StepContext) => string | null} [when]
 * @property {(ctx: StepContext) => Promise<StepResult>} run
 * @property {(ctx: StepContext) => Promise<CheckResult>} [check]
 *
 * @typedef {object} UploadState
 * @property {boolean} done
 * @property {boolean} [failed]
 * @property {number | null} [progress]  0–100
 * @property {string} [detail]
 *
 * @typedef {object} PlatformAdapter
 * @property {string} id
 * @property {string} name
 * @property {string} uploadUrl
 * @property {(page: Page) => Promise<boolean>} isLoggedIn
 * @property {(ctx: StepContext) => Promise<UploadState>} uploadState
 * @property {Step[]} steps
 */

/** 抛出一个带说明的失败 */
export function fail(/** @type {string} */ message) {
  throw new Error(message);
}

/** 跳过当前步骤 */
// snap：调试日志里也给这次跳过记一份页面快照（用于「平台不提供这一项」这种需要人确认的跳过）
export const skipped = (/** @type {string} */ detail, { snap = false } = {}) => /** @type {const} */ ({ status: 'skipped', detail, snap });

/** 去掉所有空白，用于对比文字 */
export const squash = (/** @type {string} */ s) => String(s ?? '').replace(/[\s\u200b-\u200d\u2060\ufeff]+/g, '');

/**
 * 按文字对比：页面上的值是否和配置一致（忽略空白差异）。
 * @param {string} actual
 * @param {string} expected
 * @param {{ contains?: boolean }} [opts]
 * @returns {CheckResult}
 */
export function compareText(actual, expected, { contains = false } = {}) {
  const a = squash(actual);
  const e = squash(expected);
  const ok = contains ? a.includes(e) : a === e;
  if (ok) return { ok: true };
  return { ok: false, detail: `页面上是「${shorten(actual)}」，配置是「${shorten(expected)}」` };
}

/** @param {string} s */
export function shorten(s, n = 40) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

/**
 * 登录页判断：地址里出现 login / passport 等字样就算未登录。
 * @param {Page} page
 * @param {RegExp} [extra]
 */
export async function notOnLoginPage(page, extra) {
  const url = await page.url();
  if (/login|passport|signin|sign_in/i.test(url)) return false;
  if (extra && extra.test(url)) return false;
  return true;
}

// ---------- 通用页面函数（会被序列化到页面里执行，只能用参数和 h） ----------

/** 按 placeholder 关键字找输入框 */
export const byPlaceholder = (/** @type {any} */ h, /** @type {string} */ part) =>
  h.qsa('input,textarea,[contenteditable=true]').find(
    (/** @type {any} */ el) => h.visible(el) && (el.getAttribute('placeholder') || el.getAttribute('data-placeholder') || '').includes(part),
  ) || null;

/** 按选择器找第一个可见元素 */
export const visibleBySelector = (/** @type {any} */ h, /** @type {string} */ selector) => h.qv(selector);

/** 按文字找最里层的可见元素 */
export const byText = (/** @type {any} */ h, /** @type {string} */ text, /** @type {boolean} */ exact = false) =>
  h.findText(text, { exact, preferButton: true });

/** 在最上层弹窗里按文字找元素 */
export const inDialogByText = (/** @type {any} */ h, /** @type {string} */ text, /** @type {boolean} */ exact = true) => {
  const d = h.dialog();
  return d ? h.findText(text, { exact, within: d, preferButton: true }) : null;
};

/** 在某个设置项（以 label 文字定位）里，按文字找选项 */
export const optionInSection = (/** @type {any} */ h, /** @type {string} */ label, /** @type {string} */ option) => {
  const label_ = h.findText(label);
  if (!label_) return null;
  let cur = label_;
  for (let i = 0; cur && i < 6; i++) {
    const found = h.findText(option, { exact: true, within: cur });
    if (found && found !== label_) return found;
    cur = cur.parentElement;
  }
  return null;
};

/** 在某个设置项里找开关：优先 role=switch 或 xx-switch 这种组件根节点，别选到整张卡片 */
export const switchInSection = (/** @type {any} */ h, /** @type {string} */ label) => {
  const label_ = h.findText(label);
  if (!label_) return null;
  const real = /(^|\s)([a-z]+-)?switch(\s|$)/i;
  let cur = label_;
  for (let i = 0; cur && i < 6; i++) {
    const all = [...cur.querySelectorAll('[role=switch],[class*=switch],[class*=Switch],input[type=checkbox],[class*=checkbox],[role=checkbox]')].filter(h.visible);
    const best = all.find((el) => el.matches('[role=switch]') || real.test(String(el.className?.baseVal ?? el.className ?? '')));
    if (best || all[0]) return best || all[0];
    cur = cur.parentElement;
  }
  return null;
};

/** 开关是否可以操作（不是灰的）。页面函数只能用参数和 h，所以把 switchInSection 的源码拼进来 */
export const switchEnabled = /** @type {any} */ ({
  toString: () => `(h, label) => {
    const sw = (${switchInSection.toString()})(h, label);
    if (!sw) return false;
    const off = (el) => el.matches('[disabled],[aria-disabled=true]') || /(^|[\\s_-])(is-)?disabled([\\s_-]|$)/.test(String(el.className?.baseVal ?? el.className ?? ''));
    return ![sw, ...sw.querySelectorAll('*')].some(off);
  }`,
});

/** 开关是否打开（用和 switchInSection 一样的方式找开关，避免读到旁边带 switch 字样的图标） */
export const switchOn = /** @type {any} */ ({
  toString: () => `(h, label) => {
    const sw = (${switchInSection.toString()})(h, label);
    return sw ? h.isOn(sw) : null;
  }`,
});

// ---------- 通用步骤操作 ----------

/**
 * 填文字字段并校验。
 * @param {Page} page
 * @param {(h: any, ...a: any[]) => any} finder
 * @param {any[]} args
 * @param {string} text
 * @param {string} what 用于报错，比如「标题输入框」
 */
export async function fillText(page, finder, args, text, what) {
  const found = await page.waitFor(finder, args, { timeout: 15000 }).then(Boolean);
  if (!found) fail(`找不到${what}`);
  await page.type(finder, args, text, { replace: true });
}

/**
 * 读文字字段的当前值。
 * @param {Page} page
 * @param {(h: any, ...a: any[]) => any} finder
 * @param {any[]} args
 */
export async function readText(page, finder, args) {
  const v = await page.run(finderValue(finder), ...args);
  return /** @type {string | null} */ (v);
}

/**
 * 把一个 finder 包装成「返回元素值」的页面函数。
 * @param {(h: any, ...a: any[]) => any} finder
 */
function finderValue(finder) {
  // 拼出新的函数源码（扩展后台不能用 new Function，但可以把源码交给页面执行）
  const src = `(h, ...a) => { const el = (${finder.toString()})(h, ...a); return el ? h.valueOf(el) : null; }`;
  return /** @type {any} */ ({ toString: () => src });
}

/**
 * 在编辑器末尾逐个加话题：输入 #话题，等联想下拉，选中完全同名的项。
 * 没有同名项的话题保留为普通文字，返回在 missing 里。
 * @param {Page} page
 * @param {(h: any, ...a: any[]) => any} editorFinder
 * @param {any[]} args
 * @param {string[]} topics
 * @param {{ waitMs?: number, slow?: boolean }} [opts]
 */
export async function addTopicsBySuggestion(page, editorFinder, args, topics, { waitMs = 5000, slow = true } = {}) {
  /** @type {string[]} */
  const missing = [];
  for (const topic of topics) {
    const ok = await page.click(editorFinder, args);
    if (!ok) fail('找不到正文编辑器');
    // 上面的鼠标点击落在编辑器中间，光标在文案中间。富文本编辑器（如抖音 editor-kit）有自己的光标，
    // 只改 DOM 选区它不会马上同步，紧接着输入就会插到点击处。所以改完选区再按一次原生的「移到末尾」，并等它同步。
    await page.run(finderCaretToEnd(editorFinder), ...args);
    await sleep(100);
    await page.key('DocEnd');
    await sleep(150);
    await page.typeHere(' ');
    if (slow) await page.typeSlowly(`#${topic}`);
    else await page.typeHere(`#${topic}`);
    const picked = await page.waitFor(suggestionItem(editorFinder), [topic, ...args], { timeout: waitMs, interval: 300 });
    if (picked) {
      await page.click(suggestionItem(editorFinder), [topic, ...args], { mode: 'mouse' });
      await sleep(500);
    } else {
      missing.push(topic);
      await page.key('Escape');
    }
  }
  return missing;
}

/** @param {(h: any, ...a: any[]) => any} editorFinder */
function finderCaretToEnd(editorFinder) {
  const src = `(h, ...a) => { const el = (${editorFinder.toString()})(h, ...a); if (el) h.caretToEnd(el); return !!el; }`;
  return /** @type {any} */ ({ toString: () => src });
}

/**
 * 联想下拉里与话题完全同名的项（首行等于「#话题」或「话题」，且不在编辑器内部）。
 * @param {(h: any, ...a: any[]) => any} editorFinder
 */
function suggestionItem(editorFinder) {
  const src = `(h, topic, ...a) => {
    const editor = (${editorFinder.toString()})(h, ...a);
    const want = [h.squash('#' + topic), h.squash(topic)];
    const cands = h.qsa('li,[role=option],[class*=item],[class*=Item],[class*=option],[class*=suggest],[class*=mention],[class*=topic]')
      .filter((el) => h.visible(el) && !(editor && (editor.contains(el) || el.contains(editor))));
    const firstLine = (el) => h.squash(String(el.innerText || '').split('\\n')[0]);
    const hits = cands.filter((el) => want.includes(firstLine(el)));
    const hit = hits.filter((el) => !hits.some((o) => o !== el && el.contains(o)))[0];
    if (!hit) return null;
    // 命中的可能是整个下拉列表（它的第一行恰好是同名项），往里找文字完全相同的那一项，避免点到列表中间的别的话题
    const inner = [...hit.querySelectorAll('*')].filter((el) => h.visible(el) && want.includes(h.squash(h.text(el))));
    return inner.filter((el) => !inner.some((o) => o !== el && el.contains(o)))[0] || hit;
  }`;
  return /** @type {any} */ ({ toString: () => src });
}

/**
 * 确保某个设置项的开关处于指定状态。
 * @param {Page} page
 * @param {string} label
 * @param {boolean} on
 */
export async function ensureSwitch(page, label, on, { enableWait = 0 } = {}) {
  const found = await page.waitFor(switchInSection, [label], { timeout: 10000 });
  if (!found) fail(`找不到「${label}」的开关`);
  if (enableWait) {
    const enabled = await page.waitFor(switchEnabled, [label], { timeout: enableWait, interval: 1000 });
    if (!enabled) fail(`「${label}」开关是灰的，等了 ${Math.round(enableWait / 1000)} 秒还不能打开`);
  }
  const state = await page.run(switchOn, label);
  if (state === on) return;
  await page.click(switchInSection, [label], { climb: true });
  await sleep(600);
}

/**
 * 读开关状态。
 * @param {Page} page
 * @param {string} label
 * @returns {Promise<boolean | null>}
 */
export async function readSwitch(page, label) {
  return page.run(switchOn, label);
}

/**
 * 在某个设置项里点选一个选项（单选、按钮组）。
 * @param {Page} page
 * @param {string} label
 * @param {string} option
 */
export async function chooseOption(page, label, option) {
  const found = await page.waitFor(optionInSection, [label, option], { timeout: 10000 });
  if (!found) fail(`找不到「${label}」里的「${option}」选项`);
  await page.click(optionInSection, [label, option], { climb: true });
  await sleep(500);
}

/**
 * 读某个选项是否被选中。
 * @param {Page} page
 * @param {string} label
 * @param {string} option
 */
export async function readOption(page, label, option) {
  return page.run((h, l, o) => {
    const label_ = h.findText(l);
    let cur = label_;
    for (let i = 0; cur && i < 6; i++) {
      const found = h.findText(o, { exact: true, within: cur });
      if (found && found !== label_) return h.optionOn(found);
      cur = cur.parentElement;
    }
    return null;
  }, label, option);
}

/**
 * 点击文字按钮（等它出现）。
 * @param {Page} page
 * @param {string} text
 * @param {{ timeout?: number, exact?: boolean, inDialog?: boolean }} [opts]
 */
export async function clickText(page, text, { timeout = 10000, exact = true, inDialog = false } = {}) {
  const finder = inDialog ? inDialogByText : byText;
  const found = await page.waitFor(finder, [text, exact], { timeout });
  if (!found) return false;
  return page.click(finder, [text, exact], { climb: true });
}

/**
 * 在某个设置项里选一个值：先找直接可点的选项；找不到就点开这一项的下拉/入口，再选。
 * @param {Page} page
 * @param {string[]} labels       设置项的名字（可以给多个候选，比如「视频标注」「标注」）
 * @param {string} option         选项文字
 * @param {{ exact?: boolean, confirm?: string[] }} [opts]
 */
export async function selectSetting(page, labels, option, { exact = true, confirm = ['确定', '确认', '完成'] } = {}) {
  for (const label of labels) {
    if (await page.run(optionInSection, label, option)) {
      await page.click(optionInSection, [label, option], { climb: true });
      await sleep(500);
      return;
    }
  }
  for (const label of labels) {
    if (!(await page.run(sectionEntry, label))) continue;
    await page.click(sectionEntry, [label]);
    const shown = await page.waitFor(byText, [option, exact], { timeout: 4000 });
    if (!shown) {
      await page.key('Escape');
      continue;
    }
    await page.click(byText, [option, exact], { climb: true });
    await sleep(500);
    // 选完要点「确定」，弹窗关掉才算完成（不然弹窗会挡住后面的步骤）
    const inDialog = await page.run((h, o) => { const d = h.dialog(); return !!(d && h.findText(o, { exact: true, within: d })); }, option);
    if (inDialog) {
      let clicked = false;
      for (const t of confirm) {
        if (await page.run(inDialogByText, t, true)) {
          await page.click(inDialogByText, [t, true], { climb: true });
          clicked = true;
          break;
        }
      }
      if (!clicked) fail(`选了「${option}」，但弹窗里找不到「${confirm.join(' / ')}」按钮`);
      const closed = await page.waitFor((h, o) => { const d = h.dialog(); return !(d && h.findText(o, { exact: true, within: d })); }, [option], { timeout: 5000 });
      if (!closed) fail(`选了「${option}」并点了确认，但弹窗没有关闭`);
    }
    return;
  }
  fail(`找不到「${labels[0]}」设置项，或里面没有「${option}」`);
}

/**
 * 设置项现在是否显示为某个值（选项被选中，或这一项的文字里包含它）。
 * @param {Page} page
 * @param {string[]} labels
 * @param {string} option
 * @returns {Promise<CheckResult>}
 */
export async function settingShows(page, labels, option) {
  const open = await page.run((h, o) => { const d = h.dialog(); return !!(d && h.findText(o, { exact: true, within: d })); }, option);
  if (open) return { ok: false, detail: `「${option}」的选择弹窗还开着（没点确定）` };
  for (const label of labels) {
    const r = await page.run((h, l, o) => {
      const label_ = h.findText(l);
      if (!label_) return null;
      let cur = label_;
      for (let i = 0; cur && i < 4; i++) {
        cur = cur.parentElement;
        if (!cur) break;
        const t = h.squash(h.text(cur));
        if (t.length > 400) break;
        // 下拉选择器选中的值常常在 input 的 value 里，不在文字里（B 站创作声明就是这样）
        const vals = [...cur.querySelectorAll('input')].map((el) => h.squash(el.value));
        if (vals.some((v) => v && v.includes(h.squash(o)))) return { ok: true };
        const opt = h.findText(o, { exact: true, within: cur });
        if (opt) {
          if (h.optionOn(opt)) return { ok: true };
          // 选项文字在、但看不出是否选中：如果同一项里没有其他可选项，就当作选中
          const radios = cur.querySelectorAll('[role=radio],input[type=radio],[class*=radio]');
          if (!radios.length) return { ok: true };
        }
        if (t.includes(h.squash(o)) && !cur.querySelector('[role=radio],input[type=radio],[class*=radio]')) return { ok: true };
      }
      return { ok: false, detail: `「${l}」现在显示：${h.text(label_.parentElement?.parentElement || label_).slice(0, 60)}` };
    }, label, option);
    if (r) return r;
  }
  return { ok: false, detail: `页面上找不到「${labels[0]}」` };
}

/** 设置项的入口（下拉框、选择器、按钮等，不是 label 本身） */
export const sectionEntry = (/** @type {any} */ h, /** @type {string} */ label) => {
  const label_ = h.findText(label);
  if (!label_) return null;
  let cur = label_;
  for (let i = 0; cur && i < 4; i++) {
    cur = cur.parentElement;
    if (!cur) break;
    const entry = [...cur.querySelectorAll('[role=combobox],[class*=select],[class*=Select],[class*=picker],[class*=Picker],input,button,[class*=entry],[class*=arrow]')]
      .find((el) => h.visible(el) && !el.contains(label_) && !label_.contains(el));
    if (entry) return entry;
  }
  return null;
};

/**
 * 打开一个上传图片的弹窗，传图，再点确认。
 * @param {Page} page
 * @param {string} path        图片的本机绝对路径
 * @param {object} opts
 * @param {(h: any, ...a: any[]) => any} [opts.opener]  打开弹窗的元素（不传则认为弹窗已打开）
 * @param {any[]} [opts.openerArgs]
 * @param {string[]} [opts.beforeUpload]  传图前在弹窗里依次点的文字（比如「上传封面」页签）
 * @param {string[]} [opts.afterUpload]   传图后在弹窗里依次点的文字（比如「3:4」）
 * @param {string[]} [opts.confirm]       确认按钮的候选文字；传空数组表示传完图不点确认
 */
export async function uploadImageInDialog(page, path, { opener, openerArgs = [], beforeUpload = [], afterUpload = [], confirm = ['完成', '确定', '确认', '保存'] }) {
  if (opener) {
    const found = await page.waitFor(opener, openerArgs, { timeout: 10000 });
    if (!found) fail('找不到封面编辑入口');
    await page.click(opener, openerArgs, { climb: true });
  }
  const dialogOpen = await page.waitFor((h) => !!h.dialog(), [], { timeout: 8000 });
  if (!dialogOpen) fail('封面弹窗没有打开');
  for (const t of beforeUpload) {
    if (await page.run(inDialogByText, t, true)) await page.click(inDialogByText, [t, true], { climb: true });
  }
  const sent = await page.setFiles(imageInputInDialog, [], [path]);
  if (!sent) fail('封面弹窗里找不到图片上传框');
  await sleep(2500);
  for (const t of afterUpload) {
    if (await page.run(inDialogByText, t, true)) await page.click(inDialogByText, [t, true], { climb: true });
  }
  if (!confirm.length) return; // 调用方自己确认
  let confirmed = false;
  for (let i = 0; i < 20 && !confirmed; i++) {
    for (const t of confirm) {
      if (await page.run(inDialogByText, t, true)) {
        await page.click(inDialogByText, [t, true], { climb: true });
        confirmed = true;
        break;
      }
    }
    if (!confirmed) await sleep(500);
  }
  if (!confirmed) fail('传图后找不到确认按钮');
  const closed = await page.waitFor((h, n) => {
    const d = h.dialog();
    return !d || !confirmTexts(h, d, n);
    function confirmTexts(h, d, names) { return names.some((t) => h.findText(t, { exact: true, within: d })); }
  }, [confirm], { timeout: 10000 });
  if (!closed) fail('点了确认，但封面弹窗没有关闭（可能图片尺寸或比例不符合要求）');
}

/** 当前弹窗里用来关掉它的按钮：取消 / 关闭 / 知道了，或者右上角的 × */
export const dialogCloseButton = (/** @type {any} */ h) => {
  const d = h.dialog();
  if (!d) return null;
  for (const t of ['取消', '关闭', '我知道了', '知道了']) {
    const el = h.findText(t, { exact: true, within: d, preferButton: true });
    if (el) return el;
  }
  const icons = h.qsa('[class*=close],[class*=Close],[aria-label=关闭],[aria-label=close],[aria-label=Close]', d).filter(h.visible);
  icons.sort((a, b) => a.getBoundingClientRect().width * a.getBoundingClientRect().height - b.getBoundingClientRect().width * b.getBoundingClientRect().height);
  return icons[0] || null;
};

/**
 * 关掉上一步留下的弹窗（最多关 3 层）。返回关掉的弹窗的开头文字。
 * @param {Page} page
 * @returns {Promise<string[]>}
 */
export async function closeLeftoverDialogs(page) {
  /** @type {string[]} */
  const closed = [];
  for (let i = 0; i < 3; i++) {
    const head = await page.run((h) => { const d = h.dialog(); return d ? h.text(d).slice(0, 30) : null; });
    if (!head) break;
    if (await page.run(dialogCloseButton)) await page.click(dialogCloseButton, [], { climb: true });
    else await page.key('Escape');
    await sleep(700);
    closed.push(head);
  }
  return closed;
}

/** 当前弹窗里的图片上传框；优先选附近文字含「上传」的那个 */
export const imageInputInDialog = (/** @type {any} */ h) => {
  const d = h.dialog() || document;
  const inputs = h.qsa('input[type=file]', d);
  const image = inputs.filter((el) => !el.accept || /image|png|jpe?g|webp/i.test(el.accept));
  const scored = image.map((el) => {
    let n = el, txt = '';
    for (let i = 0; n && i < 4; i++, n = n.parentElement) txt = h.text(n);
    // 上传框自己总是隐藏的；看它的直接容器是否被 display:none（没选中的页签就是这样）
    const box = el.parentElement;
    const shown = !!box && (box.checkVisibility ? box.checkVisibility() : h.visible(box));
    let score = /上传封面|上传图片|本地上传/.test(txt) ? 2 : /上传/.test(txt) ? 1 : 0;
    if (shown) score += 4; // 没显示出来的页签里也挂着上传框，优先用当前页签的
    if (/replace/i.test(String(el.className))) score -= 1; // 「替换」用的上传框排后面
    return { el, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.el || null;
};

/**
 * 页面上的上传进度：找「上传」附近的百分比；出现「上传失败」算失败。
 * @param {Page} page
 * @param {{ doneTexts: string[] }} opts
 * @returns {Promise<UploadState>}
 */
export async function genericUploadState(page, { doneTexts }) {
  return page.run((h, done) => {
    const body = h.allText();
    if (/上传失败|上传出错|上传中断/.test(body)) return { done: false, failed: true, detail: '平台提示上传失败' };
    // 只认「带百分比的上传进度」和「取消上传」按钮：页面上常驻的提示里也会出现「上传中」三个字
    // （抖音：「点击发布后，如作品还在上传中，请勿关闭页面」），不能当成正在上传
    const pct = body.match(/(?:上传中|已上传|上传进度|正在上传)[^%]{0,12}?(\d{1,3}(?:\.\d+)?)\s*%/)
      || body.match(/(\d{1,3}(?:\.\d+)?)\s*%\s*(?:已上传|上传中)/);
    const progress = pct ? Math.min(100, Number(pct[1])) : null;
    const uploading = (pct && progress < 100) || /取消上传/.test(body);
    if (done.some((t) => body.includes(t)) && !uploading) return { done: true, progress: 100 };
    return { done: false, progress };
  }, doneTexts);
}
