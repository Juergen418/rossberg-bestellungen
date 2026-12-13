import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { ApiError } from './api.service';
import { AuthService } from './auth.service';
import { DataService } from './data.service';
import { ToastService } from './toast.service';

export const authGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const data = inject(DataService);
  const router = inject(Router);
  const toast = inject(ToastService);
  if (!auth.user()) return router.createUrlTree(['/login'], { queryParams: { ziel: state.url } });
  try {
    await data.ensure();
    return true;
  } catch (e) {
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
      toast.fehler(e.message);
      await auth.logout();
      return router.createUrlTree(['/login']);
    }
    toast.fehler(e instanceof Error ? e.message : 'Fehler beim Laden');
    return false;
  }
};

export const adminGuard: CanActivateFn = () => {
  const data = inject(DataService);
  return data.isAdmin() ? true : inject(Router).createUrlTree(['/app/bestellungen']);
};
