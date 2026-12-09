// @ts-check
import { EVENTS_FILE, readData } from '../store/read.js';
import { EVENTS } from '../../contract/messages.js';
import { errorSchema, eventListSchema } from '../schemas.js';

const TYPE_VALUES = Object.values(EVENTS);

/** @type {import('fastify').FastifyPluginAsync} */
export default async function eventsRoutes(app) {
  app.get(
    '/events',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            pluginId: { type: 'string', pattern: '^[a-z][a-z0-9-]{2,31}$' },
            type: { type: 'string', enum: TYPE_VALUES },
            limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
          },
        },
        response: { 200: eventListSchema, 400: errorSchema },
      },
    },
    async (request) => {
      const query = /** @type {{ pluginId?: string, type?: string, limit?: number }} */ (request.query);
      const limit = query.limit ?? 50;

      const db = await readData(EVENTS_FILE);
      let items = db.items;
      if (query.pluginId) items = items.filter((e) => e.pluginId === query.pluginId);
      if (query.type) items = items.filter((e) => e.type === query.type);

      // 最新在前，便于内核与调试面板直接消费
      const newestFirst = [...items].reverse();
      return { items: newestFirst.slice(0, limit), total: items.length };
    },
  );
}
