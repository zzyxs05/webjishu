// @ts-check
/**
 * 守门员：把插件上报的一切都当作不可信输入处理（§8.1）。
 * 这里不做业务判断，只做类型与区间夹紧。
 */
import { LIMITS } from '/contract/messages.js';

/**
 * @param {unknown} value
 * @returns {number | null} 非法返回 null（调用方应丢弃），合法返回夹紧后的整数
 */
export function clampHeight(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(LIMITS.MAX_HEIGHT, Math.max(LIMITS.MIN_HEIGHT, Math.round(value)));
}

/**
 * @param {unknown} value
 * @returns {string} 超长截断，非字符串返回空串
 */
export function clampNotify(value) {
  if (typeof value !== 'string') return '';
  return value.length > LIMITS.MAX_NOTIFY_MESSAGE ? value.slice(0, LIMITS.MAX_NOTIFY_MESSAGE) : value;
}

/**
 * @param {string[]} granted
 * @param {'read:api' | 'write:api'} permission
 */
export function hasPermission(granted, permission) {
  return Array.isArray(granted) && granted.includes(permission);
}

/**
 * 协议主版本比较：不等即拒，不做兼容层（§7.4）。
 * @param {unknown} version
 */
export function isProtocolCompatible(version) {
  return version === 1;
}
