CREATE TABLE IF NOT EXISTS cardholders (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  raw_identifier TEXT
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY,
  tx_date TEXT NOT NULL,
  merchant TEXT NOT NULL,
  amount INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('purchase', 'credit', 'payment')),
  category TEXT,
  cardholder_id INTEGER REFERENCES cardholders(id) ON DELETE SET NULL,
  source_account TEXT NOT NULL,
  source_key TEXT NOT NULL,
  statement_reference TEXT,
  fingerprint TEXT NOT NULL,
  tx_hash TEXT NOT NULL UNIQUE,
  CHECK ((kind = 'purchase' AND amount >= 0) OR (kind IN ('credit', 'payment') AND amount < 0))
);

CREATE INDEX IF NOT EXISTS idx_cardholder_transactions_date ON transactions (tx_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_cardholder_transactions_assignment ON transactions (cardholder_id, tx_date);
CREATE INDEX IF NOT EXISTS idx_cardholder_transactions_fingerprint ON transactions (source_key, fingerprint);
