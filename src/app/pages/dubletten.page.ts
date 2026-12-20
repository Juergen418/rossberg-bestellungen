import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { DataService } from '../core/data.service';
import { ToastService } from '../core/toast.service';
import type { DublettenGruppe, DublettenPerson } from '../core/types';
import { KundenSucheComponent } from '../ui/kunden-suche.component';

const STUFE: Record<DublettenGruppe['stufe'], string> = { sicher: 'sehr wahrscheinlich', wahrscheinlich: 'wahrscheinlich', moeglich: 'möglich' };

/** Admin: Dubletten im Kundenstamm finden und zusammenführen. */
@Component({
  selector: 'app-dubletten',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="seite stack schmal">
      <div class="row">
        <h1>Dublettenabgleich</h1>
        <span class="spacer"></span>
        <button class="sekundaer klein" (click)="laden()" [disabled]="busy()">Neu prüfen</button>
      </div>
      <p class="muted small">
        Gefunden werden gleiche E-Mail-Adressen, gleiche Namen (auch mit Umlauten, Spitznamen wie Vreni/Verena oder kleinen Tippfehlern) und vertauschte
        Namen und Vornamen. Beim Zusammenführen bleibt der gewählte Kunde bestehen. Bestellungen, Verkäufe und Mitgliedschaften des anderen werden
        übernommen, fehlende Angaben ergänzt, dann wird er gelöscht.
      </p>
      <div class="card row filter">
        <select [ngModel]="stufe()" (ngModelChange)="stufe.set($event)" aria-label="Stufe">
          <option value="alle">Alle Treffer</option>
          <option value="sicher">Sehr wahrscheinlich</option>
          <option value="wahrscheinlich">Wahrscheinlich</option>
          <option value="moeglich">Möglich</option>
        </select>
        <span class="muted small">{{ gefiltert().length }} Gruppen</span>
      </div>

      @for (g of gefiltert(); track gruppeKey(g)) {
        <section class="card stack">
          <div class="row">
            <span class="badge" [class.rot]="g.stufe === 'sicher'" [class.gelb]="g.stufe === 'wahrscheinlich'">{{ stufeText[g.stufe] }}</span>
            <span class="small">{{ g.grund }}</span>
            <span class="spacer"></span>
            <button class="sekundaer klein" (click)="ignorieren(g)" [disabled]="busy()">Keine Dublette</button>
          </div>
          <table class="daten">
            <thead>
              <tr><th>Behalten</th><th>Name</th><th>Adresse</th><th>Kontakt</th><th>Kategorie</th><th class="zahl">Best.</th><th class="zahl">Verk.</th><th class="zahl">Mitgl.</th></tr>
            </thead>
            <tbody>
              @for (p of g.personen; track p.id) {
                <tr>
                  <td><input type="radio" [name]="'g' + gruppeKey(g)" [checked]="behalten(g) === p.id" (change)="waehle(g, p.id)" /></td>
                  <td><a [routerLink]="['/app/kunden', p.id]">{{ p.name }} {{ p.vorname }}</a><div class="muted small">Nr. {{ p.kundennummer }}{{ p.archiviert ? ' · archiviert' : '' }} · {{ p.quelle }}</div></td>
                  <td class="small">{{ p.strasse }}<br />{{ p.plz }} {{ p.ort }}</td>
                  <td class="small">{{ p.email }}<br />{{ p.telefon }}</td>
                  <td class="small">{{ p.kategorie }}<br />{{ data.betreuerName(p.betreuerId) }}</td>
                  <td class="zahl">{{ p.nOrders }}</td>
                  <td class="zahl">{{ p.nSales }}</td>
                  <td class="zahl">{{ p.nMemberships }}</td>
                </tr>
              }
            </tbody>
          </table>
          <div class="row">
            <button class="klein" (click)="zusammenfuehren(g)" [disabled]="busy()">Zusammenführen in «{{ name(g, behalten(g)) }}»</button>
          </div>
        </section>
      } @empty {
        @if (!busy()) {
          <div class="hinweis ok">Keine Dubletten gefunden.</div>
        }
      }
    </div>
  `,
  styles: `
    .schmal { max-width: 1000px; }
    .filter select { width: auto; }
    input[type=radio] { width: 20px; height: 20px; accent-color: var(--gruen); }
  `,
})
export class DublettenPage implements OnInit {
  private api = inject(ApiService);
  protected data = inject(DataService);
  private toast = inject(ToastService);
  protected stufeText = STUFE;
  protected gruppen = signal<DublettenGruppe[]>([]);
  protected stufe = signal('alle');
  protected busy = signal(false);
  protected wahl = signal<Record<string, number>>({});

  protected gefiltert = computed(() => this.gruppen().filter((g) => this.stufe() === 'alle' || g.stufe === this.stufe()));

  ngOnInit(): void {
    void this.laden();
  }

  async laden(): Promise<void> {
    this.busy.set(true);
    try {
      this.gruppen.set(await this.api.get<DublettenGruppe[]>('/api/admin/dubletten'));
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    } finally {
      this.busy.set(false);
    }
  }

  protected waehle(g: DublettenGruppe, id: number): void {
    this.wahl.set({ ...this.wahl(), [this.gruppeKey(g)]: id });
  }

  protected gruppeKey(g: DublettenGruppe): string {
    return g.personen.map((p) => p.id).join('-');
  }

  /** Vorschlag: der Eintrag mit den meisten Daten (Bestellungen, Mitgliedschaften, E-Mail, Adresse). */
  protected behalten(g: DublettenGruppe): number {
    const w = this.wahl()[this.gruppeKey(g)];
    if (w) return w;
    const score = (p: DublettenPerson) => p.nOrders * 3 + p.nSales * 3 + p.nMemberships * 2 + (p.email ? 1 : 0) + (p.strasse ? 1 : 0) + (p.archiviert ? -5 : 0) - p.kundennummer / 1e6;
    return [...g.personen].sort((a, b) => score(b) - score(a))[0].id;
  }

  protected name(g: DublettenGruppe, id: number): string {
    const p = g.personen.find((x) => x.id === id);
    return p ? `${p.name} ${p.vorname} (Nr. ${p.kundennummer})` : '';
  }

  async zusammenfuehren(g: DublettenGruppe): Promise<void> {
    const keep = this.behalten(g);
    const andere = g.personen.filter((p) => p.id !== keep);
    if (!confirm(`${andere.map((p) => `${p.name} ${p.vorname} (Nr. ${p.kundennummer})`).join(', ')} in ${this.name(g, keep)} zusammenführen und danach löschen?`)) return;
    this.busy.set(true);
    try {
      for (const p of andere) await this.api.post('/api/admin/dubletten/zusammenfuehren', { behalten: keep, entfernen: p.id });
      KundenSucheComponent.neuLaden();
      this.toast.ok('Zusammengeführt.');
      this.busy.set(false);
      await this.laden();
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
      this.busy.set(false);
      await this.laden();
    }
  }

  async ignorieren(g: DublettenGruppe): Promise<void> {
    this.busy.set(true);
    try {
      await this.api.post('/api/admin/dubletten/ignorieren', { ids: g.personen.map((p) => p.id) });
      this.gruppen.update((l) => l.filter((x) => x !== g));
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    } finally {
      this.busy.set(false);
    }
  }
}
