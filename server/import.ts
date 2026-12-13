import { KATEGORIEN, LIEFERTAGE, normalizeLines, PRICE_KEYS } from '../shared/logic';
import { one, q, tx } from './db';
import { bad, bool, int, str } from './http';

/**
 * Übernimmt die Daten aus dem Excel (im Browser ausgelesen):
 * Betreuer, Kundenliste, Preise/Gewichte und optional die aktuelle Bestellliste als Saison.
 * Bestehende Kunden (gleiche Kundennummer) werden aktualisiert.
 */
export async function runImport(body: Record<string, unknown>) {
  const betreuerNames = Array.isArray(body['betreuer']) ? (body['betreuer'] as unknown[]).map((b) => str(b, 60)).filter((b): b is string => !!b) : [];
  const customersIn = Array.isArray(body['customers']) ? (body['customers'] as Record<string, unknown>[]) : [];
  const settings = body['settings'] as Record<string, any> | undefined;
  const ordersIn = body['orders'] as { seasonName?: string; jahr?: number; aktivieren?: boolean; rows?: Record<string, unknown>[] } | undefined;
  if (!betreuerNames.length && !customersIn.length && !ordersIn?.rows?.length) throw bad('Keine Daten zum Importieren gefunden');

  return tx(async (db) => {
    // Betreuer
    const allNames = new Set(betreuerNames);
    for (const c of customersIn) {
      const b = str(c['betreuer'], 60);
      if (b) allNames.add(b);
    }
    for (const r of ordersIn?.rows ?? []) {
      const b = str(r['lieferant'], 60);
      if (b) allNames.add(b);
    }
    let sort = (await one<{ s: number }>('SELECT COALESCE(MAX(sort), -1) + 1 AS s FROM betreuer', [], db))?.s ?? 0;
    for (const name of allNames) {
      await q('INSERT INTO betreuer (name, sort) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING', [name, sort++], db);
    }
    const bRows = await q<{ id: number; name: string }>('SELECT id, name FROM betreuer', [], db);
    const bId = new Map(bRows.map((b) => [b.name.toLowerCase(), b.id]));
    const betreuerId = (name: unknown) => {
      const n = str(name, 60);
      return n ? (bId.get(n.toLowerCase()) ?? null) : null;
    };

    // Kunden
    const customers = customersIn
      .map((c) => {
        const nr = int(c['kundennummer']);
        const name = str(c['name'], 100);
        if (!nr || !name) return null;
        const kat = str(c['kategorie'], 30) ?? 'Zahlkunde';
        return {
          kundennummer: nr,
          name,
          vorname: str(c['vorname'], 100) ?? '',
          strasse: str(c['strasse'], 150),
          plz: str(c['plz'], 15),
          ort: str(c['ort'], 100),
          telefon: str(c['telefon'], 50),
          email: str(c['email'], 150)?.toLowerCase() ?? null,
          kategorie: (KATEGORIEN as readonly string[]).includes(kat) ? kat : 'Zahlkunde',
          betreuer_id: betreuerId(c['betreuer']),
          archiviert: bool(c['archiviert']),
          geschlecht: str(c['geschlecht'], 20),
          anrede: str(c['anrede'], 30),
        };
      })
      .filter((c): c is NonNullable<typeof c> => !!c);

    if (customers.length) {
      await q(
        `INSERT INTO customers (kundennummer, name, vorname, strasse, plz, ort, telefon, email, kategorie, betreuer_id, archiviert, geschlecht, anrede, quelle)
         SELECT x.kundennummer, x.name, x.vorname, x.strasse, x.plz, x.ort, x.telefon, x.email, x.kategorie, x.betreuer_id, x.archiviert, x.geschlecht, x.anrede, 'excel'
         FROM jsonb_to_recordset($1::jsonb) AS x(kundennummer int, name text, vorname text, strasse text, plz text, ort text, telefon text, email text,
              kategorie text, betreuer_id int, archiviert boolean, geschlecht text, anrede text)
         ON CONFLICT (kundennummer) DO UPDATE SET name = EXCLUDED.name, vorname = EXCLUDED.vorname, strasse = EXCLUDED.strasse, plz = EXCLUDED.plz,
           ort = EXCLUDED.ort, telefon = EXCLUDED.telefon, email = EXCLUDED.email, kategorie = EXCLUDED.kategorie, betreuer_id = EXCLUDED.betreuer_id,
           archiviert = EXCLUDED.archiviert, geschlecht = EXCLUDED.geschlecht, anrede = EXCLUDED.anrede, updated_at = NOW()`,
        [JSON.stringify(customers)],
        db,
      );
    }

    // Saison mit Bestellungen
    let seasonId: number | null = null;
    let ordersCount = 0;
    if (ordersIn?.rows && ordersIn.seasonName) {
      const name = str(ordersIn.seasonName, 60)!;
      const jahr = int(ordersIn.jahr) ?? new Date().getFullYear();
      const existing = await one<{ id: number }>('SELECT id FROM seasons WHERE name = $1', [name], db);
      if (existing) seasonId = existing.id;
      else seasonId = (await one<{ id: number }>('INSERT INTO seasons (name, jahr) VALUES ($1, $2) RETURNING id', [name, jahr], db))!.id;
      if (ordersIn.aktivieren !== false) {
        await q('UPDATE seasons SET aktiv = FALSE WHERE aktiv AND id <> $1', [seasonId], db);
        await q('UPDATE seasons SET aktiv = TRUE WHERE id = $1', [seasonId], db);
      }
      const rows = ordersIn.rows
        .map((r) => {
          const nr = int(r['kundennummer']);
          if (!nr) return null;
          const tag = str(r['liefertag'], 20);
          const st = (v: unknown) => {
            const n = int(v);
            return n !== null && n >= 0 && n <= 3 ? n : 0;
          };
          return {
            kundennummer: nr,
            liefertag: tag && (LIEFERTAGE as readonly string[]).includes(tag) ? tag : 'Donnerstag',
            lieferant_id: betreuerId(r['lieferant']),
            bemerkung: str(r['bemerkung'], 2000),
            be: normalizeLines(r['be']),
            li: normalizeLines(r['li']),
            gratis: bool(r['gratis']),
            be_status: st(r['beStatus']),
            li_status: st(r['liStatus']),
          };
        })
        .filter((r): r is NonNullable<typeof r> => !!r);
      if (rows.length) {
        const res = await q<{ n: number }>(
          `WITH x AS (
             SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(kundennummer int, liefertag text, lieferant_id int, bemerkung text, be jsonb, li jsonb,
               gratis boolean, be_status int, li_status int)
           ), ins AS (
             INSERT INTO orders (season_id, customer_id, liefertag, lieferant_id, bemerkung, be, li, gratis, be_status, li_status, updated_by)
             SELECT DISTINCT ON (c.id) $1, c.id, x.liefertag, x.lieferant_id, x.bemerkung, x.be, x.li, x.gratis, x.be_status, x.li_status, 'Import'
             FROM x JOIN customers c ON c.kundennummer = x.kundennummer
             ORDER BY c.id, x.be_status DESC, x.li_status DESC, (x.be::text <> '{}') DESC
             ON CONFLICT (season_id, customer_id) DO UPDATE SET liefertag = EXCLUDED.liefertag, lieferant_id = EXCLUDED.lieferant_id,
               bemerkung = EXCLUDED.bemerkung, be = EXCLUDED.be, li = EXCLUDED.li, gratis = EXCLUDED.gratis, be_status = EXCLUDED.be_status,
               li_status = EXCLUDED.li_status, version = orders.version + 1, updated_at = NOW(), updated_by = 'Import'
             RETURNING 1
           ) SELECT COUNT(*)::int AS n FROM ins`,
          [seasonId, JSON.stringify(rows)],
          db,
        );
        ordersCount = res[0]?.n ?? 0;
      }
      // Aktive Kunden ohne Zeile in der Bestellliste ergänzen (nur für die laufende Saison)
      if (ordersIn.aktivieren !== false) await q(
        `INSERT INTO orders (season_id, customer_id, liefertag, gratis)
         SELECT $1, id, 'Donnerstag', kategorie = 'Helfer' FROM customers WHERE NOT archiviert
         ON CONFLICT (season_id, customer_id) DO NOTHING`,
        [seasonId],
        db,
      );
    }

    // Preise und Gewichte
    const target = seasonId ?? (await one<{ id: number }>('SELECT id FROM seasons WHERE aktiv LIMIT 1', [], db))?.id ?? null;
    let settingsApplied = false;
    if (settings && target) {
      for (const k of PRICE_KEYS) {
        const v = settings[k];
        if (!v) continue;
        const preis = Number(v.preis);
        const intern = v.preisIntern === null || v.preisIntern === undefined || v.preisIntern === '' ? null : Number(v.preisIntern);
        const gewicht = Number(v.gewichtKg);
        if (!Number.isFinite(preis) || !Number.isFinite(gewicht)) continue;
        await q(
          `INSERT INTO season_products (season_id, product, preis, preis_intern, gewicht_kg) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (season_id, product) DO UPDATE SET preis = EXCLUDED.preis, preis_intern = EXCLUDED.preis_intern, gewicht_kg = EXCLUDED.gewicht_kg`,
          [target, k, preis, intern !== null && Number.isFinite(intern) ? intern : null, gewicht],
          db,
        );
        settingsApplied = true;
      }
    }

    return {
      betreuer: allNames.size,
      kunden: customers.length,
      bestellungen: ordersCount,
      seasonId,
      preise: settingsApplied,
    };
  });
}
