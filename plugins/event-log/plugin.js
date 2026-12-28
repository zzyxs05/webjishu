// @ts-check
/**
 * 插件事件台
 *
 * 这个插件的存在意义：把 plugin:request → 内核代理 → 服务端 → shell:response
 * 这条链路真正跑起来。在此之前，代理代码没有任何调用方，等于没验证过。
 *
 * 依赖规则（ARCHITECTURE §4.2）：只能 import contract/，不得 import 内核代码。
 */

import { createHost } from '../../contract/runtime.js';

/**
 * @param {string} iso
 * @returns {string}
 */
export function formatTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/* ══════════════ 宿主层 ══════════════ */

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  boot();
}

function boot() {
  /** @param {string} id @returns {HTMLElement} */
  const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

  const app = $('app');
  const listEl = $('list');
  const emptyEl = $('empty');
  const metaEl = $('meta');
  const errorEl = $('error');
  const badgeEl = $('path-badge');
  const autoEl = /** @type {HTMLInputElement} */ ($('auto'));
  const refreshBtn = /** @type {HTMLButtonElement} */ ($('refresh'));

  let busy = false;
  let initialized = false;
  let canRead = false;
  let timer = 0;

  const host = createHost({
    root: app,
    onInit: (payload) => {
      initialized = true;
      canRead = (payload.permissions ?? []).includes('read:api');
      setBadge();
      if (!canRead) {
        showError('内核未授予 read:api，无法读取事件。');
        return;
      }
      // 初始请求等权限确认后再发，避免 shell:init 到达前误报"未授予"
      showError('');
      void load();
    },
    onTeardown: () => window.clearInterval(timer),
  });

  const embedded = host.embedded;

  /* ---- 视图 ---- */

  /** @param {string} text */
  function showError(text) {
    errorEl.hidden = !text;
    errorEl.textContent = text;
  }

  function setBadge() {
    if (!embedded) {
      badgeEl.textContent = '直连（独立运行）';
      badgeEl.className = 'badge off';
      return;
    }
    if (!initialized) {
      badgeEl.textContent = '检测中';
      badgeEl.className = 'badge off';
      return;
    }
    if (!canRead) {
      badgeEl.textContent = '未授予 read:api';
      badgeEl.className = 'badge bad';
      return;
    }
    badgeEl.textContent = '经内核代理';
    badgeEl.className = 'badge';
  }

  /** @param {Array<{ at: string, type: string, pluginId: string | null, level: string }>} items */
  function renderList(items) {
    listEl.replaceChildren(
      ...items.map((item) => {
        const li = document.createElement('li');
        li.className = `ev ev-${String(item.level)}`;

        const time = document.createElement('span');
        time.className = 'ev-time';
        time.textContent = formatTime(item.at);

        const type = document.createElement('span');
        type.className = 'ev-type';
        type.textContent = String(item.type);

        const pid = document.createElement('span');
        pid.className = 'ev-pid';
        pid.textContent = item.pluginId ? String(item.pluginId) : '—';

        li.append(time, type, pid);
        return li;
      }),
    );
    emptyEl.hidden = items.length > 0;
  }

  async function load() {
    if (busy) return;
    if (embedded && !canRead) {
      showError('未授予 read:api，无法读取事件。');
      return;
    }

    busy = true;
    refreshBtn.disabled = true;
    try {
      const data = await host.request('/api/events?limit=30');
      const items = Array.isArray(data?.items) ? data.items : [];
      renderList(items);

      const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      metaEl.textContent = `共 ${data?.total ?? items.length} 条 · 更新于 ${time}${
        host.lastRequestId ? ` · requestId ${host.lastRequestId}` : ''
      }`;
      showError('');
      host.reportHeight();
    } catch (err) {
      showError(err instanceof Error ? err.message : '请求失败');
    } finally {
      busy = false;
      refreshBtn.disabled = false;
    }
  }

  /* ---- 事件 ---- */

  refreshBtn.addEventListener('click', () => void load());

  // 只有一个定时器：开关只决定它跑不跑。原先是"启动挂一个 + 勾选再挂一个"，
  // 勾上自动刷新之后两个定时器同时调 load()，busy 标志把它们变成了交替触发。
  function startAuto() {
    window.clearInterval(timer);
    if (!autoEl.checked) return;
    timer = window.setInterval(() => void load(), 3000);
  }
  autoEl.addEventListener('change', startAuto);

  /* ---- 启动 ---- */

  host.start();
  setBadge();
  // 独立打开时不会收到 shell:init，直接走直连请求
  if (!embedded) void load();
  startAuto();
}
