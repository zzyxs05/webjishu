// @ts-check
/**
 * 格式清洗插件
 *
 * 核心不是"清洗文字"，而是**把剪贴板内容以纯文本形式写回**：
 * 从网页复制时剪贴板里同时有 text/html 与 text/plain，Word 优先读 HTML，
 * 于是带着字体、表格、缩进过去。writeText 只写 text/plain，Word 就没得挑。
 *
 * 依赖规则（ARCHITECTURE §4.2）：只能 import contract/，不得 import 内核代码。
 */

import { createHost } from '../../contract/runtime.js';

/* ══════════════ 1. 纯函数层 ══════════════ */

/** 零宽与方向控制字符 */
const ZERO_WIDTH = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;

/**
 * 刻意不做「合并硬换行」：判断两行是否同一段只能靠启发式，
 * 代码、表格、地址块、诗歌都会被误伤，而误伤是静默的。
 * 纯文本写回已经解决了 Word 排版问题，不需要赌这一把。
 */

/**
 * @typedef {object} Rules
 * @property {boolean} [zeroWidth]
 * @property {boolean} [spaces]
 * @property {boolean} [blank]
 * @property {boolean} [markdown]
 * @property {boolean} [lineNumbers]
 */

/**
 * @typedef {object} Stats
 * @property {number} zeroWidth
 * @property {number} spaces
 * @property {number} blank
 * @property {number} markdown
 * @property {number} lineNumbers
 */

/**
 * @param {string} input
 * @param {Rules} [rules]
 * @returns {{ text: string, stats: Stats }}
 */
