import type { Lines, ProductSettings, Report } from '../../../shared/logic';

export interface Me {
  memberId: number;
  email: string;
  name: string;
  role: 'admin' | 'betreuer';
  betreuerId: number | null;
}

export interface Betreuer {
  id: number;
  name: string;
  email: string | null;
  aktiv: boolean;
  sort: number;
}

export interface Season {
  id: number;
  name: string;
  jahr: number;
  aktiv: boolean;
  webformularOffen: boolean;
}

export interface Customer {
  id: number;
  kundennummer: number;
  name: string;
  vorname: string;
  strasse: string | null;
  plz: string | null;
  ort: string | null;
  telefon: string | null;
  email: string | null;
  kategorie: string;
  betreuerId: number | null;
  archiviert: boolean;
  geschlecht: string | null;
  anrede: string | null;
  notiz: string | null;
  quelle: string;
}

export interface Order {
  id: number;
  seasonId: number;
  customerId: number;
  liefertag: string;
  lieferantId: number | null;
  bemerkung: string | null;
  be: Lines;
  li: Lines;
  gratis: boolean;
  beStatus: number;
  liStatus: number;
  webStatus: 'neu' | 'konflikt' | null;
  version: number;
  updatedAt: string;
  updatedBy: string | null;
}

export interface OrderRow {
  order: Order;
  customer: Customer;
}

export interface Submission {
  id: number;
  createdAt: string;
  abgleich: 'email' | 'name' | 'neu';
  status: 'offen' | 'uebernommen' | 'verworfen';
  daten: {
    vorname: string;
    name: string;
    strasse: string;
    plz: string;
    ort: string;
    telefon: string | null;
    email: string;
    liefertag: string;
    bemerkung: string | null;
    mengen: Lines;
    abweichungen: Record<string, { bisher: string | null; neu: string | null }>;
  };
}

export interface OrderDetail {
  order: Order;
  customer: Customer;
  submissions: Submission[];
}

export interface Bootstrap {
  me: Me;
  betreuer: Betreuer[];
  seasons: Season[];
}

export interface SeasonInfo {
  season: Season;
  settings: ProductSettings;
}

export interface ReportResponse {
  settings: ProductSettings;
  report: Report;
}

export interface Member {
  id: number;
  email: string;
  name: string;
  role: 'admin' | 'betreuer';
  betreuerId: number | null;
  aktiv: boolean;
  login: 'vorhanden' | 'fehlt' | 'unbekannt';
  letzteAnmeldung: string | null;
}
