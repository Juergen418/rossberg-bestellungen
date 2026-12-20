import { check, linesEmpty, normalizeLines, PRODUCT_KEYS, round2, type Lines, type ProductSettings } from '../shared/logic';
import {
  findeDubletten,
  geschaetzteLines,
  MITGLIED_ARTEN,
  passivFische,
  passivStatus,
  SALE_ARTEN,
  SALE_RABATT_STANDARD,
  saleBetrag,
  saleStatus,
  STANDARD_ANSPRUCH,
  STANDARD_BEITRAG,
  totalKg,
  ZAHLUNGSARTEN,
  type Mitgliedschaft,
  type PassivBezug,
  type PassivStatus,
} from '../shared/passiv';
import { one, q, tx, type Queryable } from './db';
import { bad, bool, conflict, forbidden, int, notFound, str } from './http';
import { activeSeason, CUSTOMER_COLS, DEFAULT_SETTINGS, ensureOrder, mapCustomer, nextKundennummer, seasonSettings } from './model';
import type { Ctx, Router } from './router';

const id = (ctx: Ctx, key = 'id'): number => {
  const n = int(ctx.params[key]);
  if (n === null) throw bad('Ungültige ID');
  return n;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function datum(v: unknown, feld: string): string | null {
  const s = str(v, 10);
  if (!s) return null;
  if (!DATE_RE.test(s) || Number.isNaN(Date.parse(s))) throw bad(`Ungültiges Datum: ${feld}`);
  return s;
}
const heute = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });
function betragZahl(v: unknown, feld: string): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(',', '.').replace(/[^0-9.\-]/g, ''));
  if (!Number.isFinite(n) || n < 0 || n > 100000) throw bad(`Ungültiger Betrag: ${feld}`);
  return round2(n);
}

function validateLines(raw: unknown): Lines {
  if (raw === null || raw === undefined) return normalizeLines({});
  if (typeof raw !== 'object') throw bad('Ungültige Mengen');
  const r = raw as Record<string, any>;
  for (const k of PRODUCT_KEYS) {
    for (const f of ['stk', 'kg'] as const) {
      const v = r[k]?.[f];
      if (v === null || v === undefined || v === '') continue;
      const n = Number(String(v).replace(',', '.'));
      if (!Number.isFinite(n) || n < 0 || n > 9999) throw bad('Ungültige Menge');
    }
  }
  return normalizeLines(raw);
}

// ---------- Mitgliedschaften ----------

const M_COLS = `m.id, m.customer_id, m.jahr, m.art, m.beitrag::float8 AS beitrag, m.bezahlt, to_char(m.bezahlt_am, 'YYYY-MM-DD') AS bezahlt_am,
  m.anspruch_fische::float8 AS anspruch_fische, m.gekuendigt, m.bemerkung, m.quelle`;

export function mapMembership(r: any): Mitgliedschaft {
  return {
    id: r.id,
    customerId: r.customer_id,
    jahr: r.jahr,
    art: r.art,
    beitrag: r.beitrag,
    bezahlt: r.bezahlt,
    bezahltAm: r.bezahlt_am,
    anspruchFische: r.anspruch_fische,
    gekuendigt: r.gekuendigt,
    bemerkung: r.bemerkung,
    quelle: r.quelle,
  };
}

/** Preise für ein Jahr: Saison dieses Jahres (aktive bevorzugt), sonst aktive Saison, sonst Standard. */
export async function preiseFuerJahr(jahr: number, db?: Queryable): Promise<ProductSettings> {
  const s =
    (await one<{ id: number }>('SELECT id FROM seasons WHERE jahr = $1 ORDER BY aktiv DESC, id DESC LIMIT 1', [jahr], db)) ??
    (await one<{ id: number }>('SELECT id FROM seasons WHERE aktiv ORDER BY id DESC LIMIT 1', [], db));
  return s ? seasonSettings(s.id, db) : structuredClone(DEFAULT_SETTINGS);
}

interface BezugQuelle {
  customerId: number;
  bezug: PassivBezug;
}

/** Alle Passivbezüge eines Jahres aus Osterbestellungen und Verkäufen (optional nur für einen Kunden). */
async function passivBezuege(jahr: number, customerId: number | null, db?: Queryable): Promise<BezugQuelle[]> {
  const settings = await preiseFuerJahr(jahr, db);
  const out: BezugQuelle[] = [];
  const orders = await q(
    `SELECT o.id, o.customer_id, o.be, o.li, o.li_status, s.name AS saison FROM orders o JOIN seasons s ON s.id = o.season_id
     WHERE s.jahr = $1 AND ($2::int IS NULL OR o.customer_id = $2)
       AND (o.be ?| array['paForFil','paForGan'] OR o.li ?| array['paForFil','paForGan'])`,
    [jahr, customerId],
    db,
  );
  for (const o of orders) {
    const be = normalizeLines(o.be);
    const li = normalizeLines(o.li);
    const geliefert = !linesEmpty(li);
    const fische = passivFische(geliefert ? li : be, settings);
    if (fische > 0) out.push({ customerId: o.customer_id, bezug: { quelle: o.saison, fische, geliefert, orderId: o.id } });
  }
  const sales = await q(
    `SELECT id, customer_id, be, li, to_char(geliefert_am, 'DD.MM.YYYY') AS geliefert, to_char(bestellt_am, 'DD.MM.YYYY') AS bestellt
     FROM sales WHERE NOT storniert AND customer_id IS NOT NULL AND EXTRACT(YEAR FROM COALESCE(geliefert_am, bestellt_am)) = $1
       AND ($2::int IS NULL OR customer_id = $2)`,
    [jahr, customerId],
    db,
  );
  for (const s of sales) {
    const geliefert = !!s.geliefert;
    const fische = passivFische(normalizeLines(geliefert ? s.li : s.be), settings);
    if (fische > 0) out.push({ customerId: s.customer_id, bezug: { quelle: `Verkauf ${s.geliefert ?? s.bestellt}`, fische, geliefert, saleId: s.id } });
  }
  return out;
}

