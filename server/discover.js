// @ts-check
/**
 * 插件自动发现（服务启动时执行一次）
 *
 * 为什么需要它：如果不扫描，每加一个插件都得手动 POST 一次注册，
 * 否则它永远不会出现在列表里 —— 那 I1「新增插件不得要求修改内核」
 * 就只剩半句话，实际上还得"改一次调用方的代码或手敲一条命令"。
 *
 * 规则（与契约保持一致）：
 *   - 只认 plugins/<dir>/manifest.json，没有清单的目录一律跳过（I2）
 *   - 已注册的 id 不覆盖：清单原文只读（§5.3）
 *   - 新发现的一律落在 validated，**不自动启用** —— 启用必须是显式动作（§5.2）
 *   - 清单不合法的目录记 manifest.invalid 事件后跳过，不影响其他插件（I3）
 */
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { EVENTS_FILE, PLUGINS_FILE, readData } from './store/read.js';
import { appendEvent, writeData } from './store/write.js';
import { validateRegisteredManifest } from '../contract/validate.js';
import { EVENTS } from '../contract/messages.js';

const PLUGINS_DIR = fileURLToPath(new URL('../plugins/', import.meta.url));

/**
 * @param {string} type
 * @param {string | null} pluginId
 * @param {'info' | 'warn' | 'error'} level
 * @param {Record<string, unknown>} [detail]
 */
function makeEvent(type, pluginId, level, detail = {}) {
  return { id: randomUUID(), type, pluginId, level, detail, at: new Date().toISOString() };
}

/**
 * 扫描 plugins/ 下的清单，把尚未登记的插件写入注册表。
 * @returns {Promise<Array<{ id: string, name: string }>>} 本次新登记的插件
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
  /** @type {Array<{ id: string, name: string }>} */
  const added = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    /** @type {unknown} */
    let raw;
    try {
      raw = JSON.parse(await readFile(join(PLUGINS_DIR, entry.name, 'manifest.json'), 'utf8'));
    } catch {
      continue; // 没有清单 → 不视为插件（I2）
    }

    const check = validateRegisteredManifest(raw);
    if (!check.ok) {
      await appendEvent(
        EVENTS_FILE,
        makeEvent(EVENTS.MANIFEST_INVALID, entry.name, 'error', {
          code: check.code,
          details: check.details.slice(0, 3),
        }),
      );
      continue;
    }

    const { manifest } = check;
    if (known.has(manifest.id)) continue;

    db.items.push({
      id: manifest.id,
      manifest,
      state: 'validated',
      enabled: false,
      registeredAt: new Date().toISOString(),
      lastLoadedAt: null,
      failCount: 0,
    });
    known.add(manifest.id);
    added.push({ id: manifest.id, name: manifest.name });

    await appendEvent(EVENTS_FILE, makeEvent(EVENTS.REGISTERED, manifest.id, 'info', { source: 'discover' }));
  }

  if (added.length > 0) {
    await writeData(PLUGINS_FILE, { items: db.items });
  }
  return added;
}
