import { NetlifyDB } from '@netlify/database-dev';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normalizeLines } from '../shared/logic';
import { jahreInText, parsePassivListe } from '../shared/passiv-import';
import { findeDubletten, passivFische, passivStatus, pruefePassiv, saleBetrag, saleStatus, vergleiche } from '../shared/passiv';
import { buildApi } from '../server/api';
import { resolveAuth, type Auth } from '../server/auth';
import { setPool } from '../server/db';
import { HttpError } from '../server/http';
import { setIdentityAdmin } from '../server/identity-admin';

const PREISE = { saiFil: { preis: 52, preisIntern: null, gewichtKg: 0.2 }, saiGan: { preis: 36, preisIntern: 29, gewichtKg: 0.6 }, forFil: { preis: 46, preisIntern: null, gewichtKg: 0.19 }, forGan: { preis: 32, preisIntern: 26, gewichtKg: 0.5 } };

describe('Fachlogik Passiv und Verkauf', () => {
  it('liest Jahre aus den Zahlungsvermerken', () => {
    expect(jahreInText('bez. 2025')).toEqual([2025]);
    expect(jahreInText('bez. 2025/26')).toEqual([2025, 2026]);
    expect(jahreInText('bez. 2025 /26/27')).toEqual([2025, 2026, 2027]);
    expect(jahreInText('200 bez,2025')).toEqual([2025]);
    expect(jahreInText('neu 2024')).toEqual([2024]);
    expect(jahreInText(null)).toEqual([]);
  });

  it('zählt Passivfische: ganze Forelle 1, Filet 0.5', () => {
    expect(passivFische(normalizeLines({ paForGan: { stk: 4 } }))).toBe(4);
    expect(passivFische(normalizeLines({ paForFil: { stk: 8 } }))).toBe(4);
    expect(passivFische(normalizeLines({ paForGan: { stk: 2 }, paForFil: { stk: 4 } }))).toBe(4);
    expect(passivFische(normalizeLines({ paForGan: { kg: 1 } }), PREISE)).toBe(2);
  });

  it('prüft den Passivanspruch', () => {
    const m = { id: 1, customerId: 1, jahr: 2026, art: 'Passiv' as const, beitrag: 70, bezahlt: true, bezahltAm: null, anspruchFische: 4, gekuendigt: false, bemerkung: null, quelle: 'x' };
    expect(pruefePassiv(passivStatus(2026, [], []), 2).stufe).toBe('fehler');
    expect(pruefePassiv(passivStatus(2026, [], []), 0).stufe).toBe('keine');
    expect(pruefePassiv(passivStatus(2026, [m], []), 4).stufe).toBe('ok');
    expect(pruefePassiv(passivStatus(2026, [m], [{ quelle: 'Ostern', fische: 2, geliefert: true }]), 4).stufe).toBe('fehler');
    expect(pruefePassiv(passivStatus(2026, [{ ...m, bezahlt: false }], []), 4).stufe).toBe('warnung');
    expect(pruefePassiv(passivStatus(2025, [m], []), 4).stufe).toBe('fehler');
  });

  it('erkennt Dubletten mit Tippfehlern, Spitznamen und vertauschten Namen', () => {
    expect(vergleiche({ name: 'Rohner', vorname: 'Vreni' }, { name: 'Rohner', vorname: 'Verena' })?.stufe).toBe('sicher');
    expect(vergleiche({ name: 'Bucheger', vorname: 'Claudia', plz: '8309' }, { name: 'Buchegger', vorname: 'Claudia', plz: '8309' })?.stufe).toBe('wahrscheinlich');
    expect(vergleiche({ name: 'Dieter', vorname: 'Burkhalter' }, { name: 'Burkhalter', vorname: 'Dieter' })?.stufe).toBe('wahrscheinlich');
    expect(vergleiche({ name: 'Hämmig', vorname: 'Dölf' }, { name: 'Haemmig', vorname: 'Adolf' })?.stufe).toBe('sicher');
    expect(vergleiche({ name: 'Huber', vorname: 'Paul' }, { name: 'Huber', vorname: 'Sibylle' })).toBeNull();
    expect(vergleiche({ name: 'A', vorname: 'B', email: 'x@y.ch' }, { name: 'A', vorname: 'B', email: 'X@y.ch' })?.stufe).toBe('sicher');
    const g = findeDubletten([
      { id: 1, name: 'Meyer', vorname: 'Michael', plz: '8625' },
      { id: 2, name: 'Meyer', vorname: 'Michael', plz: '8625' },
      { id: 3, name: 'Müller', vorname: 'Armin' },
    ]);
    expect(g).toHaveLength(1);
    expect(g[0].personen.map((p) => p.id)).toEqual([1, 2]);
  });

  it('berechnet Verkaufsbeträge nach Art und Rabatt', () => {
    const li = normalizeLines({ forFil: { stk: 4, kg: 1 }, saiGan: { stk: 1, kg: 0.5 }, paForGan: { stk: 4, kg: 2 } });
    expect(saleBetrag(li, 'Verkauf', 0, 'Zahlkunde', PREISE)).toMatchObject({ listenwert: 64, betrag: 64 });
    expect(saleBetrag(li, 'Eigenbedarf', 30, 'Zahlkunde', PREISE).betrag).toBe(44.8);
    expect(saleBetrag(li, 'Helfer', 0, 'Zahlkunde', PREISE).betrag).toBe(0);
    expect(saleStatus({ storniert: false, geliefertAm: null, bezahltAm: null, art: 'Verkauf', betrag: 10 })).toBe('bestellt');
    expect(saleStatus({ storniert: false, geliefertAm: '2026-01-01', bezahltAm: null, art: 'Verkauf', betrag: 10 })).toBe('geliefert');
    expect(saleStatus({ storniert: false, geliefertAm: '2026-01-01', bezahltAm: null, art: 'Freifisch', betrag: 0 })).toBe('erledigt');
    expect(saleStatus({ storniert: false, geliefertAm: '2026-01-01', bezahltAm: '2026-01-02', art: 'Verkauf', betrag: 10 })).toBe('erledigt');
  });

  it('liest die Passiv- und Gönnerliste', () => {
    const p = parsePassivListe({
      'Gesammelte Adressen': [
        ['Frau', 'Herr', 'Name', 'Vorname', 'PLZ', 'Ort', 'Betreuer', 'Passiv', 'Super sponsor', 'mail', 'Zahlung Passiv, rot bez. 2025', 'Zahlung Supersponsor, rot bez. 2024', 'Zahlung Passiv, rot bez. 2026', 'Zahlung Supersponsor, rot bez. 2026', 'gekündigt auf 31.12.26'],
        [null, 'Herr', 'Iten', 'Werner', 6405, 'Immensee', 'Billie', 'ja', null, 'w@x.ch', 'bez. 2025', null, 'bez. 2026', null, null],
        ['Frau', null, 'Volz', 'Susanne', 8303, 'Bassersdorf', 'Billie', 'ja', null, null, 'bez. 2025', null, null, null, null],
        [null, 'Herr', 'Fischer', 'Roland', 8000, 'Zürich', 'Rolf', null, 'ja', null, null, '500 bez. 2025', null, 'bez. 2026', 'x'],
        [null, 'Herr', 'Iten', 'Werner', 6405, 'Immensee', null, 'ja', null, null, null, null, null, null, null],
      ],
    });
    expect(p.zeilen).toHaveLength(4);
    expect(p.zeilen[0].jahre).toEqual([
      { jahr: 2025, art: 'Passiv', bezahlt: true, beitrag: 70 },
      { jahr: 2026, art: 'Passiv', bezahlt: true, beitrag: 70 },
    ]);
    // Passiv ohne Zahlung im aktuellen Jahr: offene Mitgliedschaft
    expect(p.zeilen[1].jahre.find((j) => j.jahr === 2026)).toMatchObject({ bezahlt: false });
    expect(p.zeilen[1].anrede).toBe('Liebe');
    // Supersponsor mit Betrag aus dem Vorjahr und Kündigung per Ende 2026
    expect(p.zeilen[2].jahre).toEqual([
      { jahr: 2025, art: 'Supersponsor', bezahlt: true, beitrag: 500 },
      { jahr: 2026, art: 'Supersponsor', bezahlt: true, beitrag: 500, gekuendigt: true },
    ]);
    expect(p.dubletten).toHaveLength(1);
  });
});

