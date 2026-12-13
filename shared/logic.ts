// Fachlogik der Osterbestellungen, nachgebaut aus dem Excel "Oster_Bestellungen".
// Wird von Frontend (Angular) und API (Netlify Functions) gemeinsam genutzt.

export type ProductKey = 'saiFil' | 'saiGan' | 'forFil' | 'forGan' | 'paForFil' | 'paForGan';
export type PriceKey = 'saiFil' | 'saiGan' | 'forFil' | 'forGan';
export type Liefertag = 'Mittwoch' | 'Donnerstag';
export type Kategorie = 'Zahlkunde' | 'Passiv' | 'Supersponsor' | 'Helfer' | 'Intern';

export interface Product {
  key: ProductKey;
  label: string;
  fisch: 'Saibling' | 'Forelle';
  art: 'Filet' | 'Ganz';
  passiv: boolean;
  /** Preis- und Gewichtsbasis. Passiv-Produkte werden mit dem normalen Forellenpreis bewertet. */
  priceKey: PriceKey;
}

/** Reihenfolge wie im Excel (BeFieldsArray). */
export const PRODUCTS: readonly Product[] = [
  { key: 'saiFil', label: 'Saibling Filet', fisch: 'Saibling', art: 'Filet', passiv: false, priceKey: 'saiFil' },
  { key: 'saiGan', label: 'Saibling ganz', fisch: 'Saibling', art: 'Ganz', passiv: false, priceKey: 'saiGan' },
  { key: 'forFil', label: 'Forelle Filet', fisch: 'Forelle', art: 'Filet', passiv: false, priceKey: 'forFil' },
  { key: 'forGan', label: 'Forelle ganz', fisch: 'Forelle', art: 'Ganz', passiv: false, priceKey: 'forGan' },
  { key: 'paForFil', label: 'Forelle Filet (Passiv)', fisch: 'Forelle', art: 'Filet', passiv: true, priceKey: 'forFil' },
  { key: 'paForGan', label: 'Forelle ganz (Passiv)', fisch: 'Forelle', art: 'Ganz', passiv: true, priceKey: 'forGan' },
];

export const PRICE_KEYS: readonly PriceKey[] = ['saiFil', 'saiGan', 'forFil', 'forGan'];
export const PRODUCT_KEYS: readonly ProductKey[] = PRODUCTS.map((p) => p.key);
/** Bei Kategorie "Intern" gesperrt (BeFiletFieldsArray / LiFiletFieldsArray). */
export const INTERN_LOCKED: readonly ProductKey[] = ['saiFil', 'forFil'];
export const LIEFERTAGE: readonly Liefertag[] = ['Mittwoch', 'Donnerstag'];
export const KATEGORIEN: readonly Kategorie[] = ['Zahlkunde', 'Passiv', 'Supersponsor', 'Helfer', 'Intern'];
export const ANREDEN = ['Lieber', 'Liebe', 'Sehr geehrter', 'Sehr geehrte'] as const;
export const GESCHLECHTER = ['Männlich', 'Weiblich'] as const;

export interface Line {
  stk: number | null;
  kg: number | null;
}
export type Lines = Record<ProductKey, Line>;

export interface ProductSetting {
  preis: number;
  preisIntern: number | null;
  gewichtKg: number;
}
export type ProductSettings = Record<PriceKey, ProductSetting>;

/**
 * Status einer Bestellung oder Lieferung (wie im Excel):
 * 0 = offen, 1 = abgeschlossen und leer, 2 = abgeschlossen und plausibel (grün), 3 = abgeschlossen mit Fehler (rot)
 */
export type Status = 0 | 1 | 2 | 3;

export function emptyLines(): Lines {
  const l = {} as Lines;
  for (const k of PRODUCT_KEYS) l[k] = { stk: null, kg: null };
  return l;
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.').trim());
  return Number.isFinite(n) ? n : null;
}

/** Bringt beliebige Eingaben (aus DB, Formular, Import) in eine saubere Lines-Struktur. 0 gilt als leer. */
export function normalizeLines(raw: unknown): Lines {
  const out = emptyLines();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  for (const k of PRODUCT_KEYS) {
    const v = r[k] as Record<string, unknown> | undefined;
    if (!v || typeof v !== 'object') continue;
    const stk = num(v['stk']);
    const kg = num(v['kg']);
    out[k] = {
      stk: stk === null || stk === 0 ? null : Math.round(stk),
      kg: kg === null || kg === 0 ? null : Math.round(kg * 1000) / 1000,
    };
  }
  return out;
}

