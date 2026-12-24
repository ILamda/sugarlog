// 배포된 서버가 처음 요청을 받을 때 스스로 테이블을 만든다.
// (명령줄 `wrangler d1 migrations apply`와 같은 기록 테이블을 써서 둘 다 써도 안전)
import m1 from '../../migrations/0001_init.sql';
import m2 from '../../migrations/0002_stage2.sql';
import m3 from '../../migrations/0003_app_config.sql';
import m4 from '../../migrations/0004_share_links.sql';

const MIGRATIONS: [string, string][] = [
  ['0001_init.sql', m1],
  ['0002_stage2.sql', m2],
  ['0003_app_config.sql', m3],
  ['0004_share_links.sql', m4],
];

let done: Promise<void> | null = null;

async function run(db: D1Database) {
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)`,
  ).run();
  const { results } = await db.prepare(`SELECT name FROM d1_migrations`).all<{ name: string }>();
  const applied = new Set(results.map((r) => r.name));
  for (const [name, sql] of MIGRATIONS) {
    if (applied.has(name)) continue;
    const statements = sql.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
    // 한 묶음으로 실행: 중간에 실패하면 전부 취소된다
    await db.batch([
      ...statements.map((s) => db.prepare(s)),
      db.prepare(`INSERT INTO d1_migrations (name) VALUES (?)`).bind(name),
    ]);
  }
}

export function ensureMigrated(db: D1Database): Promise<void> {
  if (!done) done = run(db).catch((e) => { done = null; throw e; });
  return done;
}
