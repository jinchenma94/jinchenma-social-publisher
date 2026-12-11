// @ts-check
// 小红书：creator.xiaohongshu.com
// 封面 3:4，要等视频上传完才能改；正文末尾加话题（从联想里选中）；打开原创声明。

import { beijingParts } from '../conf/load.js';
import { sleep } from './page.js';
import {
  fail, skipped, compareText, notOnLoginPage, byPlaceholder, byText, inDialogByText,
  fillText, readText, addTopicsBySuggestion, ensureSwitch, readSwitch, switchInSection, switchEnabled,
  clickText, uploadImageInDialog, genericUploadState,
} from './steps.js';

const videoInput = (/** @type {any} */ h) => h.qsa('input[type=file]').find((el) => !el.accept || /video|mp4|mov|\*/.test(el.accept)) || null;
const editor = (/** @type {any} */ h) => h.qv('.tiptap.ProseMirror') || h.qv('.ProseMirror') || h.qsa('[contenteditable=true]').find(h.visible) || null;
const TITLE = ['标题'];

/** 封面图上的「编辑封面」入口（悬停才显示，所以不要求可见） */
const coverEntry = (/** @type {any} */ h) => {
  const t = h.byText('编辑封面', { visibleOnly: false })[0] || h.byText('修改封面', { visibleOnly: false })[0];
  return t ? (t.closest('[class*=edit-entry]') || t) : null;
};
/** 封面预览图（悬停目标） */
const coverImage = (/** @type {any} */ h) => {
  const t = h.byText('编辑封面', { visibleOnly: false })[0] || h.byText('修改封面', { visibleOnly: false })[0];
  let n = t;
  for (let i = 0; n && i < 6; i++, n = n.parentElement) if (n.querySelector('img') && h.visible(n)) return n;
  return h.qv('.cover-plugin-preview img') || null;
};

