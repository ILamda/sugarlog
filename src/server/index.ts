import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { parseClause, patternOf, phraseOf, SYMPTOM_ITEMS } from '../parser';
import { localDateStr } from '../parser/time';
import { DEFAULT_SCOPES, DEFAULT_SETTINGS, SHARE_SCOPES, SLOT_ORDER, type Rx, type ShareScope, type SummaryData, type TrendsData } from '../shared/types';
import { buildTrends } from './trends';
import { hashPassword, randomToken, safeEqual, sha256 } from './auth';
import { EVENT_SELECT, getEvent, insertEvent, learn, listLexicon, listRx, nowIso, parseSettings, toLexEntries, uuid, type NewEvent, type User } from './db';
import { runNotifications } from './notify';
import { ensureMigrated } from './migrate';
import { getVapid, pushToUser, rememberOrigin } from './push';
import { ctxFor, ingest, toNewEvent } from './ingest';
import { buildToday } from './today';

type Env = {
  DB: D1Database; ASSETS: Fetcher; INVITE_CODE?: string;
  AI?: { run: (model: string, input: unknown) => Promise<any> }; AI_MODEL?: string;
  VAPID_PUBLIC_KEY?: string; VAPID_PRIVATE_JWK?: string; VAPID_SUBJECT?: string;
};
type Ctx = { Bindings: Env; Variables: { user: User } };

const COOKIE = 'sl_session';
const SESSION_DAYS = 60;
const TYPES = ['weight', 'glucose', 'blood_pressure', 'med', 'injection', 'mood', 'symptom', 'food', 'appointment', 'period', 'note'];

const app = new Hono<Ctx>().basePath('/api');

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.' }, 500);
});

// 다른 사이트에서 보낸 변경 요청 차단
app.use('*', async (c, next) => {
  if (c.req.method !== 'GET') {
    const origin = c.req.header('origin');
    if (origin && new URL(origin).host !== new URL(c.req.url).host) return c.json({ error: '허용되지 않은 요청이에요.' }, 403);
  }
  await next();
});

async function startSession(c: any, userId: string) {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000);
  await c.env.DB.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)`)
    .bind(await sha256(token), userId, expires.toISOString()).run();
  setCookie(c, COOKIE, token, {
    httpOnly: true, sameSite: 'Lax', path: '/', expires,
    secure: new URL(c.req.url).protocol === 'https:',
  });
}

const validEmail = (s: unknown): s is string => typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 200;

app.get('/auth/status', async (c) => {
  const n = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM users`).first<{ n: number }>();
  return c.json({ hasUsers: (n?.n ?? 0) > 0, inviteEnabled: !!c.env.INVITE_CODE });
});

