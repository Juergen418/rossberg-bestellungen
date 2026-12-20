import { Routes } from '@angular/router';
import { adminGuard, authGuard } from './core/guards';

export const routes: Routes = [
  { path: 'bestellen', title: 'Osterbestellung', loadComponent: () => import('./pages/bestellen.page').then((m) => m.BestellenPage) },
  { path: 'login', title: 'Anmelden', loadComponent: () => import('./pages/login.page').then((m) => m.LoginPage) },
  { path: 'passwort', title: 'Passwort festlegen', loadComponent: () => import('./pages/passwort.page').then((m) => m.PasswortPage) },
  {
    path: 'app',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/shell.component').then((m) => m.ShellComponent),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'bestellungen' },
      { path: 'bestellungen', title: 'Bestellungen', loadComponent: () => import('./pages/bestellungen.page').then((m) => m.BestellungenPage) },
      { path: 'bestellungen/:id', title: 'Bestellung', loadComponent: () => import('./pages/bestellungen.page').then((m) => m.BestellungenPage) },
      { path: 'liste', title: 'Bestellliste', loadComponent: () => import('./pages/bestellliste.page').then((m) => m.BestelllistePage) },
      { path: 'auswertung', title: 'Auswertung', loadComponent: () => import('./pages/auswertung.page').then((m) => m.AuswertungPage) },
      { path: 'kunden', title: 'Kunden', loadComponent: () => import('./pages/kunden.page').then((m) => m.KundenPage) },
      { path: 'kunden/:id', title: 'Kunde', loadComponent: () => import('./pages/kunde.page').then((m) => m.KundePage) },
      { path: 'verkauf', title: 'Verkauf', loadComponent: () => import('./pages/verkauf.page').then((m) => m.VerkaufPage) },
      { path: 'verkauf/:id', title: 'Bestellung Verkauf', loadComponent: () => import('./pages/verkauf-detail.page').then((m) => m.VerkaufDetailPage) },
      { path: 'passiv', title: 'Passivmitglieder', loadComponent: () => import('./pages/passiv.page').then((m) => m.PassivPage) },
      {
        path: 'admin',
        canActivate: [adminGuard],
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'mitglieder' },
          { path: 'mitglieder', title: 'Mitglieder', loadComponent: () => import('./pages/mitglieder.page').then((m) => m.MitgliederPage) },
          { path: 'saison', title: 'Saison und Preise', loadComponent: () => import('./pages/saison.page').then((m) => m.SaisonPage) },
          { path: 'import', title: 'Import', loadComponent: () => import('./pages/import.page').then((m) => m.ImportPage) },
          { path: 'dubletten', title: 'Dublettenabgleich', loadComponent: () => import('./pages/dubletten.page').then((m) => m.DublettenPage) },
        ],
      },
    ],
  },
  { path: '', pathMatch: 'full', redirectTo: 'app' },
  { path: '**', redirectTo: 'app' },
];
