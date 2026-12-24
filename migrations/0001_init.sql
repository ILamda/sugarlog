CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  pw_hash TEXT NOT NULL,
  pw_salt TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Seoul',
  settings TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

-- 원문은 항상 보존
CREATE TABLE entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  raw_text TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'input'
);
CREATE INDEX idx_entries_user ON entries(user_id, recorded_at);

CREATE TABLE prescriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  aliases TEXT NOT NULL DEFAULT '[]',
  kind TEXT NOT NULL DEFAULT 'pill',          -- pill | injection
  start_date TEXT,
  total_units REAL,
  unit_name TEXT NOT NULL DEFAULT '봉지',
  daily_plan TEXT NOT NULL DEFAULT '{}',      -- {"아침":1,"저녁":1} 참고용
  weekly_day INTEGER,                         -- 0(일)~6(토), 주사용
  dose_mg REAL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_rx_user ON prescriptions(user_id);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entry_id TEXT REFERENCES entries(id) ON DELETE SET NULL,
  type TEXT NOT NULL,                         -- weight | glucose | blood_pressure | med | injection | note
  occurred_at TEXT NOT NULL,                  -- UTC ISO
  local_date TEXT NOT NULL,                   -- 사용자 시간대 기준 YYYY-MM-DD
  time_precision TEXT NOT NULL DEFAULT 'now', -- now | exact | approx | day
  is_late INTEGER NOT NULL DEFAULT 0,
  value_num REAL,
  value_num2 REAL,
  unit TEXT,
  context TEXT,
  name TEXT,
  ref_id TEXT,
  slot TEXT,
  status TEXT,
  intensity REAL,
  source TEXT NOT NULL DEFAULT 'manual',
  classified_by TEXT NOT NULL DEFAULT 'rule', -- rule | ai | user
  clause TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX idx_events_user_time ON events(user_id, occurred_at);
CREATE INDEX idx_events_user_date ON events(user_id, local_date, type);
