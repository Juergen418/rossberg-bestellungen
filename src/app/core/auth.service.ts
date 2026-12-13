import { Injectable, signal } from '@angular/core';
import {
  acceptInvite,
  getUser,
  handleAuthCallback,
  login,
  logout,
  onAuthChange,
  requestPasswordRecovery,
  updateUser,
  type User,
} from '@netlify/identity';

type Pending = { type: 'invite'; token: string } | { type: 'recovery' } | null;

/** Anmeldung über Netlify Identity (E-Mail und Passwort). */
@Injectable({ providedIn: 'root' })
export class AuthService {
  readonly user = signal<User | null>(null);
  readonly pending = signal<Pending>(null);
  readonly callbackFehler = signal<string | null>(null);

  async init(): Promise<void> {
    try {
      const r = await handleAuthCallback();
      if (r?.type === 'invite' && r.token) this.pending.set({ type: 'invite', token: r.token });
      else if (r?.type === 'recovery') this.pending.set({ type: 'recovery' });
    } catch (e) {
      this.callbackFehler.set(this.text(e));
    }
    try {
      this.user.set(await getUser());
    } catch {
      this.user.set(null);
    }
    try {
      onAuthChange((_event, u) => this.user.set(u));
    } catch {
      // Identity lokal nicht verfügbar
    }
  }

  async login(email: string, passwort: string): Promise<void> {
    const u = await login(email.trim(), passwort);
    this.user.set(u);
  }

  async logout(): Promise<void> {
    try {
      await logout();
    } finally {
      this.user.set(null);
    }
  }

  async passwortSetzen(passwort: string): Promise<void> {
    const p = this.pending();
    if (p?.type === 'invite') {
      this.user.set(await acceptInvite(p.token, passwort));
    } else {
      this.user.set(await updateUser({ password: passwort }));
    }
    this.pending.set(null);
  }

  async passwortVergessen(email: string): Promise<void> {
    await requestPasswordRecovery(email.trim());
  }

  text(e: unknown): string {
    const msg = e instanceof Error ? e.message : String(e);
    const status = (e as { status?: number })?.status;
    if (status === 429) return 'Es wurde gerade schon eine E-Mail verschickt. Bitte etwas warten und den Posteingang prüfen.';
    if (/invalid_grant|invalid login|No user found/i.test(msg)) return 'E-Mail oder Passwort ist falsch.';
    if (/not confirmed/i.test(msg)) return 'Das Konto ist noch nicht bestätigt.';
    if (/Identity/i.test(msg) && /not|missing|configured/i.test(msg)) return 'Die Anmeldung ist auf dieser Umgebung noch nicht eingerichtet.';
    return msg || 'Unbekannter Fehler';
  }
}
