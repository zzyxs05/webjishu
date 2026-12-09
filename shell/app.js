// @ts-check
/**
 * 内核装配：拉清单 → 渲染 → 装载 → 桥接。
 * 内核不得包含任何具体业务功能（§4.1 L0）。
 */
import { fetchPlugins, loadManifest } from './core/registry.js';
import { mount } from './core/loader.js';

/** @param {string} id @returns {HTMLElement} */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

const els = {
  layout: $('layout'),
  list: $('plugin-list'),
  stage: $('stage'),
  placeholder: $('placeholder'),
  phText: $('ph-text'),
  phHint: $('ph-hint'),
  conn: $('conn'),
  connText: $('conn-text'),
  statusEvent: $('status-event'),
  reload: /** @type {HTMLButtonElement} */ ($('reload-btn')),
  sideToggle: /** @type {HTMLButtonElement} */ ($('side-toggle')),
};

/** @type {{ bridge: { teardown: () => Promise<void> } } | null} */
let active = null;
/** @type {string | null} */
let activeId = null;
/** @type {Map<string, HTMLButtonElement>} */
const itemButtons = new Map();

const COLLAPSE_KEY = 'workbench.side.collapsed';

/* ── 顶栏状态 ─────────────────────────────────── */

/** @param {number} count */
function setConnCount(count) {
  els.conn.dataset.state = count > 0 ? 'ok' : 'idle';
  els.connText.textContent = `已连接插件：${count}`;
}

function setOffline() {
  els.conn.dataset.state = 'bad';
  els.connText.textContent = '服务不可达';
}

/* ── 侧栏收放 ─────────────────────────────────── */

/** @param {boolean} collapsed */
function applyCollapsed(collapsed) {
  els.layout.classList.toggle('is-collapsed', collapsed);
  els.sideToggle.setAttribute('aria-expanded', String(!collapsed));
  // 箭头方向由 CSS 旋转负责，这里不改按钮内容（会抹掉 svg）
  els.sideToggle.title = collapsed ? '展开侧栏' : '收起侧栏';
  try {
    localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0');
  } catch {
    /* 隐私模式禁写，忽略即可 */
  }
}

/* ── 画布占位 ─────────────────────────────────── */

/**
 * @param {string} text
 * @param {{ hint?: string, error?: boolean }} [options]
 */
function showPlaceholder(text, options = {}) {
  els.phText.textContent = text;
  els.phHint.textContent = options.hint ?? '';
  els.phHint.hidden = !options.hint;
  els.placeholder.classList.toggle('is-error', Boolean(options.error));
  els.placeholder.hidden = false;
}

function hidePlaceholder() {
  els.placeholder.hidden = true;
}

function removeFrame() {
  const frame = els.stage.querySelector('iframe.stage-frame');
  if (frame) frame.remove();
}

/* ── 选中态 ───────────────────────────────────── */

/** @param {string | null} id */
function markSelected(id) {
  for (const [pluginId, button] of itemButtons) {
    button.setAttribute('aria-current', String(pluginId === id));
  }
}

/* ── 事件（只留最新一条在底栏） ────────────────── */

