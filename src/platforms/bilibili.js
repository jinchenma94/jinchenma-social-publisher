// @ts-check
// B 站：member.bilibili.com
// 封面只传 4:3，16:9 由 B 站自动生成；封面编辑器在后台标签页不渲染，这一步会短暂切到前台。
// 类型「自制」（新版投稿页没有这一项时跳过）；分区按配置选，没写就保留 B 站推荐；创作声明默认「无需标注」。

import { beijingParts } from '../conf/load.js';
import { sleep } from './page.js';
import {
  fail, skipped, compareText, notOnLoginPage, byPlaceholder, byText,
  fillText, readText, chooseOption, readOption, selectSetting, settingShows, ensureSwitch,
  uploadImageInDialog, genericUploadState, sectionEntry, optionInSection,
} from './steps.js';

// 页面上有好几个视频上传框（有的是闲置的）。按可能性排序：name=buploader 且所在区域显示着的排最前。
// i 是序号：第一个不起作用时，换下一个再试。
const videoInputAt = (/** @type {any} */ h, /** @type {number} */ i) => {
  const all = h.qsa('input[type=file]').filter((el) => !el.accept || /video|mp4|mov|\*/.test(el.accept));
  // 上传框自己通常是隐藏的；看它的直接容器有没有被 display:none
  const shown = (el) => { const box = el.parentElement; return !!box && (box.checkVisibility ? box.checkVisibility() : h.visible(box)); };
  // 实测：起作用的是 .bcc-upload-wrapper 里没有 name 的那个，name=buploader 的没反应；两个都留着轮流试
  const score = (el) => (el.closest('.bcc-upload-wrapper') ? 2 : 0) + (el.name === 'buploader' ? 0 : 1) + (shown(el) ? 1 : 0);
  const sorted = all.map((el, k) => ({ el, k, s: score(el) })).sort((a, b) => b.s - a.s || a.k - b.k).map((x) => x.el);
  return sorted[i] || null;
};
const videoInputCount = (/** @type {any} */ h) => h.qsa('input[type=file]').filter((el) => !el.accept || /video|mp4|mov|\*/.test(el.accept)).length;
const videoInput = (/** @type {any} */ h) => {
  const all = h.qsa('input[type=file]').filter((el) => !el.accept || /video|mp4|mov|\*/.test(el.accept));
  return all.find((el) => el.name === 'buploader') || all[0] || null;
};

/** 页面有没有开始处理这个视频：出现了稿件表单、文件名，或者上传进度 */
const uploadStarted = (/** @type {any} */ h, /** @type {string} */ name) => {
  if (h.qsa('input').some((el) => h.visible(el) && /标题/.test(el.placeholder || ''))) return 'form';
  const body = h.allText();
  if (name && body.includes(name)) return 'name';
  if (/上传中|上传速度|剩余时间|\d+(\.\d+)?\s*%/.test(body)) return 'progress';
  return null;
};
const TITLE = ['标题'];
const descEditor = (/** @type {any} */ h) => h.qsa('.ql-editor').find(h.visible)
  || h.qsa('textarea').find((el) => h.visible(el) && /简介/.test(el.placeholder || '')) || null;
const TAG_INPUT = ['回车'];

/** 已有标签的文字 */
const tagNames = (/** @type {any} */ h) => {
  const input = h.qsa('input').find((el) => h.visible(el) && (el.placeholder || '').includes('回车'));
  let box = input;
  for (let i = 0; box && i < 4; i++) box = box.parentElement;
  if (!box) return [];
  return [...box.querySelectorAll('[class*=tag] [class*=text],[class*=label-item],[class*=tag-item],[class*=tag]')]
    .filter((el) => h.visible(el) && el.children.length <= 2)
    .map((el) => h.text(el)).filter((t) => t && t.length <= 20);
};

/** 只读当前主封面，不把系统推荐的候选图算进去。 */
const coverPreview = (/** @type {any} */ h, previous = null) => {
  const main = h.qv('.cover-module-main');
  if (!main) return previous === null ? '' : false;
  const image = h.qv('img', main);
  let src = image?.currentSrc || image?.src || '';
  for (const el of [main, ...main.querySelectorAll('[style*=background]')]) {
    if (src) break;
    const bg = getComputedStyle(el).backgroundImage;
    if (h.visible(el) && bg.startsWith('url(')) src = bg;
  }
  return previous === null ? src : !!src && src !== previous;
};

/** 已有标签的删除按钮 */
const tagCloseButton = (/** @type {any} */ h) => {
  const input = h.qsa('input').find((el) => h.visible(el) && (el.placeholder || '').includes('回车'));
  let box = input;
  for (let i = 0; box && i < 4; i++) box = box.parentElement;
  if (!box) return null;
  return [...box.querySelectorAll('[class*=close],[class*=delete],[class*=remove]')].find(h.visible) || null;
};

