-- Grundschema Osterbestellungen Fischzucht im Rossberg

CREATE TABLE betreuer (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  email TEXT,
  aktiv BOOLEAN NOT NULL DEFAULT TRUE,
  sort INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- App-Benutzer (Login über Netlify Identity, Rolle und Betreuer-Zuordnung hier)
CREATE TABLE members (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'betreuer')),
  betreuer_id INT REFERENCES betreuer(id) ON DELETE SET NULL,
  identity_id TEXT,
  aktiv BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE customers (
  id SERIAL PRIMARY KEY,
  kundennummer INT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  vorname TEXT NOT NULL DEFAULT '',
  strasse TEXT,
  plz TEXT,
  ort TEXT,
  telefon TEXT,
  email TEXT,
  kategorie TEXT NOT NULL DEFAULT 'Zahlkunde'
    CHECK (kategorie IN ('Zahlkunde', 'Passiv', 'Supersponsor', 'Helfer', 'Intern')),
  betreuer_id INT REFERENCES betreuer(id) ON DELETE SET NULL,
  archiviert BOOLEAN NOT NULL DEFAULT FALSE,
  geschlecht TEXT,
  anrede TEXT,
  notiz TEXT,
  quelle TEXT NOT NULL DEFAULT 'manuell',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX customers_email_idx ON customers (lower(email));
CREATE INDEX customers_betreuer_idx ON customers (betreuer_id);

CREATE TABLE seasons (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  jahr INT NOT NULL,
  aktiv BOOLEAN NOT NULL DEFAULT FALSE,
  webformular_offen BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX seasons_one_active ON seasons (aktiv) WHERE aktiv;

-- Preise (CHF/kg) und Durchschnittsgewichte (kg/Stück) pro Saison
CREATE TABLE season_products (
  season_id INT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  product TEXT NOT NULL CHECK (product IN ('saiFil', 'saiGan', 'forFil', 'forGan')),
  preis NUMERIC(10, 2) NOT NULL DEFAULT 0,
  preis_intern NUMERIC(10, 2),
  gewicht_kg NUMERIC(6, 3) NOT NULL DEFAULT 0,
  PRIMARY KEY (season_id, product)
);

CREATE TABLE orders (
  id SERIAL PRIMARY KEY,
  season_id INT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  customer_id INT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  liefertag TEXT NOT NULL DEFAULT 'Donnerstag' CHECK (liefertag IN ('Mittwoch', 'Donnerstag')),
  lieferant_id INT REFERENCES betreuer(id) ON DELETE SET NULL,
  bemerkung TEXT,
  be JSONB NOT NULL DEFAULT '{}'::jsonb,
  li JSONB NOT NULL DEFAULT '{}'::jsonb,
  gratis BOOLEAN NOT NULL DEFAULT FALSE,
  be_status SMALLINT NOT NULL DEFAULT 0 CHECK (be_status BETWEEN 0 AND 3),
  li_status SMALLINT NOT NULL DEFAULT 0 CHECK (li_status BETWEEN 0 AND 3),
  web_status TEXT CHECK (web_status IN ('neu', 'konflikt')),
  version INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT,
  UNIQUE (season_id, customer_id)
);
CREATE INDEX orders_season_idx ON orders (season_id);

-- Eingänge aus dem öffentlichen Bestellformular (Nachvollziehbarkeit, Konflikte)
CREATE TABLE web_submissions (
  id SERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  season_id INT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  customer_id INT REFERENCES customers(id) ON DELETE SET NULL,
  order_id INT REFERENCES orders(id) ON DELETE SET NULL,
  abgleich TEXT NOT NULL CHECK (abgleich IN ('email', 'name', 'neu')),
  daten JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'offen' CHECK (status IN ('offen', 'uebernommen', 'verworfen')),
  ip_hash TEXT
);
CREATE INDEX web_submissions_order_idx ON web_submissions (order_id);
