// @ts-check
// pub-conf.json：补全默认值、整理字段、列出要用到的文件。
// 这里只检查格式（字段类型），不检查内容（字数、敏感词等）。

export const CONF_VERSION = 1;

/** 平台 id → 名称（顺序即显示和执行顺序） */
export const PLATFORM_NAMES = /** @type {const} */ ({
  douyin: '抖音',
  xiaohongshu: '小红书',
  channels: '视频号',
  bilibili: 'B 站',
  youtube: 'YouTube',
});

/** @typedef {keyof typeof PLATFORM_NAMES} PlatformId */

/** @type {PlatformId[]} */
export const PLATFORM_IDS = /** @type {PlatformId[]} */ (Object.keys(PLATFORM_NAMES));

/** 各平台的默认值。字段的含义见 docs/pub-conf.md。 */
export const DEFAULTS = {
  youtube: { title: '', description: '', cover: '' },
  douyin: {
    title: '', description: '', topics: [], covers: {},
    selfDeclaration: 'none', allowSave: false, chapters: 'auto',
  },
  xiaohongshu: {
    title: '', body: '', topics: [], cover: '',
    original: true,
  },
  channels: {
    shortTitle: '', description: '', topics: [], cover: '', covers: {},
    location: 'hidden', original: true, label: 'none',
  },
  bilibili: {
    title: '', description: '', tags: [], cover: '',
    type: 'original', source: '', category: '', creationDeclaration: 'none',
  },
};

const PREFERENCE_FIELDS = {
  douyin: ['selfDeclaration', 'allowSave', 'chapters'],
  xiaohongshu: ['original'],
  channels: ['original', 'label'],
  bilibili: ['type', 'creationDeclaration'],
  youtube: [],
};

/** 每个平台允许的取值 */
export const DECLARATION_OPTIONS = {
  douyin: ["内容由AI生成", "内容为个人观点或见解", "内容为转载信息", "内容含营销推广信息", "虚构演绎，仅供娱乐"],
  channels: ["含AI生成内容", "内容为虚构剧情，仅供娱乐", "个人观点，仅供参考", "内容包含营销广告", "内容为自行拍摄", "内容为转载"],
  bilibili: ["含AI生成内容", "含虚构演绎内容", "内容含营销信息", "个人观点，仅供参考", "内容为转载"],
};

const ENUMS = {
  youtube: {},
  douyin: { selfDeclaration: ['none', 'manual', ...DECLARATION_OPTIONS.douyin], chapters: ['auto', 'off'] },
  xiaohongshu: {},
  channels: { location: ['hidden'], label: ['none', 'manual', ...DECLARATION_OPTIONS.channels] },
  bilibili: { type: ['original', 'repost'], creationDeclaration: ['none', 'manual', ...DECLARATION_OPTIONS.bilibili] },
};

/** 每个平台用到的文件字段 */
const FILE_FIELDS = {
  youtube: { cover: true },
  douyin: { covers: ['3:4', '4:3'] },
  xiaohongshu: { cover: true },
  channels: { cover: true },
  bilibili: { cover: true },
};

const COMMON_KEYS = ['enabled', 'video', 'schedule'];

/**
 * @typedef {object} NormalizedPlatform
 * @property {PlatformId} id
 * @property {string} name
 * @property {boolean} enabled
 * @property {string} video            相对路径
 * @property {string | null} schedule  ISO 时间（带时区），不定时为 null
 * @property {Record<string, any>} fields  补全默认值后的平台字段
 * @property {Record<string, string>} files  用途 → 相对路径，比如 { video, cover, 'cover:3:4' }
 */

/**
 * @typedef {object} NormalizedConf
 * @property {number} version
 * @property {string} title
 * @property {Partial<Record<PlatformId, NormalizedPlatform>>} platforms  只含配置里写了的平台
 * @property {string[]} errors    有错误时不能开始填写
 * @property {string[]} warnings  只提示，不阻止
 */

/**
 * @param {any} raw 解析后的 pub-conf.json
 * @returns {NormalizedConf}
 */
