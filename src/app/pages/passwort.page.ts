import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { DataService } from '../core/data.service';

@Component({
  selector: 'app-passwort',
  imports: [FormsModule],
  template: `
    <div class="wrap">
      <img src="/logo.png" alt="Fischzucht im Rossberg" class="logo" />
      <form class="card stack" (ngSubmit)="speichern()">
        <h1>Passwort festlegen</h1>
        @if (!auth.pending() && !auth.user()) {
          <div class="hinweis">Der Link ist abgelaufen oder wurde schon verwendet. Bitte über «Passwort vergessen» einen neuen anfordern.</div>
        } @else {
          <p class="muted small">Mindestens 10 Zeichen. Danach geht es direkt in die App.</p>
          <label class="feld">Neues Passwort<input type="password" name="p1" [(ngModel)]="p1" autocomplete="new-password" /></label>
          <label class="feld">Wiederholen<input type="password" name="p2" [(ngModel)]="p2" autocomplete="new-password" /></label>
          @if (fehler()) {
            <div class="hinweis fehler">{{ fehler() }}</div>
          }
          <button type="submit" [disabled]="busy()">Speichern</button>
        }
        <a href="/login" class="small">Zur Anmeldung</a>
      </form>
    </div>
  `,
  styles: `
    .wrap { max-width: 420px; margin: 0 auto; padding: 2rem 1rem; display: flex; flex-direction: column; gap: 1.25rem; }
    .logo { max-width: 100%; height: auto; }
  `,
})
export class PasswortPage {
  protected auth = inject(AuthService);
  private data = inject(DataService);
  private router = inject(Router);
  p1 = '';
  p2 = '';
  busy = signal(false);
  fehler = signal<string | null>(null);

  async speichern(): Promise<void> {
    if (this.p1.length < 10) return this.fehler.set('Das Passwort muss mindestens 10 Zeichen haben.');
    if (this.p1 !== this.p2) return this.fehler.set('Die beiden Passwörter stimmen nicht überein.');
    this.busy.set(true);
    this.fehler.set(null);
    try {
      await this.auth.passwortSetzen(this.p1);
      this.data.clear();
      await this.router.navigateByUrl('/app/bestellungen');
    } catch (e) {
      this.fehler.set(this.auth.text(e));
    } finally {
      this.busy.set(false);
    }
  }
}
