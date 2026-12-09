// @ts-check
/**
 * JSON 格式化插件
 *
 * 依赖规则（ARCHITECTURE §4.2）：只能 import contract/，不得 import 内核代码。
 */

import { createHost } from '../../contract/runtime.js';

/* ══════════════ 1. 纯函数层 ══════════════ */

/**
 * 从 V8 的报错里提取出错位置，换算成行列。
 * 新版 Node / Chrome 的 message 自带 (line X column Y)，旧版只给 position。
 * @param {string} text
 * @param {string} message
 * @returns {{ line: number, column: number, reason: string }}
 */
export function locateError(text, message) {
  const direct = message.match(/line (\d+) column (\d+)/);
  if (direct) {
    return { line: Number(direct[1]), column: Number(direct[2]), reason: message };
  }

  const pos = message.match(/position (\d+)/);
  if (pos) {
    const offset = Math.min(Number(pos[1]), text.length);
    const before = text.slice(0, offset);
    const line = before.split('\n').length;
    const column = offset - before.lastIndexOf('\n');
    return { line, column, reason: message };
  }

  return { line: 0, column: 0, reason: message };
}

/**
 * @param {string} text
 * @returns {{ ok: true, value: unknown } | { ok: false, line: number, column: number, reason: string }}
 */
export function parseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, ...locateError(text, message) };
  }
}

/**
 * 递归按键名排序；数组保持原顺序。
 * @param {unknown} value
 * @returns {unknown}
 */
export function sortDeep(value) {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    const source = /** @type {Record<string, unknown>} */ (value);
    for (const key of Object.keys(source).sort()) out[key] = sortDeep(source[key]);
    return out;
  }
  return value;
}

/**
 * @param {string} text
 * @param {string} indent 两个空格 / 四个空格 / 制表符
 * @param {{ minify?: boolean, sort?: boolean }} [options]
 * @returns {{ ok: true, output: string } | { ok: false, line: number, column: number, reason: string }}
 */
export function transformJson(text, indent, options = {}) {
  const parsed = parseJson(text);
  if (!parsed.ok) return parsed;

  const value = options.sort ? sortDeep(parsed.value) : parsed.value;
  return {
    ok: true,
    output: options.minify ? JSON.stringify(value) : JSON.stringify(value, null, indent),
  };
}

/* ══════════════ 2. 宿主层 ══════════════ */

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  boot();
}

function boot() {
  /** @param {string} id @returns {HTMLElement} */
  const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

  const app = $('app');
  const inputEl = /** @type {HTMLTextAreaElement} */ ($('input'));
  const outputEl = /** @type {HTMLTextAreaElement} */ ($('output'));
  const stateEl = $('state');
  const errorEl = $('error');
  const outCountEl = $('out-count');
  const indentEl = /** @type {HTMLSelectElement} */ ($('indent'));

  const host = createHost({ root: app });

  /* ---- 视图 ---- */

  /** @param {string} text */
  function showError(text) {
    errorEl.hidden = !text;
    errorEl.textContent = text;
  }

  /** @param {string} text @param {'ok' | 'bad' | ''} tone */
  function setState(text, tone) {
    stateEl.textContent = text;
    stateEl.className = `state${tone ? ` ${tone}` : ''}`;
  }

  /** @param {string} text */
  function summarize(value) {
    if (Array.isArray(value)) return `${value.length} 个元素`;
    if (value && typeof value === 'object') return `${Object.keys(value).length} 个键`;
    return typeof value;
  }

  function check() {
    const text = inputEl.value;
    if (text.trim() === '') {
      setState('空', '');
      showError('');
      return null;
    }
    const parsed = parseJson(text);
    if (!parsed.ok) {
      setState('格式错误', 'bad');
      showError(
        parsed.line > 0
          ? `第 ${parsed.line} 行 第 ${parsed.column} 列：${parsed.reason}`
          : parsed.reason,
      );
      return null;
    }
    setState(`合法 · ${summarize(parsed.value)}`, 'ok');
    showError('');
    return parsed.value;
  }

  /** @param {{ minify?: boolean, sort?: boolean }} options */
  function run(options) {
    const text = inputEl.value;
    if (text.trim() === '') {
      outputEl.value = '';
      outCountEl.textContent = '0 字符';
      return;
    }

    const indent = indentEl.value === 'tab' ? '\t' : ' '.repeat(Number(indentEl.value) || 2);
    const result = transformJson(text, indent, options);

    if (!result.ok) {
      outputEl.value = '';
      outCountEl.textContent = '0 字符';
      showError(
        result.line > 0 ? `第 ${result.line} 行 第 ${result.column} 列：${result.reason}` : result.reason,
      );
      return;
    }

    outputEl.value = result.output;
    outCountEl.textContent = `${result.output.length} 字符`;
    showError('');
    host.reportHeight();
  }

  inputEl.addEventListener('input', () => {
    check();
    // 输入一变，上一次的结果就是陈旧数据，必须清掉，否则会误导
    outputEl.value = '';
    outCountEl.textContent = '0 字符';
    host.reportHeight();
  });

  $('fmt').addEventListener('click', () => run({}));
  $('min').addEventListener('click', () => run({ minify: true }));
  $('sort').addEventListener('click', () => run({ sort: true }));

  $('clear').addEventListener('click', () => {
    inputEl.value = '';
    outputEl.value = '';
    outCountEl.textContent = '0 字符';
    setState('空', '');
    showError('');
    inputEl.focus();
    host.reportHeight();
  });

  const copyBtn = $('copy');
  copyBtn.addEventListener('click', async () => {
    const text = outputEl.value;
    if (!text) return;
    const original = copyBtn.textContent ?? '复制';
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      outputEl.select();
      document.execCommand('copy');
    }
    copyBtn.textContent = '已复制';
    window.setTimeout(() => {
      copyBtn.textContent = original;
    }, 1200);
  });

  host.start();
  check();
}