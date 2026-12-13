import { normalizeLines, PRICE_KEYS, type Lines, type PriceKey, type ProductSettings } from '../shared/logic';
import { one, q, type Queryable } from './db';

export interface CustomerDto {
  id: number;
  kundennummer: number;
  name: string;
  vorname: string;
  strasse: string | null;
  plz: string | null;
  ort: string | null;
  telefon: string | null;
  email: string | null;
  kategorie: string;
  betreuerId: number | null;
  archiviert: boolean;
  geschlecht: string | null;
  anrede: string | null;
  notiz: string | null;
  quelle: string;
}

export interface OrderDto {
  id: number;
  seasonId: number;
  customerId: number;
  liefertag: string;
  lieferantId: number | null;
  bemerkung: string | null;
  be: Lines;
  li: Lines;
  gratis: boolean;
  beStatus: number;
  liStatus: number;
  webStatus: 'neu' | 'konflikt' | null;
  version: number;
  updatedAt: string;
  updatedBy: string | null;
}

export const CUSTOMER_COLS =
  'c.id, c.kundennummer, c.name, c.vorname, c.strasse, c.plz, c.ort, c.telefon, c.email, c.kategorie, c.betreuer_id, c.archiviert, c.geschlecht, c.anrede, c.notiz, c.quelle';
export const ORDER_COLS =
  'o.id, o.season_id, o.customer_id, o.liefertag, o.lieferant_id, o.bemerkung, o.be, o.li, o.gratis, o.be_status, o.li_status, o.web_status, o.version, o.updated_at, o.updated_by';

export function mapCustomer(r: any): CustomerDto {
  return {
    id: r.id,
    kundennummer: r.kundennummer,
    name: r.name,
    vorname: r.vorname,
    strasse: r.strasse,
    plz: r.plz,
    ort: r.ort,
    telefon: r.telefon,
    email: r.email,
    kategorie: r.kategorie,
    betreuerId: r.betreuer_id,
    archiviert: r.archiviert,
    geschlecht: r.geschlecht,
    anrede: r.anrede,
    notiz: r.notiz,
    quelle: r.quelle,
  };
}

export function mapOrder(r: any): OrderDto {
  return {
    id: r.id,
    seasonId: r.season_id,
    customerId: r.customer_id,
    liefertag: r.liefertag,
    lieferantId: r.lieferant_id,
    bemerkung: r.bemerkung,
    be: normalizeLines(r.be),
    li: normalizeLines(r.li),
    gratis: r.gratis,
    beStatus: r.be_status,
    liStatus: r.li_status,
    webStatus: r.web_status,
    version: r.version,
    updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
    updatedBy: r.updated_by,
  };
}

export const DEFAULT_SETTINGS: ProductSettings = {
  saiFil: { preis: 52, preisIntern: null, gewichtKg: 0.2 },
  saiGan: { preis: 36, preisIntern: 29, gewichtKg: 0.6 },
  forFil: { preis: 46, preisIntern: null, gewichtKg: 0.19 },
  forGan: { preis: 32, preisIntern: 26, gewichtKg: 0.5 },
};

export async function seasonSettings(seasonId: number, db?: Queryable): Promise<ProductSettings> {
  const rows = await q<{ product: PriceKey; preis: number; preis_intern: number | null; gewicht_kg: number }>(
    'SELECT product, preis::float8 AS preis, preis_intern::float8 AS preis_intern, gewicht_kg::float8 AS gewicht_kg FROM season_products WHERE season_id = $1',
    [seasonId],
    db,
  );
  const s = structuredClone(DEFAULT_SETTINGS);
  for (const k of PRICE_KEYS) s[k] = { preis: 0, preisIntern: null, gewichtKg: 0 };
  for (const r of rows) s[r.product] = { preis: r.preis, preisIntern: r.preis_intern, gewichtKg: r.gewicht_kg };
  if (!rows.length) return structuredClone(DEFAULT_SETTINGS);
  return s;
}

export async function activeSeason(db?: Queryable): Promise<{ id: number; name: string; jahr: number; webformular_offen: boolean } | null> {
  return one('SELECT id, name, jahr, webformular_offen FROM seasons WHERE aktiv ORDER BY id DESC LIMIT 1', [], db);
}

export async function nextKundennummer(db?: Queryable): Promise<number> {
  const r = await one<{ n: number }>('SELECT COALESCE(MAX(kundennummer), 1000) + 1 AS n FROM customers', [], db);
  return r?.n ?? 1001;
}

/** Legt für einen Kunden die Bestellzeile in der Saison an, falls sie fehlt. */
export async function ensureOrder(seasonId: number, customerId: number, db?: Queryable, liefertag = 'Donnerstag'): Promise<void> {
  await q(
    `INSERT INTO orders (season_id, customer_id, liefertag, gratis, lieferant_id)
     SELECT $1, c.id, $3, c.kategorie = 'Helfer', NULL FROM customers c WHERE c.id = $2
     ON CONFLICT (season_id, customer_id) DO NOTHING`,
    [seasonId, customerId, liefertag],
    db,
  );
}
