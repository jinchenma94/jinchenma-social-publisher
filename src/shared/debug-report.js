// @ts-check
// 把任务快照里的调试记录整理成一段文本，复制后发给开发者排查。

import { STEP_LABEL, PLATFORM_LABEL } from './status.js';

/**
 * @param {any} snap 后台的任务快照
 * @param {{ version?: string, userAgent?: string }} [env]
 * @returns {string}
 */
export function buildDebugReport(snap, env = {}) {
  if (!snap) return '';
  const log = /** @type {any[]} */ (snap.debugLog || []);
  const lines = [];
  lines.push('# 马上发 · 完整调试日志');
  lines.push('');
  lines.push(`- 插件版本：${env.version || '?'}`);
  lines.push(`- 浏览器：${env.userAgent || '?'}`);
  lines.push(`- 开始：${stamp(snap.startedAt)}　结束：${snap.finishedAt ? stamp(snap.finishedAt) : '（还在进行）'}`);
  lines.push(`- 本期：${snap.title}　方式：${snap.mode === 'sequential' ? '逐个' : '并行'}`);
  lines.push('');

  for (const p of Object.values(/** @type {Record<string, any>} */ (snap.platforms || {}))) {
    lines.push(`## ${p.name}（${p.id}）— ${PLATFORM_LABEL[p.status] || p.status}${p.detail ? `：${p.detail}` : ''}`);
    lines.push('');
    const timeline = log.filter((e) => e.platform === p.id && e.kind === 'step');
    for (const s of p.steps) {
      const t = timeline.filter((e) => e.step?.startsWith(`${s.id}（`) || e.step === s.id).pop();
      const ms = t?.ms != null ? `　${(t.ms / 1000).toFixed(1)}s` : '';
      lines.push(`- [${STEP_LABEL[s.status] || s.status}] ${s.id}（${s.name}）${s.detail ? ` — ${s.detail}` : ''}${ms}`);
    }
    lines.push('');

    const req = snap.request?.platforms?.[p.id];
    if (req) {
      lines.push('<details><summary>配置</summary>');
      lines.push('');
      lines.push('```json');
      lines.push(JSON.stringify({ fields: req.fields, files: req.relFiles, missingFiles: req.missingFiles, schedule: req.schedule }, null, 2));
      lines.push('```');
      lines.push('</details>');
      lines.push('');
    }

    const problems = log.filter((e) => e.platform === p.id && (e.snapshot || e.stack));
    for (const e of problems) {
      lines.push(`### ${e.time} ${kindLabel(e.kind)}${e.step ? `：${e.step}` : ''} — ${STEP_LABEL[e.status] || e.status || ''}`);
      lines.push('');
      lines.push(e.message || '（没有说明）');
      lines.push('');
      if (e.stack) {
        lines.push('```');
        lines.push(e.stack);
        lines.push('```');
        lines.push('');
      }
      if (e.trace?.length) {
        lines.push('页面操作（最近的在最后）：');
        lines.push('```');
        lines.push(...e.trace);
        lines.push('```');
        lines.push('');
      }
      if (e.snapshot) {
        lines.push('页面快照：');
        lines.push('```json');
        lines.push(JSON.stringify(e.snapshot, null, 1));
        lines.push('```');
        lines.push('');
      }
    }
  }
  if (!log.length) lines.push('（没有调试记录：开始填写时调试开关是关着的）');
  return lines.join('\n');
}

/** 有多少条带页面快照的问题记录 */
/** @param {any} snap */
export function countProblems(snap) {
  return (snap?.debugLog || []).filter((/** @type {any} */ e) => e.snapshot || e.stack).length;
}

/** @param {string} kind */
function kindLabel(kind) {
  return { step: '步骤', login: '登录检查', upload: '视频上传', recheck: '整页复核', platform: '平台出错' }[kind] || kind;
}

/** @param {number} t */
function stamp(t) {
  const d = new Date(t);
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// 原始错误可能含作品文案和本地路径，Issue 摘要只提取固定分类和插件内部代码位置。
function briefReason(detail = '', status) {
  if (status === 'mismatch') return '页面值与配置不一致';
  if (/文件夹里找不到|文件不存在/.test(detail)) return '素材缺失';
  if (/登录/.test(detail)) return '登录检查未通过';
  if (/一直是灰|开关是灰|平台不让/.test(detail)) return '页面控件不可用';
  if (/勾不上|没勾上|没有打开/.test(detail)) return '控件状态未改变';
  if (/无法访问|权限|not allowed/i.test(detail)) return '访问受限';
  if (/超时|timeout|timed out/i.test(detail)) return '等待超时';
  if (/找不到|未找到|页面上没有/.test(detail)) return '未找到页面控件';
  if (/弹窗/.test(detail)) return '弹窗需要检查';
  return '请结合步骤及完整日志定位';
}

/** @param {any} snap @param {{version?:string,userAgent?:string}} [env] */
export function buildBriefReport(snap, env = {}) {
  const browser = env.userAgent?.match(/(?:Chrome|Chromium)\/[\d.]+/)?.[0] || '未知';
  const lines = ['马上发 · 精简调试日志', `插件 ${env.version || '?'} · ${browser} · ${snap.mode === 'sequential' ? '逐个上传' : '同时上传'}`];
  if (snap.startedAt) lines.push(`开始时间 ${stamp(snap.startedAt)}`);
  for (const [id, platform] of Object.entries(snap.platforms || {})) {
    lines.push('', `${platform.name} · ${PLATFORM_LABEL[platform.status] || '未知状态'}`);
    const entries = (snap.debugLog || []).filter(e => e.platform === id);
    const steps = platform.steps || [];
    // 收录重试前的错误、上传等待和带快照的异常跳过。
    for (const e of entries) {
      if (!e.snapshot && !e.stack && !['failed', 'mismatch'].includes(e.status) && e.kind === 'step') continue;
      const where = e.stack?.match(/\/(src\/[\w/-]+\.js:\d+:\d+)/)?.[1];
      const parts = [e.time, kindLabel(e.kind), e.step, STEP_LABEL[e.status] || e.status, briefReason(e.message, e.status)];
      if (Number.isFinite(e.ms)) parts.push(`${e.ms} ms`);
      if (where) parts.push(where);
      lines.push('  ' + parts.filter(Boolean).join(' · '));
    }
    for (const step of steps) {
      if (!['failed', 'mismatch'].includes(step.status)) continue;
      if (entries.some(e => e.status === step.status && e.message === step.detail &&
          (e.step === step.id || e.step?.startsWith(step.id + '（')))) continue;
      lines.push('  ' + [step.id, step.name, STEP_LABEL[step.status], briefReason(step.detail, step.status)].filter(Boolean).join(' · '));
    }
    if (platform.detail && !entries.some(e => e.message === platform.detail)) lines.push('  平台提示 · ' + briefReason(platform.detail, platform.status));
  }
  return lines.join('\n');
}
