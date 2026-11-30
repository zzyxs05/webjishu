// @ts-check
/**
 * 清单拉取与校验（ARCHITECTURE §4.4 第 1–3 步）。
 *
 * 内核不信任服务端返回的清单：即便它来自我们自己的接口，
 * 装载前仍要过一遍 validate.js 与版本判定（§8.1）。
 */
import { validateRegisteredManifest } from '/contract/validate.js';

/**
 * @typedef {object} PluginRow
 * @property {string} id
 * @property {string} name
 * @property {string} version
 * @property {string} state  enabled / disabled / validated / error
 * @property {boolean} enabled
 */

/**
 * 列出全部插件（含未启用的）。未启用的也会出现在侧栏，点击时才启用。
 * @returns {Promise<PluginRow[]>}
 */
export async function fetchPlugins() {
  const res = await fetch('/api/plugins?pageSize=100', {
    headers: { accept: 'application/json' },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`拉取插件列表失败：HTTP ${res.status}`);

  const data = await res.json();
  const items = Array.isArray(data.items) ? data.items : [];

  return items.map((item) => ({
    id: String(item.id),
    name: String(item.manifest?.name ?? item.id),
    version: String(item.manifest?.version ?? '—'),
    state: String(item.state ?? 'registered'),
    enabled: Boolean(item.enabled),
  }));
}

/**
 * 装载前重新拉取原始清单并校验，不复用列表里的副本。
 * @param {string} id
 * @returns {Promise<{ ok: true, manifest: any } | { ok: false, reason: string }>}
 */
export async function loadManifest(id) {
  try {
    const res = await fetch(`/api/plugins/${encodeURIComponent(id)}/manifest`, { cache: 'no-store' });
    if (!res.ok) return { ok: false, reason: `清单请求失败：HTTP ${res.status}` };

    const check = validateRegisteredManifest(await res.json());
    if (!check.ok) {
      const first = check.details?.[0];
      return { ok: false, reason: `${check.code}${first ? `：${first.field} ${first.message}` : ''}` };
    }
    return { ok: true, manifest: check.manifest };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : '未知错误' };
  }
}
