import { computed, inject, Injectable, signal } from '@angular/core';
import { ApiService } from './api.service';
import type { Betreuer, Bootstrap, Season, SeasonInfo } from './types';

const KEY = 'rossberg.saison';

/** Grunddaten (angemeldetes Mitglied, Betreuer, Saisons) und gewählte Saison. */
@Injectable({ providedIn: 'root' })
export class DataService {
  private api = inject(ApiService);

  readonly boot = signal<Bootstrap | null>(null);
  readonly seasonId = signal<number | null>(null);
  readonly seasonInfo = signal<SeasonInfo | null>(null);

  readonly me = computed(() => this.boot()?.me ?? null);
  readonly isAdmin = computed(() => this.me()?.role === 'admin');
  readonly betreuer = computed(() => this.boot()?.betreuer ?? []);
  readonly aktiveBetreuer = computed(() => this.betreuer().filter((b) => b.aktiv));
  readonly seasons = computed(() => this.boot()?.seasons ?? []);
  readonly season = computed<Season | null>(() => this.seasons().find((s) => s.id === this.seasonId()) ?? null);
  readonly settings = computed(() => this.seasonInfo()?.settings ?? null);
  /** Ältere Saisons sind nur zum Anschauen. */
  readonly nurLesen = computed(() => !!this.season() && !this.season()!.aktiv);

  private loading: Promise<void> | null = null;

  ensure(): Promise<void> {
    if (this.boot()) return Promise.resolve();
    if (!this.loading) this.loading = this.reload().finally(() => (this.loading = null));
    return this.loading;
  }

  async reload(): Promise<void> {
    const b = await this.api.get<Bootstrap>('/api/bootstrap');
    this.boot.set(b);
    let id = this.seasonId();
    if (id === null) {
      const stored = Number(this.storage()?.getItem(KEY));
      id = b.seasons.some((s) => s.id === stored) ? stored : null;
    }
    if (id === null || !b.seasons.some((s) => s.id === id)) id = b.seasons.find((s) => s.aktiv)?.id ?? b.seasons[0]?.id ?? null;
    await this.selectSeason(id);
  }

  async selectSeason(id: number | null): Promise<void> {
    this.seasonId.set(id);
    if (id !== null) this.storage()?.setItem(KEY, String(id));
    this.seasonInfo.set(id === null ? null : await this.api.get<SeasonInfo>(`/api/seasons/${id}`));
  }

  async reloadSeasonInfo(): Promise<void> {
    const id = this.seasonId();
    if (id !== null) this.seasonInfo.set(await this.api.get<SeasonInfo>(`/api/seasons/${id}`));
  }

  betreuerName(id: number | null | undefined): string {
    if (id === null || id === undefined) return '';
    return this.betreuer().find((b: Betreuer) => b.id === id)?.name ?? '';
  }

  clear(): void {
    this.boot.set(null);
    this.seasonInfo.set(null);
  }

  private storage(): Storage | null {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }
}