app.post('/auth/register', async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const email = String(b.email ?? '').trim().toLowerCase();
  if (!validEmail(email)) return c.json({ error: '이메일 형식을 확인해 주세요.' }, 400);
  if (typeof b.password !== 'string' || b.password.length < 8) return c.json({ error: '비밀번호는 8자 이상으로 해 주세요.' }, 400);
  const n = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM users`).first<{ n: number }>();
  if ((n?.n ?? 0) > 0) {
    // 첫 사용자 이후에는 초대 코드가 있어야 가입 가능
    if (!c.env.INVITE_CODE || !safeEqual(String(b.invite ?? ''), c.env.INVITE_CODE))
      return c.json({ error: '지금은 초대 코드가 있어야 가입할 수 있어요.' }, 403);
  }
  if (await c.env.DB.prepare(`SELECT 1 FROM users WHERE email = ?`).bind(email).first())
    return c.json({ error: '이미 가입된 이메일이에요.' }, 409);
  const { hash, salt } = await hashPassword(b.password);
  const id = uuid();
  let tz = 'Asia/Seoul';
  try { if (b.timezone) { new Intl.DateTimeFormat('en', { timeZone: b.timezone }); tz = b.timezone; } } catch { /* 기본값 */ }
  await c.env.DB.prepare(`INSERT INTO users (id, email, pw_hash, pw_salt, timezone, settings, created_at) VALUES (?,?,?,?,?,?,?)`)
    .bind(id, email, hash, salt, tz, JSON.stringify(DEFAULT_SETTINGS), nowIso()).run();
  await startSession(c, id);
  return c.json({ ok: true });
});

app.post('/auth/login', async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const email = String(b.email ?? '').trim().toLowerCase();
  const u = await c.env.DB.prepare(`SELECT id, pw_hash, pw_salt FROM users WHERE email = ?`).bind(email).first<any>();
  const { hash } = await hashPassword(String(b.password ?? ''), u?.pw_salt ?? '00'.repeat(16));
  if (!u || !safeEqual(hash, u.pw_hash)) return c.json({ error: '이메일이나 비밀번호가 맞지 않아요.' }, 401);
  await startSession(c, u.id);
  return c.json({ ok: true });
});

app.post('/auth/logout', async (c) => {
  const token = getCookie(c, COOKIE);
  if (token) await c.env.DB.prepare(`DELETE FROM sessions WHERE token_hash = ?`).bind(await sha256(token)).run();
  deleteCookie(c, COOKIE, { path: '/' });
  return c.json({ ok: true });
});

// ── 공유 링크로 보기 (로그인 없이, 읽기 전용) ──
function scoped(t: TrendsData, sc: Record<ShareScope, boolean>): TrendsData {
  return {
    ...t,
    weight: sc.weight ? t.weight : [],
    glucose: sc.glucose ? t.glucose : [],
    med: sc.med ? t.med : { days: [], bySlot: [] },
    injections: sc.injection ? t.injections : [],
    food: sc.food ? t.food : { days: [], top: [], total: 0 },
    symptoms: sc.symptom ? t.symptoms : [],
    mood: sc.mood ? t.mood : [],
    periods: sc.period ? t.periods : [],
    cycle: sc.period ? t.cycle : { count: 0, avgCycle: null, avgLength: null, lastStart: null, nextExpected: null, recentGaps: [] },
    together: sc.injection && sc.symptom ? t.together : null,
    periodEnabled: sc.period && t.periodEnabled,
  };
}

async function summaryFor(db: D1Database, user: User, days: number, scopes: Record<ShareScope, boolean>): Promise<SummaryData> {
  const rxs = (await listRx(db, user.id, true)).filter((r) => (r.kind === 'pill' ? scopes.med : scopes.injection));
  return {
    trends: scoped(await buildTrends(db, user, days), scopes), scopes, days, generatedAt: nowIso(),
    prescriptions: rxs.map((r) => ({
      name: r.name, kind: r.kind,
      plan: r.kind === 'pill'
        ? SLOT_ORDER.filter((s) => r.daily_plan[s] > 0).map((s) => `${s} ${r.daily_plan[s]}${r.unit_name}`).join(' · ')
        : `${r.weekly_day != null ? `매주 ${'일월화수목금토'[r.weekly_day]}요일` : ''}${r.dose_mg ? ` ${r.dose_mg}mg` : ''}`.trim(),
    })),
  };
}

app.get('/shared/:token', async (c) => {
  const token = c.req.param('token');
  if (!/^[0-9a-f]{64}$/.test(token)) return c.json({ error: '없는 링크예요.' }, 404);
  const row = await c.env.DB.prepare(
    `SELECT s.days, s.scopes, u.id, u.email, u.timezone, u.settings FROM share_links s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?`,
  ).bind(await sha256(token), nowIso()).first<any>();
  if (!row) return c.json({ error: '만료됐거나 없는 링크예요.' }, 404);
  const user: User = { id: row.id, email: row.email, timezone: row.timezone, settings: parseSettings(row.settings) };
  const scopes = { ...Object.fromEntries(SHARE_SCOPES.map((k) => [k, false])), ...JSON.parse(row.scopes || '{}') } as Record<ShareScope, boolean>;
  c.header('Cache-Control', 'no-store');
  c.header('X-Robots-Tag', 'noindex');
  return c.json(await summaryFor(c.env.DB, user, row.days, scopes));
});

// 여기부터 로그인 필요
app.use('*', async (c, next) => {
  if (c.req.path.startsWith('/api/auth/') || c.req.path.startsWith('/api/shared/')) return next();
  const token = getCookie(c, COOKIE);
  if (!token) return c.json({ error: '로그인이 필요해요.' }, 401);
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.timezone, u.settings FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  ).bind(await sha256(token), nowIso()).first<any>();
  if (!row) return c.json({ error: '로그인이 필요해요.' }, 401);
  c.set('user', { id: row.id, email: row.email, timezone: row.timezone, settings: parseSettings(row.settings) });
  await next();
});

app.get('/me', (c) => {
  const u = c.get('user');
  return c.json({ email: u.email, timezone: u.timezone, settings: u.settings });
});

app.get('/today', async (c) => c.json(await buildToday(c.env.DB, c.get('user'))));

app.post('/input', async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const text = String(b.text ?? '').trim();
  if (!text) return c.json({ error: '내용을 적어 주세요.' }, 400);
  if (text.length > 1000) return c.json({ error: '한 번에 1000자까지만 적을 수 있어요.' }, 400);
  return c.json(await ingest(c.env.DB, c.get('user'), text, c.env));
});

function cleanPending(p: any, user: User): NewEvent | null {
  if (!p || !TYPES.includes(p.type)) return null;
  const at = new Date(p.occurred_at);
  if (isNaN(at.getTime())) return null;
  const str = (v: any, max = 300) => (typeof v === 'string' ? v.slice(0, max) : null);
  const num = (v: any) => (typeof v === 'number' && isFinite(v) ? v : null);
  return {
    entry_id: str(p.entry_id, 64), type: p.type, occurred_at: at.toISOString(),
    local_date: localDateStr(at, user.timezone),
    time_precision: ['now', 'exact', 'approx', 'day'].includes(p.time_precision) ? p.time_precision : 'exact',
    is_late: Date.now() - at.getTime() > 3 * 3600000 ? 1 : 0,
    value_num: num(p.value_num), value_num2: num(p.value_num2), unit: str(p.unit, 20), context: str(p.context),
    name: str(p.name, 60), ref_id: str(p.ref_id, 64), slot: str(p.slot, 20),
    status: ['taken', 'skipped', 'start', 'end', 'flow', 'sweet'].includes(p.status) ? p.status : null, clause: str(p.clause, 1000),
  };
}

async function ownsRefs(db: D1Database, user: User, e: NewEvent): Promise<boolean> {
  if (e.ref_id && !(await db.prepare(`SELECT 1 FROM prescriptions WHERE id = ? AND user_id = ?`).bind(e.ref_id, user.id).first())) return false;
  if (e.entry_id && !(await db.prepare(`SELECT 1 FROM entries WHERE id = ? AND user_id = ?`).bind(e.entry_id, user.id).first())) return false;
  return true;
}

// 확인이 필요했던 항목을 사용자가 "추가"로 확정
app.post('/events/confirm', async (c) => {
  const user = c.get('user');
  const e = cleanPending((await c.req.json().catch(() => ({}))).pending, user);
  if (!e || !(await ownsRefs(c.env.DB, user, e))) return c.json({ error: '확정할 수 없는 항목이에요.' }, 400);
  return c.json({ event: await insertEvent(c.env.DB, user.id, e) });
});

// 체크리스트 한 번 터치로 기록
app.post('/quick', async (c) => {
  const user = c.get('user');
  const b = await c.req.json().catch(() => ({}));
  const rx = (await listRx(c.env.DB, user.id, true)).find((r) => r.id === b.rxId);
  if (!rx) return c.json({ error: '처방을 찾을 수 없어요.' }, 404);
  const now = new Date();
  const status = b.status === 'skipped' ? 'skipped' : 'taken';
  const entryId = uuid();
  const isInj = rx.kind === 'injection';
  const slot = isInj ? null : String(b.slot ?? '').slice(0, 20) || '아침';
  await c.env.DB.prepare(`INSERT INTO entries (id, user_id, raw_text, recorded_at, source) VALUES (?,?,?,?,'checklist')`)
    .bind(entryId, user.id, `(체크) ${isInj ? rx.name : `${slot} ${rx.name}`}${status === 'skipped' ? ' 건너뜀' : ''}`, now.toISOString()).run();
  const event = await insertEvent(c.env.DB, user.id, {
    entry_id: entryId, type: isInj ? 'injection' : 'med', occurred_at: now.toISOString(),
    local_date: localDateStr(now, user.timezone), time_precision: 'now', is_late: 0,
    value_num: status === 'taken' ? (isInj ? rx.dose_mg : rx.daily_plan[slot!] ?? 1) : null,
    unit: isInj ? 'mg' : rx.unit_name, name: isInj ? rx.name : null, ref_id: rx.id, slot, status, classified_by: 'user',
  });
  return c.json({ entryId, event });
});

app.get('/events', async (c) => {
  const user = c.get('user');
  const before = c.req.query('before') ?? '9999';
  const limit = Math.min(200, Math.max(1, +(c.req.query('limit') ?? 100)));
  const { results } = await c.env.DB.prepare(
    `${EVENT_SELECT} WHERE e.user_id = ? AND e.deleted_at IS NULL AND e.occurred_at < ? ORDER BY e.occurred_at DESC LIMIT ?`,
  ).bind(user.id, before, limit).all();
  return c.json({ events: results });
});

app.patch('/events/:id', async (c) => {
  const user = c.get('user');
  const cur = await getEvent(c.env.DB, user.id, c.req.param('id'));
  if (!cur) return c.json({ error: '기록을 찾을 수 없어요.' }, 404);
  const b = await c.req.json().catch(() => ({}));
  const sets: string[] = [];
  const vals: any[] = [];
  const set = (col: string, v: any) => { sets.push(`${col} = ?`); vals.push(v); };
  if (b.occurred_at !== undefined) {
    const at = new Date(b.occurred_at);
    if (isNaN(at.getTime())) return c.json({ error: '시각을 확인해 주세요.' }, 400);
    set('occurred_at', at.toISOString());
    set('local_date', localDateStr(at, user.timezone));
    set('time_precision', 'exact');
    set('is_late', Date.parse(cur.created_at) - at.getTime() > 3 * 3600000 ? 1 : 0);
  }
  for (const k of ['value_num', 'value_num2'] as const)
    if (b[k] !== undefined) set(k, typeof b[k] === 'number' && isFinite(b[k]) ? b[k] : null);
  if (b.name !== undefined && cur.type === 'symptom') set('name', String(b.name).slice(0, 30) || '기타');
  if (b.name !== undefined && (cur.type === 'food' || cur.type === 'appointment')) set('name', String(b.name).slice(0, 60));
  for (const k of ['context', 'slot'] as const)
    if (b[k] !== undefined) set(k, b[k] == null ? null : String(b[k]).slice(0, 300));
  if (b.status !== undefined && ['taken', 'skipped'].includes(b.status)) {
    set('status', b.status);
    if (b.status === 'skipped') set('value_num', null);
  }
  if (cur.type === 'period' && ['start', 'end', 'flow'].includes(b.status)) set('status', b.status);
  if (cur.type === 'food' && (b.status === 'sweet' || b.status === null)) set('status', b.status);
  if (!sets.length) return c.json({ event: cur });
  set('classified_by', 'user');
  set('updated_at', nowIso());
  await c.env.DB.prepare(`UPDATE events SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).bind(...vals, cur.id, user.id).run();
  return c.json({ event: await getEvent(c.env.DB, user.id, cur.id) });
});

