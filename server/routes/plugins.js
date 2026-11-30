// @ts-check
/**
 * 插件注册与管理路由（ARCHITECTURE §6.2 / api-contract.md §3）
 *
 * 校验分三层执行，不允许只做一处：
 *   1. 路由层：Fastify + ajv 用 contract/manifest.schema.json 校验形状
 *   2. 业务层：唯一性、状态迁移合法性
 *   3. 协议层：version.js 判定 protocolVersion
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { PLUGINS_FILE, EVENTS_FILE, readData } from '../store/read.js';
import { writeData, appendEvent } from '../store/write.js';
import { validateManifest } from '../../contract/validate.js';
import { checkSupport } from '../../contract/version.js';
import { EVENTS, PLUGIN_STATES } from '../../contract/messages.js';

const MANIFEST_SCHEMA = JSON.parse(
  await readFile(fileURLToPath(new URL('../../contract/manifest.schema.json', import.meta.url)), 'utf8'),
);

const ID_PARAMS = {
  type: 'object',
  required: ['id'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', pattern: '^[a-z][a-z0-9-]{2,31}$' },
  },
};

/** §5.2：只有这些状态允许被启用 */
const ENABLABLE = new Set(['validated', 'disabled', 'enabled']);
/** §5.2：只有这些状态允许被禁用 */
const DISABLABLE = new Set(['enabled', 'disabled']);

/**
 * @param {import('fastify').FastifyReply} reply
 * @param {import('fastify').FastifyRequest} request
 * @param {number} status
 * @param {string} code
 * @param {string} message
 * @param {Array<{ field: string, message: string }>} [details]
 */
function fail(reply, request, status, code, message, details) {
  /** @type {Record<string, unknown>} */
  const body = { code, message, requestId: request.id };
  if (details && details.length > 0) body.details = details;
  return reply.code(status).send(body);
}

/**
 * @param {string} type
 * @param {string | null} pluginId
 * @param {'info' | 'warn' | 'error'} [level]
 * @param {Record<string, unknown>} [detail]
 */
function makeEvent(type, pluginId, level = 'info', detail = {}) {
  return { id: randomUUID(), type, pluginId, level, detail, at: new Date().toISOString() };
}

