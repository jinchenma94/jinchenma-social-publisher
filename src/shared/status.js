// @ts-check
// 步骤和平台的状态。

export const STEP = /** @type {const} */ ({
  PENDING: 'pending',
  RUNNING: 'running',
  OK: 'ok',
  MISMATCH: 'mismatch',
  SKIPPED: 'skipped',
  FAILED: 'failed',
});

export const STEP_LABEL = {
  pending: '等待中',
  running: '进行中',
  ok: '成功',
  mismatch: '不一致',
  skipped: '跳过',
  failed: '失败',
};

export const PLATFORM = /** @type {const} */ ({
  WAITING: 'waiting',          // 排队中
  RUNNING: 'running',          // 填写中
  UPLOADING: 'uploading',      // 等视频上传完
  READY: 'ready',              // 全部成功，待你发布
  CHECK: 'check',              // 有不一致或失败的步骤，需要检查
  INCOMPLETE: 'incomplete',    // 关键步骤失败或中断
  NOT_LOGGED_IN: 'notLoggedIn',
  STOPPED: 'stopped',
});

export const PLATFORM_LABEL = {
  waiting: '排队中',
  running: '填写中',
  uploading: '等待上传完成',
  ready: '待你发布',
  check: '需要检查',
  incomplete: '未完成',
  notLoggedIn: '未登录',
  stopped: '已停止',
};

/** 已经结束的平台状态 */
export const PLATFORM_FINAL = ['ready', 'check', 'incomplete', 'notLoggedIn', 'stopped'];
