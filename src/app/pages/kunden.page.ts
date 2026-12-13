import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { KATEGORIEN } from '../../../shared/logic';
import { ApiService } from '../core/api.service';
import { DataService } from '../core/data.service';
import { ToastService } from '../core/toast.service';
import type { Customer } from '../core/types';

@Component({
  selector: 'app-kunden',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="seite stack">
      <div class="row">
        <h1>Kunden</h1>
        <span class="spacer"></span>
        <a class="btn" routerLink="/app/kunden/neu">Neuer Kunde</a>
      </div>
      <div class="card row filter">
        <input type="search" placeholder="Suchen (Name, Ort, Nr., E-Mail)" [ngModel]="suche()" (ngModelChange)="suche.set($event)" />
        <select [ngModel]="betreuer()" (ngModelChange)="betreuer.set($event)" aria-label="Betreuer">
          <option value="alle">Alle Betreuer</option>
          @for (b of data.betreuer(); track b.id) {
            <option [value]="'' + b.id">{{ b.name }}</option>
          }
          <option value="ohne">Ohne Betreuer</option>
        </select>
        <select [ngModel]="kategorie()" (ngModelChange)="kategorie.set($event)" aria-label="Kategorie">
          <option value="alle">Alle Kategorien</option>
          @for (k of kategorien; track k) {
            <option [value]="k">{{ k }}</option>
          }
        </select>
        <label class="checkbox small"><input type="checkbox" [ngModel]="archiv()" (ngModelChange)="archiv.set($event)" />Archivierte zeigen</label>
      </div>
      <div class="card tabelle-scroll">
        <table class="daten">
          <thead>
            <tr><th>Nr.</th><th>Name</th><th>Ort</th><th>Telefon</th><th>E-Mail</th><th>Kategorie</th><th>Betreuer</th></tr>
          </thead>
          <tbody>
            @for (c of gefiltert(); track c.id) {
              <tr [class.archiv]="c.archiviert">
                <td>{{ c.kundennummer }}</td>
                <td class="nowrap">
                  <a [routerLink]="['/app/kunden', c.id]">{{ c.name }} {{ c.vorname }}</a>
                  @if (c.archiviert) {
                    <span class="badge">archiviert</span>
                  }
                  @if (c.quelle === 'web') {
                    <span class="badge gelb">Web</span>
                  }
                </td>
                <td>{{ c.plz }} {{ c.ort }}</td>
                <td class="nowrap">@if (c.telefon) {<a [href]="'tel:' + c.telefon">{{ c.telefon }}</a>}</td>
                <td>@if (c.email) {<a [href]="'mailto:' + c.email">{{ c.email }}</a>}</td>
                <td>{{ c.kategorie }}</td>
                <td>{{ data.betreuerName(c.betreuerId) }}</td>
              </tr>
            } @empty {
              <tr><td colspan="7" class="muted">Keine Kunden gefunden.</td></tr>
            }
          </tbody>
        </table>
      </div>
      <div class="muted small">{{ gefiltert().length }} Kunden</div>
    </div>
  `,
  styles: `
    .filter input[type=search] { flex: 2; min-width: 200px; }
    .filter select { flex: 1; width: auto; min-width: 140px; }
    tr.archiv td { color: var(--text-2); }
  `,
})
export class KundenPage implements OnInit {
  private api = inject(ApiService);
  protected data = inject(DataService);
  private toast = inject(ToastService);
  protected kategorien = KATEGORIEN;
  protected kunden = signal<Customer[]>([]);
  protected suche = signal('');
  protected betreuer = signal('alle');
  protected kategorie = signal('alle');
  protected archiv = signal(false);

  protected gefiltert = computed(() => {
    const q = this.suche().trim().toLowerCase();
    const b = this.betreuer();
    return this.kunden().filter(
      (c) =>
        (this.archiv() || !c.archiviert) &&
        (!q || `${c.name} ${c.vorname} ${c.ort ?? ''} ${c.kundennummer} ${c.email ?? ''}`.toLowerCase().includes(q)) &&
        (b === 'alle' || (b === 'ohne' ? c.betreuerId === null : c.betreuerId === Number(b))) &&
        (this.kategorie() === 'alle' || c.kategorie === this.kategorie()),
    );
  });

  async ngOnInit(): Promise<void> {
    try {
      this.kunden.set(await this.api.get<Customer[]>('/api/customers'));
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }
}
