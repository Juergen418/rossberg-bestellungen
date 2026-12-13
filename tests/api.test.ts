import { NetlifyDB } from '@netlify/database-dev';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApi } from '../server/api';
import { resolveAuth, type Auth } from '../server/auth';
import { setPool } from '../server/db';
import { mailLog } from '../server/email';
import { HttpError } from '../server/http';
import { setIdentityAdmin } from '../server/identity-admin';
import { submitPublicOrder, validatePublicOrder } from '../server/public';

let db: NetlifyDB;
let pool: pg.Pool;
const api = buildApi();
let admin: Auth;

async function call(method: string, path: string, body: Record<string, unknown> = {}, auth: Auth = admin): Promise<any> {
  const url = new URL(`https://test.local${path}`);
  return api.handle({ req: new Request(url, { method }), query: url.searchParams, body, auth }, url.pathname);
}

async function expectHttp(p: Promise<unknown>, status: number) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof HttpError && e.status === status);
}

beforeAll(async () => {
  db = new NetlifyDB({ logger: () => undefined });
  const url = await db.start();
  await db.applyMigrations('netlify/database/migrations');
  pool = new pg.Pool({ connectionString: url, max: 1 });
  setPool(pool);
  setIdentityAdmin({
    ensureUser: async () => 'identity-1',
    deleteUserByEmail: async () => undefined,
    listEmails: async () => new Map(),
  });
  process.env['ADMIN_EMAILS'] = 'chef@example.ch';
  admin = (await resolveAuth('Chef@Example.ch', 'id-chef', 'Chef'))!;
});

afterAll(async () => {
  await pool?.end();
  await db?.stop();
});

