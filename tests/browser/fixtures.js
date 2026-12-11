// 各个平台的模拟表单页。只模拟插件依赖的「文字 / placeholder / 交互方式」，用来验证插件逻辑。
import { el, row, radios, toggle, modal, dropdown, topicEditor, fakeUpload, tooltip } from './mock-kit.js';

/** 一个封面上传弹窗；onDone 在点确认后调用 */
function coverDialog({ tabs = [], confirm = '完成', extra = [] } = {}, onDone = () => {}) {
  const preview = el('div', { class: 'preview', text: '未上传' });
  const input = el('input', { type: 'file', accept: 'image/png,image/jpeg' });
  input.addEventListener('change', () => { preview.textContent = `已上传 ${input.__files?.[0]}`; });
  const m = modal(
    el('div', { class: 'dialog-title', text: '设置封面' }),
    el('div', { class: 'tabs' }, ...tabs.map((t) => el('span', { class: 'tab-item', text: t, onclick: () => preview.append(` [${t}]`) }))),
    el('div', { class: 'upload-area' }, el('span', { text: '上传封面' }), input),
    ...extra.map((t) => el('button', { text: t, onclick: () => preview.append(` [${t}]`) })),
    preview,
    el('button', { class: 'btn-primary', text: confirm, onclick: () => { onDone(preview.textContent); m.close(); } }),
  );
  return m;
}

/**
 * 抖音式封面弹窗：竖 / 横两个页签各有自己的上传框（没显示的页签里也挂着），还有一个「替换」用的上传框。
 * 两张都传了才能点「完成」关闭。
 */
function douyinCoverDialog(onDone) {
  const got = {};
  const panes = {};
  const tabs = el('div', { class: 'tabs' });
  const show = (name) => { for (const [k, p] of Object.entries(panes)) p.style.display = k === name ? '' : 'none'; };
  for (const name of ['设置竖封面', '设置横封面']) {
    const input = el('input', { type: 'file', accept: 'image/png,image/jpeg', class: 'semi-upload-hidden-input', style: 'display:none' });
    const replace = el('input', { type: 'file', accept: 'image/png,image/jpeg', class: 'semi-upload-hidden-input-replace', style: 'display:none' });
    input.addEventListener('change', () => { got[name] = input.__files?.[0]; });
    replace.addEventListener('change', () => { got[name] = `替换:${replace.__files?.[0]}`; });
    panes[name] = el('div', { class: 'semi-upload' }, el('span', { text: '上传封面 点击上传文件或拖拽文件到这里' }), input, replace);
    tabs.append(el('span', { class: 'tab-item', text: name, onclick: () => show(name) }));
  }
  show('设置竖封面');
  // 实测抖音弹窗外面有一层全屏遮罩，class 带 modal，层级更高、没有文字
  const mask = el('div', { class: 'dy-creator-content-modal-mask', style: 'position:fixed;inset:0;background:rgba(0,0,0,.2);z-index:999;pointer-events:none' });
  document.body.append(mask);
  const m = modal(el('div', { class: 'dialog-title', text: '设置封面' }), tabs, ...Object.values(panes),
    el('button', { class: 'btn-primary', text: '完成', onclick: () => {
      if (Object.keys(got).length < 2) return; // 少一张就关不掉
      if (window.__coverStuck) return; // 测试用：模拟封面弹窗关不掉（验证后面的步骤会先关掉它）
      onDone(`已上传 竖:${got['设置竖封面']} 横:${got['设置横封面']}`);
      mask.remove();
      m.close();
    } }), el('button', { text: '取消', onclick: () => { mask.remove(); m.close(); } }));
  return m;
}

/** 编辑器换行处插零宽字符（实测抖音这样做，对比文字时要忽略） */
function zeroWidthLines(ed) {
  ed.addEventListener('input', () => {
    for (const line of ed.children) {
      if (line.tagName !== 'DIV' || line.dataset.zw) continue;
      line.dataset.zw = '1';
      line.prepend(document.createTextNode('\u200b'));
    }
  });
  return ed;
}

