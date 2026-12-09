// @ts-check
/**
 * 插件业务规则（第六章 P39/P41 的 Service 层）。
 *
 * 这一层不 import fastify，不碰 request / reply，不设状态码。
 * 输入是业务对象，输出是业务对象，错误是 AppError。
 * 好处是它能脱离 HTTP 直接测试——tests/service.test.js 就是这么用的。
 *
 * 分工：
 *   Route    Method / URL / Schema / 状态码
 *   Handler  把 request 拆成业务参数，把结果交给 reply
 *   Service  状态机、唯一性、协议判定、事件记录     ← 本文件
 *   Store    读缓存、原子写、串行队列（Repository 角色）
 */
import { AppError } from '../errors.js';
import { makeEvent } from '../http.js';
import { EVENTS_FILE, PLUGINS_FILE, readData } from '../store/read.js';
import { appendEvent, updateData } from '../store/write.js';
import { EVENTS } from '../../contract/messages.js';
import { validateManifest } from '../../contract/validate.js';
import { checkSupport } from '../../contract/version.js';

/** §5.2：只有这些状态允许被启用 */
const ENABLABLE = new Set(['validated', 'disabled', 'enabled']);
/** §5.2：只有这些状态允许被禁用 */
const DISABLABLE = new Set(['enabled', 'disabled']);

/**
 * @typedef {object} PluginRecord
 * @property {string} id
 * @property {import('../../contract/validate.js').PluginManifest} manifest
 * @property {string} state
 * @property {string} registeredAt
 * @property {string | null} lastLoadedAt
 * @property {number} failCount
 */

/**
 * `enabled` 不入库，恒由 state 派生（api-contract §1）。
 * 两个字段各存一份就必须保证永远同步，而人总会漏。
 * @param {PluginRecord} record
 */
export function toView(record) {
  return { ...record, enabled: record.state === 'enabled' };
}

/**
 * @param {string} id
 * @param {import('../../contract/validate.js').PluginManifest} manifest
 * @returns {PluginRecord}
 */
function newRecord(id, manifest) {
  return {
    id,
    manifest,
    state: 'validated',
    registeredAt: new Date().toISOString(),
    lastLoadedAt: null,
    failCount: 0,
  };
}

/**
 * @param {string} id
 * @param {PluginRecord | undefined} record
 * @returns {PluginRecord}
 */
function mustFind(id, record) {
  if (!record) throw new AppError('PLUGIN_NOT_FOUND', `插件 ${id} 不存在`);
  return record;
}

/**
 * @param {{ state?: string, enabled?: boolean, page: number, pageSize: number }} query
 */
export async function listPlugins({ state, enabled, page, pageSize }) {
  const db = await readData(PLUGINS_FILE);
  let items = db.items.map(toView);
  if (state) items = items.filter((p) => p.state === state);
  if (enabled !== undefined) items = items.filter((p) => p.enabled === enabled);

  const total = items.length;
  const start = (page - 1) * pageSize;
  return { items: items.slice(start, start + pageSize), page, pageSize, total };
}

/** @param {string} id */
export async function getPlugin(id) {
  const db = await readData(PLUGINS_FILE);
  return toView(mustFind(id, db.items.find((p) => p.id === id)));
}

/** @param {string} id */
export async function getManifest(id) {
  const db = await readData(PLUGINS_FILE);
  return mustFind(id, db.items.find((p) => p.id === id)).manifest;
}

/**
 * 注册插件。形状、唯一性、协议三层依次判定，顺序不能颠倒。
 * @param {unknown} body 路由 schema 已经过了一遍，这里是第二道
 * @returns {Promise<PluginRecord>}
 */
export async function registerPlugin(body) {
  const shape = validateManifest(body);
  if (!shape.ok) throw new AppError('MANIFEST_INVALID', '插件清单未通过校验', shape.details);

  const { id, protocolVersion } = shape.manifest;
  const support = checkSupport(protocolVersion);
  if (!support.ok) throw new AppError('PROTOCOL_MISMATCH', '协议版本不兼容', support.details);

  // 唯一性检查与落盘必须原子：分两步做的话，两个同 id 的注册请求能双双通过检查
  const created = await updateData(PLUGINS_FILE, (items) => {
    if (items.some((p) => p.id === id)) return null;
    const record = newRecord(id, shape.manifest);
    items.push(record);
    return record;
  });

  if (created === null) throw new AppError('PLUGIN_ID_CONFLICT', `插件 ${id} 已存在`);

  await appendEvent(EVENTS_FILE, makeEvent(EVENTS.REGISTERED, id, 'info'));
  return toView(created);
}

/**
 * 启用 / 禁用。幂等：重复设置同一值不报错，也不重复记事件。
 * @param {string} id
 * @param {boolean} enabled
 * @returns {Promise<PluginRecord>}
 */
export async function setEnabled(id, enabled) {
  /** 状态真的变了才记事件，幂等的重复请求不该产生噪声 */
  let changed = false;
  /** @type {string | null} */
  let mismatch = null;

  const updated = await updateData(PLUGINS_FILE, (items) => {
    const record = mustFind(id, items.find((p) => p.id === id));

    const target = enabled ? 'enabled' : 'disabled';
    if (record.state === target) return record; // 幂等

    if (!(enabled ? ENABLABLE : DISABLABLE).has(record.state)) {
      throw new AppError('STATE_CONFLICT', `状态 ${record.state} 不允许${enabled ? '启用' : '禁用'}`);
    }

    if (enabled) {
      // §5.2：disabled → enabled 仍需协议主版本匹配
      const support = checkSupport(record.manifest.protocolVersion);
      if (!support.ok) {
        record.state = 'error';
        mismatch = support.details[0]?.message ?? '协议版本不兼容';
        return record; // 要落盘：状态确实变成 error 了
      }
    }

    record.state = target;
    changed = true;
    return record;
  });

  if (mismatch !== null) {
    await appendEvent(
      EVENTS_FILE,
      makeEvent(EVENTS.PROTOCOL_MISMATCH, id, 'error', { message: mismatch }),
    );
    throw new AppError('PROTOCOL_MISMATCH', '协议版本不兼容');
  }

  if (changed) {
    await appendEvent(EVENTS_FILE, makeEvent(enabled ? EVENTS.ENABLED : EVENTS.DISABLED, id, 'info'));
  }
  return toView(/** @type {PluginRecord} */ (updated));
}

/**
 * 移除插件。启用中的必须先禁用。
 * @param {string} id
 */
export async function removePlugin(id) {
  const removed = await updateData(PLUGINS_FILE, (items) => {
    const index = items.findIndex((p) => p.id === id);
    if (index < 0) return null;
    if (items[index].state === 'enabled') {
      throw new AppError('STATE_CONFLICT', '插件正在启用中，请先禁用');
    }
    items.splice(index, 1);
    return true;
  });

  if (removed === null) throw new AppError('PLUGIN_NOT_FOUND', `插件 ${id} 不存在`);

  await appendEvent(EVENTS_FILE, makeEvent(EVENTS.REMOVED, id, 'info'));
}
