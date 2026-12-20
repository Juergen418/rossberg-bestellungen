import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { Sheet } from '../../../shared/excel-import';
import { besterTreffer, type Treffer } from '../../../shared/passiv';
import { parsePassivListe, personText, type PassivListe, type PassivZeile } from '../../../shared/passiv-import';
import { ApiService } from '../core/api.service';
import { DataService } from '../core/data.service';
import { ToastService } from '../core/toast.service';
import type { Customer } from '../core/types';
import { KundenSucheComponent } from './kunden-suche.component';

/** Entscheidung pro Zeile: bestehender Kunde (ID), neu anlegen, mit anderer Zeile zusammenführen oder überspringen. */
type Ziel = { art: 'kunde'; id: number } | { art: 'neu' } | { art: 'mit'; zeile: number } | { art: 'nicht' };

interface Abgleich {
  z: PassivZeile;
  kandidaten: { person: Customer; treffer: Treffer }[];
  ziel: Ziel;
  /** Dublette innerhalb der Datei: Zeilen der gleichen Gruppe. */
  gruppe: number[] | null;
  gruppeGrund: string | null;
}

@Component({
  selector: 'app-passiv-import',
  imports: [FormsModule, RouterLink, KundenSucheComponent],
  template: `
    <section class="card stack" id="passivliste">
      <h2>Passiv- und Gönnerliste</h2>
      <p class="muted small">
        Liest die Liste «Kunde-Passiv-Gönner» (Blatt «Gesammelte Adressen») und gleicht jede Person mit dem Kundenstamm ab. Übernommen werden Adresse,
        Kontakt, Betreuer sowie die Passiv- und Supersponsor-Mitgliedschaften mit den Zahlungsvermerken «bez. 2025», «bez. 2026» usw.
        Bestehende Angaben im Kundenstamm werden nicht überschrieben, nur leere Felder ergänzt. Der Import kann wiederholt werden.
      </p>
      <label class="feld">Excel-Datei (.xlsx)<input type="file" accept=".xlsx,.xlsm" (change)="lesen($event)" /></label>
      @if (liest()) {
        <p class="muted">Datei wird gelesen …</p>
      }
      @for (w of liste()?.warnungen ?? []; track w) {
        <div class="hinweis small">{{ w }}</div>
      }
    </section>

    @if (liste(); as l) {
      @if (l.zeilen.length) {
        <section class="card stack">
          <h2>Abgleich</h2>
          <div class="row zahlen">
            <button class="sekundaer klein" [class.aktiv]="ansicht() === 'alle'" (click)="ansicht.set('alle')">Alle {{ abgleich().length }}</button>
            <button class="sekundaer klein" [class.aktiv]="ansicht() === 'gefunden'" (click)="ansicht.set('gefunden')">Im Kundenstamm {{ anzahl().gefunden }}</button>
            <button class="sekundaer klein" [class.aktiv]="ansicht() === 'neu'" (click)="ansicht.set('neu')">Neu {{ anzahl().neu }}</button>
            <button class="sekundaer klein" [class.aktiv]="ansicht() === 'pruefen'" (click)="ansicht.set('pruefen')">Bitte prüfen {{ anzahl().pruefen }}</button>
            <button class="sekundaer klein" [class.aktiv]="ansicht() === 'dubletten'" (click)="ansicht.set('dubletten')">Dubletten in der Datei {{ anzahl().dubletten }}</button>
          </div>
          <div class="row">
            <span class="muted small">Mitgliedsjahre übernehmen:</span>
            @for (j of l.jahre; track j) {
              <label class="checkbox small"><input type="checkbox" [checked]="jahre().includes(j)" (change)="jahrUmschalten(j, $any($event.target).checked)" />{{ j }} ({{ mitgliederIn(j) }})</label>
            }
          </div>
          <div class="tabelle-scroll">
            <table class="daten">
              <thead>
                <tr><th>Zeile</th><th>In der Liste</th><th>Mitgliedschaften</th><th>Abgleich</th></tr>
              </thead>
              <tbody>
                @for (a of sichtbar(); track a.z.zeile) {
                  <tr [class.pruefen]="istPruefen(a)">
                    <td>{{ a.z.zeile }}</td>
                    <td>
                      <strong>{{ a.z.name }} {{ a.z.vorname }}</strong>
                      <div class="muted small">{{ a.z.strasse }} {{ a.z.plz }} {{ a.z.ort }}{{ a.z.email ? ' · ' + a.z.email : '' }}</div>
                      @if (a.gruppe) {
                        <span class="badge rot">Dublette in der Datei: Zeilen {{ a.gruppe.join(', ') }} ({{ a.gruppeGrund }})</span>
                      }
                    </td>
                    <td class="small">
                      @for (j of a.z.jahre; track j.jahr + j.art) {
                        <div [class.muted]="!jahre().includes(j.jahr)">{{ j.art }} {{ j.jahr }}: {{ j.bezahlt ? 'bezahlt' : 'offen' }}{{ j.gekuendigt ? ', gekündigt' : '' }}</div>
                      } @empty {
                        <span class="muted">keine (nur Kunde)</span>
                      }
                    </td>
                    <td class="abgleich">
                      <select [ngModel]="zielWert(a)" (ngModelChange)="zielSetzen(a, $event)">
                        @for (k of a.kandidaten; track k.person.id) {
                          <option [value]="'k' + k.person.id">= {{ text(k.person) }} (Nr. {{ k.person.kundennummer }}, {{ k.treffer.grund }})</option>
                        }
                        @if (a.ziel.art === 'kunde' && !istKandidat(a, a.ziel.id)) {
                          <option [value]="'k' + a.ziel.id">= {{ kundeText(a.ziel.id) }}</option>
                        }
                        <option value="neu">Neu anlegen</option>
                        @if (a.gruppe) {
                          @for (zz of a.gruppe; track zz) {
                            @if (zz !== a.z.zeile) {
                              <option [value]="'m' + zz">Mit Zeile {{ zz }} zusammenführen</option>
                            }
                          }
                        }
                        <option value="nicht">Nicht importieren</option>
                      </select>
                      @if (suchen() === a.z.zeile) {
                        <app-kunden-suche (gewaehlt)="kundeGewaehlt(a, $event)" />
                      } @else {
                        <button class="link small" (click)="suchen.set(a.z.zeile)">anderen Kunden suchen</button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="row">
            <button (click)="importieren()" [disabled]="busy()">{{ busy() ? 'Import läuft …' : 'Importieren' }}</button>
            <span class="muted small">{{ anzahl().importieren }} Personen, davon {{ anzahl().neuAnlegen }} neu</span>
          </div>
          @if (ergebnis()) {
            <div class="hinweis ok small">
              {{ ergebnis() }} <a routerLink="/app/passiv">Zur Passivliste</a> · <a routerLink="/app/admin/dubletten">Dublettenabgleich im Kundenstamm</a>
            </div>
          }
        </section>
      }
    }
  `,
  styles: `
    .zahlen button.aktiv { background: var(--gruen); color: #fff; }
    tr.pruefen td { background: #fffbec; }
    td.abgleich { min-width: 280px; }
    td.abgleich select { min-height: 36px; padding: .3rem .5rem; font-size: .88rem; }
    .link { background: none; border: 0; color: var(--gruen); padding: .2rem 0; min-height: 0; font-weight: 600; text-decoration: underline; }
    .link:hover { background: none; }
  `,
})
export class PassivImportComponent {
  private api = inject(ApiService);
  private data = inject(DataService);
  private toast = inject(ToastService);

