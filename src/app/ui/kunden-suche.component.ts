import { Component, computed, inject, input, output, signal } from '@angular/core';
import { normKey } from '../../../shared/logic';
import { ApiService } from '../core/api.service';
import type { Customer } from '../core/types';

let cache: Promise<Customer[]> | null = null;

/** Suchfeld für Kunden (Name, Vorname, Ort, Nummer, E-Mail) mit Vorschlagsliste. */
@Component({
  selector: 'app-kunden-suche',
  template: `
    <div class="suche">
      <input
        type="search"
        [placeholder]="platzhalter()"
        [value]="text()"
        (input)="tippen($any($event.target).value)"
        (focus)="offen.set(true)"
        (blur)="schliessenSpaeter()"
        (keydown.enter)="$event.preventDefault(); waehle(treffer()[0])"
        [disabled]="disabled()"
        autocomplete="off"
        aria-label="Kunde suchen"
      />
      @if (offen() && text().trim().length >= 2) {
        <ul class="vorschlaege card">
          @for (c of treffer(); track c.id) {
            <li><button type="button" (mousedown)="waehle(c)">
              <strong>{{ c.name }} {{ c.vorname }}</strong>
              <span class="muted small">{{ c.plz }} {{ c.ort }} · Nr. {{ c.kundennummer }} · {{ c.kategorie }}{{ c.archiviert ? ' · archiviert' : '' }}</span>
            </button></li>
          } @empty {
            <li class="muted small leer">Kein Kunde gefunden. Unter «Kunden» neu erfassen.</li>
          }
        </ul>
      }
    </div>
  `,
  styles: `
    .suche { position: relative; }
    .vorschlaege { position: absolute; left: 0; right: 0; top: calc(100% + 4px); z-index: 40; list-style: none; margin: 0; padding: .25rem; max-height: 320px; overflow: auto; }
    .vorschlaege button { width: 100%; background: none; border: 0; color: var(--text); display: flex; flex-direction: column; align-items: flex-start; gap: 0; padding: .45rem .5rem; min-height: 0; font-weight: 400; text-align: left; }
    .vorschlaege button:hover { background: var(--gruen-hell); }
    .leer { padding: .5rem; }
  `,
})
export class KundenSucheComponent {
  private api = inject(ApiService);
  platzhalter = input('Kunde suchen (Name, Ort, Nr.)');
  disabled = input(false);
  gewaehlt = output<Customer>();

  protected text = signal('');
  protected offen = signal(false);
  private kunden = signal<Customer[]>([]);

  constructor() {
    void this.laden();
  }

  /** Nach dem Anlegen neuer Kunden den Zwischenspeicher leeren. */
  static neuLaden(): void {
    cache = null;
  }

  private async laden(): Promise<void> {
    if (!cache) cache = this.api.get<Customer[]>('/api/customers').catch((e) => ((cache = null), Promise.reject(e)));
    this.kunden.set(await cache);
  }

  protected treffer = computed(() => {
    const t = this.text().trim().toLowerCase();
    if (t.length < 2) return [];
    const teile = t.split(/\s+/).map((x) => normKey(x)).filter(Boolean);
    return this.kunden()
      .filter((c) => {
        const hay = normKey(`${c.name} ${c.vorname} ${c.ort ?? ''} ${c.kundennummer} ${c.email ?? ''} ${c.plz ?? ''}`);
        return teile.every((x) => hay.includes(x));
      })
      .sort((a, b) => Number(a.archiviert) - Number(b.archiviert) || a.name.localeCompare(b.name))
      .slice(0, 12);
  });

  protected tippen(v: string): void {
    this.text.set(v);
    this.offen.set(true);
  }

  protected waehle(c: Customer | undefined): void {
    if (!c) return;
    this.gewaehlt.emit(c);
    this.text.set('');
    this.offen.set(false);
  }

  protected schliessenSpaeter(): void {
    setTimeout(() => this.offen.set(false), 150);
  }
}