/** Passivstatus eines Kunden für ein Jahr, ohne die gerade bearbeitete Bestellung. */
export async function passivInfo(customerId: number, jahr: number, ohne: { orderId?: number; saleId?: number } = {}, db?: Queryable) {
  const ms = (await q(`SELECT ${M_COLS} FROM memberships m WHERE m.customer_id = $1 ORDER BY m.jahr DESC, m.art`, [customerId], db)).map(mapMembership);
  const bez = (await passivBezuege(jahr, customerId, db))
    .map((b) => b.bezug)
    .filter((b) => !(ohne.orderId && b.orderId === ohne.orderId) && !(ohne.saleId && b.saleId === ohne.saleId));
  return { status: passivStatus(jahr, ms, bez), mitgliedschaften: ms };
}

function membershipInput(b: Record<string, unknown>, partial = false) {
  const out: Record<string, unknown> = {};
  if (!partial || 'art' in b) {
    const art = str(b['art'], 20) ?? 'Passiv';
    if (!(MITGLIED_ARTEN as readonly string[]).includes(art)) throw bad('Ungültige Art');
    out['art'] = art;
  }
  if (!partial || 'jahr' in b) {
    const jahr = int(b['jahr']);
    if (!jahr || jahr < 2000 || jahr > 2100) throw bad('Ungültiges Jahr');
    out['jahr'] = jahr;
  }
  if ('beitrag' in b) out['beitrag'] = betragZahl(b['beitrag'], 'Beitrag');
  if ('bezahlt' in b) out['bezahlt'] = bool(b['bezahlt']);
  if ('bezahltAm' in b) out['bezahlt_am'] = datum(b['bezahltAm'], 'bezahlt am');
  if ('anspruchFische' in b) {
    const a = Number(String(b['anspruchFische'] ?? '').replace(',', '.'));
    if (!Number.isFinite(a) || a < 0 || a > 100) throw bad('Ungültiger Anspruch');
    out['anspruch_fische'] = a;
  }
  if ('gekuendigt' in b) out['gekuendigt'] = bool(b['gekuendigt']);
  if ('bemerkung' in b) out['bemerkung'] = str(b['bemerkung'], 1000);
  return out;
}

// ---------- Verkauf ----------

const S_COLS = `s.id, s.customer_id, s.bezeichnung, s.verantwortlich_id, s.art, to_char(s.bestellt_am, 'YYYY-MM-DD') AS bestellt_am,
  to_char(s.termin, 'YYYY-MM-DD') AS termin, s.be, s.li, to_char(s.geliefert_am, 'YYYY-MM-DD') AS geliefert_am, s.teich,
  s.rabatt_prozent::float8 AS rabatt_prozent, s.preise, s.betrag::float8 AS betrag, to_char(s.bezahlt_am, 'YYYY-MM-DD') AS bezahlt_am,
  s.zahlungsart, s.betrag_erhalten::float8 AS betrag_erhalten, s.storniert, s.bemerkung, s.version, s.created_at, s.created_by,
  s.updated_at, s.updated_by`;

export function mapSale(r: any) {
  const be = normalizeLines(r.be);
  const li = normalizeLines(r.li);
  const sale = {
    id: r.id as number,
    customerId: r.customer_id as number | null,
    bezeichnung: r.bezeichnung as string | null,
    verantwortlichId: r.verantwortlich_id as number | null,
    art: r.art as string,
    bestelltAm: r.bestellt_am as string,
    termin: r.termin as string | null,
    be,
    li,
    geliefertAm: r.geliefert_am as string | null,
    teich: r.teich as string | null,
    rabattProzent: r.rabatt_prozent as number,
    preise: (r.preise ?? null) as ProductSettings | null,
    betrag: r.betrag as number | null,
    bezahltAm: r.bezahlt_am as string | null,
    zahlungsart: r.zahlungsart as string | null,
    betragErhalten: r.betrag_erhalten as number | null,
    storniert: r.storniert as boolean,
    bemerkung: r.bemerkung as string | null,
    version: r.version as number,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    createdBy: r.created_by as string | null,
    updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
    updatedBy: r.updated_by as string | null,
  };
  return { ...sale, status: saleStatus(sale), passivFische: passivFische(linesEmpty(li) ? be : li), kg: totalKg(linesEmpty(li) ? be : li) };
}
export type SaleDto = ReturnType<typeof mapSale>;

async function loadSale(saleId: number, db?: Queryable) {
  const r = await one(`SELECT ${S_COLS}, c.kategorie AS c_kategorie FROM sales s LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = $1`, [saleId], db);
  if (!r) throw notFound('Bestellung nicht gefunden');
  return r;
}

async function saleDetail(saleId: number) {
  const r = await loadSale(saleId);
  const sale = mapSale(r);
  const c = sale.customerId ? await one(`SELECT ${CUSTOMER_COLS} FROM customers c WHERE c.id = $1`, [sale.customerId]) : null;
  const jahr = Number((sale.geliefertAm ?? sale.bestelltAm).slice(0, 4));
  const preise = sale.preise ?? (await preiseFuerJahr(jahr));
  const passiv = sale.customerId ? await passivInfo(sale.customerId, jahr, { saleId }) : null;
  return { sale, customer: c ? mapCustomer(c) : null, preise, passiv };
}

