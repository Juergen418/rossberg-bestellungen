import { DecimalPipe } from '@angular/common';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiError, ApiService } from '../core/api.service';

interface Info {
  offen: boolean;
  saison: string | null;
  liefertage: string[];
  produkte: { key: string; label: string; preisProKg: number; gewichtKg: number }[];
}

/** Öffentliches Bestellformular für Kundinnen und Kunden (ohne Login). */
@Component({
  selector: 'app-bestellen',
  imports: [FormsModule, DecimalPipe],
  template: `
    <div class="wrap">
      <header>
        <img src="/logo.png" alt="Fischzucht im Rossberg" width="324" height="36" />
      </header>

      @if (laden()) {
        <p class="muted">Formular wird geladen …</p>
      } @else if (gesendet()) {
        <section class="card stack ok">
          <h1>Vielen Dank!</h1>
          <p>Die Bestellung ist bei uns eingegangen. Eine Bestätigung ist unterwegs an <strong>{{ f.email }}</strong>.</p>
          <p class="muted">Falls keine E-Mail ankommt, bitte den Spam-Ordner prüfen.</p>
          <button class="sekundaer" (click)="neu()">Weitere Bestellung erfassen</button>
        </section>
      } @else if (!info()?.offen) {
        <section class="card stack">
          <h1>Osterbestellung</h1>
          <p>Bestellungen über das Formular sind zurzeit leider nicht möglich. Bitte direkt bei der Betreuerin oder dem Betreuer bestellen.</p>
        </section>
      } @else {
        <form class="stack" (ngSubmit)="senden()" #form="ngForm" novalidate>
          <section class="card stack">
            <h1>Osterbestellung {{ jahr() }}</h1>
            <p class="muted">
              Frische Saiblinge und Forellen aus der Fischzucht im Rossberg. Bitte pro Sorte entweder die Stückzahl oder das gewünschte Gewicht angeben.
              Der genaue Preis ergibt sich aus dem Gewicht bei der Lieferung.
            </p>
          </section>

          <section class="card stack">
            <h2>1. Fische</h2>
            @for (p of info()!.produkte; track p.key) {
              <div class="produkt" [class.gewaehlt]="hatMenge(p.key)">
                <div class="name">
                  <strong>{{ p.label }}</strong>
                  <span class="muted small">CHF {{ p.preisProKg | number: '1.2-2' }} pro kg, ca. {{ p.gewichtKg * 1000 | number: '1.0-0' }} g pro Stück</span>
                </div>
                <div class="eingabe">
                  <input
                    type="text"
                    [attr.inputmode]="f.produkte[p.key].einheit === 'kg' ? 'decimal' : 'numeric'"
                    [name]="'menge-' + p.key"
                    [(ngModel)]="f.produkte[p.key].menge"
                    placeholder="0"
                    [attr.aria-label]="'Menge ' + p.label"
                  />
                  <div class="segment">
                    <button type="button" [class.aktiv]="f.produkte[p.key].einheit === 'stk'" (click)="f.produkte[p.key].einheit = 'stk'">Stück</button>
                    <button type="button" [class.aktiv]="f.produkte[p.key].einheit === 'kg'" (click)="f.produkte[p.key].einheit = 'kg'">kg</button>
                  </div>
                </div>
              </div>
            }
          </section>

          <section class="card stack">
            <h2>2. Liefertag</h2>
            <div class="segment gross">
              @for (t of info()!.liefertage; track t) {
                <button type="button" [class.aktiv]="f.liefertag === t" (click)="f.liefertag = t">{{ t }}</button>
              }
            </div>
          </section>

          <section class="card stack">
            <h2>3. Kontakt</h2>
            <div class="grid2">
              <label class="feld">Vorname *<input type="text" name="vorname" [(ngModel)]="f.vorname" autocomplete="given-name" required /></label>
              <label class="feld">Name *<input type="text" name="name" [(ngModel)]="f.name" autocomplete="family-name" required /></label>
            </div>
            <label class="feld">Strasse und Nr. *<input type="text" name="strasse" [(ngModel)]="f.strasse" autocomplete="street-address" required /></label>
            <div class="plzort">
              <label class="feld">PLZ *<input type="text" inputmode="numeric" name="plz" [(ngModel)]="f.plz" autocomplete="postal-code" required /></label>
              <label class="feld">Ort *<input type="text" name="ort" [(ngModel)]="f.ort" autocomplete="address-level2" required /></label>
            </div>
            <div class="grid2">
              <label class="feld">E-Mail *<input type="email" name="email" [(ngModel)]="f.email" autocomplete="email" required /></label>
              <label class="feld">Telefon<input type="tel" name="telefon" [(ngModel)]="f.telefon" autocomplete="tel" /></label>
            </div>
            <label class="feld">Bemerkung<textarea name="bemerkung" [(ngModel)]="f.bemerkung" maxlength="1000" placeholder="z.B. Wünsche zur Verpackung"></textarea></label>
            <!-- Feld für Bots, für Menschen unsichtbar -->
            <div class="hp" aria-hidden="true">
              <label>Webseite<input type="text" name="website" [(ngModel)]="f.website" tabindex="-1" autocomplete="off" /></label>
            </div>
            <label class="checkbox">
              <input type="checkbox" name="datenschutz" [(ngModel)]="f.datenschutz" />
              <span class="small">Ich bin einverstanden, dass meine Angaben für die Abwicklung der Bestellung gespeichert und verwendet werden.</span>
            </label>
          </section>

          @if (fehler()) {
            <div class="hinweis fehler">{{ fehler() }}</div>
          }
          <button type="submit" class="senden" [disabled]="sendet()">{{ sendet() ? 'Wird gesendet …' : 'Bestellung absenden' }}</button>
        </form>
      }
      <footer class="muted small">Fischzucht im Rossberg</footer>
    </div>
  `,
  styles: `
    .wrap { max-width: 640px; margin: 0 auto; padding: 1rem; display: flex; flex-direction: column; gap: 1rem; }
    header { padding: .5rem 0; }
    header img { max-width: 100%; height: auto; }
    .produkt { display: flex; gap: .75rem; align-items: center; justify-content: space-between; padding: .6rem; border: 1px solid var(--linie); border-radius: 8px; }
    .produkt.gewaehlt { border-color: var(--gruen); background: var(--gruen-hell); }
    .produkt .name { display: flex; flex-direction: column; }
    .eingabe { display: flex; gap: .4rem; align-items: center; }
    .eingabe input { width: 5.5rem; text-align: right; }
    .eingabe .segment { flex-shrink: 0; }
    .segment.gross { width: 100%; max-width: 360px; }
    .segment.gross button { flex: 1; min-height: 44px; }
    .plzort { display: grid; grid-template-columns: 7rem 1fr; gap: .75rem; }
    .hp { position: absolute; left: -10000px; width: 1px; height: 1px; overflow: hidden; }
    .senden { min-height: 50px; font-size: 1.05rem; }
    .ok { border-color: #bfe0cc; }
    footer { text-align: center; padding: 1rem 0; }
    @media (max-width: 480px) {
      .produkt { flex-direction: column; align-items: stretch; }
      .eingabe { justify-content: space-between; }
      .eingabe input { flex: 1; width: auto; min-width: 0; }
    }
  `,
})
export class BestellenPage implements OnInit {
  private api = inject(ApiService);
  info = signal<Info | null>(null);
  laden = signal(true);
  sendet = signal(false);
  gesendet = signal(false);
  fehler = signal<string | null>(null);
  private gestartet = Date.now();

