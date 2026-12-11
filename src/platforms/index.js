// @ts-check
// 平台注册表。

import douyin from './douyin.js';
import xiaohongshu from './xiaohongshu.js';
import channels from './channels.js';
import youtube from './youtube.js';
import bilibili from './bilibili.js';

/** @type {Record<string, import('./steps.js').PlatformAdapter>} */
export const ADAPTERS = { douyin, xiaohongshu, channels, bilibili, youtube };

