// @ts-check
// 工作页 ↔ 后台的消息类型。

export const MSG = {
  /**
   * 检查路径：把一个已知文件交给上传框，读回文件名和大小。
   * 请求：{ type, path: string }
   * 回复：{ ok: true, name: string, size: number } | { ok: false, error: string }
   */
  PROBE_PATH: 'probe-path',

  /**
   * 检查各平台登录状态。
   * 请求：{ type, platforms: string[] }
   * 回复：{ ok: true, result: Record<string, boolean> }
   */
  CHECK_LOGIN: 'check-login',

  /**
   * 开始填写。
   * 请求：{ type, job: JobRequest }（见 background/job.js）
   * 回复：{ ok: true } | { ok: false, error }
   */
  START: 'start',

  /** 停止当前任务。请求：{ type } */
  STOP: 'stop',

  /** 清除已结束的任务。 */
  RESET: 'reset',

  /** 重试一个平台（重新打开上传页从头填）。请求：{ type, platform } */
  RETRY_PLATFORM: 'retry-platform',

  /** 重试某个平台的某一步（在原标签页里）。请求：{ type, platform, step } */
  RETRY_STEP: 'retry-step',

  /** 切到某个平台的标签页。请求：{ type, platform } */
  FOCUS_TAB: 'focus-tab',

  /** 取当前任务快照。回复：{ ok: true, job: JobSnapshot | null } */
  GET_JOB: 'get-job',

  /** 后台 → 工作页：任务状态更新。{ type, job: JobSnapshot } */
  JOB_UPDATE: 'job-update',
};
