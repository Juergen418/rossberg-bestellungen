import { Component, inject, OnInit } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { AuthService } from './core/auth.service';
import { ToastService } from './core/toast.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: `
    <router-outlet />
    <div class="toasts" aria-live="polite">
      @for (t of toast.toasts(); track t.id) {
        <div class="toast" [class]="t.art" (click)="toast.dismiss(t.id)">{{ t.text }}</div>
      }
    </div>
  `,
  styles: `
    .toasts { position: fixed; left: 50%; bottom: 1rem; transform: translateX(-50%); display: flex; flex-direction: column; gap: .5rem; z-index: 1000; width: min(92vw, 420px); }
    .toast { background: #26302a; color: #fff; padding: .7rem 1rem; border-radius: 10px; box-shadow: 0 4px 16px rgba(0,0,0,.2); font-size: .92rem; cursor: pointer; }
    .toast.ok { background: var(--gruen-dunkel); }
    .toast.fehler { background: var(--rot); }
  `,
})
export class App implements OnInit {
  protected toast = inject(ToastService);
  private auth = inject(AuthService);
  private router = inject(Router);

  ngOnInit(): void {
    if (this.auth.pending()) void this.router.navigate(['/passwort']);
    const f = this.auth.callbackFehler();
    if (f) this.toast.fehler(f);
  }
}
