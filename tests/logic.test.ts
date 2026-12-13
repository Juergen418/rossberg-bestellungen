import { describe, expect, it } from 'vitest';
import { amounts, check, emptyLines, normalizeLines, normKey, report, type Lines } from '../shared/logic';
import { DEFAULT_SETTINGS } from '../server/model';

const lines = (v: Partial<Record<string, [number | null, number | null]>>): Lines => {
  const l = emptyLines();
  for (const [k, [stk, kg]] of Object.entries(v) as [keyof Lines, [number | null, number | null]][]) l[k] = { stk, kg };
  return l;
};

describe('Plausibilität wie im Excel', () => {
  it('leere Bestellung und Lieferung ergeben Status 1', () => {
    const r = check(emptyLines(), emptyLines());
    expect(r.bestellung).toBe(1);
    expect(r.lieferung).toBe(1);
  });
  it('Stück ODER kg ist korrekt, beides zusammen ist ein Fehler', () => {
    expect(check(lines({ forFil: [4, null] }), emptyLines()).bestellung).toBe(2);
    const r = check(lines({ forFil: [4, 1.2] }), emptyLines());
    expect(r.bestellung).toBe(3);
    expect(r.bestellungFehler).toEqual(['forFil']);
  });
  it('Lieferung braucht Stück UND kg, wenn das Produkt bestellt war', () => {
    const be = lines({ saiGan: [2, null] });
    expect(check(be, lines({ saiGan: [2, 1.3] })).lieferung).toBe(2);
    expect(check(be, lines({ saiGan: [2, null] })).lieferung).toBe(3);
    // nicht bestellt, aber vollständig geliefert ist in Ordnung
    expect(check(be, lines({ saiGan: [2, 1.3], forGan: [1, 0.5] })).lieferung).toBe(2);
    // nicht bestellt und nur Stück geliefert ist ein Fehler
    expect(check(be, lines({ saiGan: [2, 1.3], forGan: [1, null] })).lieferung).toBe(3);
  });
  it('0 gilt als leer', () => {
    expect(normalizeLines({ saiFil: { stk: 0, kg: '0' } }).saiFil).toEqual({ stk: null, kg: null });
    expect(normalizeLines({ saiFil: { stk: '3', kg: '1,25' } }).saiFil).toEqual({ stk: 3, kg: 1.25 });
  });
});

describe('Preise', () => {
  it('rechnet gelieferte kg mal Preis, Intern mit Intern-Preis, Passiv ohne Preis', () => {
    const li = lines({ saiGan: [2, 1.5], forGan: [1, 0.5], paForGan: [3, 1.6] });
    expect(amounts(li, 'Zahlkunde', DEFAULT_SETTINGS).total).toBe(1.5 * 36 + 0.5 * 32);
    expect(amounts(li, 'Intern', DEFAULT_SETTINGS).total).toBe(1.5 * 29 + 0.5 * 26);
  });
});

describe('Auswertung', () => {
  it('summiert pro Liefertag und rechnet den Stückbedarf mit Durchschnittsgewicht', () => {
    const r = report(
      [
        { liefertag: 'Mittwoch', kategorie: 'Zahlkunde', gratis: false, be: lines({ forFil: [4, null] }), li: lines({ forFil: [4, 0.8] }) },
        { liefertag: 'Mittwoch', kategorie: 'Zahlkunde', gratis: false, be: lines({ forFil: [null, 0.95] }), li: lines({ forFil: [5, 1.0] }) },
        { liefertag: 'Donnerstag', kategorie: 'Helfer', gratis: true, be: lines({ saiGan: [2, null] }), li: lines({ saiGan: [2, 1.2] }) },
        { liefertag: 'Donnerstag', kategorie: 'Passiv', gratis: false, be: lines({ paForGan: [3, null] }), li: lines({ paForGan: [3, 1.5] }) },
      ],
      DEFAULT_SETTINGS,
    );
    expect(r.tage.Mittwoch.bestellt.forFil).toEqual({ stk: 4, kg: 0.95 });
    expect(r.tage.Mittwoch.bedarfStk.forFil).toBe(9); // 4 + 0.95 / 0.19
    expect(r.tage.Donnerstag.bedarfStk.paForGan).toBe(3);
    expect(r.tage.Mittwoch.umsatz.forFil).toBeCloseTo(82.8, 2);
    expect(r.gratisWert).toBeCloseTo(43.2, 2);
    expect(r.passivWert).toBeCloseTo(48, 2);
    expect(r.umsatzBezahlt).toBeCloseTo(82.8, 2);
    expect(r.anzahlBestellungen).toBe(4);
  });
});

describe('Kundenabgleich', () => {
  it('ignoriert Gross/Klein, Umlaute und Leerzeichen', () => {
    expect(normKey(' Müller-Hug ')).toBe(normKey('mueller hug'));
    expect(normKey('Äbi')).toBe(normKey('Aebi'));
    expect(normKey('Zürcher')).toBe('zurcher');
  });
});
