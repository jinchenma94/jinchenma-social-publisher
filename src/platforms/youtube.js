// @ts-check
import { skipped, fail, fillText, readText, compareText } from './steps.js';
import { beijingParts } from '../conf/load.js';

const videoInput = (h) => document.querySelector('input[type=file][name=Filedata]') || h.qs('ytcp-uploads-file-picker input[type=file],input[type=file][accept*="video"]');
const createButton = (h) => [...document.querySelectorAll('button')].find((el) =>
  h.visible(el) && /^(创建|建立|創建|Create)$/i.test(el.getAttribute('aria-label') || h.text(el)));
const uploadItem = (h) => [...document.querySelectorAll('[role=menuitem]')].find((el) =>
  h.visible(el) && /^(上传视频|上傳影片|Upload videos?)$/i.test(h.text(el)));

const editor = (h, id) => h.qv(`#${id} [contenteditable=true]`);
const thumbnail = (h) => {
  const form = h.qv('ytcp-uploads-dialog,[role=dialog]');
  if (!form) return null;
  const inputs = [...form.querySelectorAll('input[type=file]')].filter((el) =>
    !el.disabled && /image|\.png|\.jpe?g/i.test(el.accept));
  return inputs.find((el) => el.closest('ytcp-thumbnails-compact-editor,ytcp-thumbnail-uploader,#thumbnail-uploader'))
    || (inputs.length === 1 ? inputs[0] : null);
};

function textStep(id, name, box) {
  return {
    id, name,
    when: ({ fields }) => fields[id] ? null : `配置里没写${name}`,
    run: ({ page, fields }) => fillText(page, editor, [box], fields[id], name),
    async check({ page, fields }) {
      return compareText(await readText(page, editor, [box]) || '', fields[id]);
    },
  };
}

/** @type {import('./steps.js').PlatformAdapter} */
export default {
  id: 'youtube',
  name: 'YouTube',
  uploadUrl: 'https://studio.youtube.com/channel/UC/videos/upload',
  async isLoggedIn(page) {
    if (await page.run(videoInput)) return true;
    return !!(await page.waitFor(createButton, [], { timeout: 20000 }) || await page.run(videoInput));
  },
  uploadState({ page }) {
    return page.run((h) => {
      const form = h.qv('ytcp-uploads-dialog,[role=dialog]');
      const labels = h.qsa('ytcp-video-upload-progress,#progress-label,#upload-status-text,.progress-label,ytcp-video-upload-progress-monitor', form || document)
        .filter(h.visible).map(h.text).join(' ');
      if (/upload failed|upload abandoned|上传失败|上傳失敗/i.test(labels)) return { done: false, failed: true, detail: labels };
      const pct = labels.match(/(\d{1,3})\s*%/);
      if (/finished uploading/i.test(labels)) return { done: true, progress: 100 };
      if (/uploading|正在上传|正在上傳|上传中|上傳中/i.test(labels)) return { done: false, uploading: true, progress: pct ? Number(pct[1]) : null };
      const done = /upload complete|processing (?:will begin|hd|sd|up to)|checks complete|上传完[成毕]|上傳完[成畢]|已上传完毕|已完成上[传傳]|(?:正在|开始|開始)[处處]理|[处處]理即[将將][开開]始|[检檢][查測]完[成畢]/i.test(labels);
      return { done, progress: done ? 100 : null };
    });
  },
  steps: [
    {
      id: 'video', name: '上传视频', critical: true, timeout: 120000,
      async run({ page, files }) {
        if (!(await page.run(videoInput))) {
          if (!(await page.click(createButton, [], { mode: 'dom' }))) fail('Studio 页面上找不到「创建」按钮');
          if (!(await page.waitFor(uploadItem, [], { timeout: 5000 }))) fail('「创建」菜单里找不到「上传视频」');
          await page.click(uploadItem, [], { mode: 'dom' });
          if (!(await page.waitFor(videoInput, [], { timeout: 10000 }))) fail('Studio 没有打开视频上传窗口');
        }
        if (!(await page.setFiles(videoInput, [], [files.video]))) fail('找不到 YouTube 视频上传框');
        if (!(await page.waitFor(editor, ['title-textarea'], { timeout: 90000 }))) fail('未出现视频详情表单');
      },
    },
    textStep('title', '标题', 'title-textarea'),
    textStep('description', '说明', 'description-textarea'),
    {
      id: 'cover', name: '自定义缩略图',
      when: ({ files }) => files.cover ? null : '配置里没写缩略图',
      async run({ page, files }) {
        if (!(await page.waitFor(thumbnail, [], { timeout: 8000 }))) fail('Studio 没有显示可用的自定义缩略图上传框');
        if (!(await page.setFiles(thumbnail, [], [files.cover]))) fail('未找到自定义缩略图上传框，请在 Studio 检查频道权限');
        return { detail: `已提交 ${files.cover.split('/').pop()}，请在 Studio 核对预览` };
      },
    },
    {
      id: 'schedule', name: '定时发布',
      when: ({ schedule }) => schedule ? null : '没有设置定时',
      async run({ schedule }) {
        return skipped(`请在 YouTube Studio 手动设置定时（北京时间 UTC+8） ${beijingParts(schedule).dateTime}`);
      },
    },
  ],
};
