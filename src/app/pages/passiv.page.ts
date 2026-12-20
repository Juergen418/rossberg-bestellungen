import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MITGLIED_ARTEN, STANDARD_BEITRAG, type MitgliedArt } from '../../../shared/passiv';
import { ApiService } from '../core/api.service';
import { DataService } from '../core/data.service';
import { ToastService } from '../core/toast.service';
import type { Customer, Mitgliedschaft, PassivListeAntwort, PassivMitglied } from '../core/types';
import { KundenSucheComponent } from '../ui/kunden-suche.component';

type Filter = 'alle' | 'unbezahlt' | 'nichtBezogen' | 'teilweise' | 'vollstaendig' | 'ueber' | 'gekuendigt';

/** Passivmitglieder und Supersponsoren pro Jahr: Beitrag, bezahlt, Anspruch und Bezüge. */
@Component({
  selector: 'app-passiv',
  imports: [FormsModule, RouterLink, DecimalPipe, KundenSucheComponent],
  template: `
    <div class="seite stack">
      <div class="row">
        <h1>Passivmitglieder</h1>
        <div class="jahr row">
          <button class="sekundaer klein icon" (click)="jahrSetzen(jahr() - 1)" aria-label="Jahr zurück">‹</button>
          <strong>{{ jahr() }}</strong>
          <button class="sekundaer klein icon" (click)="jahrSetzen(jahr() + 1)" aria-label="Jahr vor">›</button>
        </div>
        <span class="spacer"></span>
        <button class="sekundaer klein" (click)="exportieren()">CSV exportieren</button>
        @if (data.isAdmin()) {
          <a class="btn sekundaer klein" routerLink="/app/admin/dubletten">Dubletten</a>
          <a class="btn sekundaer klein" routerLink="/app/admin/import" fragment="passivliste">Passivliste importieren</a>
        }
      </div>

      @if (l(); as liste) {
        <div class="kacheln">
          <div class="card kachel">
            <div class="muted small">Passivmitglieder {{ liste.jahr }}</div>
            <div class="gross">{{ zahlen().passiv }}</div>
            <div class="muted small">Supersponsoren {{ zahlen().ssp }}</div>
          </div>
          <div class="card kachel klickbar" (click)="filter.set('unbezahlt')">
            <div class="muted small">Beiträge bezahlt</div>
            <div class="gross">CHF {{ zahlen().bezahlt | number: '1.0-0' }}</div>
            <div class="muted small" [class.gelb]="zahlen().offenAnzahl">{{ zahlen().offenAnzahl }} offen, CHF {{ zahlen().offen | number: '1.0-0' }}</div>
          </div>
          <div class="card kachel klickbar" (click)="filter.set('nichtBezogen')">
            <div class="muted small">Passivfische</div>
            <div class="gross">{{ zahlen().bezogen | number: '1.0-1' }} <span class="muted small">von {{ zahlen().anspruch | number: '1.0-0' }}</span></div>
            <div class="muted small">{{ zahlen().nichtBezogen }} Mitglieder ohne Bezug</div>
          </div>
          <div class="card kachel" [class.warn]="liste.ohneMitgliedschaft.length">
            <div class="muted small">Passivbezüge ohne Mitgliedschaft</div>
            <div class="gross" [class.rot]="liste.ohneMitgliedschaft.length">{{ liste.ohneMitgliedschaft.length }}</div>
            <div class="muted small">siehe Prüfliste unten</div>
          </div>
        </div>

        @if (data.isAdmin()) {
          <section class="card stack">
            <div class="row">
              <h2>Mitglied erfassen</h2>
              <span class="spacer"></span>
              @if (liste.mitglieder.length) {
                <button class="sekundaer klein" (click)="uebernehmen()">Alle nicht gekündigten ins {{ jahr() + 1 }} übernehmen</button>
              } @else if (liste.jahre.length) {
                <button class="sekundaer klein" (click)="uebernehmenVon(jahr() - 1)">Mitglieder aus {{ jahr() - 1 }} übernehmen</button>
              }
            </div>
            <div class="neu">
              <div class="feld">
                <span class="muted small">Kunde</span>
                @if (neuKunde(); as k) {
                  <div class="row"><strong>{{ k.name }} {{ k.vorname }}</strong><span class="muted small">{{ k.ort }}</span><button class="sekundaer klein" (click)="neuKunde.set(null)">ändern</button></div>
                } @else {
                  <app-kunden-suche (gewaehlt)="neuKunde.set($event)" />
                }
              </div>
              <label class="feld">Art
                <select [(ngModel)]="neuArt" (ngModelChange)="artGewaehlt($event)">
                  @for (a of arten; track a) {
                    <option [value]="a">{{ a }}</option>
                  }
                </select>
              </label>
              <label class="feld">Beitrag CHF<input type="text" inputmode="decimal" [(ngModel)]="neuBeitrag" /></label>
              <label class="checkbox"><input type="checkbox" [(ngModel)]="neuBezahlt" />bezahlt</label>
              <button (click)="erfassen()" [disabled]="!neuKunde()">Erfassen</button>
            </div>
          </section>
        }

        <div class="card row filter">
          <input type="search" placeholder="Suchen (Name, Ort)" [ngModel]="suche()" (ngModelChange)="suche.set($event)" />
          <select [ngModel]="filter()" (ngModelChange)="filter.set($event)" aria-label="Filter">
            <option value="alle">Alle</option>
            <option value="unbezahlt">Beitrag nicht bezahlt</option>
            <option value="nichtBezogen">Noch nichts bezogen</option>
            <option value="teilweise">Teilweise bezogen</option>
            <option value="vollstaendig">Vollständig bezogen</option>
            <option value="ueber">Mehr bezogen als Anspruch</option>
            <option value="gekuendigt">Gekündigt</option>
          </select>
          <select [ngModel]="art()" (ngModelChange)="art.set($event)" aria-label="Art">
            <option value="alle">Passiv und Supersponsor</option>
            @for (a of arten; track a) {
              <option [value]="a">{{ a }}</option>
            }
          </select>
          <select [ngModel]="betreuer()" (ngModelChange)="betreuer.set($event)" aria-label="Betreuer">
            <option value="alle">Alle Betreuer</option>
            @for (b of data.betreuer(); track b.id) {
              <option [value]="'' + b.id">{{ b.name }}</option>
            }
          </select>
        </div>

        <div class="card tabelle-scroll">
          <table class="daten">
            <thead>
              <tr><th>Name</th><th>Betreuer</th><th>Art</th><th class="zahl">Beitrag</th><th>Bezahlt</th><th class="zahl">Anspruch</th><th class="zahl">Bezogen</th><th class="zahl">Offen</th><th></th></tr>
            </thead>
            <tbody>
              @for (m of gefiltert(); track m.customer.id) {
                @for (ms of m.mitgliedschaften; track ms.id; let erste = $first) {
                  <tr [class.folge]="!erste">
                    <td>
                      @if (erste) {
                        <a [routerLink]="['/app/kunden', m.customer.id]">{{ m.customer.name }} {{ m.customer.vorname }}</a>
                        <div class="muted small">{{ m.customer.plz }} {{ m.customer.ort }}</div>
                      }
                    </td>
                    <td>{{ erste ? data.betreuerName(m.customer.betreuerId) : '' }}</td>
                    <td>
                      {{ ms.art }}
                      @if (ms.gekuendigt) {
                        <span class="badge">gekündigt</span>
                      }
                    </td>
                    <td class="zahl">{{ ms.beitrag === null ? '' : (ms.beitrag | number: '1.0-0') }}</td>
                    <td>
                      @if (data.isAdmin()) {
                        <label class="checkbox small"><input type="checkbox" [checked]="ms.bezahlt" (change)="bezahltSetzen(ms, $any($event.target).checked)" />{{ ms.bezahltAm ? datum(ms.bezahltAm) : '' }}</label>
                      } @else {
                        <span class="badge" [class.gruen]="ms.bezahlt" [class.gelb]="!ms.bezahlt">{{ ms.bezahlt ? 'bezahlt' : 'offen' }}</span>
                      }
                    </td>
                    @if (erste) {
                      <td class="zahl">{{ m.status.anspruch }}</td>
                      <td class="zahl" [title]="bezugText(m)">{{ m.status.bezogen }}{{ m.status.reserviert ? ' + ' + m.status.reserviert : '' }}</td>
                      <td class="zahl" [class.rot]="m.status.bezogen + m.status.reserviert > m.status.anspruch">{{ m.status.offen }}</td>
                    } @else {
                      <td></td><td></td><td></td>
                    }
                    <td class="nowrap">
                      @if (data.isAdmin()) {
                        <button class="sekundaer klein" (click)="kuendigen(ms)" [title]="ms.gekuendigt ? 'Kündigung zurücknehmen' : 'Auf Ende Jahr gekündigt'">{{ ms.gekuendigt ? 'Kündigung zurück' : 'Kündigung' }}</button>
                        <button class="gefahr klein" (click)="entfernen(m, ms)" title="Mitgliedschaft für dieses Jahr löschen">✕</button>
                      }
                    </td>
                  </tr>
                }
              } @empty {
                <tr><td colspan="9" class="muted">Keine Mitglieder für {{ jahr() }}.{{ data.isAdmin() ? ' Mitglieder aus dem Vorjahr übernehmen oder die Passivliste importieren.' : '' }}</td></tr>
              }
            </tbody>
          </table>
        </div>
        <div class="muted small">{{ gefiltert().length }} Personen · Anspruch: 4 Forellen ganz oder 8 Filets (ein Filet zählt als halbe Forelle). «+» = bestellt, noch nicht geliefert.</div>

        <section class="card stack">
          <h2>Prüfliste: Passivfische ohne Mitgliedschaft {{ jahr() }}</h2>
          @if (liste.ohneMitgliedschaft.length) {
            <p class="small muted">Diese Personen haben {{ jahr() }} Passivfische bestellt oder erhalten, sind aber nicht als Passivmitglied erfasst.</p>
            <table class="daten">
              <tbody>
                @for (o of liste.ohneMitgliedschaft; track o.customer.id) {
                  <tr>
                    <td><a [routerLink]="['/app/kunden', o.customer.id]">{{ o.customer.name }} {{ o.customer.vorname }}</a> <span class="muted small">{{ o.customer.ort }}</span></td>
                    <td class="small">
                      @for (b of o.status.bezuege; track $index) {
                        <div>
                          @if (b.saleId) {
                            <a [routerLink]="['/app/verkauf', b.saleId]">{{ b.quelle }}</a>
                          } @else if (b.orderId) {
                            <a [routerLink]="['/app/bestellungen', b.orderId]">{{ b.quelle }}</a>
                          } @else {
                            {{ b.quelle }}
                          }
                          : {{ b.fische }} Forellen{{ b.geliefert ? '' : ' (bestellt)' }}
                        </div>
                      }
                    </td>
                    <td class="nowrap">
                      @if (data.isAdmin()) {
                        <button class="sekundaer klein" (click)="alsMitglied(o.customer)">Als Passivmitglied erfassen</button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          } @else {
            <p class="small muted">Keine. Alle Passivbezüge {{ jahr() }} sind durch eine Mitgliedschaft gedeckt.</p>
          }
        </section>
      }
    </div>
  `,
  styles: `
    .jahr { gap: .35rem; }
    .jahr strong { min-width: 3rem; text-align: center; }
    .kacheln { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: .75rem; }
    .kachel { display: flex; flex-direction: column; gap: .2rem; padding: .8rem 1rem; }
    .kachel.warn { border-color: #f2b8b8; }
    .klickbar { cursor: pointer; }
    .gross { font-size: 1.35rem; font-weight: 700; font-variant-numeric: tabular-nums; }
    .rot { color: var(--rot); }
    .gelb { color: #8a5d00; }
    .neu { display: grid; grid-template-columns: 2fr 1fr 1fr auto auto; gap: .75rem; align-items: end; }
    @media (max-width: 760px) { .neu { grid-template-columns: 1fr 1fr; } }
    .feld { display: flex; flex-direction: column; gap: .25rem; font-size: .85rem; color: var(--text-2); }
    .filter input[type=search] { flex: 2; min-width: 180px; }
    .filter select { flex: 1; width: auto; min-width: 150px; }
    tr.folge td { border-top: 0; padding-top: 0; }
    td.rot { font-weight: 700; }
  `,
})
export class PassivPage {
  private api = inject(ApiService);
  protected data = inject(DataService);
  private toast = inject(ToastService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  protected arten = MITGLIED_ARTEN;
  protected standardBeitrag = STANDARD_BEITRAG;
  protected jahr = signal(Number(this.route.snapshot.queryParamMap.get('jahr')) || new Date().getFullYear());
  protected l = signal<PassivListeAntwort | null>(null);
  protected suche = signal('');
  protected filter = signal<Filter>('alle');
  protected art = signal('alle');
  protected betreuer = signal('alle');

  protected neuKunde = signal<Customer | null>(null);
  protected neuArt: MitgliedArt = 'Passiv';
  protected neuBeitrag: string | number = 70;
  protected neuBezahlt = false;

  protected zahlen = computed(() => {
    const ms = (this.l()?.mitglieder ?? []).flatMap((m) => m.mitgliedschaften);
    const mit = this.l()?.mitglieder ?? [];
    return {
      passiv: ms.filter((m) => m.art === 'Passiv').length,
      ssp: ms.filter((m) => m.art === 'Supersponsor').length,
      bezahlt: ms.filter((m) => m.bezahlt).reduce((s, m) => s + (m.beitrag ?? 0), 0),
      offen: ms.filter((m) => !m.bezahlt).reduce((s, m) => s + (m.beitrag ?? 0), 0),
      offenAnzahl: ms.filter((m) => !m.bezahlt).length,
      anspruch: mit.reduce((s, m) => s + m.status.anspruch, 0),
      bezogen: mit.reduce((s, m) => s + m.status.bezogen, 0),
      nichtBezogen: mit.filter((m) => m.status.anspruch > 0 && m.status.bezogen + m.status.reserviert === 0).length,
    };
  });

  protected gefiltert = computed(() => {
    const t = this.suche().trim().toLowerCase();
    const f = this.filter();
    const a = this.art();
    const b = this.betreuer();
    return (this.l()?.mitglieder ?? []).filter((m) => {
      const s = m.status;
      const total = s.bezogen + s.reserviert;
      const passt =
        f === 'alle' ||
        (f === 'unbezahlt' && m.mitgliedschaften.some((x) => !x.bezahlt)) ||
        (f === 'nichtBezogen' && s.anspruch > 0 && total === 0) ||
        (f === 'teilweise' && total > 0 && total < s.anspruch) ||
        (f === 'vollstaendig' && s.anspruch > 0 && total >= s.anspruch) ||
        (f === 'ueber' && total > s.anspruch) ||
        (f === 'gekuendigt' && m.mitgliedschaften.some((x) => x.gekuendigt));
      return (
        passt &&
        (a === 'alle' || m.mitgliedschaften.some((x) => x.art === a)) &&
        (b === 'alle' || m.customer.betreuerId === Number(b)) &&
        (!t || `${m.customer.name} ${m.customer.vorname} ${m.customer.ort ?? ''}`.toLowerCase().includes(t))
      );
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
      this.l.set(await this.api.get<PassivListeAntwort>(`/api/passiv?jahr=${j}`));
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler beim Laden');
    }
  }

  protected jahrSetzen(j: number): void {
    this.jahr.set(j);
    void this.router.navigate([], { queryParams: { jahr: j }, replaceUrl: true });
  }

  protected datum(d: string): string {
    const [y, m, t] = d.split('-');
    return `${t}.${m}.${y.slice(2)}`;
  }

  protected bezugText(m: PassivMitglied): string {
    return m.status.bezuege.map((b) => `${b.quelle}: ${b.fische}${b.geliefert ? '' : ' (bestellt)'}`).join('\n') || 'keine Bezüge';
  }

  protected async bezahltSetzen(ms: Mitgliedschaft, bezahlt: boolean): Promise<void> {
    try {
      await this.api.put(`/api/passiv/${ms.id}`, { bezahlt });
      await this.laden(this.jahr());
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }

  protected async kuendigen(ms: Mitgliedschaft): Promise<void> {
    try {
      await this.api.put(`/api/passiv/${ms.id}`, { gekuendigt: !ms.gekuendigt });
      await this.laden(this.jahr());
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }

  protected async entfernen(m: PassivMitglied, ms: Mitgliedschaft): Promise<void> {
    if (!confirm(`${ms.art} ${ms.jahr} von ${m.customer.vorname} ${m.customer.name} löschen?`)) return;
    try {
      await this.api.delete(`/api/passiv/${ms.id}`);
      await this.laden(this.jahr());
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }

  protected artGewaehlt(a: MitgliedArt): void {
    this.neuBeitrag = STANDARD_BEITRAG[a];
  }

  protected async erfassen(): Promise<void> {
    const k = this.neuKunde();
    if (!k) return;
    try {
      await this.api.post('/api/passiv', { customerId: k.id, jahr: this.jahr(), art: this.neuArt, beitrag: this.neuBeitrag, bezahlt: this.neuBezahlt });
      this.toast.ok(`${k.vorname} ${k.name} erfasst.`);
      this.neuKunde.set(null);
      this.neuBezahlt = false;
      await this.laden(this.jahr());
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }

  protected async alsMitglied(c: Customer): Promise<void> {
    try {
      await this.api.post('/api/passiv', { customerId: c.id, jahr: this.jahr(), art: 'Passiv' });
      this.toast.ok(`${c.vorname} ${c.name} als Passivmitglied ${this.jahr()} erfasst (Beitrag offen).`);
      await this.laden(this.jahr());
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }

  protected async uebernehmen(): Promise<void> {
    await this.uebernehmeJahr(this.jahr(), this.jahr() + 1);
  }
  protected async uebernehmenVon(von: number): Promise<void> {
    await this.uebernehmeJahr(von, this.jahr());
  }
  private async uebernehmeJahr(von: number, nach: number): Promise<void> {
    if (!confirm(`Alle nicht gekündigten Mitglieder ${von} für ${nach} übernehmen (Beitrag offen)?`)) return;
    try {
      const r = await this.api.post<{ uebernommen: number }>('/api/passiv/uebernehmen', { vonJahr: von, nachJahr: nach });
      this.toast.ok(`${r.uebernommen} Mitgliedschaften für ${nach} erfasst.`);
      if (nach !== this.jahr()) this.jahrSetzen(nach);
      else await this.laden(nach);
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }

  protected exportieren(): void {
    const l = this.l();
    if (!l) return;
    const zeilen = [['Name', 'Vorname', 'Strasse', 'PLZ', 'Ort', 'E-Mail', 'Telefon', 'Betreuer', 'Art', 'Beitrag', 'Bezahlt', 'Bezahlt am', 'Gekündigt', 'Anspruch', 'Bezogen', 'Bestellt', 'Offen']];
    for (const m of this.gefiltert()) {
      for (const ms of m.mitgliedschaften) {
        const c = m.customer;
        zeilen.push([c.name, c.vorname, c.strasse ?? '', c.plz ?? '', c.ort ?? '', c.email ?? '', c.telefon ?? '', this.data.betreuerName(c.betreuerId), ms.art, String(ms.beitrag ?? ''), ms.bezahlt ? 'ja' : 'nein', ms.bezahltAm ?? '', ms.gekuendigt ? 'ja' : '', String(m.status.anspruch), String(m.status.bezogen), String(m.status.reserviert), String(m.status.offen)]);
      }
    }
    const csv = '\uFEFF' + zeilen.map((z) => z.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `Passivmitglieder_${l.jahr}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
}