const topicNames = (/** @type {any} */ h) => {
  const ed = h.qv('.tiptap.ProseMirror') || h.qv('.ProseMirror') || h.qsa('[contenteditable=true]').find(h.visible);
  if (!ed) return [];
  return [...ed.querySelectorAll('a.tiptap-topic,[class*=topic],[data-topic]')]
    .map((el) => h.text(el).replace(/^#/, '').replace(/\[话题\]#?$/, '').trim()).filter(Boolean);
};

/** @type {import('./steps.js').PlatformAdapter} */
export default {
  id: 'xiaohongshu',
  name: '小红书',
  uploadUrl: 'https://creator.xiaohongshu.com/publish/publish?source=official&target=video',

  async isLoggedIn(page) {
    await page.waitFor(videoInput, [], { timeout: 15000 });
    return (await notOnLoginPage(page)) && !!(await page.run(videoInput));
  },

  uploadState: (ctx) => genericUploadState(ctx.page, { doneTexts: ['上传成功', '重新上传', '替换视频'] }),

  steps: [
    {
      id: 'video',
      name: '上传视频',
      critical: true,
      timeout: 120000,
      async run({ page, files }) {
        if (!(await page.setFiles(videoInput, [], [files.video]))) fail('找不到视频上传框');
        const ready = await page.waitFor(byPlaceholder, TITLE, { timeout: 90000 });
        if (!ready) fail('视频交给上传框后，90 秒内没有出现发布表单');
      },
    },
    {
      id: 'title',
      name: '标题',
      when: ({ fields }) => (fields.title ? null : '配置里没写标题'),
      async run({ page, fields }) {
        await fillText(page, byPlaceholder, TITLE, fields.title, '标题输入框');
      },
      async check({ page, fields }) {
        return compareText((await readText(page, byPlaceholder, TITLE)) || '', fields.title);
      },
    },
    {
      id: 'body',
      name: '正文',
      when: ({ fields }) => (fields.body ? null : '配置里没写正文'),
      async run({ page, fields }) {
        await fillText(page, editor, [], fields.body, '正文编辑器');
      },
      async check({ page, fields }) {
        return compareText((await readText(page, editor, [])) || '', fields.body, { contains: true });
      },
    },
    {
      id: 'topics',
      name: '话题',
      timeout: 120000,
      when: ({ fields }) => (fields.topics.length ? null : '配置里没写话题'),
      async run({ page, fields }) {
        const missing = await addTopicsBySuggestion(page, editor, [], fields.topics);
        if (missing.length) fail(`没有联想到同名话题，保留为普通文字：${missing.join('、')}`);
      },
      async check({ page, fields }) {
        const names = /** @type {string[]} */ (await page.run(topicNames));
        const lacking = fields.topics.filter((/** @type {string} */ t) => !names.includes(t));
        return lacking.length ? { ok: false, detail: `没有变成话题：${lacking.join('、')}` } : { ok: true };
      },
    },
    {
      id: 'schedule',
      name: '定时发布',
      when: ({ schedule }) => (schedule ? null : '没有设置定时'),
      async run({ page, schedule }) {
        const t = beijingParts(/** @type {string} */ (schedule));
        await ensureSwitch(page, '定时发布', true);
        const input = (/** @type {any} */ h) => h.qsa('input').find((el) => h.visible(el) && /日期|时间/.test(el.placeholder || '')) || null;
        if (!(await page.waitFor(input, [], { timeout: 8000 }))) fail('打开「定时发布」后没有出现日期输入框');
        await page.type(input, [], t.dateTime);
        await page.key('Enter');
        await sleep(300);
      },
      async check({ page, schedule }) {
        const t = beijingParts(/** @type {string} */ (schedule));
        const v = await page.run((h) => h.qsa('input').find((el) => h.visible(el) && /日期|时间/.test(el.placeholder || ''))?.value || '');
        return compareText(v, t.dateTime);
      },
    },
    {
      id: 'cover',
      name: '封面 3:4',
      phase: 'afterUpload',
      timeout: 120000,
      when: ({ files }) => (files.cover ? null : '配置里没写封面'),
      async run({ page, files }) {
        // 「编辑封面」浮在封面图上，悬停才显示：先悬停封面图，再点这个入口（看不见也能找到）
        if (!(await page.waitFor(coverEntry, [], { timeout: 10000 }))) fail('找不到封面编辑入口（编辑封面 / 修改封面）');
        await page.hover(coverImage, []);
        await page.click(coverEntry, []);
        await clickText(page, '我知道了', { timeout: 1500 });
        await uploadImageInDialog(page, /** @type {string} */ (files.cover), {
          beforeUpload: ['上传图片', '上传封面', '本地上传'],
          afterUpload: ['裁剪', '3:4'],
          confirm: ['完成', '确定', '确认'],
        });
        return { detail: '已上传，请目视确认裁剪' };
      },
    },
    {
      id: 'original',
      name: '原创声明',
      // 视频没传完时开关是灰的，所以放到上传完成之后
      phase: 'afterUpload',
      timeout: 60000,
      when: ({ fields }) => fields.original ? null : fields.original === false ? '已设置为跳过原创声明' : '保持网页现有选项',
      async run({ page }) {
        if (!(await page.waitFor(switchInSection, ['原创声明'], { timeout: 10000 }))) fail('找不到「原创声明」的开关');
        // 开关是灰的就是平台现在不让开（比如视频太短），跳过并说明
        if (!(await page.waitFor(switchEnabled, ['原创声明'], { timeout: 30000, interval: 1000 }))) {
          return skipped('「原创声明」开关是灰的，平台不让打开（视频太短等情况会这样）', { snap: true });
        }
        await ensureSwitch(page, '原创声明', true);
        // 打开时可能弹出须知：勾选同意，再点确认
        if (await page.waitFor((h) => !!h.dialog(), [], { timeout: 2500 })) {
          if (!await page.run((h) => /原创/.test(h.text(h.dialog())))) return skipped('请在平台检查弹窗');
          const agree = (/** @type {any} */ h) => {
            const d = h.dialog();
            return d ? [...d.querySelectorAll('input[type=checkbox],[role=checkbox],[class*=checkbox]')].find(h.visible) : null;
          };
          if (await page.run(agree)) {
            const on = await page.run((h) => { const d = h.dialog(); const c = d && [...d.querySelectorAll('input[type=checkbox],[role=checkbox],[class*=checkbox]')].find(h.visible); return c ? h.isOn(c) : true; });
            if (!on) await page.click(agree, [], { climb: true });
          }
          for (const t of ['声明原创', '确定', '确认', '同意']) {
            if (await page.run(inDialogByText, t, true)) {
              await page.click(inDialogByText, [t, true], { climb: true });
              break;
            }
          }
          await sleep(800);
        }
      },
      async check({ page }) {
        const on = await readSwitch(page, '原创声明');
        return on ? { ok: true } : { ok: false, detail: '原创声明开关没有打开' };
      },
    },
  ],
};
