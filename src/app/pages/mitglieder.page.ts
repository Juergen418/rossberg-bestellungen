import { DatePipe } from '@angular/common';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { requestPasswordRecovery } from '@netlify/identity';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { DataService } from '../core/data.service';
import { ToastService } from '../core/toast.service';
import type { Betreuer, Member } from '../core/types';

/** Admin: Mitglieder (Logins mit Rolle) und Betreuer verwalten. */
@Component({
  selector: 'app-mitglieder',
  imports: [FormsModule, DatePipe],
  template: `
    <div class="seite stack">
      <h1>Mitglieder</h1>
      <p class="muted small">
        Mitglieder melden sich mit E-Mail und Passwort an. Beim Erfassen erhält die Person eine E-Mail von Netlify mit einem Link, um ihr Passwort festzulegen.
        Admins verwalten zusätzlich Mitglieder, Saison, Preise und den Import.
      </p>

      <form class="card stack" (ngSubmit)="anlegen()">
        <h2>Neues Mitglied</h2>
        <div class="grid4">
          <label class="feld">Name<input type="text" name="name" [(ngModel)]="neu.name" /></label>
          <label class="feld">E-Mail<input type="email" name="email" [(ngModel)]="neu.email" /></label>
          <label class="feld">
            Rolle
            <select name="role" [(ngModel)]="neu.role">
              <option value="betreuer">Betreuer</option>
              <option value="admin">Admin</option>
            </select>
          </label>
          <label class="feld">
            Ist Betreuer
            <select name="betreuer" [(ngModel)]="neu.betreuerId">
              <option [ngValue]="null">–</option>
              @for (b of data.aktiveBetreuer(); track b.id) {
                <option [ngValue]="b.id">{{ b.name }}</option>
              }
            </select>
          </label>
        </div>
        <div><button type="submit" [disabled]="busy()">Erfassen und Einladung senden</button></div>
      </form>

      <div class="card tabelle-scroll">
        <table class="daten">
          <thead>
            <tr><th>Name</th><th>E-Mail</th><th>Rolle</th><th>Betreuer</th><th>Login</th><th></th></tr>
          </thead>
          <tbody>
            @for (m of mitglieder(); track m.id) {
              <tr [class.inaktiv]="!m.aktiv">
                <td>{{ m.name }}</td>
                <td>{{ m.email }}</td>
                <td>
                  <select [ngModel]="m.role" (ngModelChange)="aendern(m, { role: $event })" [disabled]="m.id === data.me()?.memberId">
                    <option value="betreuer">Betreuer</option>
                    <option value="admin">Admin</option>
                  </select>
                </td>
                <td>
                  <select [ngModel]="m.betreuerId" (ngModelChange)="aendern(m, { betreuerId: $event })">
                    <option [ngValue]="null">–</option>
                    @for (b of data.betreuer(); track b.id) {
                      <option [ngValue]="b.id">{{ b.name }}</option>
                    }
                  </select>
                </td>
                <td class="small nowrap">
                  @if (m.login === 'vorhanden') {
                    {{ m.letzteAnmeldung ? 'zuletzt ' + (m.letzteAnmeldung | date: 'dd.MM.yy') : 'noch nie angemeldet' }}
                  } @else if (m.login === 'fehlt') {
                    <span class="badge rot">kein Login</span>
                  } @else {
                    <span class="muted">?</span>
                  }
                </td>
                <td class="nowrap">
                  <button class="sekundaer klein" (click)="einladen(m.email)">Einladung erneut</button>
                  @if (m.id !== data.me()?.memberId) {
                    <button class="gefahr klein" (click)="loeschen(m)">Entfernen</button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>

      <h1>Betreuer</h1>
      <p class="muted small">Betreuer sind den Kunden zugeordnet und erscheinen bei «Abgeliefert durch». Eine E-Mail-Adresse hier erhält Meldungen zu Webbestellungen ihrer Kunden.</p>
      <div class="card tabelle-scroll">
        <table class="daten">
          <thead>
            <tr><th>Name</th><th>E-Mail für Meldungen</th><th>Aktiv</th><th></th></tr>
          </thead>
          <tbody>
            @for (b of betreuerListe(); track b.id) {
              <tr>
                <td><input type="text" [(ngModel)]="b.name" /></td>
                <td><input type="email" [(ngModel)]="b.email" /></td>
                <td><input type="checkbox" class="cb" [(ngModel)]="b.aktiv" /></td>
                <td><button class="sekundaer klein" (click)="betreuerSpeichern(b)">Speichern</button></td>
              </tr>
            }
            <tr>
              <td><input type="text" placeholder="Neuer Betreuer" [(ngModel)]="neuBetreuer.name" /></td>
              <td><input type="email" placeholder="optional" [(ngModel)]="neuBetreuer.email" /></td>
              <td></td>
              <td><button class="klein" (click)="betreuerAnlegen()">Hinzufügen</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    .grid4 { display: grid; grid-template-columns: 1.2fr 1.5fr 1fr 1fr; gap: .75rem; }
    @media (max-width: 760px) { .grid4 { grid-template-columns: 1fr 1fr; } }
    tr.inaktiv td { color: var(--text-2); }
    td select, td input[type=text], td input[type=email] { min-height: 36px; padding: .3rem .5rem; }
    .cb { width: 20px; height: 20px; accent-color: var(--gruen); }
  `,
})
export class MitgliederPage implements OnInit {
  private api = inject(ApiService);
  protected data = inject(DataService);
  private toast = inject(ToastService);
  private auth = inject(AuthService);
  protected mitglieder = signal<Member[]>([]);
  protected betreuerListe = signal<Betreuer[]>([]);
  protected busy = signal(false);
  protected neu = { name: '', email: '', role: 'betreuer', betreuerId: null as number | null };
  protected neuBetreuer = { name: '', email: '' };

