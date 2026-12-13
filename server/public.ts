import { createHash } from 'node:crypto';
import { emptyLines, linesEmpty, LIEFERTAGE, normalizeLines, normEmail, normKey, PRICE_KEYS, PRODUCTS, type Lines } from '../shared/logic';
import { one, q, tx } from './db';
import { sendMail } from './email';
import { env } from './env';
import { bad, conflict, str } from './http';
import { activeSeason, ensureOrder, nextKundennummer, seasonSettings } from './model';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_STK = 100;
const MAX_KG = 50;

export async function publicInfo() {
  const s = await activeSeason();
  if (!s) return { offen: false, saison: null, produkte: [], liefertage: LIEFERTAGE };
  const settings = await seasonSettings(s.id);
  return {
    offen: s.webformular_offen,
    saison: s.name,
    liefertage: LIEFERTAGE,
    produkte: PRICE_KEYS.map((k) => ({
      key: k,
      label: PRODUCTS.find((p) => p.key === k)!.label,
      preisProKg: settings[k].preis,
      gewichtKg: settings[k].gewichtKg,
    })),
  };
}

export interface PublicOrderInput {
  vorname: string;
  name: string;
  strasse: string;
  plz: string;
  ort: string;
  telefon: string | null;
  email: string;
  liefertag: string;
  bemerkung: string | null;
  mengen: Lines;
}

/** Prüft die Formulareingaben. Gibt null zurück, wenn es offensichtlich ein Bot war (still verwerfen). */
export function validatePublicOrder(b: Record<string, unknown>, now = Date.now()): PublicOrderInput | null {
  if (str(b['website'])) return null; // Honeypot
  const started = Number(b['gestartet']);
  if (!Number.isFinite(started) || now - started < 3000) return null; // zu schnell ausgefüllt

  const req = (key: string, max: number, label: string) => {
    const v = str(b[key], max + 1);
    if (!v) throw bad(`Bitte ${label} angeben.`);
    if (v.length > max) throw bad(`${label} ist zu lang.`);
    return v;
  };
  const vorname = req('vorname', 80, 'Vorname');
  const name = req('name', 80, 'Name');
  const strasse = req('strasse', 120, 'Strasse');
  const plz = req('plz', 10, 'PLZ');
  if (!/^[0-9A-Za-z -]{4,10}$/.test(plz)) throw bad('Bitte eine gültige PLZ angeben.');
  const ort = req('ort', 80, 'Ort');
  const email = req('email', 150, 'E-Mail').toLowerCase();
  if (!EMAIL_RE.test(email)) throw bad('Bitte eine gültige E-Mail-Adresse angeben.');
  const telefon = str(b['telefon'], 40);
  const liefertag = str(b['liefertag'], 20);
  if (!liefertag || !(LIEFERTAGE as readonly string[]).includes(liefertag)) throw bad('Bitte einen Liefertag wählen.');
  const bemerkung = str(b['bemerkung'], 1000);
  if (b['datenschutz'] !== true) throw bad('Bitte die Datenschutzhinweise bestätigen.');

  const mengen = emptyLines();
  const produkte = (b['produkte'] ?? {}) as Record<string, any>;
  for (const k of PRICE_KEYS) {
    const p = produkte[k];
    if (!p) continue;
    const raw = p.menge;
    if (raw === null || raw === undefined || raw === '' || Number(String(raw).replace(',', '.')) === 0) continue;
    const menge = Number(String(raw).replace(',', '.'));
    const einheit = p.einheit === 'kg' ? 'kg' : 'stk';
    if (!Number.isFinite(menge) || menge < 0) throw bad('Ungültige Menge.');
    if (einheit === 'stk') {
      if (!Number.isInteger(menge) || menge > MAX_STK) throw bad(`Bitte ganze Stückzahlen bis ${MAX_STK} angeben.`);
      mengen[k] = { stk: menge, kg: null };
    } else {
      if (menge > MAX_KG) throw bad(`Bitte höchstens ${MAX_KG} kg pro Sorte bestellen.`);
      mengen[k] = { stk: null, kg: Math.round(menge * 100) / 100 };
    }
  }
  if (linesEmpty(mengen)) throw bad('Bitte mindestens eine Fischsorte bestellen.');
  return { vorname, name, strasse, plz, ort, telefon, email, liefertag, bemerkung, mengen };
}

function mengenText(m: Lines): string {
  return PRICE_KEYS.filter((k) => m[k].stk || m[k].kg)
    .map((k) => {
      const label = PRODUCTS.find((p) => p.key === k)!.label;
      return m[k].stk ? `  ${label}: ${m[k].stk} Stück` : `  ${label}: ${String(m[k].kg).replace('.', ',')} kg`;
    })
    .join('\n');
}

