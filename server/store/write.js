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
import { ERROR_CODES } from '../../contract/messages.js';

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
    // 必须带上 statusCode，否则全局错误处理器会把它兜成 500，契约要求的是 503
    const err = Object.assign(new Error('写入队列已满'), {
      code: 'SERVER_BUSY',
      statusCode: ERROR_CODES.SERVER_BUSY,
    });
    return Promise.reject(err);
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
}

/**
 * 读-改-写，整个过程在同一个队列任务里完成。
 *
 * 路由层原本是"先 readData 再 writeData"，那是队列外的读改写。缓存命中时
 * 大家拿到同一个对象，看上去没事；但缓存是冷的（服务刚起，或上一次写入刚把它
 * 失效）时，两个并发请求会各自解析出一份独立副本，后写的把先写的整份盖掉。
 * 副本要在队列里拿，不能在队列外拿。
 *
 * @template T
 * @param {string} file
 * @param {(items: any[]) => T | Promise<T>} mutate 在副本上原地修改；返回 null 表示不落盘
 * @returns {Promise<T | null>}
 */
export function updateData(file, mutate) {
  return enqueue(async () => {
    const db = await readData(file);
    // 用浅副本：写失败时缓存里那份原数据不能已经被改脏
    const items = [...db.items];
    const result = await mutate(items);
    if (result === null) return null;
    await writeNow(file, { version: DATA_VERSION, items });
    return result;
  });
}

/**
 * 追加一条事件，超出上限时丢弃最旧的。
 * @param {string} file
 * @param {unknown} event
 * @returns {Promise<number>} 落盘后的总条数
 */
export function appendEvent(file, event) {
  return updateData(file, (items) => {
    items.push(event);
    if (items.length > MAX_EVENTS) items.splice(0, items.length - MAX_EVENTS);
    return items.length;
  });
}
