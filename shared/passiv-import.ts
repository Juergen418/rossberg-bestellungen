// Liest die Passiv- und Gönnerliste («Liste Kunde-Passiv-Gönner», Blatt «Gesammelte Adressen»).
// Die Spalten werden über die Überschriften gefunden, damit kleine Umstellungen im Excel nicht stören.

import type { Cell, Sheet } from './excel-import';
import { normKey } from './logic';
import { findeDubletten, type MitgliedArt } from './passiv';

export interface PassivJahr {
  jahr: number;
  art: MitgliedArt;
  bezahlt: boolean;
  beitrag: number | null;
  /** Auf Ende dieses Jahres gekündigt. */
  gekuendigt?: boolean;
}

export interface PassivZeile {
  zeile: number;
  name: string;
  vorname: string;
  strasse: string | null;
  plz: string | null;
  ort: string | null;
  telefon: string | null;
  email: string | null;
  betreuer: string | null;
  anrede: string | null;
  geschlecht: string | null;
  passiv: boolean;
  supersponsor: boolean;
  kunde: boolean;
  /** Letztes Jahr der Mitgliedschaft, wenn gekündigt (z. B. 2025 bei «gekündigt auf 31.12.25»). */
  gekuendigtPer: number | null;
  jahre: PassivJahr[];
  bemerkung: string | null;
}

export interface PassivListe {
  sheet: string;
  zeilen: PassivZeile[];
  /** Jahre, für die Zahlungsspalten gefunden wurden. */
  jahre: number[];
  /** Dubletten innerhalb der Datei (Zeilennummern). */
  dubletten: { stufe: 'sicher' | 'wahrscheinlich' | 'moeglich'; grund: string; zeilen: number[] }[];
  warnungen: string[];
}

const text = (v: Cell): string | null => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v).trim();
  return s && s !== '.' ? s : null;
};

const ja = (v: Cell): boolean => {
  const s = (text(v) ?? '').toLowerCase().replace(/[()]/g, '').trim();
  return s.startsWith('ja') || s === 'x' || s === '1';
};

/** Findet alle Jahre in einem Text: «bez. 2025», «bez. 2025/26», «bez. 2025 /26/27», «200 bez,2025». */
export function jahreInText(s: string | null): number[] {
  if (!s) return [];
  const out = new Set<number>();
  const re = /(20\d\d)((?:\s*\/\s*\d{2}(?!\d))*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const basis = Number(m[1]);
    out.add(basis);
    for (const yy of m[2].match(/\d{2}/g) ?? []) out.add(Math.floor(basis / 100) * 100 + Number(yy));
  }
  return [...out].sort();
}

const betragInText = (s: string | null): number | null => {
  const m = /^\s*(\d{2,5})(?:\.\d+)?\b/.exec(s ?? '');
  return m ? Number(m[1]) : null;
};

interface Spalten {
  name: number;
  vorname: number;
  strasse: number;
  plz: number;
  ort: number;
  betreuer: number;
  passiv: number;
  supersponsor: number;
  kunde: number;
  mail: number;
  telefon: number;
  frau: number;
  herr: number;
  anredeDu: number;
  bemerkung: number[];
  passivZahlung: { col: number; jahr: number }[];
  sspZahlung: { col: number; jahr: number }[];
  gekuendigt: { col: number; jahr: number }[];
}

