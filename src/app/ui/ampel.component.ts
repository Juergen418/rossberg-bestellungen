import { Component, input } from '@angular/core';

/** Ampel wie im Excel: grün = abgeschlossen und korrekt, rot = abgeschlossen mit Fehler, leer = offen. */
@Component({
  selector: 'app-ampel',
  template: `<span class="dot" [class]="klasse()" [title]="titel()"></span>`,
  styles: `
    :host { display: inline-flex; }
    .dot { width: 12px; height: 12px; border-radius: 50%; display: inline-block; border: 2px solid transparent; }
    .gruen { background: #1f9d5c; }
    .rot { background: var(--rot); }
    .leer { border-color: #b7c0ba; }
    .offen { background: transparent; }
  `,
})
export class AmpelComponent {
  status = input.required<number>();
  bereich = input<string>('');
  klasse = () => (this.status() === 2 ? 'gruen' : this.status() === 3 ? 'rot' : this.status() === 1 ? 'leer' : 'offen');
  titel = () =>
    `${this.bereich()}: ` +
    (this.status() === 2 ? 'abgeschlossen, korrekt' : this.status() === 3 ? 'abgeschlossen, bitte prüfen' : this.status() === 1 ? 'abgeschlossen, leer' : 'offen');
}
