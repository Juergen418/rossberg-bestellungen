import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { linesEmpty } from '../../../shared/logic';
import { ApiService } from '../core/api.service';
import { DataService } from '../core/data.service';
import { ToastService } from '../core/toast.service';
import type { Order, OrderRow } from '../core/types';
import { AmpelComponent } from '../ui/ampel.component';
import { OrderDetailComponent } from '../ui/order-detail.component';

const FILTER_KEY = 'rossberg.filter';

/** Hauptmaske wie im Excel: links die Kunden mit Ampel, rechts Bestellung und Lieferung. */
@Component({
  selector: 'app-bestellungen',
  imports: [FormsModule, RouterLink, AmpelComponent, OrderDetailComponent],
  template: `
    <div class="layout" [class.mit-detail]="!!id()">
      <aside class="liste">
        <div class="filter stack">
          <input type="search" placeholder="Name suchen" [ngModel]="suche()" (ngModelChange)="suche.set($event)" aria-label="Name suchen" />
          <div class="row">
            <select [ngModel]="betreuer()" (ngModelChange)="setFilter('betreuer', $event)" aria-label="Betreuer">
              @if (data.me()?.betreuerId) {
                <option value="meine">Meine Kunden</option>
              }
              <option value="alle">Alle Betreuer</option>
              @for (b of data.betreuer(); track b.id) {
                <option [value]="'' + b.id">{{ b.name }}</option>
              }
              <option value="ohne">Ohne Betreuer</option>
            </select>
            <select [ngModel]="tag()" (ngModelChange)="setFilter('tag', $event)" aria-label="Liefertag">
              <option value="alle">Beide Tage</option>
              <option value="Mittwoch">Mittwoch</option>
              <option value="Donnerstag">Donnerstag</option>
            </select>
          </div>
          <div class="row">
            <select [ngModel]="status()" (ngModelChange)="setFilter('status', $event)" aria-label="Status">
              <option value="alle">Alle Kunden</option>
              <option value="bestellt">Mit Bestellung</option>
              <option value="web">Webformular (neu/prüfen)</option>
              <option value="offen">Bestellung offen</option>
              <option value="rot">Rot markiert</option>
              <option value="nicht-geliefert">Noch nicht geliefert</option>
            </select>
            <label class="checkbox small"><input type="checkbox" [ngModel]="bestellteZuerst()" (ngModelChange)="setFilter('sort', $event)" />Bestellte zuerst</label>
          </div>
          <div class="muted small row">
            <span>{{ gefiltert().length }} von {{ rows().length }} Kunden</span>
            <span class="spacer"></span>
            @if (webAnzahl()) {
              <button class="klein sekundaer" (click)="setFilter('status', 'web')">{{ webAnzahl() }} Webbestellung(en)</button>
            }
          </div>
        </div>
        <div class="kopfzeile"><span>Kunde</span><span>B</span><span>L</span></div>
        <ul>
          @for (r of gefiltert(); track r.order.id) {
            <li>
              <a [routerLink]="['/app/bestellungen', r.order.id]" [class.aktiv]="r.order.id === aktuelleId()">
                <span class="name">
                  <strong>{{ r.customer.name }}</strong> {{ r.customer.vorname }}
                  @if (r.order.webStatus === 'neu') {
                    <span class="badge gelb">neu</span>
                  } @else if (r.order.webStatus === 'konflikt') {
                    <span class="badge rot">prüfen</span>
                  }
                  <span class="sub">{{ r.customer.ort }}{{ r.order.liefertag === 'Mittwoch' ? ' · Mi' : '' }}</span>
                </span>
                <app-ampel [status]="r.order.beStatus" bereich="Bestellung" />
                <app-ampel [status]="r.order.liStatus" bereich="Lieferung" />
              </a>
            </li>
          } @empty {
            <li class="muted pad">Keine Kunden gefunden.</li>
          }
        </ul>
      </aside>

      <section class="detail">
        @if (aktuelleId(); as oid) {
          <div class="nav row no-print">
            <button class="sekundaer klein zurueck" (click)="zurueck()">‹ Liste</button>
            <span class="spacer"></span>
            <span class="muted small">{{ position() }}</span>
            <button class="sekundaer klein" (click)="blaettern(-1)" aria-label="Vorheriger Kunde">‹</button>
            <button class="sekundaer klein" (click)="blaettern(1)" aria-label="Nächster Kunde">›</button>
          </div>
          <app-order-detail [orderId]="oid" (changed)="aktualisiere($event)" />
        } @else {
          <div class="leer muted">Links einen Kunden auswählen.</div>
        }
      </section>
    </div>
  `,
  styles: `
    .layout { display: grid; grid-template-columns: 340px 1fr; gap: 1rem; max-width: 1200px; margin: 0 auto; padding: 1rem; align-items: start; }
    .liste { background: var(--weiss); border: 1px solid var(--linie); border-radius: var(--radius); position: sticky; top: 92px; max-height: calc(100vh - 108px); display: flex; flex-direction: column; overflow: hidden; }
    .filter { padding: .75rem; border-bottom: 1px solid var(--linie); gap: .5rem; }
    .filter select { flex: 1; width: auto; min-width: 0; }
    .kopfzeile { display: grid; grid-template-columns: 1fr 22px 22px; gap: .4rem; padding: .3rem .75rem; font-size: .72rem; color: var(--text-2); font-weight: 700; border-bottom: 1px solid var(--linie); }
    ul { list-style: none; margin: 0; padding: 0; overflow-y: auto; flex: 1; }
    li a { display: grid; grid-template-columns: 1fr 22px 22px; gap: .4rem; align-items: center; padding: .5rem .75rem; text-decoration: none; color: inherit; border-bottom: 1px solid #eef1ef; }
    li a:hover { background: #f4f8f5; }
    li a.aktiv { background: var(--gruen-hell); }
    .name { min-width: 0; }
    .name .sub { display: block; font-size: .78rem; color: var(--text-2); }
    .pad { padding: 1rem; }
    .nav { margin-bottom: .5rem; }
    .zurueck { display: none; }
    .leer { padding: 3rem 1rem; text-align: center; }
    @media (max-width: 860px) {
      .layout { grid-template-columns: 1fr; padding: .5rem; }
      .liste { position: static; max-height: none; }
      .layout.mit-detail .liste { display: none; }
      .layout:not(.mit-detail) .detail { display: none; }
      .zurueck { display: inline-flex; }
    }
  `,
})
export class BestellungenPage {
  private api = inject(ApiService);
  protected data = inject(DataService);
  private toast = inject(ToastService);
  private router = inject(Router);