let db: NetlifyDB;
let pool: pg.Pool;
const api = buildApi();
let admin: Auth;
let betreuer: Auth;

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
  setIdentityAdmin({ ensureUser: async () => 'identity-1', deleteUserByEmail: async () => undefined, listEmails: async () => new Map() });
  process.env['ADMIN_EMAILS'] = 'chef@example.ch';
  admin = (await resolveAuth('chef@example.ch', 'id-chef', 'Chef'))!;
  await call('POST', '/api/admin/import', {
    betreuer: ['Billie', 'Rolf'],
    customers: [
      { kundennummer: 1001, name: 'Iten', vorname: 'Werner', plz: '6405', ort: 'Immensee', kategorie: 'Zahlkunde', betreuer: 'Billie' },
      { kundennummer: 1002, name: 'Volz', vorname: 'Susanne', plz: '8303', kategorie: 'Passiv' },
      { kundennummer: 1003, name: 'Kuhn', vorname: 'Margrit', plz: '8311', kategorie: 'Zahlkunde' },
      { kundennummer: 1004, name: 'Kuhn', vorname: 'Margrit', plz: '8311', email: 'mk@example.ch', kategorie: 'Zahlkunde' },
    ],
    settings: PREISE,
    orders: { seasonName: 'Ostern 2026', jahr: 2026, rows: [{ kundennummer: 1001, be: { paForGan: { stk: 2 } }, li: { paForGan: { stk: 2, kg: 1.1 } } }, { kundennummer: 1003, be: { forFil: { stk: 4 } } }] },
  });
  await call('POST', '/api/admin/members', { email: 'rolf@example.ch', name: 'Rolf', role: 'betreuer', betreuerId: 2 });
  betreuer = (await resolveAuth('rolf@example.ch'))!;
});