/** Berechnet den Betrag neu (aus Lieferung, sonst Bestellung). */
async function rechne(saleRow: any, next: { be: Lines; li: Lines; art: string; rabattProzent: number; preise: ProductSettings | null; jahr: number }, db: Queryable) {
  const preise = next.preise ?? (await preiseFuerJahr(next.jahr, db));
  const lines = linesEmpty(next.li) ? geschaetzteLines(next.be, preise) : next.li;
  return saleBetrag(lines, next.art, next.rabattProzent, saleRow?.c_kategorie ?? 'Zahlkunde', preise).betrag;
}

function saleInput(b: Record<string, unknown>) {
  const out: Record<string, any> = {};
  if ('customerId' in b) out['customerId'] = int(b['customerId']);
  if ('bezeichnung' in b) out['bezeichnung'] = str(b['bezeichnung'], 120);
  if ('verantwortlichId' in b) out['verantwortlichId'] = int(b['verantwortlichId']);
  if ('art' in b) {
    const a = str(b['art'], 20) ?? 'Verkauf';
    if (!(SALE_ARTEN as readonly string[]).includes(a)) throw bad('Ungültige Art');
    out['art'] = a;
  }
  if ('bestelltAm' in b) out['bestelltAm'] = datum(b['bestelltAm'], 'bestellt am') ?? heute();
  if ('termin' in b) out['termin'] = datum(b['termin'], 'Termin');
  if ('be' in b) out['be'] = validateLines(b['be']);
  if ('li' in b) out['li'] = validateLines(b['li']);
  if ('teich' in b) out['teich'] = str(b['teich'], 60);
  if ('rabattProzent' in b) {
    const r = Number(String(b['rabattProzent'] ?? 0).replace(',', '.'));
    if (!Number.isFinite(r) || r < 0 || r > 100) throw bad('Ungültiger Rabatt');
    out['rabattProzent'] = r;
  }
  if ('bemerkung' in b) out['bemerkung'] = str(b['bemerkung'], 2000);
  return out;
}

// ---------- Jahresübersicht ----------

export const PRODUKTIONSGRENZE_KG = 300;

async function jahresUebersicht(jahr: number) {
  const sales = (await q(`SELECT ${S_COLS} FROM sales s WHERE EXTRACT(YEAR FROM COALESCE(s.geliefert_am, s.bestellt_am)) = $1`, [jahr])).map(mapSale);
  const aktiv = sales.filter((s) => s.status !== 'storniert');
  const geliefert = aktiv.filter((s) => s.geliefertAm);
  const kgProdukt: Record<string, number> = {};
  for (const k of PRODUCT_KEYS) kgProdukt[k] = round2(geliefert.reduce((sum, s) => sum + (s.li[k].kg ?? 0), 0));
  const ostern = await q(`SELECT o.li FROM orders o JOIN seasons s ON s.id = o.season_id WHERE s.jahr = $1`, [jahr]);
  const osternKg = round2(ostern.reduce((sum, o) => sum + totalKg(normalizeLines(o.li)), 0));
  const verkaufKg = round2(geliefert.reduce((sum, s) => sum + totalKg(s.li), 0));
  return {
    jahr,
    anzahl: aktiv.length,
    offenBestellt: aktiv.filter((s) => s.status === 'bestellt' || s.status === 'bezahlt').length,
    offenZahlung: aktiv.filter((s) => s.status === 'geliefert').length,
    umsatzBezahlt: round2(aktiv.filter((s) => s.bezahltAm).reduce((sum, s) => sum + (s.betrag ?? 0), 0)),
    erhalten: round2(aktiv.filter((s) => s.bezahltAm).reduce((sum, s) => sum + (s.betragErhalten ?? s.betrag ?? 0), 0)),
    umsatzOffen: round2(aktiv.filter((s) => s.status === 'geliefert').reduce((sum, s) => sum + (s.betrag ?? 0), 0)),
    passivFische: round2(geliefert.reduce((sum, s) => sum + s.passivFische, 0)),
    kgProdukt,
    verkaufKg,
    osternKg,
    totalKg: round2(verkaufKg + osternKg),
    grenzeKg: PRODUKTIONSGRENZE_KG,
  };
}

// ---------- Routen ----------