/** @type {import('fastify').FastifyPluginAsync} */
export default async function pluginsRoutes(app) {
  /* ── 列表 ───────────────────────────────────── */
  app.get(
    '/plugins',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            state: { type: 'string', enum: PLUGIN_STATES },
            enabled: { type: 'boolean' },
            page: { type: 'integer', minimum: 1, default: 1 },
            pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
          },
        },
      },
    },
    async (request) => {
      const query = /** @type {{ state?: string, enabled?: boolean, page?: number, pageSize?: number }} */ (
        request.query
      );
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 20;

      const db = await readData(PLUGINS_FILE);
      let items = db.items;
      if (query.state) items = items.filter((p) => p.state === query.state);
      if (query.enabled !== undefined) items = items.filter((p) => p.enabled === query.enabled);

      const total = items.length;
      const start = (page - 1) * pageSize;
      return { items: items.slice(start, start + pageSize), page, pageSize, total };
    },
  );

  /* ── 详情 ───────────────────────────────────── */
  app.get('/plugins/:id', { schema: { params: ID_PARAMS } }, async (request, reply) => {
    const { id } = /** @type {{ id: string }} */ (request.params);
    const db = await readData(PLUGINS_FILE);
    const record = db.items.find((p) => p.id === id);
    if (!record) return fail(reply, request, 404, 'PLUGIN_NOT_FOUND', `插件 ${id} 不存在`);
    return record;
  });

  /* ── 注册 ───────────────────────────────────── */
  app.post(
    '/plugins',
    {
      config: { errorCode: 'MANIFEST_INVALID' },
      schema: { body: MANIFEST_SCHEMA },
    },
    async (request, reply) => {
      const body = /** @type {unknown} */ (request.body);

      // 第二道：与内核共用同一份语义（schema 与 validate.js 必须一致）
      const shape = validateManifest(body);
      if (!shape.ok) {
        return fail(reply, request, 400, 'MANIFEST_INVALID', '插件清单未通过校验', shape.details);
      }

      const db = await readData(PLUGINS_FILE);
      if (db.items.some((p) => p.id === shape.manifest.id)) {
        return fail(reply, request, 409, 'PLUGIN_ID_CONFLICT', `插件 ${shape.manifest.id} 已存在`);
      }

      const support = checkSupport(shape.manifest.protocolVersion);
      if (!support.ok) {
        return fail(reply, request, 409, 'PROTOCOL_MISMATCH', '协议版本不兼容', support.details);
      }

      const record = {
        id: shape.manifest.id,
        manifest: shape.manifest,
        state: 'validated',
        enabled: false,
        registeredAt: new Date().toISOString(),
        lastLoadedAt: null,
        failCount: 0,
      };

      await writeData(PLUGINS_FILE, { items: [...db.items, record] });
      await appendEvent(EVENTS_FILE, makeEvent(EVENTS.REGISTERED, record.id, 'info'));

      reply.header('location', `/api/plugins/${record.id}`);
      return reply.code(201).send(record);
    },
  );

  /* ── 启用 / 禁用 ────────────────────────────── */
  app.patch(
    '/plugins/:id',
    {
      schema: {
        params: ID_PARAMS,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['enabled'],
          properties: { enabled: { type: 'boolean' } },
        },
      },
    },
    async (request, reply) => {
      const { id } = /** @type {{ id: string }} */ (request.params);
      const { enabled } = /** @type {{ enabled: boolean }} */ (request.body);

      const db = await readData(PLUGINS_FILE);
      const record = db.items.find((p) => p.id === id);
      if (!record) return fail(reply, request, 404, 'PLUGIN_NOT_FOUND', `插件 ${id} 不存在`);

      const allowed = enabled ? ENABLABLE : DISABLABLE;
      if (!allowed.has(record.state)) {
        return fail(reply, request, 409, 'STATE_CONFLICT', `状态 ${record.state} 不允许${enabled ? '启用' : '禁用'}`);
      }

      if (enabled && record.state !== 'enabled') {
        // §5.2：disabled → enabled 仍需协议主版本匹配
        const support = checkSupport(record.manifest.protocolVersion);
        if (!support.ok) {
          record.state = 'error';
          record.enabled = false;
          await writeData(PLUGINS_FILE, { items: db.items });
          await appendEvent(
            EVENTS_FILE,
            makeEvent(EVENTS.PROTOCOL_MISMATCH, record.id, 'error', support.details[0]),
          );
          return fail(reply, request, 409, 'PROTOCOL_MISMATCH', '协议版本不兼容', support.details);
        }
        record.state = 'enabled';
        record.enabled = true;
        await writeData(PLUGINS_FILE, { items: db.items });
        await appendEvent(EVENTS_FILE, makeEvent(EVENTS.ENABLED, record.id, 'info'));
      } else if (!enabled && record.state !== 'disabled') {
        record.state = 'disabled';
        record.enabled = false;
        await writeData(PLUGINS_FILE, { items: db.items });
        await appendEvent(EVENTS_FILE, makeEvent(EVENTS.DISABLED, record.id, 'info'));
      }

      return record;
    },
  );

  /* ── 移除 ───────────────────────────────────── */
  app.delete('/plugins/:id', { schema: { params: ID_PARAMS } }, async (request, reply) => {
    const { id } = /** @type {{ id: string }} */ (request.params);
    const db = await readData(PLUGINS_FILE);
    const record = db.items.find((p) => p.id === id);
    if (!record) return fail(reply, request, 404, 'PLUGIN_NOT_FOUND', `插件 ${id} 不存在`);

    if (record.state === 'enabled') {
      return fail(reply, request, 409, 'STATE_CONFLICT', '插件正在启用中，请先禁用');
    }

    await writeData(PLUGINS_FILE, { items: db.items.filter((p) => p.id !== id) });
    await appendEvent(EVENTS_FILE, makeEvent(EVENTS.REMOVED, id, 'info'));
    return reply.code(204).send();
  });

  /* ── 原始清单（内核装载前必须重新拉取，不缓存） ── */
  app.get('/plugins/:id/manifest', { schema: { params: ID_PARAMS } }, async (request, reply) => {
    const { id } = /** @type {{ id: string }} */ (request.params);
    const db = await readData(PLUGINS_FILE);
    const record = db.items.find((p) => p.id === id);
    if (!record) return fail(reply, request, 404, 'PLUGIN_NOT_FOUND', `插件 ${id} 不存在`);

    reply.header('cache-control', 'no-store');
    return record.manifest;
  });
}
