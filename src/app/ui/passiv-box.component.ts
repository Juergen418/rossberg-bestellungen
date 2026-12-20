import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { pruefePassiv, type PassivStatus } from '../../../shared/passiv';

/** Zeigt bei einer Bestellung, ob die Person Passivmitglied ist und ob die Passivfische gedeckt sind. */
@Component({
  selector: 'app-passiv-box',
  imports: [RouterLink],
  template: `
    @if (status(); as s) {
      @let p = pruefung()!;
      @if (p.stufe !== 'keine' || zeigeImmer()) {
        <div class="hinweis passiv" [class.fehler]="p.stufe === 'fehler'" [class.ok]="p.stufe === 'ok'">
          <div class="row">
            <strong>{{ titel() }}</strong>
            <span class="spacer"></span>
            @if (s.bezuege.length) {
              <button type="button" class="link small" (click)="offen = !offen">{{ offen ? 'Bezüge ausblenden' : 'Bezüge anzeigen' }}</button>
            }
            <a class="small" routerLink="/app/passiv" [queryParams]="{ jahr: s.jahr }">Passivliste</a>
          </div>
          <div class="small">{{ p.text }}</div>
          @if (offen) {
            <ul class="small">
              @for (b of s.bezuege; track $index) {
                <li>{{ b.quelle }}: {{ b.fische }} Forellen{{ b.geliefert ? '' : ' (bestellt)' }}</li>
              }
            </ul>
          }
        </div>
      }
    }
  `,
  styles: `
    .passiv .row { gap: .5rem; }
    ul { margin: .25rem 0 0; padding-left: 1.2rem; }
    .link { background: none; border: 0; color: var(--gruen); padding: 0; min-height: 0; font-weight: 600; text-decoration: underline; }
    .link:hover { background: none; }
  `,
})
export class PassivBoxComponent {
  status = input<PassivStatus | null | undefined>(null);
  /** Passivfische der gerade bearbeiteten Bestellung (Forellen). */
  fische = input(0);
  /** Auch anzeigen, wenn die Person kein Passivmitglied ist und keine Passivfische bestellt. */
  zeigeImmer = input(false);
  protected offen = false;

  protected pruefung = computed(() => {
    const s = this.status();
    return s ? pruefePassiv(s, this.fische()) : null;
  });
  protected titel = computed(() => {
    const p = this.pruefung();
    if (!p) return '';
    if (p.stufe === 'fehler') return 'Passivbezug prüfen';
    if (p.stufe === 'warnung') return 'Passivbeitrag offen';
    if (p.stufe === 'ok') return 'Passivmitglied';
    return 'Kein Passivmitglied';
  });
}