const filled = (v: number | null) => v !== null && v !== 0;

export function lineHasValue(l: Line): boolean {
  return filled(l.stk) || filled(l.kg);
}

export function linesEmpty(lines: Lines): boolean {
  return PRODUCT_KEYS.every((k) => !lineHasValue(lines[k]));
}

export interface CheckResult {
  bestellung: Status; // 1, 2 oder 3
  lieferung: Status; // 1, 2 oder 3
  /** Produkte, bei denen in der Bestellung Stück UND kg erfasst sind (rot). */
  bestellungFehler: ProductKey[];
  /** Produkte, bei denen die Lieferung unvollständig ist (rot). */
  lieferungFehler: ProductKey[];
}

/**
 * Plausibilitätsprüfung wie checkBestellungLieferung() im Excel:
 * - Bestellung: pro Produkt entweder Stück oder kg, nicht beides.
 * - Lieferung: wurde ein Produkt bestellt, müssen geliefert Stück UND kg erfasst sein;
 *   sonst müssen beide leer oder beide erfasst sein.
 */
export function check(be: Lines, li: Lines): CheckResult {
  const bestellungFehler: ProductKey[] = [];
  const lieferungFehler: ProductKey[] = [];
  for (const k of PRODUCT_KEYS) {
    const b = be[k];
    const l = li[k];
    if (filled(b.stk) && filled(b.kg)) bestellungFehler.push(k);
    const liBoth = filled(l.stk) && filled(l.kg);
    const liNone = !filled(l.stk) && !filled(l.kg);
    const ok = lineHasValue(b) ? liBoth : liBoth || liNone;
    if (!ok) lieferungFehler.push(k);
  }
  const bestellung: Status = linesEmpty(be) ? 1 : bestellungFehler.length ? 3 : 2;
  const lieferung: Status = linesEmpty(li) ? 1 : lieferungFehler.length ? 3 : 2;
  return { bestellung, lieferung, bestellungFehler, lieferungFehler };
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Preis pro kg für einen Kunden (Intern-Preis bei Kategorie Intern, falls definiert). */
export function priceFor(key: PriceKey, kategorie: string, settings: ProductSettings): number {
  const s = settings[key];
  if (!s) return 0;
  if (kategorie === 'Intern' && s.preisIntern !== null && s.preisIntern !== undefined) return s.preisIntern;
  return s.preis;
}

export interface Amounts {
  perProduct: Record<PriceKey, number>;
  total: number;
}

/** Betrag pro Kunde: gelieferte kg mal Preis, nur für die vier verrechneten Produkte (nicht Passiv). */
export function amounts(li: Lines, kategorie: string, settings: ProductSettings): Amounts {
  const perProduct = {} as Record<PriceKey, number>;
  let total = 0;
  for (const k of PRICE_KEYS) {
    const kg = li[k].kg ?? 0;
    const a = round2(kg * priceFor(k, kategorie, settings));
    perProduct[k] = a;
    total += a;
  }
  return { perProduct, total: round2(total) };
}

export interface OrderForReport {
  liefertag: string;
  kategorie: string;
  gratis: boolean;
  be: Lines;
  li: Lines;
}

export interface DayReport {
  bestellt: Record<ProductKey, { stk: number; kg: number }>;
  /** Benötigte Stückzahl: Stück plus kg geteilt durch Durchschnittsgewicht (gerundet auf 0.1). Passiv: nur Stück. */
  bedarfStk: Record<ProductKey, number>;
  geliefert: Record<ProductKey, { stk: number; kg: number }>;
  umsatz: Record<PriceKey, number>;
  passivWert: number;
}

export interface Report {
  tage: Record<Liefertag, DayReport>;
  gratisKg: Record<PriceKey, number>;
  gratisWert: number;
  umsatzSaibling: number;
  umsatzForelle: number;
  passivWert: number;
  umsatzGesamt: number;
  /** Umsatz ohne Passiv und Gratis, also was effektiv bezahlt wird. */
  umsatzBezahlt: number;
  anzahlBestellungen: number;
  anzahlGeliefert: number;
}

function zeroQty(): Record<ProductKey, { stk: number; kg: number }> {
  const r = {} as Record<ProductKey, { stk: number; kg: number }>;
  for (const k of PRODUCT_KEYS) r[k] = { stk: 0, kg: 0 };
  return r;
}

/**
 * Auswertung wie im Blatt "Auswertung", aber mit den Kundenpreisen (Intern-Preise werden berücksichtigt).
 */
export function report(orders: OrderForReport[], settings: ProductSettings): Report {
  const tage = {} as Record<Liefertag, DayReport>;
  for (const t of LIEFERTAGE) {
    const umsatz = {} as Record<PriceKey, number>;
    for (const k of PRICE_KEYS) umsatz[k] = 0;
    tage[t] = { bestellt: zeroQty(), bedarfStk: {} as Record<ProductKey, number>, geliefert: zeroQty(), umsatz, passivWert: 0 };
  }
  const gratisKg = {} as Record<PriceKey, number>;
  for (const k of PRICE_KEYS) gratisKg[k] = 0;
  let gratisWert = 0;
  let anzahlBestellungen = 0;
  let anzahlGeliefert = 0;

  for (const o of orders) {
    const tag = (LIEFERTAGE as readonly string[]).includes(o.liefertag) ? (o.liefertag as Liefertag) : 'Donnerstag';
    const d = tage[tag];
    if (!linesEmpty(o.be)) anzahlBestellungen++;
    if (!linesEmpty(o.li)) anzahlGeliefert++;
    for (const k of PRODUCT_KEYS) {
      d.bestellt[k].stk += o.be[k].stk ?? 0;
      d.bestellt[k].kg += o.be[k].kg ?? 0;
      d.geliefert[k].stk += o.li[k].stk ?? 0;
      d.geliefert[k].kg += o.li[k].kg ?? 0;
    }
    const a = amounts(o.li, o.kategorie, settings);
    for (const k of PRICE_KEYS) d.umsatz[k] += a.perProduct[k];
    d.passivWert += round2((o.li.paForFil.kg ?? 0) * (settings.forFil?.preis ?? 0) + (o.li.paForGan.kg ?? 0) * (settings.forGan?.preis ?? 0));
    if (o.gratis) {
      for (const k of PRICE_KEYS) gratisKg[k] += o.li[k].kg ?? 0;
      gratisWert += a.total;
    }
  }

  let umsatzSaibling = 0;
  let umsatzForelle = 0;
  let passivWert = 0;
  for (const t of LIEFERTAGE) {
    const d = tage[t];
    for (const p of PRODUCTS) {
      const w = settings[p.priceKey]?.gewichtKg || 0;
      const q = d.bestellt[p.key];
      d.bedarfStk[p.key] = p.passiv ? q.stk : round1(q.stk + (w > 0 ? q.kg / w : 0));
      q.kg = round2(q.kg);
      d.geliefert[p.key].kg = round2(d.geliefert[p.key].kg);
    }
    for (const k of PRICE_KEYS) d.umsatz[k] = round2(d.umsatz[k]);
    d.passivWert = round2(d.passivWert);
    umsatzSaibling += d.umsatz.saiFil + d.umsatz.saiGan;
    umsatzForelle += d.umsatz.forFil + d.umsatz.forGan;
    passivWert += d.passivWert;
  }
  for (const k of PRICE_KEYS) gratisKg[k] = round2(gratisKg[k]);
  const umsatzGesamt = round2(umsatzSaibling + umsatzForelle);
  return {
    tage,
    gratisKg,
    gratisWert: round2(gratisWert),
    umsatzSaibling: round2(umsatzSaibling),
    umsatzForelle: round2(umsatzForelle),
    passivWert: round2(passivWert),
    umsatzGesamt,
    umsatzBezahlt: round2(umsatzGesamt - gratisWert),
    anzahlBestellungen,
    anzahlGeliefert,
  };
}

/** Normalisiert Text für den Kundenabgleich (Gross/Klein, Umlaute, Leerzeichen, Bindestriche). */
export function normKey(s: string | null | undefined): string {
  return (s ?? '')
    .toString()
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '')
    // ä/ae, ö/oe, ü/ue gleich behandeln (Äbi = Aebi, Zürcher = Zuercher)
    .replace(/ae/g, 'a')
    .replace(/oe/g, 'o')
    .replace(/ue/g, 'u');
}

export function normEmail(s: string | null | undefined): string {
  return (s ?? '').toString().trim().toLowerCase();
}

/** Ampel-Farbe für die Anzeige (B und L in der Kundenliste). */
export function ampel(status: number): 'gruen' | 'rot' | 'leer' | 'offen' {
  if (status === 2) return 'gruen';
  if (status === 3) return 'rot';
  if (status === 1) return 'leer';
  return 'offen';
}
