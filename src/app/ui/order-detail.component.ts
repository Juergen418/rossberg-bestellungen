import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { amounts, check, INTERN_LOCKED, LIEFERTAGE, linesEmpty, PRODUCTS, type Lines, type ProductKey } from '../../../shared/logic';
import { ApiError, ApiService } from '../core/api.service';
import { DataService } from '../core/data.service';
import { ToastService } from '../core/toast.service';
import type { Order, OrderDetail } from '../core/types';
import { passivFische } from '../../../shared/passiv';
import { AmpelComponent } from './ampel.component';
import { PassivBoxComponent } from './passiv-box.component';

type Bereich = 'be' | 'li';
type Feld = 'stk' | 'kg';

@Component({
  selector: 'app-order-detail',
  imports: [FormsModule, RouterLink, DecimalPipe, DatePipe, AmpelComponent, PassivBoxComponent],
  template: `
    @if (!d()) {
      <p class="muted pad">Wird geladen …</p>
    } @else {
      @let c = d()!.customer;
      @let o = d()!.order;
      <div class="stack">
        <section class="card kunde">
          <div class="row">
            <div>
              <h2>{{ c.vorname }} {{ c.name }}</h2>
              <div class="muted small">
                Nr. {{ c.kundennummer }} · {{ c.kategorie }}
                @if (c.betreuerId) {
                  · Betreuer: {{ data.betreuerName(c.betreuerId) }}
                } @else {
                  · <span class="badge gelb">kein Betreuer</span>
                }
              </div>
              <div class="small kontakt">
                @if (c.strasse || c.ort) {
                  <span>{{ c.strasse }}{{ c.strasse && c.ort ? ', ' : '' }}{{ c.plz }} {{ c.ort }}</span>
                }
                @if (c.telefon) {
                  <a [href]="'tel:' + c.telefon">{{ c.telefon }}</a>
                }
                @if (c.email) {
                  <a [href]="'mailto:' + c.email">{{ c.email }}</a>
                }
              </div>
            </div>
            <span class="spacer"></span>
            <a class="btn sekundaer klein" [routerLink]="['/app/kunden', c.id]">Kundendaten</a>
          </div>
          @if (c.notiz) {
            <div class="muted small notiz">{{ c.notiz }}</div>
          }
        </section>

        <app-passiv-box [status]="d()!.passiv?.status" [fische]="passivFischeAktuell()" />

        @if (o.webStatus === 'neu') {
          <div class="hinweis row">
            <span><strong>Neu über das Webformular.</strong> Die Mengen sind eingetragen, bitte prüfen und die Bestellung abschliessen.</span>
            <span class="spacer"></span>
            @if (!lesen()) {
              <button class="sekundaer klein" (click)="gesehen()">Gesehen</button>
            }
          </div>
        }
        @for (s of offeneEingaenge(); track s.id) {
          <section class="card stack eingang">
            <div class="row">
              <strong>Webformular vom {{ s.createdAt | date: 'dd.MM.yyyy HH:mm' }}</strong>
              <span class="badge gelb">nicht übernommen</span>
            </div>
            <p class="small muted">Für diesen Kunden gab es schon eine Bestellung. Sie wurde nicht verändert.</p>
            <ul class="small">
              @for (p of produkte; track p.key) {
                @if (s.daten.mengen[p.key].stk || s.daten.mengen[p.key].kg) {
                  <li>
                    {{ p.label }}:
                    {{ s.daten.mengen[p.key].stk ? s.daten.mengen[p.key].stk + ' Stück' : (s.daten.mengen[p.key].kg | number: '1.0-2') + ' kg' }}
                  </li>
                }
              }
            </ul>
            <div class="small">Liefertag: {{ s.daten.liefertag }}@if (s.daten.bemerkung) { · Bemerkung: {{ s.daten.bemerkung }} }</div>
            @if (abweichungen(s).length) {
              <div class="small">
                Abweichende Angaben (nicht übernommen):
                @for (a of abweichungen(s); track a.feld) {
                  <div>{{ a.feld }}: «{{ a.bisher || 'leer' }}» → «{{ a.neu }}»</div>
                }
              </div>
            }
            @if (!lesen()) {
              <div class="row">
                <button class="klein" (click)="uebernehmen(s.id)">Mengen übernehmen</button>
                <button class="sekundaer klein" (click)="verwerfen(s.id)">Verwerfen</button>
              </div>
            }
          </section>
        }

        <!-- Bestellung -->
        <section class="card stack">
          <div class="row">
            <h2>Bestellung</h2>
            <app-ampel [status]="o.beStatus" bereich="Bestellung" />
            <span class="badge" [class.gruen]="o.beStatus > 0">{{ o.beStatus > 0 ? 'abgeschlossen' : 'offen' }}</span>
            <span class="spacer"></span>
            @if (!lesen()) {
              @if (o.beStatus === 0) {
                <button class="klein" (click)="status('bestellung', 'abschliessen')">Bestellung abschliessen</button>
              } @else {
                <button class="sekundaer klein" (click)="status('bestellung', 'bearbeiten')">Bestellung bearbeiten</button>
              }
            }
          </div>
          <div class="grid2">
            <div class="feld-gruppe">
              <span class="muted small">Liefertag</span>
              <div class="segment">
                @for (t of liefertage; track t) {
                  <button type="button" [class.aktiv]="liefertag() === t" [disabled]="beGesperrt()" (click)="setze('liefertag', t)">{{ t }}</button>
                }
              </div>
            </div>
            <label class="feld">
              Abgeliefert durch
              <select [ngModel]="lieferantId()" (ngModelChange)="setze('lieferantId', $event)" [disabled]="beGesperrt()">
                <option [ngValue]="null">–</option>
                @for (b of data.aktiveBetreuer(); track b.id) {
                  <option [ngValue]="b.id">{{ b.name }}</option>
                }
              </select>
            </label>
          </div>
          <table class="mengen">
            <thead>
              <tr><th></th><th>Stück</th><th>kg</th></tr>
            </thead>
            <tbody>
              @for (p of produkte; track p.key) {
                <tr [class.passiv]="p.passiv">
                  <td class="label">{{ p.label }}</td>
                  <td><input type="text" inputmode="numeric" [value]="wert('be', p.key, 'stk')" (change)="eingabe('be', p.key, 'stk', $event)" [disabled]="feldGesperrt('be', p.key)" [class.fehler]="pruefung().bestellungFehler.includes(p.key)" [attr.aria-label]="p.label + ' Stück bestellt'" /></td>
                  <td><input type="text" inputmode="decimal" [value]="wert('be', p.key, 'kg')" (change)="eingabe('be', p.key, 'kg', $event)" [disabled]="feldGesperrt('be', p.key)" [class.fehler]="pruefung().bestellungFehler.includes(p.key)" [attr.aria-label]="p.label + ' kg bestellt'" /></td>
                </tr>
              }
            </tbody>
          </table>
          @if (pruefung().bestellungFehler.length) {
            <div class="small fehlertext">Pro Sorte bitte entweder Stück oder kg erfassen, nicht beides.</div>
          }
          <label class="feld">
            Bemerkung
            <textarea [value]="bemerkung() ?? ''" (change)="setze('bemerkung', $any($event.target).value)" [disabled]="beGesperrt()"></textarea>
          </label>
        </section>

        <!-- Lieferung -->
        <section class="card stack">
          <div class="row">
            <h2>Lieferung</h2>
            <app-ampel [status]="o.liStatus" bereich="Lieferung" />
            <span class="badge" [class.gruen]="o.liStatus > 0">{{ o.liStatus > 0 ? 'abgeschlossen' : 'offen' }}</span>
            <span class="spacer"></span>
            @if (!lesen()) {
              @if (o.liStatus === 0) {
                <button class="klein" (click)="status('lieferung', 'abschliessen')">Lieferung abschliessen</button>
              } @else {
                <button class="sekundaer klein" (click)="status('lieferung', 'bearbeiten')">Lieferung bearbeiten</button>
              }
            }
          </div>
          <label class="checkbox">
            <input type="checkbox" [checked]="gratis()" (change)="setze('gratis', $any($event.target).checked)" [disabled]="liGesperrt()" />
            Gratis
          </label>
          <table class="mengen">
            <thead>
              <tr><th></th><th>Stück</th><th>kg</th><th class="zahl">CHF</th></tr>
            </thead>
            <tbody>
              @for (p of produkte; track p.key) {
                <tr [class.passiv]="p.passiv">
                  <td class="label">{{ p.label }}</td>
                  <td><input type="text" inputmode="numeric" [value]="wert('li', p.key, 'stk')" (change)="eingabe('li', p.key, 'stk', $event)" [disabled]="feldGesperrt('li', p.key)" [class.fehler]="pruefung().lieferungFehler.includes(p.key)" [attr.aria-label]="p.label + ' Stück geliefert'" /></td>
                  <td><input type="text" inputmode="decimal" [value]="wert('li', p.key, 'kg')" (change)="eingabe('li', p.key, 'kg', $event)" [disabled]="feldGesperrt('li', p.key)" [class.fehler]="pruefung().lieferungFehler.includes(p.key)" [attr.aria-label]="p.label + ' kg geliefert'" /></td>
                  <td class="zahl">
                    @if (!p.passiv) {
                      <span [class.durch]="gratis()">{{ betragFuer(p.key) | number: '1.2-2' }}</span>
                    }
                  </td>
                </tr>
              }
              <tr class="summe">
                <td colspan="3">Total{{ gratis() ? ' (gratis)' : '' }}</td>
                <td class="zahl"><span [class.durch]="gratis()">{{ betrag().total | number: '1.2-2' }}</span></td>
              </tr>
            </tbody>
          </table>
          @if (pruefung().lieferungFehler.length) {
            <div class="small fehlertext">Bei bestellten Sorten bitte Stück und kg der Lieferung erfassen.</div>
          }
        </section>

        <div class="muted small fuss">
          {{ speichert() ? 'Wird gespeichert …' : 'Zuletzt geändert ' + (o.updatedAt | date: 'dd.MM.yyyy HH:mm') + (o.updatedBy ? ' von ' + o.updatedBy : '') }}
        </div>
      </div>
    }
  `,
  styles: `
    .pad { padding: 1rem; }
    .kunde h2 { margin: 0; }
    .kontakt { display: flex; flex-wrap: wrap; gap: .25rem .9rem; margin-top: .25rem; }
    .notiz { margin-top: .5rem; white-space: pre-line; }
    .feld-gruppe { display: flex; flex-direction: column; gap: .25rem; }
    table.mengen { width: 100%; border-collapse: collapse; }
    table.mengen th { font-size: .75rem; color: var(--text-2); text-align: left; font-weight: 600; padding: 0 .25rem .25rem; }
    table.mengen td { padding: .2rem .25rem; }
    table.mengen td.label { font-size: .92rem; }
    table.mengen tr.passiv td.label { color: var(--text-2); }
    table.mengen input { text-align: right; min-height: 40px; padding: .4rem .5rem; }
    table.mengen td:nth-child(2), table.mengen td:nth-child(3) { width: 26%; }
    .zahl { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    tr.summe td { font-weight: 700; border-top: 2px solid var(--linie); padding-top: .4rem; }
    .durch { text-decoration: line-through; color: var(--text-2); }
    .fehlertext { color: var(--rot); }
    .eingang { border-color: #f0d58a; background: #fffdf5; }
    .eingang ul { margin: 0; padding-left: 1.2rem; }
    .fuss { text-align: right; padding-bottom: 1rem; }
    @media (max-width: 480px) { table.mengen td.label { font-size: .85rem; } }
  `,
})
export class OrderDetailComponent {
  private api = inject(ApiService);
  protected data = inject(DataService);
  private toast = inject(ToastService);