  async ngOnInit(): Promise<void> {
    await this.laden();
  }

  private async laden(): Promise<void> {
    try {
      this.mitglieder.set(await this.api.get<Member[]>('/api/admin/members'));
      this.betreuerListe.set(structuredClone(this.data.betreuer()));
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }

  async anlegen(): Promise<void> {
    if (!this.neu.name.trim() || !this.neu.email.trim()) return this.toast.fehler('Bitte Name und E-Mail angeben.');
    this.busy.set(true);
    try {
      await this.api.post('/api/admin/members', this.neu);
      await this.einladen(this.neu.email.trim().toLowerCase());
      this.neu = { name: '', email: '', role: 'betreuer', betreuerId: null };
      await this.laden();
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    } finally {
      this.busy.set(false);
    }
  }

  async einladen(email: string): Promise<void> {
    try {
      await requestPasswordRecovery(email);
      this.toast.ok(`E-Mail zum Festlegen des Passworts an ${email} gesendet.`);
    } catch (e) {
      this.toast.fehler(this.auth.text(e));
    }
  }

  async aendern(m: Member, aenderung: Partial<Member>): Promise<void> {
    const next = { ...m, ...aenderung };
    try {
      await this.api.put(`/api/admin/members/${m.id}`, next);
      this.mitglieder.update((l) => l.map((x) => (x.id === m.id ? next : x)));
      this.toast.ok('Gespeichert. Gilt sofort.');
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
      await this.laden();
    }
  }

  async loeschen(m: Member): Promise<void> {
    if (!confirm(`${m.name} entfernen? Das Login wird gelöscht.`)) return;
    try {
      await this.api.delete(`/api/admin/members/${m.id}`);
      await this.laden();
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }

  async betreuerSpeichern(b: Betreuer): Promise<void> {
    try {
      await this.api.put(`/api/admin/betreuer/${b.id}`, b);
      await this.data.reload();
      this.betreuerListe.set(structuredClone(this.data.betreuer()));
      this.toast.ok('Gespeichert.');
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }

  async betreuerAnlegen(): Promise<void> {
    if (!this.neuBetreuer.name.trim()) return;
    try {
      await this.api.post('/api/admin/betreuer', this.neuBetreuer);
      this.neuBetreuer = { name: '', email: '' };
      await this.data.reload();
      this.betreuerListe.set(structuredClone(this.data.betreuer()));
    } catch (e) {
      this.toast.fehler(e instanceof Error ? e.message : 'Fehler');
    }
  }
}
