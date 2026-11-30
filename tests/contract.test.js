// @ts-check
/**
 * 契约测试（对应 ARCHITECTURE §11.2 的 6 个坏样例 + 边界补充）
 *
 * 运行：npm test
 * 说明：这 6 个用例必须能独立运行，且必须证明“改坏校验器后测试会失败”。
 *      演示方法：把 validate.js 中 ENTRY_RE 的 /plugins/ 前缀去掉，重跑，
 *      用例 3 会立刻转红——那就叫验证，而不叫“跑通”。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { validateManifest, validateRegisteredManifest } from '../contract/validate.js';
import { checkSupport, isSupported } from '../contract/version.js';
import { encodeBase64, decodeBase64, isValidAlphabet, STANDARD_ALPHABET } from '../plugins/base64/plugin.js';

/**
 * 一份合法的基准清单，各用例只改坏一处。
 * @param {Record<string, unknown>} [patch]
 */
function base(patch = {}) {
  return {
    id: 'demo',
    name: '示例插件',
    version: '1.0.0',
    protocolVersion: 1,
    entry: '/plugins/demo/',
    permissions: [],
    ...patch,
  };
}

/**
 * @param {{ ok: boolean, code?: string, details?: Array<{ field: string, message: string }> }} result
 * @param {string} field
 */
function assertInvalid(result, field) {
  assert.equal(result.ok, false, '应当被拒绝');
  assert.equal(result.code, 'MANIFEST_INVALID');
  assert.ok(
    result.details?.some((d) => d.field === field),
    `details 应精确定位到字段 ${field}，实际为 ${JSON.stringify(result.details)}`,
  );
}

/* ════════ 一、正例：仓库里真实存在的那份清单 ════════ */

test('plugins/base64/manifest.json 通过两道校验', async () => {
  const raw = await readFile(new URL('../plugins/base64/manifest.json', import.meta.url), 'utf8');
  const result = validateRegisteredManifest(raw);
  assert.equal(result.ok, true, JSON.stringify(result.details ?? []));
  if (result.ok) {
    assert.equal(result.manifest.id, 'base64');
    assert.deepEqual(result.manifest.permissions, []);
  }
});

/* ════════ 二、§11.2 的 6 个坏样例 ════════ */

test('用例 1 · JSON 语法错误 → MANIFEST_INVALID', () => {
  const result = validateManifest('{ "id": "demo", }');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'MANIFEST_INVALID');
  assert.equal(result.details?.[0]?.field, '$');
});

test('用例 2 · 缺 entry → MANIFEST_INVALID，details 含 entry', () => {
  const { entry, ...withoutEntry } = base();
  assert.equal(entry, '/plugins/demo/');
  assertInvalid(validateManifest(withoutEntry), 'entry');
});

test('用例 3 · entry 指向 /etc/passwd → MANIFEST_INVALID', () => {
  assertInvalid(validateManifest(base({ entry: '/etc/passwd' })), 'entry');
});

test('用例 3b · entry 前缀错但以 / 结尾 → 拒绝', () => {
  // 这一条专门锁 /plugins/ 前缀规则：若有人删掉前缀校验，
  // '/etc/passwd' 会被“必须以 / 结尾”挡住而假绿，只有这条会转红。
  assertInvalid(validateManifest(base({ entry: '/etc/' })), 'entry');
});

test('用例 4 · id 含大写字母 → MANIFEST_INVALID', () => {
  assertInvalid(validateManifest(base({ id: 'DemoPlugin' })), 'id');
});

test('用例 5 · protocolVersion: 2 → PROTOCOL_MISMATCH', () => {
  // 形状通过：schema 只保证是正整数（ADR 0001 的分工）
  const shape = validateManifest(base({ protocolVersion: 2 }));
  assert.equal(shape.ok, true);

  // 版本判定拒绝：这才是 §5.2 里 validated → error 的真实触发点
  assert.equal(isSupported(2), false);
  const support = checkSupport(2);
  assert.equal(support.ok, false);
  if (!support.ok) assert.equal(support.code, 'PROTOCOL_MISMATCH');

  // 组合校验一步到位
  const combined = validateRegisteredManifest(base({ protocolVersion: 2 }));
  assert.equal(combined.ok, false);
  assert.equal(combined.code, 'PROTOCOL_MISMATCH');
});

test('用例 6 · permissions 含未定义项 → MANIFEST_INVALID', () => {
  assertInvalid(validateManifest(base({ permissions: ['read:api', 'root:all'] })), 'permissions');
});

/* ════════ 三、边界补充（不在 §11.2 清单内，但同样会踩） ════════ */

test('entry 含 .. → 拒绝', () => {
  assertInvalid(validateManifest(base({ entry: '/plugins/../etc/' })), 'entry');
});

