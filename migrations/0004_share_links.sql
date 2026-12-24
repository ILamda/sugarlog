-- 의료진에게 보여 줄 읽기 전용 링크 (토큰은 해시로만 보관)
CREATE TABLE share_links (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  days INTEGER NOT NULL DEFAULT 28,
  scopes TEXT NOT NULL DEFAULT '{}',
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
