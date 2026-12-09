// @ts-check
/**
 * 正则测试插件
 *
 * 依赖规则（ARCHITECTURE §4.2）：只能 import contract/，不得 import 内核代码。
 * 高亮一律用 DOM 节点拼装，绝不把用户文本塞进 innerHTML。
 */

import { createHost } from '../../contract/runtime.js';

/* ══════════════ 1. 纯函数层 ══════════════ */

/** 高亮最多处理多少处，防止超长文本卡死 */
const MAX_MATCHES = 5000;

/**
 * @param {string} source
 * @param {string} flags
 * @returns {{ ok: true, regex: RegExp } | { ok: false, message: string }}
 */
export function buildRegex(source, flags) {
  try {
    return { ok: true, regex: new RegExp(source, flags) };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * 收集全部匹配（内部强制带 g，否则只能拿到第一处）。
 * @param {string} text
 * @param {RegExp} regex
 * @param {number} [limit]
 * @returns {{ items: Array<{ index: number, value: string, groups: string[] }>, truncated: boolean }}
 */
export function collectMatches(text, regex, limit = MAX_MATCHES) {
  const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
  let re;
  try {
    re = new RegExp(regex.source, flags);
  } catch {
    return { items: [], truncated: false };
  }

  const items = [];
  for (const match of text.matchAll(re)) {
    items.push({
      index: match.index ?? 0,
      value: match[0],
      groups: match.slice(1).map((g) => (g === undefined ? '' : g)),
    });
    if (items.length >= limit) return { items, truncated: true };
  }
  return { items, truncated: false };
}

/**
 * 解析 /pattern/flags 形式的输入。
 * @param {string} raw
 * @returns {{ source: string, flags: string } | null}
 */
export function parseSlashForm(raw) {
  const matched = raw.match(/^\/([\s\S]+)\/([gimsu]*)$/);
  if (!matched) return null;
  return { source: matched[1], flags: matched[2] };
}

/* ══════════════ 2. 宿主层 ══════════════ */

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  boot();
}

function boot() {
  /** @param {string} id @returns {HTMLElement} */
  const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

  const app = $('app');
  const patternEl = /** @type {HTMLInputElement} */ ($('pattern'));
  const textEl = /** @type {HTMLTextAreaElement} */ ($('text'));
  const summaryEl = $('summary');
  const errorEl = $('error');
  const highlightEl = $('highlight');
  const matchesEl = $('matches');
  const replacementEl = /** @type {HTMLInputElement} */ ($('replacement'));
  const replacedEl = $('replaced');
  const savedEl = $('saved');
  const storageNoteEl = $('storage-note');
  const saveBtn = /** @type {HTMLButtonElement} */ ($('save'));

  const flagInputs = ['g', 'i', 'm', 's', 'u'].map(
    (f) => /** @type {HTMLInputElement} */ ($(`f-${f}`)),
  );

  const embedded = window.parent !== window;

  /** 存储命名空间：由内核在 shell:init 下发；独立运行时用默认值 */
  let storagePrefix = 'plugin:regex:';
  let storageAllowed = !embedded;
  let debounce = 0;

  const host = createHost({
    root: app,
    onInit: (payload) => {
      storageAllowed = (payload.permissions ?? []).includes('storage:local');
      if (typeof payload.storagePrefix === 'string') storagePrefix = payload.storagePrefix;
      renderSaved();
    },
    onTeardown: () => window.clearTimeout(debounce),
  });

  /* ---- 收藏（localStorage，受 storage:local 授权约束） ---- */

  /** @returns {Array<{ pattern: string, flags: string }>} */
  function loadPresets() {
    if (!storageAllowed) return [];
    try {
      const raw = localStorage.getItem(`${storagePrefix}presets`);
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((item) => item && typeof item.pattern === 'string');
    } catch {
      return [];
    }
  }

  /** @param {Array<{ pattern: string, flags: string }>} list */
  function storePresets(list) {
    if (!storageAllowed) return;
    try {
      localStorage.setItem(`${storagePrefix}presets`, JSON.stringify(list.slice(0, 12)));
    } catch {
      /* 配额满或隐私模式，忽略 */
    }
  }

  function renderSaved() {
    const list = loadPresets();
    savedEl.replaceChildren();

    if (!storageAllowed) {
      storageNoteEl.textContent = '未授予 storage:local，收藏已关闭';
      saveBtn.disabled = true;
      return;
    }

    storageNoteEl.textContent = list.length > 0 ? `${list.length} 条` : '';
    saveBtn.disabled = false;

    for (const item of list) {
      const chip = document.createElement('span');
      chip.className = 'chip';

      const label = document.createElement('span');
      label.textContent = `/${item.pattern}/${item.flags}`;
      label.title = '点击载入';
      label.addEventListener('click', () => {
        patternEl.value = item.pattern;
        applyFlags(item.flags);
        render();
      });

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.title = '删除';
      remove.addEventListener('click', () => {
        storePresets(list.filter((x) => !(x.pattern === item.pattern && x.flags === item.flags)));
        renderSaved();
        host.reportHeight();
      });

      chip.append(label, remove);
      savedEl.append(chip);
    }
  }

  /* ---- 视图 ---- */

  function readFlags() {
    return flagInputs
      .filter((input) => input.checked)
      .map((input) => input.id.slice(2))
      .join('');
  }

  /** @param {string} flags */
  function applyFlags(flags) {
    for (const input of flagInputs) {
      input.checked = flags.includes(input.id.slice(2));
    }
  }

  /** @param {string} text */
  function showError(text) {
    errorEl.hidden = !text;
    errorEl.textContent = text;
  }

  /** @param {string} text */
  function setSummary(text) {
    summaryEl.textContent = text;
  }

  /**
   * 用 DOM 节点拼出高亮，绝不拼字符串。
   * @param {string} text
   * @param {Array<{ index: number, value: string }>} items
   */
  function renderHighlight(text, items) {
    highlightEl.replaceChildren();
    if (text === '') {
      const empty = document.createElement('span');
      empty.className = 'empty';
      empty.textContent = '先粘贴要匹配的文本';
      highlightEl.append(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    let cursor = 0;
    for (const item of items) {
      if (item.index > cursor) fragment.append(document.createTextNode(text.slice(cursor, item.index)));
      if (item.value === '') {
        const zero = document.createElement('span');
        zero.className = 'empty';
        zero.textContent = '∅';
        fragment.append(zero);
      } else {
        const mark = document.createElement('mark');
        mark.textContent = item.value;
        fragment.append(mark);
      }
      cursor = Math.max(cursor, item.index + item.value.length);
    }
    if (cursor < text.length) fragment.append(document.createTextNode(text.slice(cursor)));
    highlightEl.append(fragment);
  }

  /** @param {Array<{ index: number, value: string, groups: string[] }>} items */
  function renderMatchList(items) {
    matchesEl.replaceChildren();
    for (const item of items.slice(0, 6)) {
      const li = document.createElement('li');
      const head = document.createElement('b');
      head.textContent = `#${items.indexOf(item) + 1} @${item.index} `;
      li.append(head, document.createTextNode(JSON.stringify(item.value)));
      if (item.groups.length > 0) {
        li.append(document.createTextNode(`　组：${item.groups.map((g) => JSON.stringify(g)).join(' , ')}`));
      }
      matchesEl.append(li);
    }
    if (items.length > 6) {
      const li = document.createElement('li');
      li.textContent = `… 还有 ${items.length - 6} 处`;
      matchesEl.append(li);
    }
  }

  /** @param {string} text @param {RegExp | null} regex @param {string} replacement */
  function renderReplacement(text, regex, replacement) {
    replacedEl.replaceChildren();
    if (replacement === '' || !regex || text === '') {
      const empty = document.createElement('span');
      empty.className = 'empty';
      empty.textContent = '填写替换内容后显示';
      replacedEl.append(empty);
      return;
    }
    const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
    try {
      replacedEl.textContent = text.replace(new RegExp(regex.source, flags), replacement);
    } catch (err) {
      replacedEl.textContent = err instanceof Error ? err.message : '替换失败';
    }
  }

  function render() {
    const source = patternEl.value;
    const flags = readFlags();
    const text = textEl.value;
    const replacement = replacementEl.value;

    showError('');

    if (source === '') {
      setSummary('—');
      renderHighlight(text, []);
      matchesEl.replaceChildren();
      renderReplacement(text, null, '');
      host.reportHeight();
      return;
    }

    const built = buildRegex(source, flags);
    if (!built.ok) {
      setSummary('正则非法');
      showError(built.message);
      renderHighlight(text, []);
      matchesEl.replaceChildren();
      renderReplacement(text, null, '');
      host.reportHeight();
      return;
    }

    const { items, truncated } = collectMatches(text, built.regex);
    setSummary(
      `${items.length} 处匹配${truncated ? `（已截断于 ${MAX_MATCHES}）` : ''}${items.length > 0 ? '' : ' · 无结果'}`,
    );
    renderHighlight(text, items);
    renderMatchList(items);
    renderReplacement(text, built.regex, replacement);
    host.reportHeight();
  }

  /* ---- 事件 ---- */

  patternEl.addEventListener('input', render);
  textEl.addEventListener('input', render);
  replacementEl.addEventListener('input', render);
  for (const input of flagInputs) input.addEventListener('change', render);

  patternEl.addEventListener('paste', (event) => {
    const raw = event.clipboardData?.getData('text') ?? '';
    const parsed = parseSlashForm(raw);
    if (!parsed) return;
    event.preventDefault();
    patternEl.value = parsed.source;
    applyFlags(parsed.flags);
    render();
  });

  saveBtn.addEventListener('click', () => {
    const pattern = patternEl.value;
    if (!pattern || !storageAllowed) return;
    const flags = readFlags();
    const list = loadPresets().filter((item) => !(item.pattern === pattern && item.flags === flags));
    list.unshift({ pattern, flags });
    storePresets(list);
    renderSaved();
    host.reportHeight();
  });

  host.start();
  renderSaved();
  render();
}