async function refreshEvents() {
  try {
    const res = await fetch('/api/events?limit=1', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    const latest = Array.isArray(data.items) ? data.items[0] : null;
    if (!latest) {
      els.statusEvent.textContent = '暂无事件';
      return;
    }
    const time = new Date(latest.at).toLocaleTimeString('zh-CN', { hour12: false });
    els.statusEvent.textContent = `${time}  ${latest.type}`;
  } catch {
    /* 底栏失败不影响主流程 */
  }
}

/* ── 排序偏好（纯前端，不进服务端） ───────────── */

const ORDER_KEY = 'workbench.plugin.order';

/** @type {string[]} */
let order = loadOrder();
/** @type {import('./core/registry.js').PluginRow[]} */
let lastList = [];
/** @type {string | null} */
let draggingId = null;
/** @type {{ id: string, after: boolean } | null} */
let dropTarget = null;
/** 拖拽结束后浏览器仍可能补发 click，用它挡掉 */
let suppressClickUntil = 0;
/** 切换插件的整个过程是异步的，期间再点别的会把两个装载叠在一起 */
let switching = false;

/** @returns {string[]} */
function loadOrder() {
  try {
    const raw = localStorage.getItem(ORDER_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function saveOrder() {
  try {
    localStorage.setItem(ORDER_KEY, JSON.stringify(order));
  } catch {
    /* 隐私模式禁写，忽略 */
  }
}

/**
 * 按偏好排序；不在偏好里的（新装的插件）保持注册顺序排在最后。
 * @param {import('./core/registry.js').PluginRow[]} list
 */
function sortByOrder(list) {
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...list].sort((a, b) => {
    const ra = rank.has(a.id) ? /** @type {number} */ (rank.get(a.id)) : Number.MAX_SAFE_INTEGER;
    const rb = rank.has(b.id) ? /** @type {number} */ (rank.get(b.id)) : Number.MAX_SAFE_INTEGER;
    return ra - rb;
  });
}

function clearDropMarks() {
  for (const item of els.list.querySelectorAll('.plugin-item')) {
    item.classList.remove('drop-before', 'drop-after');
  }
  dropTarget = null;
}

/**
 * @param {string} fromId
 * @param {string} toId
 * @param {boolean} after
 */
function movePlugin(fromId, toId, after) {
  if (fromId === toId) return;
  const ids = [...itemButtons.keys()];
  const from = ids.indexOf(fromId);
  if (from < 0) return;
  ids.splice(from, 1);
  const to = ids.indexOf(toId);
  if (to < 0) return;
  ids.splice(after ? to + 1 : to, 0, fromId);

  order = ids;
  saveOrder();
  renderPlugins(lastList);
  itemButtons.get(fromId)?.focus();
}

/**
 * @param {string} id
 * @param {number} delta
 */
function moveBy(id, delta) {
  const ids = [...itemButtons.keys()];
  const index = ids.indexOf(id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= ids.length) return;

  ids.splice(index, 1);
  ids.splice(target, 0, id);
  order = ids;
  saveOrder();
  renderPlugins(lastList);
  itemButtons.get(id)?.focus();
}

/* ── 插件列表 ─────────────────────────────────── */

/** @param {import('./core/registry.js').PluginRow[]} list */
function renderPlugins(list) {
  lastList = list;
  itemButtons.clear();

  els.list.replaceChildren(
    ...sortByOrder(list).map((row) => {
      const li = document.createElement('li');
      li.className = 'plugin-item';
      li.dataset.id = row.id;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = row.enabled ? 'plugin-btn' : 'plugin-btn is-off';
      btn.setAttribute('aria-current', 'false');
      btn.dataset.id = row.id;

      const name = document.createElement('span');
      name.className = 'p-name';
      name.textContent = row.name;

      const ver = document.createElement('span');
      ver.className = 'p-ver';
      ver.textContent = row.state === 'error' ? '异常' : `v${row.version}`;

      if (row.state === 'error') {
        btn.disabled = true;
        btn.title = '该插件处于 error 状态，需先移除后重新注册';
      } else {
        btn.title = row.enabled ? `${row.id} · 可拖动排序` : `${row.id} · 点击启用`;
        btn.addEventListener('click', () => {
          if (Date.now() < suppressClickUntil) return; // 拖拽后误触发的 click
          void activate(row);
        });
        // 键盘替代：Alt + ↑/↓
        btn.addEventListener('keydown', (event) => {
          if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
          event.preventDefault();
          moveBy(row.id, event.key === 'ArrowUp' ? -1 : 1);
        });
      }

      btn.append(name, ver);
      li.append(btn);

      if (row.state !== 'error') {
        li.classList.add('draggable');
        li.draggable = true;

        li.addEventListener('dragstart', (event) => {
          draggingId = row.id;
          suppressClickUntil = Date.now() + 400;
          li.classList.add('dragging');
          event.dataTransfer?.setData('text/plain', row.id);
          if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
        });

        li.addEventListener('dragend', () => {
          li.classList.remove('dragging');
          clearDropMarks();
          draggingId = null;
          suppressClickUntil = Date.now() + 250;
        });

        li.addEventListener('dragover', (event) => {
          if (!draggingId || draggingId === row.id) return;
          event.preventDefault();
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
          const rect = li.getBoundingClientRect();
          const after = event.clientY > rect.top + rect.height / 2;
          clearDropMarks();
          li.classList.add(after ? 'drop-after' : 'drop-before');
          dropTarget = { id: row.id, after };
        });

        li.addEventListener('drop', (event) => {
          event.preventDefault();
          if (!draggingId || !dropTarget) return;
          const from = draggingId;
          const { id, after } = dropTarget;
          clearDropMarks();
          movePlugin(from, id, after);
        });
      }

      itemButtons.set(row.id, btn);
      return li;
    }),
  );

  markSelected(activeId);
  setConnCount(list.filter((row) => row.enabled).length);

  if (list.length === 0) {
    showPlaceholder('还没有可用的插件', {
      hint: '把插件目录放进 plugins/ 后重启服务，它会自动出现在这里',
    });
  } else if (!activeId) {
    showPlaceholder('从左侧选择一个插件');
  }
}

/* ── 装载 ─────────────────────────────────────── */

/** @param {import('./core/registry.js').PluginRow} row */
async function activate(row) {
  if (row.state === 'error' || switching) return;
  switching = true;

  try {
    // 未启用 → 先启用（这一步会出现在 Network 的 PATCH 里）
    if (!row.enabled) {
      const res = await fetch(`/api/plugins/${encodeURIComponent(row.id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showPlaceholder(`启用失败：${err.code ?? res.status}`, { error: true });
        return;
      }
    }

    // 装载前重新拉清单并二次校验，不复用列表里的副本（§4.4 第 3 步）
    const loaded = await loadManifest(row.id);
    if (!loaded.ok) {
      activeId = null;
      markSelected(null);
      removeFrame();
      showPlaceholder(`插件不可用：${loaded.reason}`, { error: true });
      void refresh();
      return;
    }

    // 必须等宽限期走完再换 iframe：立刻摘掉的话，
    // 插件收不到 shell:teardown，500ms 就成了摆设
    if (active) {
      await active.bridge.teardown();
      active = null;
    }

    activeId = row.id;
    markSelected(row.id);
    hidePlaceholder();

    const { bridge } = mount(els.stage, { id: row.id, manifest: loaded.manifest }, {
      onLoaded: () => void refreshEvents(),
      onFailed: (err) => {
        active = null;
        activeId = null;
        markSelected(null);
        removeFrame();
        showPlaceholder(`装载失败：${err.message}`, { error: true });
        void refresh();
      },
      onNotify: (info) => console.info('[notify]', info.level, info.message),
      onRuntimeError: (err) => console.warn('[runtime]', err.message),
    });

    active = { bridge };
    void refresh(); // 让侧栏的启用状态与计数同步
  } finally {
    switching = false;
  }
}

/* ── 刷新与启动 ───────────────────────────────── */

async function refresh() {
  await refreshEvents();
  try {
    renderPlugins(await fetchPlugins());
  } catch (err) {
    setOffline();
    els.list.replaceChildren();
    showPlaceholder(`无法获取插件列表：${err instanceof Error ? err.message : '未知错误'}`, {
      error: true,
    });
  }
}

els.reload.addEventListener('click', () => void refresh());
els.sideToggle.addEventListener('click', () => {
  applyCollapsed(!els.layout.classList.contains('is-collapsed'));
});
window.addEventListener('beforeunload', () => void active?.bridge.teardown());

// 兜底：拖拽被 Esc 取消、源元素被移除、或 drop 没落在列表上时，
// 单项的 dragend 不一定触发，全局再清一次，避免列表卡在灰掉的拖拽态。
document.addEventListener('dragend', () => {
  for (const item of els.list.querySelectorAll('.plugin-item')) {
    item.classList.remove('dragging');
  }
  clearDropMarks();
  draggingId = null;
  suppressClickUntil = Date.now() + 250;
});
window.addEventListener('drop', () => {
  clearDropMarks();
  draggingId = null;
});

let initiallyCollapsed = false;
try {
  initiallyCollapsed = localStorage.getItem(COLLAPSE_KEY) === '1';
} catch {
  /* 忽略 */
}
applyCollapsed(initiallyCollapsed);

void refresh();
