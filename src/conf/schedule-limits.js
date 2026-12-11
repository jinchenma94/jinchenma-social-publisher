// @ts-check
// 各平台定时发布允许的时间范围，以及多个平台的「公共可选范围」。
// verified=false 的数值还没有在真实页面上实测，取的是偏保守的值；实测后更新这里。

/** @type {Record<string, { minMinutes: number, maxDays: number, verified: boolean }>} */
export const SCHEDULE_LIMITS = {
  douyin: { minMinutes: 120, maxDays: 14, verified: true },
  xiaohongshu: { minMinutes: 60, maxDays: 14, verified: false },
  channels: { minMinutes: 60, maxDays: 14, verified: false },
  bilibili: { minMinutes: 120, maxDays: 15, verified: false },
};

/** 留出填写所需的时间，避免填到一半时间就过了下限 */
const SAFETY_MINUTES = 10;

/**
 * 某个平台在 now 时刻允许的定时范围。
 * @param {string} platformId
 * @param {number} [now]
 */
export function platformRange(platformId, now = Date.now()) {
  const lim = SCHEDULE_LIMITS[platformId];
  if (!lim) return null;
  return {
    earliest: now + (lim.minMinutes + SAFETY_MINUTES) * 60_000,
    latest: now + lim.maxDays * 86400_000,
  };
}

/**
 * 多个平台的公共可选范围：最早取各平台下限中最晚的，最晚取各平台上限中最早的。
 * @param {string[]} platformIds
 * @param {number} [now]
 * @returns {{ earliest: number, latest: number } | null}
 */
export function commonRange(platformIds, now = Date.now()) {
  const ranges = platformIds.map((id) => platformRange(id, now)).filter((r) => r !== null);
  if (!ranges.length) return null;
  return {
    earliest: Math.max(...ranges.map((r) => r.earliest)),
    latest: Math.min(...ranges.map((r) => r.latest)),
  };
}

/**
 * 检查一个定时时间是否在某平台允许范围内。返回问题描述，没问题返回空字符串。
 * @param {string} platformId
 * @param {string} iso
 * @param {number} [now]
 */
export function checkSchedule(platformId, iso, now = Date.now()) {
  const r = platformRange(platformId, now);
  if (!r) return '';
  const t = Date.parse(iso);
  if (t < r.earliest) return `定时时间太早：最早可以设到 ${fmt(r.earliest)}`;
  if (t > r.latest) return `定时时间太晚：最晚可以设到 ${fmt(r.latest)}`;
  return '';
}

/** @param {number} ms */
export function fmt(ms) {
  return new Date(ms).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}
