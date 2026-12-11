// @ts-check
// 把本地文件交给页面里的上传框。只传路径，文件内容不经过插件内存，大视频也不会卡。

import { send } from './session.js';
import { getObjectId } from './dom.js';

/**
 * @param {number} tabId
 * @param {string} inputExpression 返回 <input type=file> 元素的表达式
 * @param {string[]} absolutePaths 本地绝对路径
 */
export async function setFiles(tabId, inputExpression, absolutePaths) {
  const objectId = await getObjectId(tabId, inputExpression);
  if (!objectId) throw new Error(`找不到上传框：${inputExpression}`);
  await send(tabId, 'DOM.setFileInputFiles', { objectId, files: absolutePaths });
}
