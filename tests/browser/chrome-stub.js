// 浏览器里的假 chrome 对象：把插件发出的 CDP 命令在当前页面里模拟执行。
// 这样插件后台的真实代码（Page、steps、适配器、job）可以直接对着模拟表单页跑。
(() => {
  const objects = new Map();
  let nextId = 1;
  const listener = () => ({ fns: [], addListener(f) { this.fns.push(f); }, removeListener(f) { this.fns = this.fns.filter((x) => x !== f); } });

  /** 穿透 shadow root 找到当前焦点元素 */
  function deepActive() {
    let a = document.activeElement;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    return a;
  }

  /** 穿透 shadow root 找到坐标下的元素 */
  function deepPoint(x, y) {
    let el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  }

  const log = (window.__cdpLog = []);

  async function sendCommand(_target, method, params = {}) {
    log.push(method);
    switch (method) {
      case 'Runtime.evaluate': {
        try {
          // 和真实 CDP 一样：只有 awaitPromise 时才等异步结果
          const raw = (0, eval)(params.expression);
          const value = params.awaitPromise ? await raw : raw;
          if (params.returnByValue === false) {
            if (value == null) return { result: { type: 'object', subtype: 'null' } };
            const id = `obj-${nextId++}`;
            objects.set(id, value);
            return { result: { type: 'object', objectId: id } };
          }
          return { result: { type: typeof value, value: value === undefined ? undefined : JSON.parse(JSON.stringify(value)) } };
        } catch (e) {
          return { exceptionDetails: { exception: { description: String(e && e.stack || e) } } };
        }
      }
      case 'DOM.setFileInputFiles': {
        const el = objects.get(params.objectId);
        if (!(el instanceof Node)) throw new Error(JSON.stringify({ code: -32000, message: "Object id doesn't reference a Node" }));
        el.__files = params.files;
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return {};
      }
      case 'Input.insertText': {
        const a = deepActive();
        if (a && (a.isContentEditable || a.matches('input,textarea'))) document.execCommand('insertText', false, params.text);
        return {};
      }
      case 'Input.dispatchKeyEvent': {
        if (params.type !== 'keyDown') return {};
        const a = deepActive() || document.body;
        const ev = new KeyboardEvent('keydown', { key: params.key, code: params.code, bubbles: true, cancelable: true, composed: true });
        const notCancelled = a.dispatchEvent(ev);
        if (notCancelled && params.key === 'Enter' && a.isContentEditable) document.execCommand('insertParagraph');
        if (notCancelled && params.key === 'Backspace') document.execCommand('delete');
        if (notCancelled && params.key === ' ') document.execCommand('insertText', false, ' ');
        return {};
      }
      case 'Input.dispatchMouseEvent': {
        const el = deepPoint(params.x, params.y);
        if (!el) return {};
        if (params.type === 'mouseMoved') el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, composed: true }));
        if (params.type === 'mousePressed') {
          const f = el.closest('input,textarea,[contenteditable=true],button,a,[tabindex]');
          if (f) f.focus();
        }
        if (params.type === 'mouseReleased') el.click();
        return {};
      }
      default:
        return {};
    }
  }

  window.chrome = {
    debugger: { onDetach: listener(), onEvent: listener(), attach: async () => {}, detach: async () => {}, sendCommand },
    tabs: {
      onUpdated: listener(),
      create: async () => ({ id: 1, windowId: 1, status: 'complete' }),
      get: async () => ({ id: 1, windowId: 1, status: 'complete' }),
      update: async () => ({ id: 1, windowId: 1 }),
      query: async () => [{ id: 2 }],
      remove: async () => {},
    },
    runtime: { getURL: (p) => p, getManifest: () => ({ version: '0.0.0-mock' }), getPlatformInfo: async () => ({}), onMessage: listener(), sendMessage: async () => {} },
    storage: { session: { get: async () => ({}), set: async () => {} }, local: { get: async () => ({}), set: async () => {}, remove: async () => {} } },
    windows: { getLastFocused: async () => ({ id: 1 }), update: async () => {} },
  };
})();
