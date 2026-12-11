// @ts-check
// 在页面里执行表达式、取元素引用、等待条件成立。

import { send } from './session.js';

/**
 * 在页面里执行表达式并取回值（支持 await）。
 * @param {number} tabId
 * @param {string} expression
 * @returns {Promise<any>}
 */
export async function evaluate(tabId, expression) {
  const r = await send(tabId, 'Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails) throw new Error(describeException(r.exceptionDetails));
  return r.result.value;
}

/**
 * 执行一个返回元素的表达式，拿到这个元素的远程引用（objectId）。
 * 找不到元素时返回 null。
 * @param {number} tabId
 * @param {string} expression
 * @returns {Promise<string | null>}
 */
export async function getObjectId(tabId, expression) {
  // awaitPromise：查找函数是 async 的，不等它就拿到的是 Promise 而不是元素
  const r = await send(tabId, 'Runtime.evaluate', { expression, returnByValue: false, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(describeException(r.exceptionDetails));
  if (r.result.subtype === 'null' || r.result.type === 'undefined') return null;
  return r.result.objectId ?? null;
}

/**
 * 反复执行表达式，直到它返回真值或超时。返回最后一次的值。
 * @param {number} tabId
 * @param {string} expression
 * @param {{ timeout?: number, interval?: number }} [opts]
 */
export async function waitFor(tabId, expression, { timeout = 15000, interval = 300 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await evaluate(tabId, expression).catch(() => undefined);
    if (value) return value;
    if (Date.now() > deadline) return value;
    await sleep(interval);
  }
}

/** @param {number} ms */
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @param {any} d */
function describeException(d) {
  return d.exception?.description || d.text || '页面脚本出错';
}
