// @ts-check
/**
 * 时间戳转换插件
 *
 * 依赖规则（ARCHITECTURE §4.2）：只能 import contract/，不得 import 内核代码。
 * 时区换算全部交给 Date 与 Intl，不手工算偏移量（夏令时会把人坑死）。
 */

import { createHost } from '../../contract/runtime.js';

/* ══════════════ 1. 纯函数层 ══════════════ */

/** @param {number} n */
const pad = (n) => String(n).padStart(2, '0');

/**
 * 本地时间 YYYY-MM-DD HH:mm:ss
 * @param {Date} date
 */
export function localString(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * UTC 时间 YYYY-MM-DD HH:mm:ss
 * @param {Date} date
 */
export function utcString(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(
    date.getUTCHours(),
  )}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

/**
 * 解析用户输入：纯数字按时间戳，其余交给 Date.parse。
 * 规则：≥12 位视为毫秒，否则视为秒（覆盖 10 位标准秒级戳与更早的短戳）。
 *
 * @param {string} raw
 * @returns {null | { ok: true, date: Date, kind: 's' | 'ms' | 'text' } | { ok: false }}
 */
export function interpret(raw) {
  const text = raw.trim();
  if (text === '') return null;

  if (/^-?\d+$/.test(text)) {
    const digits = text.replace('-', '').length;
    const isMillis = digits >= 12;
    const value = Number(text);
    const date = new Date(isMillis ? value : value * 1000);
    if (Number.isNaN(date.getTime())) return { ok: false };
    return { ok: true, date, kind: isMillis ? 'ms' : 's' };
  }

  const parsed = Date.parse(text);
  if (Number.isNaN(parsed)) return { ok: false };
  return { ok: true, date: new Date(parsed), kind: 'text' };
}

/**
 * 相对现在的描述，如“3 分钟前”“2 天后”。
 * @param {Date} date
 * @param {number} [now]
 */
export function relativeString(date, now = Date.now()) {
  const diff = date.getTime() - now;
  const abs = Math.abs(diff);
  const formatter = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' });

  /** @type {Array<[Intl.RelativeTimeFormatUnit, number]>} */
  const units = [
    ['year', 31536000000],
    ['month', 2592000000],
    ['day', 86400000],
    ['hour', 3600000],
    ['minute', 60000],
    ['second', 1000],
  ];

  for (const [unit, ms] of units) {
    if (abs >= ms) return formatter.format(Math.round(diff / ms), unit);
  }
  return formatter.format(0, 'second');
}

/* ══════════════ 2. 宿主层 ══════════════ */

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  boot();
}

function boot() {
  /** @param {string} id @returns {HTMLElement} */
  const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

  const app = $('app');
  const inputEl = /** @type {HTMLInputElement} */ ($('input'));
  const clockTimeEl = $('clock-time');
  const clockDateEl = $('clock-date');
  const rowsEl = $('rows');
  const errorEl = $('error');

  let live = true;
  let timer = 0;

  const FIELDS = [
    { key: 'local', label: '本地时间' },
    { key: 'utc', label: 'UTC' },
    { key: 'iso', label: 'ISO 8601' },
    { key: 'seconds', label: 'Unix 秒' },
    { key: 'millis', label: 'Unix 毫秒' },
    { key: 'relative', label: '相对现在' },
  ];

  /** @type {Map<string, HTMLElement>} */
  const cells = new Map();
  /** @type {Map<string, HTMLElement>} */
  const hints = new Map();

  const host = createHost({
    root: app,
    // 秒针是本插件唯一自己管的定时器，卸载时必须停掉
    onTeardown: () => window.clearInterval(timer),
  });

  /* ---- 行 ---- */

  for (const field of FIELDS) {
    const row = document.createElement('div');
    row.className = 'row';
    row.dataset.key = field.key;

    const dt = document.createElement('dt');
    dt.textContent = field.label;

    const dd = document.createElement('dd');
    dd.textContent = '—';

    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = '点击复制';

    row.append(dt, dd, hint);
    rowsEl.append(row);

    cells.set(field.key, dd);
    hints.set(field.key, hint);

    row.addEventListener('click', async () => {
      const text = dd.textContent ?? '';
      if (!text || text === '—') return;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        return;
      }
      hint.textContent = '已复制';
      window.setTimeout(() => {
        hint.textContent = '点击复制';
      }, 1200);
    });
  }

  /* ---- 渲染 ---- */

  /** @param {string} text */
  function showError(text) {
    errorEl.hidden = !text;
    errorEl.textContent = text;
  }

  /** @param {Date} date */
  function render(date) {
    const values = {
      local: localString(date),
      utc: `${utcString(date)} UTC`,
      iso: date.toISOString(),
      seconds: String(Math.floor(date.getTime() / 1000)),
      millis: String(date.getTime()),
      relative: relativeString(date),
    };

    for (const [key, cell] of cells) {
      cell.textContent = values[key] ?? '—';
      cell.classList.remove('empty');
    }

    const local = localString(date);
    clockTimeEl.textContent = local.slice(11);
    clockDateEl.textContent = `${local.slice(0, 10)} · 星期${'日一二三四五六'[date.getDay()]}${
      live ? ' · 实时' : ''
    }`;
  }

  function clearRows() {
    for (const cell of cells.values()) {
      cell.textContent = '—';
      cell.classList.add('empty');
    }
    clockTimeEl.textContent = '--:--:--';
    clockDateEl.textContent = '无法识别的输入';
  }

  function applyInput() {
    const result = interpret(inputEl.value);

    if (result === null) {
      live = true;
      showError('');
      render(new Date());
    } else if (!result.ok) {
      live = false;
      clearRows();
      showError('无法识别这个格式。时间戳请用纯数字，日期请用 2026-11-30 14:30:00 这类写法。');
    } else {
      live = false;
      showError('');
      render(result.date);
    }
    host.reportHeight();
  }

  inputEl.addEventListener('input', applyInput);

  $('now').addEventListener('click', () => {
    inputEl.value = '';
    applyInput();
    inputEl.focus();
  });

  /* ---- 启动 ---- */

  host.start();
  render(new Date());
  timer = window.setInterval(() => {
    if (live) render(new Date());
  }, 1000);
}
