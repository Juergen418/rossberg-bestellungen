export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public data?: unknown,
  ) {
    super(message);
  }
}

export const bad = (msg: string) => new HttpError(400, msg);
export const notFound = (msg = 'Nicht gefunden') => new HttpError(404, msg);
export const conflict = (msg: string, data?: unknown) => new HttpError(409, msg, data);
export const forbidden = (msg = 'Keine Berechtigung') => new HttpError(403, msg);

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError) return json({ message: e.message, data: e.data ?? null }, e.status);
  const status = (e as { status?: number })?.status;
  if (status === 401 || status === 403) return json({ message: 'Nicht angemeldet' }, status);
  console.error(e);
  return json({ message: 'Interner Fehler' }, 500);
}

export async function readJson(req: Request, maxBytes = 2_000_000): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > maxBytes) throw bad('Anfrage zu gross');
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw bad('Ungültige Daten');
  }
}

/** Schutz gegen CSRF bei Cookie-Authentifizierung: schreibende Anfragen nur von der eigenen Seite. */
export function assertSameOrigin(req: Request): void {
  if (req.method === 'GET' || req.method === 'HEAD') return;
  const origin = req.headers.get('origin');
  if (!origin) return; // z.B. Server-zu-Server; Browser senden bei POST/PUT/DELETE immer Origin
  const own = new URL(req.url).origin;
  if (origin !== own) throw forbidden('Ungültige Herkunft der Anfrage');
}

export function str(v: unknown, max = 500): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  return s.slice(0, max);
}

export function int(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
}

export function bool(v: unknown): boolean {
  return v === true || v === 'true' || v === 1;
}