afterAll(async () => {
  await pool?.end();
  await db?.stop();
});

describe('API Passivmitglieder', () => {
  it('importiert die Passivliste mit Abgleich auf bestehende Kunden', async () => {
    const kunden = await call('GET', '/api/customers');
    const iten = kunden.find((c: any) => c.name === 'Iten');
    const res = await call('POST', '/api/admin/passiv-import', {
      zeilen: [
        { customerId: iten.id, name: 'Iten', vorname: 'Werner', email: 'w@x.ch', betreuer: 'Billie', jahre: [{ jahr: 2025, art: 'Passiv', bezahlt: true }, { jahr: 2026, art: 'Passiv', bezahlt: true }] },
        { customerId: null, name: 'Neu', vorname: 'Nina', plz: '8307', ort: 'Effretikon', betreuer: 'Jürg', jahre: [{ jahr: 2026, art: 'Passiv', bezahlt: false }] },
        { customerId: null, name: 'Fischer', vorname: 'Roland', jahre: [{ jahr: 2026, art: 'Supersponsor', bezahlt: true, beitrag: 500, gekuendigt: true }] },
      ],
    });
    expect(res).toEqual({ neu: 2, aktualisiert: 1, mitgliedschaften: 4 });
    const k2 = await call('GET', `/api/customers/${iten.id}`);
    expect(k2.customer).toMatchObject({ email: 'w@x.ch', kategorie: 'Passiv' });
    expect(k2.mitgliedschaften.map((m: any) => m.jahr)).toEqual([2026, 2025]);
    // Wiederholter Import ändert nichts doppelt
    const res2 = await call('POST', '/api/admin/passiv-import', { zeilen: [{ customerId: iten.id, name: 'Iten', jahre: [{ jahr: 2026, art: 'Passiv', bezahlt: false }] }] });
    expect(res2.mitgliedschaften).toBe(1);
    const k3 = await call('GET', `/api/customers/${iten.id}`);
    expect(k3.mitgliedschaften.find((m: any) => m.jahr === 2026).bezahlt).toBe(true);
  });

  it('zeigt Mitglieder mit Bezügen und Passivbezüge ohne Mitgliedschaft', async () => {
    const boot = await call('GET', '/api/bootstrap');
    const rows = await call('GET', `/api/seasons/${boot.seasons[0].id}/orders`);
    const volz = rows.find((r: any) => r.customer.name === 'Volz');
    await call('PUT', `/api/orders/${volz.order.id}`, { be: { paForFil: { stk: 8 } }, version: volz.order.version });
    const p = await call('GET', '/api/passiv?jahr=2026');
    const iten = p.mitglieder.find((m: any) => m.customer.name === 'Iten');
    expect(iten.status).toMatchObject({ mitglied: true, bezahlt: true, anspruch: 4, bezogen: 2, offen: 2 });
    expect(p.ohneMitgliedschaft.map((x: any) => x.customer.name)).toEqual(['Volz']);
    expect(p.ohneMitgliedschaft[0].status.reserviert).toBe(4);
  });

  it('liefert im Bestelldetail den Passivstatus ohne die eigene Bestellung', async () => {
    const boot = await call('GET', '/api/bootstrap');
    const rows = await call('GET', `/api/seasons/${boot.seasons[0].id}/orders`);
    const iten = rows.find((r: any) => r.customer.name === 'Iten');
    const d = await call('GET', `/api/orders/${iten.order.id}`);
    expect(d.passiv.status).toMatchObject({ jahr: 2026, mitglied: true, bezogen: 0, offen: 4 });
    expect(pruefePassiv(d.passiv.status, passivFische(d.order.li)).stufe).toBe('ok');
  });

  it('erfasst, ändert und übernimmt Mitgliedschaften (nur Admin)', async () => {
    const kunden = await call('GET', '/api/customers');
    const volz = kunden.find((c: any) => c.name === 'Volz');
    await expectHttp(call('POST', '/api/passiv', { customerId: volz.id, jahr: 2026, art: 'Passiv' }, betreuer), 403);
    const m = await call('POST', '/api/passiv', { customerId: volz.id, jahr: 2026, art: 'Passiv' });
    expect(m).toMatchObject({ beitrag: 70, bezahlt: false, anspruchFische: 4 });
    await expectHttp(call('POST', '/api/passiv', { customerId: volz.id, jahr: 2026, art: 'Passiv' }), 409);
    const m2 = await call('PUT', `/api/passiv/${m.id}`, { bezahlt: true });
    expect(m2.bezahlt).toBe(true);
    expect(m2.bezahltAm).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const u = await call('POST', '/api/passiv/uebernehmen', { vonJahr: 2026, nachJahr: 2027 });
    // Iten, Neu, Volz (Fischer ist gekündigt)
    expect(u.uebernommen).toBe(3);
    const p27 = await call('GET', '/api/passiv?jahr=2027');
    expect(p27.mitglieder.every((x: any) => x.mitgliedschaften.every((mm: any) => !mm.bezahlt))).toBe(true);
    expect(p27.jahre).toEqual([2027, 2026, 2025]);
  });
});