/** @type {import('./steps.js').PlatformAdapter} */
export default {
  id: 'bilibili',
  name: 'B 站',
  uploadUrl: 'https://member.bilibili.com/platform/upload/video/frame',

  async isLoggedIn(page) {
    await page.waitFor(videoInput, [], { timeout: 15000 });
    return (await notOnLoginPage(page)) && !!(await page.run(videoInput));
  },

  async uploadState(ctx) {
    const u = await genericUploadState(ctx.page, { doneTexts: ['上传完成', '更换视频'] });
    if (!u.failed && u.progress == null) {
      const pct = await ctx.page.run((h) => {
        const m = h.allText().match(/已经上传[：:]\s*[\d.]+\s*[KMG]B\s*\/\s*[\d.]+\s*[KMG]B[^%]{0,100}?剩余时间[：:][^%]{0,30}?\s(\d{1,3})%/i);
        return m ? Number(m[1]) : null;
      });
      if (pct != null) u.progress = pct;
    }
    if (u.done && await ctx.page.run((h) => !!h.findText({ re: '^上传中[.。…]*$' }))) {
      return { done: false, progress: null };
    }
    // B 站有时会弹「请完成短信验证」，不验证视频就一直卡在 0%
    if (!u.done && await ctx.page.run(() => /请完成短信验证/.test(document.body.innerText))) {
      return { ...u, note: 'B 站要求短信验证：请到这个标签页里完成验证，视频才会继续上传' };
    }
    return u;
  },

  steps: [
    {
      id: 'video',
      name: '上传视频',
      critical: true,
      timeout: 120000,
      async run({ page, files }) {
        // 上传框出现后，B 站的上传脚本还要一会儿才挂上去：先等页面稳定
        await sleep(2500);
        const name = String(files.video).split('/').pop() || '';
        const count = Math.max(1, Number(await page.run(videoInputCount)) || 1);
        let started = null;
        for (let attempt = 0; attempt < 4 && !started; attempt++) {
          const i = attempt % count;
          if (!(await page.setFiles(videoInputAt, [i], [files.video]))) continue;
          started = await page.waitFor(uploadStarted, [name], { timeout: 12000, interval: 600 });
          if (!started) page.note(`第 ${attempt + 1} 次交给上传框没反应`, null, [], `上传框序号 ${i}，共 ${count} 个`);
        }
        if (!started) fail(`视频交给上传框 4 次，页面都没有开始上传（共 ${count} 个视频上传框）`);
        const ready = await page.waitFor(byPlaceholder, TITLE, { timeout: 90000 });
        if (!ready) fail('视频交给上传框后，90 秒内没有出现稿件表单');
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
      id: 'type',
      name: '类型',
      when: ({ fields }) => fields.type === 'manual' ? '请在平台手动选择' : fields.type == null ? '保持网页现有选项' : null,
      async run({ page, fields }) {
        const option = fields.type === 'repost' ? '转载' : '自制';
        // 新版投稿页上没有「类型（自制 / 转载）」这一项了：找不到就跳过，不当成失败
        if (!(await page.waitFor(optionInSection, ['类型', option], { timeout: 4000 }))) {
          return skipped('投稿页上没有「类型（自制 / 转载）」这一项（新版 B 站已经去掉了）', { snap: true });
        }
        await chooseOption(page, '类型', option);
        if (fields.type === 'repost' && fields.source) {
          await fillText(page, byPlaceholder, ['转载'], fields.source, '转载来源输入框');
        }
      },
      async check({ page, fields }) {
        const option = fields.type === 'repost' ? '转载' : '自制';
        return (await readOption(page, '类型', option)) ? { ok: true } : { ok: false, detail: `「${option}」没有被选中` };
      },
    },
    {
      id: 'category',
      name: '分区',
      async run({ page, fields }) {
        if (!fields.category) return skipped('配置里没写分区，保留 B 站推荐');
        const parts = String(fields.category).split('/').map((s) => s.trim()).filter(Boolean);
        if (!(await page.run(sectionEntry, '分区'))) fail('找不到「分区」选择器');
        await page.click(sectionEntry, ['分区']);
        for (const part of parts) {
          if (!(await page.waitFor(byText, [part, true], { timeout: 5000 }))) {
            await page.key('Escape');
            fail(`分区里找不到「${part}」`);
          }
          await page.click(byText, [part, true], { climb: true });
          await sleep(500);
        }
      },
      async check({ page, fields }) {
        if (!fields.category) return { ok: true };
        const last = String(fields.category).split('/').pop()?.trim() || '';
        return settingShows(page, ['分区'], last);
      },
    },
    {
      id: 'tags',
      name: '标签',
      recheckMismatch: true,
      timeout: 90000,
      when: ({ fields }) => (fields.tags.length ? null : '配置里没写标签'),
      async run({ page, fields }) {
        // 先清掉 B 站自动带的标签
        for (let i = 0; i < 20 && (await page.run(tagCloseButton)); i++) {
          await page.click(tagCloseButton, [], { mode: 'dom' });
          await sleep(200);
        }
        if (!(await page.waitFor(byPlaceholder, TAG_INPUT, { timeout: 8000 }))) fail('找不到标签输入框');
        const add = async (tag) => {
          await page.type(byPlaceholder, TAG_INPUT, tag, { replace: true });
          await page.key('Enter');
          await sleep(500);
        };
        for (const tag of fields.tags) await add(tag);
        // 回车后标签可能延迟出现，给页面几秒钟，再逐个检查并补交。
        const names = await page.run(tagNames);
        if (fields.tags.some((tag) => !names.includes(tag))) await sleep(4000);
        for (const tag of fields.tags) {
          if (!(await page.run(tagNames)).includes(tag)) await add(tag);
        }
      },
      async check({ page, fields }) {
        const names = /** @type {string[]} */ (await page.run(tagNames));
        const lacking = fields.tags.filter((/** @type {string} */ t) => !names.includes(t));
        return lacking.length ? { ok: false, detail: `页面上暂未识别到标签：${lacking.join('、')}` } : { ok: true };
      },
    },
    {
      id: 'description',
      name: '简介',
      when: ({ fields }) => (fields.description ? null : '配置里没写简介'),
      async run({ page, fields }) {
        await fillText(page, descEditor, [], fields.description, '简介编辑器');
      },
      async check({ page, fields }) {
        return compareText((await readText(page, descEditor, [])) || '', fields.description);
      },
    },
    {
      id: 'cover',
      name: '封面 4:3',
      phase: 'afterUpload',
      timeout: 120000,
      when: ({ files }) => (files.cover ? null : '配置里没写封面'),
      async run({ page, files }) {
        const restore = await page.bringToFront();
        try {
          const before = await page.run(coverPreview);
          const opener = (/** @type {any} */ h) => h.qv('.cover-module-main .cover-empty')
            || h.findText('更改封面') || h.findText('上传封面') || h.findText('设置封面') || h.qv('[class*=cover-upload]') || h.qv('.cover-module-main');
          await uploadImageInDialog(page, /** @type {string} */ (files.cover), {
            opener,
            beforeUpload: ['上传封面', '本地上传'],
            confirm: ['完成', '确定', '确认'],
          });
          const changed = await page.waitFor(coverPreview, [before], { timeout: 10000 });
          if (!changed) fail('已提交 4:3 图片，但未确认投稿页主封面预览已更新，请检查封面');
        } finally {
          await restore();
        }
        return { detail: '已提交 4:3 图片，主封面预览已更新' };
      },
    },
    {
      id: 'creationDeclaration',
      name: '创作声明',
      when: ({ fields }) => fields.creationDeclaration === 'manual' ? '请在平台手动选择' : fields.creationDeclaration == null ? '保持网页现有选项' : null,
      async run({ page, fields }) {
        await selectSetting(page, ['创作声明'], fields.creationDeclaration === 'none' ? '无需标注' : fields.creationDeclaration, { exact: false });
      },
      check: ({ page, fields }) => settingShows(page, ['创作声明'], fields.creationDeclaration === 'none' ? '无需标注' : fields.creationDeclaration),
    },
    {
      id: 'schedule',
      name: '定时发布',
      when: ({ schedule }) => (schedule ? null : '没有设置定时'),
      async run({ page, schedule }) {
        const t = beijingParts(/** @type {string} */ (schedule));
        await ensureSwitch(page, '定时发布', true);
        // B 站是自定义的日期、时间面板：先试输入框，不行就报错让人手动设
        const input = (/** @type {any} */ h) => h.qsa('input').find((el) => h.visible(el) && /日期|时间/.test(el.placeholder || '')) || null;
        if (!(await page.waitFor(input, [], { timeout: 5000 }))) fail(`已打开定时开关，但没找到可输入的日期框，请手动设置为 ${t.dateTime}`);
        await page.type(input, [], t.dateTime);
        await page.key('Enter');
      },
      async check({ page, schedule }) {
        const t = beijingParts(/** @type {string} */ (schedule));
        // 日期、时间可能显示为文字，也可能在输入框里：两样都收集
        const text = await page.run((h) => {
          const label = h.findText('定时发布');
          const box = label?.parentElement?.parentElement?.parentElement;
          if (!box) return '';
          return h.text(box) + ' ' + [...box.querySelectorAll('input')].map((i) => i.value).join(' ');
        });
        const ok = String(text).includes(t.date) && String(text).includes(t.time);
        return ok ? { ok: true } : { ok: false, detail: `页面上没有显示 ${t.dateTime}` };
      },
    },
  ],
};
