// @ts-check
/**
 * 进程入口：构建应用、扫描插件、监听端口、处理退出信号。
 *
 * 装配逻辑在 app.js。这里只做"进程级"的事——端口、信号、启动扫描。
 * 两者分开的理由：测试不需要端口，也不需要信号处理器。
 */
import { buildApp } from './app.js';
import { discoverPlugins } from './discover.js';

const PORT = Number(process.env.PORT ?? 3000);
const HOST = '127.0.0.1';

const app = await buildApp();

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
