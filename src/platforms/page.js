// @ts-check
// 一个上传页的操作封装：在页面里执行函数、等待、点击、输入、传文件。
// 页面函数的第一个参数是 window.__cpHelpers（见 page-helpers.js），其余参数必须能 JSON 序列化。

import { installHelpers } from './page-helpers.js';
import { send, attach } from '../cdp/session.js';
import { evaluate, getObjectId, sleep } from '../cdp/dom.js';
import { insertText, pressKey, click, hover } from '../cdp/input.js';

/** @typedef {(h: any, ...args: any[]) => any} PageFn */

export class Page {
  #nextInteractionAt = 0;
  interactionWaitMs = 0;

  // 只约束相邻页面动作。页面就绪等待已消耗的时间无需再等一次。
  /** @template T @param {() => Promise<T>} action */
  async #interact(action) {
    const remaining = Math.ceil(this.#nextInteractionAt - performance.now());
    if (remaining > 0) {
      this.interactionWaitMs += remaining;
      await sleep(remaining);
    }
    this.signal?.throwIfAborted();
    const result = await action();
    if (result !== false) this.#nextInteractionAt = performance.now() + 500 + Math.random() * 500;
    return result;
  }

  /** @param {number} tabId @param {AbortSignal} [signal] */
  constructor(tabId, signal) {
    this.id = tabId;
    this.signal = signal;
    /** @type {string[]} 最近的页面操作（调试日志用），最多保留 TRACE_MAX 条 */
    this.trace = [];
    this.quiet = 0;
  }

  get tabId() {
    this.signal?.throwIfAborted();
    return this.id;
  }

  /**
   * 记一条操作轨迹。
   * @param {string} op
   * @param {PageFn | null} fn
   * @param {any[]} args
   * @param {any} [result]
   */
  note(op, fn, args = [], result) {
    if (this.quiet) return;
    const t = new Date().toTimeString().slice(0, 8);
    const label = fn ? fnLabel(fn) : '';
    const a = args.length ? `(${short(JSON.stringify(args).slice(1, -1), 80)})` : '';
    const r = result === undefined ? '' : ` → ${short(typeof result === 'string' ? result : JSON.stringify(result) ?? String(result), 120)}`;
    this.trace.push(`${t} ${op} ${label}${a}${r}`);
    if (this.trace.length > TRACE_MAX) this.trace.splice(0, this.trace.length - TRACE_MAX);
  }

