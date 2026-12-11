// @ts-check
// 抖音：creator.douyin.com
// 封面横（4:3）竖（3:4）都传；简介里的话题要从联想里选中才算真话题（最多 5 个）；
// 自主声明默认「无需添加自主声明」；保存权限默认「不允许」；视频章节用「智能生成」。

import { beijingParts } from '../conf/load.js';
import { sleep } from './page.js';
import {
  fail, skipped, compareText, notOnLoginPage, byPlaceholder, byText, inDialogByText,
  fillText, readText, addTopicsBySuggestion, chooseOption, readOption, selectSetting, settingShows,
  clickText, uploadImageInDialog, genericUploadState,
} from './steps.js';

const MAX_TOPICS = 5;

const videoInput = (/** @type {any} */ h) => h.qsa('input[type=file]').find((el) => !el.accept || /video|mp4|mov|\*/.test(el.accept)) || null;
const editor = (/** @type {any} */ h) => h.qv('.editor-kit-container[contenteditable=true]') || h.qsa('[contenteditable=true]').find(h.visible) || null;
const TITLE = ['作品标题'];

/** 编辑器里已经变成话题的名字 */
const topicNames = (/** @type {any} */ h) => {
  const ed = h.qv('.editor-kit-container[contenteditable=true]') || h.qsa('[contenteditable=true]').find(h.visible);
  if (!ed) return [];
  return [...ed.querySelectorAll('[data-mention],[class*=mention],[class*=topic],[class*=hashtag]')]
    .map((el) => h.text(el).replace(/^#/, '').trim()).filter(Boolean);
};

/** @type {import('./steps.js').PlatformAdapter} */
export default {
  id: 'douyin',
  name: '抖音',
  uploadUrl: 'https://creator.douyin.com/creator-micro/content/upload',

  async isLoggedIn(page) {
    await page.waitFor(videoInput, [], { timeout: 15000 });
    return (await notOnLoginPage(page)) && !!(await page.run(videoInput));
  },

  uploadState: (ctx) => genericUploadState(ctx.page, { doneTexts: ['重新上传', '上传成功', '更换视频'] }),

  steps: [
    {
      id: 'video',
      name: '上传视频',
      critical: true,
      timeout: 120000,
      async run({ page, files }) {
        if (!(await page.setFiles(videoInput, [], [files.video]))) fail('找不到视频上传框');
        // 选完视频会跳到发布表单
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
      id: 'description',
      name: '简介',
      when: ({ fields }) => (fields.description ? null : '配置里没写简介'),
      async run({ page, fields }) {
        await fillText(page, editor, [], fields.description, '简介编辑器');
      },
      async check({ page, fields }) {
        return compareText((await readText(page, editor, [])) || '', fields.description, { contains: true });
      },
    },
    {
      id: 'topics',
      name: '话题',
      timeout: 90000,
      when: ({ fields }) => (fields.topics.length ? null : '配置里没写话题'),
      async run({ page, fields }) {
        const topics = fields.topics.slice(0, MAX_TOPICS);
        const missing = await addTopicsBySuggestion(page, editor, [], topics);
        const notes = [];
        if (missing.length) notes.push(`没有联想到同名话题，保留为普通文字：${missing.join('、')}`);
        if (fields.topics.length > MAX_TOPICS) notes.push(`抖音最多 ${MAX_TOPICS} 个话题，没加：${fields.topics.slice(MAX_TOPICS).join('、')}`);
        if (notes.length) fail(notes.join('；'));
      },
      async check({ page, fields }) {
        const names = /** @type {string[]} */ (await page.run(topicNames));
        const want = fields.topics.slice(0, MAX_TOPICS);
        const lacking = want.filter((t) => !names.includes(t));
        return lacking.length ? { ok: false, detail: `没有变成话题：${lacking.join('、')}` } : { ok: true };
      },
    },
    {
      id: 'covers',
      name: '封面（横 4:3 + 竖 3:4）',
      timeout: 120000,
      when: ({ files }) => (files['cover:4:3'] || files['cover:3:4'] ? null : '配置里没写封面'),
      async run({ page, files }) {
        const opener = await page.waitFor(byText, ['选择封面', false], { timeout: 15000 })
          ? { fn: byText, args: ['选择封面', false] }
          : { fn: byText, args: ['设置封面', false] };
        await page.click(opener.fn, opener.args, { climb: true });
        if (!(await page.waitFor((h) => !!h.dialog(), [], { timeout: 8000 }))) fail('封面弹窗没有打开');
        const done = [];
        for (const [ratio, tab] of /** @type {const} */ ([['4:3', '设置横封面'], ['3:4', '设置竖封面']])) {
          const path = files[`cover:${ratio}`];
          if (!path) continue;
          if (await page.run(inDialogByText, tab, false)) await page.click(inDialogByText, [tab, false], { climb: true });
          await sleep(800);
          await uploadImageInDialog(page, path, { confirm: [] });
          done.push(ratio);
        }
        if (!(await clickText(page, '完成', { inDialog: true }))) fail('传完封面后找不到「完成」按钮');
        // 只看封面弹窗本身有没有关：页面上还常驻「视频预览功能 / 我知道了」之类的引导气泡，不能算
        const closed = await page.waitFor(() => !document.body.innerText.includes('设置竖封面') && !document.body.innerText.includes('设置横封面'), [], { timeout: 10000 })
          || await page.waitFor((h) => !h.byText('设置竖封面').length && !h.byText('设置横封面').length, [], { timeout: 2000 });
        if (!closed) fail('点了「完成」，但封面弹窗没有关闭');
        return { detail: `已传：${done.join('、')}（请目视确认裁剪）` };
      },
    },
    {
      id: 'selfDeclaration',
      name: '自主声明',
      when: ({ fields }) => fields.selfDeclaration === 'manual' ? '请在平台手动选择' : fields.selfDeclaration == null ? '保持网页现有选项' : null,
      async run({ page, fields }) {
        await selectSetting(page, ['自主声明'], fields.selfDeclaration === 'none' ? '无需添加自主声明' : fields.selfDeclaration, { exact: false });
      },
      check: ({ page, fields }) => settingShows(page, ['自主声明'], fields.selfDeclaration === 'none' ? '无需添加自主声明' : fields.selfDeclaration),
    },
    {
      id: 'allowSave',
      name: '保存权限',
      when: ({ fields }) => fields.allowSave === 'manual' ? '请在平台手动选择' : fields.allowSave == null ? '保持网页现有选项' : null,
      async run({ page, fields }) {
        await chooseOption(page, '保存权限', fields.allowSave ? '允许' : '不允许');
      },
      async check({ page, fields }) {
        const on = await readOption(page, '保存权限', fields.allowSave ? '允许' : '不允许');
        return on ? { ok: true } : { ok: false, detail: `「${fields.allowSave ? '允许' : '不允许'}」没有被选中` };
      },
    },
    {
      id: 'schedule',
      name: '定时发布',
      when: ({ schedule }) => (schedule ? null : '没有设置定时'),
      async run({ page, schedule }) {
        const t = beijingParts(/** @type {string} */ (schedule));
        await chooseOption(page, '发布时间', '定时发布');
        const input = (/** @type {any} */ h) => h.qsa('input').find((el) => h.visible(el) && /日期|时间/.test(el.placeholder || ''));
        if (!(await page.waitFor(input, [], { timeout: 8000 }))) fail('选了「定时发布」后没有出现日期输入框');
        await page.type(input, [], t.dateTime);
        await page.key('Enter');
        await sleep(300);
        await page.key('Escape');
      },
      async check({ page, schedule }) {
        const t = beijingParts(/** @type {string} */ (schedule));
        const v = await page.run((h) => h.qsa('input').find((el) => h.visible(el) && /日期|时间/.test(el.placeholder || ''))?.value || '');
        return compareText(v, t.dateTime);
      },
    },
    {
      id: 'chapters',
      name: '视频章节：智能生成',
      phase: 'afterUpload',
      timeout: 180000,
      when: ({ fields }) => (fields.chapters === 'auto' ? null : '配置里关闭了视频章节'),
      async run({ page }) {
        if (!(await page.waitFor(byText, ['视频章节', false], { timeout: 10000 }))) return skipped('页面上没有「视频章节」（视频短于 15 秒时没有）');
        // 点开章节设置（「视频章节」那一行；标题文字本身点了没反应），弹出的框里有「智能生成」
        if (!(await page.run(byText, '智能生成', false))) {
          const entries = [['智能章节已上线', false], ['为进度条增加章节信息', false], ['添加章节', true], ['视频章节', false]];
          for (const args of entries) {
            if (!(await page.run(byText, ...args))) continue;
            await page.click(byText, args, { climb: true });
            if (await page.waitFor(byText, ['智能生成', false], { timeout: 5000 })) break;
          }
        }
        if (!(await clickText(page, '智能生成', { timeout: 5000, exact: false }))) fail('点开视频章节后，找不到「智能生成」按钮');
        // 点了智能生成会提示「知道了」，点掉之后平台自己在后台生成
        const outcome = await page.waitFor((h) => {
          // 只认和章节有关的「知道了」：页面上还常驻一个「视频预览功能 / 我知道了」的引导气泡
          const ok = [...h.byText('知道了', { exact: true }), ...h.byText('我知道了', { exact: true })].some((el) => {
            let n = el;
            for (let i = 0; n && i < 6; i++) n = n.parentElement;
            return !(n && /视频预览功能/.test(h.text(n)));
          });
          if (ok) return 'ok';
          const d = h.dialog();
          if (d && h.findText({ re: '生成失败|无法生成|不支持' }, { within: d })) return 'none';
          return null;
        }, [], { timeout: 30000, interval: 1000 });
        if (outcome === 'none') return skipped('平台提示没法智能生成章节');
        if (outcome !== 'ok') fail('点了「智能生成」，30 秒内没有出现「知道了」');
        if (!(await clickText(page, '知道了', { timeout: 2000 }))) await clickText(page, '我知道了', { timeout: 2000 });
        await sleep(800);
        return { detail: '已点「智能生成」，平台会在后台生成章节，请稍后目视确认' };
      },
    },
  ],
};
