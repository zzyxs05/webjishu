// @ts-check
/**
 * 数据读取 + 内存缓存。
 *
 * 文件格式恒定：{ "version": 1, "items": [] }（ARCHITECTURE §9.1）
 * version 不匹配时拒绝继续，不做静默兼容。
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 当前数据格式版本 */
export const DATA_VERSION = 1;

/**
 * 数据目录。默认是仓库下的 data/；设置 WB_DATA_DIR 可指到别处。
 * 这个环境变量是给测试用的：inject 测试要能在一个干净的临时目录里跑，
 * 而不是每次都把开发时攒的 data/ 搅乱。
 */
const DATA_DIR = process.env.WB_DATA_DIR
  ? resolve(process.env.WB_DATA_DIR)
  : fileURLToPath(new URL('../../data/', import.meta.url));

export const PLUGINS_FILE = resolve(DATA_DIR, 'plugins.json');
export const EVENTS_FILE = resolve(DATA_DIR, 'events.json');

/** @typedef {{ version: number, items: any[] }} DataFile */

/** 写成功后由 write.js 失效；读操作只碰这里 */
const cache = new Map();

/**
 * 读取一个数据文件。不存在时返回空结构（首次运行），不自动落盘。
 * @param {string} file
 * @returns {Promise<DataFile>}
 */
export async function readData(file) {
  const hit = cache.get(file);
  if (hit) return hit;

  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') {
      const empty = { version: DATA_VERSION, items: [] };
      cache.set(file, empty);
      return empty;
    }
    throw err;
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`数据文件损坏，无法解析：${file}`);
  }

  if (parsed === null || typeof parsed !== 'object' || parsed.version !== DATA_VERSION) {
    throw new Error(
      `数据文件版本不受支持：${file} 期望 version=${DATA_VERSION}，实际 ${JSON.stringify(parsed?.version)}`,
    );
  }
  if (!Array.isArray(parsed.items)) {
    throw new Error(`数据文件结构错误（items 必须是数组）：${file}`);
  }

  cache.set(file, parsed);
  return parsed;
}

/**
 * 写操作完成后必须调用，否则读到旧数据。
 * @param {string} file
 */
export function invalidate(file) {
  cache.delete(file);
}