// 종류를 사용자가 고르면 같은 문장을 그 종류로 다시 해석
app.post('/events/:id/reclassify', async (c) => {
  const user = c.get('user');
  const cur = await getEvent(c.env.DB, user.id, c.req.param('id'));
  if (!cur) return c.json({ error: '기록을 찾을 수 없어요.' }, 404);
  const type = (await c.req.json().catch(() => ({}))).type;
  if (!TYPES.includes(type)) return c.json({ error: '종류를 확인해 주세요.' }, 400);
  const rxs = await listRx(c.env.DB, user.id, true);
  const recordedAt = new Date(cur.created_at);
  const clause = cur.clause ?? cur.context ?? '';
  const [it] = parseClause(clause, ctxFor(user, rxs, recordedAt, toLexEntries(await listLexicon(c.env.DB, user.id))), type);
  if (it.type !== type) return c.json({ error: '이 문장에서 값을 찾지 못했어요. 수정에서 직접 넣어 주세요.' }, 422);
  const e = toNewEvent(it, user, cur.entry_id, recordedAt);
  if (type === 'med') {
    const rx = rxs.find((r) => r.id === e.ref_id) ?? rxs.find((r) => r.kind === 'pill');
    e.ref_id = rx?.id ?? null;
    e.unit = rx?.unit_name ?? '봉지';
    e.slot = e.slot ?? SLOT_ORDER[0];
    if (e.status === 'taken') e.value_num = e.value_num ?? 1;
  }
  await c.env.DB.prepare(
    `UPDATE events SET type=?, occurred_at=?, local_date=?, time_precision=?, is_late=?, value_num=?, value_num2=?, unit=?,
     context=?, name=?, ref_id=?, slot=?, status=?, classified_by='user', updated_at=? WHERE id=? AND user_id=?`,
  ).bind(e.type, e.occurred_at, e.local_date, e.time_precision, e.is_late, e.value_num ?? null, e.value_num2 ?? null, e.unit ?? null,
    e.context ?? null, e.name ?? null, e.ref_id ?? null, e.slot ?? null, e.status ?? null, nowIso(), cur.id, user.id).run();
  // 같은 틀의 문장은 다음부터 이 종류로
  if (clause && clause.length <= 40) await learn(c.env.DB, user.id, { phrase: patternOf(clause), kind: 'pattern', item: type, source: 'user' });
  return c.json({ event: await getEvent(c.env.DB, user.id, cur.id) });
});

