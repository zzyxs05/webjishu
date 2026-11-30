// @ts-check
/**
 * 装载器：创建 iframe、挂载消息桥、等待就绪。失败即回收，不留残骸。
 */
import { createBridge } from './bridge.js';

/**
 * @typedef {object} MountHandlers
 * @property {() => void} onLoaded
 * @property {(err: Error) => void} onFailed
 * @property {(info: { level: string, message: string }) => void} onNotify
 * @property {(err: Error) => void} onRuntimeError
 */

/**
 * @param {HTMLElement} container
 * @param {{ id: string, manifest: { entry: string, name: string, permissions: string[] } }} plugin
 * @param {MountHandlers} handlers
 */
export function mount(container, plugin, handlers) {
  const iframe = document.createElement('iframe');
  iframe.className = 'stage-frame';
  iframe.title = plugin.manifest.name;
  // 同源 iframe：便于 postMessage 与高度回传；sandbox 只用于防误伤，不是安全边界（§7.5）
  iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  iframe.style.height = '320px';

  // 先建桥再设 src：否则插件可能在监听器挂上之前就发出 plugin:ready
  const bridge = createBridge({ iframe, plugin, ...handlers });
  iframe.src = plugin.manifest.entry;

  // 只替换上一个 iframe，保留画布里的占位层
  const previous = container.querySelector('iframe.stage-frame');
  if (previous) previous.remove();
  container.append(iframe);

  return { iframe, bridge };
}
