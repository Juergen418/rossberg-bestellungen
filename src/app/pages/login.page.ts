import { Component, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { DataService } from '../core/data.service';

@Component({
  selector: 'app-login',
  imports: [FormsModule],
  template: `
    <div class="wrap">
      <img src="/logo.png" alt="Fischzucht im Rossberg" class="logo" />
      <form class="card stack" (ngSubmit)="vergessen() ? senden() : anmelden()">
        <h1>{{ vergessen() ? 'Passwort vergessen' : 'Anmelden' }}</h1>
        <p class="muted small">Für Mitglieder der Fischzucht. Kundinnen und Kunden bestellen über <a href="/bestellen">das Bestellformular</a>.</p>
        <label class="feld">E-Mail<input type="email" name="email" [(ngModel)]="email" autocomplete="username" required /></label>
        @if (!vergessen()) {
          <label class="feld">Passwort<input type="password" name="passwort" [(ngModel)]="passwort" autocomplete="current-password" required /></label>
        }
        @if (fehler()) {
          <div class="hinweis fehler">{{ fehler() }}</div>
        }
        @if (info()) {
          <div class="hinweis ok">{{ info() }}</div>
        }
        <button type="submit" [disabled]="busy()">{{ vergessen() ? 'Link zum Zurücksetzen senden' : 'Anmelden' }}</button>
        <button type="button" class="sekundaer" (click)="vergessen.set(!vergessen()); fehler.set(null); info.set(null)">
          {{ vergessen() ? 'Zurück zur Anmeldung' : 'Passwort vergessen?' }}
        </button>
      </form>
    </div>
  `,
  styles: `
    .wrap { max-width: 420px; margin: 0 auto; padding: 2rem 1rem; display: flex; flex-direction: column; gap: 1.25rem; }
    .logo { max-width: 100%; height: auto; }
  `,
})
export class LoginPage {
  private auth = inject(AuthService);
  private data = inject(DataService);
  private router = inject(Router);
  ziel = input<string>();
  email = '';
  passwort = '';
  busy = signal(false);
  fehler = signal<string | null>(null);
  info = signal<string | null>(null);
  vergessen = signal(false);

  async anmelden(): Promise<void> {
    this.fehler.set(null);
    this.busy.set(true);
    try {
      await this.auth.login(this.email, this.passwort);
      this.data.clear();
      await this.router.navigateByUrl(this.ziel() || '/app/bestellungen');
    } catch (e) {
      this.fehler.set(this.auth.text(e));
    } finally {
      this.busy.set(false);
    }
  }

  async senden(): Promise<void> {
    this.fehler.set(null);
    this.busy.set(true);
    try {
      await this.auth.passwortVergessen(this.email);
      this.info.set('Falls die Adresse bekannt ist, kommt in Kürze eine E-Mail mit einem Link.');
    } catch (e) {
      this.fehler.set(this.auth.text(e));
    } finally {
      this.busy.set(false);
    }
  }
}
