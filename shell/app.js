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

/** @type {{ bridge: { teardown: () => void } } | null} */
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

/* ── 健康 ─────────────────────────────────────── */

async function refreshHealth() {
  try {
    const res = await fetch('/api/health', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await res.json();
  } catch {
    setOffline();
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

/* ── 插件列表 ─────────────────────────────────── */

/** @param {import('./core/registry.js').PluginRow[]} list */
function renderPlugins(list) {
  itemButtons.clear();

  els.list.replaceChildren(
    ...list.map((row) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = row.enabled ? 'plugin-btn' : 'plugin-btn is-off';
      btn.setAttribute('aria-current', 'false');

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
        btn.title = row.enabled ? row.id : `${row.id} · 点击启用`;
        btn.addEventListener('click', () => void activate(row));
      }

      btn.append(name, ver);
      li.append(btn);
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
  if (row.state === 'error') return;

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

  activeId = row.id;
  markSelected(row.id);
  hidePlaceholder();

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

  if (active) {
    active.bridge.teardown();
    active = null;
  }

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
window.addEventListener('beforeunload', () => active?.bridge.teardown());

let initiallyCollapsed = false;
try {
  initiallyCollapsed = localStorage.getItem(COLLAPSE_KEY) === '1';
} catch {
  /* 忽略 */
}
applyCollapsed(initiallyCollapsed);

void refresh();
void refreshHealth();