  orderId = input.required<number>();
  changed = output<Order>();

  protected produkte = PRODUCTS;
  protected liefertage = LIEFERTAGE;
  protected d = signal<OrderDetail | null>(null);
  protected speichert = signal(false);

  // lokale Arbeitskopie
  protected be = signal<Lines | null>(null);
  protected li = signal<Lines | null>(null);
  protected liefertag = signal('Donnerstag');
  protected lieferantId = signal<number | null>(null);
  protected bemerkung = signal<string | null>(null);
  protected gratis = signal(false);

  private patch: Record<string, unknown> = {};
  private timer: ReturnType<typeof setTimeout> | null = null;
  private laeuft: Promise<void> = Promise.resolve();

  protected lesen = computed(() => this.data.nurLesen());
  protected beGesperrt = computed(() => this.lesen() || (this.d()?.order.beStatus ?? 0) !== 0);
  protected liGesperrt = computed(() => this.lesen() || (this.d()?.order.liStatus ?? 0) !== 0);
  protected pruefung = computed(() => {
    const be = this.be() ?? this.d()!.order.be;
    const li = this.li() ?? this.d()!.order.li;
    const r = check(be, li);
    // Lieferung erst markieren, wenn etwas erfasst ist oder sie abgeschlossen wurde (sonst ist vor der Lieferung alles rot)
    if (linesEmpty(li) && (this.d()?.order.liStatus ?? 0) === 0) r.lieferungFehler = [];
    return r;
  });
  protected betrag = computed(() => {
    const s = this.data.settings();
    const li = this.li();
    const c = this.d()?.customer;
    if (!s || !li || !c) return { perProduct: { saiFil: 0, saiGan: 0, forFil: 0, forGan: 0 }, total: 0 };
    return amounts(li, c.kategorie, s);
  });
  protected betragFuer(key: ProductKey): number {
    return (this.betrag().perProduct as Record<string, number>)[key] ?? 0;
  }
  /** Passivfische dieser Bestellung: gelieferte Menge, sonst bestellte Menge. */
  protected passivFischeAktuell = computed(() => {
    const li = this.li();
    const be = this.be();
    if (!li || !be) return 0;
    return passivFische(linesEmpty(li) ? be : li, this.data.settings());
  });
  protected offeneEingaenge = computed(() => (this.d()?.submissions ?? []).filter((s) => s.status === 'offen'));

