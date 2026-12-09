// @ts-check
/**
 * 存储层测试：串行队列、原子替换、溢出保护。
 *
 * 起因是发现路由层的"读-改-写"在队列外面做，缓存冷的时候并发请求会互相覆盖。
 * 修完之后必须能证明它真的修好了——不然下次重构又会退回去。
 *
 * 运行：npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { readData, invalidate } from '../server/store/read.js';
import { enqueue, updateData, appendEvent } from '../server/store/write.js';

/** 每个用例独占一个临时目录，不碰仓库里的 data/ */
async function sandbox() {
  const dir = await mkdtemp(join(tmpdir(), 'wb-store-'));
  return { dir, file: join(dir, 'items.json'), cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** 读盘上的真实内容，绕开内存缓存 */
async function onDisk(file) {
  invalidate(file);
  return (await readData(file)).items;
}

test('updateData：并发 20 次追加，一条都不丢', async () => {
  const box = await sandbox();
  try {
    // 缓存是冷的：这是最容易出事的场景，也是旧实现真正会丢数据的地方
    invalidate(box.file);
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => updateData(box.file, (items) => {
        items.push({ n: i });
        return true;
      })),
    );

    const items = await onDisk(box.file);
    assert.equal(items.length, 20, `应当落盘 20 条，实际 ${items.length}`);
    assert.deepEqual(
      items.map((x) => x.n).sort((a, b) => a - b),
      Array.from({ length: 20 }, (_, i) => i),
      '每一条的编号都应当在',
    );
  } finally {
    await box.cleanup();
  }
});

test('updateData：mutate 返回 null 时不落盘', async () => {
  const box = await sandbox();
  try {
    await updateData(box.file, (items) => {
      items.push({ keep: true });
      return true;
    });

    const changed = await updateData(box.file, (items) => {
      items.push({ shouldNotExist: true });
      return null; // 放弃这次修改
    });

    assert.equal(changed, null);
    const items = await onDisk(box.file);
    assert.equal(items.length, 1, '被放弃的修改不该出现在文件里');
    assert.equal(items[0].keep, true);
  } finally {
    await box.cleanup();
  }
});

test('updateData：修改失败时原文件保持完好', async () => {
  const box = await sandbox();
  try {
    await updateData(box.file, (items) => {
      items.push({ n: 1 });
      return true;
    });

    await assert.rejects(
      updateData(box.file, (items) => {
        items.push({ n: 2 });
        throw new Error('业务层抛错');
      }),
      /业务层抛错/,
    );

    // 关键：抛错发生在 mutate 里，此时还没写盘，磁盘上不该出现第 2 条
    const items = await onDisk(box.file);
    assert.equal(items.length, 1);
    assert.equal(items[0].n, 1);
  } finally {
    await box.cleanup();
  }
});

test('appendEvent：超出上限时丢弃最旧的', async () => {
  const box = await sandbox();
  try {
    for (let i = 0; i < 505; i += 1) {
      await appendEvent(box.file, { i });
    }
    const items = await onDisk(box.file);
    assert.equal(items.length, 500, '最多保留 500 条');
    assert.equal(items[0].i, 5, '最旧的 5 条应当被丢弃');
    assert.equal(items[499].i, 504, '最新的一条必须还在');
  } finally {
    await box.cleanup();
  }
});

test('写盘是原子的：不会留下半截 JSON', async () => {
  const box = await sandbox();
  try {
    await updateData(box.file, (items) => {
      items.push({ text: '中文与 emoji 🔧 混排' });
      return true;
    });
    const text = await readFile(box.file, 'utf8');
    assert.doesNotThrow(() => JSON.parse(text), '落盘内容必须是完整可解析的 JSON');
    assert.ok(text.includes('🔧'), '不能被编码成转义序列之外的形式');
  } finally {
    await box.cleanup();
  }
});

test('队列溢出：返回 SERVER_BUSY 且状态码是 503', async () => {
  const box = await sandbox();
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((resolve) => {
    release = /** @type {() => void} */ (resolve);
  });

  /** @type {Array<Promise<unknown>>} */
  const waiting = [];
  try {
    // 第一个任务卡住，队列就会一直堆着
    for (let i = 0; i < 120; i += 1) {
      waiting.push(enqueue(() => gate).catch((err) => err));
    }

    const overflow = enqueue(async () => 'never');
    await assert.rejects(
      overflow,
      (err) => {
        assert.equal(err.code, 'SERVER_BUSY');
        // 少了 statusCode，全局错误处理器会把它兜成 500，契约要求 503
        assert.equal(err.statusCode, 503);
        return true;
      },
    );
  } finally {
    release();
    await Promise.all(waiting);
    await box.cleanup();
  }
});