describe('API', () => {
  it('legt den ersten Admin über ADMIN_EMAILS an und sperrt Unbekannte', async () => {
    expect(admin.role).toBe('admin');
    expect(await resolveAuth('fremd@example.ch')).toBeNull();
  });

  it('importiert Betreuer, Kunden, Preise und eine Saison', async () => {
    const res = await call('POST', '/api/admin/import', {
      betreuer: ['Billie', 'Jürg'],
      customers: [
        { kundennummer: 1001, name: 'Acker', vorname: 'Brigitte', plz: '8307', ort: 'Effretikon', email: 'bigi@example.ch', kategorie: 'Zahlkunde', betreuer: 'Billie' },
        { kundennummer: 1002, name: 'Aebi', vorname: 'Denise', plz: '8630', ort: 'Rüti', kategorie: 'Intern', betreuer: 'Jürg' },
        { kundennummer: 1003, name: 'Alt', vorname: 'Erika', kategorie: 'Passiv', archiviert: true },
      ],
      settings: { saiFil: { preis: 52, gewichtKg: 0.2 }, saiGan: { preis: 36, preisIntern: 29, gewichtKg: 0.6 }, forFil: { preis: 46, gewichtKg: 0.19 }, forGan: { preis: 32, preisIntern: 26, gewichtKg: 0.5 } },
      orders: { seasonName: 'Ostern 2027', jahr: 2027, rows: [{ kundennummer: 1001, liefertag: 'Mittwoch', be: { forFil: { stk: 4 } } }] },
    });
    expect(res).toMatchObject({ kunden: 3, bestellungen: 1, preise: true });
    const boot = await call('GET', '/api/bootstrap');
    expect(boot.betreuer.map((b: any) => b.name)).toEqual(['Billie', 'Jürg']);
    expect(boot.seasons[0]).toMatchObject({ name: 'Ostern 2027', aktiv: true });
  });

  it('listet die Bestellungen der Saison inklusive aller aktiven Kunden', async () => {
    const boot = await call('GET', '/api/bootstrap');
    const rows = await call('GET', `/api/seasons/${boot.seasons[0].id}/orders`);
    expect(rows.map((r: any) => r.customer.name)).toEqual(['Acker', 'Aebi']);
    expect(rows[0].order.be.forFil.stk).toBe(4);
    expect(rows[0].order.liefertag).toBe('Mittwoch');
  });

  it('speichert Änderungen mit Versionsprüfung und schützt Intern-Filets', async () => {
    const boot = await call('GET', '/api/bootstrap');
    const rows = await call('GET', `/api/seasons/${boot.seasons[0].id}/orders`);
    const intern = rows.find((r: any) => r.customer.kategorie === 'Intern').order;
    const res = await call('PUT', `/api/orders/${intern.id}`, { version: intern.version, be: { saiFil: { stk: 3 }, forGan: { stk: 2 } } });
    expect(res.order.be.saiFil.stk).toBeNull();
    expect(res.order.be.forGan.stk).toBe(2);
    await expectHttp(call('PUT', `/api/orders/${intern.id}`, { version: intern.version, bemerkung: 'alt' }), 409);
  });

  it('setzt beim Abschliessen die Ampel wie im Excel', async () => {
    const boot = await call('GET', '/api/bootstrap');
    const rows = await call('GET', `/api/seasons/${boot.seasons[0].id}/orders`);
    let o = rows[0].order;
    let r = await call('PUT', `/api/orders/${o.id}`, { version: o.version, be: { forFil: { stk: 4, kg: 1 } } });
    r = await call('POST', `/api/orders/${o.id}/status`, { bereich: 'bestellung', aktion: 'abschliessen', version: r.order.version });
    expect(r.order.beStatus).toBe(3);
    await expectHttp(call('PUT', `/api/orders/${o.id}`, { version: r.order.version, be: { forFil: { stk: 4 } } }), 409);
    r = await call('POST', `/api/orders/${o.id}/status`, { bereich: 'bestellung', aktion: 'bearbeiten', version: r.order.version });
    r = await call('PUT', `/api/orders/${o.id}`, { version: r.order.version, be: { forFil: { stk: 4 } } });
    r = await call('POST', `/api/orders/${o.id}/status`, { bereich: 'bestellung', aktion: 'abschliessen', version: r.order.version });
    expect(r.order.beStatus).toBe(2);
    r = await call('PUT', `/api/orders/${o.id}`, { version: r.order.version, li: { forFil: { stk: 4, kg: 0.8 } } });
    r = await call('POST', `/api/orders/${o.id}/status`, { bereich: 'lieferung', aktion: 'abschliessen', version: r.order.version });
    expect(r.order.liStatus).toBe(2);
    o = r.order;
    const rep = await call('GET', `/api/seasons/${boot.seasons[0].id}/report`);
    expect(rep.report.tage.Mittwoch.geliefert.forFil).toEqual({ stk: 4, kg: 0.8 });
    expect(rep.report.umsatzBezahlt).toBeCloseTo(0.8 * 46, 2);
  });

  it('Betreuer dürfen keine Admin-Funktionen nutzen', async () => {
    await pool.query("INSERT INTO members (email, name, role) VALUES ('rolf@example.ch', 'Rolf', 'betreuer')");
    const rolf = (await resolveAuth('rolf@example.ch'))!;
    await expectHttp(call('GET', '/api/admin/members', {}, rolf), 403);
    expect((await call('GET', '/api/customers', {}, rolf)).length).toBe(3);
  });

  it('verwaltet Kunden und legt für Neue die Bestellzeile an', async () => {
    const c = await call('POST', '/api/customers', { name: 'Berchtold', vorname: 'Hans', email: 'Hans@Example.ch', kategorie: 'Helfer' });
    expect(c.kundennummer).toBe(1004);
    expect(c.email).toBe('hans@example.ch');
    const boot = await call('GET', '/api/bootstrap');
    const rows = await call('GET', `/api/seasons/${boot.seasons[0].id}/orders`);
    const row = rows.find((r: any) => r.customer.id === c.id);
    expect(row.order.gratis).toBe(true);
  });

  it('Webformular: bekannter Kunde per E-Mail, dann Konflikt, dann Neukunde', async () => {
    const base = {
      vorname: 'Brigitte',
      name: 'Acker',
      strasse: 'Neue Strasse 1',
      plz: '8307',
      ort: 'Effretikon',
      email: 'BIGI@example.ch',
      liefertag: 'Donnerstag',
      datenschutz: true,
      gestartet: Date.now() - 10_000,
      produkte: { saiGan: { menge: 2, einheit: 'stk' }, forFil: { menge: '1,5', einheit: 'kg' } },
    };
    // Acker hat schon eine Bestellung: Konflikt, nichts wird überschrieben
    mailLog.length = 0;
    await submitPublicOrder(validatePublicOrder(base)!, '1.2.3.4', 'https://app.example.ch');
    const boot = await call('GET', '/api/bootstrap');
    let rows = await call('GET', `/api/seasons/${boot.seasons[0].id}/orders`);
    const acker = rows.find((r: any) => r.customer.name === 'Acker').order;
    expect(acker.webStatus).toBe('konflikt');
    expect(acker.be.forFil.stk).toBe(4);
    expect(mailLog.map((m) => m.to[0])).toEqual(['bigi@example.ch', 'chef@example.ch']);
    const detail = await call('GET', `/api/orders/${acker.id}`);
    expect(detail.submissions[0].daten.abweichungen.Strasse.neu).toBe('Neue Strasse 1');

    // Übernehmen: Mengen werden eingetragen, Bestellung wieder offen
    const after = await call('POST', `/api/submissions/${detail.submissions[0].id}/uebernehmen`);
    expect(after.order.be.saiGan.stk).toBe(2);
    expect(after.order.be.forFil.kg).toBe(1.5);
    expect(after.order.beStatus).toBe(0);
    expect(after.order.webStatus).toBeNull();

    // Bekannt über Name + PLZ, Bestellung leer: direkt eingetragen
    await submitPublicOrder(validatePublicOrder({ ...base, vorname: 'Denise', name: 'Äbi', plz: '8630', email: 'denise@example.ch', produkte: { saiGan: { menge: 1, einheit: 'stk' } } })!, null, 'https://x');
    rows = await call('GET', `/api/seasons/${boot.seasons[0].id}/orders`);
    // Aebi hat bereits forGan aus dem Test oben, also Konflikt; der Abgleich über Name und PLZ hat gegriffen
    const aebi = rows.filter((r: any) => r.customer.name === 'Aebi');
    expect(aebi.length).toBe(1);
    expect(rows.some((r: any) => r.customer.name === 'Äbi')).toBe(false);
    expect(aebi[0].order.webStatus).toBe('konflikt');

    // Neukunde
    await submitPublicOrder(validatePublicOrder({ ...base, vorname: 'Neu', name: 'Kundin', email: 'neu@example.ch', bemerkung: 'Bitte filetieren' })!, null, 'https://x');
    rows = await call('GET', `/api/seasons/${boot.seasons[0].id}/orders`);
    const neu = rows.find((r: any) => r.customer.name === 'Kundin');
    expect(neu.customer.quelle).toBe('web');
    expect(neu.order.webStatus).toBe('neu');
    expect(neu.order.bemerkung).toMatch(/^Neukunde \(Webformular\)\. Webformular .*: Bitte filetieren$/);
    expect(neu.order.be.saiGan.stk).toBe(2);
  });

  it('Webformular: Honeypot und zu schnelles Absenden werden still verworfen, Fehler verständlich gemeldet', () => {
    const ok = { vorname: 'A', name: 'B', strasse: 'C 1', plz: '8000', ort: 'Z', email: 'a@b.ch', liefertag: 'Mittwoch', datenschutz: true, gestartet: Date.now() - 5000, produkte: { forGan: { menge: 1 } } };
    expect(validatePublicOrder({ ...ok, website: 'spam' })).toBeNull();
    expect(validatePublicOrder({ ...ok, gestartet: Date.now() })).toBeNull();
    expect(() => validatePublicOrder({ ...ok, produkte: {} })).toThrow(/mindestens eine/);
    expect(() => validatePublicOrder({ ...ok, email: 'kaputt' })).toThrow(/E-Mail/);
    expect(() => validatePublicOrder({ ...ok, produkte: { forGan: { menge: 1.5, einheit: 'stk' } } })).toThrow(/ganze/);
  });

  it('neue Saison übernimmt Preise und legt alle aktiven Kunden an', async () => {
    const res = await call('POST', '/api/admin/seasons', { name: 'Ostern 2028', jahr: 2028 });
    const s = await call('GET', `/api/seasons/${res.id}`);
    expect(s.season.aktiv).toBe(true);
    expect(s.settings.saiGan.preisIntern).toBe(29);
    const rows = await call('GET', `/api/seasons/${res.id}/orders`);
    expect(rows.length).toBe(4); // Acker, Aebi, Berchtold, Kundin (Alt ist archiviert)
    expect(rows.every((r: any) => r.order.beStatus === 0)).toBe(true);
  });

  it('Mitglieder anlegen, Rolle ändern, sich nicht selbst aussperren', async () => {
    const m = await call('POST', '/api/admin/members', { email: 'Silke@Example.ch', name: 'Silke', role: 'betreuer' });
    const list = await call('GET', '/api/admin/members');
    expect(list.find((x: any) => x.id === m.id).email).toBe('silke@example.ch');
    await expectHttp(call('PUT', `/api/admin/members/${admin.memberId}`, { role: 'betreuer' }), 403);
    await call('PUT', `/api/admin/members/${m.id}`, { role: 'admin', name: 'Silke' });
    expect((await resolveAuth('silke@example.ch'))!.role).toBe('admin');
  });
});
