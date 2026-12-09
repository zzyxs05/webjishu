// @ts-check
/**
 * Base64 编解码插件
 *
 * 依赖规则（ARCHITECTURE §4.2）：插件只能 import contract/，不得 import 任何 shell/ 代码。
 * 相对路径 ../../contract/messages.js 在服务端解析为 /contract/messages.js。
 *
 * 文件结构严格保持 index.html + plugin.js + manifest.json 三个（§4.3）。
 */

import { createHost } from '../../contract/runtime.js';

/* ══════════════ 1. 纯函数层：编解码 ══════════════ */

/** 标准字符表（RFC 4648 §4） */
export const STANDARD_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** URL 安全字符表（RFC 4648 §5）：+ → -，/ → _ */
export const URL_SAFE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const CHUNK = 0x8000;

/**
 * 自定义字符表是否可用：必须 64 个互不相同的字符，不含 = 与空白。
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidAlphabet(value) {
  if (typeof value !== 'string' || value.length !== 64) return false;
  if (value.includes('=')) return false;
  if (/\s/.test(value)) return false;
  return new Set(value).size === 64;
}

/**
 * 把 text 里出现在 from 中的字符，逐个替换成 to 中同一位置的字符。
 * 不在 from 中的字符（含填充符 =）原样保留，交由后续校验处理。
 * @param {string} text
 * @param {string} from
 * @param {string} to
 */
function translate(text, from, to) {
  if (from === to) return text;
  let out = '';
  for (const ch of text) {
    if (ch === '=') {
      out += '=';
      continue;
    }
    const index = from.indexOf(ch);
    out += index === -1 ? ch : to[index];
  }
  return out;
}

/**
 * 文本 → Base64。
 *
 * btoa 只认 Latin-1，直接喂中文会抛 InvalidCharacterError，
 * 所以必须先经 TextEncoder 转成 UTF-8 字节，再逐字节拼成“二进制字符串”。
 * 分块是为了避开 String.fromCharCode 的参数个数上限（大文本会爆栈）。
 *
 * @param {string} text
 * @param {boolean} [urlSafe] 使用 URL 安全表，并去掉尾部 =
 * @param {string | null} [custom] 自定义 64 字符表；合法时优先级最高
 * @returns {string}
 */
export function encodeBase64(text, urlSafe = false, custom = null) {
  if (text === '') return '';

  const alphabet = custom && isValidAlphabet(custom) ? custom : urlSafe ? URL_SAFE_ALPHABET : STANDARD_ALPHABET;

  const bytes = encoder.encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }

  const encoded = translate(btoa(binary), STANDARD_ALPHABET, alphabet);
  // 只有 URL 安全表才省略填充；自定义表保留标准填充语义
  return alphabet === URL_SAFE_ALPHABET ? encoded.replace(/=+$/, '') : encoded;
}

/**
 * Base64 → 文本。
 *
 * 未指定自定义表时自动识别 URL 安全变体（出现 - 或 _ 即判定），
 * 这样粘贴一段 URL Safe 串不必再勾选项。
 *
 * @param {string} input
 * @param {string | null} [custom] 自定义 64 字符表；合法时按它严格解析
 * @returns {string}
 * @throws {Error} 字符非法、长度非法，或解码结果不是合法 UTF-8
 */
export function decodeBase64(input, custom = null) {
  const raw = input.replace(/\s+/g, '');
  if (raw === '') return '';

  let alphabet = STANDARD_ALPHABET;
  if (custom && isValidAlphabet(custom)) {
    alphabet = custom;
  } else if (/[-_]/.test(raw)) {
    alphabet = URL_SAFE_ALPHABET;
  }

  const standard = translate(raw, alphabet, STANDARD_ALPHABET);

  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(standard)) {
    throw new Error('含有非 Base64 字符，或填充符位置不对');
  }

  const rem = standard.length % 4;
  if (rem === 1) {
    throw new Error('长度非法：Base64 串长度除以 4 不能余 1');
  }
  const padded = rem > 1 ? standard + '='.repeat(4 - rem) : standard;

  let binary;
  try {
    binary = atob(padded);
  } catch {
    throw new Error('解码失败：填充符不匹配');
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);

  try {
    // fatal: true —— 坏字节直接抛错，不静默替换成 U+FFFD
    return decoder.decode(bytes);
  } catch {
    throw new Error('解码结果不是合法 UTF-8，可能是二进制数据');
  }
}

/* ══════════════ 2. 宿主层：DOM 与协议桥 ══════════════ */

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  boot();
}

