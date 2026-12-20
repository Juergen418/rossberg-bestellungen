import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { linesEmpty, PRODUCTS, type Lines } from '../../../shared/logic';
import { SALE_GRATIS, SALE_STATUS_TEXT } from '../../../shared/passiv';
import { ApiService } from '../core/api.service';
import { DataService } from '../core/data.service';
import { ToastService } from '../core/toast.service';
import type { JahresUebersicht, SaleRow } from '../core/types';

export function mengenText(lines: Lines): string {
  return PRODUCTS.filter((p) => lines[p.key].stk || lines[p.key].kg)
    .map((p) => {
      const l = lines[p.key];
      const menge = l.stk ? `${l.stk}` : `${String(l.kg).replace('.', ',')} kg`;
      return `${menge} ${p.label}`;
    })
    .join(', ');
}

export function datumCh(d: string | null | undefined): string {
  if (!d) return '';
  const [y, m, t] = d.split('-');
  return `${t}.${m}.${y}`;
}

type Filter = 'offen' | 'liefern' | 'zahlen' | 'erledigt' | 'storniert' | 'alle';

/** Ganzjährige Bestellungen (Verkauf ausserhalb der Osterrunde): bestellt, geliefert, bezahlt. */
@Component({
  selector: 'app-verkauf',
  imports: [FormsModule, RouterLink, DecimalPipe],
  template: `
    <div class="seite stack">
      <div class="row">
        <h1>Verkauf</h1>
        <div class="jahr row">
          <button class="sekundaer klein icon" (click)="jahrSetzen(jahr() - 1)" aria-label="Jahr zurück">‹</button>
          <strong>{{ jahr() }}</strong>
          <button class="sekundaer klein icon" (click)="jahrSetzen(jahr() + 1)" aria-label="Jahr vor">›</button>
        </div>
        <span class="spacer"></span>
        <a class="btn" routerLink="/app/verkauf/neu">Neue Bestellung</a>
      </div>

      @if (ue(); as u) {
        <div class="kacheln">
          <div class="card kachel">
            <div class="muted small">Menge {{ u.jahr }} (Ostern und Verkauf)</div>
            <div class="gross" [class.rot]="u.totalKg > u.grenzeKg">{{ u.totalKg | number: '1.0-1' }} kg <span class="muted small">von {{ u.grenzeKg }} kg</span></div>
            <div class="balken"><span [style.width.%]="balken(u)" [class.voll]="u.totalKg > u.grenzeKg * 0.9"></span></div>
            <div class="muted small">Ostern {{ u.osternKg | number: '1.0-1' }} kg · Verkauf {{ u.verkaufKg | number: '1.0-1' }} kg</div>
          </div>
          <div class="card kachel">
            <div class="muted small">Bezahlt</div>
            <div class="gross">CHF {{ u.umsatzBezahlt | number: '1.2-2' }}</div>
            <div class="muted small">erhalten inkl. Trinkgeld CHF {{ u.erhalten | number: '1.2-2' }}</div>
          </div>
          <div class="card kachel klickbar" (click)="filter.set('zahlen')">
            <div class="muted small">Geliefert, nicht bezahlt</div>
            <div class="gross" [class.gelb]="u.offenZahlung">{{ u.offenZahlung }}</div>
            <div class="muted small">CHF {{ u.umsatzOffen | number: '1.2-2' }} offen</div>
          </div>
          <div class="card kachel klickbar" (click)="filter.set('liefern')">
            <div class="muted small">Noch zu liefern</div>
            <div class="gross" [class.gelb]="u.offenBestellt">{{ u.offenBestellt }}</div>
            <div class="muted small">Passivfische geliefert: {{ u.passivFische }}</div>
          </div>
        </div>
      }

      <div class="card row filter">
        <input type="search" placeholder="Suchen (Kunde, Ort, Bemerkung)" [ngModel]="suche()" (ngModelChange)="suche.set($event)" />
        <select [ngModel]="filter()" (ngModelChange)="filter.set($event)" aria-label="Status">
          <option value="offen">Offen (alle nicht erledigten)</option>
          <option value="liefern">Noch zu liefern</option>
          <option value="zahlen">Geliefert, nicht bezahlt</option>
          <option value="erledigt">Erledigt</option>
          <option value="storniert">Storniert</option>
          <option value="alle">Alle</option>
        </select>
        <select [ngModel]="verantwortlich()" (ngModelChange)="verantwortlich.set($event)" aria-label="Verantwortlich">
          <option value="alle">Alle Verantwortlichen</option>
          @if (data.me()?.betreuerId) {
            <option value="ich">Meine</option>
          }
          @for (b of data.betreuer(); track b.id) {
            <option [value]="'' + b.id">{{ b.name }}</option>
          }
          <option value="ohne">Ohne Verantwortliche</option>
        </select>
      </div>

      <div class="card tabelle-scroll">
        <table class="daten">
          <thead>
            <tr><th>Datum</th><th>Kunde</th><th>Menge</th><th>Verantwortlich</th><th>Art</th><th class="zahl">CHF</th><th>Status</th></tr>
          </thead>
          <tbody>
            @for (s of gefiltert(); track s.id) {
              <tr class="zeile" (click)="oeffnen(s.id)" [class.storniert]="s.storniert">
                <td class="nowrap">
                  {{ datum(s.geliefertAm ?? s.bestelltAm) }}
                  @if (s.termin && !s.geliefertAm) {
                    <div class="muted small">Termin {{ datum(s.termin) }}</div>
                  }
                </td>
                <td>
                  <a [routerLink]="['/app/verkauf', s.id]" (click)="$event.stopPropagation()">{{ s.kunde ? s.kunde.name + ' ' + s.kunde.vorname : s.bezeichnung }}</a>
                  @if (s.kunde?.ort) {
                    <div class="muted small">{{ s.kunde?.ort }}</div>
                  }
                </td>
                <td class="small">
                  {{ menge(s) }}
                  @if (s.passivFische) {
                    <span class="badge">Passiv {{ s.passivFische }}</span>
                  }
                </td>
                <td>{{ data.betreuerName(s.verantwortlichId) }}</td>
                <td>{{ s.art }}</td>
                <td class="zahl">
                  @if (gratis(s.art)) {
                    <span class="muted">gratis</span>
                  } @else if (s.betrag !== null) {
                    <span [class.muted]="!s.geliefertAm" [title]="s.geliefertAm ? '' : 'geschätzt, bis zur Lieferung'">{{ s.geliefertAm ? '' : 'ca. ' }}{{ s.betrag | number: '1.2-2' }}</span>
                  }
                </td>
                <td>
                  <div class="status">
                    <span class="punkt" [class.an]="true" title="bestellt">B</span>
                    <span class="punkt" [class.an]="!!s.geliefertAm" title="geliefert">L</span>
                    <span class="punkt" [class.an]="s.status === 'erledigt' || !!s.bezahltAm" title="bezahlt">Z</span>
                  </div>
                  <div class="small" [class.muted]="s.status === 'erledigt'">{{ statusText[s.status] }}</div>
                </td>
              </tr>
            } @empty {
              <tr><td colspan="7" class="muted">Keine Bestellungen gefunden.</td></tr>
            }
          </tbody>
        </table>
      </div>
      <div class="muted small">{{ gefiltert().length }} Bestellungen</div>
    </div>
  `,
  styles: `
    .jahr { gap: .35rem; }
    .jahr strong { min-width: 3rem; text-align: center; }
    .kacheln { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: .75rem; }
    .kachel { display: flex; flex-direction: column; gap: .2rem; padding: .8rem 1rem; }
    .klickbar { cursor: pointer; }
    .gross { font-size: 1.35rem; font-weight: 700; font-variant-numeric: tabular-nums; }
    .gross.rot { color: var(--rot); }
    .gross.gelb { color: #8a5d00; }
    .balken { height: 8px; background: #eef1ef; border-radius: 999px; overflow: hidden; }
    .balken span { display: block; height: 100%; background: var(--gruen); }
    .balken span.voll { background: var(--rot); }
    .filter input[type=search] { flex: 2; min-width: 200px; }
    .filter select { flex: 1; width: auto; min-width: 160px; }
    tr.zeile { cursor: pointer; }
    tr.zeile:hover td { background: #fafcfb; }
    tr.storniert td { color: var(--text-2); text-decoration: line-through; }
    .status { display: flex; gap: 3px; }
    .punkt { width: 20px; height: 20px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-size: .65rem; font-weight: 700; border: 2px solid #b7c0ba; color: #8b948e; }
    .punkt.an { background: #1f9d5c; border-color: #1f9d5c; color: #fff; }
  `,
})
export class VerkaufPage {
  private api = inject(ApiService);
  protected data = inject(DataService);
  private toast = inject(ToastService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  protected statusText = SALE_STATUS_TEXT;
  protected jahr = signal(Number(this.route.snapshot.queryParamMap.get('jahr')) || new Date().getFullYear());
  protected liste = signal<SaleRow[]>([]);
  protected ue = signal<JahresUebersicht | null>(null);
  protected suche = signal('');
  protected filter = signal<Filter>('offen');
  protected verantwortlich = signal('alle');

  protected gefiltert = computed(() => {
    const t = this.suche().trim().toLowerCase();
    const f = this.filter();
    const v = this.verantwortlich();
    const ich = this.data.me()?.betreuerId ?? null;
    return this.liste().filter((s) => {
      const st = s.status;
      const passtStatus =
        f === 'alle' ||
        (f === 'offen' && st !== 'erledigt' && st !== 'storniert') ||
        (f === 'liefern' && (st === 'bestellt' || st === 'bezahlt')) ||
        (f === 'zahlen' && st === 'geliefert') ||
        (f === 'erledigt' && st === 'erledigt') ||
        (f === 'storniert' && st === 'storniert');
      const passtV = v === 'alle' || (v === 'ich' ? s.verantwortlichId === ich : v === 'ohne' ? s.verantwortlichId === null : s.verantwortlichId === Number(v));
      const text = `${s.kunde?.name ?? ''} ${s.kunde?.vorname ?? ''} ${s.kunde?.ort ?? ''} ${s.bezeichnung ?? ''} ${s.bemerkung ?? ''}`.toLowerCase();
      return passtStatus && passtV && (!t || text.includes(t));
    });
  });

  constructor() {
    effect(() => {
      const j = this.jahr();
      untracked(() => void this.laden(j));
    });
  }

  private async laden(j: number): Promise<void> {
    try {
      const [liste, ue] = await Promise.all([this.api.get<SaleRow[]>(`/api/sales?jahr=${j}`), this.api.get<JahresUebersicht>(`/api/sales/jahr/${j}`)]);
      this.liste.set(liste);
      this.ue.set(ue);
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler beim Laden');
    }
  }

  protected jahrSetzen(j: number): void {
    this.jahr.set(j);
    void this.router.navigate([], { queryParams: { jahr: j }, replaceUrl: true });
  }

  protected balken(u: JahresUebersicht): number {
    return Math.min(100, (u.totalKg / (u.grenzeKg || 1)) * 100);
  }

  protected menge(s: SaleRow): string {
    return mengenText(linesEmpty(s.li) ? s.be : s.li);
  }

  protected datum = datumCh;
  protected gratis(art: string): boolean {
    return (SALE_GRATIS as readonly string[]).includes(art);
  }

  protected oeffnen(id: number): void {
    void this.router.navigate(['/app/verkauf', id]);
  }
}