app.delete('/events/:id', async (c) => {
  await c.env.DB.prepare(`UPDATE events SET deleted_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL`)
    .bind(nowIso(), c.req.param('id'), c.get('user').id).run();
  return c.json({ ok: true });
});

// 되돌리기: 한 번의 입력으로 생긴 기록 전부 취소
app.delete('/entries/:id', async (c) => {
  await c.env.DB.prepare(`UPDATE events SET deleted_at = ? WHERE entry_id = ? AND user_id = ? AND deleted_at IS NULL`)
    .bind(nowIso(), c.req.param('id'), c.get('user').id).run();
  return c.json({ ok: true });
});

// ── 변화 · 진료용 요약 · 공유 ──
const daysParam = (v: string | undefined) => (v === 'all' ? null : [7, 14, 28, 30, 90].includes(+v!) ? +v! : 30);
app.get('/trends', async (c) => c.json(await buildTrends(c.env.DB, c.get('user'), daysParam(c.req.query('days')))));

const cleanScopes = (b: any) => Object.fromEntries(SHARE_SCOPES.map((k) => [k, typeof b?.[k] === 'boolean' ? b[k] : DEFAULT_SCOPES[k]])) as Record<ShareScope, boolean>;

app.post('/summary', async (c) => {
  const b = await c.req.json().catch(() => ({}));
  return c.json(await summaryFor(c.env.DB, c.get('user'), daysParam(String(b.days)) ?? 28, cleanScopes(b.scopes)));
});

