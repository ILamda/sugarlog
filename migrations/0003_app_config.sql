-- 서버가 스스로 만들어 보관하는 설정 (알림 서명 키 등)
CREATE TABLE app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
