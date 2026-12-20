import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ANREDEN, GESCHLECHTER, KATEGORIEN } from '../../../shared/logic';
import { ApiService } from '../core/api.service';
import { DataService } from '../core/data.service';
import { ToastService } from '../core/toast.service';
import type { Customer, Mitgliedschaft, Sale } from '../core/types';
import { SALE_STATUS_TEXT } from '../../../shared/passiv';
import { linesEmpty } from '../../../shared/logic';
import { datumCh, mengenText } from './verkauf.page';
import { DecimalPipe } from '@angular/common';
import { KundenSucheComponent } from '../ui/kunden-suche.component';

interface Historie {
  saison: string;
  orderId: number;
  beStatus: number;
  liStatus: number;
  hatBestellung: boolean;
  hatLieferung: boolean;
}

@Component({
  selector: 'app-kunde',
  imports: [FormsModule, RouterLink, DecimalPipe],
  template: `
    <div class="seite stack schmal">
      <div class="row">
        <a routerLink="/app/kunden" class="small">‹ Kunden</a>
      </div>
      <form class="card stack" (ngSubmit)="speichern()">
        <h1>{{ neu() ? 'Neuer Kunde' : k.vorname + ' ' + k.name }}</h1>
        @if (!neu()) {
          <div class="muted small">Kundennummer {{ k.kundennummer }}{{ k.quelle === 'web' ? ' · über das Webformular erfasst' : '' }}</div>
        }
        <div class="grid2">
          <label class="feld">Vorname<input type="text" name="vorname" [(ngModel)]="k.vorname" /></label>
          <label class="feld">Name *<input type="text" name="name" [(ngModel)]="k.name" required /></label>
        </div>
        <label class="feld">Strasse<input type="text" name="strasse" [(ngModel)]="k.strasse" /></label>
        <div class="plzort">
          <label class="feld">PLZ<input type="text" name="plz" [(ngModel)]="k.plz" /></label>
          <label class="feld">Ort<input type="text" name="ort" [(ngModel)]="k.ort" /></label>
        </div>
        <div class="grid2">
          <label class="feld">Telefon<input type="tel" name="telefon" [(ngModel)]="k.telefon" /></label>
          <label class="feld">E-Mail<input type="email" name="email" [(ngModel)]="k.email" /></label>
        </div>
        <div class="grid2">
          <label class="feld">
            Kategorie
            <select name="kategorie" [(ngModel)]="k.kategorie">
              @for (x of kategorien; track x) {
                <option [value]="x">{{ x }}</option>
              }
            </select>
          </label>
          <label class="feld">
            Betreuer
            <select name="betreuer" [(ngModel)]="k.betreuerId">
              <option [ngValue]="null">–</option>
              @for (b of data.aktiveBetreuer(); track b.id) {
                <option [ngValue]="b.id">{{ b.name }}</option>
              }
            </select>
          </label>
        </div>
        <div class="grid2">
          <label class="feld">
            Geschlecht
            <select name="geschlecht" [(ngModel)]="k.geschlecht">
              <option [ngValue]="null">–</option>
              @for (x of geschlechter; track x) {
                <option [value]="x">{{ x }}</option>
              }
            </select>
          </label>
          <label class="feld">
            Anrede
            <select name="anrede" [(ngModel)]="k.anrede">
              <option [ngValue]="null">–</option>
              @for (x of anreden; track x) {
                <option [value]="x">{{ x }}</option>
              }
            </select>
          </label>
        </div>
        <label class="feld">Notiz<textarea name="notiz" [(ngModel)]="k.notiz"></textarea></label>
        <label class="checkbox"><input type="checkbox" name="archiviert" [(ngModel)]="k.archiviert" />Archiviert (erscheint nicht mehr in neuen Bestellrunden)</label>
        <div class="row">
          <button type="submit" [disabled]="busy()">Speichern</button>
          <a class="btn sekundaer" routerLink="/app/kunden">Abbrechen</a>
        </div>
      </form>

      @if (!neu()) {
        <section class="card stack">
          <div class="row">
            <h2>Passiv- und Gönnermitgliedschaften</h2>
            <span class="spacer"></span>
            <a class="small" routerLink="/app/passiv">Passivliste</a>
          </div>
          @if (mitgliedschaften().length) {
            <table class="daten">
              <tbody>
                @for (m of mitgliedschaften(); track m.id) {
                  <tr>
                    <td>{{ m.jahr }}</td>
                    <td>{{ m.art }}{{ m.gekuendigt ? ' (gekündigt)' : '' }}</td>
                    <td class="zahl">{{ m.beitrag === null ? '' : 'CHF ' + (m.beitrag | number: '1.0-0') }}</td>
                    <td><span class="badge" [class.gruen]="m.bezahlt" [class.gelb]="!m.bezahlt">{{ m.bezahlt ? 'bezahlt' : 'offen' }}</span></td>
                    <td class="muted small">Anspruch {{ m.anspruchFische }} Forellen</td>
                  </tr>
                }
              </tbody>
            </table>
          } @else {
            <p class="muted small">Keine Mitgliedschaft erfasst.</p>
          }
        </section>

        <section class="card stack">
          <div class="row">
            <h2>Verkauf</h2>
            <span class="spacer"></span>
            <a class="btn sekundaer klein" routerLink="/app/verkauf/neu" [queryParams]="{ kunde: k.id }">Neue Bestellung</a>
          </div>
          @if (verkaeufe().length) {
            <table class="daten">
              <tbody>
                @for (v of verkaeufe(); track v.id) {
                  <tr>
                    <td class="nowrap"><a [routerLink]="['/app/verkauf', v.id]">{{ datum(v.geliefertAm ?? v.bestelltAm) }}</a></td>
                    <td class="small">{{ menge(v) }}</td>
                    <td>{{ v.art }}</td>
                    <td class="zahl">{{ v.betrag === null ? '' : (v.betrag | number: '1.2-2') }}</td>
                    <td class="small">{{ statusText[v.status] }}</td>
                  </tr>
                }
              </tbody>
            </table>
          } @else {
            <p class="muted small">Noch keine Bestellungen ausserhalb von Ostern.</p>
          }
        </section>
      }

      @if (historie().length) {
        <section class="card stack">
          <h2>Osterbestellungen</h2>
          <table class="daten">
            <tbody>
              @for (h of historie(); track h.orderId) {
                <tr>
                  <td>{{ h.saison }}</td>
                  <td>{{ h.hatBestellung ? 'bestellt' : 'keine Bestellung' }}{{ h.hatLieferung ? ', geliefert' : '' }}</td>
                </tr>
              }
            </tbody>
          </table>
        </section>
      }
    </div>
  `,
  styles: `
    .schmal { max-width: 760px; }
    .plzort { display: grid; grid-template-columns: 8rem 1fr; gap: .75rem; }
  `,
})
export class KundePage {
  private api = inject(ApiService);
  protected data = inject(DataService);
  private toast = inject(ToastService);
  private router = inject(Router);
  id = input<string>();
  protected kategorien = KATEGORIEN;
  protected anreden = ANREDEN;
  protected geschlechter = GESCHLECHTER;
  protected neu = signal(true);
  protected busy = signal(false);
  protected historie = signal<Historie[]>([]);
  protected mitgliedschaften = signal<Mitgliedschaft[]>([]);
  protected verkaeufe = signal<Sale[]>([]);
  protected statusText = SALE_STATUS_TEXT;
  protected datum = datumCh;
  protected menge(v: Sale): string {
    return mengenText(linesEmpty(v.li) ? v.be : v.li);
  }
  protected k: Partial<Customer> & { name: string; vorname: string } = this.leer();

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.laden(id));
    });
  }

  private leer() {
    return { name: '', vorname: '', kategorie: 'Zahlkunde', betreuerId: this.data.me()?.betreuerId ?? null, archiviert: false, strasse: null, plz: null, ort: null, telefon: null, email: null, geschlecht: null, anrede: null, notiz: null };
  }

  private async laden(id: string | undefined): Promise<void> {
    if (!id || id === 'neu') {
      this.neu.set(true);
      this.k = this.leer();
      this.historie.set([]);
      this.mitgliedschaften.set([]);
      this.verkaeufe.set([]);
      return;
    }
    this.neu.set(false);
    try {
      const r = await this.api.get<{ customer: Customer; history: Historie[]; mitgliedschaften: Mitgliedschaft[]; verkaeufe: Sale[] }>(`/api/customers/${id}`);
      this.k = { ...r.customer };
      this.historie.set(r.history);
      this.mitgliedschaften.set(r.mitgliedschaften ?? []);
      this.verkaeufe.set(r.verkaeufe ?? []);
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }

  async speichern(): Promise<void> {
    if (!this.k.name?.trim()) return this.toast.fehler('Bitte einen Namen angeben.');
    this.busy.set(true);
    try {
      if (this.neu()) {
        const c = await this.api.post<Customer>('/api/customers', this.k);
        KundenSucheComponent.neuLaden();
        this.toast.ok(`Kunde ${c.kundennummer} angelegt.`);
        await this.router.navigate(['/app/kunden', c.id]);
      } else {
        this.k = { ...(await this.api.put<Customer>(`/api/customers/${this.k.id}`, this.k)) };
        this.toast.ok('Gespeichert.');
      }
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    } finally {
      this.busy.set(false);
    }
  }
}
