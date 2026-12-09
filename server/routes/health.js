// @ts-check
import { PLUGINS_FILE, readData } from '../store/read.js';
import { PROTOCOL_VERSION } from '../../contract/messages.js';
import { healthSchema } from '../schemas.js';

const STARTED_AT = Date.now();

/** @type {import('fastify').FastifyPluginAsync} */
export default async function healthRoutes(app) {
  app.get('/health', { schema: { response: { 200: healthSchema } } }, async () => {
    const db = await readData(PLUGINS_FILE);
    return {
      status: 'ok',
      uptime: Math.round((Date.now() - STARTED_AT) / 100) / 10,
      protocolVersion: PROTOCOL_VERSION,
      plugins: db.items.length,
    };
  });
}
