// @ts-check
/**
 * 事件构造。路由、Service 与启动扫描共用。
 *
 * 抽出来之前它在 plugins.js 和 discover.js 里各有一份，改一处忘一处。
 * 错误响应原本也在这里（sendError），Service 层抽出来之后统一走 AppError，
 * 那个函数就没有调用方了。
 */
import { randomUUID } from 'node:crypto';

/**
 * @param {string} type
 * @param {string | null} pluginId
 * @param {'info' | 'warn' | 'error'} [level]
 * @param {Record<string, unknown>} [detail]
 */
export function makeEvent(type, pluginId, level = 'info', detail = {}) {
  return { id: randomUUID(), type, pluginId, level, detail, at: new Date().toISOString() };
}
