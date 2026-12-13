import { admin } from '@netlify/identity';
import { randomBytes } from 'node:crypto';

export interface IdentityAdmin {
  /** Legt ein Login an (bestätigt, mit Zufallspasswort). Existiert es schon, wird die vorhandene ID geliefert. */
  ensureUser(email: string, name: string): Promise<string | null>;
  deleteUserByEmail(email: string): Promise<void>;
  listEmails(): Promise<Map<string, { id: string; lastSignInAt?: string }>>;
}

async function findByEmail(email: string) {
  const mail = email.toLowerCase();
  for (let page = 1; page <= 20; page++) {
    const users = await admin.listUsers({ page, perPage: 100 });
    const hit = users.find((u) => (u.email ?? '').toLowerCase() === mail);
    if (hit) return hit;
    if (users.length < 100) break;
  }
  return null;
}

export const netlifyIdentityAdmin: IdentityAdmin = {
  async ensureUser(email, name) {
    const existing = await findByEmail(email);
    if (existing) return existing.id;
    const user = await admin.createUser({
      email,
      password: randomBytes(24).toString('base64url'),
      data: { user_metadata: { full_name: name } },
    });
    return user.id;
  },
  async deleteUserByEmail(email) {
    const existing = await findByEmail(email);
    if (existing) await admin.deleteUser(existing.id);
  },
  async listEmails() {
    const map = new Map<string, { id: string; lastSignInAt?: string }>();
    for (let page = 1; page <= 20; page++) {
      const users = await admin.listUsers({ page, perPage: 100 });
      for (const u of users) if (u.email) map.set(u.email.toLowerCase(), { id: u.id, lastSignInAt: u.lastSignInAt });
      if (users.length < 100) break;
    }
    return map;
  },
};

let current: IdentityAdmin = netlifyIdentityAdmin;
export const identityAdmin = (): IdentityAdmin => current;
/** Nur für Tests. */
export function setIdentityAdmin(a: IdentityAdmin): void {
  current = a;
}