  /** 连接调试器，让后台标签页也能正常接收输入和焦点 */
  async prepare() {
    await attach(this.tabId);
    await send(this.tabId, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    await send(this.tabId, 'Page.enable').catch(() => {});
  }

  /**
   * 在页面里执行函数并取回结果。
   * @param {PageFn} fn
   * @param {...any} args
   */
  async run(fn, ...args) {
    try {
      const v = await evaluate(this.tabId, this.#expr(fn, args, true));
      this.note('run', fn, args, v);
      return v;
    } catch (e) {
      this.note('run', fn, args, `出错：${/** @type {Error} */ (e).message}`);
      throw e;
    }
  }

  /**
   * 反复执行页面函数，直到返回真值或超时；超时返回最后一次的结果。
   * @param {PageFn} fn
   * @param {any[]} [args]
   * @param {{ timeout?: number, interval?: number }} [opts]
   */
  async waitFor(fn, args = [], { timeout = 15000, interval = 400 } = {}) {
    const deadline = Date.now() + timeout;
    const started = Date.now();
    /** @type {any} */
    let lastErr = '';
    this.quiet++;
    try {
      for (;;) {
        this.signal?.throwIfAborted();
        const v = await this.run(fn, ...args).catch((e) => { lastErr = e.message; return undefined; });
        if (v || Date.now() > deadline) {
          this.quiet--;
          this.note(`waitFor ${Math.round((Date.now() - started) / 100) / 10}s`, fn, args, v ?? (lastErr ? `出错：${lastErr}` : v));
          this.quiet++;
          return v;
        }
        await sleep(interval);
      }
    } finally {
      this.quiet--;
    }
  }

  /** 当前页面地址 */
  async url() {
    return /** @type {string} */ (await evaluate(this.tabId, 'location.href'));
  }

  /**
   * 点击页面函数返回的元素。优先用真实鼠标事件；点不到（被遮挡）就改用 DOM click。
   * @param {PageFn} fn
   * @param {any[]} [args]
   * @param {{ mode?: 'auto' | 'mouse' | 'dom', climb?: boolean }} [opts]
   * @returns {Promise<boolean>} 是否找到并点击了元素
   */
  async click(fn, args = [], { mode = 'auto', climb = false } = {}) {
    const clicked = await this.#interact(async () => {
      const pos = await evaluate(this.tabId, this.#withElement(fn, args, `
        if (!el) return null;
        const target = ${climb ? 'h.clickable(el)' : 'el'};
        h.keep(target);
        return h.center(target);
      `));
      this.note('click', fn, args, pos ? (pos.hit ? '找到' : '找到但被遮挡，改用 DOM click') : '找不到');
      if (!pos) return false;
      if (mode === 'dom' || (mode === 'auto' && !pos.hit)) {
        // SVG 图标没有 .click()（比如 B 站标签的 ×），改发点击事件
        await this.run((h) => {
          const el = h.kept;
          if (!el) return false;
          if (typeof el.click === 'function') el.click();
          else el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));
          return true;
        });
      } else {
        await click(this.tabId, pos.x, pos.y);
      }
      return true;
    });
    if (!clicked) return false;
    await sleep(250);
    return true;
  }

  /**
   * 鼠标悬停到元素上（触发 hover 才出现的按钮）。
   * @param {PageFn} fn
   * @param {any[]} [args]
   */
  async hover(fn, args = []) {
    const hovered = await this.#interact(async () => {
      const pos = await evaluate(this.tabId, this.#withElement(fn, args, `return el ? h.center(el) : null;`));
      this.note('hover', fn, args, pos ? '找到' : '找不到');
      if (!pos) return false;
      await hover(this.tabId, pos.x, pos.y);
      return true;
    });
    if (!hovered) return false;
    await sleep(300);
    return true;
  }

  /** @param {PageFn} finder @param {any[]} args */
  async moveCaretToEnd(finder, args) {
    return this.#interact(() => evaluate(this.tabId, this.#withElement(finder, args,
      'if (!el) return false; h.caretToEnd(el); return true;')));
  }

  /**
   * 把文字填进输入框或可编辑区域。多行文字逐行输入，行间按回车。
   * @param {PageFn} fn 返回输入框的页面函数
   * @param {any[]} args
   * @param {string} text
   * @param {{ replace?: boolean, append?: boolean }} [opts]
   */
  async type(fn, args, text, { replace = true, append = false } = {}) {
    const ok = await this.click(fn, args, { mode: 'auto' });
    if (!ok) return false;
    const how = append ? 'h.caretToEnd(el)' : replace ? 'h.selectAll(el)' : 'el.focus()';
    await this.#interact(() => evaluate(this.tabId, this.#withElement(fn, args, `if (el) ${how};`)));
    if (replace && !append && !text) {
      await this.key('Backspace');
      return true;
    }
    await this.typeHere(text);
    return true;
  }

  /**
   * 在当前焦点处输入文字，换行按真实回车。
   * @param {string} text
   */
  async typeHere(text) {
    this.note('type', null, [], short(text, 60));
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) await this.key('Enter');
      if (lines[i]) await this.#interact(() => insertText(this.tabId, lines[i]));
    }
  }

  /**
   * 逐字输入（触发联想下拉时，整串输入有时只会按第一个字联想）。
   * @param {string} text
   * @param {number} [delay]
   */
  async typeSlowly(text, delay = 80) {
    if (!text) return;
    await this.#interact(async () => {
      for (const ch of text) {
        await insertText(this.tabId, ch);
        await sleep(delay);
      }
    });
  }

  /** @param {'Enter' | 'Escape' | 'Backspace' | 'Space' | 'DocEnd'} name */
  async key(name) {
    this.note('key', null, [], name);
    await this.#interact(() => pressKey(this.tabId, name));
  }

  /**
   * 把本地文件交给页面函数返回的 <input type=file>。
   * @param {PageFn} fn
   * @param {any[]} args
   * @param {string[]} paths
   */
  async setFiles(fn, args, paths) {
    return this.#interact(async () => {
      const objectId = await getObjectId(this.tabId, this.#expr(fn, args));
      this.note('setFiles', fn, args, objectId ? paths.map((x) => x.split('/').pop()).join('、') : '找不到上传框');
      if (!objectId) return false;
      await send(this.tabId, 'DOM.setFileInputFiles', { objectId, files: paths });
      return true;
    });
  }

  /**
   * 暂时切到这个标签页（有些平台的编辑器在后台不渲染）。返回恢复函数。
   */
  async bringToFront() {
    const tab = await chrome.tabs.get(this.tabId);
    const [prev] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    await chrome.tabs.update(this.tabId, { active: true });
    await sleep(600);
    return async () => {
      if (prev?.id && prev.id !== this.tabId) await chrome.tabs.update(prev.id, { active: true }).catch(() => {});
    };
  }

  /**
   * 生成表达式：先执行页面函数拿到元素 el，再执行 tail（tail 里可以用 h 和 el）。
   * 扩展后台禁止 eval / new Function，所以这里拼接源码字符串，交给页面执行。
   * @param {PageFn} fn
   * @param {any[]} args
   * @param {string} tail
   */
  #withElement(fn, args, tail) {
    return `(async () => {
      if (!window.__cpHelpers) (${installHelpers.toString()})();
      const h = window.__cpHelpers;
      const el = await (${fn.toString()})(h, ...${JSON.stringify(args)});
      ${tail}
    })()`;
  }

  /**
   * @param {PageFn} fn
   * @param {any[]} args
   */
  #expr(fn, args, plain = false) {
    // plain：结果要按值传回后台。DOM 元素传不回来（React/Vue 会在元素上挂循环引用的内部属性，
    // Chrome 序列化时直接报错），所以元素一律换成 true，只表示「找到了」。
    const tail = plain ? `
      const isNode = (x) => x instanceof Node || (typeof x?.nodeType === 'number' && typeof x.cloneNode === 'function');
      if (isNode(v) || (Array.isArray(v) && v.some(isNode))) return true;` : '';
    return `(async () => {
      if (!window.__cpHelpers) (${installHelpers.toString()})();
      const v = await (${fn.toString()})(window.__cpHelpers, ...${JSON.stringify(args)});${tail}
      return v;
    })()`;
  }
}

const TRACE_MAX = 40;

/** 页面函数的名字；匿名函数取源码开头 */
/** @param {Function} fn */
function fnLabel(fn) {
  return fn.name || short(fn.toString().replace(/\s+/g, ' '), 70);
}

/** @param {string} s @param {number} n */
function short(s, n) {
  s = String(s ?? '');
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

export { sleep };
