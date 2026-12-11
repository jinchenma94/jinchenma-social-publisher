// @ts-check
// 模拟真实输入：受控输入框、联想下拉、悬停入口都要靠它。

import { send } from './session.js';

/**
 * 在当前焦点处输入文字（等同于输入法上屏）。
 * @param {number} tabId
 * @param {string} text
 */
export async function insertText(tabId, text) {
  await send(tabId, 'Input.insertText', { text });
}

/** @type {Record<string, { key: string, code: string, keyCode: number, commands?: string[] }>} */
const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13 },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  Space: { key: ' ', code: 'Space', keyCode: 32 },
  // 光标移到整个可编辑区末尾（走浏览器原生编辑命令，Mac / Windows 通用，富文本编辑器会同步自己的光标）
  DocEnd: { key: 'End', code: 'End', keyCode: 35, commands: ['moveToEndOfDocument'] },
};

/**
 * 按一次键。
 * @param {number} tabId
 * @param {keyof typeof KEYS} name
 */
export async function pressKey(tabId, name) {
  const k = KEYS[name];
  const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode };
  const text = name === 'Enter' ? '\r' : name === 'Space' ? ' ' : undefined;
  await send(tabId, 'Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(text ? { text } : {}), ...(k.commands ? { commands: k.commands } : {}) });
  await send(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

/**
 * 在视口坐标处移动鼠标（触发悬停）。
 * @param {number} tabId
 * @param {number} x
 * @param {number} y
 */
export async function hover(tabId, x, y) {
  await send(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
}

/**
 * 在视口坐标处单击。
 * @param {number} tabId
 * @param {number} x
 * @param {number} y
 */
export async function click(tabId, x, y) {
  // 鼠标不是凭空出现在目标上：先从旁边一点的位置挪过去，中间停一下
  const sx = x + (Math.random() * 60 - 30), sy = y + (Math.random() * 40 - 20);
  for (const t of [0, 0.6]) {
    await hover(tabId, sx + (x - sx) * t, sy + (y - sy) * t);
    await pause(30 + Math.random() * 50);
  }
  await hover(tabId, x, y);
  await pause(40 + Math.random() * 80);
  await send(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await send(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

/** @param {number} ms */
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
