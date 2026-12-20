import type { Lines, ProductKey, ProductSettings, Report } from '../../../shared/logic';
import type { Mitgliedschaft, PassivStatus, SaleStatus } from '../../../shared/passiv';

export type { Mitgliedschaft, PassivStatus, SaleStatus };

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
  passiv: PassivInfo | null;
}

export interface PassivInfo {
  status: PassivStatus;
  mitgliedschaften: Mitgliedschaft[];
}

export interface Sale {
  id: number;
  customerId: number | null;
  bezeichnung: string | null;
  verantwortlichId: number | null;
  art: string;
  bestelltAm: string;
  termin: string | null;
  be: Lines;
  li: Lines;
  geliefertAm: string | null;
  teich: string | null;
  rabattProzent: number;
  preise: ProductSettings | null;
  betrag: number | null;
  bezahltAm: string | null;
  zahlungsart: string | null;
  betragErhalten: number | null;
  storniert: boolean;
  bemerkung: string | null;
  version: number;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  updatedBy: string | null;
  status: SaleStatus;
  passivFische: number;
  kg: number;
}

export interface SaleRow extends Sale {
  kunde: { name: string; vorname: string; ort: string | null; kategorie: string; kundennummer: number } | null;
}

export interface SaleDetail {
  sale: Sale;
  customer: Customer | null;
  preise: ProductSettings;
  passiv: PassivInfo | null;
}

export interface JahresUebersicht {
  jahr: number;
  anzahl: number;
  offenBestellt: number;
  offenZahlung: number;
  umsatzBezahlt: number;
  erhalten: number;
  umsatzOffen: number;
  passivFische: number;
  kgProdukt: Record<ProductKey, number>;
  verkaufKg: number;
  osternKg: number;
  totalKg: number;
  grenzeKg: number;
}

export interface PassivMitglied {
  customer: Customer;
  mitgliedschaften: Mitgliedschaft[];
  status: PassivStatus;
}

export interface PassivListeAntwort {
  jahr: number;
  jahre: number[];
  mitglieder: PassivMitglied[];
  ohneMitgliedschaft: { customer: Customer; status: PassivStatus }[];
}

export type DublettenPerson = Customer & { nOrders: number; nSales: number; nMemberships: number };

export interface DublettenGruppe {
  stufe: 'sicher' | 'wahrscheinlich' | 'moeglich';
  grund: string;
  personen: DublettenPerson[];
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
