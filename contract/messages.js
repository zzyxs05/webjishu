// @ts-check
/**
 * 契约常量 —— 内核与插件唯一共享的模块。
 *
 * 依赖方向（ARCHITECTURE §4.2）：
 *   plugins ──▶ contract ◀── shell
 * 本文件不得 import 任何 shell/ 或 plugins/ 下的代码。
 */

/** 内核当前实现的协议版本 */
export const PROTOCOL_VERSION = 1;

/** 内核愿意接受的协议主版本集合 */
export const SUPPORTED_PROTOCOL = Object.freeze([1]);

/** 内核 → 插件的消息类型 */
export const SHELL_MESSAGE_TYPES = Object.freeze([
  'shell:init',
  'shell:ping',
  'shell:teardown',
  'shell:response',
]);

/** 插件 → 内核的消息类型 */
export const PLUGIN_MESSAGE_TYPES = Object.freeze([
  'plugin:ready',
  'plugin:pong',
  'plugin:resize',
  'plugin:notify',
  'plugin:request',
  'plugin:error',
]);

/** 权限枚举（ARCHITECTURE §7.5） */
export const PERMISSIONS = Object.freeze({
  READ_API: 'read:api',
  WRITE_API: 'write:api',
  NOTIFY: 'notify',
  STORAGE_LOCAL: 'storage:local',
});

/** 合法权限值，供校验器直接比对 */
export const PERMISSION_LIST = Object.freeze(Object.values(PERMISSIONS));

/**
 * 协议中所有数值边界集中在此。
 * ARCHITECTURE §8.1 要求“做类型与长度限制”，但原文档未给具体值，
 * 此处的取值由 ADR 0001 确定。
 */
export const LIMITS = Object.freeze({
  /** 插件必须在装载后多久内发出 plugin:ready */
  READY_TIMEOUT_MS: 3000,
  /** 切换插件时，发 teardown 后等待多久再销毁 iframe */
  TEARDOWN_WAIT_MS: 500,
  /** 内核探测存活的间隔 */
  PING_INTERVAL_MS: 15000,
  /** 单条消息序列化后的字节上限 */
  MAX_MESSAGE_BYTES: 256 * 1024,
  /** 插件上报内容高度的下界（px） */
  MIN_HEIGHT: 40,
  /** 插件上报内容高度的上界（px），超限由内核截断并记 warn */
  MAX_HEIGHT: 4000,
  /** plugin:notify 的 message 最大字符数 */
  MAX_NOTIFY_MESSAGE: 200,
  /** manifest.description 最大字符数 */
  MAX_DESCRIPTION: 80,
});

/** 统一错误码 → HTTP 状态码（ARCHITECTURE §10.3） */
export const ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: 400,
  MANIFEST_INVALID: 400,
  PLUGIN_NOT_FOUND: 404,
  PLUGIN_ID_CONFLICT: 409,
  STATE_CONFLICT: 409,
  PROTOCOL_MISMATCH: 409,
  PERMISSION_DENIED: 403,
  SERVER_BUSY: 503,
  INTERNAL_ERROR: 500,
});

/** 插件状态（ARCHITECTURE §5.2） */
export const PLUGIN_STATES = Object.freeze([
  'registered',
  'validated',
  'enabled',
  'disabled',
  'error',
  'removed',
]);

/** 运行事件类型（ARCHITECTURE §10.2） */
export const EVENTS = Object.freeze({
  REGISTERED: 'plugin.registered',
  ENABLED: 'plugin.enabled',
  DISABLED: 'plugin.disabled',
  REMOVED: 'plugin.removed',
  LOADED: 'plugin.loaded',
  LOAD_FAILED: 'plugin.load_failed',
  MANIFEST_INVALID: 'manifest.invalid',
  PROTOCOL_MISMATCH: 'protocol.mismatch',
  RUNTIME_ERROR: 'plugin.runtime_error',
  API_REQUEST: 'api.request',
});