app.get('/shares', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, days, scopes, expires_at, created_at FROM share_links WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC`,
  ).bind(c.get('user').id, nowIso()).all<any>();
  return c.json({ shares: results.map((r) => ({ ...r, scopes: JSON.parse(r.scopes || '{}') })) });
});

app.post('/shares', async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const ttl = [1, 7, 30].includes(+b.expiresInDays) ? +b.expiresInDays : 7;
  const token = randomToken();
  await c.env.DB.prepare(`INSERT INTO share_links (id, user_id, token_hash, days, scopes, expires_at, created_at) VALUES (?,?,?,?,?,?,?)`)
    .bind(uuid(), c.get('user').id, await sha256(token), daysParam(String(b.days)) ?? 28, JSON.stringify(cleanScopes(b.scopes)),
      new Date(Date.now() + ttl * 86400000).toISOString(), nowIso()).run();
  // 토큰은 지금 한 번만 알려 준다 (서버에는 해시만 남는다)
  return c.json({ url: `${new URL(c.req.url).origin}/s/${token}` });
});

app.delete('/shares/:id', async (c) => {
  await c.env.DB.prepare(`UPDATE share_links SET revoked_at = ? WHERE id = ? AND user_id = ?`).bind(nowIso(), c.req.param('id'), c.get('user').id).run();
  return c.json({ ok: true });
});

// ── 개인 표현 사전 ──
app.get('/lexicon', async (c) => c.json({ items: await listLexicon(c.env.DB, c.get('user').id), symptomItems: SYMPTOM_ITEMS }));

// "이 표현은 이 증상" 가르치기: 기록도 고치고 다음부터 자동으로
app.post('/lexicon/learn', async (c) => {
  const user = c.get('user');
  const b = await c.req.json().catch(() => ({}));
  const cur = await getEvent(c.env.DB, user.id, String(b.eventId ?? ''));
  const item = String(b.item ?? '').trim().slice(0, 30);
  if (!cur || cur.type !== 'symptom' || !item) return c.json({ error: '가르칠 수 없는 항목이에요.' }, 400);
  const rxs = await listRx(c.env.DB, user.id, true);
  const phrase = phraseOf(cur.clause ?? cur.context ?? '', ctxFor(user, rxs, new Date(cur.created_at)));
  if (phrase) await learn(c.env.DB, user.id, { phrase, kind: 'symptom', item, base: 3, source: 'user' });
  // 증상 이름까지 배웠으면 "증상이다"만 적힌 틀은 필요 없다
  await c.env.DB.prepare(`DELETE FROM lexicon WHERE user_id = ? AND kind = 'pattern' AND item = 'symptom' AND phrase = ?`)
    .bind(user.id, patternOf(cur.clause ?? '')).run();
  await c.env.DB.prepare(`UPDATE events SET name = ?, context = NULL, classified_by = 'user', updated_at = ? WHERE id = ? AND user_id = ?`)
    .bind(item, nowIso(), cur.id, user.id).run();
  return c.json({ event: await getEvent(c.env.DB, user.id, cur.id), phrase });
});

app.delete('/lexicon/:id', async (c) => {
  await c.env.DB.prepare(`DELETE FROM lexicon WHERE id = ? AND user_id = ?`).bind(c.req.param('id'), c.get('user').id).run();
  return c.json({ ok: true });
});

// ── 알림 ──
app.get('/push/status', async (c) => {
  const n = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?`).bind(c.get('user').id).first<{ n: number }>();
  return c.json({ configured: true, publicKey: (await getVapid(c.env.DB, c.env)).publicKey, devices: n?.n ?? 0 });
});