  constructor() {
    effect(() => {
      const id = this.orderId();
      untracked(() => void this.laden(id));
    });
  }

  private uebernehme(det: OrderDetail): void {
    this.d.set(det);
    this.be.set(structuredClone(det.order.be));
    this.li.set(structuredClone(det.order.li));
    this.liefertag.set(det.order.liefertag);
    this.lieferantId.set(det.order.lieferantId);
    this.bemerkung.set(det.order.bemerkung);
    this.gratis.set(det.order.gratis);
    this.changed.emit(det.order);
  }

  private async laden(id: number): Promise<void> {
    await this.flush();
    this.d.set(null);
    try {
      this.uebernehme(await this.api.get<OrderDetail>(`/api/orders/${id}`));
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler beim Laden');
    }
  }

  protected feldGesperrt(bereich: Bereich, key: ProductKey): boolean {
    const gesperrt = bereich === 'be' ? this.beGesperrt() : this.liGesperrt();
    return gesperrt || (this.d()?.customer.kategorie === 'Intern' && INTERN_LOCKED.includes(key));
  }

  protected wert(bereich: Bereich, key: ProductKey, feld: Feld): string {
    const v = (bereich === 'be' ? this.be() : this.li())?.[key][feld];
    return v === null || v === undefined ? '' : String(v).replace('.', ',');
  }

