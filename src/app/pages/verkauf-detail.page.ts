import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { check, emptyLines, linesEmpty, PRODUCTS, type Lines, type ProductKey, type ProductSettings } from '../../../shared/logic';
import { geschaetzteLines, passivFische, SALE_ARTEN, SALE_GRATIS, SALE_RABATT_STANDARD, SALE_STATUS_TEXT, saleBetrag, ZAHLUNGSARTEN, type SaleArt } from '../../../shared/passiv';
import { ApiError, ApiService } from '../core/api.service';
import { DataService } from '../core/data.service';
import { ToastService } from '../core/toast.service';
import type { Customer, PassivInfo, SaleDetail } from '../core/types';
import { KundenSucheComponent } from '../ui/kunden-suche.component';
import { PassivBoxComponent } from '../ui/passiv-box.component';
import { datumCh } from './verkauf.page';

type Bereich = 'be' | 'li';
type Feld = 'stk' | 'kg';

interface Form {
  customerId: number | null;
  bezeichnung: string | null;
  verantwortlichId: number | null;
  art: SaleArt;
  bestelltAm: string;
  termin: string | null;
  rabattProzent: number;
  teich: string | null;
  bemerkung: string | null;
  be: Lines;
  li: Lines;
}

const heute = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });

@Component({
  selector: 'app-verkauf-detail',
  imports: [FormsModule, RouterLink, DecimalPipe, DatePipe, KundenSucheComponent, PassivBoxComponent],
  template: `
    <div class="seite stack schmal">
      <div class="row">
        <a routerLink="/app/verkauf" class="small">‹ Verkauf</a>
        <span class="spacer"></span>
        @if (d(); as det) {
          <span class="badge" [class.gruen]="det.sale.status === 'erledigt'" [class.gelb]="det.sale.status === 'geliefert' || det.sale.status === 'bestellt'" [class.rot]="det.sale.status === 'storniert'">
            {{ statusText[det.sale.status] }}
          </span>
        }
      </div>

      <!-- Kunde -->
      <section class="card stack">
        <h1>{{ neu() ? 'Neue Bestellung' : 'Bestellung' }}</h1>
        @if (kunde(); as c) {
          <div class="row kunde">
            <div>
              <strong>{{ c.vorname }} {{ c.name }}</strong>
              <div class="muted small">Nr. {{ c.kundennummer }} · {{ c.kategorie }} · {{ c.plz }} {{ c.ort }}</div>
              <div class="small kontakt">
                @if (c.telefon) {
                  <a [href]="'tel:' + c.telefon">{{ c.telefon }}</a>
                }
                @if (c.email) {
                  <a [href]="'mailto:' + c.email">{{ c.email }}</a>
                }
              </div>
            </div>
            <span class="spacer"></span>
            @if (bestellungOffen()) {
              <button class="sekundaer klein" (click)="kundeEntfernen()">Anderer Kunde</button>
            }
            <a class="btn sekundaer klein" [routerLink]="['/app/kunden', c.id]">Kundendaten</a>
          </div>
        } @else {
          <div class="grid2">
            <div class="feld">
              <span class="muted small">Kunde</span>
              <app-kunden-suche (gewaehlt)="kundeWaehlen($event)" [disabled]="!bestellungOffen()" />
            </div>
            <label class="feld">
              oder Bezeichnung (ohne Kunde, z. B. «Räuchern», «Anlass»)
              <input type="text" [(ngModel)]="f.bezeichnung" (ngModelChange)="geaendert()" [disabled]="!bestellungOffen()" />
            </label>
          </div>
          <div class="muted small">Neue Kunden zuerst unter <a routerLink="/app/kunden/neu">Kunden</a> erfassen.</div>
        }
      </section>

      <app-passiv-box [status]="passiv()?.status" [fische]="passivAktuell()" />

      <!-- Bestellung -->
      <section class="card stack">
        <div class="row">
          <h2>Bestellung</h2>
          <span class="spacer"></span>
          <span class="muted small">bestellt am</span>
          <input type="date" class="datum" [(ngModel)]="f.bestelltAm" (ngModelChange)="geaendert()" [disabled]="!bestellungOffen()" aria-label="Bestelldatum" />
        </div>
        <div class="grid2">
          <label class="feld">
            Verantwortlich
            <select [(ngModel)]="f.verantwortlichId" (ngModelChange)="geaendert()" [disabled]="gesperrt()">
              <option [ngValue]="null">–</option>
              @for (b of data.aktiveBetreuer(); track b.id) {
                <option [ngValue]="b.id">{{ b.name }}</option>
              }
            </select>
          </label>
          <label class="feld">
            Wunschtermin
            <input type="date" [(ngModel)]="f.termin" (ngModelChange)="geaendert()" [disabled]="gesperrt() || !!d()?.sale?.geliefertAm" />
          </label>
        </div>
        <div class="grid2">
          <label class="feld">
            Art
            <select [ngModel]="f.art" (ngModelChange)="artSetzen($event)" [disabled]="!zahlungOffen()">
              @for (a of arten; track a) {
                <option [value]="a">{{ a }}</option>
              }
            </select>
          </label>
          @if (!gratisArt()) {
            <label class="feld">
              Rabatt in %
              <input type="text" inputmode="decimal" [(ngModel)]="f.rabattProzent" (ngModelChange)="geaendert()" [disabled]="!zahlungOffen()" />
            </label>
          } @else {
            <div class="muted small hinweis-art">{{ f.art }}: wird nicht verrechnet, der Listenwert wird zur Übersicht gezeigt.</div>
          }
        </div>
        <table class="mengen">
          <thead>
            <tr><th></th><th>Stück</th><th>kg</th></tr>
          </thead>
          <tbody>
            @for (p of produkte; track p.key) {
              <tr [class.passiv]="p.passiv">
                <td class="label">{{ p.label }}</td>
                <td><input type="text" inputmode="numeric" [value]="wert('be', p.key, 'stk')" (change)="eingabe('be', p.key, 'stk', $event)" [disabled]="!bestellungOffen()" [class.fehler]="beFehler().includes(p.key)" [attr.aria-label]="p.label + ' Stück bestellt'" /></td>
                <td><input type="text" inputmode="decimal" [value]="wert('be', p.key, 'kg')" (change)="eingabe('be', p.key, 'kg', $event)" [disabled]="!bestellungOffen()" [class.fehler]="beFehler().includes(p.key)" [attr.aria-label]="p.label + ' kg bestellt'" /></td>
              </tr>
            }
          </tbody>
        </table>
        @if (beFehler().length) {
          <div class="small fehlertext">Pro Sorte bitte entweder Stück oder kg erfassen, nicht beides.</div>
        }
        <label class="feld">
          Bemerkung
          <textarea [(ngModel)]="f.bemerkung" (ngModelChange)="geaendert()" [disabled]="gesperrt()"></textarea>
        </label>
        @if (neu()) {
          <div class="row">
            <button (click)="anlegen()" [disabled]="busy()">Bestellung speichern</button>
            <a class="btn sekundaer" routerLink="/app/verkauf">Abbrechen</a>
          </div>
        } @else if (dirty()) {
          <div class="row">
            <button (click)="speichern()" [disabled]="busy()">Änderungen speichern</button>
            <button class="sekundaer" (click)="verwerfen()" [disabled]="busy()">Verwerfen</button>
          </div>
        }
      </section>

      @if (d(); as det) {
        <!-- Lieferung -->
        <section class="card stack">
          <div class="row">
            <h2>Lieferung</h2>
            @if (det.sale.geliefertAm) {
              <span class="badge gruen">geliefert {{ datum(det.sale.geliefertAm) }}</span>
            }
            <span class="spacer"></span>
            @if (!det.sale.geliefertAm && !det.sale.storniert && linesEmpty(f.li) && !linesEmpty(f.be)) {
              <button class="sekundaer klein" (click)="bestellungUebernehmen()">Stückzahlen aus Bestellung übernehmen</button>
            }
          </div>
          <table class="mengen">
            <thead>
              <tr><th></th><th>Stück</th><th>kg</th><th class="zahl">CHF</th></tr>
            </thead>
            <tbody>
              @for (p of produkte; track p.key) {
                <tr [class.passiv]="p.passiv">
                  <td class="label">{{ p.label }}</td>
                  <td><input type="text" inputmode="numeric" [value]="wert('li', p.key, 'stk')" (change)="eingabe('li', p.key, 'stk', $event)" [disabled]="!lieferungOffen()" [class.fehler]="liFehler().includes(p.key)" [attr.aria-label]="p.label + ' Stück geliefert'" /></td>
                  <td><input type="text" inputmode="decimal" [value]="wert('li', p.key, 'kg')" (change)="eingabe('li', p.key, 'kg', $event)" [disabled]="!lieferungOffen()" [class.fehler]="liFehler().includes(p.key)" [attr.aria-label]="p.label + ' kg geliefert'" /></td>
                  <td class="zahl">
                    @if (!p.passiv) {
                      {{ betragFuer(p.key) | number: '1.2-2' }}
                    }
                  </td>
                </tr>
              }
              <tr class="summe">
                <td colspan="3">
                  {{ gratisArt() ? 'Listenwert (' + f.art + ', gratis)' : 'Total' + (rabatt() ? ' nach ' + rabatt() + ' % Rabatt' : '') }}
                  @if (linesEmpty(f.li) && !linesEmpty(f.be)) {
                    <span class="muted small">(geschätzt aus Bestellung)</span>
                  }
                </td>
                <td class="zahl">{{ (gratisArt() ? betrag().listenwert : betrag().betrag) | number: '1.2-2' }}</td>
              </tr>
            </tbody>
          </table>
          @if (liFehler().length) {
            <div class="small fehlertext">Bei bestellten Sorten bitte Stück und kg der Lieferung erfassen.</div>
          }
          <div class="grid2">
            <label class="feld">
              Teich
              <input type="text" [(ngModel)]="f.teich" (ngModelChange)="geaendert()" [disabled]="gesperrt()" placeholder="z. B. T9, Brunnen" />
            </label>
            @if (!det.sale.geliefertAm) {
              <label class="feld">
                Lieferdatum
                <input type="date" [(ngModel)]="lieferdatum" [disabled]="!lieferungOffen()" />
              </label>
            }
          </div>
          @if (!det.sale.storniert) {
            <div class="row">
              @if (!det.sale.geliefertAm) {
                <button (click)="geliefert()" [disabled]="busy()">Als geliefert markieren</button>
              } @else if (!det.sale.bezahltAm) {
                <button class="sekundaer klein" (click)="aktion('geliefert-zuruecksetzen')" [disabled]="busy()">Lieferung zurücksetzen</button>
              }
            </div>
          }
        </section>

        <!-- Zahlung -->
        <section class="card stack">
          <div class="row">
            <h2>Zahlung</h2>
            @if (det.sale.bezahltAm) {
              <span class="badge gruen">bezahlt {{ datum(det.sale.bezahltAm) }}</span>
            }
          </div>
          @if (gratisArt()) {
            <p class="muted small">{{ f.art }}: keine Zahlung nötig. Die Bestellung ist mit der Lieferung erledigt.</p>
          } @else if (det.sale.bezahltAm) {
            <div class="small">
              CHF {{ det.sale.betrag | number: '1.2-2' }} · {{ det.sale.zahlungsart }}
              @if (det.sale.betragErhalten !== null && det.sale.betragErhalten !== det.sale.betrag) {
                · erhalten CHF {{ det.sale.betragErhalten | number: '1.2-2' }}
              }
            </div>
            <div><button class="sekundaer klein" (click)="aktion('bezahlt-zuruecksetzen')" [disabled]="busy()">Zahlung zurücksetzen</button></div>
          } @else if (!det.sale.storniert) {
            <div class="grid3">
              <label class="feld">
                Zahlungsart
                <select [(ngModel)]="zahlungsart">
                  <option [ngValue]="null">–</option>
                  @for (z of zahlungsarten; track z) {
                    <option [value]="z">{{ z }}</option>
                  }
                </select>
              </label>
              <label class="feld">
                Erhalten CHF (inkl. Trinkgeld)
                <input type="text" inputmode="decimal" [(ngModel)]="erhalten" [placeholder]="(betrag().betrag | number: '1.2-2') ?? ''" />
              </label>
              <label class="feld">
                Datum
                <input type="date" [(ngModel)]="zahldatum" />
              </label>
            </div>
            <div class="row">
              <button (click)="bezahlt()" [disabled]="busy()">Als bezahlt markieren</button>
              <span class="muted small">Zu bezahlen: CHF {{ betrag().betrag | number: '1.2-2' }}{{ det.sale.geliefertAm ? '' : ' (vorläufig, bis zur Lieferung)' }}</span>
            </div>
          }
        </section>

        <div class="row fuss">
          @if (!det.sale.storniert) {
            @if (!det.sale.bezahltAm) {
              <button class="gefahr klein" (click)="aktion('stornieren')" [disabled]="busy()">Stornieren</button>
            }
          } @else {
            <button class="sekundaer klein" (click)="aktion('reaktivieren')" [disabled]="busy()">Wieder aktivieren</button>
          }
          @if (darfLoeschen()) {
            <button class="gefahr klein" (click)="loeschen()" [disabled]="busy()">Löschen</button>
          }
          <span class="spacer"></span>
          <span class="muted small">
            Erfasst {{ det.sale.createdAt | date: 'dd.MM.yyyy' }}{{ det.sale.createdBy ? ' von ' + det.sale.createdBy : '' }} · geändert
            {{ det.sale.updatedAt | date: 'dd.MM.yyyy HH:mm' }}{{ det.sale.updatedBy ? ' von ' + det.sale.updatedBy : '' }}
          </span>
        </div>
      }
    </div>
  `,
  styles: `
    .schmal { max-width: 820px; }
    .kunde { align-items: flex-start; }
    .kontakt { display: flex; flex-wrap: wrap; gap: .25rem .9rem; margin-top: .25rem; }
    .feld { display: flex; flex-direction: column; gap: .25rem; font-size: .85rem; color: var(--text-2); }
    .datum { width: auto; min-height: 36px; padding: .3rem .5rem; }
    .grid3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: .75rem; }
    @media (max-width: 600px) { .grid3 { grid-template-columns: 1fr; } }
    .hinweis-art { align-self: end; padding-bottom: .6rem; }
    table.mengen { width: 100%; border-collapse: collapse; }
    table.mengen th { font-size: .75rem; color: var(--text-2); text-align: left; font-weight: 600; padding: 0 .25rem .25rem; }
    table.mengen td { padding: .2rem .25rem; }
    table.mengen td.label { font-size: .92rem; }
    table.mengen tr.passiv td.label { color: var(--text-2); }
    table.mengen input { text-align: right; min-height: 40px; padding: .4rem .5rem; }
    table.mengen td:nth-child(2), table.mengen td:nth-child(3) { width: 26%; }
    .zahl { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    tr.summe td { font-weight: 700; border-top: 2px solid var(--linie); padding-top: .4rem; }
    .fehlertext { color: var(--rot); }
    .fuss { padding-bottom: 1rem; }
  `,
})
export class VerkaufDetailPage {
  private api = inject(ApiService);
  protected data = inject(DataService);
  private toast = inject(ToastService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  id = input<string>();

  protected produkte = PRODUCTS;
  protected arten = SALE_ARTEN;
  protected zahlungsarten = ZAHLUNGSARTEN;
  protected statusText = SALE_STATUS_TEXT;
  protected linesEmpty = linesEmpty;
  protected datum = datumCh;

  protected neu = signal(true);
  protected d = signal<SaleDetail | null>(null);
  protected kunde = signal<Customer | null>(null);
  protected passiv = signal<PassivInfo | null>(null);
  protected preise = signal<ProductSettings | null>(null);
  protected busy = signal(false);
  protected dirty = signal(false);
  /** Zähler, damit berechnete Anzeigen bei Formularänderungen neu rechnen. */
  private rev = signal(0);

  protected f: Form = this.leer();
  protected lieferdatum = heute();
  protected zahldatum = heute();
  protected zahlungsart: string | null = null;
  protected erhalten: string | null = null;

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.laden(id));
    });
  }

  private leer(): Form {
    return {
      customerId: null,
      bezeichnung: null,
      verantwortlichId: this.data.me()?.betreuerId ?? null,
      art: 'Verkauf',
      bestelltAm: heute(),
      termin: null,
      rabattProzent: 0,
      teich: null,
      bemerkung: null,
      be: emptyLines(),
      li: emptyLines(),
    };
  }

  private async laden(id: string | undefined): Promise<void> {
    this.dirty.set(false);
    if (!id || id === 'neu') {
      this.neu.set(true);
      this.d.set(null);
      this.f = this.leer();
      this.kunde.set(null);
      this.passiv.set(null);
      this.preise.set(this.data.settings());
      const kid = Number(this.route.snapshot.queryParamMap.get('kunde'));
      if (kid) {
        try {
          const r = await this.api.get<{ customer: Customer }>(`/api/customers/${kid}`);
          await this.kundeWaehlen(r.customer);
        } catch {
          /* Kunde nicht gefunden: leer lassen */
        }
      }
      this.rev.update((x) => x + 1);
      return;
    }
    this.neu.set(false);
    try {
      this.uebernehme(await this.api.get<SaleDetail>(`/api/sales/${id}`));
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler beim Laden');
    }
  }

  private uebernehme(det: SaleDetail): void {
    const s = det.sale;
    this.d.set(det);
    this.kunde.set(det.customer);
    this.passiv.set(det.passiv);
    this.preise.set(det.preise);
    this.f = {
      customerId: s.customerId,
      bezeichnung: s.bezeichnung,
      verantwortlichId: s.verantwortlichId,
      art: s.art as SaleArt,
      bestelltAm: s.bestelltAm,
      termin: s.termin,
      rabattProzent: s.rabattProzent,
      teich: s.teich,
      bemerkung: s.bemerkung,
      be: structuredClone(s.be),
      li: structuredClone(s.li),
    };
    this.zahlungsart = s.zahlungsart;
    this.erhalten = null;
    this.dirty.set(false);
    this.rev.update((x) => x + 1);
  }

  // ---------- Zustände ----------
  protected gesperrt(): boolean {
    const s = this.d()?.sale;
    return !!s && (s.storniert || !!s.bezahltAm);
  }
  protected bestellungOffen(): boolean {
    const s = this.d()?.sale;
    return !s || (!s.storniert && !s.geliefertAm && !s.bezahltAm);
  }
  protected lieferungOffen(): boolean {
    const s = this.d()?.sale;
    return !!s && !s.storniert && !s.geliefertAm && !s.bezahltAm;
  }
  protected zahlungOffen(): boolean {
    const s = this.d()?.sale;
    return !s || (!s.storniert && !s.bezahltAm);
  }
  protected gratisArt(): boolean {
    return (SALE_GRATIS as readonly string[]).includes(this.f.art);
  }
  protected rabatt(): number {
    return Number(String(this.f.rabattProzent ?? 0).replace(',', '.')) || 0;
  }
  protected darfLoeschen(): boolean {
    const s = this.d()?.sale;
    return !!s && (this.data.isAdmin() || (!s.geliefertAm && !s.bezahltAm));
  }

  protected beFehler(): ProductKey[] {
    this.rev();
    return check(this.f.be, this.f.li).bestellungFehler;
  }
  protected liFehler(): ProductKey[] {
    this.rev();
    if (linesEmpty(this.f.li)) return [];
    const r = check(this.f.be, this.f.li).lieferungFehler;
    return r;
  }
  protected betrag() {
    this.rev();
    const p = this.preise() ?? this.data.settings();
    const lines = linesEmpty(this.f.li) ? geschaetzteLines(this.f.be, p) : this.f.li;
    if (!p) return { listenwert: 0, betrag: 0, perProduct: { saiFil: 0, saiGan: 0, forFil: 0, forGan: 0 } };
    return saleBetrag(lines, this.f.art, this.rabatt(), this.kunde()?.kategorie ?? 'Zahlkunde', p);
  }
  protected betragFuer(k: ProductKey): number {
    return (this.betrag().perProduct as Record<string, number>)[k] ?? 0;
  }
  protected passivAktuell(): number {
    this.rev();
    return passivFische(linesEmpty(this.f.li) ? this.f.be : this.f.li, this.preise());
  }

  // ---------- Eingaben ----------
  protected wert(bereich: Bereich, key: ProductKey, feld: Feld): string {
    const v = this.f[bereich][key][feld];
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
    this.f[bereich] = { ...this.f[bereich], [key]: { ...this.f[bereich][key], [feld]: n } };
    el.value = this.wert(bereich, key, feld);
    this.geaendert();
  }

  protected geaendert(): void {
    this.dirty.set(true);
    this.rev.update((x) => x + 1);
  }

  protected artSetzen(a: SaleArt): void {
    this.f.art = a;
    this.f.rabattProzent = SALE_RABATT_STANDARD[a];
    this.geaendert();
  }

  protected async kundeWaehlen(c: Customer): Promise<void> {
    this.kunde.set(c);
    this.f.customerId = c.id;
    this.f.bezeichnung = null;
    this.geaendert();
    const jahr = Number((this.d()?.sale.geliefertAm ?? this.f.bestelltAm).slice(0, 4));
    try {
      const sid = this.d()?.sale.id;
      this.passiv.set(await this.api.get<PassivInfo>(`/api/customers/${c.id}/passiv?jahr=${jahr}${sid ? '&saleId=' + sid : ''}`));
    } catch {
      this.passiv.set(null);
    }
  }

  protected kundeEntfernen(): void {
    this.kunde.set(null);
    this.passiv.set(null);
    this.f.customerId = null;
    this.geaendert();
  }

  protected bestellungUebernehmen(): void {
    const li = emptyLines();
    for (const p of PRODUCTS) {
      const b = this.f.be[p.key];
      const w = (this.preise() ?? this.data.settings())?.[p.priceKey]?.gewichtKg ?? 0;
      li[p.key] = { stk: b.stk ?? (b.kg && w ? Math.max(1, Math.round(b.kg / w)) : null), kg: null };
    }
    this.f.li = li;
    this.geaendert();
    this.toast.show('Stückzahlen übernommen. Bitte die gewogenen kg erfassen.');
  }

  // ---------- Speichern ----------
  private body(): Record<string, unknown> {
    return { ...this.f, rabattProzent: this.rabatt() };
  }

  protected async anlegen(): Promise<void> {
    if (!this.f.customerId && !this.f.bezeichnung?.trim()) return this.toast.fehler('Bitte einen Kunden wählen oder eine Bezeichnung angeben.');
    if (linesEmpty(this.f.be) && linesEmpty(this.f.li)) return this.toast.fehler('Bitte die bestellten Mengen erfassen.');
    this.busy.set(true);
    try {
      const det = await this.api.post<SaleDetail>('/api/sales', this.body());
      this.toast.ok('Bestellung gespeichert.');
      await this.router.navigate(['/app/verkauf', det.sale.id], { replaceUrl: true });
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    } finally {
      this.busy.set(false);
    }
  }

  protected async speichern(): Promise<boolean> {
    const det = this.d();
    if (!det) return false;
    this.busy.set(true);
    try {
      const s = det.sale;
      const body: Record<string, unknown> = { version: s.version, verantwortlichId: this.f.verantwortlichId, bemerkung: this.f.bemerkung };
      if (!s.bezahltAm) Object.assign(body, { art: this.f.art, rabattProzent: this.rabatt(), teich: this.f.teich, termin: this.f.termin });
      if (this.bestellungOffen()) Object.assign(body, { customerId: this.f.customerId, bezeichnung: this.f.bezeichnung, bestelltAm: this.f.bestelltAm, be: this.f.be });
      if (this.lieferungOffen()) body['li'] = this.f.li;
      this.uebernehme(await this.api.put<SaleDetail>(`/api/sales/${s.id}`, body));
      this.toast.ok('Gespeichert.');
      return true;
    } catch (e) {
      await this.fehler(e);
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected verwerfen(): void {
    const det = this.d();
    if (det) this.uebernehme(det);
  }

  protected async geliefert(): Promise<void> {
    if (linesEmpty(this.f.li)) return this.toast.fehler('Bitte zuerst die gelieferten Mengen erfassen.');
    if (this.liFehler().length) return this.toast.fehler('Bei bestellten Sorten bitte Stück und kg der Lieferung erfassen.');
    if (this.dirty() && !(await this.speichern())) return;
    await this.aktion('geliefert', { datum: this.lieferdatum });
  }

  protected async bezahlt(): Promise<void> {
    if (!this.zahlungsart) return this.toast.fehler('Bitte die Zahlungsart wählen.');
    if (this.dirty() && !(await this.speichern())) return;
    await this.aktion('bezahlt', { zahlungsart: this.zahlungsart, betragErhalten: this.erhalten || null, datum: this.zahldatum });
  }

  protected async aktion(aktion: string, extra: Record<string, unknown> = {}): Promise<void> {
    const det = this.d();
    if (!det) return;
    if (aktion === 'stornieren' && !confirm('Bestellung stornieren?')) return;
    this.busy.set(true);
    try {
      this.uebernehme(await this.api.post<SaleDetail>(`/api/sales/${det.sale.id}/status`, { aktion, version: det.sale.version, ...extra }));
    } catch (e) {
      await this.fehler(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected async loeschen(): Promise<void> {
    const det = this.d();
    if (!det || !confirm('Bestellung endgültig löschen?')) return;
    try {
      await this.api.delete(`/api/sales/${det.sale.id}`);
      this.toast.ok('Gelöscht.');
      await this.router.navigate(['/app/verkauf']);
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }

  private async fehler(e: unknown): Promise<void> {
    this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    if (e instanceof ApiError && e.status === 409 && this.d()) {
      this.uebernehme(await this.api.get<SaleDetail>(`/api/sales/${this.d()!.sale.id}`));
    }
  }
}