  protected liste = signal<PassivListe | null>(null);
  protected abgleich = signal<Abgleich[]>([]);
  protected kunden = signal<Customer[]>([]);
  protected jahre = signal<number[]>([]);
  protected liest = signal(false);
  protected busy = signal(false);
  protected ergebnis = signal('');
  protected ansicht = signal<'alle' | 'gefunden' | 'neu' | 'pruefen' | 'dubletten'>('alle');
  protected suchen = signal<number | null>(null);

  protected anzahl = computed(() => {
    const a = this.abgleich();
    const imp = a.filter((x) => x.ziel.art === 'kunde' || x.ziel.art === 'neu');
    return {
      gefunden: a.filter((x) => x.ziel.art === 'kunde').length,
      neu: a.filter((x) => x.ziel.art === 'neu').length,
      pruefen: a.filter((x) => this.istPruefen(x)).length,
      dubletten: a.filter((x) => x.gruppe).length,
      importieren: imp.length,
      neuAnlegen: imp.filter((x) => x.ziel.art === 'neu').length,
    };
  });

  protected sichtbar = computed(() => {
    const v = this.ansicht();
    return this.abgleich().filter(
      (x) =>
        v === 'alle' ||
        (v === 'gefunden' && x.ziel.art === 'kunde') ||
        (v === 'neu' && x.ziel.art === 'neu') ||
        (v === 'pruefen' && this.istPruefen(x)) ||
        (v === 'dubletten' && !!x.gruppe),
    );
  });

  protected istPruefen(a: Abgleich): boolean {
    // Unsichere Treffer, oder neu obwohl es einen möglichen Treffer gibt
    const top = a.kandidaten[0]?.treffer.stufe;
    return (!!top && top !== 'sicher') || (a.ziel.art === 'neu' && a.kandidaten.length > 0);
  }

  protected text = personText;

  protected mitgliederIn(j: number): number {
    return (this.liste()?.zeilen ?? []).filter((z) => z.jahre.some((x) => x.jahr === j)).length;
  }