  protected eingabe(bereich: Bereich, key: ProductKey, feld: Feld, ev: Event): void {
    const el = ev.target as HTMLInputElement;
    const raw = el.value.trim().replace(',', '.');
    let n: number | null = raw === '' ? null : Number(raw);
    if (n !== null && (!Number.isFinite(n) || n < 0)) {
      this.toast.fehler('Bitte eine gültige Zahl eingeben.');
      el.value = this.wert(bereich, key, feld);
      return;
    }
    if (n === 0) n = null;
    if (n !== null && feld === 'stk') n = Math.round(n);
    if (n !== null && feld === 'kg') n = Math.round(n * 1000) / 1000;
    const sig = bereich === 'be' ? this.be : this.li;
    const lines = structuredClone(sig()!);
    lines[key] = { ...lines[key], [feld]: n };
    sig.set(lines);
    el.value = this.wert(bereich, key, feld);
    this.planen(bereich, lines);
  }

  protected setze(feld: 'liefertag' | 'lieferantId' | 'bemerkung' | 'gratis', wert: any): void {
    if (feld === 'bemerkung') {
      wert = String(wert ?? '').trim() || null;
      this.bemerkung.set(wert);
    } else if (feld === 'liefertag') this.liefertag.set(wert);
    else if (feld === 'lieferantId') this.lieferantId.set(wert);
    else this.gratis.set(!!wert);
    this.planen(feld, wert);
  }

