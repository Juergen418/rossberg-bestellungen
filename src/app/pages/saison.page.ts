import { Component, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PRODUCTS, type PriceKey, type ProductSettings } from '../../../shared/logic';
import { ApiService } from '../core/api.service';
import { DataService } from '../core/data.service';
import { ToastService } from '../core/toast.service';

/** Admin: Preise, Gewichte, Webformular und neue Bestellrunde. */
@Component({
  selector: 'app-saison',
  imports: [FormsModule],
  template: `
    <div class="seite stack schmal">
      <h1>Saison und Preise</h1>

      @if (data.season(); as s) {
        <section class="card stack">
          <div class="row">
            <h2>{{ s.name }}</h2>
            @if (s.aktiv) {
              <span class="badge gruen">aktive Saison</span>
            } @else {
              <span class="badge">Archiv</span>
              <button class="sekundaer klein" (click)="aktivieren(s.id)">Als aktive Saison setzen</button>
            }
          </div>
          @if (s.aktiv) {
            <label class="checkbox">
              <input type="checkbox" [ngModel]="s.webformularOffen" (ngModelChange)="webformular(s.id, $event)" />
              Bestellformular für Kunden ist offen
            </label>
            <div class="muted small">Adresse für Kunden: <a [href]="formularUrl" target="_blank">{{ formularUrl }}</a></div>
          }
        </section>

        <form class="card stack" (ngSubmit)="preiseSpeichern()">
          <h2>Preise und Durchschnittsgewichte</h2>
          <table class="daten">
            <thead>
              <tr><th>Sorte</th><th class="zahl">CHF / kg</th><th class="zahl">Intern CHF / kg</th><th class="zahl">Gewicht kg / Stück</th></tr>
            </thead>
            <tbody>
              @for (k of keys; track k) {
                <tr>
                  <td>{{ label(k) }}</td>
                  <td><input type="text" inputmode="decimal" [name]="'p' + k" [(ngModel)]="form[k].preis" /></td>
                  <td><input type="text" inputmode="decimal" [name]="'i' + k" [(ngModel)]="form[k].preisIntern" placeholder="wie normal" /></td>
                  <td><input type="text" inputmode="decimal" [name]="'g' + k" [(ngModel)]="form[k].gewichtKg" /></td>
                </tr>
              }
            </tbody>
          </table>
          <div class="muted small">Passiv-Forellen werden nicht verrechnet, in der Auswertung aber mit dem normalen Forellenpreis bewertet.</div>
          <div><button type="submit" [disabled]="data.nurLesen()">Preise speichern</button></div>
        </form>
      }

      <form class="card stack" (ngSubmit)="neueSaison()">
        <h2>Neue Osterbestellung anlegen</h2>
        <p class="muted small">
          Legt eine neue, leere Bestellrunde für alle nicht archivierten Kunden an und übernimmt die aktuellen Preise.
          Die bisherige Saison bleibt vollständig erhalten und ist oben über die Saisonauswahl als Archiv abrufbar.
        </p>
        <div class="row">
          <label class="feld">Name<input type="text" name="name" [(ngModel)]="neu.name" /></label>
          <label class="feld jahr">Jahr<input type="text" inputmode="numeric" name="jahr" [(ngModel)]="neu.jahr" /></label>
        </div>
        <div><button type="submit" [disabled]="busy()">Neue Saison anlegen</button></div>
      </form>
    </div>
  `,
  styles: `
    .schmal { max-width: 820px; }
    td input { text-align: right; min-height: 36px; padding: .3rem .5rem; }
    .row .feld { flex: 1; }
    .row .feld.jahr { flex: 0 0 7rem; }
  `,
})
export class SaisonPage {
  private api = inject(ApiService);
  protected data = inject(DataService);
  private toast = inject(ToastService);
  protected keys: PriceKey[] = ['saiFil', 'saiGan', 'forFil', 'forGan'];
  protected form: Record<PriceKey, { preis: string; preisIntern: string; gewichtKg: string }> = this.leer();
  protected busy = signal(false);
  protected formularUrl = `${location.origin}/bestellen`;
  protected neu = { name: '', jahr: '' };

  constructor() {
    effect(() => {
      const s = this.data.settings();
      untracked(() => this.uebernehmen(s));
    });
    const jahr = new Date().getMonth() >= 5 ? new Date().getFullYear() + 1 : new Date().getFullYear();
    this.neu = { name: `Ostern ${jahr}`, jahr: String(jahr) };
  }

  private leer() {
    const f = {} as Record<PriceKey, { preis: string; preisIntern: string; gewichtKg: string }>;
    for (const k of ['saiFil', 'saiGan', 'forFil', 'forGan'] as PriceKey[]) f[k] = { preis: '', preisIntern: '', gewichtKg: '' };
    return f;
  }

  private uebernehmen(s: ProductSettings | null): void {
    this.form = this.leer();
    if (!s) return;
    const t = (n: number | null) => (n === null || n === undefined ? '' : String(n).replace('.', ','));
    for (const k of this.keys) this.form[k] = { preis: t(s[k].preis), preisIntern: t(s[k].preisIntern), gewichtKg: t(s[k].gewichtKg) };
  }

  protected label(k: PriceKey): string {
    return PRODUCTS.find((p) => p.key === k)!.label;
  }

  async preiseSpeichern(): Promise<void> {
    const sid = this.data.seasonId();
    if (sid === null) return;
    const zahl = (v: string) => (v.trim() === '' ? null : v.replace(',', '.'));
    const settings: Record<string, unknown> = {};
    for (const k of this.keys) settings[k] = { preis: zahl(this.form[k].preis), preisIntern: zahl(this.form[k].preisIntern), gewichtKg: zahl(this.form[k].gewichtKg) };
    try {
      await this.api.put(`/api/admin/seasons/${sid}/products`, { settings });
      await this.data.reloadSeasonInfo();
      this.toast.ok('Preise gespeichert.');
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }

  async webformular(id: number, offen: boolean): Promise<void> {
    try {
      await this.api.put(`/api/admin/seasons/${id}`, { webformularOffen: offen });
      await this.data.reload();
      this.toast.ok(offen ? 'Bestellformular ist offen.' : 'Bestellformular ist geschlossen.');
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }

  async aktivieren(id: number): Promise<void> {
    if (!confirm('Diese Saison als aktive Saison setzen? Das Bestellformular und neue Kunden beziehen sich dann auf diese Saison.')) return;
    try {
      await this.api.put(`/api/admin/seasons/${id}`, { aktiv: true });
      await this.data.reload();
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }

  async neueSaison(): Promise<void> {
    const jahr = Number(this.neu.jahr);
    if (!this.neu.name.trim() || !Number.isInteger(jahr)) return this.toast.fehler('Bitte Name und Jahr angeben.');
    if (!confirm(`Neue Bestellrunde «${this.neu.name}» anlegen? Die aktuelle Saison wird zum Archiv.`)) return;
    this.busy.set(true);
    try {
      const r = await this.api.post<{ id: number }>('/api/admin/seasons', { name: this.neu.name.trim(), jahr });
      await this.data.reload();
      await this.data.selectSeason(r.id);
      this.toast.ok('Neue Saison angelegt.');
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    } finally {
      this.busy.set(false);
    }
  }
}
