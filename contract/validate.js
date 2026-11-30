// @ts-check
/**
 * 插件清单校验器（内核装载前使用）。
 *
 * 与 manifest.schema.json 的分工：
 *   - 服务端注册接口用 schema（Fastify + ajv）做第一道校验；
 *   - 内核装载前用本文件做第二道校验。
 * 两处都校验，不允许只做一处（ARCHITECTURE §7.1 / 课程 C7）。
 * 两份实现必须语义一致，由 tests/contract.test.js 同时覆盖。
 */
import { PERMISSION_LIST, LIMITS } from './messages.js';
import { checkSupport } from './version.js';

/** @typedef {{ field: string, message: string }} Issue */

/**
 * @typedef {object} PluginManifest
 * @property {string} id
 * @property {string} name
 * @property {string} version
 * @property {number} protocolVersion
 * @property {string} entry
 * @property {string[]} permissions
 * @property {string[]} [capabilities]
 * @property {string} [description]
 */

/** @typedef {{ ok: true, manifest: PluginManifest }} OkResult */
/** @typedef {{ ok: false, code: string, details: Issue[] }} FailResult */

const ID_RE = /^[a-z][a-z0-9-]{2,31}$/;
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const ENTRY_RE = /^\/plugins\/[\w./-]*\/$/;
const CAPABILITY_RE = /^[a-z][a-z0-9-]{1,23}$/;

const REQUIRED = ['id', 'name', 'version', 'protocolVersion', 'entry', 'permissions'];
const OPTIONAL = ['capabilities', 'description'];
const ALLOWED = new Set([...REQUIRED, ...OPTIONAL]);

/**
 * @param {Issue[]} details
 * @returns {FailResult}
 */
function fail(details) {
  return { ok: false, code: 'MANIFEST_INVALID', details };
}

/**
 * @param {unknown} value
 * @returns {value is string}
 */
function isString(value) {
  return typeof value === 'string';
}

/**
 * @param {unknown} value
 * @returns {value is string[]}
 */
function isStringArray(value) {
  return Array.isArray(value) && value.every(isString);
}

/**
 * 按 ARCHITECTURE §7.2 的七步顺序校验，返回全部字段级问题。
 * 不判定协议版本是否受支持——那是 version.js 的职责（ADR 0001）。
 *
 * @param {unknown} input 已解析的对象，或待解析的 JSON 字符串
 * @returns {OkResult | FailResult}
 */
