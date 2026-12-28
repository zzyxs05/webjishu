// @ts-check
/**
 * 应用装配（ARCHITECTURE §4.1 L3）。
 *
 * 只构建，不监听端口 —— 这是 inject 测试的结构前提：测试拿到 app 之后可以直接
 * app.inject()，不必占一个真实端口，也不会和正在跑的开发服务抢 3000。
 * 真正 listen 的部分在 server.js。
 *
 * 职责边界：REST API + 静态托管 + 数据读写。不得包含任何插件逻辑。
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';

import pluginsRoutes from './routes/plugins.js';
import eventsRoutes from './routes/events.js';
import healthRoutes from './routes/health.js';
import { AppError } from './errors.js';
import { ERROR_CODES } from '../contract/messages.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * @param {{ logger?: boolean | object }} [options]
 * @returns {Promise<import('fastify').FastifyInstance>}
 */
export async function buildApp(options = {}) {
  const app = Fastify({
    logger: options.logger ?? { level: process.env.LOG_LEVEL ?? 'info' },
    ajv: {
      customOptions: {
        // 关键：默认值 true 会把未知字段静默删掉，与 validate.js 的"拒绝"不一致
        removeAdditional: false,
        coerceTypes: 'array',
        useDefaults: true,
        allErrors: true,
      },
    },
  });

  /* ── 统一错误模型（§6.1 / C4） ─────────────────── */

  app.setErrorHandler((error, request, reply) => {
    // Service 抛的是业务错误，状态码在这里查表映射（第六章 P47）。
    // 业务层不认识 HTTP，HTTP 层也不需要认识业务。
    if (error instanceof AppError) {
      return reply.code(/** @type {Record<string, number>} */ (ERROR_CODES)[error.code] ?? 500).send({
        code: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
        requestId: request.id,
      });
    }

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

    // 业务错误带着契约里的 code（见 store/write.js 的 SERVER_BUSY），
    // 状态码直接查表，不让 503 这种"有明确含义"的错误被兜成 500。
    const byCode = /** @type {Record<string, number>} */ (ERROR_CODES)[error.code ?? ''];
    const status = byCode ?? (error.statusCode && error.statusCode < 500 ? error.statusCode : 500);

    if (status >= 500) request.log.error({ err: error }, '未捕获异常');
    return reply.code(status).send({
      code: error.code ?? 'INTERNAL_ERROR',
      // C5：不把堆栈与内部细节返回给客户端
      message: status < 500 ? error.message : '服务器内部错误',
      requestId: request.id,
    });
  });

  /* ── 404 ─────────────────────────────────────── */

  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
      return reply.code(404).send({
        code: 'NOT_FOUND',
        message: `接口不存在：${request.method} ${request.url}`,
        requestId: request.id,
      });
    }

    // SPA 兜底：/view/:id、/register 这类客户端路由刷新时也要能进应用，
    // 否则用户在 F5 之后直接吃一个 404。
    // 注意不能用 reply.hasFile：那是 @fastify/static v8 之前的 API，v10 已移除，
    // 直接调会在 404 处理里抛 TypeError，把兜底变成 500。
    const shellIndex = join(ROOT, 'shell/dist/browser/index.html');
    if (request.method === 'GET' && !request.url.includes('.') && existsSync(shellIndex)) {
      return reply.sendFile('index.html');
    }

    return reply.code(404).type('text/plain; charset=utf-8').send('404 Not Found');
  });

  /* ── 静态托管：只暴露这三处，其余目录一律不对外 ── */

  // @fastify/static v10 起，setHeaders 的第一个参数是 Fastify Reply，不是原生 res
  const staticOptions = {
    cacheControl: false,
    /** @param {import('fastify').FastifyReply} reply */
    setHeaders(reply) {
      reply.header('cache-control', 'no-store');
    },
  };

  /** [root 相对仓库根, URL 前缀, 是否兜底根路径] */
  const STATIC_MOUNTS = [
    ['plugins', '/plugins/', false],
    ['contract', '/contract/', false],
    // shell 是 Angular 应用，托管的是构建产物，不是源码
    ['shell/dist/browser', '/', true],
  ];

  for (const [dir, prefix, decorateReply] of STATIC_MOUNTS) {
    // 壳层构建产物可能还没生成（新克隆的仓库、只跑 npm test 的时候）。
    // 少挂这一个不影响接口测试，但不能让它把整个应用装配搞崩。
    if (!existsSync(join(ROOT, dir))) {
      app.log.warn(`静态目录不存在，已跳过：${dir}（先跑 npm run build）`);
      continue;
    }
    await app.register(fastifyStatic, {
      ...staticOptions,
      root: join(ROOT, dir),
      prefix,
      decorateReply,
    });
  }

  /* ── 路由 ─────────────────────────────────────── */

  await app.register(pluginsRoutes, { prefix: '/api' });
  await app.register(eventsRoutes, { prefix: '/api' });
  await app.register(healthRoutes, { prefix: '/api' });

  return app;
}
