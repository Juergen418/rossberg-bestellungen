-- Passivmitglieder und Supersponsoren pro Jahr sowie ganzjährige Bestellungen (Verkauf)

-- Mitgliedschaft pro Kunde, Jahr und Art. Passivmitglieder haben Anspruch auf Forellen (4 ganz oder 8 Filets).
CREATE TABLE memberships (
  id SERIAL PRIMARY KEY,
  customer_id INT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  jahr INT NOT NULL CHECK (jahr BETWEEN 2000 AND 2100),
  art TEXT NOT NULL CHECK (art IN ('Passiv', 'Supersponsor')),
  beitrag NUMERIC(10, 2),
  bezahlt BOOLEAN NOT NULL DEFAULT FALSE,
  bezahlt_am DATE,
  -- Anspruch in Forellen (ganze Fische); ein Filet zählt als halbe Forelle
  anspruch_fische NUMERIC(5, 1) NOT NULL DEFAULT 4,
  -- Gekündigt auf Ende dieses Jahres: wird nicht ins nächste Jahr übernommen
  gekuendigt BOOLEAN NOT NULL DEFAULT FALSE,
  bemerkung TEXT,
  quelle TEXT NOT NULL DEFAULT 'manuell',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT,
  UNIQUE (customer_id, jahr, art)
);
CREATE INDEX memberships_jahr_idx ON memberships (jahr);

-- Ganzjährige Bestellungen ausserhalb der Osterrunde: bestellt, geliefert, bezahlt
CREATE TABLE sales (
  id SERIAL PRIMARY KEY,
  customer_id INT REFERENCES customers(id) ON DELETE SET NULL,
  -- Für interne Bezüge ohne Kunde (z. B. Räuchern)
  bezeichnung TEXT,
  verantwortlich_id INT REFERENCES betreuer(id) ON DELETE SET NULL,
  art TEXT NOT NULL DEFAULT 'Verkauf'
    CHECK (art IN ('Verkauf', 'Eigenbedarf', 'Freifisch', 'Helfer', 'Intern', 'Geschenk')),
  bestellt_am DATE NOT NULL DEFAULT CURRENT_DATE,
  termin DATE,
  be JSONB NOT NULL DEFAULT '{}'::jsonb,
  li JSONB NOT NULL DEFAULT '{}'::jsonb,
  geliefert_am DATE,
  teich TEXT,
  rabatt_prozent NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (rabatt_prozent BETWEEN 0 AND 100),
  -- Preise (CHF/kg) zum Zeitpunkt der Lieferung, damit spätere Preisänderungen alte Verkäufe nicht verändern
  preise JSONB,
  betrag NUMERIC(10, 2),
  bezahlt_am DATE,
  zahlungsart TEXT CHECK (zahlungsart IN ('Bar', 'TWINT', 'Überweisung', 'Rechnung')),
  betrag_erhalten NUMERIC(10, 2),
  storniert BOOLEAN NOT NULL DEFAULT FALSE,
  bemerkung TEXT,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT,
  CHECK (customer_id IS NOT NULL OR bezeichnung IS NOT NULL)
);
CREATE INDEX sales_customer_idx ON sales (customer_id);
CREATE INDEX sales_bestellt_idx ON sales (bestellt_am);
CREATE INDEX sales_verantwortlich_idx ON sales (verantwortlich_id);

-- Paare, die im Dublettenabgleich als «keine Dublette» markiert wurden
CREATE TABLE dubletten_ignoriert (
  a INT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  b INT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT,
  PRIMARY KEY (a, b),
  CHECK (a < b)
);