export function cleanText(input, rules = {}) {
  /** @type {Stats} */
  const stats = { zeroWidth: 0, spaces: 0, blank: 0, markdown: 0, lineNumbers: 0 };
  let text = input;

  if (rules.zeroWidth) {
    const before = text.length;
    text = text.replace(ZERO_WIDTH, '');
    stats.zeroWidth = before - text.length;
  }

  if (rules.spaces) {
    text = text.replace(/[\u00A0\u3000]/g, () => {
      stats.spaces += 1;
      return ' ';
    });
  }

  if (rules.markdown) {
    const drop = () => {
      stats.markdown += 1;
      return '';
    };
    text = text
      .replace(/^#{1,6}\s+/gm, drop)
      .replace(/^>\s?/gm, drop)
      .replace(/^\s*\[[ xX]\]\s+/gm, drop)
      .replace(/\*\*([^*\n]+)\*\*/g, (_, inner) => {
        stats.markdown += 1;
        return inner;
      })
      .replace(/~~([^~\n]+)~~/g, (_, inner) => {
        stats.markdown += 1;
        return inner;
      })
      .replace(/`([^`\n]+)`/g, (_, inner) => {
        stats.markdown += 1;
        return inner;
      })
      .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
        stats.markdown += 1;
        return `${label} (${url})`;
      });
  }

  if (rules.lineNumbers) {
    // 只有行号严格连续（1,2,3…）才动手，避免误伤正常编号列表
    const lines = text.split('\n');
    const numbered = lines.filter((line) => /^\s*\d+[.、)]?\s+/.test(line));
    let sequential = numbered.length >= 3;
    if (sequential) {
      const nums = numbered.map((line) => Number((line.match(/^\s*(\d+)/) || ['0', '0'])[1]));
      sequential = nums.every((n, index) => n === index + 1);
    }
    if (sequential) {
      text = lines
        .map((line) => {
          const stripped = line.replace(/^\s*\d+[.、)]?\s+/, '');
          if (stripped !== line) stats.lineNumbers += 1;
          return stripped;
        })
        .join('\n');
    }
  }

  if (rules.blank) {
    const beforeLines = text.split('\n').length;
    text = text
      .split('\n')
      .map((line) => line.replace(/[ \t]+$/, ''))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n');
    stats.blank = Math.max(0, beforeLines - text.split('\n').length);
  }

  return { text, stats };
}

/* ══════════════ 2. 宿主层 ══════════════ */

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  boot();
}

function boot() {
  /** @param {string} id @returns {HTMLElement} */
  const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

  const app = $('app');
  const cleanBtn = /** @type {HTMLButtonElement} */ ($('clean'));
  const inputEl = /** @type {HTMLTextAreaElement} */ ($('input'));
  const outputEl = /** @type {HTMLTextAreaElement} */ ($('output'));
  const summaryEl = $('summary');
  const errorEl = $('error');
  const inCountEl = $('in-count');
  const outCountEl = $('out-count');
  const actionsEl = $('actions');
  const rulesToggle = $('rules-toggle');
  const rulesBody = $('rules-body');

  /** @type {string | null} */
  let lastOriginal = null;

  const host = createHost({ root: app });

  /* ---- 剪贴板 ---- */

  /** @returns {Promise<string | null>} 读不到返回 null */
  async function readClipboard() {
    if (!navigator.clipboard?.readText) return null;
    try {
      return await navigator.clipboard.readText();
    } catch {
      return null;
    }
  }

  /** @param {string} text */
  async function writeClipboard(text) {
    if (!navigator.clipboard?.writeText) return false;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  /* ---- 视图 ---- */

  /** @param {string} text */
  function showError(text) {
    errorEl.hidden = !text;
    errorEl.textContent = text;
  }

  /**
   * @param {Stats} stats
   * @param {number} before
   * @param {number} after
   */
  function renderSummary(stats, before, after) {
    /** @type {string[]} */
    const parts = [];
    if (stats.zeroWidth) parts.push(`零宽字符 ${stats.zeroWidth}`);
    if (stats.spaces) parts.push(`特殊空格 ${stats.spaces}`);
    if (stats.blank) parts.push(`空行 ${stats.blank}`);
    if (stats.markdown) parts.push(`标记 ${stats.markdown}`);
    if (stats.lineNumbers) parts.push(`行号 ${stats.lineNumbers}`);

    const delta = before - after;
    const sizeText = delta > 0 ? `减少 ${delta} 字符` : delta < 0 ? `增加 ${-delta} 字符` : '字符数不变';
    summaryEl.textContent = `${parts.length > 0 ? `已处理 ${parts.join(' · ')}` : '没有需要处理的格式'}　${sizeText}`;
    summaryEl.hidden = false;
  }

  /** @returns {Rules} */
  function readRules() {
    /** @type {Record<string, boolean>} */
    const rules = {};
    for (const box of rulesBody.querySelectorAll('input[data-rule]')) {
      const el = /** @type {HTMLInputElement} */ (box);
      if (el.dataset.rule) rules[el.dataset.rule] = el.checked;
    }
    return rules;
  }

  /* ---- 主流程 ---- */

  async function run() {
    cleanBtn.disabled = true;
    showError('');
    summaryEl.hidden = true;

    try {
      /** @type {string | null} */
      let source = await readClipboard();
      const fromClipboard = source !== null && source.trim() !== '';

      if (!fromClipboard) {
        source = inputEl.value;
        if (source.trim() === '') {
          showError(
            '读不到剪贴板（浏览器可能未授权，或页面不在安全上下文）。请把内容按 Ctrl+V 粘贴到左侧，再点一次按钮。',
          );
          return;
        }
      }

      const { text, stats } = cleanText(source, readRules());

      inputEl.value = source;
      inCountEl.textContent = `${source.length} 字符`;
      outputEl.value = text;
      outCountEl.textContent = `${text.length} 字符`;
      renderSummary(stats, source.length, text.length);
      actionsEl.hidden = false;

      if (fromClipboard) {
        const wrote = await writeClipboard(text);
        lastOriginal = source;
        if (!wrote) showError('已清洗，但写回剪贴板失败，请点「复制」手动取走。');
      } else {
        lastOriginal = null;
      }
      host.reportHeight();
    } finally {
      cleanBtn.disabled = false;
    }
  }

  cleanBtn.addEventListener('click', () => void run());

  $('undo').addEventListener('click', async () => {
    if (lastOriginal === null) return;
    const ok = await writeClipboard(lastOriginal);
    if (!ok) {
      showError('写回失败，请手动从左侧复制原文。');
      return;
    }
    summaryEl.textContent = '已把原文写回剪贴板';
    summaryEl.hidden = false;
    actionsEl.hidden = true;
    lastOriginal = null;
  });

  $('copy').addEventListener('click', async () => {
    const text = outputEl.value;
    if (!text) return;
    const ok = await writeClipboard(text);
    showError(ok ? '' : '复制失败，请手动选中复制。');
  });

  rulesToggle.addEventListener('click', () => {
    const open = rulesToggle.getAttribute('aria-expanded') !== 'true';
    rulesToggle.setAttribute('aria-expanded', String(open));
    rulesBody.hidden = !open;
    host.reportHeight();
  });

  inputEl.addEventListener('input', () => {
    inCountEl.textContent = `${inputEl.value.length} 字符`;
    host.reportHeight();
  });

  host.start();
}