app.post('/push/subscribe', async (c) => {
  const endpoint = String((await c.req.json().catch(() => ({}))).endpoint ?? '');
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000) return c.json({ error: '기기 정보를 확인할 수 없어요.' }, 400);
  await c.env.DB.prepare(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, created_at) VALUES (?,?,?,?)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id`,
  ).bind(uuid(), c.get('user').id, endpoint, nowIso()).run();
  await rememberOrigin(c.env.DB, new URL(c.req.url).origin);
  return c.json({ ok: true });
});

app.post('/push/unsubscribe', async (c) => {
  const endpoint = String((await c.req.json().catch(() => ({}))).endpoint ?? '');
  await c.env.DB.prepare(`DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?`).bind(endpoint, c.get('user').id).run();
  return c.json({ ok: true });
});

app.post('/push/test', async (c) => {
  const user = c.get('user');
  await c.env.DB.prepare(`INSERT INTO notifications_sent (id, user_id, ref_key, body, payload, sent_at) VALUES (?,?,?,?,?,?)`)
    .bind(uuid(), user.id, `test:${Date.now()}`, '알림이 잘 도착했어요.', '{}', nowIso()).run();
  const ok = await pushToUser(c.env.DB, c.env, user.id);
  return ok ? c.json({ ok: true }) : c.json({ error: '알림을 보내지 못했어요. 이 기기에서 알림을 다시 켜 주세요.' }, 502);
});

// 서비스워커가 푸시를 받은 뒤 보여 줄 문구를 가져간다 (아직 해당되는 것만)
app.get('/push/pending', async (c) => {
  const user = c.get('user');
  const { results } = await c.env.DB.prepare(
    `SELECT ref_key, body, payload FROM notifications_sent WHERE user_id = ? AND sent_at > ? ORDER BY sent_at DESC LIMIT 5`,
  ).bind(user.id, new Date(Date.now() - 20 * 60000).toISOString()).all<{ ref_key: string; body: string; payload: string }>();
  return c.json({ items: results.map((r) => ({ key: r.ref_key, body: r.body, ...JSON.parse(r.payload || '{}') })) });
});

// ── 처방 ──
function cleanRx(b: any): Omit<Rx, 'id'> | string {
  const name = String(b.name ?? '').trim().slice(0, 40);
  if (!name) return '이름을 적어 주세요.';
  const kind = b.kind === 'injection' ? 'injection' : 'pill';
  const aliases = (Array.isArray(b.aliases) ? b.aliases : String(b.aliases ?? '').split(','))
    .map((x: any) => String(x).trim().slice(0, 20)).filter(Boolean).slice(0, 10);
  const plan: Record<string, number> = {};
  if (b.daily_plan && typeof b.daily_plan === 'object')
    for (const k of SLOT_ORDER) { const v = +b.daily_plan[k]; if (v > 0 && v <= 20) plan[k] = v; }
  const numOrNull = (v: any) => (v === '' || v == null || !isFinite(+v) ? null : +v);
  const wd = numOrNull(b.weekly_day);
  return {
    name, kind, aliases,
    start_date: /^\d{4}-\d{2}-\d{2}$/.test(b.start_date ?? '') ? b.start_date : null,
    total_units: numOrNull(b.total_units),
    unit_name: String(b.unit_name ?? '').trim().slice(0, 10) || (kind === 'injection' ? '펜' : '봉지'),
    daily_plan: kind === 'pill' ? plan : {},
    weekly_day: kind === 'injection' && wd != null && wd >= 0 && wd <= 6 ? Math.floor(wd) : null,
    dose_mg: kind === 'injection' ? numOrNull(b.dose_mg) : null,
    active: b.active !== false,
  };
}

app.get('/prescriptions', async (c) => c.json({ prescriptions: await listRx(c.env.DB, c.get('user').id) }));

app.post('/prescriptions', async (c) => {
  const r = cleanRx(await c.req.json().catch(() => ({})));
  if (typeof r === 'string') return c.json({ error: r }, 400);
  const id = uuid();
  await c.env.DB.prepare(
    `INSERT INTO prescriptions (id, user_id, name, aliases, kind, start_date, total_units, unit_name, daily_plan, weekly_day, dose_mg, active, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(id, c.get('user').id, r.name, JSON.stringify(r.aliases), r.kind, r.start_date, r.total_units, r.unit_name,
    JSON.stringify(r.daily_plan), r.weekly_day, r.dose_mg, r.active ? 1 : 0, nowIso()).run();
  return c.json({ id });
});