function spalten(header: Cell[]): Spalten {
  const h = header.map((c) => (text(c) ?? '').toLowerCase().replace(/\s+/g, ' ').trim());
  const find = (pred: (x: string) => boolean) => h.findIndex(pred);
  const jahrAus = (x: string) => Number(/(20\d\d)/.exec(x)?.[1] ?? NaN);
  const s: Spalten = {
    name: find((x) => x === 'name'),
    vorname: find((x) => x === 'vorname'),
    strasse: find((x) => x.startsWith('strasse')),
    plz: find((x) => x === 'plz'),
    ort: find((x) => x === 'ort' || x === 'wohnort'),
    betreuer: find((x) => x === 'betreuer'),
    passiv: find((x) => x === 'passiv'),
    supersponsor: find((x) => x.replace(/\s/g, '') === 'supersponsor'),
    kunde: find((x) => x === 'kunde'),
    mail: find((x) => x === 'mail' || x === 'e-mail' || x === 'email'),
    telefon: find((x) => x.startsWith('telefon')),
    frau: find((x) => x === 'frau'),
    herr: find((x) => x === 'herr'),
    anredeDu: find((x) => x === 'du er'),
    bemerkung: h.map((x, i) => (x.startsWith('bemerkung') ? i : -1)).filter((i) => i >= 0),
    passivZahlung: [],
    sspZahlung: [],
    gekuendigt: [],
  };
  h.forEach((x, i) => {
    if (x.startsWith('gekündigt') || x.startsWith('gekuendigt')) {
      const kurz = /31\.12\.(\d{2,4})/.exec(x)?.[1];
      const j = kurz ? (kurz.length === 2 ? 2000 + Number(kurz) : Number(kurz)) : jahrAus(x);
      if (Number.isFinite(j)) s.gekuendigt.push({ col: i, jahr: j });
      return;
    }
    const j = jahrAus(x);
    if (!Number.isFinite(j)) return;
    if (x.startsWith('zahlung passiv')) s.passivZahlung.push({ col: i, jahr: j });
    else if (x.startsWith('zahlung supersponsor')) s.sspZahlung.push({ col: i, jahr: j });
  });
  return s;
}

