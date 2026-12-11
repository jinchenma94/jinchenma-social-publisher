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
  lines.push('# Jinchenma Social Publisher 调试日志');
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
