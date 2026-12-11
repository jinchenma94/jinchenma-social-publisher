// @ts-check
// 视频号：channels.weixin.qq.com
// 表单在 wujie-app 的 shadow root 里（page-helpers 的查询会自动穿透）。
// 封面 3:4，要等视频上传完；描述里直接输入「#话题 」；短标题必填；
// 位置默认「不显示位置」；勾选声明原创；视频标注默认「无需标注」。

import { beijingParts } from '../conf/load.js';
import { sleep } from './page.js';
import {
  fail, skipped, compareText, notOnLoginPage, byPlaceholder, byText, inDialogByText,
  fillText, readText, chooseOption, selectSetting, settingShows, readSwitch,
  uploadImageInDialog, genericUploadState,
} from './steps.js';

const videoInput = (/** @type {any} */ h) => h.qsa('input[type=file]').find((el) => /video|mp4|\*/.test(el.accept || '')) || h.qs('input[type=file]');
const editor = (/** @type {any} */ h) => h.qv('.input-editor') || h.qsa('[contenteditable=true],[contenteditable=""]').find(h.visible) || null;
const SHORT_TITLE = ['短标题'];

/** 声明原创的复选框（只认表单里的那个；弹窗标题和按钮也叫「声明原创」，要排除） */
const originalBox = (/** @type {any} */ h) => {
  const inDialog = (/** @type {any} */ el) => !!el.closest('[role=dialog],[class*=modal],[class*=Modal],[class*=dialog],[class*=Dialog]');
  const labels = h.byText({ re: '声明原创|原创声明' }).filter((/** @type {any} */ el) => !inDialog(el));
  const label = labels[0] || h.byText('原创', { exact: true }).find((/** @type {any} */ el) => !inDialog(el));
  if (!label) return null;
  let cur = label;
  for (let i = 0; cur && i < 4; i++, cur = cur.parentElement) {
    const all = [...cur.querySelectorAll('input[type=checkbox],[role=checkbox],[class*=checkbox]')];
    // 原生 checkbox 常被设成透明，优先找看得见的外壳，没有再用原生的
    const box = all.find(h.visible) || all.find((/** @type {any} */ el) => el.matches('input[type=checkbox]'));
    if (box) return box;
  }
  return label;
};

/** 原创弹窗里「我已阅读并同意」的勾选框（没有就返回 null） */
const agreeBox = (/** @type {any} */ h) => {
  const d = h.dialog();
  if (!d) return null;
  const agreement = d.querySelector('.original-proto-wrapper input[type=checkbox]');
  if (agreement) return agreement;
  const text = h.findText({ re: '我已阅读|已阅读并同意|阅读并同意' }, { within: d });
  if (!text) return null;
  let cur = text;
  for (let i = 0; cur && cur !== d && i < 4; i++, cur = cur.parentElement) {
    if (cur.matches('label,[role=checkbox],[class*=checkbox]')) return cur;
    const all = [...cur.querySelectorAll('input[type=checkbox],[role=checkbox],[class*=checkbox]')];
    const box = all.find(h.visible) || all[0];
    if (box) return box;
  }
  return text;
};

/** 「我已阅读并同意」是否已勾上 */
const agreeOn = (/** @type {any} */ h) => {
  const d = h.dialog();
  if (!d) return true;
  const agreement = d.querySelector('.original-proto-wrapper input[type=checkbox]');
  if (agreement) return agreement.checked;
  const text = h.findText({ re: '我已阅读|已阅读并同意|阅读并同意' }, { within: d });
  if (!text) return true;
  let cur = text;
  for (let i = 0; cur && cur !== d && i < 4; i++, cur = cur.parentElement) {
    const native = cur.querySelector('input[type=checkbox]');
    if (native) return native.checked;
    if (h.isOn(cur)) return true;
  }
  return false;
};

/** 原创弹窗里的确认按钮（「声明原创」优先，且必须是按钮，不是标题）；按钮还是灰的时返回 null */
const declareButton = (/** @type {any} */ h) => {
  const d = h.dialog();
  if (!d) return null;
  const btnSel = 'button,[role=button],[class*=btn],[class*=Btn],[class*=button],[class*=Button]';
  for (const t of ['声明原创', '确定', '确认', '下一步', '同意']) {
    const btn = h.byText(t, { exact: true, within: d }).map((/** @type {any} */ el) => el.closest(btnSel)).find(Boolean);
    if (!btn) continue;
    const cls = String(btn.className?.baseVal ?? btn.className ?? '');
    if (btn.disabled || btn.getAttribute('aria-disabled') === 'true' || /disabled/i.test(cls)) return null;
    return btn;
  }
  return null;
};

