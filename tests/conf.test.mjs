import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeConf, parseSchedule, beijingParts, normalizeTopics } from '../src/conf/load.js';

test('最小配置：补全默认值', () => {
  const c = normalizeConf({ version: 1, video: 'a.mp4', platforms: { douyin: { title: 't' }, channels: {}, xiaohongshu: {} } });
  assert.deepEqual(c.errors, []);
  assert.equal(c.platforms.douyin.fields.allowSave, false);
  assert.equal(c.platforms.douyin.fields.selfDeclaration, 'none');
  assert.equal(c.platforms.douyin.fields.chapters, 'auto');
  assert.equal(c.platforms.channels.fields.location, 'hidden');
  assert.equal(c.platforms.channels.fields.original, true);
  assert.equal(c.platforms.channels.fields.label, 'none');
  assert.equal(c.platforms.xiaohongshu.fields.original, true);
  assert.equal(c.platforms.douyin.files.video, 'a.mp4');
  assert.equal(c.platforms.douyin.enabled, true);
});

test('B 站默认自制、无需标注，分区留空', () => {
  const c = normalizeConf({ version: 1, video: 'a.mp4', platforms: { bilibili: {} } });
  assert.equal(c.platforms.bilibili.fields.type, 'original');
  assert.equal(c.platforms.bilibili.fields.category, '');
  assert.equal(c.platforms.bilibili.fields.creationDeclaration, 'none');
});

test('版本号不对直接报错', () => {
  const c = normalizeConf({ version: 2, platforms: {} });
  assert.equal(c.errors.length, 1);
});

test('缺视频报错；平台级 video 覆盖顶层', () => {
  const c1 = normalizeConf({ version: 1, platforms: { douyin: {} } });
  assert.match(c1.errors.join(), /没有视频/);
  const c2 = normalizeConf({ version: 1, video: 'a.mp4', platforms: { douyin: { video: 'b.mp4' } } });
  assert.equal(c2.platforms.douyin.video, 'b.mp4');
});

test('类型错误和非法枚举值', () => {
  const c = normalizeConf({ version: 1, video: 'a', platforms: { douyin: { topics: 'x', allowSave: 'no', chapters: 'yes' } } });
  assert.equal(c.errors.length, 3);
});

test('不认识的字段和平台只警告', () => {
  const c = normalizeConf({ version: 1, video: 'a', foo: 1, platforms: { unknown: {}, douyin: { bar: 1 } } });
  assert.deepEqual(c.errors, []);
  assert.equal(c.warnings.length, 3);
});

test('enabled=false', () => {
  const c = normalizeConf({ version: 1, video: 'a', platforms: { douyin: { enabled: false } } });
  assert.equal(c.platforms.douyin.enabled, false);
});

test('封面文件映射', () => {
  const c = normalizeConf({ version: 1, video: 'v.mp4', platforms: {
    douyin: { covers: { '3:4': 'c/v.jpg', '4:3': 'c/h.jpg' } },
    bilibili: { cover: 'c/h.jpg' },
  } });
  assert.deepEqual(c.platforms.douyin.files, { video: 'v.mp4', 'cover:3:4': 'c/v.jpg', 'cover:4:3': 'c/h.jpg' });
  assert.deepEqual(c.platforms.bilibili.files, { video: 'v.mp4', cover: 'c/h.jpg' });
});

test('话题去掉 # 并去重', () => {
  assert.deepEqual(normalizeTopics(['#科普', ' 科普 ', '##知识', '']), ['科普', '知识']);
});

test('定时：各种写法', () => {
  assert.equal(parseSchedule('2026-12-01T20:00:00+08:00'), '2026-12-01T20:00:00+08:00');
  assert.equal(parseSchedule('2026-12-01 20:00'), '2026-12-01T20:00:00+08:00');
  assert.equal(parseSchedule('2026-12-01T12:00:00Z'), '2026-12-01T20:00:00+08:00');
  assert.equal(parseSchedule('2026-12-1 9:05'), '2026-12-01T09:05:00+08:00');
  assert.equal(parseSchedule('明天'), null);
  assert.equal(parseSchedule(''), null);
});