app.put('/prescriptions/:id', async (c) => {
  const r = cleanRx(await c.req.json().catch(() => ({})));
  if (typeof r === 'string') return c.json({ error: r }, 400);
  await c.env.DB.prepare(
    `UPDATE prescriptions SET name=?, aliases=?, kind=?, start_date=?, total_units=?, unit_name=?, daily_plan=?, weekly_day=?, dose_mg=?, active=?
     WHERE id = ? AND user_id = ?`,
  ).bind(r.name, JSON.stringify(r.aliases), r.kind, r.start_date, r.total_units, r.unit_name, JSON.stringify(r.daily_plan),
    r.weekly_day, r.dose_mg, r.active ? 1 : 0, c.req.param('id'), c.get('user').id).run();
  return c.json({ ok: true });
});

app.delete('/prescriptions/:id', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  const used = await c.env.DB.prepare(`SELECT 1 FROM events WHERE ref_id = ? AND user_id = ? LIMIT 1`).bind(id, user.id).first();
  // 기록이 달린 처방은 지우지 않고 끝난 처방으로 둔다
  if (used) await c.env.DB.prepare(`UPDATE prescriptions SET active = 0 WHERE id = ? AND user_id = ?`).bind(id, user.id).run();
  else await c.env.DB.prepare(`DELETE FROM prescriptions WHERE id = ? AND user_id = ?`).bind(id, user.id).run();
  return c.json({ ok: true, archived: !!used });
});