export function normalizeConf(raw, preferences = {}) {
  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const warnings = [];
  /** @type {NormalizedConf} */
  const out = { version: CONF_VERSION, title: '', platforms: {}, errors, warnings };

  if (!isObject(raw)) {
    errors.push('pub-conf.json 的最外层必须是一个对象 { … }');
    return out;
  }
  if (raw.version !== CONF_VERSION) {
    errors.push(`不认识的 version：${JSON.stringify(raw.version)}，当前插件只支持 version: ${CONF_VERSION}`);
    return out;
  }
  out.title = typeof raw.title === 'string' ? raw.title : '';

  const topVideo = str(raw.video);
  const topSchedule = parseScheduleField(raw.schedule, 'schedule', errors);

  for (const key of Object.keys(raw)) {
    if (!['version', 'title', 'video', 'schedule', 'platforms'].includes(key)) warnings.push(`忽略了不认识的字段：${key}`);
  }
  if (!isObject(raw.platforms)) {
    errors.push('缺少 platforms，或者它不是对象');
    return out;
  }

  for (const [id, value] of Object.entries(raw.platforms)) {
    if (!(id in PLATFORM_NAMES)) {
      warnings.push(`忽略了不支持的平台：${id}`);
      continue;
    }
    const pid = /** @type {PlatformId} */ (id);
    const where = `platforms.${pid}`;
    if (!isObject(value)) {
      errors.push(`${where} 必须是对象`);
      continue;
    }
    const defaults = /** @type {Record<string, any>} */ (DEFAULTS[pid]);
    /** @type {Record<string, any>} */
    const fields = structuredClone(defaults);
    // 作品配置覆盖本机偏好，本机偏好覆盖插件默认值。
    for (const key of PREFERENCE_FIELDS[pid] || []) {
      const preference = preferences[pid]?.[key];
      if (preference === 'keep') delete fields[key];
      else if (preference !== undefined) fields[key] = preference;
    }
    for (const [k, v] of Object.entries(value)) {
      if (COMMON_KEYS.includes(k)) continue;
      if (!Object.hasOwn(defaults, k)) {
        warnings.push(`${where}：忽略了不认识的字段 ${k}`);
        continue;
      }
      const checked = checkField(pid, k, v, defaults[k], `${where}.${k}`, errors);
      if (checked !== undefined) fields[k] = checked;
    }
    if (pid === 'bilibili' && fields.type === 'repost' && !fields.source) warnings.push(`${where}：转载稿件建议填写 source（转载来源）`);

    const video = value.video !== undefined ? str(value.video) : topVideo;
    if (!video) errors.push(`${where}：没有视频文件（顶层 video 或平台里的 video 至少写一个）`);
    const schedule = value.schedule !== undefined
      ? parseScheduleField(value.schedule, `${where}.schedule`, errors)
      : topSchedule;

    /** @type {Record<string, string>} */
    const files = {};
    if (video) files.video = video;
    const ff = /** @type {Record<string, any>} */ (FILE_FIELDS[pid]);
    if (ff.cover && fields.cover) files.cover = fields.cover;
    if (ff.covers) for (const ratio of ff.covers) if (fields.covers[ratio]) files[`cover:${ratio}`] = fields.covers[ratio];

    if (pid === 'channels') {
      if (fields.covers['3:4']) files.cover = fields.covers['3:4'];
      if (fields.covers['4:3']) files.horizontalCover = fields.covers['4:3'];
    }

    out.platforms[pid] = {
      id: pid,
      name: PLATFORM_NAMES[pid],
      enabled: value.enabled !== false,
      video,
      schedule,
      fields,
      files,
    };
  }
  if (!Object.keys(out.platforms).length) warnings.push('platforms 里没有任何支持的平台');
  return out;
}

/**
 * @param {PlatformId} pid
 * @param {string} key
 * @param {any} value
 * @param {any} def
 * @param {string} where
 * @param {string[]} errors
 */
function checkField(pid, key, value, def, where, errors) {
  if (Array.isArray(def)) {
    if (!Array.isArray(value) || value.some((x) => typeof x !== 'string')) {
      errors.push(`${where} 必须是字符串数组`);
      return undefined;
    }
    return key === 'topics' ? normalizeTopics(value) : uniq(value.map((s) => s.trim()).filter(Boolean));
  }
  if (typeof def === 'boolean') {
    if (typeof value !== 'boolean') {
      errors.push(`${where} 必须是 true 或 false`);
      return undefined;
    }
    return value;
  }
  if (isObject(def)) {
    if (!isObject(value) || Object.values(value).some((x) => typeof x !== 'string')) {
      errors.push(`${where} 必须是对象，值为文件路径`);
      return undefined;
    }
    return value;
  }
  if (typeof value !== 'string') {
    errors.push(`${where} 必须是字符串`);
    return undefined;
  }
  const allowed = /** @type {Record<string, string[]>} */ (ENUMS[pid])[key];
  if (allowed && !allowed.includes(value)) {
    errors.push(`${where} 只能是 ${allowed.map((a) => JSON.stringify(a)).join(' / ')}`);
    return undefined;
  }
  return value;
}

/**
 * 话题：去掉开头的 #，去空白、去重。
 * @param {string[]} topics
 */
export function normalizeTopics(topics) {
  return uniq(topics.map((t) => t.trim().replace(/^#+/, '').trim()).filter(Boolean));
}

/**
 * 解析定时时间。支持 ISO（带或不带时区）和「2026-12-01 20:00」；不带时区按 +08:00。
 * @param {any} value
 * @returns {string | null} 带 +08:00 的 ISO 字符串；无法解析返回 null
 */
export function parseSchedule(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') return null;
  const m = value.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s = '00', tz] = m;
  const zone = !tz ? '+08:00' : tz === 'Z' ? 'Z' : tz.includes(':') ? tz : `${tz.slice(0, 3)}:${tz.slice(3)}`;
  const iso = `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${mi}:${s}${zone}`;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return toBeijingIso(t);
}

/**
 * 把时间戳格式化成北京时间的 ISO 字符串。
 * @param {number} ms
 */
export function toBeijingIso(ms) {
  const d = new Date(ms + 8 * 3600_000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00+08:00`;
}

/**
 * 北京时间的各部分，填平台日期框用。
 * @param {string} iso
 */
export function beijingParts(iso) {
  const d = new Date(Date.parse(iso) + 8 * 3600_000);
  const p = {
    year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
    hour: d.getUTCHours(), minute: d.getUTCMinutes(),
  };
  return {
    ...p,
    date: `${p.year}-${pad(p.month)}-${pad(p.day)}`,
    time: `${pad(p.hour)}:${pad(p.minute)}`,
    dateTime: `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`,
  };
}

/**
 * @param {any} value
 * @param {string} where
 * @param {string[]} errors
 */
function parseScheduleField(value, where, errors) {
  if (value == null || value === '') return null;
  const parsed = parseSchedule(value);
  if (!parsed) errors.push(`${where} 无法识别：${JSON.stringify(value)}，请写成 2026-12-01T20:00:00+08:00`);
  return parsed;
}

/** @param {any} v */
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {any} v */
const str = (v) => (typeof v === 'string' ? v.trim() : '');
/** @param {string[]} a */
const uniq = (a) => [...new Set(a)];
/** @param {string | number} n */
const pad = (n) => String(n).padStart(2, '0');
