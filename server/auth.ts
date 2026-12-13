import { one, q } from './db';
import { adminEmails } from './env';

export type Role = 'admin' | 'betreuer';

export interface Auth {
  memberId: number;
  email: string;
  name: string;
  role: Role;
  betreuerId: number | null;
}

/**
 * Ermittelt Rolle und Betreuer-Zuordnung aus der Tabelle members.
 * Wer in ADMIN_EMAILS steht, wird beim ersten Login automatisch als Admin angelegt (Erstzugang).
 */
export async function resolveAuth(email: string | undefined | null, identityId?: string | null, name?: string | null): Promise<Auth | null> {
  const mail = (email ?? '').trim().toLowerCase();
  if (!mail) return null;
  let row = await one<{ id: number; email: string; name: string; role: Role; betreuer_id: number | null; aktiv: boolean; identity_id: string | null }>(
    'SELECT id, email, name, role, betreuer_id, aktiv, identity_id FROM members WHERE lower(email) = $1',
    [mail],
  );
  if (!row && adminEmails().includes(mail)) {
    row = await one(
      `INSERT INTO members (email, name, role, identity_id) VALUES ($1, $2, 'admin', $3)
       ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
       RETURNING id, email, name, role, betreuer_id, aktiv, identity_id`,
      [mail, name || mail, identityId ?? null],
    );
  }
  if (!row || !row.aktiv) return null;
  if (identityId && row.identity_id !== identityId) {
    await q('UPDATE members SET identity_id = $1, updated_at = NOW() WHERE id = $2', [identityId, row.id]);
  }
  return { memberId: row.id, email: row.email, name: row.name, role: row.role, betreuerId: row.betreuer_id };
}
