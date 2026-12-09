// @ts-check
/**
 * Service 层测试：不经过 HTTP，直接调业务函数。
 *
 * 这一组能存在，本身就是分层的收益——第六章 P41 说"Service 可以被 Route 调用，
 * 也可以脱离 HTTP 直接测试"。没有 Service 层之前，业务规则只能靠 inject 打接口来验，
 * 每次都要把状态码、响应头一起带上。
 *
 * 运行：npm test
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DATA_DIR = await mkdtemp(join(tmpdir(), 'wb-svc-'));
process.env.WB_DATA_DIR = DATA_DIR;

const { AppError } = await import('../server/errors.js');
const { listPlugins, getPlugin, registerPlugin, setEnabled, removePlugin, getManifest } =
  await import('../server/services/plugins.js');

const VALID = {
  id: 'demo',
  name: '示例插件',
  version: '1.0.0',
  protocolVersion: 1,
  entry: '/plugins/demo/',
  permissions: [],
};

before(async () => {
  await registerPlugin(VALID);
});

after(async () => {
  await rm(DATA_DIR, { recursive: true, force: true });
});

/** 断言抛出的是指定错误码的 AppError */
async function rejectsWithCode(fn, code) {
  await assert.rejects(fn, (err) => {
    assert.ok(err instanceof AppError, `应当是 AppError，实际 ${err?.constructor?.name}`);
    assert.equal(err.code, code);
    return true;
  });
}

test('注册后 state 为 validated，且不自动启用', async () => {
  const record = await getPlugin('demo');
  assert.equal(record.state, 'validated');
  assert.equal(record.enabled, false, 'enabled 由 state 派生');
});

test('registerPlugin：清单形状错 → AppError(MANIFEST_INVALID)，details 定位到字段', async () => {
  await assert.rejects(
    () => registerPlugin({ ...VALID, id: 'bad', entry: '/etc/' }),
    (err) => {
      assert.equal(err.code, 'MANIFEST_INVALID');
      assert.ok(err.details.some((d) => d.field === 'entry'));
      return true;
    },
  );
});

test('registerPlugin：重复 id → AppError(PLUGIN_ID_CONFLICT)', async () => {
  await rejectsWithCode(() => registerPlugin(VALID), 'PLUGIN_ID_CONFLICT');
});

test('registerPlugin：协议不兼容 → AppError(PROTOCOL_MISMATCH)，不是 MANIFEST_INVALID', async () => {
  await rejectsWithCode(
    () => registerPlugin({ ...VALID, id: 'future', protocolVersion: 2 }),
    'PROTOCOL_MISMATCH',
  );
});

test('setEnabled：启用 → state=enabled，enabled 派生为 true', async () => {
  const record = await setEnabled('demo', true);
  assert.equal(record.state, 'enabled');
  assert.equal(record.enabled, true);
});

test('setEnabled：重复启用是幂等的，不报错', async () => {
  const again = await setEnabled('demo', true);
  assert.equal(again.state, 'enabled');
});

test('removePlugin：启用中不能删 → AppError(STATE_CONFLICT)', async () => {
  await rejectsWithCode(() => removePlugin('demo'), 'STATE_CONFLICT');
});

test('removePlugin：不存在的 id → AppError(PLUGIN_NOT_FOUND)', async () => {
  await rejectsWithCode(() => removePlugin('nope'), 'PLUGIN_NOT_FOUND');
});

test('getPlugin / getManifest：不存在的 id → AppError(PLUGIN_NOT_FOUND)', async () => {
  await rejectsWithCode(() => getPlugin('nope'), 'PLUGIN_NOT_FOUND');
  await rejectsWithCode(() => getManifest('nope'), 'PLUGIN_NOT_FOUND');
});

test('listPlugins：按 state 过滤，分页字段齐全', async () => {
  const page = await listPlugins({ page: 1, pageSize: 10 });
  assert.equal(page.page, 1);
  assert.equal(page.pageSize, 10);
  assert.equal(page.total, page.items.length);

  const enabled = await listPlugins({ state: 'enabled', page: 1, pageSize: 10 });
  for (const item of enabled.items) assert.equal(item.state, 'enabled');

  const none = await listPlugins({ state: 'removed', page: 1, pageSize: 10 });
  assert.equal(none.total, 0);
});

test('完整生命周期：注册 → 启用 → 禁用 → 移除', async () => {
  await registerPlugin({ ...VALID, id: 'cycle' });

  const on = await setEnabled('cycle', true);
  assert.equal(on.state, 'enabled');

  const off = await setEnabled('cycle', false);
  assert.equal(off.state, 'disabled');

  await removePlugin('cycle');
  await rejectsWithCode(() => getPlugin('cycle'), 'PLUGIN_NOT_FOUND');
});
