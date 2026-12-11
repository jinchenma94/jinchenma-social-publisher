// 搭模拟表单页用的小工具。模拟的是「常见写法」，不是任何平台的真实页面。

/**
 * @param {string} tag
 * @param {Record<string, any>} [attrs]
 * @param {...(Node | string)} children
 */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  node.append(...children);
  return node;
}

/** 一行设置：左边名字，右边内容 */
export function row(label, ...content) {
  return el('div', { class: 'form-row' }, el('span', { class: 'form-label' }, label), el('div', { class: 'form-content' }, ...content));
}

/** 单选组；返回 { node, value() } */
export function radios(options, selected, onChange = () => {}) {
  const box = el('div', { class: 'radio-group' });
  let value = selected;
  const render = () => {
    box.replaceChildren(...options.map((o) => el('label', {
      class: `radio-item${o === value ? ' checked' : ''}`,
      onclick: () => { value = o; render(); onChange(o); },
    }, el('span', { class: 'radio-dot' }), el('span', { class: 'radio-text' }, o))));
  };
  render();
  return { node: box, value: () => value };
}

/** 开关 */
export function toggle(on = false, onChange = () => {}) {
  const sw = el('div', { class: 'switch', role: 'switch', 'aria-checked': String(on), tabindex: '0' });
  sw.addEventListener('click', () => {
    on = !on;
    sw.setAttribute('aria-checked', String(on));
    sw.classList.toggle('checked', on);
    onChange(on);
  });
  return sw;
}

/** 弹窗：返回 { node, close } */
export function modal(...children) {
  const node = el('div', { class: 'mock-modal', role: 'dialog' }, ...children);
  document.body.append(node);
  return { node, close: () => node.remove() };
}

/** 下拉：点开显示选项，选中后显示在框里 */
export function dropdown(placeholder, options, onPick = () => {}) {
  const shown = el('div', { class: 'mock-select', text: placeholder });
  const wrap = el('div', { class: 'mock-select-wrap' }, shown);
  shown.addEventListener('click', () => {
    const list = el('ul', { class: 'mock-options' }, ...options.map((o) => el('li', { class: 'mock-option', text: o, onclick: () => {
      shown.textContent = o;
      list.remove();
      onPick(o);
    } })));
    wrap.append(list);
  });
  return wrap;
}

/** 带话题联想的可编辑区：输入 #词 时弹出联想，点选后变成话题节点 */
export function topicEditor(className, { topicTag = 'span', topicClass = '', attr = 'data-mention' } = {}) {
  const ed = el('div', { class: className, contenteditable: 'true' });
  let list = null;
  ed.addEventListener('input', () => {
    list?.remove();
    list = null;
    const m = (ed.innerText || '').replace(/[\s\u200b]+$/, '').match(/#([^\s#]+)$/);
    if (!m) return;
    const word = m[1];
    // 列表本身的 class 能匹配，里面每一项的 class 匹配不上；同名项排第一（实测抖音就是这样，点列表中间会点到别的话题）
    list = el('div', { class: 'mock-suggest mention-list' }, ...[word, `${word}推荐`, `${word}挑战`].map((w) => el('div', { class: 'row', onclick: () => {
      const html = ed.innerHTML;
      const i = html.lastIndexOf(`#${word}`);
      if (i >= 0) {
        ed.innerHTML = `${html.slice(0, i)}<${topicTag} class="${topicClass}" ${attr}="1" contenteditable="false">#${w}</${topicTag}>&nbsp;${html.slice(i + word.length + 1)}`;
      }
      list?.remove();
      list = null;
    } }, el('div', { text: `#${w}` }), el('div', { class: 'suggest-count', text: '12.3万次播放' }))));
    document.body.append(list);
  });
  return ed;
}

/** 一直挂在页面上的提示气泡（实测抖音有，class 带 popover，z-index 比弹窗高） */
export function tooltip(text) {
  const node = el('div', { class: 'semi-popover-wrapper mock-tooltip' }, el('div', { class: 'semi-popover-content', text }));
  document.body.append(node);
  return node;
}

/** 模拟上传进度：先显示「上传中 x%」，ms 毫秒后显示 doneText */
export function fakeUpload(statusNode, doneText, ms = 1200) {
  statusNode.textContent = '上传中 30%';
  setTimeout(() => { statusNode.textContent = '上传中 80%'; }, ms / 2);
  setTimeout(() => { statusNode.textContent = doneText; }, ms);
}

export const STYLE = `
  .mock-modal { position: fixed; top: 60px; left: 50%; transform: translateX(-50%); width: 420px; min-height: 160px; padding: 16px; background: #fff; border: 1px solid #999; z-index: 1000; }
  .mock-tooltip { position: fixed; bottom: 10px; left: 10px; width: 320px; padding: 6px; background: #333; color: #fff; z-index: 3000; }
  .mock-suggest .row { padding: 4px; cursor: pointer; }
  .mock-suggest { position: fixed; top: 10px; right: 10px; width: 220px; background: #fff; border: 1px solid #999; list-style: none; padding: 4px; z-index: 2000; }
  .mock-suggest li, .mock-options li { padding: 4px; cursor: pointer; }
  .mock-options { list-style: none; padding: 4px; border: 1px solid #ccc; background: #fff; }
  .form-row { display: flex; gap: 12px; padding: 6px 0; align-items: center; }
  .form-label { width: 90px; }
  [contenteditable] { min-height: 40px; border: 1px solid #ccc; padding: 4px; width: 400px; }
  .radio-item { margin-right: 10px; cursor: pointer; }
  .switch { width: 36px; height: 18px; border-radius: 9px; background: #ccc; display: inline-block; cursor: pointer; }
  .switch[aria-checked=true] { background: #2563eb; }
  .mock-select { border: 1px solid #ccc; padding: 4px 8px; min-width: 160px; cursor: pointer; }
  button { padding: 4px 10px; }
`;
