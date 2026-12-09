// @ts-check
/**
 * 接口契约测试：用 fastify.inject() 打真实路由，不占端口。
 *
 * 为什么不用 fetch + 监听端口：端口会被开发服务占住，测试就得串行、还得挑端口。
 * inject 走的是完整的 Route → Schema → Handler → Error Handler 链路，
 * 只省掉网络那一层，所以状态码、响应体、响应头都能断言。
 *
 * 第六章 P58 的要求是"只测 Happy Path 不足以证明 API 正确"，
 * 所以下面每个资源都同时覆盖成功路径与错误路径。
 *
 * 运行：npm test
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 必须在 import 服务端模块之前把数据目录指到临时目录：
// store/read.js 在模块加载时就把路径定下来了。
const DATA_DIR = await mkdtemp(join(tmpdir(), 'wb-api-'));
process.env.WB_DATA_DIR = DATA_DIR;

const { buildApp } = await import('../server/app.js');

/** @type {import('fastify').FastifyInstance} */
let app;

before(async () => {
  app = await buildApp({ logger: false });
  await app.ready();
});

after(async () => {
  await app.close();
  await rm(DATA_DIR, { recursive: true, force: true });
});

/** 一份合法清单，各用例只改坏一处 */
const VALID = {
  id: 'demo',
  name: '示例插件',
  version: '1.0.0',
  protocolVersion: 1,
  entry: '/plugins/demo/',
  permissions: [],
};

/** @param {import('fastify').FastifyInstance} a */
function inject(a, options) {
  return a.inject(options);
}

/* ════════ 一、注册：成功路径 ════════ */

test('POST /api/plugins → 201 + Location + state=validated', async () => {
  const res = await inject(app, { method: 'POST', url: '/api/plugins', payload: VALID });

  assert.equal(res.statusCode, 201);
  assert.equal(res.headers.location, '/api/plugins/demo');

  const body = res.json();
  assert.equal(body.id, 'demo');
  assert.equal(body.state, 'validated');
  assert.equal(body.enabled, false, '新注册的一律不自动启用');
  assert.equal(body.failCount, 0);
  assert.deepEqual(body.manifest.permissions, []);
});

/* ════════ 二、注册：失败路径 ════════ */

test('POST 重复 id → 409 PLUGIN_ID_CONFLICT（刻意不静默覆盖）', async () => {
  const res = await inject(app, { method: 'POST', url: '/api/plugins', payload: VALID });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().code, 'PLUGIN_ID_CONFLICT');
});

test('POST entry 越界 → 400 MANIFEST_INVALID，details 定位到 entry', async () => {
  const res = await inject(app, {
    method: 'POST',
    url: '/api/plugins',
    payload: { ...VALID, id: 'evil', entry: '/etc/' },
  });

  assert.equal(res.statusCode, 400);
  const body = res.json();
  assert.equal(body.code, 'MANIFEST_INVALID');
  assert.ok(body.details.some((d) => d.field === 'entry'), `details 应含 entry：${JSON.stringify(body.details)}`);
  assert.ok(body.requestId, '错误体必须带 requestId');
});

test('POST 未声明字段 → 400（不做静默忽略）', async () => {
  const res = await inject(app, {
    method: 'POST',
    url: '/api/plugins',
    payload: { ...VALID, id: 'sneaky', script: 'evil.js' },
  });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().code, 'MANIFEST_INVALID');
});

test('POST protocolVersion: 2 → 409 PROTOCOL_MISMATCH，不是 400', async () => {
  const res = await inject(app, {
    method: 'POST',
    url: '/api/plugins',
    payload: { ...VALID, id: 'future', protocolVersion: 2 },
  });

  // 形状是合法的（正整数），必须走到协议层才被拒——这是 ADR 0001 定的分工
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().code, 'PROTOCOL_MISMATCH');
});

/* ════════ 三、查询 ════════ */

test('GET /api/plugins → 200，分页字段齐全', async () => {
  const res = await inject(app, { method: 'GET', url: '/api/plugins?pageSize=10' });
  assert.equal(res.statusCode, 200);

  const body = res.json();
  assert.ok(Array.isArray(body.items));
  assert.equal(body.page, 1);
  assert.equal(body.pageSize, 10);
  assert.equal(body.total, body.items.length);
});

test('GET /api/plugins?state=validated → 只返回该状态', async () => {
  const res = await inject(app, { method: 'GET', url: '/api/plugins?state=validated' });
  assert.equal(res.statusCode, 200);
  for (const item of res.json().items) assert.equal(item.state, 'validated');
});

test('GET /api/plugins?state=不存在 → 400 VALIDATION_ERROR', async () => {
  const res = await inject(app, { method: 'GET', url: '/api/plugins?state=bogus' });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().code, 'VALIDATION_ERROR');
});

test('GET /api/plugins/:id → 200；不存在 → 404', async () => {
  const ok = await inject(app, { method: 'GET', url: '/api/plugins/demo' });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().id, 'demo');

  const missing = await inject(app, { method: 'GET', url: '/api/plugins/nope' });
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.json().code, 'PLUGIN_NOT_FOUND');
});