/** 声明原创是否已勾上 */
const originalOn = /** @type {any} */ ({
  toString: () => `(h) => { const box = (${originalBox.toString()})(h); return box ? h.isOn(box) : false; }`,
});

const coverCard = (/** @type {any} */ h, ratio) => {
  const vertical = ratio === '3:4';
  const inDialog = (/** @type {any} */ el) => !!el.closest('[role=dialog],[class*=modal],[class*=Modal],[class*=dialog],[class*=Dialog]');
  const byClass = h.qsa(vertical ? '.vertical-cover-wrap,[class*=vertical-cover],[class*=verticalCover]' : '.horizon-cover-wrap,.horizontal-cover-wrap,[class*=horizontalCover]').find((/** @type {any} */ el) => h.visible(el) && !inDialog(el));
  if (byClass) return byClass;
  const label = h.byText({ re: vertical ? '个人主页卡片|个人主页封面|3\\s*[:：]\\s*4|竖版封面' : '分享卡片|4\\s*[:：]\\s*3|横版封面' }).find((/** @type {any} */ el) => !inDialog(el));
  if (!label) return null;
  // 往上找到「只含一张封面图」的那层容器，再往上就把横封面也包进来了
  let cur = label;
  for (let i = 0; cur && i < 5; i++, cur = cur.parentElement) {
    const imgs = [...cur.querySelectorAll('img,[style*=background-image]')].filter(h.visible);
    if (imgs.length === 1) return cur;
    if (imgs.length > 1) break;
  }
  return label.parentElement;
};

/** 指定比例封面的编辑入口 */
const coverOpener = /** @type {any} */ ({
  toString: () => `(h, ratio) => {
    const card = (${coverCard.toString()})(h, ratio);
    if (card) {
      if (h.qv('.vertical-mask-layer,.horizon-mask-layer,.horizontal-mask-layer,.loading-wrap', card)) return null;
      const btn = h.qsa('.edit-btn,[class*=edit]', card)[0]
        || h.findText({ re: '更换封面|编辑封面|修改封面|编辑|更换' }, { within: card, visibleOnly: false });
      return btn && !btn.matches(':disabled,[aria-disabled=true]') ? btn : null;
    }
    return null;
  }`,
});

/** 竖封面有时先推荐已上传的素材，点「直接编辑」后才会打开个人主页卡片编辑器。 */
const verticalEditorState = (/** @type {any} */ h, editorOnly = false) => {
  const prompt = h.qv('.img-recommend-wrap');
  if (!editorOnly && prompt && h.findText('直接编辑', { exact: true, within: prompt })) return 'recommendation';
  const dialog = h.dialog();
  if (!dialog || h.findText('编辑分享卡片', { within: dialog })) return null;
  if (h.qs('input[type=file][accept*=image],input[type=file][accept*=jpg],input[type=file][accept*=png]', dialog)) return 'editor';
  return null;
};

async function openVerticalEditor(page) {
  await page.click(coverOpener, ['3:4'], { climb: true });
  const state = await page.waitFor(verticalEditorState, [], { timeout: 8000 });
  if (state === 'editor') return;
  if (state === 'recommendation') {
    await page.click((h) => {
      const prompt = h.qv('.img-recommend-wrap');
      return prompt && h.findText('直接编辑', { exact: true, within: prompt, preferButton: true });
    });
    const ready = await page.waitFor(verticalEditorState, [true], { timeout: 8000 });
    if (ready === 'editor') return;
  }
  fail('视频号的 3:4 封面编辑器没有打开');
}

/** 指定比例封面当前显示的图（img 地址或背景图地址），用来确认换图成功 */
const coverSrc = /** @type {any} */ ({
  toString: () => `(h, ratio) => {
    const card = (${coverCard.toString()})(h, ratio);
    if (!card) return null;
    return [...card.querySelectorAll('img,[style*=background-image]')]
      .map((el) => el.currentSrc || el.src || getComputedStyle(el).backgroundImage || '').filter(Boolean).join('|');
  }`,
});

/** 指定比例封面的图和传之前不一样了 */
const coverChanged = /** @type {any} */ ({
  toString: () => `(h, ratio, prev) => { const now = (${coverSrc.toString()})(h, ratio); return now && now !== prev ? now : null; }`,
});