function datum(): string {
  return new Intl.DateTimeFormat('de-CH', { timeZone: 'Europe/Zurich', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
}

/**
 * Nimmt eine Bestellung aus dem öffentlichen Formular entgegen:
 * 1. Abgleich mit bestehenden Kunden über die E-Mail, sonst über Name, Vorname und PLZ.
 * 2. Kein Treffer: Kunde wird neu angelegt, Bemerkung "Neukunde (Webformular)".
 * 3. Ist die Bestellung des Kunden noch leer und offen, werden die Mengen direkt eingetragen (Status "neu").
 *    Sonst bleibt die bestehende Bestellung unverändert und der Betreuer entscheidet (Status "konflikt").
 * Die Antwort verrät nie, ob jemand schon Kunde ist.
 */
export async function submitPublicOrder(input: PublicOrderInput, ip: string | null, appUrl: string): Promise<void> {
  const season = await activeSeason();
  if (!season || !season.webformular_offen) throw conflict('Bestellungen sind zurzeit leider nicht möglich.');

  const result = await tx(async (db) => {
    const email = normEmail(input.email);
    const keyName = normKey(input.name);
    const keyVorname = normKey(input.vorname);
    type C = { id: number; name: string; vorname: string; plz: string | null; strasse: string | null; ort: string | null; telefon: string | null; email: string | null; archiviert: boolean; betreuer_id: number | null; kategorie: string };
    const cols = 'id, name, vorname, plz, strasse, ort, telefon, email, archiviert, betreuer_id, kategorie';

    let customer: C | null = null;
    let abgleich: 'email' | 'name' | 'neu' = 'neu';
    const byEmail = await q<C>(`SELECT ${cols} FROM customers WHERE lower(email) = $1 ORDER BY archiviert, id`, [email], db);
    if (byEmail.length === 1) customer = byEmail[0];
    else if (byEmail.length > 1) {
      const same = byEmail.filter((c) => normKey(c.vorname) === keyVorname && normKey(c.name) === keyName);
      const sameVorname = byEmail.filter((c) => normKey(c.vorname) === keyVorname);
      customer = same.length === 1 ? same[0] : sameVorname.length === 1 ? sameVorname[0] : null;
    }
    if (customer) abgleich = 'email';
    else {
      const byPlz = await q<C>(`SELECT ${cols} FROM customers WHERE regexp_replace(coalesce(plz, ''), '\\s', '', 'g') = $1`, [input.plz.replace(/\s/g, '')], db);
      const hits = byPlz.filter((c) => normKey(c.name) === keyName && normKey(c.vorname) === keyVorname);
      if (hits.length === 1) {
        customer = hits[0];
        abgleich = 'name';
      }
    }

    const neu = !customer;
    if (!customer) {
      const nr = await nextKundennummer(db);
      customer = (await one<C>(
        `INSERT INTO customers (kundennummer, name, vorname, strasse, plz, ort, telefon, email, kategorie, quelle, notiz)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Zahlkunde','web',$9) RETURNING ${cols}`,
        [nr, input.name, input.vorname, input.strasse, input.plz, input.ort, input.telefon, email, `Neukunde (Webformular, ${datum()})`],
        db,
      ))!;
    } else if (customer.archiviert) {
      await q('UPDATE customers SET archiviert = FALSE, updated_at = NOW() WHERE id = $1', [customer.id], db);
    }

    // Abweichende Kontaktangaben nur melden, nie automatisch überschreiben
    const abweichungen: Record<string, { bisher: string | null; neu: string | null }> = {};
    if (!neu) {
      const cmp: [string, string | null, string | null][] = [
        ['Strasse', customer.strasse, input.strasse],
        ['PLZ', customer.plz, input.plz],
        ['Ort', customer.ort, input.ort],
        ['Telefon', customer.telefon, input.telefon],
        ['E-Mail', customer.email, email],
      ];
      for (const [label, alt, neuWert] of cmp) {
        if (neuWert && normKey(alt) !== normKey(neuWert)) abweichungen[label] = { bisher: alt, neu: neuWert };
      }
    }

    await ensureOrder(season.id, customer.id, db, input.liefertag);
    const order = await one<{ id: number; be: unknown; be_status: number; bemerkung: string | null }>(
      'SELECT id, be, be_status, bemerkung FROM orders WHERE season_id = $1 AND customer_id = $2 FOR UPDATE',
      [season.id, customer.id],
      db,
    );
    const bemerkungZeile = [neu ? 'Neukunde (Webformular)' : null, `Webformular ${datum()}${input.bemerkung ? `: ${input.bemerkung}` : ''}`]
      .filter(Boolean)
      .join('. ');
    const direkt = order!.be_status === 0 && linesEmpty(normalizeLines(order!.be));

    if (direkt) {
      const bemerkung = [order!.bemerkung, bemerkungZeile].filter(Boolean).join('\n');
      await q(
        `UPDATE orders SET be = $2, liefertag = $3, bemerkung = $4, web_status = 'neu', version = version + 1, updated_at = NOW(), updated_by = 'Webformular'
         WHERE id = $1`,
        [order!.id, JSON.stringify(input.mengen), input.liefertag, bemerkung],
        db,
      );
    } else {
      await q(`UPDATE orders SET web_status = 'konflikt', version = version + 1, updated_at = NOW() WHERE id = $1`, [order!.id], db);
    }

    const ipHash = ip ? createHash('sha256').update(`${env('IP_SALT') ?? 'rossberg'}:${ip}`).digest('hex').slice(0, 32) : null;
    await q(
      `INSERT INTO web_submissions (season_id, customer_id, order_id, abgleich, daten, status, ip_hash) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        season.id,
        customer.id,
        order!.id,
        abgleich,
        JSON.stringify({
          vorname: input.vorname,
          name: input.name,
          strasse: input.strasse,
          plz: input.plz,
          ort: input.ort,
          telefon: input.telefon,
          email,
          liefertag: input.liefertag,
          bemerkung: input.bemerkung,
          bemerkungZeile,
          mengen: input.mengen,
          abweichungen,
        }),
        direkt ? 'uebernommen' : 'offen',
        ipHash,
      ],
      db,
    );

    // Empfänger der Benachrichtigung: Betreuer des Kunden, sonst alle Admins
    let empfaenger: string[] = [];
    let betreuerName: string | null = null;
    if (customer.betreuer_id) {
      const b = await one<{ name: string; email: string | null }>('SELECT name, email FROM betreuer WHERE id = $1', [customer.betreuer_id], db);
      betreuerName = b?.name ?? null;
      const m = await q<{ email: string }>('SELECT email FROM members WHERE betreuer_id = $1 AND aktiv', [customer.betreuer_id], db);
      empfaenger = [...(b?.email ? [b.email] : []), ...m.map((x) => x.email)];
    }
    if (!empfaenger.length) {
      empfaenger = (await q<{ email: string }>("SELECT email FROM members WHERE role = 'admin' AND aktiv", [], db)).map((x) => x.email);
    }
    return { orderId: order!.id, neu, direkt, empfaenger, betreuerName, abweichungen };
  });

  const liste = mengenText(input.mengen);
  await sendMail({
    to: [input.email],
    subject: `Ihre Osterbestellung bei der Fischzucht im Rossberg`,
    text:
      `Guten Tag ${input.vorname} ${input.name}\n\n` +
      `Vielen Dank für die Bestellung. Folgende Angaben sind bei uns eingegangen:\n\n` +
      `${liste}\n\nLiefertag: ${input.liefertag}\n` +
      (input.bemerkung ? `Bemerkung: ${input.bemerkung}\n` : '') +
      `\nDie Fische werden frisch verarbeitet. Das genaue Gewicht und der Preis stehen erst bei der Lieferung fest.\n` +
      `Bei Fragen einfach auf diese E-Mail antworten.\n\nFreundliche Grüsse\nFischzucht im Rossberg`,
  });

  const abw = Object.entries(result.abweichungen)
    .map(([k, v]) => `  ${k}: bisher "${v.bisher ?? ''}", neu "${v.neu ?? ''}"`)
    .join('\n');
  await sendMail({
    to: result.empfaenger,
    replyTo: input.email,
    subject: `${result.neu ? 'Neukunde: ' : ''}Webbestellung von ${input.vorname} ${input.name}${result.direkt ? '' : ' (bitte prüfen)'}`,
    text:
      `Neue Bestellung über das Webformular.\n\n` +
      `Kunde: ${input.vorname} ${input.name}, ${input.strasse}, ${input.plz} ${input.ort}\n` +
      `E-Mail: ${input.email}${input.telefon ? `, Telefon: ${input.telefon}` : ''}\n` +
      (result.betreuerName ? `Betreuer: ${result.betreuerName}\n` : 'Betreuer: noch nicht zugeteilt\n') +
      `\n${liste}\n\nLiefertag: ${input.liefertag}\n` +
      (input.bemerkung ? `Bemerkung: ${input.bemerkung}\n` : '') +
      (result.neu ? `\nDer Kunde war noch nicht erfasst und wurde neu angelegt.\n` : '') +
      (result.direkt
        ? `\nDie Mengen sind in der Bestellung eingetragen.\n`
        : `\nFür diesen Kunden gab es schon eine Bestellung. Sie wurde nicht verändert, bitte den Eingang in der App übernehmen oder verwerfen.\n`) +
      (abw ? `\nAbweichende Angaben (nicht übernommen):\n${abw}\n` : '') +
      `\nZur Bestellung: ${appUrl.replace(/\/$/, '')}/app/bestellungen/${result.orderId}\n`,
  });
}

