// @ts-check
/**
 * 数据写入：临时文件 + rename 原子替换（ARCHITECTURE §9.2），
 * 全部写操作进入单进程串行队列（§9.3）。
 *
 * 禁止直接 writeFile 覆盖目标文件——中途崩溃会留下半截 JSON。
 */
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { DATA_VERSION, invalidate, readData } from './read.js';

/** 队列上限，超出返回 SERVER_BUSY（§9.3） */
const MAX_QUEUE = 100;
/** 事件文件最多保留条数，超出丢弃最旧 */
const MAX_EVENTS = 500;

/**
 * @typedef {object} Job
 * @property {() => Promise<unknown>} task
 * @property {(value: unknown) => void} resolve
 * @property {(reason: unknown) => void} reject
 */

/** @type {Job[]} */
const queue = [];
let draining = false;

function drain() {
  if (draining) return;
  draining = true;
  void (async () => {
    while (queue.length > 0) {
      const job = /** @type {Job} */ (queue.shift());
      try {
        job.resolve(await job.task());
      } catch (err) {
        job.reject(err);
      }
    }
    draining = false;
  })();
}

/**
 * 把一个写任务排进队列，串行执行。
 * @template T
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
export function enqueue(task) {
  if (queue.length >= MAX_QUEUE) {
    return Promise.reject(Object.assign(new Error('写入队列已满'), { code: 'SERVER_BUSY' }));
  }
  return new Promise((resolve, reject) => {
    queue.push({ task, resolve: /** @type {(v: unknown) => void} */ (resolve), reject });
    drain();
  });
}

/**
 * 真正的落盘：写 tmp → rename → 失效缓存。必须在队列内部调用。
 * @param {string} file
 * @param {{ version: number, items: unknown[] }} data
 */
async function writeNow(file, data) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  try {
    await rename(tmp, file);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
  invalidate(file);
  return data;
}

/**
 * 整体覆盖写一个数据文件。
 * @param {string} file
 * @param {{ items: unknown[] }} data
 */
export function writeData(file, data) {
  return enqueue(() => writeNow(file, { version: DATA_VERSION, items: data.items }));
}

/**
 * 追加一条事件，并在同一个队列任务里读-改-写，避免并发覆盖。
 * @param {string} file
 * @param {unknown} event
 */
export function appendEvent(file, event) {
  return enqueue(async () => {
    const db = await readData(file);
    const items = [...db.items, event];
    const trimmed = items.length > MAX_EVENTS ? items.slice(items.length - MAX_EVENTS) : items;
    return writeNow(file, { version: DATA_VERSION, items: trimmed });
  });
}
