import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import readXlsxFile from 'read-excel-file/node';
import { parseWorkbook, type Sheet } from '../shared/excel-import';

// Prüft den Import mit der echten Excel-Datei, falls sie lokal vorhanden ist (wird nie eingecheckt)
const FILE = process.env['EXCEL_TEST_FILE'] ?? '/home/claude/v2/oster.xlsm';

describe.skipIf(!existsSync(FILE))('Import aus dem bisherigen Excel', () => {
  it('liest Kunden, Betreuer, Preise und Bestellblätter', async () => {
    const sheets = await readXlsxFile(readFileSync(FILE));
    const map: Record<string, Sheet> = {};
    for (const s of sheets) map[s.sheet] = s.data as Sheet;
    const p = parseWorkbook(map, new Date('2026-12-13'));
    expect(p.customers.length).toBe(257);
    expect(p.customers.find((c) => c.kundennummer === 1034)?.archiviert).toBe(true);
    expect(p.betreuer).toContain('Billie');
    expect(p.betreuer.length).toBe(11);
    expect(p.settings?.saiFil.preis).toBe(52);
    expect(p.settings?.forGan.preisIntern).toBe(26);
    expect(p.settings?.forFil.gewichtKg).toBe(0.19);
    const ostern = p.orderSheets.find((s) => s.sheet === 'Ostern')!;
    expect(ostern.vorschlagName).toBe('Ostern 2027');
    expect(ostern.rows.length).toBe(257);
    const archiv = p.orderSheets.find((s) => s.sheet === 'BU 13-12-26 14-41-09')!;
    expect(archiv.vorschlagName).toBe('Ostern 2026');
    expect(archiv.mitBestellung).toBeGreaterThan(40);
    const strassmann = archiv.rows.find((r) => r.kundennummer === 1166)!;
    expect(strassmann.bemerkung).toBe('2 x 2 Kg verpacken.');
    expect(strassmann.beStatus).toBe(2);
    console.log('Warnungen:', p.warnungen);
  });
});