describe('API Verkauf', () => {
  it('führt eine Bestellung durch bestellt, geliefert und bezahlt', async () => {
    const kunden = await call('GET', '/api/customers');
    const iten = kunden.find((c: any) => c.name === 'Iten');
    const d = await call('POST', '/api/sales', { customerId: iten.id, bestelltAm: '2026-05-02', be: { forFil: { stk: 4 }, paForGan: { stk: 2 } }, bemerkung: 'vakuumiert' }, betreuer);
    expect(d.sale).toMatchObject({ status: 'bestellt', verantwortlichId: 2, art: 'Verkauf', passivFische: 2 });
    expect(d.passiv.status).toMatchObject({ bezogen: 2, offen: 2 });
    await expectHttp(call('POST', `/api/sales/${d.sale.id}/status`, { aktion: 'geliefert' }), 400);
    const d2 = await call('PUT', `/api/sales/${d.sale.id}`, { li: { forFil: { stk: 4, kg: 0.8 }, paForGan: { stk: 2, kg: 1 } }, version: d.sale.version });
    expect(d2.sale.betrag).toBe(36.8);
    await expectHttp(call('PUT', `/api/sales/${d.sale.id}`, { bemerkung: 'x', version: d.sale.version }), 409);
    const d3 = await call('POST', `/api/sales/${d.sale.id}/status`, { aktion: 'geliefert', datum: '2026-05-09', version: d2.sale.version });
    expect(d3.sale).toMatchObject({ status: 'geliefert', geliefertAm: '2026-05-09' });
    expect(d3.sale.preise.forFil.preis).toBe(46);
    await expectHttp(call('POST', `/api/sales/${d.sale.id}/status`, { aktion: 'bezahlt', version: d3.sale.version }), 400);
    const d4 = await call('POST', `/api/sales/${d.sale.id}/status`, { aktion: 'bezahlt', zahlungsart: 'TWINT', betragErhalten: '40', version: d3.sale.version });
    expect(d4.sale).toMatchObject({ status: 'erledigt', zahlungsart: 'TWINT', betragErhalten: 40 });
    await expectHttp(call('PUT', `/api/sales/${d.sale.id}`, { li: {}, version: d4.sale.version }), 409);
    await expectHttp(call('DELETE', `/api/sales/${d.sale.id}`, {}, betreuer), 403);
    // Passiv: Ostern 2 + Verkauf 2 = Anspruch ausgeschöpft
    const p = await call('GET', `/api/customers/${iten.id}/passiv?jahr=2026`);
    expect(p.status).toMatchObject({ bezogen: 4, offen: 0 });
  });

  it('rechnet Eigenbedarf mit Rabatt und interne Bezüge ohne Kunde', async () => {
    const e = await call('POST', '/api/sales', { bezeichnung: 'Mitglied Rolf', art: 'Eigenbedarf', bestelltAm: '2026-06-01', li: { saiFil: { stk: 2, kg: 0.5 } } });
    expect(e.sale).toMatchObject({ rabattProzent: 30, betrag: 18.2 });
    const i = await call('POST', '/api/sales', { bezeichnung: 'Räuchern', art: 'Intern', bestelltAm: '2026-06-01', li: { forFil: { stk: 10, kg: 2 } } });
    const i2 = await call('POST', `/api/sales/${i.sale.id}/status`, { aktion: 'geliefert', version: i.sale.version });
    expect(i2.sale).toMatchObject({ betrag: 0, status: 'erledigt' });
    await expectHttp(call('POST', '/api/sales', { be: { forFil: { stk: 1, kg: 1 } } }), 400);
  });

  it('listet Verkäufe und zeigt die Jahresmenge gegenüber der Grenze von 300 kg', async () => {
    const liste = await call('GET', '/api/sales?jahr=2026');
    expect(liste).toHaveLength(3);
    expect(liste.find((s: any) => s.kunde)?.kunde.name).toBe('Iten');
    const j = await call('GET', '/api/sales/jahr/2026');
    expect(j).toMatchObject({ jahr: 2026, osternKg: 1.1, verkaufKg: 3.8, totalKg: 4.9, grenzeKg: 300, umsatzBezahlt: 36.8, erhalten: 40, offenBestellt: 1 });
  });
});