// ── 설정 ──
app.patch('/settings', async (c) => {
  const user = c.get('user');
  const b = await c.req.json().catch(() => ({}));
  const s = user.settings;
  if (b.slots && typeof b.slots === 'object')
    for (const k of SLOT_ORDER) if (/^([01]\d|2[0-3]):[0-5]\d$/.test(b.slots[k] ?? '')) s.slots[k] = b.slots[k];
  if (b.checklist && typeof b.checklist === 'object')
    for (const k of ['weight', 'glucose'] as const) if (typeof b.checklist[k] === 'boolean') s.checklist[k] = b.checklist[k];
  if (b.notify && typeof b.notify === 'object') {
    const g = +b.notify.graceMin;
    if ([30, 60, 120, 180].includes(g)) s.notify.graceMin = g;
    for (const k of ['quietStart', 'quietEnd'] as const) if (/^([01]\d|2[0-3]):[0-5]\d$/.test(b.notify[k] ?? '')) s.notify[k] = b.notify[k];
  }
  if (b.glucoseTarget && typeof b.glucoseTarget === 'object') {
    const lo = +b.glucoseTarget.lo, hi = +b.glucoseTarget.hi;
    if (lo >= 40 && hi <= 400 && lo < hi) s.glucoseTarget = { lo: Math.round(lo), hi: Math.round(hi) };
  }
  if (b.features && typeof b.features.period === 'boolean') s.features.period = b.features.period;
  let tz = user.timezone;
  if (typeof b.timezone === 'string') { try { new Intl.DateTimeFormat('en', { timeZone: b.timezone }); tz = b.timezone; } catch { /* 유지 */ } }
  await c.env.DB.prepare(`UPDATE users SET settings = ?, timezone = ? WHERE id = ?`).bind(JSON.stringify(s), tz, user.id).run();
  return c.json({ settings: s, timezone: tz });
});

// ── 내보내기 ──
app.get('/export', async (c) => {
  const user = c.get('user');
  const db = c.env.DB;
  const { results: events } = await db.prepare(`${EVENT_SELECT} WHERE e.user_id = ? AND e.deleted_at IS NULL ORDER BY e.occurred_at`).bind(user.id).all<any>();
  const stamp = localDateStr(new Date(), user.timezone);
  if (c.req.query('format') === 'csv') {
    const cols = ['occurred_at', 'local_date', 'type', 'value_num', 'value_num2', 'unit', 'context', 'name', 'ref_name', 'slot', 'status', 'time_precision', 'is_late', 'raw_text'];
    const q = (v: any) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const csv = '\ufeff' + [cols.join(','), ...events.map((e) => cols.map((k) => q(e[k])).join(','))].join('\n');
    return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="sugarlog-${stamp}.csv"` } });
  }
  const { results: entries } = await db.prepare(`SELECT id, raw_text, recorded_at, source FROM entries WHERE user_id = ? ORDER BY recorded_at`).bind(user.id).all();
  const body = JSON.stringify({
    exported_at: nowIso(), user: { email: user.email, timezone: user.timezone, settings: user.settings },
    prescriptions: await listRx(db, user.id), lexicon: await listLexicon(db, user.id), entries, events,
  }, null, 2);
  return new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="sugarlog-${stamp}.json"` } });
});

app.all('*', (c) => c.json({ error: '없는 주소예요.' }, 404));

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    if (new URL(req.url).pathname.startsWith('/api/')) {
      await ensureMigrated(env.DB);
      return app.fetch(req, env, ctx);
    }
    return env.ASSETS.fetch(req);
  },
  // 15분마다: 기준 시각이 지났는데 기록이 없는 것만 알림
  async scheduled(_: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(ensureMigrated(env.DB).then(() => runNotifications(env.DB, env)));
  },
};