export function validateManifest(input) {
  // ── 1. JSON 可解析 ────────────────────────────────
  let raw = input;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      return fail([{ field: '$', message: `JSON 无法解析：${reason}` }]);
    }
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return fail([{ field: '$', message: 'manifest 必须是 JSON 对象' }]);
  }

  const m = /** @type {Record<string, unknown>} */ (raw);
  /** @type {Issue[]} */
  const issues = [];

  // ── 2. 必填齐全，且不允许未声明字段 ────────────────
  for (const key of REQUIRED) {
    if (!(key in m)) issues.push({ field: key, message: '缺少必填字段' });
  }
  for (const key of Object.keys(m)) {
    if (!ALLOWED.has(key)) issues.push({ field: key, message: '不允许的字段' });
  }

  // ── 3. 类型与长度 ────────────────────────────────
  if ('id' in m && !isString(m.id)) {
    issues.push({ field: 'id', message: '必须是字符串' });
  }
  if ('name' in m) {
    if (!isString(m.name)) issues.push({ field: 'name', message: '必须是字符串' });
    else if (m.name.length < 1 || m.name.length > 24) {
      issues.push({ field: 'name', message: '长度必须为 1-24 字符' });
    }
  }
  if ('version' in m && !isString(m.version)) {
    issues.push({ field: 'version', message: '必须是字符串' });
  }
  if ('entry' in m && !isString(m.entry)) {
    issues.push({ field: 'entry', message: '必须是字符串' });
  }
  if ('protocolVersion' in m) {
    const pv = m.protocolVersion;
    if (typeof pv !== 'number' || !Number.isInteger(pv)) {
      issues.push({ field: 'protocolVersion', message: '必须是整数' });
    } else if (pv < 1) {
      issues.push({ field: 'protocolVersion', message: '必须 >= 1' });
    }
  }
  if ('permissions' in m && !isStringArray(m.permissions)) {
    issues.push({ field: 'permissions', message: '必须是字符串数组' });
  }
  if ('capabilities' in m && !isStringArray(m.capabilities)) {
    issues.push({ field: 'capabilities', message: '必须是字符串数组' });
  }
  if ('description' in m) {
    if (!isString(m.description)) issues.push({ field: 'description', message: '必须是字符串' });
    else if (m.description.length > LIMITS.MAX_DESCRIPTION) {
      issues.push({ field: 'description', message: `不得超过 ${LIMITS.MAX_DESCRIPTION} 字符` });
    }
  }

  // ── 4. id 正则 ───────────────────────────────────
  if (isString(m.id) && !ID_RE.test(m.id)) {
    issues.push({ field: 'id', message: '必须匹配 ^[a-z][a-z0-9-]{2,31}$' });
  }

  // ── 5. entry 路径白名单 ───────────────────────────
  if (isString(m.entry)) {
    if (!ENTRY_RE.test(m.entry)) {
      issues.push({ field: 'entry', message: '必须以 /plugins/ 开头、以 / 结尾' });
    }
    if (m.entry.includes('..')) {
      issues.push({ field: 'entry', message: '不得包含 ..' });
    }
  }

  // ── 6. permissions 枚举与去重 ─────────────────────
  if (isStringArray(m.permissions)) {
    const unknown = m.permissions.filter((p) => !PERMISSION_LIST.includes(p));
    if (unknown.length > 0) {
      issues.push({
        field: 'permissions',
        message: `未定义的权限：${unknown.join(', ')}；可选值 ${PERMISSION_LIST.join(' / ')}`,
      });
    }
    if (new Set(m.permissions).size !== m.permissions.length) {
      issues.push({ field: 'permissions', message: '不得重复' });
    }
  }

  // ── 6'. capabilities 标签格式 ─────────────────────
  if (isStringArray(m.capabilities)) {
    const bad = m.capabilities.filter((c) => !CAPABILITY_RE.test(c));
    if (bad.length > 0) {
      issues.push({ field: 'capabilities', message: `标签格式非法：${bad.join(', ')}` });
    }
    if (new Set(m.capabilities).size !== m.capabilities.length) {
      issues.push({ field: 'capabilities', message: '不得重复' });
    }
  }

  // ── 补充：version 语义化形状（承接 §7.2 第 3 步） ──
  if (isString(m.version) && !SEMVER_RE.test(m.version)) {
    issues.push({ field: 'version', message: '必须为 MAJOR.MINOR.PATCH，且不允许前导零' });
  }

  if (issues.length > 0) return fail(issues);

  /** @type {PluginManifest} */
  const manifest = {
    id: /** @type {string} */ (m.id),
    name: /** @type {string} */ (m.name),
    version: /** @type {string} */ (m.version),
    protocolVersion: /** @type {number} */ (m.protocolVersion),
    entry: /** @type {string} */ (m.entry),
    permissions: /** @type {string[]} */ (m.permissions),
  };
  if (isStringArray(m.capabilities)) manifest.capabilities = m.capabilities;
  if (isString(m.description)) manifest.description = m.description;

  return { ok: true, manifest };
}

/**
 * 注册 / 装载两处都该调用的组合校验：形状通过后立刻判定协议支持。
 * 顺序不能颠倒——形状没通过时 protocolVersion 可能根本不存在。
 *
 * @param {unknown} input
 * @returns {OkResult | FailResult}
 */
export function validateRegisteredManifest(input) {
  const shape = validateManifest(input);
  if (!shape.ok) return shape;

  const support = checkSupport(shape.manifest.protocolVersion);
  if (!support.ok) {
    return { ok: false, code: support.code, details: support.details };
  }
  return shape;
}