function boot() {
  /** @param {string} id @returns {HTMLElement} */
  const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

  const app = $('app');
  const inputEl = /** @type {HTMLTextAreaElement} */ ($('input'));
  const outputEl = /** @type {HTMLTextAreaElement} */ ($('output'));
  const urlSafeEl = /** @type {HTMLInputElement} */ ($('urlsafe'));
  const errorEl = $('error');
  const inCountEl = $('in-count');
  const outCountEl = $('out-count');
  const encodeBtn = $('mode-encode');
  const decodeBtn = $('mode-decode');
  const swapBtn = $('swap');
  const clearBtn = $('clear');
  const copyBtn = $('copy');
  const customToggleEl = /** @type {HTMLButtonElement} */ ($('custom-toggle'));
  const customBodyEl = $('custom-body');
  const customFlagEl = $('custom-flag');
  const alphabetEl = /** @type {HTMLInputElement} */ ($('alphabet'));
  const alphabetHintEl = $('alphabet-hint');
  const alphabetResetEl = $('alphabet-reset');

  /** @type {'encode' | 'decode'} */
  let mode = 'encode';
  /** 已生效的自定义字符表；null 表示用标准表 */
  /** @type {string | null} */
  let customAlphabet = null;
  let debounce = 0;

  const host = createHost({
    root: app,
    // 本插件不依赖内核下发的上下文，onInit 留着不写
    onTeardown: () => window.clearTimeout(debounce),
  });

  /* ---------- 视图 ---------- */

  /** @param {string} text */
  function showError(text) {
    if (!text) {
      errorEl.hidden = true;
      errorEl.textContent = '';
      return;
    }
    errorEl.hidden = false;
    errorEl.textContent = text;
  }

  function compute() {
    const raw = inputEl.value;
    inCountEl.textContent = `${raw.length} 字符`;
    try {
      const out =
        mode === 'encode'
          ? encodeBase64(raw, urlSafeEl.checked, customAlphabet)
          : decodeBase64(raw, customAlphabet);
      outputEl.value = out;
      outCountEl.textContent = `${out.length} 字符`;
      showError('');
    } catch (err) {
      outputEl.value = '';
      outCountEl.textContent = '0 字符';
      const base = err instanceof Error ? err.message : String(err);
      showError(mode === 'decode' && customAlphabet ? `${base}（当前使用自定义字符表）` : base);
    }
    host.reportHeight();
  }

  function scheduleCompute() {
    window.clearTimeout(debounce);
    debounce = window.setTimeout(compute, 120);
  }

  /** @param {'encode' | 'decode'} next */
  function setMode(next) {
    mode = next;
    encodeBtn.setAttribute('aria-pressed', String(next === 'encode'));
    decodeBtn.setAttribute('aria-pressed', String(next === 'decode'));
    compute();
  }

  /* ---------- 自定义字符表 ---------- */

  /**
   * 校验并应用字符表。空串等同于回到标准表。
   * @param {string} value
   */
  function applyAlphabet(value) {
    const table = value.trim();
    /** @type {string | null} */
    let next = null;
    /** @type {string} */
    let hint = '';
    let ok = true;

    if (table === '' || table === STANDARD_ALPHABET) {
      hint = '标准表 · 64 个字符';
    } else if (table.includes('=')) {
      ok = false;
      hint = '不能包含填充符 =';
    } else if (/\s/.test(table)) {
      ok = false;
      hint = '不能包含空格或换行';
    } else if (table.length !== 64) {
      ok = false;
      hint = `需要正好 64 个字符，当前 ${table.length} 个`;
    } else if (new Set(table).size !== 64) {
      ok = false;
      hint = '存在重复字符';
    } else {
      next = table;
      hint = '自定义表已生效 · 64 个字符';
    }

    customAlphabet = next;
    alphabetHintEl.textContent = hint;
    alphabetHintEl.classList.toggle('is-error', !ok);
    customFlagEl.hidden = !next;
    urlSafeEl.disabled = Boolean(next);
    urlSafeEl.title = next ? '自定义字符表生效时，URL Safe 不再适用' : '';

    compute();
  }

  /** @param {boolean} open */
  function setCustomOpen(open) {
    customBodyEl.hidden = !open;
    customToggleEl.setAttribute('aria-expanded', String(open));
    host.reportHeight();
  }

  /* ---------- 事件 ---------- */

  encodeBtn.addEventListener('click', () => setMode('encode'));
  decodeBtn.addEventListener('click', () => setMode('decode'));
  urlSafeEl.addEventListener('change', compute);
  inputEl.addEventListener('input', scheduleCompute);

  alphabetEl.addEventListener('input', () => applyAlphabet(alphabetEl.value));
  customToggleEl.addEventListener('click', () =>
    setCustomOpen(customToggleEl.getAttribute('aria-expanded') !== 'true'),
  );
  alphabetResetEl.addEventListener('click', () => {
    alphabetEl.value = STANDARD_ALPHABET;
    applyAlphabet(STANDARD_ALPHABET);
    alphabetEl.focus();
    alphabetEl.select();
  });

  swapBtn.addEventListener('click', () => {
    const out = outputEl.value;
    if (!out) return;
    inputEl.value = out;
    setMode(mode === 'encode' ? 'decode' : 'encode');
  });

  clearBtn.addEventListener('click', () => {
    inputEl.value = '';
    compute();
    inputEl.focus();
  });

  copyBtn.addEventListener('click', async () => {
    const text = outputEl.value;
    if (!text) return;
    const original = copyBtn.textContent ?? '复制';
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // 内嵌页面可能拿不到剪贴板权限，退回到选区复制
      outputEl.select();
      document.execCommand('copy');
    }
    copyBtn.textContent = '已复制';
    window.setTimeout(() => {
      copyBtn.textContent = original;
    }, 1200);
  });

  /* ---------- 启动 ---------- */

  alphabetEl.value = STANDARD_ALPHABET;
  alphabetHintEl.textContent = '标准表 · 64 个字符';

  host.start(); // 必须在 3s 内发出 plugin:ready，否则内核销毁 iframe
  compute();
}
