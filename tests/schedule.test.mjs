import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commonRange, checkSchedule, platformRange } from '../src/conf/schedule-limits.js';

const NOW = Date.parse('2026-12-01T10:00:00+08:00');
const H = 3600_000, D = 86400_000;

test('公共范围取交集', () => {
  const r = commonRange(['douyin', 'xiaohongshu', 'bilibili'], NOW);
  assert.equal(r.earliest, platformRange('douyin', NOW).earliest); // 2 小时下限最晚
  assert.equal(r.latest, NOW + 14 * D);                            // 14 天上限最早
});

test('没有平台时返回 null', () => {
  assert.equal(commonRange([], NOW), null);
});

test('超出范围给出原因', () => {
  assert.match(checkSchedule('douyin', new Date(NOW + 1 * H).toISOString(), NOW), /太早/);
  assert.match(checkSchedule('douyin', new Date(NOW + 20 * D).toISOString(), NOW), /太晚/);
  assert.equal(checkSchedule('douyin', new Date(NOW + 3 * D).toISOString(), NOW), '');
});
