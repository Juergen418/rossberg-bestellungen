// Liest die Daten aus dem bisherigen Excel "Oster_Bestellungen" (Blätter als Zeilen-Arrays).
// Unabhängig von der Excel-Bibliothek, damit es im Browser und in Tests gleich funktioniert.

import { PRICE_KEYS, type Lines, type PriceKey, type ProductKey, type ProductSettings } from './logic';

export type Cell = string | number | boolean | Date | null | undefined;
export type Sheet = Cell[][];

export interface ImportCustomer {
  kundennummer: number;
  name: string;
  vorname: string;
  strasse: string | null;
  plz: string | null;
  ort: string | null;
  telefon: string | null;
  email: string | null;
  kategorie: string | null;
  betreuer: string | null;
  archiviert: boolean;
  geschlecht: string | null;
  anrede: string | null;
}

export interface ImportOrder {
  kundennummer: number;
  liefertag: string | null;
  lieferant: string | null;
  bemerkung: string | null;
  be: Lines;
  li: Lines;
  gratis: boolean;
  beStatus: number;
  liStatus: number;
}

export interface OrderSheet {
  sheet: string;
  vorschlagName: string;
  jahr: number;
  rows: ImportOrder[];
  mitBestellung: number;
}

export interface ParsedWorkbook {
  betreuer: string[];
  customers: ImportCustomer[];
  settings: ProductSettings | null;
  orderSheets: OrderSheet[];
  warnungen: string[];
}

const text = (v: Cell): string | null => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v).trim();
  return s && s !== '0' ? s : null;
};
const numOrNull = (v: Cell): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  return Number.isFinite(n) && n !== 0 ? n : null;
};
const boolish = (v: Cell): boolean => v === true || v === 1 || (typeof v === 'string' && ['wahr', 'true', 'ja', '1'].includes(v.trim().toLowerCase()));

function headerIndex(header: Cell[], name: string): number {
  return header.findIndex((h) => typeof h === 'string' && h.trim().toLowerCase() === name.toLowerCase());
}

export function parseCustomers(sheet: Sheet | undefined, warnungen: string[]): ImportCustomer[] {
  if (!sheet?.length) {
    warnungen.push('Blatt "Kunden" nicht gefunden.');
    return [];
  }
  const h = sheet[0];
  const col = (n: string) => headerIndex(h, n);
  const idx = {
    nr: col('Kundennummer'),
    name: col('Name'),
    vorname: col('Vorname'),
    strasse: col('Strasse'),
    plz: col('PLZ'),
    ort: col('Ort'),
    telefon: col('Telefon'),
    email: col('E-Mail'),
    kategorie: col('Kategorie'),
    betreuer: col('Betreuer'),
    archiviert: col('Archiviert'),
    geschlecht: col('Geschlecht'),
    anrede: col('Anrede'),
  };
  if (idx.nr < 0 || idx.name < 0) {
    warnungen.push('Im Blatt "Kunden" fehlen die Spalten Kundennummer oder Name.');
    return [];
  }
  const out: ImportCustomer[] = [];
  const seen = new Set<number>();
  let leer = 0;
  for (const row of sheet.slice(1)) {
    const nr = numOrNull(row[idx.nr]);
    const name = text(row[idx.name]);
    if (!nr || !name) {
      if (row.some((c) => c !== null && c !== undefined && c !== '')) leer++;
      else leer++;
      continue;
    }
    if (seen.has(nr)) {
      warnungen.push(`Kundennummer ${nr} kommt im Kundenstamm mehrfach vor, nur der erste Eintrag wird übernommen.`);
      continue;
    }
    seen.add(nr);
    const get = (i: number) => (i >= 0 ? text(row[i]) : null);
    out.push({
      kundennummer: Math.round(nr),
      name,
      vorname: get(idx.vorname) ?? '',
      strasse: get(idx.strasse),
      plz: get(idx.plz),
      ort: get(idx.ort),
      telefon: get(idx.telefon),
      email: get(idx.email),
      kategorie: get(idx.kategorie),
      betreuer: get(idx.betreuer),
      archiviert: idx.archiviert >= 0 ? boolish(row[idx.archiviert]) : false,
      geschlecht: get(idx.geschlecht),
      anrede: get(idx.anrede),
    });
  }
  if (leer) warnungen.push(`${leer} Zeile(n) ohne Kundennummer im Kundenstamm wurden übersprungen.`);
  return out;
}

export function parseBetreuer(sheet: Sheet | undefined): string[] {
  if (!sheet?.length) return [];
  const c = headerIndex(sheet[0], 'Fischzüchter');
  if (c < 0) return [];
  const out: string[] = [];
  for (const row of sheet.slice(1)) {
    const v = text(row[c]);
    if (!v) break;
    out.push(v);
  }
  return out;
}

const PRICE_LABELS: Record<string, PriceKey> = {
  'saibling filet': 'saiFil',
  'saibling ganz': 'saiGan',
  'forelle filet': 'forFil',
  'forelle ganz': 'forGan',
};

