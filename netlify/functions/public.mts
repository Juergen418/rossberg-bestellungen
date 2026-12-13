import type { Config, Context } from '@netlify/functions';
import { env } from '../../server/env';
import { assertSameOrigin, errorResponse, json, readJson } from '../../server/http';
import { publicInfo, submitPublicOrder, validatePublicOrder } from '../../server/public';

// Öffentliches Bestellformular: ohne Login, mit Ratenbegrenzung, Honeypot und Mindestausfüllzeit
export default async (req: Request, context: Context) => {
  const url = new URL(req.url);
  try {
    if (req.method === 'GET' && url.pathname === '/api/public/info') return json(await publicInfo());
    if (req.method === 'POST' && url.pathname === '/api/public/bestellung') {
      assertSameOrigin(req);
      const body = await readJson(req, 50_000);
      const input = validatePublicOrder(body);
      if (input) await submitPublicOrder(input, context.ip ?? null, env('APP_URL') ?? url.origin);
      return json({ ok: true });
    }
    return json({ message: 'Unbekannte Adresse' }, 404);
  } catch (e) {
    return errorResponse(e);
  }
};

export const config: Config = {
  path: '/api/public/*',
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
