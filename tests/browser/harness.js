// 用插件后台的真实代码（job → 适配器 → Page → CDP），对着模拟表单页把每个平台完整跑一遍。
import { STYLE } from './mock-kit.js';
import { fixtures } from './fixtures.js';
import { normalizeConf, toBeijingIso } from '../../src/conf/load.js';
import * as job from '../../src/background/job.js';

document.getElementById('mock-style').textContent = STYLE;

const params = new URLSearchParams(location.search);
const only = params.get('platform');

// ?break=保存权限 ：删掉这一行设置，验证失败时的报错和「失败后继续」
const broken = params.get('break');
if (params.has('stuck')) window.__coverStuck = true;
if (broken) {
  new MutationObserver(() => {
    for (const row of document.querySelectorAll('.form-row')) {
      if (row.querySelector('.form-label')?.textContent === broken) row.remove();
    }
  }).observe(document.body, { childList: true, subtree: true });
}
// 像 React 一样在每个元素上挂循环引用的内部属性：元素被按值传回后台时会报错，用来防止回归
new MutationObserver((records) => {
  for (const r of records) for (const n of r.addedNodes) {
    if (!(n instanceof Element)) continue;
    for (const el of [n, ...n.querySelectorAll('*')]) /** @type {any} */ (el).__reactFiber$mock = { stateNode: el };
  }
}).observe(document.body, { childList: true, subtree: true });

const schedule = toBeijingIso(Date.now() + 3 * 86400_000);

const conf = normalizeConf({
  version: 1,
  video: '成片.mp4',
  schedule,
  platforms: {
    douyin: { title: '测试标题', description: '第一行简介\n第二行简介', topics: ['效率工具', '自媒体'], covers: { '3:4': '封面/竖.png', '4:3': '封面/横.png' } },
    xiaohongshu: { title: '小红书标题', body: '正文第一行\n正文第二行', topics: ['效率工具'], cover: '封面/竖.png' },
    channels: { shortTitle: '视频号短标题', description: '视频号描述', topics: ['效率工具', '自媒体'], covers: { '3:4': '封面/竖.png', '4:3': '封面/横.png' } },
    youtube: { title: 'YouTube 标题', description: '视频说明', cover: '封面-16x9.jpg', schedule: '' },
    bilibili: { title: 'B站标题', description: 'B站简介', tags: ['效率工具', 'Agent'], cover: '封面/横.png', category: '人工智能' },
  },
});

/** @param {string} id */
function request(id) {
  const p = conf.platforms[id];
  const files = Object.fromEntries(Object.entries(p.files).map(([k, v]) => [k, `/mock/ep/${v}`]));
  return { title: '模拟', mode: 'parallel', debug: params.has('debug'), platforms: { [id]: { fields: p.fields, files, relFiles: p.files, missingFiles: [], schedule: p.schedule } } };
}

/** @param {string} id */
function runOne(id) {
  return new Promise((resolve) => {
    const root = document.getElementById('mock-root');
    root.replaceChildren();
    document.querySelectorAll('.mock-modal,.mock-suggest,.mock-tooltip').forEach((n) => n.remove());
    fixtures[id](root);
    job.setHooks({ onChange() {}, onFinish: (snap) => { window.__snap = structuredClone(snap); resolve(structuredClone(snap.platforms[id])); } });
    job.start(request(id));
  });
}

const results = {};
for (const id of Object.keys(fixtures)) {
  if (only && only !== id) continue;
  const r = await runOne(id);
  results[id] = { status: r.status, detail: r.detail, steps: r.steps.map((s) => `${s.status.padEnd(8)} ${s.id}${s.detail ? ` — ${s.detail}` : ''}`) };
}
window.__results = results;
document.getElementById('mock-root').replaceChildren();
document.getElementById('out').textContent = JSON.stringify(results, null, 2);
