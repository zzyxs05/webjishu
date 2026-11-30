// @ts-check
/**
 * 协议版本判定。
 *
 * 与 ARCHITECTURE §7.2 第 7 条的关系见 ADR 0001：
 * manifest 的 schema 只保证 protocolVersion 是正整数，
 * “这个版本内核认不认”由本文件判定，失败码为 PROTOCOL_MISMATCH。
 * 这样 §5.2 状态机中的 validated → error(PROTOCOL_MISMATCH) 才可能被触发。
 */
import { SUPPORTED_PROTOCOL } from './messages.js';

/** @typedef {{ field: string, message: string }} Issue */

/**
 * 是否是一个形状合法的协议版本号（正整数）。
 * @param {unknown} value
 * @returns {value is number}
 */
export function isProtocolVersion(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

/**
 * 当前内核是否支持该协议版本。采用主版本语义：不等即不支持，不做兼容层。
 * @param {unknown} value
 * @returns {boolean}
 */
export function isSupported(value) {
  return isProtocolVersion(value) && SUPPORTED_PROTOCOL.includes(value);
}

/**
 * 供内核与注册接口共同使用的判定结果。
 * @param {unknown} value
 * @returns {{ ok: true } | { ok: false, code: 'PROTOCOL_MISMATCH', details: Issue[] }}
 */
export function checkSupport(value) {
  if (isSupported(value)) return { ok: true };
  return {
    ok: false,
    code: 'PROTOCOL_MISMATCH',
    details: [
      {
        field: 'protocolVersion',
        message: `内核支持 ${SUPPORTED_PROTOCOL.join(' / ')}，收到 ${String(value)}`,
      },
    ],
  };
}
