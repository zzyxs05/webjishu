// @ts-check
/**
 * 服务端装配（ARCHITECTURE §4.1 L3）
 *
 * 职责边界：REST API + 静态托管 + 数据读写。不得包含任何插件逻辑。
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';

import pluginsRoutes from './routes/plugins.js';
import eventsRoutes from './routes/events.js';
import healthRoutes from './routes/health.js';
import { discoverPlugins } from './discover.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const HOST = '127.0.0.1';

const app = Fastify({
  logger: { level: process.env.LOG_LEVEL ?? 'info' },
  ajv: {
    customOptions: {
      // 关键：默认值 true 会把未知字段静默删掉，与 validate.js 的“拒绝”不一致
      removeAdditional: false,
      coerceTypes: 'array',
      useDefaults: true,
      allErrors: true,
    },
  },
});

/* ── 统一错误模型（§6.1 / C4） ─────────────────── */

app.setErrorHandler((error, request, reply) => {
  if (error.validation) {
    const routeCode = /** @type {string | undefined} */ (request.routeOptions?.config?.errorCode);
    const details = error.validation.map((v) => ({
      field:
        (v.instancePath || '').replace(/^\//, '') ||
        v.params?.missingProperty ||
        v.params?.additionalProperty ||
        '$',
      message: v.message ?? '不合法',
    }));
    return reply.code(400).send({
      code: routeCode ?? 'VALIDATION_ERROR',
      message: routeCode === 'MANIFEST_INVALID' ? '插件清单未通过校验' : '参数不合法',
      details,
      requestId: request.id,
    });
  }

  const status = error.statusCode && error.statusCode < 500 ? error.statusCode : 500;
  if (status >= 500) request.log.error({ err: error }, '未捕获异常');
  return reply.code(status).send({
    code: error.code ?? 'INTERNAL_ERROR',
    // C5：不把堆栈与内部细节返回给客户端
    message: status < 500 ? error.message : '服务器内部错误',
    requestId: request.id,
  });
});

/* ── 全局限流式的队列溢出 ──────────────────────── */

app.setNotFoundHandler((request, reply) => {
  if (request.url.startsWith('/api/')) {
    return reply.code(404).send({
      code: 'NOT_FOUND',
      message: `接口不存在：${request.method} ${request.url}`,
      requestId: request.id,
    });
  }
  return reply.code(404).type('text/plain; charset=utf-8').send('404 Not Found');
});

/* ── 静态托管：只暴露这三处 ────────────────────── */

const staticOptions = {
  cacheControl: false,
  // @fastify/static v10 起，setHeaders 的第一个参数是 Fastify Reply，不是原生 res
  setHeaders(/** @type {import('fastify').FastifyReply} */ reply) {
    reply.header('cache-control', 'no-store');
  },
};

await app.register(fastifyStatic, {
  ...staticOptions,
  root: join(ROOT, 'plugins'),
  prefix: '/plugins/',
  decorateReply: false,
});
await app.register(fastifyStatic, {
  ...staticOptions,
  root: join(ROOT, 'contract'),
  prefix: '/contract/',
  decorateReply: false,
});
// shell 挂在根上：/ → shell/index.html
await app.register(fastifyStatic, {
  ...staticOptions,
  root: join(ROOT, 'shell'),
  prefix: '/',
});

/* ── 路由 ─────────────────────────────────────── */

await app.register(pluginsRoutes, { prefix: '/api' });
await app.register(eventsRoutes, { prefix: '/api' });
await app.register(healthRoutes, { prefix: '/api' });

/* ── 启动 ─────────────────────────────────────── */

// 启动即扫描 plugins/：新增一个插件目录后重启即可，不需要改动任何代码（I1）
try {
  const added = await discoverPlugins();
  if (added.length > 0) {
    app.log.info(`发现 ${added.length} 个新插件：${added.map((p) => p.id).join(', ')}`);
  }
} catch (err) {
  app.log.error({ err }, '插件扫描失败，继续以现有注册表启动');
}

try {
  await app.listen({ port: PORT, host: HOST });
  app.log.info(`工作台： http://${HOST}:${PORT}/`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM'])) {
  process.on(signal, async () => {
    app.log.info(`收到 ${signal}，正在关闭`);
    await app.close();
    process.exit(0);
  });
}
