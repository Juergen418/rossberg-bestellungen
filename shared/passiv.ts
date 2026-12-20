// Passivmitglieder, ganzjährige Bestellungen (Verkauf) und Dublettenabgleich.
// Wird von Frontend und API gemeinsam genutzt.

import { amounts, normEmail, normKey, PRICE_KEYS, PRODUCTS, round1, round2, type Lines, type PriceKey, type ProductSettings } from './logic';

// ---------- Passivmitglieder ----------

export type MitgliedArt = 'Passiv' | 'Supersponsor';
export const MITGLIED_ARTEN: readonly MitgliedArt[] = ['Passiv', 'Supersponsor'];
export const STANDARD_BEITRAG: Record<MitgliedArt, number> = { Passiv: 70, Supersponsor: 200 };
/** Anspruch pro Jahr in Forellen: 4 ganze Forellen oder 8 Filets. */
export const STANDARD_ANSPRUCH: Record<MitgliedArt, number> = { Passiv: 4, Supersponsor: 4 };

export interface Mitgliedschaft {
  id: number;
  customerId: number;
  jahr: number;
  art: MitgliedArt;
  beitrag: number | null;
  bezahlt: boolean;
  bezahltAm: string | null;
  anspruchFische: number;
  gekuendigt: boolean;
  bemerkung: string | null;
  quelle: string;
}

/**
 * Passivfische einer Bestellung in Forellen: ganze Forelle = 1, Filet = 0.5.
 * Ist nur das Gewicht erfasst, wird über das Durchschnittsgewicht gerechnet.
 */
export function passivFische(lines: Lines, settings?: ProductSettings | null): number {
  const ganz = lines.paForGan;
  const filet = lines.paForFil;
  const wGanz = settings?.forGan?.gewichtKg || 0;
  const wFilet = settings?.forFil?.gewichtKg || 0;
  const g = ganz.stk ?? (ganz.kg && wGanz ? Math.round(ganz.kg / wGanz) : 0);
  const f = filet.stk ?? (filet.kg && wFilet ? Math.round(filet.kg / wFilet) : 0);
  return round1(g + f / 2);
}

export interface PassivBezug {
  /** Woher der Bezug stammt, z. B. «Ostern 2026» oder «Verkauf 12.03.2026». */
  quelle: string;
  fische: number;
  /** true = geliefert, false = erst bestellt */
  geliefert: boolean;
  orderId?: number;
  saleId?: number;
}

export interface PassivStatus {
  jahr: number;
  mitglied: boolean;
  bezahlt: boolean;
  arten: MitgliedArt[];
  anspruch: number;
  bezogen: number;
  /** Bestellt, aber noch nicht geliefert (ohne die gerade bearbeitete Bestellung). */
  reserviert: number;
  offen: number;
  bezuege: PassivBezug[];
}

export function passivStatus(jahr: number, mitgliedschaften: Mitgliedschaft[], bezuege: PassivBezug[]): PassivStatus {
  const m = mitgliedschaften.filter((x) => x.jahr === jahr);
  const anspruch = round1(m.reduce((s, x) => Math.max(s, x.anspruchFische), 0));
  const bezogen = round1(bezuege.filter((b) => b.geliefert).reduce((s, b) => s + b.fische, 0));
  const reserviert = round1(bezuege.filter((b) => !b.geliefert).reduce((s, b) => s + b.fische, 0));
  return {
    jahr,
    mitglied: m.length > 0,
    bezahlt: m.length > 0 && m.some((x) => x.bezahlt),
    arten: m.map((x) => x.art),
    anspruch,
    bezogen,
    reserviert,
    offen: round1(Math.max(0, anspruch - bezogen - reserviert)),
    bezuege,
  };
}

export interface PassivPruefung {
  stufe: 'keine' | 'ok' | 'warnung' | 'fehler';
  text: string;
}

/**
 * Prüft, ob die Passivfische einer Bestellung durch eine gültige Passivmitgliedschaft gedeckt sind.
 * fische = Passivfische der aktuellen Bestellung (nicht in status.bezuege enthalten).
 */
