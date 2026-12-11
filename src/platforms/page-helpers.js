// 注入到上传页里的辅助函数（挂在 window.__cpHelpers）。
// 这个函数会被 toString() 后在页面里执行，所以不能引用外部变量。
// 找元素尽量靠「可见文字」「placeholder」这类语义特征，少依赖随机 class，平台小改版时更耐用。

/* eslint-disable */
export function installHelpers() {
  if (window.__cpHelpers) return;

  /** 所有可查询的根：document + 所有打开的 shadow root（视频号的表单就在 shadow root 里） */
  function roots() {
    const out = [document];
    const stack = [document.documentElement];
    while (stack.length) {
      const node = stack.pop();
      if (!node) continue;
      if (node.shadowRoot) {
        out.push(node.shadowRoot);
        stack.push(...node.shadowRoot.children);
      }
      stack.push(...node.children);
    }
    return out;
  }

  const h = {
    roots,

    qsa(selector, within) {
      if (within) return [...within.querySelectorAll(selector)];
      const seen = new Set();
      const out = [];
      for (const r of roots()) for (const el of r.querySelectorAll(selector)) if (!seen.has(el)) { seen.add(el); out.push(el); }
      return out;
    },

    qs(selector, within) {
      return h.qsa(selector, within)[0] || null;
    },

    /** 第一个可见的匹配元素 */
    qv(selector, within) {
      return h.qsa(selector, within).find(h.visible) || null;
    },

    visible(el) {
      if (!el || !el.isConnected) return false;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      const s = getComputedStyle(el);
      return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.01;
    },

    text(el) {
      if (!el) return '';
      return (el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
    },

    /** 去掉所有空白，用于对比 */
    squash(s) {
      // 抖音编辑器会在换行处插零宽字符，对比时一并去掉
      return String(s ?? '').replace(/[\s\u200b-\u200d\u2060\ufeff]+/g, '');
    },

    /**
     * 按可见文字找元素，返回「最里层」的匹配（不包含其他匹配元素的那些）。
     * text 可以是字符串或 { re: '正则', flags }。
     */
    byText(text, opts = {}) {
      const { selector = '*', exact = false, within = null, visibleOnly = true } = opts;
      const re = typeof text === 'object' && text.re ? new RegExp(text.re, text.flags || '') : null;
      const want = re ? null : h.squash(text);
      const match = (el) => {
        const t = h.squash(h.text(el));
        if (!t) return false;
        if (re) return re.test(h.text(el));
        return exact ? t === want : t.includes(want);
      };
      let list = h.qsa(selector, within).filter((el) => (!visibleOnly || h.visible(el)) && match(el));
      list = list.filter((el) => !list.some((other) => other !== el && el.contains(other)));
      return list;
    },

    findText(text, opts = {}) {
      const list = h.byText(text, opts);
      if (opts.preferButton) {
        const btn = list.find((el) => el.closest('button,[role=button],a[href],[class*=btn],[class*=Btn],[class*=button],[class*=Button]'));
        if (btn) return btn;
      }
      return list[0] || null;
    },

    /** 选项（单选/按钮组里的一项）是否被选中：只看「只包着这个选项」的那几层，避免把旁边选中的选项算进来 */
    optionOn(el) {
      const want = h.squash(h.text(el));
      let n = el;
      for (let i = 0; n && i < 5; i++, n = n.parentElement) {
        if (i > 0 && h.squash(h.text(n)) !== want) break;
        if (h.isOn(n)) return true;
        const prev = n.previousElementSibling;
        if (prev && !h.squash(h.text(prev)) && h.isOn(prev)) return true;
      }
      return false;
    },

    /** 所有 shadow root 里的文字（innerText 不包含 shadow DOM 的内容） */
    allText() {
      const skip = (c) => /^(STYLE|SCRIPT|LINK|TEMPLATE|NOSCRIPT)$/.test(c.tagName);
      return [h.text(document.body), ...roots().slice(1).flatMap((r) => [...r.children].filter((c) => !skip(c)).map((c) => h.text(c)))].join(' ');
    },

    /** 从元素往上找可以点击的祖先（按钮、单选、开关等），最多 5 层 */
    clickable(el) {
      const sel = 'button,a,label,input,[role=button],[role=radio],[role=checkbox],[role=switch],[role=tab],[role=option],[role=menuitem],[tabindex]';
      const own = h.squash(h.text(el));
      let cur = el;
      for (let i = 0; cur && i < 5; i++, cur = cur.parentElement) {
        // 只往上找「只包着这段文字」的祖先；再往上就是整个列表或整行，点中心会点到别的选项
        if (i > 0 && h.squash(h.text(cur)) !== own) break;
        if (cur.matches?.(sel)) return cur;
        const cls = String(cur.className?.baseVal ?? cur.className ?? '');
        if (/btn|button|radio|checkbox|switch|option|item|tab/i.test(cls)) return cur;
      }
      return el;
    },

    /** 以 label 文字所在元素为起点，逐层往上找包含 selector 的最近容器里的元素 */
    near(labelText, selector, opts = {}) {
      const { maxUp = 6, exact = false } = opts;
      const label = h.findText(labelText, { exact });
      if (!label) return null;
      let cur = label;
      for (let i = 0; cur && i <= maxUp; i++, cur = cur.parentElement || cur.getRootNode()?.host) {
        const found = [...cur.querySelectorAll(selector)].find(h.visible);
        if (found) return found;
      }
      return null;
    },

    /** 以 label 文字所在元素为起点，往上找到「一行设置」的容器 */
    section(labelText, opts = {}) {
      const { maxUp = 5, minChildren = 2, exact = false } = opts;
      const label = h.findText(labelText, { exact });
      if (!label) return null;
      let cur = label;
      for (let i = 0; cur && i < maxUp; i++) {
        const parent = cur.parentElement;
        if (!parent) break;
        cur = parent;
        if (cur.children.length >= minChildren && h.text(cur).length > h.text(label).length) return cur;
      }
      return cur;
    },

    /** 当前最上层的可见弹窗 */
    dialog() {
      // 一行字的提示气泡（tooltip / popover）不算弹窗：要求有一定高度
      const list = h.qsa('[role=dialog],[class*=modal],[class*=Modal],[class*=dialog],[class*=Dialog],[class*=drawer],[class*=Drawer],[class*=popover]')
        .filter((el) => {
          if (!h.visible(el)) return false;
          // 遮罩层（整屏半透明底）不算弹窗：class 带 mask / overlay / backdrop，或者里面没有任何文字
          if (/mask|overlay|backdrop/i.test(String(el.className?.baseVal ?? el.className ?? ''))) return false;
          if (!h.squash(h.text(el))) return false;
          const r = el.getBoundingClientRect();
          return r.width > 200 && r.height > 120;
        });
      const outer = list.filter((el) => !list.some((o) => o !== el && o.contains(el)));
      const isModal = (el) => (el.matches('[role=dialog],[class*=modal],[class*=Modal],[class*=dialog],[class*=Dialog]') ? 1 : 0);
      // 同时开着好几个弹窗时，取最上面那个：在它中心点做命中测试，点到的是它自己才算在最上层
      const onTop = (el) => {
        const r = el.getBoundingClientRect();
        const root = el.getRootNode();
        const hit = (root.elementFromPoint ? root.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 60)) : null);
        return hit && (hit === el || el.contains(hit)) ? 1 : 0;
      };
      const z = (el) => {
        for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
          const v = Number(getComputedStyle(n).zIndex);
          if (v) return v;
        }
        return 0;
      };
      outer.sort((a, b) => onTop(b) - onTop(a) || isModal(b) - isModal(a) || z(b) - z(a)
        || (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? 1 : -1));
      return outer[0] || null;
    },

    /** 判断开关、单选、复选是否处于选中状态 */
    isOn(el) {
      if (!el) return false;
      const nodes = [el, ...el.querySelectorAll('input,[role=switch],[role=checkbox],[role=radio],[aria-checked]')];
      for (const n of nodes) {
        if (n.matches?.('input[type=checkbox],input[type=radio]') && n.checked) return true;
        const a = n.getAttribute?.('aria-checked');
        if (a === 'true') return true;
      }
      for (const n of [el, ...el.querySelectorAll('*')].slice(0, 30)) {
        const cls = String(n.className?.baseVal ?? n.className ?? '');
        if (/(^|[\s_-])(checked|is-checked|active|is-active|selected|on)([\s_-]|$)/i.test(cls) && !/unchecked|inactive|unselected/i.test(cls)) return true;
      }
      return false;
    },

    /** 元素中心点（先滚动到可见区域），并检查这个点是否真的落在元素上 */
    center(el) {
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const root = el.getRootNode();
      const hitEl = (root.elementFromPoint ? root.elementFromPoint(x, y) : document.elementFromPoint(x, y));
      const hit = !!hitEl && (hitEl === el || el.contains(hitEl) || hitEl.contains(el));
      return { x, y, hit };
    },

    /** 设置原生 input 的值并触发 input/change（给 React/Vue 受控组件用的兜底） */
    setValue(el, value) {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },

    /** 选中输入框或可编辑区域里的全部内容（接下来输入的文字会替换它） */
    selectAll(el) {
      el.focus();
      if (el.matches('input,textarea')) {
        el.select();
        return;
      }
      const sel = (el.getRootNode().getSelection?.() || window.getSelection());
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
    },

    /** 把光标放到可编辑区域的末尾 */
    caretToEnd(el) {
      el.focus();
      if (el.matches('input,textarea')) {
        el.setSelectionRange(el.value.length, el.value.length);
        return;
      }
      const sel = (el.getRootNode().getSelection?.() || window.getSelection());
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    },

    valueOf(el) {
      if (!el) return '';
      return el.matches('input,textarea') ? el.value : (el.innerText ?? el.textContent ?? '');
    },

    /** 暂存元素，供后台下一条命令使用（比如拿到坐标后点不到，改用 DOM click） */
    keep(el) {
      h.kept = el;
      return el;
    },
  };

  window.__cpHelpers = h;
}
