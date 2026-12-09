// @ts-check
/**
 * 消息桥：postMessage 收发、3 秒就绪超时、心跳、请求代理。
 *
 * 所有进出消息都必须先验 origin 与 source——不验的桥等于没锁的门。
 */
import { PROTOCOL_VERSION, LIMITS } from '/contract/messages.js';
import { clampHeight, clampNotify, hasPermission } from './guard.js';

const encoder = new TextEncoder();

/**
 * @typedef {object} BridgeOptions
 * @property {HTMLIFrameElement} iframe
 * @property {{ id: string, manifest: { entry: string, name: string, permissions: string[] } }} plugin
 * @property {(info: { level: string, message: string }) => void} onNotify
 * @property {(err: Error) => void} onRuntimeError
 * @property {(err: Error) => void} onFailed
 * @property {() => void} onLoaded
 */

/**
 * @param {BridgeOptions} options
 */
export function createBridge(options) {
  const { iframe, plugin, onNotify, onRuntimeError, onFailed, onLoaded } = options;
  const granted = Array.isArray(plugin.manifest.permissions) ? plugin.manifest.permissions : [];

  let ready = false;
  let destroyed = false;
  let pingTimer = 0;
  let readyTimer = 0;
  let missedPings = 0;

  /**
   * @param {string} type
   * @param {Record<string, unknown>} [payload]
   * @param {string} [requestId]
   */
  function send(type, payload = {}, requestId) {
    const target = iframe.contentWindow;
    if (!target || destroyed) return;
    /** @type {Record<string, unknown>} */
    const message = { v: PROTOCOL_VERSION, type, payload };
    if (requestId) message.requestId = requestId;
    target.postMessage(message, window.location.origin);
  }

  /**
   * 成功回包：payload = { status, body }
   * @param {string} requestId
   * @param {number} status
   * @param {unknown} body
   */
  function reply(requestId, status, body) {
    send('shell:response', { status, body }, requestId);
  }

  /**
   * 失败回包：payload = { status, error }，不借 body 装错误（protocol.md §4.2）
   * @param {string} requestId
   * @param {number} status
   * @param {string} code
   * @param {string} message
   */
  function replyError(requestId, status, code, message) {
    send('shell:response', { status, error: { code, message } }, requestId);
  }

  /**
   * 内核代理：先查能力，再转发。真正的边界在服务端，这里只是第一道闸。
   * @param {{ requestId?: unknown, payload?: any }} message
   */
  async function proxyRequest(message) {
    const { requestId, payload = {} } = message;
    if (typeof requestId !== 'string' || requestId === '') return;

    const method = typeof payload.method === 'string' ? payload.method : 'GET';
    const path = payload.path;

    if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method)) {
      replyError(requestId, 400, 'VALIDATION_ERROR', '不支持的方法');
      return;
    }
    if (typeof path !== 'string' || !path.startsWith('/api/')) {
      replyError(requestId, 400, 'VALIDATION_ERROR', 'path 必须以 /api/ 开头');
      return;
    }
    const needed = method === 'GET' ? 'read:api' : 'write:api';
    if (!hasPermission(granted, needed)) {
      replyError(requestId, 403, 'PERMISSION_DENIED', `未授予 ${needed}`);
      return;
    }

    try {
      const hasBody = payload.body !== undefined;
      const res = await fetch(path, {
        method,
        headers: hasBody ? { 'content-type': 'application/json' } : undefined,
        body: hasBody ? JSON.stringify(payload.body) : undefined,
      });
      const text = await res.text();
      /** @type {unknown} */
      let body = null;
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          body = text;
        }
      }
      // 代理只转发：服务端用 4xx 表达的业务失败原样回传，不再包装成 error，
      // 否则插件分不清"内核没给权限"和"服务端拒绝了这次请求"。
      reply(requestId, res.status, body);
    } catch {
      replyError(requestId, 500, 'INTERNAL_ERROR', '内核代理请求失败');
    }
  }

  /** @param {MessageEvent} event */
  function handleMessage(event) {
    if (destroyed) return;
    if (event.origin !== window.location.origin) return;
    if (event.source !== iframe.contentWindow) return;

    const data = /** @type {any} */ (event.data);
    if (!data || typeof data !== 'object') return;
    if (data.v !== PROTOCOL_VERSION) return; // 主版本不同 → 忽略

    // 单条消息上限（protocol.md §1）。这条以前只在文档里写着，代码里没人查，
    // 一个插件上报 2MB 的 resize 就能把内核主线程卡住。
    if (encoder.encode(JSON.stringify(data)).length > LIMITS.MAX_MESSAGE_BYTES) {
      onRuntimeError(new Error(`消息超过 ${LIMITS.MAX_MESSAGE_BYTES} 字节，已丢弃`));
      return;
    }

    switch (data.type) {
      case 'plugin:ready': {
        if (ready) return;
        ready = true;
        window.clearTimeout(readyTimer);
        send('shell:init', {
          protocolVersion: PROTOCOL_VERSION,
          pluginId: plugin.id,
          apiBase: '/api',
          permissions: granted,
          ...(granted.includes('storage:local') ? { storagePrefix: `plugin:${plugin.id}:` } : {}),
        });
        pingTimer = window.setInterval(() => {
          send('shell:ping');
          missedPings += 1;
          if (missedPings >= 3) {
            // 不销毁 iframe：长任务可能只是暂时不回话，误杀比漏判贵
            window.clearInterval(pingTimer);
            onRuntimeError(new Error('插件连续 3 次未响应心跳，已标记为不健康'));
          }
        }, LIMITS.PING_INTERVAL_MS);
        onLoaded();
        break;
      }
      case 'plugin:pong':
        missedPings = 0;
        break;
      case 'plugin:resize': {
        const height = clampHeight(data.payload?.height);
        if (height === null) return; // 非法高度直接丢弃，不报错也不撑大容器
        iframe.style.height = `${height}px`;
        break;
      }
      case 'plugin:notify':
        onNotify({
          level: typeof data.payload?.level === 'string' ? data.payload.level : 'info',
          message: clampNotify(data.payload?.message),
        });
        break;
      case 'plugin:request':
        void proxyRequest(data);
        break;
      case 'plugin:error':
        onRuntimeError(new Error(String(data.payload?.message ?? '插件自报异常')));
        break;
      default:
        // 未知类型一律忽略，不抛异常（§7.3 向前兼容）
        break;
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    window.clearTimeout(readyTimer);
    window.clearInterval(pingTimer);
    window.removeEventListener('message', handleMessage);
  }

  /**
   * 通知插件收尾，等满宽限期再放行。
   * 调用方必须等这个 Promise——立刻摘掉 iframe 的话，500ms 宽限就白设了。
   * @returns {Promise<void>}
   */
  function teardown() {
    if (destroyed) return Promise.resolve();
    send('shell:teardown');
    return new Promise((resolve) => {
      window.setTimeout(() => {
        destroy();
        resolve();
      }, LIMITS.TEARDOWN_WAIT_MS);
    });
  }

  window.addEventListener('message', handleMessage);

  readyTimer = window.setTimeout(() => {
    if (ready || destroyed) return;
    onFailed(new Error(`插件 ${LIMITS.READY_TIMEOUT_MS}ms 内未发出 plugin:ready`));
    destroy();
  }, LIMITS.READY_TIMEOUT_MS);

  return { teardown, destroy, isReady: () => ready };
}