  id = input<string>();
  protected aktuelleId = computed(() => (this.id() ? Number(this.id()) : null));

  protected rows = signal<OrderRow[]>([]);
  protected suche = signal('');
  protected betreuer = signal<string>('alle');
  protected tag = signal<string>('alle');
  protected status = signal<string>('alle');
  protected bestellteZuerst = signal(false);

  protected gefiltert = computed(() => {
    const q = this.suche().trim().toLowerCase();
    const b = this.betreuer();
    const meine = this.data.me()?.betreuerId ?? null;
    const t = this.tag();
    const st = this.status();
    let list = this.rows().filter((r) => {
      const c = r.customer;
      const o = r.order;
      if (q && !`${c.name} ${c.vorname} ${c.ort ?? ''} ${c.kundennummer}`.toLowerCase().includes(q)) return false;
      if (b === 'meine' && c.betreuerId !== meine) return false;
      if (b === 'ohne' && c.betreuerId !== null) return false;
      if (/^\d+$/.test(b) && c.betreuerId !== Number(b)) return false;
      if (t !== 'alle' && o.liefertag !== t) return false;
      if (st === 'bestellt' && linesEmpty(o.be)) return false;
      if (st === 'web' && !o.webStatus) return false;
      if (st === 'offen' && o.beStatus !== 0) return false;
      if (st === 'rot' && o.beStatus !== 3 && o.liStatus !== 3) return false;
      if (st === 'nicht-geliefert' && (linesEmpty(o.be) || o.liStatus !== 0)) return false;
      return true;
    });
    if (this.bestellteZuerst()) {
      list = [...list].sort((a, z) => Number(linesEmpty(a.order.be)) - Number(linesEmpty(z.order.be)));
    }
    return list;
  });

  protected webAnzahl = computed(() => this.rows().filter((r) => r.order.webStatus).length);
  protected position = computed(() => {
    const i = this.gefiltert().findIndex((r) => r.order.id === this.aktuelleId());
    return i >= 0 ? `${i + 1} / ${this.gefiltert().length}` : '';
  });

  constructor() {
    this.filterLaden();
    effect(() => {
      const sid = this.data.seasonId();
      untracked(() => void this.laden(sid));
    });
  }

  private filterLaden(): void {
    try {
      const f = JSON.parse(localStorage.getItem(FILTER_KEY) ?? '{}');
      const standard = this.data.me()?.betreuerId ? 'meine' : 'alle';
      const b = f.betreuer ?? standard;
      this.betreuer.set(b === 'meine' && !this.data.me()?.betreuerId ? 'alle' : b);
      this.tag.set(f.tag ?? 'alle');
      this.status.set(f.status ?? 'alle');
      this.bestellteZuerst.set(!!f.sort);
    } catch {
      // ohne gespeicherte Filter
    }
  }

  protected setFilter(art: 'betreuer' | 'tag' | 'status' | 'sort', wert: any): void {
    if (art === 'betreuer') this.betreuer.set(wert);
    if (art === 'tag') this.tag.set(wert);
    if (art === 'status') this.status.set(wert);
    if (art === 'sort') this.bestellteZuerst.set(!!wert);
    try {
      localStorage.setItem(FILTER_KEY, JSON.stringify({ betreuer: this.betreuer(), tag: this.tag(), status: this.status(), sort: this.bestellteZuerst() }));
    } catch {
      // egal
    }
  }

  private async laden(seasonId: number | null): Promise<void> {
    if (seasonId === null) return this.rows.set([]);
    try {
      this.rows.set(await this.api.get<OrderRow[]>(`/api/seasons/${seasonId}/orders`));
      const id = this.aktuelleId();
      if (id && !this.rows().some((r) => r.order.id === id)) void this.router.navigate(['/app/bestellungen']);
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler beim Laden');
    }
  }

  protected aktualisiere(o: Order): void {
    this.rows.update((rows) => rows.map((r) => (r.order.id === o.id ? { ...r, order: o } : r)));
  }

  protected blaettern(richtung: number): void {
    const list = this.gefiltert();
    if (!list.length) return;
    const i = list.findIndex((r) => r.order.id === this.aktuelleId());
    const next = list[(i + richtung + list.length) % list.length];
    void this.router.navigate(['/app/bestellungen', next.order.id]);
  }

  protected zurueck(): void {
    void this.router.navigate(['/app/bestellungen']);
  }
}
