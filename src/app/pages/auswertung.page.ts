import { DecimalPipe } from '@angular/common';
import { Component, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LIEFERTAGE, PRODUCTS, type PriceKey } from '../../../shared/logic';
import { ApiService } from '../core/api.service';
import { DataService } from '../core/data.service';
import { ToastService } from '../core/toast.service';
import type { ReportResponse } from '../core/types';

/** Auswertung wie im Blatt "Auswertung": Mengen pro Liefertag, Stückbedarf, Lieferungen und Umsatz. */
@Component({
  selector: 'app-auswertung',
  imports: [FormsModule, DecimalPipe],
  template: `
    <div class="seite stack">
      <div class="row">
        <h1>Auswertung {{ data.season()?.name }}</h1>
        <span class="spacer"></span>
        <select [ngModel]="betreuer()" (ngModelChange)="betreuer.set($event); laden()" aria-label="Betreuer">
          <option [ngValue]="null">Alle Betreuer</option>
          @for (b of data.betreuer(); track b.id) {
            <option [ngValue]="b.id">{{ b.name }}</option>
          }
        </select>
        <button class="sekundaer no-print" (click)="drucken()">Drucken</button>
      </div>

      @if (r(); as res) {
        @let rep = res.report;
        <div class="kacheln">
          <div class="card kachel"><span class="muted small">Bestellungen</span><strong>{{ rep.anzahlBestellungen }}</strong></div>
          <div class="card kachel"><span class="muted small">Geliefert</span><strong>{{ rep.anzahlGeliefert }}</strong></div>
          <div class="card kachel"><span class="muted small">Umsatz bezahlt</span><strong>CHF {{ rep.umsatzBezahlt | number: '1.2-2' }}</strong></div>
        </div>

        @for (t of tage; track t) {
          @let d = rep.tage[t];
          <section class="card stack">
            <h2>{{ t }}</h2>
            <div class="tabelle-scroll">
              <table class="daten">
                <thead>
                  <tr>
                    <th>Sorte</th>
                    <th class="zahl">Bestellt Stk</th>
                    <th class="zahl">Bestellt kg</th>
                    <th class="zahl" title="Stück plus kg geteilt durch Durchschnittsgewicht">Bedarf Stk</th>
                    <th class="zahl">Geliefert Stk</th>
                    <th class="zahl">Geliefert kg</th>
                    <th class="zahl">Umsatz CHF</th>
                  </tr>
                </thead>
                <tbody>
                  @for (p of produkte; track p.key) {
                    <tr [class.passiv]="p.passiv">
                      <td>{{ p.label }}</td>
                      <td class="zahl">{{ d.bestellt[p.key].stk || '' }}</td>
                      <td class="zahl">{{ d.bestellt[p.key].kg ? (d.bestellt[p.key].kg | number: '1.0-2') : '' }}</td>
                      <td class="zahl"><strong>{{ d.bedarfStk[p.key] ? (d.bedarfStk[p.key] | number: '1.0-1') : '' }}</strong></td>
                      <td class="zahl">{{ d.geliefert[p.key].stk || '' }}</td>
                      <td class="zahl">{{ d.geliefert[p.key].kg ? (d.geliefert[p.key].kg | number: '1.0-2') : '' }}</td>
                      <td class="zahl">
                        @if (!p.passiv) {
                          {{ umsatz(d.umsatz, p.key) | number: '1.2-2' }}
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </section>
        }

        <section class="card stack">
          <h2>Umsatz</h2>
          <table class="daten umsatz">
            <tbody>
              <tr><td>Saibling</td><td class="zahl">{{ rep.umsatzSaibling | number: '1.2-2' }}</td></tr>
              <tr><td>Forelle</td><td class="zahl">{{ rep.umsatzForelle | number: '1.2-2' }}</td></tr>
              <tr class="summe"><td>Umsatz gesamt</td><td class="zahl">{{ rep.umsatzGesamt | number: '1.2-2' }}</td></tr>
              <tr><td>davon gratis abgegeben</td><td class="zahl">−{{ rep.gratisWert | number: '1.2-2' }}</td></tr>
              <tr class="summe"><td>Bezahlt (ohne Passiv und Gratis)</td><td class="zahl">{{ rep.umsatzBezahlt | number: '1.2-2' }}</td></tr>
              <tr><td class="muted">Wert Passiv-Fische (nicht verrechnet)</td><td class="zahl muted">{{ rep.passivWert | number: '1.2-2' }}</td></tr>
            </tbody>
          </table>
          <div class="muted small">
            Gratis abgegeben:
            @for (k of preisKeys; track k) {
              {{ label(k) }} {{ rep.gratisKg[k] | number: '1.0-2' }} kg{{ $last ? '' : ',' }}
            }
          </div>
          <div class="muted small">Umsatz mit den Kundenpreisen gerechnet, Kategorie Intern mit dem Intern-Preis.</div>
        </section>
      } @else {
        <p class="muted">Wird geladen …</p>
      }
    </div>
  `,
  styles: `
    .kacheln { display: grid; grid-template-columns: repeat(3, 1fr); gap: .75rem; }
    .kachel { display: flex; flex-direction: column; gap: .2rem; }
    .kachel strong { font-size: 1.3rem; }
    tr.passiv td:first-child { color: var(--text-2); }
    table.umsatz { max-width: 480px; }
    @media (max-width: 600px) { .kacheln { grid-template-columns: 1fr 1fr; } }
  `,
})
export class AuswertungPage {
  private api = inject(ApiService);
  protected data = inject(DataService);
  private toast = inject(ToastService);
  protected produkte = PRODUCTS;
  protected tage = LIEFERTAGE;
  protected preisKeys: PriceKey[] = ['saiFil', 'saiGan', 'forFil', 'forGan'];
  protected betreuer = signal<number | null>(null);
  protected r = signal<ReportResponse | null>(null);

  constructor() {
    effect(() => {
      this.data.seasonId();
      untracked(() => void this.laden());
    });
  }

  async laden(): Promise<void> {
    const sid = this.data.seasonId();
    if (sid === null) return;
    try {
      const b = this.betreuer();
      this.r.set(await this.api.get<ReportResponse>(`/api/seasons/${sid}/report${b ? `?betreuer=${b}` : ''}`));
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }

  protected umsatz(u: Record<string, number>, key: string): number {
    return u[key] ?? 0;
  }

  protected label(k: PriceKey): string {
    return PRODUCTS.find((p) => p.key === k)!.label;
  }

  protected drucken(): void {
    window.print();
  }
}
