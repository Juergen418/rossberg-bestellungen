import { DecimalPipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { parseWorkbook, type ParsedWorkbook, type Sheet } from '../../../shared/excel-import';
import { PRODUCTS, type PriceKey } from '../../../shared/logic';
import { ApiService } from '../core/api.service';
import { DataService } from '../core/data.service';
import { ToastService } from '../core/toast.service';
import { PassivImportComponent } from '../ui/passiv-import.component';

interface Auswahl {
  sheet: string;
  name: string;
  jahr: number;
  aktiv: boolean;
  importieren: boolean;
  zeilen: number;
  mitBestellung: number;
}

/** Admin: Übernahme aus dem bisherigen Excel "Oster_Bestellungen". */
@Component({
  selector: 'app-import',
  imports: [FormsModule, DecimalPipe, PassivImportComponent],
  template: `
    <div class="seite stack schmal">
      <h1>Import</h1>
      <h2 class="abschnitt">Osterbestellungen (Excel «Oster_Bestellungen»)</h2>
      <p class="muted small">
        Die Datei wird nur im Browser gelesen. Übernommen werden Kundenstamm, Betreuer, Preise und Gewichte sowie die gewählten Bestellblätter.
        Bestehende Kunden mit gleicher Kundennummer werden aktualisiert, der Import kann also wiederholt werden.
      </p>
      <section class="card stack">
        <label class="feld">Excel-Datei (.xlsm oder .xlsx)<input type="file" accept=".xlsm,.xlsx" (change)="lesen($event)" /></label>
        @if (liest()) {
          <p class="muted">Datei wird gelesen …</p>
        }
      </section>

      @if (p(); as wb) {
        <section class="card stack">
          <h2>Gefunden</h2>
          <ul>
            <li>{{ wb.customers.length }} Kunden, davon {{ archiviert(wb) }} archiviert</li>
            <li>{{ wb.betreuer.length }} Betreuer: {{ wb.betreuer.join(', ') }}</li>
            @if (wb.settings) {
              <li>
                Preise:
                @for (k of keys; track k) {
                  {{ label(k) }} CHF {{ wb.settings[k].preis | number: '1.2-2' }}{{ wb.settings[k].preisIntern ? ' (Intern ' + wb.settings[k].preisIntern + ')' : '' }}{{ $last ? '' : ',' }}
                }
              </li>
            }
          </ul>
          @for (w of wb.warnungen; track w) {
            <div class="hinweis small">{{ w }}</div>
          }
        </section>

        <section class="card stack">
          <h2>Bestellblätter</h2>
          <p class="muted small">«Ostern» ist die laufende Bestellung. Die Blätter «BU …» sind Sicherungen früherer Jahre und können als Archiv übernommen werden.</p>
          <table class="daten">
            <thead>
              <tr><th></th><th>Blatt</th><th>Saison</th><th>Jahr</th><th class="zahl">Bestellungen</th><th>Aktiv</th></tr>
            </thead>
            <tbody>
              @for (a of auswahl(); track a.sheet) {
                <tr>
                  <td><input type="checkbox" class="cb" [(ngModel)]="a.importieren" /></td>
                  <td class="nowrap">{{ a.sheet }}</td>
                  <td><input type="text" [(ngModel)]="a.name" /></td>
                  <td><input type="text" inputmode="numeric" class="jahr" [(ngModel)]="a.jahr" /></td>
                  <td class="zahl">{{ a.mitBestellung }} / {{ a.zeilen }}</td>
                  <td><input type="radio" name="aktiv" class="cb" [checked]="a.aktiv" (change)="aktivSetzen(a)" /></td>
                </tr>
              }
            </tbody>
          </table>
          <div class="muted small">Archiv-Saisons erhalten die aktuellen Preise. Kunden, die im Kundenstamm fehlen, werden in Archiv-Blättern übersprungen.</div>
          <div><button (click)="importieren()" [disabled]="busy()">{{ busy() ? 'Import läuft …' : 'Importieren' }}</button></div>
        </section>
      }

      @if (ergebnis().length) {
        <section class="card stack">
          <h2>Ergebnis</h2>
          @for (e of ergebnis(); track $index) {
            <div class="small">{{ e }}</div>
          }
        </section>
      }

      <h2 class="abschnitt">Passivmitglieder und Gönner</h2>
      <app-passiv-import />
    </div>
  `,
  styles: `
    .schmal { max-width: 1000px; }
    .abschnitt { margin-top: .75rem; }
    ul { margin: 0; padding-left: 1.2rem; }
    td input[type=text] { min-height: 36px; padding: .3rem .5rem; }
    .jahr { width: 5rem; }
    .cb { width: 20px; height: 20px; accent-color: var(--gruen); }
  `,
})
export class ImportPage {
  private api = inject(ApiService);
  private data = inject(DataService);
  private toast = inject(ToastService);
  protected keys: PriceKey[] = ['saiFil', 'saiGan', 'forFil', 'forGan'];
  protected p = signal<ParsedWorkbook | null>(null);
  protected auswahl = signal<Auswahl[]>([]);
  protected liest = signal(false);
  protected busy = signal(false);
  protected ergebnis = signal<string[]>([]);

  protected label(k: PriceKey): string {
    return PRODUCTS.find((x) => x.key === k)!.label;
  }
  protected archiviert(wb: ParsedWorkbook): number {
    return wb.customers.filter((c) => c.archiviert).length;
  }

  async lesen(ev: Event): Promise<void> {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    this.liest.set(true);
    this.p.set(null);
    this.ergebnis.set([]);
    try {
      const { default: readXlsxFile } = await import('read-excel-file/universal-single-thread');
      const sheets = await readXlsxFile(file);
      const map: Record<string, Sheet> = {};
      for (const s of sheets) map[s.sheet] = s.data as Sheet;
      const wb = parseWorkbook(map);
      this.p.set(wb);
      this.auswahl.set(
        wb.orderSheets.map((o) => ({
          sheet: o.sheet,
          name: o.vorschlagName,
          jahr: o.jahr,
          aktiv: o.sheet === 'Ostern',
          importieren: o.sheet === 'Ostern',
          zeilen: o.rows.length,
          mitBestellung: o.mitBestellung,
        })),
      );
    } catch (e) {
      this.toast.fehler('Die Datei konnte nicht gelesen werden. Ist es das Excel der Osterbestellungen?');
      console.error(e);
    } finally {
      this.liest.set(false);
    }
  }

  protected aktivSetzen(a: Auswahl): void {
    this.auswahl.update((l) => l.map((x) => ({ ...x, aktiv: x.sheet === a.sheet, importieren: x.sheet === a.sheet ? true : x.importieren })));
  }

  async importieren(): Promise<void> {
    const wb = this.p();
    if (!wb) return;
    const gewaehlt = this.auswahl().filter((a) => a.importieren);
    if (!confirm(`Import starten? ${wb.customers.length} Kunden und ${gewaehlt.length} Bestellblatt/-blätter.`)) return;
    this.busy.set(true);
    const log: string[] = [];
    try {
      // Archiv zuerst, damit die aktive Saison am Schluss aktiv bleibt
      const reihenfolge = [...gewaehlt.filter((a) => !a.aktiv), ...gewaehlt.filter((a) => a.aktiv)];
      let erster = true;
      if (!reihenfolge.length) {
        const r = await this.api.post<any>('/api/admin/import', { betreuer: wb.betreuer, customers: wb.customers, settings: wb.settings });
        log.push(`${r.kunden} Kunden und ${r.betreuer} Betreuer übernommen.`);
      }
      for (const a of reihenfolge) {
        const sheet = wb.orderSheets.find((o) => o.sheet === a.sheet)!;
        const body: Record<string, unknown> = {
          settings: wb.settings,
          orders: { seasonName: a.name.trim(), jahr: Number(a.jahr), aktivieren: a.aktiv, rows: sheet.rows },
        };
        if (erster) {
          body['betreuer'] = wb.betreuer;
          body['customers'] = wb.customers;
        }
        const r = await this.api.post<any>('/api/admin/import', body);
        if (erster) log.push(`${r.kunden} Kunden und ${r.betreuer} Betreuer übernommen.`);
        log.push(`${a.name}: ${r.bestellungen} Zeilen aus «${a.sheet}» übernommen${a.aktiv ? ', aktive Saison' : ''}.`);
        erster = false;
      }
      await this.data.reload();
      this.toast.ok('Import abgeschlossen.');
    } catch (e) {
      log.push(`Fehler: ${e instanceof Error ? e.message : e}`);
      this.toast.fehler('Import fehlgeschlagen.');
    } finally {
      this.ergebnis.set(log);
      this.busy.set(false);
    }
  }
}