export function parseSettings(sheet: Sheet | undefined): ProductSettings | null {
  if (!sheet?.length) return null;
  const find = (label: string): [number, number] | null => {
    for (let r = 0; r < Math.min(sheet.length, 30); r++) {
      const c = sheet[r].findIndex((v) => typeof v === 'string' && v.trim() === label);
      if (c >= 0) return [r, c];
    }
    return null;
  };
  const p = find('Fischart');
  const g = find('Durchschnittsgewichte');
  if (!p) return null;
  const s = {} as ProductSettings;
  for (const k of PRICE_KEYS) s[k] = { preis: 0, preisIntern: null, gewichtKg: 0 };
  for (let r = p[0] + 1; r < p[0] + 8 && r < sheet.length; r++) {
    const key = PRICE_LABELS[(text(sheet[r][p[1]]) ?? '').toLowerCase()];
    if (!key) continue;
    s[key].preis = numOrNull(sheet[r][p[1] + 1]) ?? 0;
    s[key].preisIntern = numOrNull(sheet[r][p[1] + 2]);
  }
  if (g) {
    for (let r = g[0] + 1; r < g[0] + 8 && r < sheet.length; r++) {
      const key = PRICE_LABELS[(text(sheet[r][g[1]]) ?? '').toLowerCase()];
      if (!key) continue;
      s[key].gewichtKg = numOrNull(sheet[r][g[1] + 1]) ?? 0;
    }
  }
  return s;
}

// Spaltennummern wie im VBA (columnNameDict), 1-basiert
const BE_COLS: Record<ProductKey, [number, number]> = {
  saiFil: [14, 15],
  saiGan: [16, 17],
  forFil: [18, 19],
  paForFil: [20, 21],
  forGan: [22, 23],
  paForGan: [24, 25],
};
const LI_OFFSET = 12; // Lieferung = Bestellung + 12 Spalten

function linesFrom(row: Cell[], offset: number): Lines {
  const l = {} as Lines;
  for (const [k, [stk, kg]] of Object.entries(BE_COLS) as [ProductKey, [number, number]][]) {
    const s = numOrNull(row[stk - 1 + offset]);
    l[k] = { stk: s === null ? null : Math.round(s), kg: numOrNull(row[kg - 1 + offset]) };
  }
  return l;
}

export function isOrderSheet(sheet: Sheet | undefined): boolean {
  if (!sheet?.length) return false;
  const h = sheet[0];
  return text(h[0]) === 'Kundennummer' && text(h[11]) === 'Liefertag' && (text(h[43]) ?? '').startsWith('Bestellung');
}

export function parseOrders(sheet: Sheet): ImportOrder[] {
  const out: ImportOrder[] = [];
  for (const row of sheet.slice(1)) {
    const nr = numOrNull(row[0]);
    if (!nr) continue;
    const be = linesFrom(row, 0);
    const li = linesFrom(row, LI_OFFSET);
    out.push({
      kundennummer: Math.round(nr),
      lieferant: text(row[10]),
      liefertag: text(row[11]),
      bemerkung: text(row[12]),
      be,
      li,
      gratis: boolish(row[37]),
      beStatus: numOrNull(row[43]) ?? 0,
      liStatus: numOrNull(row[44]) ?? 0,
    });
  }
  return out;
}

/** Vorschlag für den Saisonnamen eines Blattes. "Ostern" ist die laufende Bestellung, "BU dd-mm-yy ..." sind Sicherungen. */
export function suggestSeason(sheetName: string, heute = new Date()): { name: string; jahr: number } {
  const m = sheetName.match(/^BU (\d{2})-(\d{2})-(\d{2})/);
  if (m) {
    const jahr = 2000 + Number(m[3]);
    const monat = Number(m[2]);
    // Eine Sicherung im Herbst/Winter enthält die Bestellung desselben Jahres, im Frühling die des Vorjahres
    const saison = monat >= 6 ? jahr : jahr - 1;
    return { name: `Ostern ${saison}`, jahr: saison };
  }
  const jahr = heute.getMonth() >= 5 ? heute.getFullYear() + 1 : heute.getFullYear();
  return { name: `Ostern ${jahr}`, jahr };
}

export function parseWorkbook(sheets: Record<string, Sheet>, heute = new Date()): ParsedWorkbook {
  const warnungen: string[] = [];
  const customers = parseCustomers(sheets['Kunden'], warnungen);
  const betreuer = parseBetreuer(sheets['StatischeDaten']);
  const settings = parseSettings(sheets['Auswertung']);
  if (!settings) warnungen.push('Preise und Gewichte (Blatt "Auswertung") nicht gefunden.');
  const orderSheets: OrderSheet[] = [];
  for (const [name, sheet] of Object.entries(sheets)) {
    if (!isOrderSheet(sheet)) continue;
    const rows = parseOrders(sheet);
    const zaehler = new Map<number, number>();
    for (const r of rows) zaehler.set(r.kundennummer, (zaehler.get(r.kundennummer) ?? 0) + 1);
    const doppelt = [...zaehler].filter(([, n]) => n > 1).map(([nr]) => nr);
    if (doppelt.length) warnungen.push(`Blatt "${name}": Kundennummer ${doppelt.join(', ')} kommt mehrfach vor, übernommen wird nur eine Zeile.`);
    const s = suggestSeason(name, heute);
    orderSheets.push({
      sheet: name,
      vorschlagName: s.name,
      jahr: s.jahr,
      rows,
      mitBestellung: rows.filter((r) => Object.values(r.be).some((l) => l.stk || l.kg)).length,
    });
  }
  orderSheets.sort((a, b) => (a.sheet === 'Ostern' ? -1 : b.sheet === 'Ostern' ? 1 : b.jahr - a.jahr));
  return { betreuer, customers, settings, orderSheets, warnungen };
}
