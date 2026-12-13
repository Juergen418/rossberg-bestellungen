import { Injectable, signal } from '@angular/core';

export interface Toast {
  id: number;
  text: string;
  art: 'ok' | 'fehler' | 'info';
}

@Injectable({ providedIn: 'root' })
export class ToastService {
  readonly toasts = signal<Toast[]>([]);
  private next = 1;

  show(text: string, art: Toast['art'] = 'info', ms = 4000): void {
    const t = { id: this.next++, text, art };
    this.toasts.update((l) => [...l, t]);
    setTimeout(() => this.dismiss(t.id), ms);
  }
  ok(text: string): void {
    this.show(text, 'ok', 2500);
  }
  fehler(text: string): void {
    this.show(text, 'fehler', 6000);
  }
  dismiss(id: number): void {
    this.toasts.update((l) => l.filter((t) => t.id !== id));
  }
}
