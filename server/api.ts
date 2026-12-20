import {
  check,
  INTERN_LOCKED,
  KATEGORIEN,
  LIEFERTAGE,
  linesEmpty,
  normalizeLines,
  PRICE_KEYS,
  PRODUCT_KEYS,
  report,
  type Lines,
} from '../shared/logic';
import { one, q, tx, type Queryable } from './db';
import { bad, bool, conflict, forbidden, HttpError, int, notFound, str } from './http';
import { identityAdmin } from './identity-admin';
import { runImport } from './import';
import {
  activeSeason,
  CUSTOMER_COLS,
  DEFAULT_SETTINGS,
  ensureOrder,
  mapCustomer,
  mapOrder,
  nextKundennummer,
  ORDER_COLS,
  seasonSettings,
} from './model';
import { mapMembership, mapSale, passivInfo, registerPassivUndVerkauf } from './passiv';
import { Router, type Ctx } from './router';

const id = (ctx: Ctx, key = 'id'): number => {
  const n = int(ctx.params[key]);
  if (n === null) throw bad('Ungültige ID');
  return n;
};

function mapBetreuer(r: any) {
  return { id: r.id, name: r.name, email: r.email, aktiv: r.aktiv, sort: r.sort };
}
function mapSeason(r: any) {
  return { id: r.id, name: r.name, jahr: r.jahr, aktiv: r.aktiv, webformularOffen: r.webformular_offen };
}

