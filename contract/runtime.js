// @ts-check
/**
 * 插件侧运行时。
 *
 * 为什么它放在 contract/ 而不是每个插件各写一份：
 * 最开始 6 个插件各自复制了约 55 行协议桥（信封封装、origin 校验、pong 应答、
 * 高度上报、teardown 清理）。复制品不会同步演化——写到第四个插件时就已经漂移：
 * json-fmt / text-clean / timestamp 压根不处理 shell:init，base64 收到了直接忽略。
 * 协议是契约的一部分，运行时也该是。决定过程见 docs/adr/0002-插件运行时下沉.md。
 *
 * 依赖方向不变（ARCHITECTURE §4.2）：本文件只 import 同目录的 messages.js。
 */
import { PROTOCOL_VERSION, LIMITS } from './messages.js';

/** 插件侧单次请求的等待上限（protocol.md §4.1 第 4 条） */
export const REQUEST_TIMEOUT_MS = 10000;

/**
 * @typedef {object} InitPayload
 * @property {string} [pluginId]
 * @property {string} [apiBase]
 * @property {string[]} [permissions]
 * @property {string} [storagePrefix]
 */

/**
 * @typedef {object} HostOptions
 * @property {HTMLElement} root 高度上报的测量对象
 * @property {(payload: InitPayload) => void} [onInit] 收到 shell:init
 * @property {() => void} [onTeardown] 收到 shell:teardown，插件在此清自己的定时器
 */

/**
 * @typedef {object} Host
 * @property {boolean} embedded 是否跑在宿主的 iframe 里
 * @property {(type: string, payload?: Record<string, unknown>, requestId?: string) => void} post
 * @property {(path: string, init?: { method?: string, body?: unknown }) => Promise<any>} request
 * @property {() => void} reportHeight
 * @property {() => void} start
 * @property {() => void} dispose
 * @property {string} lastRequestId
 */

/**
 * 独立打开插件页面时 embedded 为 false：post 静默丢弃、request 退化为直连 fetch。
 * 这样每个插件都能脱离内核单独调试，不必为调试再写一套分支。
 *
 * @param {HostOptions} options
 * @returns {Host}
 */
export function createHost(options) {
  const { root, onInit, onTeardown } = options;
  const embedded = window.parent !== window;

  let raf = 0;
  /** @type {ResizeObserver | null} */
  let observer = null;
  let seq = 0;
  let lastRequestId = '';

  /** @type {Map<string, { resolve: (v: any) => void, reject: (e: Error) => void, timer: number }>} */
  const pending = new Map();

  /**
   * @param {string} type
   * @param {Record<string, unknown>} [payload]
   * @param {string} [requestId]
   */
  function post(type, payload = {}, requestId) {
    if (!embedded) return;
    /** @type {Record<string, unknown>} */
    const message = { v: PROTOCOL_VERSION, type, payload };
    if (requestId) message.requestId = requestId;
    window.parent.postMessage(message, window.location.origin);
  }

  function reportHeight() {
    if (raf || !embedded) return;
    raf = window.requestAnimationFrame(() => {
      raf = 0;
      // 只量 root 会少算 body 的上下 padding，iframe 里就会冒出滚动条、底部文字被切。
      // 这个坑踩过一次才记住，所以注释留在这里而不是删掉。
      const style = window.getComputedStyle(document.body);
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const raw = Math.ceil(root.getBoundingClientRect().height + padding);
      // 内核还会再夹一次（不可信输入），这里先自己夹只是为了少发无意义的消息
      post('plugin:resize', {
        height: Math.min(LIMITS.MAX_HEIGHT, Math.max(LIMITS.MIN_HEIGHT, raw)),
      });
    });
  }

  /** @param {MessageEvent} event */
  function onMessage(event) {
    if (event.origin !== window.location.origin) return;
    if (event.source !== window.parent) return;

    const data = /** @type {Record<string, any> | null} */ (event.data);
    if (!data || typeof data !== 'object' || data.v !== PROTOCOL_VERSION) return;

    switch (data.type) {
      case 'shell:init':
        onInit?.(data.payload ?? {});
        break;

      case 'shell:ping':
        post('plugin:pong');
        break;

      case 'shell:teardown':
        dispose();
        break;

      case 'shell:response': {
        const entry = pending.get(data.requestId);
        if (!entry) return; // 重复或已超时的响应，丢弃（protocol.md §6）
        pending.delete(data.requestId);
        window.clearTimeout(entry.timer);

        const payload = data.payload ?? {};
        if (payload.error) {
          entry.reject(new Error(String(payload.error.message ?? payload.error.code ?? '请求失败')));
        } else if (payload.status >= 200 && payload.status < 300) {
          entry.resolve(payload.body);
        } else {
          entry.reject(new Error(String(payload.body?.code ?? `HTTP ${payload.status}`)));
        }
        break;
      }

      default:
        break; // 未知类型一律忽略，不抛异常（向前兼容）
    }
  }

  /**
   * 内嵌时走内核代理，独立运行时直连。两条路的失败信息统一成 Error。
   * @param {string} path
   * @param {{ method?: string, body?: unknown }} [init]
   * @returns {Promise<any>}
   */
  function request(path, init = {}) {
    const method = init.method ?? 'GET';
    const hasBody = init.body !== undefined;

    if (!embedded) {
      return fetch(path, {
        method,
        cache: 'no-store',
        headers: hasBody ? { 'content-type': 'application/json' } : undefined,
        body: hasBody ? JSON.stringify(init.body) : undefined,
      }).then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!res.ok) throw new Error(String(body?.code ?? `HTTP ${res.status}`));
        return body;
      });
    }

    return new Promise((resolve, reject) => {
      const requestId = `p-${++seq}`;
      lastRequestId = requestId;
      const timer = window.setTimeout(() => {
        pending.delete(requestId);
        reject(new Error(`请求超时（${REQUEST_TIMEOUT_MS}ms 未收到 shell:response）`));
      }, REQUEST_TIMEOUT_MS);

      pending.set(requestId, { resolve, reject, timer });
      post('plugin:request', { method, path, ...(hasBody ? { body: init.body } : {}) }, requestId);
    });
  }

  function dispose() {
    window.removeEventListener('message', onMessage);
    // 挂起项不能留着等响应：iframe 马上就没了，等不到
    for (const entry of pending.values()) {
      window.clearTimeout(entry.timer);
      entry.reject(new Error('插件已卸载'));
    }
    pending.clear();
    observer?.disconnect();
    observer = null;
    if (raf) {
      window.cancelAnimationFrame(raf);
      raf = 0;
    }
    onTeardown?.();
  }

  function start() {
    if (!embedded) return;
    // 顺序要紧：先挂监听再发 ready，否则内核回发的 shell:init 会漏接
    window.addEventListener('message', onMessage);
    observer = new ResizeObserver(reportHeight);
    observer.observe(root);
    post('plugin:ready', { protocolVersion: PROTOCOL_VERSION });
  }

  return {
    embedded,
    post,
    request,
    reportHeight,
    start,
    dispose,
    get lastRequestId() {
      return lastRequestId;
    },
  };
}
