import { DecimalPipe } from '@angular/common';
import { Component, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { linesEmpty, PRODUCTS, type ProductKey } from '../../../shared/logic';
import { ApiService } from '../core/api.service';
import { DataService } from '../core/data.service';
import { ToastService } from '../core/toast.service';
import type { OrderRow } from '../core/types';

/** Übersicht aller Bestellungen (wie Reiter "Bestellliste" im Excel). */
@Component({
  selector: 'app-bestellliste',
  imports: [FormsModule, RouterLink, DecimalPipe],
  template: `
    <div class="seite stack">
      <div class="row no-print">
        <h1>Bestellliste {{ data.season()?.name }}</h1>
        <span class="spacer"></span>
        <select [(ngModel)]="betreuer" aria-label="Betreuer">
          <option value="alle">Alle Betreuer</option>
          @for (b of data.betreuer(); track b.id) {
            <option [value]="'' + b.id">{{ b.name }}</option>
          }
        </select>
        <select [(ngModel)]="tag" aria-label="Liefertag">
          <option value="alle">Beide Tage</option>
          <option value="Mittwoch">Mittwoch</option>
          <option value="Donnerstag">Donnerstag</option>
        </select>
        <button class="sekundaer" (click)="drucken()">Drucken</button>
      </div>
      <h1 class="nur-druck">Bestellliste {{ data.season()?.name }} · {{ titelFilter() }}</h1>
      <div class="card tabelle-scroll">
        <table class="daten">
          <thead>
            <tr>
              <th>Name</th>
              <th>Ort</th>
              <th>Tag</th>
              @for (p of produkte; track p.key) {
                <th class="zahl" colspan="2">{{ p.label }}</th>
              }
              <th>Bemerkung</th>
            </tr>
            <tr class="unter">
              <th></th><th></th><th></th>
              @for (p of produkte; track p.key) {
                <th class="zahl">Stk</th><th class="zahl">kg</th>
              }
              <th></th>
            </tr>
          </thead>
          <tbody>
            @for (r of zeilen(); track r.order.id) {
              <tr>
                <td class="nowrap"><a [routerLink]="['/app/bestellungen', r.order.id]">{{ r.customer.name }} {{ r.customer.vorname }}</a></td>
                <td>{{ r.customer.ort }}</td>
                <td>{{ r.order.liefertag === 'Mittwoch' ? 'Mi' : 'Do' }}</td>
                @for (p of produkte; track p.key) {
                  <td class="zahl">{{ r.order.be[p.key].stk ?? '' }}</td>
                  <td class="zahl">{{ r.order.be[p.key].kg === null ? '' : (r.order.be[p.key].kg | number: '1.0-2') }}</td>
                }
                <td class="small">{{ r.order.bemerkung }}</td>
              </tr>
            } @empty {
              <tr><td colspan="16" class="muted">Keine Bestellungen.</td></tr>
            }
            @if (zeilen().length) {
              <tr class="summe">
                <td colspan="3">Total ({{ zeilen().length }})</td>
                @for (p of produkte; track p.key) {
                  <td class="zahl">{{ summe(p.key, 'stk') || '' }}</td>
                  <td class="zahl">{{ summe(p.key, 'kg') ? (summe(p.key, 'kg') | number: '1.0-2') : '' }}</td>
                }
                <td></td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    tr.unter th { top: 30px; }
    .nur-druck { display: none; }
    @media print {
      .nur-druck { display: block; font-size: 1rem; }
      .seite { padding: 0; max-width: none; }
      table.daten { font-size: 9pt; }
      a { color: inherit; text-decoration: none; }
    }
  `,
})
export class BestelllistePage {
  private api = inject(ApiService);
  protected data = inject(DataService);
  private toast = inject(ToastService);
  protected produkte = PRODUCTS;
  protected rows = signal<OrderRow[]>([]);
  protected betreuer = 'alle';
  protected tag = 'alle';

  constructor() {
    effect(() => {
      const sid = this.data.seasonId();
      untracked(() => void this.laden(sid));
    });
  }

  private async laden(sid: number | null): Promise<void> {
    if (sid === null) return;
    try {
      this.rows.set(await this.api.get<OrderRow[]>(`/api/seasons/${sid}/orders`));
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }

  protected zeilen(): OrderRow[] {
    return this.rows().filter(
      (r) =>
        !linesEmpty(r.order.be) &&
        (this.betreuer === 'alle' || r.customer.betreuerId === Number(this.betreuer)) &&
        (this.tag === 'alle' || r.order.liefertag === this.tag),
    );
  }

  protected summe(k: ProductKey, f: 'stk' | 'kg'): number {
    return Math.round(this.zeilen().reduce((s, r) => s + (r.order.be[k][f] ?? 0), 0) * 100) / 100;
  }

  protected titelFilter(): string {
    const b = this.betreuer === 'alle' ? 'alle Betreuer' : this.data.betreuerName(Number(this.betreuer));
    return `${b}, ${this.tag === 'alle' ? 'beide Tage' : this.tag}`;
  }

  protected drucken(): void {
    window.print();
  }
}