function validateLines(raw: unknown): Lines {
  if (raw === null || typeof raw !== 'object') throw bad('Ungültige Mengen');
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

/** Bei Kategorie Intern bleiben die Filet-Felder unverändert (sie sind gesperrt). */
function keepInternLocked(kategorie: string, next: Lines, prev: Lines): Lines {
  if (kategorie !== 'Intern') return next;
  const out = structuredClone(next);
  for (const k of INTERN_LOCKED) out[k] = prev[k];
  return out;
}

async function loadOrder(orderId: number, db?: Queryable) {
  const row = await one(
    `SELECT ${ORDER_COLS}, c.kategorie AS c_kategorie FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = $1`,
    [orderId],
    db,
  );
  if (!row) throw notFound('Bestellung nicht gefunden');
  return row;
}

async function orderDetail(orderId: number) {
  const row = await one(`SELECT ${ORDER_COLS} FROM orders o WHERE o.id = $1`, [orderId]);
  if (!row) throw notFound('Bestellung nicht gefunden');
  const order = mapOrder(row);
  const c = await one(`SELECT ${CUSTOMER_COLS} FROM customers c WHERE c.id = $1`, [order.customerId]);
  const submissions = await q(
    `SELECT id, created_at, abgleich, daten, status FROM web_submissions WHERE order_id = $1 ORDER BY created_at DESC LIMIT 20`,
    [orderId],
  );
  const season = await one<{ jahr: number }>('SELECT jahr FROM seasons WHERE id = $1', [order.seasonId]);
  const passiv = c && season ? await passivInfo(c.id, season.jahr, { orderId }) : null;
  return {
    order,
    customer: c ? mapCustomer(c) : null,
    passiv,
    submissions: submissions.map((s) => ({ id: s.id, createdAt: s.created_at, abgleich: s.abgleich, daten: s.daten, status: s.status })),
  };
}

async function refreshWebStatus(orderId: number, db: Queryable) {
  const open = await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM web_submissions WHERE order_id = $1 AND status = 'offen'", [orderId], db);
  if (!open?.n) await q("UPDATE orders SET web_status = NULL WHERE id = $1 AND web_status = 'konflikt'", [orderId], db);
}

function customerInput(b: Record<string, unknown>) {
  const name = str(b['name'], 100);
  if (!name) throw bad('Name fehlt');
  const kategorie = str(b['kategorie'], 30) ?? 'Zahlkunde';
  if (!(KATEGORIEN as readonly string[]).includes(kategorie)) throw bad('Ungültige Kategorie');
  return {
    name,
    vorname: str(b['vorname'], 100) ?? '',
    strasse: str(b['strasse'], 150),
    plz: str(b['plz'], 15),
    ort: str(b['ort'], 100),
    telefon: str(b['telefon'], 50),
    email: str(b['email'], 150)?.toLowerCase() ?? null,
    kategorie,
    betreuerId: int(b['betreuerId']),
    archiviert: bool(b['archiviert']),
    geschlecht: str(b['geschlecht'], 20),
    anrede: str(b['anrede'], 30),
    notiz: str(b['notiz'], 2000),
  };
}

export function buildApi(): Router {
  const r = new Router();

  // ---------- Grunddaten ----------
  r.add('GET', '/api/bootstrap', async ({ auth }) => {
    const betreuer = await q('SELECT id, name, email, aktiv, sort FROM betreuer ORDER BY sort, name');
    const seasons = await q('SELECT id, name, jahr, aktiv, webformular_offen FROM seasons ORDER BY jahr DESC, id DESC');
    return { me: auth, betreuer: betreuer.map(mapBetreuer), seasons: seasons.map(mapSeason) };
  });

  r.add('GET', '/api/seasons/:id', async (ctx) => {
    const s = await one('SELECT id, name, jahr, aktiv, webformular_offen FROM seasons WHERE id = $1', [id(ctx)]);
    if (!s) throw notFound('Saison nicht gefunden');
    return { season: mapSeason(s), settings: await seasonSettings(s.id) };
  });

  r.add('GET', '/api/seasons/:id/orders', async (ctx) => {
    const rows = await q(
      `SELECT ${ORDER_COLS}, ${CUSTOMER_COLS.replace(/c\.(\w+)/g, 'c.$1 AS c_$1')}
       FROM orders o JOIN customers c ON c.id = o.customer_id
       WHERE o.season_id = $1
       ORDER BY lower(c.name), lower(c.vorname)`,
      [id(ctx)],
    );
    return rows.map((row) => {
      const c: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(row)) if (k.startsWith('c_')) c[k.slice(2)] = v;
      return { order: mapOrder(row), customer: mapCustomer(c) };
    });
  });

  r.add('GET', '/api/seasons/:id/report', async (ctx) => {
    const seasonId = id(ctx);
    const betreuer = int(ctx.query.get('betreuer'));
    const settings = await seasonSettings(seasonId);
    const rows = await q(
      `SELECT o.liefertag, o.gratis, o.be, o.li, c.kategorie
       FROM orders o JOIN customers c ON c.id = o.customer_id
       WHERE o.season_id = $1 AND ($2::int IS NULL OR c.betreuer_id = $2)`,
      [seasonId, betreuer],
    );
    return {
      settings,
      report: report(
        rows.map((x) => ({ liefertag: x.liefertag, kategorie: x.kategorie, gratis: x.gratis, be: normalizeLines(x.be), li: normalizeLines(x.li) })),
        settings,
      ),
    };
  });

  // ---------- Bestellungen ----------
  r.add('GET', '/api/orders/:id', async (ctx) => orderDetail(id(ctx)));

  r.add('PUT', '/api/orders/:id', async (ctx) => {
    const orderId = id(ctx);
    const b = ctx.body;
    const version = int(b['version']);
    await tx(async (db) => {
      await q('SELECT 1 FROM orders WHERE id = $1 FOR UPDATE', [orderId], db);
      const row = await loadOrder(orderId, db);
      const cur = mapOrder(row);
      if (version !== null && version !== cur.version) {
        throw conflict('Die Bestellung wurde inzwischen von jemand anderem geändert.', { order: cur });
      }
      const next = { ...cur };
      if ('be' in b) {
        if (cur.beStatus !== 0) throw conflict('Die Bestellung ist abgeschlossen.', { order: cur });
        next.be = keepInternLocked(row.c_kategorie, validateLines(b['be']), cur.be);
      }
      if ('li' in b) {
        if (cur.liStatus !== 0) throw conflict('Die Lieferung ist abgeschlossen.', { order: cur });
        next.li = keepInternLocked(row.c_kategorie, validateLines(b['li']), cur.li);
      }
      if ('liefertag' in b || 'lieferantId' in b || 'bemerkung' in b) {
        if (cur.beStatus !== 0) throw conflict('Die Bestellung ist abgeschlossen.', { order: cur });
      }
      if ('liefertag' in b) {
        const t = str(b['liefertag'], 20);
        if (!t || !(LIEFERTAGE as readonly string[]).includes(t)) throw bad('Ungültiger Liefertag');
        next.liefertag = t;
      }
      if ('lieferantId' in b) next.lieferantId = int(b['lieferantId']);
      if ('bemerkung' in b) next.bemerkung = str(b['bemerkung'], 2000);
      if ('gratis' in b) {
        if (cur.liStatus !== 0) throw conflict('Die Lieferung ist abgeschlossen.', { order: cur });
        next.gratis = bool(b['gratis']);
      }
      await q(
        `UPDATE orders SET be = $2, li = $3, liefertag = $4, lieferant_id = $5, bemerkung = $6, gratis = $7,
           version = version + 1, updated_at = NOW(), updated_by = $8
         WHERE id = $1`,
        [orderId, JSON.stringify(next.be), JSON.stringify(next.li), next.liefertag, next.lieferantId, next.bemerkung, next.gratis, ctx.auth.name],
        db,
      );
    });
    return orderDetail(orderId);
  });

  r.add('POST', '/api/orders/:id/status', async (ctx) => {
    const orderId = id(ctx);
    const bereich = str(ctx.body['bereich']);
    const aktion = str(ctx.body['aktion']);
    if (bereich !== 'bestellung' && bereich !== 'lieferung') throw bad('Ungültiger Bereich');
    if (aktion !== 'abschliessen' && aktion !== 'bearbeiten') throw bad('Ungültige Aktion');
    const version = int(ctx.body['version']);
    await tx(async (db) => {
      await q('SELECT 1 FROM orders WHERE id = $1 FOR UPDATE', [orderId], db);
      const cur = mapOrder(await loadOrder(orderId, db));
      if (version !== null && version !== cur.version) {
        throw conflict('Die Bestellung wurde inzwischen von jemand anderem geändert.', { order: cur });
      }
      const result = check(cur.be, cur.li);
      const col = bereich === 'bestellung' ? 'be_status' : 'li_status';
      const value = aktion === 'bearbeiten' ? 0 : bereich === 'bestellung' ? result.bestellung : result.lieferung;
      const clearNeu = bereich === 'bestellung' && aktion === 'abschliessen' ? ", web_status = CASE WHEN web_status = 'neu' THEN NULL ELSE web_status END" : '';
      await q(
        `UPDATE orders SET ${col} = $2${clearNeu}, version = version + 1, updated_at = NOW(), updated_by = $3 WHERE id = $1`,
        [orderId, value, ctx.auth.name],
        db,
      );
    });
    return orderDetail(orderId);
  });

  r.add('POST', '/api/orders/:id/web-gesehen', async (ctx) => {
    const orderId = id(ctx);
    await q("UPDATE orders SET web_status = NULL, version = version + 1, updated_at = NOW() WHERE id = $1 AND web_status = 'neu'", [orderId]);
    return orderDetail(orderId);
  });

  r.add('POST', '/api/submissions/:id/uebernehmen', async (ctx) => {
    const subId = id(ctx);
    const orderId = await tx(async (db) => {
      const s = await one("SELECT id, order_id, daten, status FROM web_submissions WHERE id = $1 FOR UPDATE", [subId], db);
      if (!s || !s.order_id) throw notFound('Eingang nicht gefunden');
      if (s.status !== 'offen') throw conflict('Dieser Eingang wurde bereits bearbeitet.');
      const row = await loadOrder(s.order_id, db);
      const cur = mapOrder(row);
      const be = keepInternLocked(row.c_kategorie, normalizeLines(s.daten?.mengen), cur.be);
      const liefertag = (LIEFERTAGE as readonly string[]).includes(s.daten?.liefertag) ? s.daten.liefertag : cur.liefertag;
      const notiz = s.daten?.bemerkungZeile as string | undefined;
      const bemerkung = [cur.bemerkung, notiz].filter(Boolean).join('\n') || null;
      await q(
        `UPDATE orders SET be = $2, liefertag = $3, bemerkung = $4, be_status = 0, web_status = NULL,
           version = version + 1, updated_at = NOW(), updated_by = $5 WHERE id = $1`,
        [cur.id, JSON.stringify(be), liefertag, bemerkung, ctx.auth.name],
        db,
      );
      await q("UPDATE web_submissions SET status = 'uebernommen' WHERE id = $1", [subId], db);
      await refreshWebStatus(cur.id, db);
      return cur.id;
    });
    return orderDetail(orderId);
  });

  r.add('POST', '/api/submissions/:id/verwerfen', async (ctx) => {
    const subId = id(ctx);
    const orderId = await tx(async (db) => {
      const s = await one('SELECT id, order_id, status FROM web_submissions WHERE id = $1 FOR UPDATE', [subId], db);
      if (!s || !s.order_id) throw notFound('Eingang nicht gefunden');
      await q("UPDATE web_submissions SET status = 'verworfen' WHERE id = $1", [subId], db);
      await refreshWebStatus(s.order_id, db);
      return s.order_id as number;
    });
    return orderDetail(orderId);
  });

  // ---------- Kunden ----------
  r.add('GET', '/api/customers', async () => {
    const rows = await q(`SELECT ${CUSTOMER_COLS} FROM customers c ORDER BY lower(c.name), lower(c.vorname)`);
    return rows.map(mapCustomer);
  });

  r.add('GET', '/api/customers/:id', async (ctx) => {
    const c = await one(`SELECT ${CUSTOMER_COLS} FROM customers c WHERE c.id = $1`, [id(ctx)]);
    if (!c) throw notFound('Kunde nicht gefunden');
    const history = await q(
      `SELECT s.name AS saison, o.id AS order_id, o.be_status, o.li_status, o.be, o.li
       FROM orders o JOIN seasons s ON s.id = o.season_id WHERE o.customer_id = $1 ORDER BY s.jahr DESC, s.id DESC`,
      [c.id],
    );
    const mitgliedschaften = (
      await q(
        `SELECT m.id, m.customer_id, m.jahr, m.art, m.beitrag::float8 AS beitrag, m.bezahlt, to_char(m.bezahlt_am, 'YYYY-MM-DD') AS bezahlt_am,
           m.anspruch_fische::float8 AS anspruch_fische, m.gekuendigt, m.bemerkung, m.quelle
         FROM memberships m WHERE m.customer_id = $1 ORDER BY m.jahr DESC, m.art`,
        [c.id],
      )
    ).map(mapMembership);
    const verkaeufe = (
      await q(
        `SELECT s.id, s.customer_id, s.bezeichnung, s.verantwortlich_id, s.art, to_char(s.bestellt_am, 'YYYY-MM-DD') AS bestellt_am,
           to_char(s.termin, 'YYYY-MM-DD') AS termin, s.be, s.li, to_char(s.geliefert_am, 'YYYY-MM-DD') AS geliefert_am, s.teich,
           s.rabatt_prozent::float8 AS rabatt_prozent, s.preise, s.betrag::float8 AS betrag, to_char(s.bezahlt_am, 'YYYY-MM-DD') AS bezahlt_am,
           s.zahlungsart, s.betrag_erhalten::float8 AS betrag_erhalten, s.storniert, s.bemerkung, s.version, s.created_at, s.created_by, s.updated_at, s.updated_by
         FROM sales s WHERE s.customer_id = $1 ORDER BY s.bestellt_am DESC, s.id DESC LIMIT 100`,
        [c.id],
      )
    ).map(mapSale);
    return {
      customer: mapCustomer(c),
      mitgliedschaften,
      verkaeufe,
      history: history.map((h) => ({
        saison: h.saison,
        orderId: h.order_id,
        beStatus: h.be_status,
        liStatus: h.li_status,
        hatBestellung: !linesEmpty(normalizeLines(h.be)),
        hatLieferung: !linesEmpty(normalizeLines(h.li)),
      })),
    };
  });

  r.add('POST', '/api/customers', async (ctx) => {
    const c = customerInput(ctx.body);
    const newId = await tx(async (db) => {
      const nr = int(ctx.body['kundennummer']) ?? (await nextKundennummer(db));
      const exists = await one('SELECT 1 FROM customers WHERE kundennummer = $1', [nr], db);
      if (exists) throw conflict(`Kundennummer ${nr} ist bereits vergeben.`);
      const row = await one<{ id: number }>(
        `INSERT INTO customers (kundennummer, name, vorname, strasse, plz, ort, telefon, email, kategorie, betreuer_id, archiviert, geschlecht, anrede, notiz, quelle)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'manuell') RETURNING id`,
        [nr, c.name, c.vorname, c.strasse, c.plz, c.ort, c.telefon, c.email, c.kategorie, c.betreuerId, c.archiviert, c.geschlecht, c.anrede, c.notiz],
        db,
      );
      const season = await activeSeason(db);
      if (season && !c.archiviert) await ensureOrder(season.id, row!.id, db);
      return row!.id;
    });
    const c2 = await one(`SELECT ${CUSTOMER_COLS} FROM customers c WHERE c.id = $1`, [newId]);
    return mapCustomer(c2);
  });

  r.add('PUT', '/api/customers/:id', async (ctx) => {
    const customerId = id(ctx);
    const c = customerInput(ctx.body);
    await tx(async (db) => {
      const old = await one('SELECT id FROM customers WHERE id = $1 FOR UPDATE', [customerId], db);
      if (!old) throw notFound('Kunde nicht gefunden');
      await q(
        `UPDATE customers SET name=$2, vorname=$3, strasse=$4, plz=$5, ort=$6, telefon=$7, email=$8, kategorie=$9, betreuer_id=$10,
           archiviert=$11, geschlecht=$12, anrede=$13, notiz=$14, updated_at=NOW() WHERE id=$1`,
        [customerId, c.name, c.vorname, c.strasse, c.plz, c.ort, c.telefon, c.email, c.kategorie, c.betreuerId, c.archiviert, c.geschlecht, c.anrede, c.notiz],
        db,
      );
      const season = await activeSeason(db);
      if (season && !c.archiviert) await ensureOrder(season.id, customerId, db);
    });
    const c2 = await one(`SELECT ${CUSTOMER_COLS} FROM customers c WHERE c.id = $1`, [customerId]);
    return mapCustomer(c2);
  });

  // ---------- Admin: Mitglieder ----------
  r.add(
    'GET',
    '/api/admin/members',
    async () => {
      const rows = await q('SELECT id, email, name, role, betreuer_id, aktiv FROM members ORDER BY aktiv DESC, lower(name)');
      let logins: Map<string, { id: string; lastSignInAt?: string }> | null = null;
      try {
        logins = await identityAdmin().listEmails();
      } catch (e) {
        console.error('Identity nicht erreichbar', e);
      }
      return rows.map((m) => ({
        id: m.id,
        email: m.email,
        name: m.name,
        role: m.role,
        betreuerId: m.betreuer_id,
        aktiv: m.aktiv,
        login: logins ? (logins.has(m.email.toLowerCase()) ? 'vorhanden' : 'fehlt') : 'unbekannt',
        letzteAnmeldung: logins?.get(m.email.toLowerCase())?.lastSignInAt ?? null,
      }));
    },
    { admin: true },
  );

  r.add(
    'POST',
    '/api/admin/members',
    async (ctx) => {
      const email = str(ctx.body['email'], 150)?.toLowerCase();
      const name = str(ctx.body['name'], 100);
      const role = str(ctx.body['role']) ?? 'betreuer';
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Ungültige E-Mail-Adresse');
      if (!name) throw bad('Name fehlt');
      if (role !== 'admin' && role !== 'betreuer') throw bad('Ungültige Rolle');
      const exists = await one('SELECT id FROM members WHERE lower(email) = $1', [email]);
      if (exists) throw conflict('Diese E-Mail-Adresse ist bereits erfasst.');
      let identityId: string | null = null;
      try {
        identityId = await identityAdmin().ensureUser(email, name);
      } catch (e) {
        console.error(e);
        throw new HttpError(502, 'Das Login konnte nicht angelegt werden. Ist Netlify Identity aktiviert?');
      }
      const row = await one(
        'INSERT INTO members (email, name, role, betreuer_id, identity_id) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [email, name, role, int(ctx.body['betreuerId']), identityId],
      );
      return { id: row!.id, email };
    },
    { admin: true },
  );

  r.add(
    'PUT',
    '/api/admin/members/:id',
    async (ctx) => {
      const memberId = id(ctx);
      const role = str(ctx.body['role']) ?? 'betreuer';
      if (role !== 'admin' && role !== 'betreuer') throw bad('Ungültige Rolle');
      const aktiv = ctx.body['aktiv'] === undefined ? true : bool(ctx.body['aktiv']);
      if (memberId === ctx.auth.memberId && (role !== 'admin' || !aktiv)) throw forbidden('Du kannst Dir die Admin-Rechte nicht selbst entziehen.');
      await q('UPDATE members SET name = COALESCE($2, name), role = $3, betreuer_id = $4, aktiv = $5, updated_at = NOW() WHERE id = $1', [
        memberId,
        str(ctx.body['name'], 100),
        role,
        int(ctx.body['betreuerId']),
        aktiv,
      ]);
      return { ok: true };
    },
    { admin: true },
  );

  r.add(
    'DELETE',
    '/api/admin/members/:id',
    async (ctx) => {
      const memberId = id(ctx);
      if (memberId === ctx.auth.memberId) throw forbidden('Du kannst Dich nicht selbst löschen.');
      const m = await one('SELECT email FROM members WHERE id = $1', [memberId]);
      if (!m) throw notFound();
      try {
        await identityAdmin().deleteUserByEmail(m.email);
      } catch (e) {
        console.error(e);
      }
      await q('DELETE FROM members WHERE id = $1', [memberId]);
      return { ok: true };
    },
    { admin: true },
  );

  // ---------- Admin: Betreuer ----------
  r.add(
    'POST',
    '/api/admin/betreuer',
    async (ctx) => {
      const name = str(ctx.body['name'], 60);
      if (!name) throw bad('Name fehlt');
      const row = await one(
        'INSERT INTO betreuer (name, email, sort) VALUES ($1, $2, COALESCE((SELECT MAX(sort) + 1 FROM betreuer), 0)) ON CONFLICT (name) DO NOTHING RETURNING id, name, email, aktiv, sort',
        [name, str(ctx.body['email'], 150)?.toLowerCase() ?? null],
      );
      if (!row) throw conflict('Diesen Namen gibt es schon.');
      return mapBetreuer(row);
    },
    { admin: true },
  );

  r.add(
    'PUT',
    '/api/admin/betreuer/:id',
    async (ctx) => {
      const name = str(ctx.body['name'], 60);
      if (!name) throw bad('Name fehlt');
      const row = await one(
        'UPDATE betreuer SET name = $2, email = $3, aktiv = $4, sort = COALESCE($5, sort) WHERE id = $1 RETURNING id, name, email, aktiv, sort',
        [id(ctx), name, str(ctx.body['email'], 150)?.toLowerCase() ?? null, ctx.body['aktiv'] === undefined ? true : bool(ctx.body['aktiv']), int(ctx.body['sort'])],
      );
      if (!row) throw notFound();
      return mapBetreuer(row);
    },
    { admin: true },
  );

  // ---------- Admin: Saisons, Preise, Gewichte ----------
  r.add(
    'POST',
    '/api/admin/seasons',
    async (ctx) => {
      const name = str(ctx.body['name'], 60);
      const jahr = int(ctx.body['jahr']);
      if (!name || !jahr) throw bad('Name und Jahr angeben');
      const seasonId = await tx(async (db) => {
        const exists = await one('SELECT 1 FROM seasons WHERE name = $1', [name], db);
        if (exists) throw conflict('Eine Saison mit diesem Namen gibt es schon.');
        const prev = await activeSeason(db);
        const prevSettings = prev ? await seasonSettings(prev.id, db) : DEFAULT_SETTINGS;
        await q('UPDATE seasons SET aktiv = FALSE WHERE aktiv', [], db);
        const s = await one<{ id: number }>('INSERT INTO seasons (name, jahr, aktiv, webformular_offen) VALUES ($1, $2, TRUE, TRUE) RETURNING id', [name, jahr], db);
        for (const k of PRICE_KEYS) {
          const p = prevSettings[k];
          await q('INSERT INTO season_products (season_id, product, preis, preis_intern, gewicht_kg) VALUES ($1,$2,$3,$4,$5)', [s!.id, k, p.preis, p.preisIntern, p.gewichtKg], db);
        }
        await q(
          `INSERT INTO orders (season_id, customer_id, liefertag, gratis)
           SELECT $1, id, 'Donnerstag', kategorie = 'Helfer' FROM customers WHERE NOT archiviert`,
          [s!.id],
          db,
        );
        return s!.id;
      });
      return { id: seasonId };
    },
    { admin: true },
  );

  r.add(
    'PUT',
    '/api/admin/seasons/:id',
    async (ctx) => {
      const seasonId = id(ctx);
      await tx(async (db) => {
        if (ctx.body['aktiv'] === true) {
          await q('UPDATE seasons SET aktiv = FALSE WHERE aktiv AND id <> $1', [seasonId], db);
          await q('UPDATE seasons SET aktiv = TRUE WHERE id = $1', [seasonId], db);
        }
        if ('webformularOffen' in ctx.body) await q('UPDATE seasons SET webformular_offen = $2 WHERE id = $1', [seasonId, bool(ctx.body['webformularOffen'])], db);
        if ('name' in ctx.body) {
          const name = str(ctx.body['name'], 60);
          if (!name) throw bad('Name fehlt');
          await q('UPDATE seasons SET name = $2 WHERE id = $1', [seasonId, name], db);
        }
      });
      return { ok: true };
    },
    { admin: true },
  );

  r.add(
    'PUT',
    '/api/admin/seasons/:id/products',
    async (ctx) => {
      const seasonId = id(ctx);
      const p = ctx.body['settings'] as Record<string, any> | undefined;
      if (!p || typeof p !== 'object') throw bad('Preise fehlen');
      await tx(async (db) => {
        for (const k of PRICE_KEYS) {
          const v = p[k];
          if (!v) continue;
          const preis = Number(String(v.preis ?? '').replace(',', '.'));
          const intern = v.preisIntern === null || v.preisIntern === '' || v.preisIntern === undefined ? null : Number(String(v.preisIntern).replace(',', '.'));
          const gewicht = Number(String(v.gewichtKg ?? '').replace(',', '.'));
          if (!Number.isFinite(preis) || preis < 0 || (intern !== null && (!Number.isFinite(intern) || intern < 0)) || !Number.isFinite(gewicht) || gewicht <= 0) {
            throw bad('Ungültiger Preis oder ungültiges Gewicht');
          }
          await q(
            `INSERT INTO season_products (season_id, product, preis, preis_intern, gewicht_kg) VALUES ($1,$2,$3,$4,$5)
             ON CONFLICT (season_id, product) DO UPDATE SET preis = EXCLUDED.preis, preis_intern = EXCLUDED.preis_intern, gewicht_kg = EXCLUDED.gewicht_kg`,
            [seasonId, k, preis, intern, gewicht],
            db,
          );
        }
      });
      return { settings: await seasonSettings(seasonId) };
    },
    { admin: true },
  );

  // ---------- Admin: Import aus dem Excel ----------
  r.add('POST', '/api/admin/import', async (ctx) => runImport(ctx.body), { admin: true });

  // ---------- Passivmitglieder, Verkauf, Dubletten ----------
  registerPassivUndVerkauf(r);

  return r;
}