  async lesen(ev: Event): Promise<void> {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    this.liest.set(true);
    this.liste.set(null);
    this.ergebnis.set('');
    try {
      const { default: readXlsxFile } = await import('read-excel-file/universal-single-thread');
      const sheets = await readXlsxFile(file);
      const map: Record<string, Sheet> = {};
      for (const s of sheets) map[s.sheet] = s.data as Sheet;
      const l = parsePassivListe(map);
      const kunden = await this.api.get<Customer[]>('/api/customers');
      this.kunden.set(kunden);
      const gruppeVon = new Map<number, (typeof l.dubletten)[number]>();
      for (const d of l.dubletten) for (const z of d.zeilen) gruppeVon.set(z, d);
      const abgleich: Abgleich[] = l.zeilen.map((z) => {
        const kandidaten = besterTreffer(z, kunden).slice(0, 4);
        const d = gruppeVon.get(z.zeile) ?? null;
        const gruppe = d?.zeilen ?? null;
        let ziel: Ziel;
        // Nur klare Dubletten automatisch zusammenführen, «möglich» (z. B. gleiche E-Mail im Haushalt) bleibt getrennt
        if (d && gruppe && gruppe[0] !== z.zeile && d.stufe !== 'moeglich') ziel = { art: 'mit', zeile: gruppe[0] };
        else if (kandidaten[0] && kandidaten[0].treffer.stufe !== 'moeglich') ziel = { art: 'kunde', id: kandidaten[0].person.id };
        else ziel = { art: 'neu' };
        return { z, kandidaten, ziel, gruppe, gruppeGrund: d ? d.grund : null };
      });
      this.abgleich.set(abgleich);
      this.jahre.set([...l.jahre]);
      this.liste.set(l);
    } catch (e) {
      console.error(e);
      this.toast.fehler('Die Datei konnte nicht gelesen werden.');
    } finally {
      this.liest.set(false);
    }
  }

  protected jahrUmschalten(j: number, an: boolean): void {
    this.jahre.update((l) => (an ? [...l, j].sort() : l.filter((x) => x !== j)));
  }

  protected zielWert(a: Abgleich): string {
    return a.ziel.art === 'kunde' ? 'k' + a.ziel.id : a.ziel.art === 'mit' ? 'm' + a.ziel.zeile : a.ziel.art;
  }

  protected zielSetzen(a: Abgleich, v: string): void {
    const ziel: Ziel = v.startsWith('k') ? { art: 'kunde', id: Number(v.slice(1)) } : v.startsWith('m') ? { art: 'mit', zeile: Number(v.slice(1)) } : { art: v as 'neu' | 'nicht' };
    this.abgleich.update((l) => l.map((x) => (x === a ? { ...x, ziel } : x)));
  }

  protected istKandidat(a: Abgleich, id: number): boolean {
    return a.kandidaten.some((k) => k.person.id === id);
  }

  protected kundeText(id: number): string {
    const c = this.kunden().find((k) => k.id === id);
    return c ? `${personText(c)} (Nr. ${c.kundennummer})` : `Kunde ${id}`;
  }

  protected kundeGewaehlt(a: Abgleich, c: Customer): void {
    this.suchen.set(null);
    this.zielSetzen(a, 'k' + c.id);
  }

  async importieren(): Promise<void> {
    const jahre = this.jahre();
    const alle = this.abgleich();
    // Zeilen, die mit einer anderen zusammengeführt werden, liefern nur ihre Mitgliedsjahre
    const zusatz = new Map<number, PassivZeile[]>();
    for (const a of alle) if (a.ziel.art === 'mit') zusatz.set(a.ziel.zeile, [...(zusatz.get(a.ziel.zeile) ?? []), a.z]);
    const zeilen = alle
      .filter((a) => a.ziel.art === 'kunde' || a.ziel.art === 'neu')
      .map((a) => {
        const z = { ...a.z };
        for (const extra of zusatz.get(a.z.zeile) ?? []) {
          z.email ??= extra.email;
          z.telefon ??= extra.telefon;
          z.strasse ??= extra.strasse;
          z.jahre = [...z.jahre, ...extra.jahre];
        }
        return {
          customerId: a.ziel.art === 'kunde' ? a.ziel.id : null,
          name: z.name,
          vorname: z.vorname,
          strasse: z.strasse,
          plz: z.plz,
          ort: z.ort,
          telefon: z.telefon,
          email: z.email,
          betreuer: z.betreuer,
          anrede: z.anrede,
          geschlecht: z.geschlecht,
          jahre: z.jahre.filter((j) => jahre.includes(j.jahr)),
        };
      });
    if (!confirm(`${zeilen.length} Personen importieren, davon ${zeilen.filter((z) => !z.customerId).length} neu? Mitgliedsjahre: ${jahre.join(', ')}.`)) return;
    this.busy.set(true);
    try {
      let neu = 0;
      let akt = 0;
      let m = 0;
      for (let i = 0; i < zeilen.length; i += 100) {
        const r = await this.api.post<{ neu: number; aktualisiert: number; mitgliedschaften: number }>('/api/admin/passiv-import', { zeilen: zeilen.slice(i, i + 100) });
        neu += r.neu;
        akt += r.aktualisiert;
        m += r.mitgliedschaften;
      }
      KundenSucheComponent.neuLaden();
      await this.data.reload();
      this.ergebnis.set(`${neu} Kunden neu angelegt, ${akt} bestehende ergänzt, ${m} Mitgliedschaften übernommen.`);
      this.toast.ok('Passivliste importiert.');
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Import fehlgeschlagen');
    } finally {
      this.busy.set(false);
    }
  }
}