export function pruefePassiv(status: PassivStatus, fische: number): PassivPruefung {
  const j = status.jahr;
  if (!status.mitglied) {
    if (fische > 0) return { stufe: 'fehler', text: `Keine Passivmitgliedschaft ${j}. Passivfische nur gegen Bezahlung abgeben oder Mitgliedschaft erfassen.` };
    return { stufe: 'keine', text: `Kein Passivmitglied ${j}.` };
  }
  const rest = round1(status.anspruch - status.bezogen - status.reserviert);
  const basis = `Passivmitglied ${j}${status.bezahlt ? ', Beitrag bezahlt' : ', Beitrag NICHT bezahlt'}. Anspruch ${fmt(status.anspruch)} Forellen, bezogen ${fmt(status.bezogen)}${status.reserviert ? `, bestellt ${fmt(status.reserviert)}` : ''}.`;
  if (fische > rest + 1e-9) {
    return { stufe: 'fehler', text: `${basis} Diese Bestellung enthält ${fmt(fische)} Passivfische, offen sind nur noch ${fmt(Math.max(0, rest))}.` };
  }
  if (!status.bezahlt) return { stufe: 'warnung', text: `${basis} Bitte vor der Abgabe den Beitrag einziehen.` };
  if (fische > 0) return { stufe: 'ok', text: `${basis} Nach dieser Bestellung noch offen: ${fmt(rest - fische)}.` };
  return { stufe: 'ok', text: `${basis} Noch offen: ${fmt(Math.max(0, rest))} Forellen (4 ganz oder 8 Filets).` };
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

// ---------- Verkauf (ganzjährige Bestellungen) ----------

export type SaleArt = 'Verkauf' | 'Eigenbedarf' | 'Freifisch' | 'Helfer' | 'Intern' | 'Geschenk';
export const SALE_ARTEN: readonly SaleArt[] = ['Verkauf', 'Eigenbedarf', 'Freifisch', 'Helfer', 'Intern', 'Geschenk'];
/** Arten ohne Verrechnung (Betrag 0, nur Listenwert). */
export const SALE_GRATIS: readonly SaleArt[] = ['Freifisch', 'Helfer', 'Intern', 'Geschenk'];
export const SALE_RABATT_STANDARD: Record<SaleArt, number> = { Verkauf: 0, Eigenbedarf: 30, Freifisch: 0, Helfer: 0, Intern: 0, Geschenk: 0 };
export const ZAHLUNGSARTEN = ['Bar', 'TWINT', 'Überweisung', 'Rechnung'] as const;
export type Zahlungsart = (typeof ZAHLUNGSARTEN)[number];

export type SaleStatus = 'bestellt' | 'geliefert' | 'bezahlt' | 'erledigt' | 'storniert';
export const SALE_STATUS_TEXT: Record<SaleStatus, string> = {
  bestellt: 'bestellt',
  geliefert: 'geliefert, nicht bezahlt',
  bezahlt: 'bezahlt, nicht geliefert',
  erledigt: 'erledigt',
  storniert: 'storniert',
};

export interface SaleBetrag {
  /** Wert zu Listenpreisen ohne Passivfische. */
  listenwert: number;
  /** Zu bezahlender Betrag nach Art und Rabatt. */
  betrag: number;
  perProduct: Record<PriceKey, number>;
}

/** Betrag eines Verkaufs aus gelieferten kg (oder, falls noch nicht geliefert, aus den bestellten kg). */
export function saleBetrag(lines: Lines, art: string, rabattProzent: number, kategorie: string, preise: ProductSettings): SaleBetrag {
  const a = amounts(lines, art === 'Intern' ? 'Intern' : kategorie, preise);
  const gratis = (SALE_GRATIS as readonly string[]).includes(art);
  const rabatt = Math.min(100, Math.max(0, rabattProzent || 0));
  return { listenwert: a.total, betrag: gratis ? 0 : round2(a.total * (1 - rabatt / 100)), perProduct: a.perProduct };
}

export function saleStatus(s: { storniert: boolean; geliefertAm: string | null; bezahltAm: string | null; art: string; betrag: number | null }): SaleStatus {
  if (s.storniert) return 'storniert';
  const zuZahlen = !(SALE_GRATIS as readonly string[]).includes(s.art) && (s.betrag ?? 1) > 0;
  const bezahlt = !!s.bezahltAm || (!zuZahlen && !!s.geliefertAm);
  if (s.geliefertAm && bezahlt) return 'erledigt';
  if (s.geliefertAm) return 'geliefert';
  if (s.bezahltAm) return 'bezahlt';
  return 'bestellt';
}

/** Für Bestellungen in Stück: Gewicht über das Durchschnittsgewicht schätzen (nur für die Vorschau des Betrags). */
export function geschaetzteLines(lines: Lines, preise: ProductSettings | null | undefined): Lines {
  const out = structuredClone(lines);
  for (const p of PRODUCTS) {
    const l = out[p.key];
    const w = preise?.[p.priceKey]?.gewichtKg || 0;
    if (!l.kg && l.stk && w) l.kg = round2(l.stk * w);
  }
  return out;
}

/** Gesamtgewicht (kg) aller Produkte einer Bestellung, inklusive Passivfische. */
export function totalKg(lines: Lines): number {
  return round2(Object.values(lines).reduce((s, l) => s + (l.kg ?? 0), 0));
}

export function preiseLeer(): ProductSettings {
  const p = {} as ProductSettings;
  for (const k of PRICE_KEYS) p[k] = { preis: 0, preisIntern: null, gewichtKg: 0 };
  return p;
}

// ---------- Dublettenabgleich ----------

export interface PersonKey {
  id?: number;
  name: string;
  vorname: string;
  plz?: string | null;
  ort?: string | null;
  strasse?: string | null;
  email?: string | null;
}

/** Levenshtein-Distanz (für Tippfehler wie Bucheger / Buchegger). */
export function distanz(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** Häufige Kurz- und Spitznamen, damit z. B. «Vreni» und «Verena» als gleiche Person erkannt werden. */
const VORNAMEN: Record<string, string> = {
  vreni: 'verena', doelf: 'adolf', dolf: 'adolf', ruedi: 'rudolf', hansruedi: 'hansrudolf', alex: 'alexander', andi: 'andreas',
  andy: 'andreas', beni: 'benjamin', chrigi: 'christian', christoff: 'christoph', fritz: 'friedrich', hans: 'johannes', hanspeter: 'hanspeter',
  kathrin: 'katharina', kaethi: 'katharina', lisbeth: 'elisabeth', liz: 'elisabeth', mike: 'michael', peter: 'peter', reni: 'irene',
  ruth: 'ruth', sepp: 'josef', sami: 'samuel', susi: 'susanne', thomi: 'thomas', toni: 'anton', ueli: 'ulrich', werni: 'werner',
  willi: 'wilhelm', rouben: 'ruben', frithiof: 'frithjof', anemarie: 'annemarie', anrmarie: 'annemarie', yanik: 'yannick',
};

export function vornameKey(v: string | null | undefined): string {
  const k = normKey(v);
  return VORNAMEN[k] ? normKey(VORNAMEN[k]) : k;
}

export interface Treffer {
  stufe: 'sicher' | 'wahrscheinlich' | 'moeglich';
  grund: string;
}

/** Vergleicht zwei Personen. Gibt null zurück, wenn es sich klar um verschiedene Personen handelt. */
export function vergleiche(a: PersonKey, b: PersonKey): Treffer | null {
  const ea = normEmail(a.email);
  const eb = normEmail(b.email);
  const na = normKey(a.name);
  const nb = normKey(b.name);
  const va = vornameKey(a.vorname);
  const vb = vornameKey(b.vorname);
  const gleicherName = na === nb;
  const gleicherVorname = va === vb;
  const gleichePlz = !!a.plz && !!b.plz && String(a.plz).trim() === String(b.plz).trim();
  if (ea && ea === eb) {
    if (gleicherName || gleicherVorname) return { stufe: 'sicher', grund: 'gleiche E-Mail-Adresse' };
    return { stufe: 'moeglich', grund: 'gleiche E-Mail-Adresse, anderer Name (Haushalt?)' };
  }
  if (!na || !nb) return null;
  const nameAehnlich = gleicherName || (Math.min(na.length, nb.length) >= 4 && distanz(na, nb) <= 1);
  const vornameAehnlich = gleicherVorname || (!!va && !!vb && Math.min(va.length, vb.length) >= 4 && distanz(va, vb) <= 1) || (!!va && !!vb && (va.startsWith(vb) || vb.startsWith(va)) && Math.min(va.length, vb.length) >= 3);
  if (gleicherName && gleicherVorname && va) {
    if (gleichePlz || !a.plz || !b.plz) return { stufe: 'sicher', grund: 'gleicher Name und Vorname' + (gleichePlz ? ' und PLZ' : '') };
    return { stufe: 'wahrscheinlich', grund: 'gleicher Name und Vorname, andere PLZ (umgezogen?)' };
  }
  if (nameAehnlich && vornameAehnlich && va) return { stufe: 'wahrscheinlich', grund: 'Name oder Vorname ähnlich geschrieben' };
  // Name und Vorname vertauscht
  if (normKey(a.name) === normKey(b.vorname) && normKey(a.vorname) === normKey(b.name) && na) return { stufe: 'wahrscheinlich', grund: 'Name und Vorname vertauscht' };
  // Gleicher Nachname, kein Vorname bei einem Eintrag, gleiche PLZ
  if (gleicherName && gleichePlz && (!va || !vb)) return { stufe: 'moeglich', grund: 'gleicher Name und PLZ, Vorname fehlt' };
  return null;
}

export interface DublettenGruppe<T extends PersonKey> {
  stufe: Treffer['stufe'];
  grund: string;
  personen: T[];
}

const RANG: Record<Treffer['stufe'], number> = { sicher: 0, wahrscheinlich: 1, moeglich: 2 };

/** Findet Dubletten in einer Liste (Paare werden zu Gruppen zusammengefasst). */
export function findeDubletten<T extends PersonKey>(liste: T[]): DublettenGruppe<T>[] {
  // Vorsortierung über Namensschlüssel, damit nicht jede Person mit jeder verglichen werden muss
  const buckets = new Map<string, number[]>();
  const add = (k: string, i: number) => {
    if (!k) return;
    const arr = buckets.get(k) ?? [];
    arr.push(i);
    buckets.set(k, arr);
  };
  liste.forEach((p, i) => {
    const n = normKey(p.name);
    // Name und Vorname im gleichen Topf, damit auch vertauschte Einträge gefunden werden
    add('p:' + n.slice(0, 3), i);
    add('p:' + normKey(p.vorname).slice(0, 3), i);
    add('e:' + normEmail(p.email), i);
  });
  const parent = liste.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const info = new Map<string, Treffer>();
  const gesehen = new Set<string>();
  for (const idx of buckets.values()) {
    if (idx.length < 2 || idx.length > 400) continue;
    for (let x = 0; x < idx.length; x++) {
      for (let y = x + 1; y < idx.length; y++) {
        const i = idx[x];
        const j = idx[y];
        const key = i < j ? `${i}|${j}` : `${j}|${i}`;
        if (gesehen.has(key)) continue;
        gesehen.add(key);
        const t = vergleiche(liste[i], liste[j]);
        if (!t) continue;
        const ri = find(i);
        const rj = find(j);
        if (ri !== rj) parent[ri] = rj;
        info.set(key, t);
      }
    }
  }
  const gruppen = new Map<number, number[]>();
  liste.forEach((_, i) => {
    const r = find(i);
    gruppen.set(r, [...(gruppen.get(r) ?? []), i]);
  });
  const out: DublettenGruppe<T>[] = [];
  for (const g of gruppen.values()) {
    if (g.length < 2) continue;
    let best: Treffer | null = null;
    for (const [key, t] of info) {
      const [i, j] = key.split('|').map(Number);
      if (!g.includes(i) || !g.includes(j)) continue;
      if (!best || RANG[t.stufe] < RANG[best.stufe]) best = t;
    }
    out.push({ stufe: best?.stufe ?? 'moeglich', grund: best?.grund ?? '', personen: g.map((i) => liste[i]) });
  }
  return out.sort((a, b) => RANG[a.stufe] - RANG[b.stufe] || normKey(a.personen[0].name).localeCompare(normKey(b.personen[0].name)));
}

/** Sucht für eine Person den besten Treffer in einer Liste (z. B. Kundenstamm). */
export function besterTreffer<T extends PersonKey>(p: PersonKey, liste: T[]): { person: T; treffer: Treffer }[] {
  const res: { person: T; treffer: Treffer }[] = [];
  for (const c of liste) {
    const t = vergleiche(p, c);
    if (t) res.push({ person: c, treffer: t });
  }
  return res.sort((a, b) => RANG[a.treffer.stufe] - RANG[b.treffer.stufe]);
}
