// 调试快照：某一步失败时，把上传页当时的样子记下来（只记结构和文字，不截图）。
// 这个函数会被序列化到页面里执行，只能用参数和 h。

/* eslint-disable */
/**
 * @param {any} h
 * @param {string[]} keywords 步骤名里拆出来的关键词，用来定位相关的那一块
 */
export const pageSnapshot = (h, keywords) => {
  const cut = (s, n) => {
    s = String(s ?? '').replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n) + '…' : s;
  };
  const cls = (el) => cut(String(el.className?.baseVal ?? el.className ?? ''), 60);
  const describe = (el) => {
    const bits = [el.tagName.toLowerCase()];
    for (const a of ['type', 'role', 'placeholder', 'data-placeholder', 'aria-label', 'name', 'accept', 'contenteditable']) {
      const v = el.getAttribute(a);
      if (v != null && v !== '') bits.push(`${a}="${cut(v, 40)}"`);
    }
    const c = cls(el);
    if (c) bits.push(`class="${c}"`);
    const val = h.valueOf(el);
    if (val) bits.push(`值="${cut(val, 50)}"`);
    if (el.type === 'file') bits.push(`已选文件=${el.files?.length ?? 0}`);
    if (!h.visible(el)) bits.push('（不可见）');
    return bits.join(' ');
  };
  /** 精简后的 outerHTML：去掉 style、svg 路径、data-v 之类的噪音 */
  const html = (el, n) => {
    const copy = el.cloneNode(true);
    copy.querySelectorAll?.('svg,img,style,script').forEach((x) => x.replaceWith(document.createTextNode(`<${x.tagName.toLowerCase()}>`)));
    for (const x of [copy, ...(copy.querySelectorAll?.('*') || [])]) {
      for (const a of [...(x.attributes || [])]) {
        if (a.name === 'style' || /^data-v-|^data-reactid|^__/.test(a.name)) x.removeAttribute(a.name);
      }
    }
    return cut(copy.outerHTML, n);
  };

  const out = {
    url: location.href,
    title: document.title,
    viewport: `${innerWidth}x${innerHeight}`,
    visibility: document.visibilityState,
    shadowRoots: h.roots().length - 1,
    iframes: [...document.querySelectorAll('iframe')].map((f) => cut(f.src, 80)).slice(0, 5),
  };

  out.fileInputs = h.qsa('input[type=file]').map(describe).slice(0, 10);
  out.inputs = h.qsa('input:not([type=file]):not([type=hidden]),textarea,select,[contenteditable=true],[contenteditable=""]')
    .filter(h.visible).map(describe).slice(0, 40);

  const seen = new Set();
  out.buttons = h.qsa('button,[role=button],[role=radio],[role=checkbox],[role=switch],[role=tab],a,label,[class*=btn],[class*=Btn],[class*=radio],[class*=checkbox],[class*=switch]')
    .filter(h.visible)
    .map((el) => cut(h.text(el), 30))
    .filter((t) => t && !seen.has(t) && seen.add(t))
    .slice(0, 80);

  const dlg = h.dialog();
  out.dialog = dlg ? { text: cut(h.text(dlg), 600), html: html(dlg, 2500) } : null;

  // 和这一步相关的那一块：按关键词找文字，再往上取一行设置的容器
  out.related = [];
  const seenSec = new Set();
  for (const k of keywords || []) {
    if (!k) continue;
    const hits = h.byText(k).slice(0, 3);
    for (const el of hits) {
      const sec = h.section(k) || el.parentElement || el;
      if (seenSec.has(sec)) continue;
      seenSec.add(sec);
      out.related.push({ keyword: k, text: cut(h.text(sec), 300), html: html(sec, 2500) });
    }
    if (!hits.length) out.related.push({ keyword: k, text: '（页面上找不到这段文字）' });
    if (out.related.length >= 6) break;
  }

  out.pageText = cut(h.allText(), 3000);
  return out;
};

/**
 * 从步骤名里拆关键词：「位置：不显示」→ ['位置', '不显示']
 * @param {string} name
 */
export function keywordsOf(name) {
  return String(name || '').split(/[：:·，,\s/（）()]+/).map((s) => s.trim()).filter((s) => s.length >= 2).slice(0, 4);
}