function coverStep(id, ratio) {
  const confirmedPreview = new WeakMap();
  return {
    id, name: `封面 ${ratio}`, phase: 'afterUpload', timeout: 120000,
    when: ({ files }) => files[id] ? null : `配置里没写 ${ratio} 封面`,
    async run(ctx) {
      const { page, files } = ctx;
      if (!(await page.waitFor(coverOpener, [ratio], { timeout: 60000 }))) fail(`视频号的 ${ratio} 封面仍不可编辑`);
      const before = await page.run(coverSrc, ratio);
      if (ratio === '3:4') await openVerticalEditor(page);
      await uploadImageInDialog(page, files[id], {
        opener: ratio === '3:4' ? undefined : coverOpener, openerArgs: [ratio],
        beforeUpload: ['上传封面', '本地上传'], confirm: ['确认', '确定', '完成'],
      });
      const preview = await page.waitFor(coverChanged, [ratio, before], { timeout: 10000 });
      if (!preview) fail(`${ratio} 封面预览没有更新，请检查图片`);
      confirmedPreview.set(ctx, preview);
      return { detail: `${ratio} 预览已更新（${files[id].split('/').pop()}）` };
    },
    async check(ctx) {
      const current = await ctx.page.run(coverSrc, ratio);
      return current && current === confirmedPreview.get(ctx)
        ? { ok: true }
        : { ok: false, detail: `${ratio} 封面预览又发生变化，请核对上传结果` };
    },
  };
}

