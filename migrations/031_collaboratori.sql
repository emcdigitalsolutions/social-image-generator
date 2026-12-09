-- Collaboratori con accesso limitato a una parte dei clienti (9/12/2026).
-- Ruoli: 'admin' vede tutto · 'operator' (storico, da DASHBOARD_USERS) vede tutto ·
-- 'editor' (collaboratore) vede SOLO i clienti elencati in user_clients
-- e quelli che crea lui; niente impostazioni, log, audit, template e token.

ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active';  -- active | disabled
ALTER TABLE users ADD COLUMN last_login_at TEXT;

CREATE TABLE IF NOT EXISTS user_clients (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT    NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, client_id)
);

CREATE INDEX IF NOT EXISTS idx_user_clients_client ON user_clients(client_id);
