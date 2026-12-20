# Osterbestellungen Fischzucht im Rossberg

Webapp als Ersatz für das Excel «Oster_Bestellungen». Mitglieder erfassen Bestellungen und Lieferungen auf Handy, Tablet oder Computer,
Kundinnen und Kunden bestellen über ein öffentliches Formular.

## Funktionen

- **Bestellungen**: Kundenliste mit Ampel (B = Bestellung, L = Lieferung) wie im Excel, Erfassung von Stück oder kg pro Sorte,
  Lieferung mit Gewicht und Preis, Abschliessen und wieder Bearbeiten, Gratis, Liefertag Mittwoch oder Donnerstag.
- **Ampel**: grün = abgeschlossen und plausibel, rot = abgeschlossen mit Fehler, leerer Kreis = abgeschlossen ohne Mengen.
  Bestellung: pro Sorte entweder Stück oder kg. Lieferung: bei bestellten Sorten Stück und kg.
- **Bestellformular** unter `/bestellen`: Abgleich mit bestehenden Kunden über E-Mail, sonst Name, Vorname und PLZ.
  Neue Kunden werden angelegt (Bemerkung «Neukunde (Webformular)»). Hat ein Kunde schon eine Bestellung, wird nichts überschrieben,
  der Betreuer übernimmt oder verwirft den Eingang. Bestätigung an den Kunden, Meldung an den Betreuer (ohne Betreuer an die Admins).
- **Bestellliste**, **Auswertung** (Mengen pro Liefertag, Stückbedarf über Durchschnittsgewicht, Umsatz, Gratis, Passiv), **Kunden**.
- **Admin**: Mitglieder und Betreuer, Saison mit Preisen und Gewichten, neue Bestellrunde, Formular öffnen/schliessen, Import aus dem Excel.
- **Verkauf** (ganzjährig, ausserhalb der Osterrunde): Bestellung mit Kunde oder Bezeichnung, verantwortlicher Person, Art
  (Verkauf, Eigenbedarf mit 30 % Rabatt, Freifisch, Helfer, Intern, Geschenk), Wunschtermin und Mengen. Ablauf **bestellt → geliefert → bezahlt**:
  Lieferung mit Stück und kg, Teich und Datum (der Betrag wird mit den Preisen der Saison des Lieferjahres berechnet und festgehalten),
  Zahlung mit Zahlungsart, erhaltenem Betrag inkl. Trinkgeld und Datum. Stornieren, Zurücksetzen und Versionsschutz wie bei Ostern.
  Jahresübersicht mit offenen Lieferungen und Zahlungen sowie der Jahresmenge (Ostern plus Verkauf) gegenüber der Grenze von 300 kg.
- **Passivmitglieder** pro Jahr: Passiv und Supersponsor mit Beitrag, bezahlt, Anspruch (4 Forellen ganz oder 8 Filets, ein Filet = halbe Forelle),
  bezogen und offen aus Osterbestellungen und Verkauf, Kündigung, Übernahme ins nächste Jahr, CSV-Export.
  Prüfliste der Passivbezüge ohne Mitgliedschaft.
- **Passivprüfung bei jeder Bestellung** (Ostern und Verkauf): Hinweis, ob die Person im Jahr Passivmitglied ist, ob der Beitrag bezahlt ist und wie viele
  Passivfische noch offen sind. Passivfische ohne Mitgliedschaft oder über dem Anspruch werden rot markiert (nicht gesperrt).
- **Dublettenabgleich** (Admin): gleiche E-Mail, gleiche Namen inkl. Umlaute, Spitznamen (Vreni/Verena) und Tippfehler, vertauschte Namen.
  Zusammenführen übernimmt Bestellungen, Verkäufe und Mitgliedschaften, «Keine Dublette» blendet ein Paar dauerhaft aus.
- **Import der Passiv- und Gönnerliste** (Admin, Seite Import): liest das Blatt «Gesammelte Adressen», gleicht jede Person mit dem Kundenstamm ab
  (Vorschlag pro Zeile, änderbar), erkennt Dubletten in der Datei und übernimmt die Mitgliedschaften aus den Vermerken «bez. 2025», «bez. 2025/26» usw.
  Bestehende Angaben werden nicht überschrieben, der Import kann wiederholt werden.

## Aufbau

| Teil | Technik | Ort |
| --- | --- | --- |
| Frontend | Angular 22 | `src/` |
| Fachlogik (gemeinsam) | TypeScript | `shared/` |
| API | Netlify Functions (TypeScript) | `netlify/functions/`, `server/` |
| Datenbank | Netlify Database (Postgres), Migrationen | `netlify/database/migrations/` |
| Passiv, Verkauf, Dubletten | TypeScript | `shared/passiv.ts`, `shared/passiv-import.ts`, `server/passiv.ts` |
| Login | Netlify Identity, Rollen in Tabelle `members` | |

Rollen werden in der Datenbank geführt und gelten sofort. Wer in `ADMIN_EMAILS` steht, wird beim ersten Login automatisch Admin.

## Umgebungen

Zwei Netlify-Projekte aus diesem Repository:

| Umgebung | Netlify-Projekt | Branch |
| --- | --- | --- |
| Test | `rossberg-bestellungen-test` | `test` |
| PROD | `rossberg-bestellungen` | `main` |

Ablauf: Änderungen zuerst auf `test`, prüfen, dann `test` in `main` mergen.

### Umgebungsvariablen (Netlify, Scope Functions)

| Variable | Bedeutung |
| --- | --- |
| `ADMIN_EMAILS` | E-Mail-Adresse(n) der Erst-Admins, durch Komma getrennt |
| `APP_URL` | Öffentliche Adresse, für Links in E-Mails (z.B. `https://rossberg-bestellungen.netlify.app`) |
| `EMAIL_MODE` | `log` (Standard, nur protokollieren), `brevo`, `resend` oder `smtp` |
| `EMAIL_FROM` | Absender, z.B. `Fischzucht im Rossberg <bestellung@example.ch>` |
| `EMAIL_REDIRECT_TO` | Nur Test: alle Mails gehen an diese Adresse |
| `BREVO_API_KEY` / `RESEND_API_KEY` | Je nach `EMAIL_MODE` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE` | Bei `EMAIL_MODE=smtp` |
| `IP_SALT` | Beliebiger Text, für anonymisierte IP-Prüfsummen |

### Einrichtung pro Netlify-Projekt

1. Projekt mit diesem Repository verknüpfen, Branch wie oben.
2. Identity aktivieren: Project configuration > Identity > Enable. Registration auf **Invite only** stellen.
3. Umgebungsvariablen setzen, neu deployen. Die Datenbank wird beim ersten Deploy angelegt.
4. Unter Identity sich selbst einladen (gleiche Adresse wie `ADMIN_EMAILS`), Link öffnen, Passwort setzen.
5. In der App unter Admin > Import das Excel einlesen.

## Lokal

```bash
npm install
npm test          # Fachlogik und API gegen eine lokale Postgres
npm run lokal     # Build und Testserver auf http://localhost:8888 (Login nachgestellt, Admin: admin@test.ch)
```