export const fixtures = {
  youtube(root) {
    const picker = el('input', { type: 'file', accept: 'video/*' });
    const dialog = el('div', { role: 'dialog' }, picker);
    const upload = el('button', { role: 'menuitem', text: '上传视频', onclick: () => root.replaceChildren(dialog) });
    root.append(el('button', { text: '创建', onclick: () => root.append(upload) }));
    picker.onchange = () => {
      const field = (id) => el('div', { id }, el('div', { contenteditable: 'true' }));
      const thumbnail = el('input', { type: 'file', accept: 'image/png' });
      const progress = el('div', { id: 'progress-label', text: 'Uploading 20%' });
      dialog.replaceChildren(field('title-textarea'), field('description-textarea'), thumbnail, progress);
      thumbnail.onchange = () => {
        progress.textContent = thumbnail.__files?.[0]?.endsWith('/封面-16x9.jpg')
          ? '上传完毕' : '上传失败';
      };
    };
  },
  douyin(root) {
    const video = el('input', { type: 'file' });
    root.append(el('div', { class: 'upload-page' }, el('p', { text: '点击上传或拖入视频' }), video));
    video.addEventListener('change', () => {
      const status = el('div', { class: 'upload-status' });
      const declared = el('span', { class: 'decl-value', text: '' });
      const chapters = el('div', { class: 'chapters', text: '' });
      const scheduleBox = el('div');
      const covers = el('span', { class: 'cover-state' });
      root.replaceChildren(
        status,
        row('作品标题', el('input', { placeholder: '填写作品标题，为作品获得更多流量' })),
        row('作品简介', zeroWidthLines(topicEditor('editor-kit-container'))),
        row('封面', el('button', { text: '选择封面', onclick: () => douyinCoverDialog((t) => { covers.textContent = t; }) }), covers),
        // 实测：点「为进度条增加章节信息」才弹出章节框，框里点「智能生成」，再点「知道了」，平台自己在后台生成
        row('视频章节', el('div', { class: 'chapter-entry', text: '为进度条增加章节信息', onclick: () => {
          const m = modal(el('div', { text: '视频章节' }), el('p', { text: '可手动添加，或让平台根据内容生成' }),
            el('button', { text: '智能生成', onclick: () => {
              setTimeout(() => {
                m.node.append(el('p', { text: '正在生成章节，完成后自动填入' }), el('button', { text: '知道了', onclick: () => { chapters.textContent = '生成中'; m.close(); } }));
              }, 300);
            } }));
        } }), chapters),
        row('自主声明', el('button', { class: 'decl-entry', text: '添加声明', onclick: () => {
          const r = radios(['内容由AI生成', '可能引人不适', '无需添加自主声明'], '');
          const m = modal(el('div', { text: '选择声明' }), r.node, el('button', { text: '确定', onclick: () => { declared.textContent = r.value(); m.close(); } }));
        } }), declared),
        row('保存权限', radios(['允许', '不允许'], '允许').node),
        row('发布时间', radios(['立即发布', '定时发布'], '立即发布', (v) => {
          scheduleBox.replaceChildren(v === '定时发布' ? el('input', { placeholder: '日期和时间' }) : '');
        }).node, scheduleBox),
      );
      fakeUpload(status, '上传成功 重新上传');
      // 一直挂着的新功能引导（实测有，也有「我知道了」，不能当成章节的那个）
      document.body.append(el('div', { class: 'mock-tooltip guide-popover', style: 'position:fixed;right:20px;bottom:20px;width:240px;height:130px;background:#fff;border:1px solid #ccc;z-index:999' },
        el('p', { text: '视频预览功能上线啦，发布前可以先看效果' }), el('button', { text: '我知道了' })));
      tooltip('点击发布后，如作品还在上传中，请勿关闭页面，等待上传发布完成。');
    });
  },

  xiaohongshu(root) {
    const video = el('input', { type: 'file', accept: 'video/*' });
    root.append(el('div', { class: 'upload-page' }, video));
    video.addEventListener('change', () => {
      const status = el('div', { class: 'upload-status' });
      const scheduleBox = el('div');
      const coverState = el('span');
      let originalSwitch;
      // 「编辑封面」一直在，但透明，悬停封面图才显示；标题「设置封面」点了没反应
      const entry = el('div', { class: 'cover-edit-entry', style: 'opacity:0' }, el('span', { class: 'cover-edit-entry-text', text: '编辑封面' }));
      entry.addEventListener('click', () => coverDialog({ extra: ['裁剪', '3:4'], confirm: '确定' }, (t) => { coverState.textContent = t; }));
      const pic = el('div', { class: 'default' }, el('img', { alt: '', style: 'width:90px;height:120px;background:#ddd;display:block' }), entry);
      pic.addEventListener('mouseover', () => { entry.style.opacity = '1'; });
      const coverArea = el('div', { class: 'cover-plugin-preview' }, el('div', { class: 'cover-plugin-title' }, el('span', { text: '设置封面' })), pic);
      root.replaceChildren(
        status,
        coverArea, coverState,
        row('标题', el('input', { placeholder: '填写标题会有更多赞哦' })),
        row('正文', topicEditor('tiptap ProseMirror', { topicTag: 'a', topicClass: 'tiptap-topic', attr: 'data-topic' })),
        row('原创声明', el('i', { class: 'custom-switch-icon', text: 'i' }), originalSwitch = toggle(false, (on) => {
          if (!on) return;
          const box = el('input', { type: 'checkbox' });
          const m = modal(el('div', { class: 'dialog-title', text: '声明原创' }), el('label', {}, box, '我已阅读并同意原创声明须知'),
            el('button', { class: 'btn', text: '声明原创', onclick: () => { if (box.checked) m.close(); } }));
        })),
        row('定时发布', toggle(false, (on) => {
          scheduleBox.replaceChildren(on ? el('input', { placeholder: '选择日期和时间' }) : '');
        }), scheduleBox),
      );
      // 视频没传完时开关是灰的，点了没用
      originalSwitch.classList.add('disabled');
      originalSwitch.addEventListener('click', (e) => { if (originalSwitch.classList.contains('disabled')) e.stopImmediatePropagation(); }, true);
      fakeUpload(status, '上传成功');
      setTimeout(() => originalSwitch.classList.remove('disabled'), 1300);
    });
  },

  channels(root) {
    // 表单放进 shadow root，模拟 wujie-app
    const host = el('wujie-app');
    root.append(host);
    const sr = host.attachShadow({ mode: 'open' });
    const style = el('style', { text: document.getElementById('mock-style').textContent });
    const video = el('input', { type: 'file', accept: 'video/mp4,video/x-m4v,video/*' });
    sr.append(style, el('div', {}, video));
    video.addEventListener('change', () => {
      const status = el('div', { class: 'upload-status' });
      const scheduleBox = el('div');
      const coverState = el('span');
      const coverWrap = el('div', { class: 'vertical-cover-wrap' });
      const original = el('input', { type: 'checkbox' });
      const originalRow = el('label', { class: 'original-row' });
      original.addEventListener('change', () => {
        if (!original.checked) return;
        const agree = el('input', { type: 'checkbox' });
        const m = modal(el('div', { class: 'dialog-title', text: '声明原创' }), el('div', { class: 'original-proto-wrapper' }, el('label', {}, agree), el('span', { text: '我已阅读并同意' })),
          el('button', { class: 'weui-btn', text: '声明原创', onclick: () => { if (agree.checked) m.close(); } }));
      });
      sr.append(
        status,
        el('div', { class: 'input-editor', contenteditable: 'true' }),
        row('短标题', el('input', { placeholder: '填写短标题有机会获得更多流量' })),
        row('位置', dropdown('北京市', ['不显示位置', '北京市', '朝阳区'])),
        originalRow,
        row('视频标注', dropdown('请选择', ['无需标注', '内容由AI生成'])),
        row('发表时间', radios(['不定时', '定时'], '不定时', (v) => {
          scheduleBox.replaceChildren(v === '定时' ? el('input', { placeholder: '请选择发表时间' }) : '');
        }).node, scheduleBox),
        coverWrap, coverState,
      );
      // 传完后：上传进度消失、出现视频预览和「声明原创」，页面上没有「上传完成」之类的字
      fakeUpload(status, '');
      setTimeout(() => {
        const v = el('video', { src: 'blob:mock' });
        Object.defineProperty(v, 'readyState', { get: () => 4 });
        status.after(v);
        originalRow.append(original, el('span', { text: '声明原创' }));
      }, 1200);
      // 横竖两格封面并排：4:3（分享卡片）在前，3:4（个人主页卡片）在后；默认都是平台从视频里截的图
      setTimeout(() => {
        const shareImg = el('img', { alt: '', src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=#share', style: 'width:120px;height:90px;display:block' });
        const share = el('div', { class: 'horizontal-cover-wrap' }, el('span', { text: '分享卡片 4:3' }), shareImg,
          el('span', { class: 'edit-btn', text: '更换封面', onclick: () => coverDialog({ confirm: '确认' }, (t) => {
            coverState.textContent = `[4:3] ${t}`;
            if (!t.endsWith('/横.png')) throw new Error('分享卡片选错图片');
            shareImg.src += '-changed';
            vImg.src = shareImg.src + '-crop';
          }) }));
        const vImg = el('img', { alt: '', src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=#vertical', style: 'width:90px;height:120px;display:block' });
        coverWrap.append(el('span', { text: '个人主页卡片 3:4' }), vImg,
          el('span', { class: 'edit-btn', text: '更换封面', onclick: () => {
            const prompt = el('div', { class: 'ant-popover', style: 'width:300px;height:150px' });
            prompt.append(el('div', { class: 'img-recommend-wrap' },
              el('span', { text: '使用此素材作为封面？' }),
              el('button', { text: '使用素材' }),
              el('button', { text: '直接编辑', onclick: () => {
                prompt.remove();
                setTimeout(() => coverDialog({ confirm: '确认' }, (t) => {
                  if (!t.endsWith('/竖.png')) throw new Error('个人主页卡片选错图片');
                  coverState.textContent = t;
                  vImg.src += '-changed';
                }), 500);
              } })));
            document.body.append(prompt);
          } }));
        coverWrap.before(share);
        const lock = el('div', { class: 'vertical-mask-layer', text: '文件上传中，请等待完成后再编辑' });
        coverWrap.append(lock);
        setTimeout(() => lock.remove(), 14000);
      }, 1200);
    });
  },

  bilibili(root) {
    // 实测：两个上传框，起作用的是 .bcc-upload-wrapper 里没有 name 的那个，name=buploader 的没反应
    const video = el('input', { type: 'file', accept: '.mp4,.flv' });
    const decoy = el('input', { type: 'file', name: 'buploader', accept: '.mp4,.flv' });
    root.append(el('div', {}, el('div', { style: 'display:none' }, decoy)), el('div', { class: 'bcc-upload-wrapper' }, video));
    // 上传脚本过一会儿才挂上（太早交文件，页面没反应）
    setTimeout(() => video.addEventListener('change', onVideo), 1500);
    function onVideo() {
      const status = el('div', { class: 'upload-status' });
      const scheduleBox = el('div');
      const coverState = el('span');
      const tagInput = el('input', { placeholder: '按回车键Enter创建标签' });
      const tagBox = el('div', { class: 'tag-container' });
      const addTag = (t) => {
        const tag = el('span', { class: 'tag-item' }, el('span', { class: 'tag-text', text: t }));
        const x = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        x.setAttribute('class', 'close'); x.setAttribute('width', '12'); x.setAttribute('height', '12');
        x.addEventListener('click', () => tag.remove());
        tag.append(x);
        tagBox.append(tag);
      };
      ['自动标签1', '自动标签2'].forEach(addTag);
      let firstAttempt = true;
      tagInput.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || !tagInput.value.trim()) return;
        const name = tagInput.value.trim();
        if (name === '效率工具' && firstAttempt) firstAttempt = false;
        else if (name === 'Agent') setTimeout(() => addTag(name), 3500);
        else addTag(name);
        tagInput.value = '';
        e.preventDefault();
      });
      // 分区：两级选择
      // 新版：一级分区
      const catShown = el('div', { class: 'select-display', text: '生活（推荐）' });
      const catWrap = el('div', { class: 'category-select' }, catShown);
      catShown.addEventListener('click', () => {
        const list = el('ul', { class: 'mock-options' }, ...['生活', '知识', '人工智能', '科技数码'].map((a) => el('li', { text: a, onclick: () => { catShown.textContent = a; list.remove(); } })));
        catWrap.append(list);
      });
      const mainCover = el('div', { class: 'cover-module-main' });
      mainCover.append(el('div', { class: 'cover-empty', text: '上传封面', onclick: () => {
        if (status.textContent !== '上传完成') return;
        coverDialog({}, (t) => {
          coverState.textContent = t;
          if (t.includes('横.png')) mainCover.append(el('img', { src: '/examples/demo-episode/封面/横.png', style: 'width:120px' }));
        });
      } }));
      root.replaceChildren(
        status,
        row('封面', mainCover, coverState),
        row('标题', el('input', { placeholder: '请输入稿件标题' })),
        row('分区', catWrap),
        row('标签', el('div', {}, tagBox, tagInput)),
        row('简介', el('div', { class: 'ql-editor', contenteditable: 'true' })),
        row('创作声明', (() => {
          const inp = el('input', { readonly: 'true', placeholder: '请选择' });
          const wrap = el('div', { class: 'mock-select-wrap' }, inp);
          inp.addEventListener('click', () => {
            const list = el('ul', { class: 'mock-options' }, ...['内容无需标注', '含AI生成内容'].map((o) => el('li', { class: 'mock-option', text: o, onclick: () => { inp.value = o; list.remove(); } })));
            wrap.append(list);
          });
          return wrap;
        })()),
        row('定时发布', toggle(false, (on) => {
          scheduleBox.replaceChildren(on ? el('input', { placeholder: '选择日期和时间' }) : '');
        }), scheduleBox),
      );
      fakeUpload(status, '上传完成', 25000);
    }
  },
};