/** @type {import('./steps.js').PlatformAdapter} */
export default {
  id: 'channels',
  name: '视频号',
  uploadUrl: 'https://channels.weixin.qq.com/platform/post/create',

  async isLoggedIn(page) {
    await page.waitFor(videoInput, [], { timeout: 20000 });
    return (await notOnLoginPage(page)) && !!(await page.run(videoInput));
  },

  // 视频号传完后页面上不一定有「上传完成」之类的字；改看表单里的视频预览：
  // 有 <video> 且能读到时长，同时上传区域里已经没有百分比 / 「上传中」，就算传完
  async uploadState(ctx) {
    const viaVideo = await ctx.page.run((h) => {
      const body = h.allText();
      if (/上传失败|上传出错|上传中断/.test(body)) return { done: false, failed: true, detail: '平台提示上传失败' };
      const busy = body.match(/(?:上传中|正在上传|处理中|转码中)[^%]{0,12}?(\d{1,3})\s*%|(\d{1,3})\s*%\s*(?:上传中|已上传)/);
      if (busy) return { done: false, progress: Number(busy[1] || busy[2]) };
      if (/取消上传|上传中|正在上传/.test(body) || h.qv('.vertical-cover-wrap .vertical-mask-layer')) return { done: false, progress: null };
      const v = h.qsa('video').find((el) => el.currentSrc || el.src);
      if (v && (v.readyState >= 1 || v.duration > 0)) return { done: true, progress: 100 };
      return null;
    });
    if (viaVideo) return viaVideo;
    return genericUploadState(ctx.page, { doneTexts: ['更换视频', '重新上传', '删除视频'] });
  },

  steps: [
    {
      id: 'video',
      name: '上传视频',
      critical: true,
      timeout: 120000,
      async run({ page, files }) {
        if (!(await page.setFiles(videoInput, [], [files.video]))) fail('找不到视频上传框');
        const ready = await page.waitFor(editor, [], { timeout: 90000 });
        if (!ready) fail('视频交给上传框后，90 秒内没有出现描述编辑器');
      },
    },
    {
      id: 'description',
      name: '视频描述',
      when: ({ fields }) => (fields.description ? null : '配置里没写视频描述'),
      async run({ page, fields }) {
        await fillText(page, editor, [], fields.description, '描述编辑器');
      },
      async check({ page, fields }) {
        return compareText((await readText(page, editor, [])) || '', fields.description, { contains: true });
      },
    },
    {
      id: 'topics',
      name: '话题',
      when: ({ fields }) => (fields.topics.length ? null : '配置里没写话题'),
      async run({ page, fields }) {
        // 视频号输入「#话题」加空格就会自动识别为话题，不用选联想
        await page.click(editor, []);
        await page.moveCaretToEnd(editor, []);
        for (const t of fields.topics) {
          await page.typeHere(` #${t}`);
          await page.key('Space');
          await sleep(300);
        }
        await page.key('Escape');
      },
      async check({ page, fields }) {
        const text = (await readText(page, editor, [])) || '';
        const lacking = fields.topics.filter((/** @type {string} */ t) => !text.includes(`#${t}`));
        return lacking.length ? { ok: false, detail: `描述里没有：${lacking.map((/** @type {string} */ t) => `#${t}`).join('、')}` } : { ok: true };
      },
    },
    {
      id: 'shortTitle',
      name: '短标题',
      when: ({ fields }) => (fields.shortTitle ? null : '配置里没写短标题'),
      async run({ page, fields }) {
        await fillText(page, byPlaceholder, SHORT_TITLE, fields.shortTitle, '短标题输入框');
      },
      async check({ page, fields }) {
        return compareText((await readText(page, byPlaceholder, SHORT_TITLE)) || '', fields.shortTitle);
      },
    },
    {
      id: 'location',
      name: '位置：不显示',
      async run({ page }) {
        await selectSetting(page, ['位置', '所在位置'], '不显示位置');
      },
      check: ({ page }) => settingShows(page, ['位置', '所在位置'], '不显示位置'),
    },
    {
      id: 'label',
      name: '视频标注',
      when: ({ fields }) => fields.label === 'manual' ? '请在平台手动选择' : fields.label == null ? '保持网页现有选项' : null,
      async run({ page, fields }) {
        await selectSetting(page, ['视频标注', '内容标注', '标注'], fields.label === 'none' ? '无需标注' : fields.label, { exact: false });
      },
      check: ({ page, fields }) => settingShows(page, ['视频标注', '内容标注', '标注'], fields.label === 'none' ? '无需标注' : fields.label),
    },
    {
      id: 'schedule',
      name: '定时发表',
      when: ({ schedule }) => (schedule ? null : '没有设置定时'),
      async run({ page, schedule }) {
        const t = beijingParts(/** @type {string} */ (schedule));
        await chooseOption(page, '发表时间', '定时');
        const input = (/** @type {any} */ h) => h.qsa('input').find((el) => h.visible(el) && /时间|日期/.test(el.placeholder || '')) || null;
        if (!(await page.waitFor(input, [], { timeout: 8000 }))) fail('选了「定时」后没有出现时间输入框');
        await page.type(input, [], t.dateTime);
        await page.key('Enter');
        await sleep(300);
        await page.key('Escape');
      },
      async check({ page, schedule }) {
        const t = beijingParts(/** @type {string} */ (schedule));
        const v = await page.run((h) => h.qsa('input').find((el) => h.visible(el) && /时间|日期/.test(el.placeholder || ''))?.value || '');
        return compareText(v, t.dateTime);
      },
    },
    coverStep('horizontalCover', '4:3'),
    coverStep('cover', '3:4'),
    {
      id: 'original',
      name: '声明原创',
      // 视频传完之后才出现「声明原创」，所以放到上传完成之后
      phase: 'afterUpload',
      timeout: 60000,
      when: ({ fields }) => fields.original ? null : fields.original === false ? '已设置为跳过原创声明' : '保持网页现有选项',
      async run({ page }) {
        // 视频太短时视频号不提供「声明原创」：找不到就跳过并说明
        if (!(await page.waitFor(originalBox, [], { timeout: 20000 }))) return skipped('页面上没有「声明原创」（视频太短，或者这个账号没开通原创功能）', { snap: true });
        if (!(await page.run(originalOn))) {
          await page.click(originalBox, [], { climb: true });
          await sleep(600);
        }
        // 勾上后会弹框：勾「我已阅读并同意」→ 点「声明原创」。有时会连着弹两层，所以最多走 3 轮
        for (let round = 0; round < 3; round++) {
          if (!(await page.waitFor((h) => !!h.dialog(), [], { timeout: round ? 2500 : 4000 }))) break;
          const dialogText = await page.run((h) => h.text(h.dialog()));
          if (!/原创/.test(dialogText)) return skipped('请在平台检查弹窗');
          const head = dialogText.slice(0, 40);
          if (!(await page.run(agreeOn))) {
            await page.click(agreeBox, [], { mode: 'dom' });
            // 若原生控件没有响应，尝试点击可见的标签外壳。
            if (!(await page.waitFor(agreeOn, [], { timeout: 1500 }))) await page.click(agreeBox, [], { climb: true });
            if (!(await page.waitFor(agreeOn, [], { timeout: 1500 }))) fail(`原创弹窗里的「我已阅读并同意」勾不上（弹窗：${head}）`);
          }
          // 勾完同意后按钮才会变亮
          if (!(await page.waitFor(declareButton, [], { timeout: 5000 }))) fail(`原创弹窗里的「声明原创」按钮一直是灰的或者找不到（弹窗：${head}）`);
          await page.click(declareButton, [], { mode: 'mouse' });
          // 等这一层弹窗关掉或换成下一层
          await page.waitFor((h, prev) => { const d = h.dialog(); return !d || h.text(d).slice(0, 40) !== prev; }, [head], { timeout: 5000 });
          await sleep(500);
        }
        if (!(await page.run(originalOn))) fail('走完原创弹窗后，「声明原创」还是没勾上');
      },
      async check({ page }) {
        const on = await page.run(originalOn);
        return on ? { ok: true } : { ok: false, detail: '「声明原创」没有勾上' };
      },
    },
  ],
};
