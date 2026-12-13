import type { Config } from '@netlify/functions';
import { getUser } from '@netlify/identity';
import { buildApi } from '../../server/api';
import { resolveAuth } from '../../server/auth';
import { assertSameOrigin, errorResponse, json, readJson } from '../../server/http';

const router = buildApi();

// Interne API: nur für angemeldete Mitglieder (Netlify Identity + Tabelle members)
export default async (req: Request) => {
  try {
    assertSameOrigin(req);
    const user = await getUser();
    if (!user) return json({ message: 'Nicht angemeldet' }, 401);
    const fullName = (user.userMetadata?.['full_name'] as string | undefined) ?? user.name ?? null;
    const auth = await resolveAuth(user.email, user.id, fullName);
    if (!auth) return json({ message: 'Für diese E-Mail-Adresse ist kein Zugang freigeschaltet.' }, 403);
    const url = new URL(req.url);
    const body = req.method === 'GET' || req.method === 'DELETE' ? {} : await readJson(req);
    const result = await router.handle({ req, query: url.searchParams, body, auth }, url.pathname);
    return json(result);
  } catch (e) {
    return errorResponse(e);
  }
};

export const config: Config = {
  path: '/api/*',
  excludedPath: ['/api/public/*'],
};