export function registerPassivUndVerkauf(r: Router): void {
  // Passivmitglieder eines Jahres mit Bezügen, dazu Passivbezüge ohne gültige Mitgliedschaft
  r.add('GET', '/api/passiv', async (ctx) => {
    const jahr = int(ctx.query.get('jahr')) ?? new Date().getFullYear();
    const rows = await q(
      `SELECT ${M_COLS}, ${CUSTOMER_COLS.replace(/c\.(\w+)/g, 'c.$1 AS c_$1')}
       FROM memberships m JOIN customers c ON c.id = m.customer_id WHERE m.jahr = $1 ORDER BY lower(c.name), lower(c.vorname), m.art`,
      [jahr],
    );
    const bez = await passivBezuege(jahr, null);
    const bezNach = new Map<number, PassivBezug[]>();
    for (const b of bez) bezNach.set(b.customerId, [...(bezNach.get(b.customerId) ?? []), b.bezug]);
    const proKunde = new Map<number, { customer: any; mitgliedschaften: Mitgliedschaft[] }>();
    for (const row of rows) {
      const c: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(row)) if (k.startsWith('c_')) c[k.slice(2)] = v;
      const e = proKunde.get(row.customer_id) ?? { customer: mapCustomer(c), mitgliedschaften: [] };
      e.mitgliedschaften.push(mapMembership(row));
      proKunde.set(row.customer_id, e);
    }
    const mitglieder = [...proKunde.values()].map((e) => ({ ...e, status: passivStatus(jahr, e.mitgliedschaften, bezNach.get(e.customer.id) ?? []) }));
    const ohneIds = [...bezNach.keys()].filter((cid) => !proKunde.has(cid));
    const ohne = ohneIds.length
      ? (await q(`SELECT ${CUSTOMER_COLS} FROM customers c WHERE c.id = ANY($1::int[]) ORDER BY lower(c.name)`, [ohneIds])).map((c) => {
          const status: PassivStatus = passivStatus(jahr, [], bezNach.get(c.id) ?? []);
          return { customer: mapCustomer(c), status };
        })
      : [];
    const jahre = (await q<{ jahr: number }>('SELECT DISTINCT jahr FROM memberships ORDER BY jahr DESC')).map((x) => x.jahr);
    return { jahr, jahre, mitglieder, ohneMitgliedschaft: ohne };
  });

  r.add('GET', '/api/customers/:id/passiv', async (ctx) => {
    const jahr = int(ctx.query.get('jahr')) ?? new Date().getFullYear();
    return passivInfo(id(ctx), jahr, { orderId: int(ctx.query.get('orderId')) ?? undefined, saleId: int(ctx.query.get('saleId')) ?? undefined });
  });

  r.add(
    'POST',
    '/api/passiv',
    async (ctx) => {
      const customerId = int(ctx.body['customerId']);
      if (!customerId) throw bad('Kunde fehlt');
      const m = membershipInput(ctx.body);
      const art = m['art'] as keyof typeof STANDARD_BEITRAG;
      const exists = await one('SELECT id FROM memberships WHERE customer_id = $1 AND jahr = $2 AND art = $3', [customerId, m['jahr'], art]);
      if (exists) throw conflict(`Diese Mitgliedschaft ${m['jahr']} ist schon erfasst.`);
      const row = await one(
        `INSERT INTO memberships (customer_id, jahr, art, beitrag, bezahlt, bezahlt_am, anspruch_fische, gekuendigt, bemerkung, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [
          customerId,
          m['jahr'],
          art,
          'beitrag' in m ? m['beitrag'] : STANDARD_BEITRAG[art],
          m['bezahlt'] ?? false,
          m['bezahlt_am'] ?? (m['bezahlt'] ? heute() : null),
          'anspruch_fische' in m ? m['anspruch_fische'] : STANDARD_ANSPRUCH[art],
          m['gekuendigt'] ?? false,
          m['bemerkung'] ?? null,
          ctx.auth.name,
        ],
      );
      await q("UPDATE customers SET kategorie = $2, updated_at = NOW() WHERE id = $1 AND kategorie = 'Zahlkunde'", [customerId, art]);
      return mapMembership(await one(`SELECT ${M_COLS} FROM memberships m WHERE m.id = $1`, [row!.id]));
    },
    { admin: true },
  );

  r.add(
    'PUT',
    '/api/passiv/:id',
    async (ctx) => {
      const mid = id(ctx);
      const m = membershipInput(ctx.body, true);
      if ('bezahlt' in m && m['bezahlt'] && !('bezahlt_am' in m)) m['bezahlt_am'] = heute();
      if ('bezahlt' in m && !m['bezahlt']) m['bezahlt_am'] = null;
      const keys = Object.keys(m);
      if (!keys.length) throw bad('Keine Änderung');
      const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
      const row = await one(`UPDATE memberships SET ${sets}, updated_at = NOW(), updated_by = $${keys.length + 2} WHERE id = $1 RETURNING id`, [
        mid,
        ...keys.map((k) => m[k]),
        ctx.auth.name,
      ]).catch((e) => {
        if (e?.code === '23505') throw conflict('Diese Mitgliedschaft gibt es für das Jahr schon.');
        throw e;
      });
      if (!row) throw notFound('Mitgliedschaft nicht gefunden');
      return mapMembership(await one(`SELECT ${M_COLS} FROM memberships m WHERE m.id = $1`, [mid]));
    },
    { admin: true },
  );

  r.add(
    'DELETE',
    '/api/passiv/:id',
    async (ctx) => {
      await q('DELETE FROM memberships WHERE id = $1', [id(ctx)]);
      return { ok: true };
    },
    { admin: true },
  );

  // Mitgliedschaften ins nächste Jahr übernehmen (ohne Gekündigte), offen und mit gleichem Beitrag
  r.add(
    'POST',
    '/api/passiv/uebernehmen',
    async (ctx) => {
      const von = int(ctx.body['vonJahr']);
      const nach = int(ctx.body['nachJahr']);
      if (!von || !nach || nach <= von) throw bad('Jahre prüfen');
      const res = await q<{ id: number }>(
        `INSERT INTO memberships (customer_id, jahr, art, beitrag, bezahlt, anspruch_fische, quelle, updated_by)
         SELECT m.customer_id, $2, m.art, m.beitrag, FALSE, m.anspruch_fische, 'übernommen', $3
         FROM memberships m JOIN customers c ON c.id = m.customer_id
         WHERE m.jahr = $1 AND NOT m.gekuendigt AND NOT c.archiviert
         ON CONFLICT (customer_id, jahr, art) DO NOTHING RETURNING id`,
        [von, nach, ctx.auth.name],
      );
      return { uebernommen: res.length };
    },
    { admin: true },
  );

  // Import aus der Passiv- und Gönnerliste. Der Abgleich mit dem Kundenstamm wird im Browser vorbereitet und hier ausgeführt.
  r.add(
    'POST',
    '/api/admin/passiv-import',
    async (ctx) => {
      const zeilen = Array.isArray(ctx.body['zeilen']) ? (ctx.body['zeilen'] as Record<string, any>[]) : [];
      if (!zeilen.length) throw bad('Keine Zeilen zum Importieren');
      if (zeilen.length > 2000) throw bad('Zu viele Zeilen');
      return tx(async (db) => {
        const season = await activeSeason(db);
        const bRows = await q<{ id: number; name: string }>('SELECT id, name FROM betreuer', [], db);
        const bId = new Map(bRows.map((b) => [b.name.toLowerCase(), b.id]));
        let neu = 0;
        let aktualisiert = 0;
        let mitgliedschaften = 0;
        for (const z of zeilen) {
          // Fehlt der Name, steht er in der Liste oft im Feld Vorname (z. B. Firmen)
          const name = str(z['name'], 100) ?? str(z['vorname'], 100);
          if (!name) continue;
          if (!str(z['name'], 100)) z['vorname'] = '';
          const betreuerName = str(z['betreuer'], 60);
          if (betreuerName && !bId.has(betreuerName.toLowerCase())) {
            const b = await one<{ id: number }>(
              'INSERT INTO betreuer (name, sort) VALUES ($1, COALESCE((SELECT MAX(sort) + 1 FROM betreuer), 0)) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id',
              [betreuerName],
              db,
            );
            bId.set(betreuerName.toLowerCase(), b!.id);
          }
          const betreuerId = betreuerName ? (bId.get(betreuerName.toLowerCase()) ?? null) : null;
          const f = {
            vorname: str(z['vorname'], 100) ?? '',
            strasse: str(z['strasse'], 150),
            plz: str(z['plz'], 15),
            ort: str(z['ort'], 100),
            telefon: str(z['telefon'], 50),
            email: str(z['email'], 150)?.toLowerCase() ?? null,
            anrede: str(z['anrede'], 30),
            geschlecht: str(z['geschlecht'], 20),
          };
          const jahre = (Array.isArray(z['jahre']) ? z['jahre'] : []) as Record<string, any>[];
          const istSsp = jahre.some((j) => j['art'] === 'Supersponsor');
          const istPassiv = jahre.some((j) => j['art'] === 'Passiv');
          const kategorie = istPassiv ? 'Passiv' : istSsp ? 'Supersponsor' : 'Zahlkunde';
          let customerId = int(z['customerId']);
          if (customerId) {
            const ex = await one('SELECT id FROM customers WHERE id = $1', [customerId], db);
            if (!ex) throw bad(`Kunde ${customerId} existiert nicht`);
            // Leere Felder ergänzen, bestehende Angaben nicht überschreiben
            await q(
              `UPDATE customers SET vorname = CASE WHEN vorname = '' THEN $2 ELSE vorname END, strasse = COALESCE(strasse, $3), plz = COALESCE(plz, $4),
                 ort = COALESCE(ort, $5), telefon = COALESCE(telefon, $6), email = COALESCE(email, $7), anrede = COALESCE(anrede, $8),
                 geschlecht = COALESCE(geschlecht, $9), betreuer_id = COALESCE(betreuer_id, $10),
                 kategorie = CASE WHEN kategorie = 'Zahlkunde' THEN $11 ELSE kategorie END, updated_at = NOW()
               WHERE id = $1`,
              [customerId, f.vorname, f.strasse, f.plz, f.ort, f.telefon, f.email, f.anrede, f.geschlecht, betreuerId, kategorie],
              db,
            );
            aktualisiert++;
          } else {
            const nr = await nextKundennummer(db);
            const row = await one<{ id: number }>(
              `INSERT INTO customers (kundennummer, name, vorname, strasse, plz, ort, telefon, email, kategorie, betreuer_id, anrede, geschlecht, quelle)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'passivliste') RETURNING id`,
              [nr, name, f.vorname, f.strasse, f.plz, f.ort, f.telefon, f.email, kategorie, betreuerId, f.anrede, f.geschlecht],
              db,
            );
            customerId = row!.id;
            if (season) await ensureOrder(season.id, customerId, db);
            neu++;
          }
          for (const j of jahre) {
            const jahr = int(j['jahr']);
            const art = str(j['art'], 20);
            if (!jahr || !art || !(MITGLIED_ARTEN as readonly string[]).includes(art)) continue;
            const beitrag = betragZahl(j['beitrag'], 'Beitrag') ?? STANDARD_BEITRAG[art as keyof typeof STANDARD_BEITRAG];
            await q(
              `INSERT INTO memberships (customer_id, jahr, art, beitrag, bezahlt, anspruch_fische, gekuendigt, quelle, updated_by)
               VALUES ($1,$2,$3,$4,$5,$6,$7,'passivliste',$8)
               ON CONFLICT (customer_id, jahr, art) DO UPDATE SET bezahlt = memberships.bezahlt OR EXCLUDED.bezahlt,
                 beitrag = COALESCE(memberships.beitrag, EXCLUDED.beitrag), gekuendigt = memberships.gekuendigt OR EXCLUDED.gekuendigt, updated_at = NOW()`,
              [customerId, jahr, art, beitrag, bool(j['bezahlt']), STANDARD_ANSPRUCH[art as keyof typeof STANDARD_ANSPRUCH], bool(j['gekuendigt']), ctx.auth.name],
              db,
            );
            mitgliedschaften++;
          }
        }
        return { neu, aktualisiert, mitgliedschaften };
      });
    },
    { admin: true },
  );

  // ---------- Verkauf ----------
  r.add('GET', '/api/sales', async (ctx) => {
    const jahr = int(ctx.query.get('jahr')) ?? new Date().getFullYear();
    const rows = await q(
      `SELECT ${S_COLS}, c.name AS c_name, c.vorname AS c_vorname, c.ort AS c_ort, c.kategorie AS c_kategorie, c.kundennummer AS c_nr
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
       WHERE EXTRACT(YEAR FROM COALESCE(s.geliefert_am, s.bestellt_am)) = $1
          OR (s.geliefert_am IS NULL AND NOT s.storniert AND s.bestellt_am < make_date($1::int, 1, 1))
          OR (s.bezahlt_am IS NULL AND NOT s.storniert AND s.art IN ('Verkauf', 'Eigenbedarf') AND s.geliefert_am < make_date($1::int, 1, 1))
       ORDER BY COALESCE(s.termin, s.bestellt_am) DESC, s.id DESC`,
      [jahr],
    );
    return rows.map((x) => ({
      ...mapSale(x),
      kunde: x.customer_id ? { name: x.c_name, vorname: x.c_vorname, ort: x.c_ort, kategorie: x.c_kategorie, kundennummer: x.c_nr } : null,
    }));
  });

  r.add('GET', '/api/sales/jahr/:jahr', async (ctx) => jahresUebersicht(id(ctx, 'jahr')));

  r.add('GET', '/api/sales/:id', async (ctx) => saleDetail(id(ctx)));

  r.add('POST', '/api/sales', async (ctx) => {
    const s = saleInput(ctx.body);
    if (!s['customerId'] && !s['bezeichnung']) throw bad('Bitte einen Kunden wählen oder eine Bezeichnung angeben.');
    const art = s['art'] ?? 'Verkauf';
    const be: Lines = s['be'] ?? normalizeLines({});
    const li: Lines = s['li'] ?? normalizeLines({});
    if (check(be, li).bestellungFehler.length) throw bad('Pro Sorte bitte entweder Stück oder kg bestellen, nicht beides.');
    const newId = await tx(async (db) => {
      let kategorie = 'Zahlkunde';
      if (s['customerId']) {
        const c = await one<{ kategorie: string }>('SELECT kategorie FROM customers WHERE id = $1', [s['customerId']], db);
        if (!c) throw bad('Kunde nicht gefunden');
        kategorie = c.kategorie;
      }
      const bestelltAm = s['bestelltAm'] ?? heute();
      const rabatt = s['rabattProzent'] ?? SALE_RABATT_STANDARD[art as keyof typeof SALE_RABATT_STANDARD];
      const betrag = await rechne({ c_kategorie: kategorie }, { be, li, art, rabattProzent: rabatt, preise: null, jahr: Number(bestelltAm.slice(0, 4)) }, db);
      const row = await one<{ id: number }>(
        `INSERT INTO sales (customer_id, bezeichnung, verantwortlich_id, art, bestellt_am, termin, be, li, teich, rabatt_prozent, betrag, bemerkung, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13) RETURNING id`,
        [
          s['customerId'] ?? null,
          s['bezeichnung'] ?? null,
          'verantwortlichId' in s ? s['verantwortlichId'] : ctx.auth.betreuerId,
          art,
          bestelltAm,
          s['termin'] ?? null,
          JSON.stringify(be),
          JSON.stringify(li),
          s['teich'] ?? null,
          rabatt,
          betrag,
          s['bemerkung'] ?? null,
          ctx.auth.name,
        ],
        db,
      );
      return row!.id;
    });
    return saleDetail(newId);
  });

  r.add('PUT', '/api/sales/:id', async (ctx) => {
    const saleId = id(ctx);
    const s = saleInput(ctx.body);
    const version = int(ctx.body['version']);
    await tx(async (db) => {
      await q('SELECT 1 FROM sales WHERE id = $1 FOR UPDATE', [saleId], db);
      const row = await loadSale(saleId, db);
      const cur = mapSale(row);
      if (version !== null && version !== cur.version) throw conflict('Die Bestellung wurde inzwischen von jemand anderem geändert.', { sale: cur });
      if (cur.storniert) throw conflict('Die Bestellung ist storniert.', { sale: cur });
      if (cur.bezahltAm && ('be' in s || 'li' in s || 'art' in s || 'rabattProzent' in s || 'customerId' in s))
        throw conflict('Die Bestellung ist bezahlt. Zum Ändern zuerst «Zahlung zurücksetzen».', { sale: cur });
      if (cur.geliefertAm && !('li' in s) && 'be' in s) throw conflict('Die Bestellung ist geliefert. Bitte die Liefermengen anpassen.', { sale: cur });
      const next = {
        customerId: 'customerId' in s ? s['customerId'] : cur.customerId,
        bezeichnung: 'bezeichnung' in s ? s['bezeichnung'] : cur.bezeichnung,
        verantwortlichId: 'verantwortlichId' in s ? s['verantwortlichId'] : cur.verantwortlichId,
        art: s['art'] ?? cur.art,
        bestelltAm: s['bestelltAm'] ?? cur.bestelltAm,
        termin: 'termin' in s ? s['termin'] : cur.termin,
        be: (s['be'] as Lines) ?? cur.be,
        li: (s['li'] as Lines) ?? cur.li,
        teich: 'teich' in s ? s['teich'] : cur.teich,
        rabattProzent: s['rabattProzent'] ?? (s['art'] && s['art'] !== cur.art ? SALE_RABATT_STANDARD[s['art'] as keyof typeof SALE_RABATT_STANDARD] : cur.rabattProzent),
        bemerkung: 'bemerkung' in s ? s['bemerkung'] : cur.bemerkung,
      };
      if (!next.customerId && !next.bezeichnung) throw bad('Bitte einen Kunden wählen oder eine Bezeichnung angeben.');
      if (check(next.be, next.li).bestellungFehler.length) throw bad('Pro Sorte bitte entweder Stück oder kg bestellen, nicht beides.');
      let kat = row.c_kategorie;
      if (next.customerId !== cur.customerId && next.customerId) kat = (await one('SELECT kategorie FROM customers WHERE id = $1', [next.customerId], db))?.kategorie;
      const jahr = Number((cur.geliefertAm ?? next.bestelltAm).slice(0, 4));
      const betrag = await rechne({ c_kategorie: kat ?? 'Zahlkunde' }, { ...next, preise: cur.preise, jahr }, db);
      await q(
        `UPDATE sales SET customer_id=$2, bezeichnung=$3, verantwortlich_id=$4, art=$5, bestellt_am=$6, termin=$7, be=$8, li=$9, teich=$10,
           rabatt_prozent=$11, bemerkung=$12, betrag=$13, version = version + 1, updated_at = NOW(), updated_by = $14 WHERE id = $1`,
        [
          saleId,
          next.customerId,
          next.bezeichnung,
          next.verantwortlichId,
          next.art,
          next.bestelltAm,
          next.termin,
          JSON.stringify(next.be),
          JSON.stringify(next.li),
          next.teich,
          next.rabattProzent,
          next.bemerkung,
          betrag,
          ctx.auth.name,
        ],
        db,
      );
    });
    return saleDetail(saleId);
  });

  r.add('POST', '/api/sales/:id/status', async (ctx) => {
    const saleId = id(ctx);
    const aktion = str(ctx.body['aktion'], 30);
    const version = int(ctx.body['version']);
    await tx(async (db) => {
      await q('SELECT 1 FROM sales WHERE id = $1 FOR UPDATE', [saleId], db);
      const row = await loadSale(saleId, db);
      const cur = mapSale(row);
      if (version !== null && version !== cur.version) throw conflict('Die Bestellung wurde inzwischen von jemand anderem geändert.', { sale: cur });
      const set = async (sql: string, params: unknown[]) =>
        q(`UPDATE sales SET ${sql}, version = version + 1, updated_at = NOW(), updated_by = $2 WHERE id = $1`, [saleId, ctx.auth.name, ...params], db);
      switch (aktion) {
        case 'geliefert': {
          if (cur.storniert) throw conflict('Die Bestellung ist storniert.');
          if (linesEmpty(cur.li)) throw bad('Bitte zuerst die gelieferten Mengen (Stück und kg) erfassen.');
          const c = check(cur.be, cur.li);
          if (c.lieferungFehler.length) throw bad('Bei den gelieferten Sorten bitte Stück und kg erfassen.');
          for (const k of PRODUCT_KEYS) if (cur.li[k].stk && !cur.li[k].kg) throw bad('Bei den gelieferten Sorten bitte auch das Gewicht erfassen.');
          const d = datum(ctx.body['datum'], 'Lieferdatum') ?? heute();
          const preise = await preiseFuerJahr(Number(d.slice(0, 4)), db);
          const betrag = saleBetrag(cur.li, cur.art, cur.rabattProzent, row.c_kategorie ?? 'Zahlkunde', preise).betrag;
          await set('geliefert_am = $3, preise = $4, betrag = $5', [d, JSON.stringify(preise), betrag]);
          break;
        }
        case 'geliefert-zuruecksetzen':
          if (cur.bezahltAm) throw conflict('Die Bestellung ist bezahlt. Bitte zuerst die Zahlung zurücksetzen.');
          await set('geliefert_am = NULL, preise = NULL', []);
          break;
        case 'bezahlt': {
          if (cur.storniert) throw conflict('Die Bestellung ist storniert.');
          const za = str(ctx.body['zahlungsart'], 20);
          if (!za || !(ZAHLUNGSARTEN as readonly string[]).includes(za)) throw bad('Bitte die Zahlungsart wählen.');
          const d = datum(ctx.body['datum'], 'Zahlungsdatum') ?? heute();
          const erhalten = betragZahl(ctx.body['betragErhalten'], 'erhaltener Betrag') ?? cur.betrag;
          await set('bezahlt_am = $3, zahlungsart = $4, betrag_erhalten = $5', [d, za, erhalten]);
          break;
        }
        case 'bezahlt-zuruecksetzen':
          await set('bezahlt_am = NULL, zahlungsart = NULL, betrag_erhalten = NULL', []);
          break;
        case 'stornieren':
          if (cur.bezahltAm) throw conflict('Die Bestellung ist bezahlt. Bitte zuerst die Zahlung zurücksetzen.');
          await set('storniert = TRUE', []);
          break;
        case 'reaktivieren':
          await set('storniert = FALSE', []);
          break;
        default:
          throw bad('Ungültige Aktion');
      }
    });
    return saleDetail(saleId);
  });

  r.add('DELETE', '/api/sales/:id', async (ctx) => {
    const saleId = id(ctx);
    const cur = mapSale(await loadSale(saleId));
    if (ctx.auth.role !== 'admin' && (cur.geliefertAm || cur.bezahltAm)) throw forbidden('Gelieferte oder bezahlte Bestellungen kann nur ein Admin löschen. Bitte stornieren.');
    await q('DELETE FROM sales WHERE id = $1', [saleId]);
    return { ok: true };
  });

  // ---------- Dubletten ----------
  r.add(
    'GET',
    '/api/admin/dubletten',
    async () => {
      const rows = await q(
        `SELECT ${CUSTOMER_COLS},
           (SELECT COUNT(*)::int FROM orders o WHERE o.customer_id = c.id AND (o.be::text <> '{}' OR o.li::text <> '{}')) AS n_orders,
           (SELECT COUNT(*)::int FROM sales s WHERE s.customer_id = c.id) AS n_sales,
           (SELECT COUNT(*)::int FROM memberships m WHERE m.customer_id = c.id) AS n_memberships
         FROM customers c`,
      );
      const ign = await q<{ a: number; b: number }>('SELECT a, b FROM dubletten_ignoriert');
      const ignSet = new Set(ign.map((x) => `${x.a}|${x.b}`));
      const liste = rows.map((x) => ({ ...mapCustomer(x), id: x.id as number, nOrders: x.n_orders, nSales: x.n_sales, nMemberships: x.n_memberships }));
      return findeDubletten(liste)
        .map((g) => {
          // Gruppen, deren Paare alle ignoriert sind, ausblenden
          const ids = g.personen.map((p) => p.id).sort((a, b) => a - b);
          let offen = false;
          for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) if (!ignSet.has(`${ids[i]}|${ids[j]}`)) offen = true;
          return offen ? g : null;
        })
        .filter((g) => !!g);
    },
    { admin: true },
  );

  r.add(
    'POST',
    '/api/admin/dubletten/ignorieren',
    async (ctx) => {
      const ids = (Array.isArray(ctx.body['ids']) ? ctx.body['ids'] : []).map((x) => int(x)).filter((x): x is number => !!x);
      if (ids.length < 2) throw bad('Mindestens zwei Kunden angeben');
      for (let i = 0; i < ids.length; i++)
        for (let j = i + 1; j < ids.length; j++) {
          const [a, b] = ids[i] < ids[j] ? [ids[i], ids[j]] : [ids[j], ids[i]];
          await q('INSERT INTO dubletten_ignoriert (a, b, created_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [a, b, ctx.auth.name]);
        }
      return { ok: true };
    },
    { admin: true },
  );

  r.add(
    'POST',
    '/api/admin/dubletten/zusammenfuehren',
    async (ctx) => {
      const behalten = int(ctx.body['behalten']);
      const entfernen = int(ctx.body['entfernen']);
      if (!behalten || !entfernen || behalten === entfernen) throw bad('Bitte zwei verschiedene Kunden angeben');
      await tx(async (db) => {
        const k = await one('SELECT * FROM customers WHERE id = $1 FOR UPDATE', [behalten], db);
        const e = await one('SELECT * FROM customers WHERE id = $1 FOR UPDATE', [entfernen], db);
        if (!k || !e) throw notFound('Kunde nicht gefunden');
        // Osterbestellungen: pro Saison darf nur eine Zeile bleiben
        const eo = await q('SELECT id, season_id, be, li FROM orders WHERE customer_id = $1', [entfernen], db);
        for (const o of eo) {
          const ko = await one('SELECT id, be, li FROM orders WHERE customer_id = $1 AND season_id = $2', [behalten, o.season_id], db);
          const leer = (x: any) => linesEmpty(normalizeLines(x.be)) && linesEmpty(normalizeLines(x.li));
          if (!ko) await q('UPDATE orders SET customer_id = $2 WHERE id = $1', [o.id, behalten], db);
          else if (leer(o)) await q('DELETE FROM orders WHERE id = $1', [o.id], db);
          else if (leer(ko)) {
            await q('DELETE FROM orders WHERE id = $1', [ko.id], db);
            await q('UPDATE orders SET customer_id = $2 WHERE id = $1', [o.id, behalten], db);
          } else {
            const s = await one<{ name: string }>('SELECT name FROM seasons WHERE id = $1', [o.season_id], db);
            throw conflict(`Beide Kunden haben in «${s?.name}» eine Bestellung. Bitte zuerst eine davon leeren.`);
          }
        }
        // Mitgliedschaften zusammenführen
        const em = await q('SELECT id, jahr, art, bezahlt, bezahlt_am, beitrag FROM memberships WHERE customer_id = $1', [entfernen], db);
        for (const m of em) {
          const km = await one('SELECT id FROM memberships WHERE customer_id = $1 AND jahr = $2 AND art = $3', [behalten, m.jahr, m.art], db);
          if (!km) await q('UPDATE memberships SET customer_id = $2 WHERE id = $1', [m.id, behalten], db);
          else {
            await q('UPDATE memberships SET bezahlt = bezahlt OR $2, bezahlt_am = COALESCE(bezahlt_am, $3), beitrag = COALESCE(beitrag, $4) WHERE id = $1', [km.id, m.bezahlt, m.bezahlt_am, m.beitrag], db);
            await q('DELETE FROM memberships WHERE id = $1', [m.id], db);
          }
        }
        await q('UPDATE sales SET customer_id = $2 WHERE customer_id = $1', [entfernen, behalten], db);
        await q('UPDATE web_submissions SET customer_id = $2 WHERE customer_id = $1', [entfernen, behalten], db);
        const notiz = [k.notiz, `Zusammengeführt mit Nr. ${e.kundennummer} (${e.name} ${e.vorname})`, e.notiz].filter(Boolean).join('\n');
        await q(
          `UPDATE customers SET vorname = CASE WHEN vorname = '' THEN $2 ELSE vorname END, strasse = COALESCE(strasse, $3), plz = COALESCE(plz, $4),
             ort = COALESCE(ort, $5), telefon = COALESCE(telefon, $6), email = COALESCE(email, $7), betreuer_id = COALESCE(betreuer_id, $8),
             anrede = COALESCE(anrede, $9), geschlecht = COALESCE(geschlecht, $10), notiz = $11,
             archiviert = archiviert AND $12, updated_at = NOW() WHERE id = $1`,
          [behalten, e.vorname, e.strasse, e.plz, e.ort, e.telefon, e.email, e.betreuer_id, e.anrede, e.geschlecht, notiz.slice(0, 2000), e.archiviert],
          db,
        );
        await q('DELETE FROM customers WHERE id = $1', [entfernen], db);
      });
      const c = await one(`SELECT ${CUSTOMER_COLS} FROM customers c WHERE c.id = $1`, [behalten]);
      return mapCustomer(c);
    },
    { admin: true },
  );
}