  f = this.leer();

  async ngOnInit(): Promise<void> {
    try {
      this.info.set(await this.api.get<Info>('/api/public/info'));
    } catch {
      this.info.set({ offen: false, saison: null, liefertage: [], produkte: [] });
    } finally {
      this.laden.set(false);
    }
  }

  jahr(): string {
    return this.info()?.saison?.match(/\d{4}/)?.[0] ?? '';
  }

  hatMenge(key: string): boolean {
    const m = this.f.produkte[key]?.menge;
    return !!m && Number(String(m).replace(',', '.')) > 0;
  }

  private leer() {
    return {
      vorname: '',
      name: '',
      strasse: '',
      plz: '',
      ort: '',
      email: '',
      telefon: '',
      bemerkung: '',
      liefertag: 'Donnerstag',
      datenschutz: false,
      website: '',
      produkte: {
        saiFil: { menge: '', einheit: 'stk' },
        saiGan: { menge: '', einheit: 'stk' },
        forFil: { menge: '', einheit: 'stk' },
        forGan: { menge: '', einheit: 'stk' },
      } as Record<string, { menge: string; einheit: 'stk' | 'kg' }>,
    };
  }

  neu(): void {
    this.f = this.leer();
    this.gestartet = Date.now();
    this.gesendet.set(false);
  }

  private pruefen(): string | null {
    const f = this.f;
    if (!Object.keys(f.produkte).some((k) => this.hatMenge(k))) return 'Bitte mindestens eine Fischsorte mit Menge angeben.';
    for (const [k, p] of Object.entries(f.produkte)) {
      if (!this.hatMenge(k)) continue;
      const n = Number(String(p.menge).replace(',', '.'));
      if (!Number.isFinite(n) || n < 0) return 'Bitte bei den Mengen nur Zahlen eingeben.';
      if (p.einheit === 'stk' && !Number.isInteger(n)) return 'Bei Stück bitte ganze Zahlen eingeben, oder auf kg umstellen.';
    }
    if (!f.vorname.trim() || !f.name.trim()) return 'Bitte Vorname und Name angeben.';
    if (!f.strasse.trim() || !f.plz.trim() || !f.ort.trim()) return 'Bitte die vollständige Adresse angeben.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.trim())) return 'Bitte eine gültige E-Mail-Adresse angeben.';
    if (!f.datenschutz) return 'Bitte das Einverständnis zur Datenverwendung bestätigen.';
    return null;
  }

  async senden(): Promise<void> {
    const fehler = this.pruefen();
    this.fehler.set(fehler);
    if (fehler) return;
    this.sendet.set(true);
    try {
      await this.api.post('/api/public/bestellung', { ...this.f, email: this.f.email.trim(), gestartet: this.gestartet });
      this.gesendet.set(true);
      window.scrollTo({ top: 0 });
    } catch (e) {
      this.fehler.set(e instanceof ApiError && e.status === 429 ? 'Zu viele Anfragen. Bitte einen Moment warten und nochmals versuchen.' : e instanceof Error ? e.message : 'Fehler beim Senden');
    } finally {
      this.sendet.set(false);
    }
  }
}