test('GET /api/plugins/:id/manifest → 200 且 no-store', async () => {
  const res = await inject(app, { method: 'GET', url: '/api/plugins/demo/manifest' });
  assert.equal(res.statusCode, 200);
  // 内核每次装载都要拿最新清单，不允许缓存
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.json().entry, '/plugins/demo/');
});

/* ════════ 四、启用 / 禁用 / 移除 ════════ */

test('PATCH 启用 → 200，enabled 由 state 派生', async () => {
  const res = await inject(app, {
    method: 'PATCH',
    url: '/api/plugins/demo',
    payload: { enabled: true },
  });

  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.state, 'enabled');
  assert.equal(body.enabled, true);
});

test('PATCH 重复启用 → 200 且状态不变（幂等）', async () => {
  const res = await inject(app, {
    method: 'PATCH',
    url: '/api/plugins/demo',
    payload: { enabled: true },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().state, 'enabled');
});

test('PATCH 传多余字段 → 400（不做宽容处理）', async () => {
  const res = await inject(app, {
    method: 'PATCH',
    url: '/api/plugins/demo',
    payload: { enabled: true, state: 'error' },
  });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().code, 'VALIDATION_ERROR');
});

test('PATCH 不存在的 id → 404', async () => {
  const res = await inject(app, {
    method: 'PATCH',
    url: '/api/plugins/nope',
    payload: { enabled: true },
  });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().code, 'PLUGIN_NOT_FOUND');
});

test('DELETE 启用中的插件 → 409 STATE_CONFLICT', async () => {
  const res = await inject(app, { method: 'DELETE', url: '/api/plugins/demo' });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().code, 'STATE_CONFLICT');
});

test('禁用后可以删除 → 204 无响应体', async () => {
  const disable = await inject(app, {
    method: 'PATCH',
    url: '/api/plugins/demo',
    payload: { enabled: false },
  });
  assert.equal(disable.statusCode, 200);
  assert.equal(disable.json().state, 'disabled');

  const removed = await inject(app, { method: 'DELETE', url: '/api/plugins/demo' });
  assert.equal(removed.statusCode, 204);
  assert.equal(removed.body, '', '204 不应有响应体');
});

test('DELETE 重复删除 → 404（视为同一最终状态）', async () => {
  const res = await inject(app, { method: 'DELETE', url: '/api/plugins/demo' });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().code, 'PLUGIN_NOT_FOUND');
});

/* ════════ 五、事件与健康 ════════ */

test('GET /api/events → 200，操作会留下事件', async () => {
  const res = await inject(app, { method: 'GET', url: '/api/events?limit=50' });
  assert.equal(res.statusCode, 200);

  const body = res.json();
  assert.ok(body.total > 0, '前面的注册/启用/删除应当留下事件');
  const types = body.items.map((e) => e.type);
  assert.ok(types.includes('plugin.registered'), `应含 plugin.registered：${types.join(',')}`);
  assert.ok(types.includes('plugin.removed'), `应含 plugin.removed：${types.join(',')}`);
});

test('GET /api/events?limit=999 → 400 VALIDATION_ERROR', async () => {
  const res = await inject(app, { method: 'GET', url: '/api/events?limit=999' });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().code, 'VALIDATION_ERROR');
});

test('GET /api/health → 200', async () => {
  const res = await inject(app, { method: 'GET', url: '/api/health' });
  assert.equal(res.statusCode, 200);

  const body = res.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.protocolVersion, 1);
  assert.equal(typeof body.uptime, 'number');
});

/* ════════ 六、输出契约 ════════ */

test('未知 /api 路径 → 404 NOT_FOUND，且是 JSON 不是 HTML 错误页', async () => {
  const res = await inject(app, { method: 'GET', url: '/api/does-not-exist' });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().code, 'NOT_FOUND');
});

test('Response Schema 收敛字段：未声明的内部字段不出现在响应里', async () => {
  await inject(app, { method: 'POST', url: '/api/plugins', payload: { ...VALID, id: 'leak' } });

  // 直接往存储里塞一个"不该对外"的字段，模拟将来有人给记录加了内部属性
  const { updateData } = await import('../server/store/write.js');
  const { PLUGINS_FILE } = await import('../server/store/read.js');
  await updateData(PLUGINS_FILE, (items) => {
    const record = items.find((p) => p.id === 'leak');
    record.internalNote = '这是不该被客户端看到的内部备注';
    record.passwordHash = 'x'.repeat(32);
    return true;
  });

  const res = await inject(app, { method: 'GET', url: '/api/plugins/leak' });
  assert.equal(res.statusCode, 200);

  const body = res.json();
  assert.equal(body.internalNote, undefined, '内部字段不得出现在响应里');
  assert.equal(body.passwordHash, undefined, '敏感字段不得出现在响应里');
  // 该在的还在
  assert.equal(body.id, 'leak');
  assert.equal(body.state, 'validated');
});