  private planen(feld: string, wert: unknown): void {
    this.patch[feld] = wert;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 400);
  }

  /** Speichert ausstehende Änderungen (nacheinander, mit Versionsprüfung). */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.laeuft = this.laeuft.then(async () => {
      const patch = this.patch;
      const det = this.d();
      if (!det || !Object.keys(patch).length) return;
      this.patch = {};
      this.speichert.set(true);
      try {
        this.uebernehme(await this.api.put<OrderDetail>(`/api/orders/${det.order.id}`, { ...patch, version: det.order.version }));
      } catch (e) {
        await this.fehler(e);
      } finally {
        this.speichert.set(false);
      }
    });
    return this.laeuft;
  }

  private async fehler(e: unknown): Promise<void> {
    if (e instanceof ApiError && e.status === 409) {
      this.toast.fehler(`${e.message} Die aktuelle Fassung wurde geladen.`);
      const id = this.d()?.order.id;
      if (id) this.uebernehme(await this.api.get<OrderDetail>(`/api/orders/${id}`));
    } else {
      this.toast.fehler(e instanceof Error ? e.message : 'Speichern fehlgeschlagen');
    }
  }

  protected async status(bereich: 'bestellung' | 'lieferung', aktion: 'abschliessen' | 'bearbeiten'): Promise<void> {
    await this.flush();
    const det = this.d();
    if (!det) return;
    try {
      const res = await this.api.post<OrderDetail>(`/api/orders/${det.order.id}/status`, { bereich, aktion, version: det.order.version });
      this.uebernehme(res);
      const st = bereich === 'bestellung' ? res.order.beStatus : res.order.liStatus;
      if (aktion === 'abschliessen') {
        if (st === 3) this.toast.fehler(`${bereich === 'bestellung' ? 'Bestellung' : 'Lieferung'} abgeschlossen, aber nicht plausibel (rot).`);
        else this.toast.ok(`${bereich === 'bestellung' ? 'Bestellung' : 'Lieferung'} abgeschlossen.`);
      }
    } catch (e) {
      await this.fehler(e);
    }
  }

  protected async gesehen(): Promise<void> {
    const det = this.d();
    if (!det) return;
    try {
      this.uebernehme(await this.api.post<OrderDetail>(`/api/orders/${det.order.id}/web-gesehen`));
    } catch (e) {
      await this.fehler(e);
    }
  }

  protected async uebernehmen(id: number): Promise<void> {
    await this.flush();
    try {
      this.uebernehme(await this.api.post<OrderDetail>(`/api/submissions/${id}/uebernehmen`));
      this.toast.ok('Mengen übernommen. Bitte prüfen und die Bestellung abschliessen.');
    } catch (e) {
      await this.fehler(e);
    }
  }

  protected async verwerfen(id: number): Promise<void> {
    if (!confirm('Diesen Eingang verwerfen? Die bestehende Bestellung bleibt unverändert.')) return;
    try {
      this.uebernehme(await this.api.post<OrderDetail>(`/api/submissions/${id}/verwerfen`));
    } catch (e) {
      await this.fehler(e);
    }
  }

  protected abweichungen(s: { daten: { abweichungen?: Record<string, { bisher: string | null; neu: string | null }> } }) {
    return Object.entries(s.daten.abweichungen ?? {}).map(([feld, v]) => ({ feld, ...v }));
  }
}
