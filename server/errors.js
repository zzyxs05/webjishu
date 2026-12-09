// @ts-check
/**
 * 业务错误。
 *
 * Service 抛这个，不抛 HTTP 状态码——第六章 P41 的要求是"错误是业务类型，不是 reply.code(409)"。
 * 状态码由 `contract/messages.js` 的 ERROR_CODES 查表得到，映射发生在 app.js 的统一错误处理器里。
 */
export class AppError extends Error {
  /**
   * @param {string} code 契约里定义的错误码
   * @param {string} message 给人看的说明，不含堆栈
   * @param {Array<{ field: string, message: string }>} [details] 字段级错误
   */
  constructor(code, message, details) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    if (details && details.length > 0) this.details = details;
  }
}
