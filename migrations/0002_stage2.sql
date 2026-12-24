-- 개인 표현 사전: kind = pattern(문장 틀 → 종류) | symptom | mood
CREATE TABLE lexicon (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  phrase TEXT NOT NULL,
  kind TEXT NOT NULL,
  item TEXT NOT NULL,
  base_value REAL,
  source TEXT NOT NULL DEFAULT 'user',   -- user | ai
  created_at TEXT NOT NULL,
  UNIQUE (user_id, kind, phrase)
);

CREATE TABLE ai_usage (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

-- 같은 알림을 두 번 보내지 않기 위한 기록
CREATE TABLE notifications_sent (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ref_key TEXT NOT NULL,
  body TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  sent_at TEXT NOT NULL,
  UNIQUE (user_id, ref_key)
);
