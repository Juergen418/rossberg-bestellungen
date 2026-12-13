// Lokaler Testserver: liefert den Angular-Build aus und leitet /api auf die echten Handler um.
// Netlify Identity wird hier nur nachgestellt. Nicht für den Betrieb gedacht.
import { NetlifyDB } from '@netlify/database-dev';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import pg from 'pg';
import { buildApi } from '../server/api';
import { resolveAuth } from '../server/auth';
import { setPool } from '../server/db';
import { errorResponse, json } from '../server/http';
import { setIdentityAdmin } from '../server/identity-admin';
import { publicInfo, submitPublicOrder, validatePublicOrder } from '../server/public';

const PORT = Number(process.env['PORT'] ?? 8888);
const DIST = join(process.cwd(), 'dist/rossberg-bestellungen/browser');
process.env['ADMIN_EMAILS'] = process.env['ADMIN_EMAILS'] ?? 'admin@test.ch';

const db = new NetlifyDB({ logger: () => undefined });
const url = await db.start();
await db.applyMigrations('netlify/database/migrations');
setPool(new pg.Pool({ connectionString: url, max: 1 }));
setIdentityAdmin({ ensureUser: async () => 'x', deleteUserByEmail: async () => undefined, listEmails: async () => new Map() });
const api = buildApi();

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwtFor = (email: string) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: `id-${email}`, email, exp: Math.floor(Date.now() / 1000) + 3600, app_metadata: {}, user_metadata: { full_name: email.split('@')[0] } })}.sig`;
const emailFromJwt = (t: string | undefined) => {
  try {
    return JSON.parse(Buffer.from(t!.split('.')[1], 'base64url').toString()).email as string;
  } catch {
    return null;
  }
};

async function body(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString();
}

async function send(res: ServerResponse, r: Response) {
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
}

const TYPES: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

createServer(async (req, res) => {
  const u = new URL(req.url!, `http://localhost:${PORT}`);
  const raw = req.method === 'GET' ? '' : await body(req);
  const request = new Request(u, { method: req.method, headers: req.headers as any, body: raw || undefined });
  try {
    if (u.pathname.startsWith('/.netlify/identity/')) {
      const p = u.pathname.replace('/.netlify/identity', '');
      if (p === '/settings') return send(res, json({ autoconfirm: false, disable_signup: true, external: { email: true } }));
      if (p === '/token') {
        const f = new URLSearchParams(raw);
        const email = f.get('username') ?? emailFromJwt(f.get('refresh_token') ?? '') ?? '';
        if (f.get('password') === 'falsch') return send(res, json({ error: 'invalid_grant', error_description: 'No user found with that email, or password invalid.' }, 400));
        const t = jwtFor(email);
        return send(res, json({ access_token: t, token_type: 'bearer', expires_in: 3600, refresh_token: t }));
      }
      if (p === '/user') {
        const email = emailFromJwt(req.headers.authorization?.replace('Bearer ', ''));
        return send(res, json({ id: `id-${email}`, email, aud: '', role: '', app_metadata: { provider: 'email' }, user_metadata: { full_name: email?.split('@')[0] }, confirmed_at: new Date().toISOString(), created_at: new Date().toISOString() }));
      }
      if (p === '/recover' || p === '/logout') return send(res, json({}));
      return send(res, json({}, 404));
    }
    if (u.pathname === '/api/public/info') return send(res, json(await publicInfo()));
    if (u.pathname === '/api/public/bestellung') {
      const input = validatePublicOrder(JSON.parse(raw));
      if (input) await submitPublicOrder(input, '127.0.0.1', `http://localhost:${PORT}`);
      return send(res, json({ ok: true }));
    }
    if (u.pathname.startsWith('/api/')) {
      const cookie = /nf_jwt=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
      const auth = await resolveAuth(emailFromJwt(cookie));
      if (!auth) return send(res, json({ message: 'Nicht angemeldet' }, 401));
      const result = await api.handle({ req: request, query: u.searchParams, body: raw ? JSON.parse(raw) : {}, auth }, u.pathname);
      return send(res, json(result));
    }
    let file = join(DIST, decodeURIComponent(u.pathname));
    try {
      if (!(await stat(file)).isFile()) throw new Error();
    } catch {
      file = join(DIST, 'index.html');
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(await readFile(file));
  } catch (e) {
    return send(res, errorResponse(e));
  }
}).listen(PORT, () => console.log(`Testserver auf http://localhost:${PORT}`));