describe('API Dubletten', () => {
  it('findet Dubletten im Kundenstamm, führt zusammen und merkt sich Ausnahmen', async () => {
    const g = await call('GET', '/api/admin/dubletten');
    const kuhn = g.find((x: any) => x.personen[0].name === 'Kuhn');
    expect(kuhn.stufe).toBe('sicher');
    const [a, b] = kuhn.personen;
    const behalten = a.nOrders ? a : b;
    const entfernen = a.nOrders ? b : a;
    const res = await call('POST', '/api/admin/dubletten/zusammenfuehren', { behalten: behalten.id, entfernen: entfernen.id });
    expect(res.email).toBe('mk@example.ch');
    expect(res.notiz).toContain('Zusammengeführt mit Nr.');
    const kunden = await call('GET', '/api/customers');
    expect(kunden.filter((c: any) => c.name === 'Kuhn')).toHaveLength(1);
    await expectHttp(call('GET', '/api/admin/dubletten', {}, betreuer), 403);
  });

  it('verhindert das Zusammenführen bei zwei Bestellungen in derselben Saison', async () => {
    const x = await call('POST', '/api/customers', { name: 'Doppel', vorname: 'Anna' });
    const y = await call('POST', '/api/customers', { name: 'Doppel', vorname: 'Anna' });
    const boot = await call('GET', '/api/bootstrap');
    const rows = await call('GET', `/api/seasons/${boot.seasons[0].id}/orders`);
    for (const c of [x, y]) {
      const o = rows.find((r: any) => r.customer.id === c.id).order;
      await call('PUT', `/api/orders/${o.id}`, { be: { forGan: { stk: 1 } }, version: o.version });
    }
    await expectHttp(call('POST', '/api/admin/dubletten/zusammenfuehren', { behalten: x.id, entfernen: y.id }), 409);
    await call('POST', '/api/admin/dubletten/ignorieren', { ids: [x.id, y.id] });
    const g = await call('GET', '/api/admin/dubletten');
    expect(g.some((gr: any) => gr.personen.some((p: any) => p.id === x.id))).toBe(false);
  });
});