/** Wählt das Blatt mit den Adressen und liest es. */
export function parsePassivListe(sheets: Record<string, Sheet>): PassivListe {
  const warnungen: string[] = [];
  const name =
    Object.keys(sheets).find((n) => n.toLowerCase().includes('gesammelte adressen')) ??
    Object.keys(sheets).find((n) => {
      const hdr = (sheets[n][0] ?? []).map((c) => (text(c) ?? '').toLowerCase());
      return hdr.includes('name') && hdr.includes('vorname') && hdr.includes('passiv');
    });
  if (!name) return { sheet: '', zeilen: [], jahre: [], dubletten: [], warnungen: ['Kein Blatt mit den Spalten Name, Vorname und Passiv gefunden.'] };
  const data = sheets[name];
  const sp = spalten(data[0] ?? []);
  if (sp.name < 0 || sp.vorname < 0 || sp.passiv < 0) warnungen.push('Spalten Name, Vorname oder Passiv fehlen.');
  const get = (r: Cell[], i: number) => (i >= 0 ? text(r[i]) : null);
  const zeilen: PassivZeile[] = [];
  const alleJahre = new Set<number>();
  // Jahre der Zahlungsspalten, in denen überhaupt etwas eingetragen ist
  const spaltenJahre = new Set<number>();
  for (const z of [...sp.passivZahlung, ...sp.sspZahlung]) {
    if (data.slice(1).some((row) => !!get(row ?? [], z.col))) spaltenJahre.add(z.jahr);
  }

  for (let r = 1; r < data.length; r++) {
    const row = data[r] ?? [];
    const nm = get(row, sp.name);
    const vn = get(row, sp.vorname);
    if (!nm && !vn) continue;
    const passiv = ja(row[sp.passiv]);
    const ssp = sp.supersponsor >= 0 && ja(row[sp.supersponsor]);
    const jahre = new Map<string, PassivJahr>();
    const setze = (j: PassivJahr) => {
      const k = `${j.jahr}|${j.art}`;
      const alt = jahre.get(k);
      if (!alt || (!alt.bezahlt && j.bezahlt)) jahre.set(k, { ...j, beitrag: j.beitrag ?? alt?.beitrag ?? null });
    };
    for (const z of sp.passivZahlung) {
      const t = get(row, z.col);
      if (!t) continue;
      const js = jahreInText(t);
      // Nur ausdrücklich als bezahlt vermerkte Jahre übernehmen (Text «bez. 2025»). Reine Beträge sagen ohne Farbe nichts aus.
      for (const j of js) {
        alleJahre.add(j);
        setze({ jahr: j, art: 'Passiv', bezahlt: true, beitrag: 70 });
      }
    }
    let letzterSspBetrag: number | null = null;
    for (const z of [...sp.sspZahlung].sort((a, b) => a.jahr - b.jahr)) {
      const t = get(row, z.col);
      if (!t) continue;
      const betrag = betragInText(t);
      if (betrag) letzterSspBetrag = betrag;
      for (const j of jahreInText(t)) {
        alleJahre.add(j);
        setze({ jahr: j, art: 'Supersponsor', bezahlt: true, beitrag: betrag ?? letzterSspBetrag ?? 200 });
      }
    }
    let gekuendigtPer: number | null = null;
    for (const g of sp.gekuendigt) {
      const t = get(row, g.col);
      if (t && /^(x|ja|gekündigt)/i.test(t)) gekuendigtPer = gekuendigtPer === null ? g.jahr : Math.min(gekuendigtPer, g.jahr);
    }
    const frau = sp.frau >= 0 && !!get(row, sp.frau);
    const herr = sp.herr >= 0 && !!get(row, sp.herr);
    const bem = sp.bemerkung.map((i) => get(row, i)).filter(Boolean).join(' · ') || null;
    zeilen.push({
      zeile: r + 1,
      name: nm ?? '',
      vorname: vn ?? '',
      strasse: get(row, sp.strasse),
      plz: get(row, sp.plz),
      ort: get(row, sp.ort),
      telefon: get(row, sp.telefon),
      email: get(row, sp.mail)?.toLowerCase() ?? null,
      betreuer: get(row, sp.betreuer),
      anrede: herr ? 'Lieber' : frau ? 'Liebe' : null,
      geschlecht: herr ? 'Männlich' : frau ? 'Weiblich' : null,
      passiv,
      supersponsor: ssp,
      kunde: sp.kunde >= 0 && ja(row[sp.kunde]),
      gekuendigtPer,
      jahre: [...jahre.values()].sort((a, b) => a.jahr - b.jahr || a.art.localeCompare(b.art)),
      bemerkung: bem,
    });
  }

  // Aktuelles Jahr der Liste: neustes Jahr mit Zahlungen. Wer Passiv «ja» ist und nicht gekündigt hat,
  // erhält für dieses Jahr eine (offene) Mitgliedschaft, auch wenn die Zahlung noch fehlt.
  const jahre = [...alleJahre].sort();
  const passivSpaltenJahre = sp.passivZahlung.map((z) => z.jahr).filter((j) => spaltenJahre.has(j));
  const aktuell = passivSpaltenJahre.length ? Math.max(...passivSpaltenJahre) : null;
  if (aktuell) {
    for (const z of zeilen) {
      if (z.gekuendigtPer !== null && z.gekuendigtPer < aktuell) continue;
      if (z.passiv && !z.jahre.some((j) => j.jahr === aktuell && j.art === 'Passiv')) z.jahre.push({ jahr: aktuell, art: 'Passiv', bezahlt: false, beitrag: 70 });
      if (z.supersponsor && !z.jahre.some((j) => j.jahr === aktuell && j.art === 'Supersponsor')) {
        const vorher = [...z.jahre].reverse().find((j) => j.art === 'Supersponsor');
        z.jahre.push({ jahr: aktuell, art: 'Supersponsor', bezahlt: false, beitrag: vorher?.beitrag ?? 200 });
      }
      z.jahre.sort((a, b) => a.jahr - b.jahr || a.art.localeCompare(b.art));
    }
  }
  for (const z of zeilen) {
    if (z.gekuendigtPer === null) continue;
    z.jahre = z.jahre.filter((j) => j.jahr <= z.gekuendigtPer!);
    for (const j of z.jahre) if (j.jahr === z.gekuendigtPer) j.gekuendigt = true;
  }

  const dubletten = findeDubletten(zeilen.map((z) => ({ ...z, id: z.zeile }))).map((g) => ({ stufe: g.stufe, grund: g.grund, zeilen: g.personen.map((p) => p.zeile) }));
  if (!zeilen.length) warnungen.push('Keine Adressen gefunden.');
  return { sheet: name, zeilen, jahre, dubletten, warnungen };
}

/** Kurzer Schlüssel für Anzeige und Sortierung. */
export function personText(p: { name: string; vorname: string; plz?: string | null; ort?: string | null }): string {
  return `${p.name} ${p.vorname}`.trim() + (p.plz || p.ort ? `, ${[p.plz, p.ort].filter(Boolean).join(' ')}` : '');
}

export { normKey };
