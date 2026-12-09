// @ts-check
/**
 * Response Schema：输出契约。
 *
 * 为什么必须有（第六章 P27 / P33 / P34）：请求 Schema 只能保证"进来的东西是合法的"，
 * 管不住"出去的东西里有什么"。路由里 return 的是一个对象，Fastify 默认把它整个序列化
 * 发走——多一个字段就是多披露一分内部结构。声明了 response schema 之后，
 * fast-json-stringify 只序列化声明过的属性，其余一律不出现在响应里。
 *
 * 另一层作用是让接口"不会悄悄变形"：字段没声明就发不出去，
 * 加字段必须先改这里，改动在 code review 里是显式的。
 */

/** 统一错误模型（ARCHITECTURE §6.1）。details 只在字段级错误时出现 */
export const errorSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['code', 'message', 'requestId'],
  properties: {
    code: { type: 'string' },
    message: { type: 'string' },
    details: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['field', 'message'],
        properties: {
          field: { type: 'string' },
          message: { type: 'string' },
        },
      },
    },
    requestId: { type: 'string' },
  },
};

/** 清单原文。与 contract/manifest.schema.json 的字段一致，但这里只管输出 */
export const manifestSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'name', 'version', 'protocolVersion', 'entry', 'permissions'],
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    version: { type: 'string' },
    protocolVersion: { type: 'integer' },
    entry: { type: 'string' },
    permissions: { type: 'array', items: { type: 'string' } },
    capabilities: { type: 'array', items: { type: 'string' } },
    description: { type: 'string' },
  },
};

/**
 * 插件注册项。`enabled` 是派生值（api-contract §1），不出现在存储里但出现在响应里。
 * 注意没有 `failCount` 之外的内部字段——落盘的记录长什么样，客户端不该知道。
 */
export const pluginRecordSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'manifest', 'state', 'enabled', 'registeredAt', 'lastLoadedAt', 'failCount'],
  properties: {
    id: { type: 'string' },
    manifest: manifestSchema,
    state: { type: 'string' },
    enabled: { type: 'boolean' },
    registeredAt: { type: 'string' },
    lastLoadedAt: { type: ['string', 'null'] },
    failCount: { type: 'integer' },
  },
};

export const pluginListSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['items', 'page', 'pageSize', 'total'],
  properties: {
    items: { type: 'array', items: pluginRecordSchema },
    page: { type: 'integer' },
    pageSize: { type: 'integer' },
    total: { type: 'integer' },
  },
};

export const eventSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'type', 'pluginId', 'level', 'detail', 'at'],
  properties: {
    id: { type: 'string' },
    type: { type: 'string' },
    pluginId: { type: ['string', 'null'] },
    level: { type: 'string' },
    // detail 是自由结构，但只能是 JSON 值；不得含密钥（§10.1）
    detail: {},
    at: { type: 'string' },
  },
};

export const eventListSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['items', 'total'],
  properties: {
    items: { type: 'array', items: eventSchema },
    total: { type: 'integer' },
  },
};

export const healthSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'uptime', 'protocolVersion', 'plugins'],
  properties: {
    status: { type: 'string' },
    uptime: { type: 'number' },
    protocolVersion: { type: 'integer' },
    plugins: { type: 'integer' },
  },
};
