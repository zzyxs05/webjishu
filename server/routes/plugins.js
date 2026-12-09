// @ts-check
/**
 * 插件路由（ARCHITECTURE §7 / api-contract.md §3）
 *
 * 这里只做三件事：声明 Method / URL / Schema、把 request 拆成业务参数、把结果交给 reply。
 * 状态机、唯一性、协议判定都在 services/plugins.js；状态码映射在 app.js 的统一错误处理器。
 *
 * 校验分三层，不允许只做一处：
 *   1. 路由层：Fastify + ajv 用 contract/manifest.schema.json 校验形状
 *   2. 业务层：唯一性、状态迁移合法性（Service）
 *   3. 协议层：version.js 判定 protocolVersion（Service）
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { PLUGIN_STATES } from '../../contract/messages.js';
import { errorSchema, manifestSchema, pluginListSchema, pluginRecordSchema } from '../schemas.js';
import {
  getManifest,
  getPlugin,
  listPlugins,
  registerPlugin,
  removePlugin,
  setEnabled,
} from '../services/plugins.js';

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

/** @type {import('fastify').FastifyPluginAsync} */
export default async function pluginsRoutes(app) {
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
        response: { 200: pluginListSchema, 400: errorSchema },
      },
    },
    async (request) => {
      const query = /** @type {{ state?: string, enabled?: boolean, page?: number, pageSize?: number }} */ (
        request.query
      );
      return listPlugins({
        state: query.state,
        enabled: query.enabled,
        page: query.page ?? 1,
        pageSize: query.pageSize ?? 20,
      });
    },
  );

  app.get(
    '/plugins/:id',
    { schema: { params: ID_PARAMS, response: { 200: pluginRecordSchema, 404: errorSchema } } },
    async (request) => getPlugin(/** @type {{ id: string }} */ (request.params).id),
  );

  app.post(
    '/plugins',
    {
      config: { errorCode: 'MANIFEST_INVALID' },
      schema: {
        body: MANIFEST_SCHEMA,
        response: { 201: pluginRecordSchema, 400: errorSchema, 409: errorSchema },
      },
    },
    async (request, reply) => {
      const record = await registerPlugin(/** @type {unknown} */ (request.body));
      reply.header('location', `/api/plugins/${record.id}`);
      return reply.code(201).send(record);
    },
  );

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
        response: {
          200: pluginRecordSchema,
          400: errorSchema,
          404: errorSchema,
          409: errorSchema,
        },
      },
    },
    async (request) => {
      const { id } = /** @type {{ id: string }} */ (request.params);
      const { enabled } = /** @type {{ enabled: boolean }} */ (request.body);
      return setEnabled(id, enabled);
    },
  );

  app.delete(
    '/plugins/:id',
    { schema: { params: ID_PARAMS, response: { 404: errorSchema, 409: errorSchema } } },
    async (request, reply) => {
      await removePlugin(/** @type {{ id: string }} */ (request.params).id);
      return reply.code(204).send();
    },
  );

  // 原始清单：内核装载前必须重新拉取，不缓存
  app.get(
    '/plugins/:id/manifest',
    { schema: { params: ID_PARAMS, response: { 200: manifestSchema, 404: errorSchema } } },
    async (request, reply) => {
      reply.header('cache-control', 'no-store');
      return getManifest(/** @type {{ id: string }} */ (request.params).id);
    },
  );
}
