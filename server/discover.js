// @ts-check
/**
 * 插件自动发现（服务启动时执行一次）
 *
 * 为什么需要它：如果不扫描，每加一个插件都得手动 POST 一次注册，
 * 否则它永远不会出现在列表里 —— 那 I1「新增插件不得要求修改内核」
 * 就只剩半句话，实际上还得"手敲一条命令"。
 *
 * 规则（与契约保持一致）：
 *   - 只认 plugins/<dir>/manifest.json，没有清单的目录一律跳过（I2）
 *   - 已注册的 id 不覆盖：清单原文只读（§5.3）
 *   - 新发现的一律落在 validated，**不自动启用** —— 启用必须是显式动作（§5.2）
 *   - 清单不合法的目录记事件后跳过，不影响其他插件（I3）
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { EVENTS_FILE, PLUGINS_FILE, readData } from './store/read.js';
import { appendEvent, updateData } from './store/write.js';
import { makeEvent } from './http.js';
import { validateRegisteredManifest } from '../contract/validate.js';
import { EVENTS } from '../contract/messages.js';

const PLUGINS_DIR = fileURLToPath(new URL('../plugins/', import.meta.url));

/**
 * @typedef {object} Discovered
 * @property {string} id
 * @property {string} name
 * @property {import('../contract/validate.js').PluginManifest} manifest
 */

/**
 * 扫描 plugins/ 下的清单，把尚未登记的插件写入注册表。
 * @returns {Promise<Discovered[]>} 本次新登记的插件
 */
export async function discoverPlugins() {
  /** @type {import('node:fs').Dirent[]} */
  let entries;
  try {
    entries = await readdir(PLUGINS_DIR, { withFileTypes: true });
  } catch {
    return []; // plugins/ 不存在不算错误
  }

  const db = await readData(PLUGINS_FILE);
  const known = new Set(db.items.map((p) => p.id));
  /** @type {Discovered[]} */
  const found = [];
  // 早期版本把 enabled 与 state 各存了一份。现在 enabled 是派生值（api-contract §1），
  // 残留字段留在文件里迟早有人直接读 data/plugins.json 被它骗一次，启动时顺手清掉。
  const stale = db.items.filter((item) => 'enabled' in item);
  if (stale.length > 0) {
    await updateData(PLUGINS_FILE, (items) => {
      for (const item of items) delete item.enabled;
      return true;
    });
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    /** @type {unknown} */
    let raw;
    try {
      raw = JSON.parse(await readFile(join(PLUGINS_DIR, entry.name, 'manifest.json'), 'utf8'));
    } catch {
      continue; // 没有清单或 JSON 语法错 → 不视为插件（I2）
    }

    const check = validateRegisteredManifest(raw);
    if (!check.ok) {
      // 形状错与版本不兼容是两种失败，事件类型不能混用：
      // 混用之后按 type 过滤事件就再也分不出"清单写错了"和"内核该升级了"
      const type = check.code === 'PROTOCOL_MISMATCH' ? EVENTS.PROTOCOL_MISMATCH : EVENTS.MANIFEST_INVALID;
      await appendEvent(
        EVENTS_FILE,
        makeEvent(type, entry.name, 'error', { code: check.code, details: check.details.slice(0, 3) }),
      );
      continue;
    }

    if (known.has(check.manifest.id)) continue;
    known.add(check.manifest.id);
    found.push({ id: check.manifest.id, name: check.manifest.name, manifest: check.manifest });
  }

  if (found.length === 0) return found;

  const added = await updateData(PLUGINS_FILE, (items) => {
    /** @type {Discovered[]} */
    const fresh = [];
    for (const plugin of found) {
      // 队列里再确认一次：扫描期间可能有并发注册占了同一个 id
      if (items.some((p) => p.id === plugin.id)) continue;
      items.push({
        id: plugin.id,
        manifest: plugin.manifest,
        state: 'validated',
        registeredAt: new Date().toISOString(),
        lastLoadedAt: null,
        failCount: 0,
      });
      fresh.push(plugin);
    }
    return fresh;
  });

  for (const plugin of added ?? []) {
    await appendEvent(EVENTS_FILE, makeEvent(EVENTS.REGISTERED, plugin.id, 'info', { source: 'discover' }));
  }
  return added ?? [];
}
