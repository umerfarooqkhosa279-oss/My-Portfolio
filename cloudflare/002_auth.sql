-- Run only against the isolated preview database.
CREATE TABLE IF NOT EXISTS portfolio_sessions (
 token_hash TEXT PRIMARY KEY, admin_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS portfolio_sessions_expiry ON portfolio_sessions(expires_at);
CREATE TABLE IF NOT EXISTS portfolio_rate_limits (
 key TEXT PRIMARY KEY, window INTEGER NOT NULL, attempts INTEGER NOT NULL
);