test('定时：平台级覆盖与错误', () => {
  const c = normalizeConf({ version: 1, video: 'a', schedule: '2026-12-01 20:00', platforms: { douyin: {}, bilibili: { schedule: '2026-12-02 08:00' }, channels: { schedule: 'bad' } } });
  assert.equal(c.platforms.douyin.schedule, '2026-12-01T20:00:00+08:00');
  assert.equal(c.platforms.bilibili.schedule, '2026-12-02T08:00:00+08:00');
  assert.match(c.errors.join(), /channels\.schedule/);
});

test('北京时间拆分', () => {
  const p = beijingParts('2026-12-01T20:05:00+08:00');
  assert.equal(p.dateTime, '2026-12-01 20:05');
  assert.equal(p.time, '20:05');
});


test('样例配置没有错误', () => {
  const raw = JSON.parse(readFileSync(new URL('../examples/demo-episode/pub-conf.json', import.meta.url), 'utf8'));
  const c = normalizeConf(raw);
  assert.deepEqual(c.errors, []);
  assert.deepEqual(c.warnings, []);
  assert.equal(Object.keys(c.platforms).length, 4);
});

test('Windows 文件夹路径允许末尾带分隔符', async () => {
  const { normalizePath, checkPath, absolutePath } = await import('../src/sidepanel/folder.js');
  for (const root of ['C:\\Videos\\', 'C:/Videos/']) {
    assert.equal(checkPath(root, { name: 'Videos' }), '');
    assert.equal(absolutePath(root, ['episode'], 'clip.mp4').replaceAll('\\', '/'), 'C:/Videos/episode/clip.mp4');
  }
  assert.equal(normalizePath('C:\\'), 'C:\\');
  assert.equal(normalizePath('/'), '/');
});

test('作品选项优先于平台偏好，原创声明只使用 original 字段', () => {
  const raw = {version: 1, video: 'a.mp4', platforms: {douyin: {allowSave: false}, channels: {confirmOriginalTerms: true}}};
  const conf = normalizeConf(raw, {douyin: {allowSave: true, chapters: 'auto'}, channels: {original: true}});
  assert.equal(conf.platforms.douyin.fields.allowSave, false);
  assert.equal(conf.platforms.douyin.fields.chapters, 'auto');
  assert.equal(conf.platforms.channels.fields.original, true);
  assert.equal(conf.platforms.channels.fields.confirmOriginalTerms, undefined);
});

test('只在所选文件夹本层读取清单', async () => {
  const {readEpisode} = await import('../src/sidepanel/folder.js');
  assert.equal(await readEpisode({getFileHandle: async () => {throw new DOMException('', 'NotFoundError')}}), null);
});

test('精简日志不包含文案、路径或页面快照', async () => {
  const {buildBriefReport} = await import('../src/shared/debug-report.js');
  const text = buildBriefReport({title: '私人文案', platforms: {douyin: {name: '抖音', status: 'check',
    steps: [{name: '上传视频', status: 'failed', detail: '文件夹里找不到：私人文案.mp4'}]}}});
  assert.match(text, /素材缺失/);
  assert.doesNotMatch(text, /私人文案/);
});

test('保留网页选项时跳过该项，作品仍可单独覆盖', () => {
  const raw = { version: 1, video: 'a.mp4', platforms: { channels: { label: 'none' } } };
  const c = normalizeConf(raw, { channels: { original: 'keep', label: 'keep' } });
  assert.equal(c.platforms.channels.fields.original, undefined);
  assert.equal(c.platforms.channels.fields.label, 'none');
});

test('Issue 摘要保留错误发生位置、阶段和耗时，同时省略原始内容', async () => {
  const {buildBriefReport} = await import('../src/shared/debug-report.js');
  const text = buildBriefReport({mode: 'sequential', platforms: {channels: {name: '视频号', status: 'check', steps: []}},
    debugLog: [{platform: 'channels', time: '12:34:56', kind: 'step', step: 'original（声明原创）', status: 'failed',
      message: '找不到：私人文案', ms: 1200, stack: 'Error: 私人文案\n at chrome-extension://aaa/src/platforms/channels.js:38:4',
      snapshot: {url: 'https://private.example/'}}]}, {version: '0.0.1', userAgent: 'Chrome/145.0'});
  for (const token of ['0.0.1', 'Chrome/145.0', '逐个上传', '12:34:56', 'original', '未找到页面控件', '1200 ms', 'src/platforms/channels.js:38:4']) assert.ok(text.includes(token));
  assert.doesNotMatch(text, /private.example|私人文案|chrome-extension/);
});