test('entry 不以 / 结尾 → 拒绝（必须是目录）', () => {
  assertInvalid(validateManifest(base({ entry: '/plugins/demo/index.html' })), 'entry');
});

test('未声明的字段 → 拒绝（不做静默忽略）', () => {
  assertInvalid(validateManifest(base({ script: 'evil.js' })), 'script');
});

test('permissions 重复 → 拒绝', () => {
  assertInvalid(validateManifest(base({ permissions: ['notify', 'notify'] })), 'permissions');
});

test('name 超长 → 拒绝', () => {
  assertInvalid(validateManifest(base({ name: 'x'.repeat(25) })), 'name');
});

test('version 带前导零 → 拒绝', () => {
  assertInvalid(validateManifest(base({ version: '01.0.0' })), 'version');
});

/* ════════ 四、base64 编解码往返 ════════ */

test('中文往返', () => {
  const text = '工作台 · 一个可扩展的开发者工具集';
  const encoded = encodeBase64(text);
  assert.equal(decodeBase64(encoded), text);
});

test('emoji 往返（UTF-16 代理对不会被截断）', () => {
  const text = '🔧📐🚀 三个 emoji';
  const encoded = encodeBase64(text);
  assert.equal(decodeBase64(encoded), text);
});

test('与 Node Buffer 的结果一致', () => {
  const text = 'Hello, 世界';
  assert.equal(encodeBase64(text), Buffer.from(text, 'utf8').toString('base64'));
});

test('URL Safe 变体：无 + / =', () => {
  const text = '???>>>~~~';
  const safe = encodeBase64(text, true);
  assert.ok(!/[+/=]/.test(safe), `不应含 + / =，实际 ${safe}`);
  assert.equal(decodeBase64(safe), text);
});

test('解码时容忍换行与空格', () => {
  const text = '多行文本测试';
  const encoded = encodeBase64(text);
  const wrapped = encoded.replace(/(.{4})/g, '$1\n');
  assert.equal(decodeBase64(wrapped), text);
});

test('非法字符 → 抛错', () => {
  assert.throws(() => decodeBase64('这不是base64'), /非 Base64 字符/);
});

test('长度余 1 → 抛错', () => {
  assert.throws(() => decodeBase64('abcde'), /长度非法/);
});

test('非 UTF-8 字节 → 抛错而不是静默替换', () => {
  // 0xFF 单独出现不是合法 UTF-8 序列
  const bad = Buffer.from([0xff]).toString('base64');
  assert.throws(() => decodeBase64(bad), /不是合法 UTF-8/);
});

test('空输入 → 空输出', () => {
  assert.equal(encodeBase64(''), '');
  assert.equal(decodeBase64(''), '');
});

test('大文本不爆栈（1MB）', () => {
  const text = 'a'.repeat(1024 * 1024);
  const encoded = encodeBase64(text);
  assert.equal(decodeBase64(encoded), text);
});

/* ════════ 五、自定义字符表 ════════ */

const MIRROR = 'ZYXWVUTSRQPONMLKJIHGFEDCBAzyxwvutsrqponmlkjihgfedcba9876543210+/';

test('字符表校验：只接受 64 个互不相同的非 = 字符', () => {
  assert.equal(isValidAlphabet(STANDARD_ALPHABET), true);
  assert.equal(isValidAlphabet(MIRROR), true);

  assert.equal(isValidAlphabet('abc'), false, '长度不足');
  assert.equal(isValidAlphabet(`${STANDARD_ALPHABET.slice(0, 63)}A`), false, '存在重复');
  assert.equal(isValidAlphabet(`${STANDARD_ALPHABET.slice(0, 63)}=`), false, '含填充符');
  assert.equal(isValidAlphabet(`${STANDARD_ALPHABET.slice(0, 63)} `), false, '含空格');
});

test('自定义字符表：输出确实变了，且能还原', () => {
  const text = '自定义字符表 · 测试 🔧';
  const normal = encodeBase64(text);
  const custom = encodeBase64(text, false, MIRROR);

  assert.notEqual(custom, normal, '换了表，结果应当不同');
  assert.equal(decodeBase64(custom, MIRROR), text, '用同一张表应能还原');
});

test('自定义字符表：拿标准表解自定义表的结果会失败', () => {
  const custom = encodeBase64('错表解码应当报错', false, MIRROR);
  // 镜像表里仍含 + / 之外的字母，标准表可能"碰巧"解出乱码而不是抛错，
  // 这里只要求：要么抛错，要么结果不等于原文——绝不可能是原文。
  let recovered = null;
  try {
    recovered = decodeBase64(custom);
  } catch {
    recovered = null;
  }
  assert.notEqual(recovered, '错表解码应当报错');
});
