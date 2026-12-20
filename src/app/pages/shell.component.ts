import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { DataService } from '../core/data.service';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, FormsModule],
  template: `
    <header class="kopf no-print">
      <div class="zeile1">
        <a routerLink="/app/bestellungen" class="marke"><img src="/logo.png" alt="Fischzucht im Rossberg" /></a>
        <span class="spacer"></span>
        <select class="saison" [ngModel]="data.seasonId()" (ngModelChange)="data.selectSeason($event)" aria-label="Saison">
          @for (s of data.seasons(); track s.id) {
            <option [ngValue]="s.id">{{ s.name }}{{ s.aktiv ? '' : ' (Archiv)' }}</option>
          }
        </select>
        <button class="sekundaer klein" (click)="abmelden()" [title]="data.me()?.email ?? ''">Abmelden</button>
      </div>
      <nav>
        <a routerLink="/app/bestellungen" routerLinkActive="aktiv">Ostern</a>
        <a routerLink="/app/liste" routerLinkActive="aktiv">Bestellliste</a>
        <a routerLink="/app/auswertung" routerLinkActive="aktiv">Auswertung</a>
        <a routerLink="/app/verkauf" routerLinkActive="aktiv">Verkauf</a>
        <a routerLink="/app/kunden" routerLinkActive="aktiv">Kunden</a>
        <a routerLink="/app/passiv" routerLinkActive="aktiv">Passivmitglieder</a>
        @if (data.isAdmin()) {
          <a routerLink="/app/admin/mitglieder" routerLinkActive="aktiv">Mitglieder</a>
          <a routerLink="/app/admin/saison" routerLinkActive="aktiv">Saison & Preise</a>
          <a routerLink="/app/admin/dubletten" routerLinkActive="aktiv">Dubletten</a>
          <a routerLink="/app/admin/import" routerLinkActive="aktiv">Import</a>
        }
      </nav>
    </header>
    @if (!data.seasons().length) {
      <div class="seite">
        <div class="hinweis">
          Es ist noch keine Saison angelegt.
          @if (data.isAdmin()) {
            Bitte unter <a routerLink="/app/admin/import">Import</a> die Daten aus dem Excel übernehmen oder unter
            <a routerLink="/app/admin/saison">Saison & Preise</a> eine Saison anlegen.
          } @else {
            Bitte einen Admin informieren.
          }
        </div>
      </div>
    } @else if (data.nurLesen()) {
      <div class="archiv no-print">Archiv: {{ data.season()?.name }} ist nur zum Anschauen.</div>
    }
    <main>
      <router-outlet />
    </main>
  `,
  styles: `
    .kopf { background: var(--weiss); border-bottom: 1px solid var(--linie); position: sticky; top: 0; z-index: 50; }
    .zeile1 { display: flex; align-items: center; gap: .5rem; padding: .5rem 1rem; max-width: 1200px; margin: 0 auto; }
    .marke img { height: 26px; width: auto; display: block; }
    .saison { width: auto; min-height: 36px; padding: .3rem .5rem; font-size: .9rem; }
    nav { display: flex; gap: .25rem; overflow-x: auto; padding: 0 1rem; max-width: 1200px; margin: 0 auto; scrollbar-width: none; }
    nav a { padding: .55rem .75rem; text-decoration: none; color: var(--text-2); font-weight: 600; font-size: .92rem; border-bottom: 3px solid transparent; white-space: nowrap; }
    nav a.aktiv { color: var(--gruen); border-bottom-color: var(--gruen); }
    .archiv { background: var(--gelb-hell); text-align: center; padding: .35rem; font-size: .88rem; border-bottom: 1px solid #f0d58a; }
    @media (max-width: 520px) { .marke img { height: 20px; } }
  `,
})
export class ShellComponent {
  protected data = inject(DataService);
  private auth = inject(AuthService);
  private router = inject(Router);

  async abmelden(): Promise<void> {
    await this.auth.logout();
    this.data.clear();
    await this.router.navigate(['/login']);
  }
}
