// 用一个假的 chrome 对象加载后台的全部模块，确保导入导出都对得上、适配器结构完整。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const listener = { addListener() {} };
globalThis.chrome = {
  debugger: { onDetach: listener, onEvent: listener, attach: async () => {}, detach: async () => {}, sendCommand: async () => ({}) },
  storage: { session: { get: async () => ({}), set: async () => {} }, local: { get: async () => ({}), set: async () => {} } },
  runtime: { onMessage: listener, sendMessage: async () => {}, getURL: (p) => p, getPlatformInfo: async () => ({}) },
  notifications: { onClicked: listener, create: async () => {} },
  action: { onClicked: listener, setBadgeText() {}, setBadgeBackgroundColor() {} },
  tabs: { onUpdated: listener, create: async () => ({}), get: async () => ({}), update: async () => ({}), query: async () => [], remove: async () => {} },
  windows: { update: async () => {} },
};

test('后台入口能加载', async () => {
  await import('../src/background/index.js');
});

test('适配器结构完整', async () => {
  const { ADAPTERS } = await import('../src/platforms/index.js');
  assert.deepEqual(Object.keys(ADAPTERS), ['douyin', 'xiaohongshu', 'channels', 'bilibili', 'youtube']);
  for (const ad of Object.values(ADAPTERS)) {
    assert.ok(ad.uploadUrl.startsWith('https://'), ad.id);
    assert.equal(typeof ad.isLoggedIn, 'function');
    assert.equal(typeof ad.uploadState, 'function');
    const ids = ad.steps.map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length, `${ad.id} 步骤 id 重复`);
    assert.equal(ad.steps[0].id, 'video');
    assert.equal(ad.steps[0].critical, true);
    for (const s of ad.steps) assert.equal(typeof s.run, 'function', `${ad.id}.${s.id}`);
  }
});

test('每个平台都有用户要求的步骤', async () => {
  const { ADAPTERS } = await import('../src/platforms/index.js');
  const has = (id, ...steps) => steps.forEach((s) => assert.ok(ADAPTERS[id].steps.some((x) => x.id === s), `${id} 缺少 ${s}`));
  has('douyin', 'title', 'description', 'topics', 'covers', 'selfDeclaration', 'allowSave', 'schedule', 'chapters');
  has('xiaohongshu', 'title', 'body', 'topics', 'original', 'schedule', 'cover');
  has('channels', 'description', 'topics', 'shortTitle', 'location', 'original', 'label', 'schedule', 'cover');
  has('bilibili', 'title', 'type', 'category', 'tags', 'description', 'cover', 'creationDeclaration', 'schedule');
});

test('重试时原标签页已关闭，返回操作提示并记录步骤失败', async (t) => {
  const job = await import('../src/background/job.js');
  const step = { id: 'title', name: '标题', status: 'mismatch' };
  job.restore({
    running: false,
    platforms: { douyin: { id: 'douyin', tabId: 42, status: 'check', steps: [step] } },
  });
  t.mock.method(chrome.tabs, 'get', async () => { throw new Error('No tab with id: 42'); });
  job.setHooks({ onChange() {}, onFinish() {} });
  await assert.rejects(job.retryStep('douyin', 'title'), /原上传标签页已关闭/);
  assert.equal(step.status, 'failed');
  assert.match(step.detail, /重新打开上传页/);
  assert.equal(job.getJob().running, false);
});

test('执行中拒绝重置，结束后可清除任务并重复重置', async () => {
  const job = await import('../src/background/job.js');
  job.start({ title: '测试作品', mode: 'parallel', platforms: {} });
  assert.throws(() => job.reset(), /任务进行中/);
  assert.equal(job.getJob().title, '测试作品');
  await Promise.resolve();
  job.reset();
  assert.equal(job.getJob(), null);
  job.reset();
  assert.equal(job.getJob(), null);
});
