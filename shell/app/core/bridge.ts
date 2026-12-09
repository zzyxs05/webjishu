/**
 * 消息桥与输入夹紧。
 *
 * 逻辑照搬自原来的 shell/core/bridge.js 与 guard.js，**不是重写**——
 * 这一段是协议里最容易写错的地方，重新实现一遍等于把已经验证过的行为再赌一次。
 * 改的是：类型标注、错误响应形状（见 protocol.md §4.2）、消息体积上限、
 * 以及 teardown 返回 Promise 让调用方能等宽限期。
 */
import { LIMITS, PROTOCOL_VERSION } from '../../../contract/messages.js';

const encoder = new TextEncoder();

/** 插件上报的高度夹紧到区间内；非法返回 null，调用方应丢弃 */
export function clampHeight(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(LIMITS.MAX_HEIGHT, Math.max(LIMITS.MIN_HEIGHT, Math.round(value)));
}

/** notify 文本截断；非字符串返回空串 */
export function clampNotify(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.length > LIMITS.MAX_NOTIFY_MESSAGE ? value.slice(0, LIMITS.MAX_NOTIFY_MESSAGE) : value;
}

export function hasPermission(granted: readonly string[], permission: string): boolean {
  return granted.includes(permission);
}

export interface MountedPlugin {
  id: string;
  manifest: {
    entry: string;
    name: string;
    permissions: string[];
    protocolVersion: number;
  };
}

export interface BridgeHandlers {
  onNotify(info: { level: string; message: string }): void;
  onRuntimeError(err: Error): void;
  onFailed(err: Error): void;
  onLoaded(): void;
}

export interface Bridge {
  teardown(): Promise<void>;
  destroy(): void;
  isReady(): boolean;
}

/**
 * 挂上消息桥并启动 3 秒就绪计时。
 * 调用方必须先 createBridge 再设 iframe.src，否则插件可能在监听器挂上之前就发出 ready。
 */
export function createBridge(iframe: HTMLIFrameElement, plugin: MountedPlugin, handlers: BridgeHandlers): Bridge {
  const granted = Array.isArray(plugin.manifest.permissions) ? plugin.manifest.permissions : [];

  let ready = false;
  let destroyed = false;
  let pingTimer = 0;
  let readyTimer = 0;
  let missedPings = 0;

  function send(type: string, payload: Record<string, unknown> = {}, requestId?: string): void {
    const target = iframe.contentWindow;
    if (!target || destroyed) return;
    const message: Record<string, unknown> = { v: PROTOCOL_VERSION, type, payload };
    if (requestId) message['requestId'] = requestId;
    target.postMessage(message, window.location.origin);
  }

  /** 成功回包：payload = { status, body } */
  function reply(requestId: string, status: number, body: unknown): void {
    send('shell:response', { status, body }, requestId);
  }

  /** 失败回包：payload = { status, error }，不借 body 装错误（protocol.md §4.2） */
  function replyError(requestId: string, status: number, code: string, message: string): void {
    send('shell:response', { status, error: { code, message } }, requestId);
  }

  /** 内核代理：先查能力，再转发。真正的边界在服务端，这里只是第一道闸。 */
  async function proxyRequest(message: { requestId?: unknown; payload?: Record<string, any> }): Promise<void> {
    const { requestId, payload = {} } = message;
    if (typeof requestId !== 'string' || requestId === '') return;

    const method = typeof payload['method'] === 'string' ? payload['method'] : 'GET';
    const path = payload['path'];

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
      const hasBody = payload['body'] !== undefined;
      const res = await fetch(path, {
        method,
        headers: hasBody ? { 'content-type': 'application/json' } : undefined,
        body: hasBody ? JSON.stringify(payload['body']) : undefined,
      });
      const text = await res.text();
      let body: unknown = null;
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          body = text;
        }
      }
      // 代理只转发：服务端用 4xx 表达的业务失败原样回传，不包装成 error
      reply(requestId, res.status, body);
    } catch {
      replyError(requestId, 500, 'INTERNAL_ERROR', '内核代理请求失败');
    }
  }

  function handleMessage(event: MessageEvent): void {
    if (destroyed) return;
    if (event.origin !== window.location.origin) return;
    if (event.source !== iframe.contentWindow) return;

    const data = event.data as any;
    if (!data || typeof data !== 'object') return;
    if (data.v !== PROTOCOL_VERSION) return; // 主版本不同 → 忽略

    // 单条消息上限（protocol.md §1）。不查的话，一个插件上报 2MB 的 resize 就能卡住内核
    if (encoder.encode(JSON.stringify(data)).length > LIMITS.MAX_MESSAGE_BYTES) {
      handlers.onRuntimeError(new Error(`消息超过 ${LIMITS.MAX_MESSAGE_BYTES} 字节，已丢弃`));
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
            handlers.onRuntimeError(new Error('插件连续 3 次未响应心跳，已标记为不健康'));
          }
        }, LIMITS.PING_INTERVAL_MS);
        handlers.onLoaded();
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
        handlers.onNotify({
          level: typeof data.payload?.level === 'string' ? data.payload.level : 'info',
          message: clampNotify(data.payload?.message),
        });
        break;
      case 'plugin:request':
        void proxyRequest(data);
        break;
      case 'plugin:error':
        handlers.onRuntimeError(new Error(String(data.payload?.message ?? '插件自报异常')));
        break;
      default:
        // 未知类型一律忽略，不抛异常（向前兼容）
        break;
    }
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    window.clearTimeout(readyTimer);
    window.clearInterval(pingTimer);
    window.removeEventListener('message', handleMessage);
  }

  /**
   * 通知插件收尾，等满宽限期再放行。
   * 调用方必须 await——立刻摘掉 iframe 的话，500ms 宽限就白设了。
   */
  function teardown(): Promise<void> {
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
    handlers.onFailed(new Error(`插件 ${LIMITS.READY_TIMEOUT_MS}ms 内未发出 plugin:ready`));
    destroy();
  }, LIMITS.READY_TIMEOUT_MS);

  return { teardown, destroy, isReady: () => ready };
}
