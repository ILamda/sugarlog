/**
 * 웹 푸시. 내용 없는 푸시만 보내고(건강 정보가 푸시 서비스를 거치지 않게),
 * 기기의 서비스워커가 받은 뒤 /api/push/pending 에서 문구를 가져와 보여 준다.
 */
export interface PushEnv { VAPID_PUBLIC_KEY?: string; VAPID_PRIVATE_JWK?: string; VAPID_SUBJECT?: string }
export interface Vapid { publicKey: string; privateJwk: string; subject: string }

const b64url = (buf: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof buf === 'string' ? new TextEncoder().encode(buf) : buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const getConfig = async (db: D1Database, key: string) =>
  (await db.prepare(`SELECT value FROM app_config WHERE key = ?`).bind(key).first<{ value: string }>())?.value ?? null;

/** 앱 주소를 기억해 둔다 (푸시 서비스에 알리는 연락처로 사용) */
export async function rememberOrigin(db: D1Database, origin: string) {
  await db.prepare(`INSERT INTO app_config (key, value) VALUES ('origin', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`).bind(origin).run();
}

/** 알림 서명 키. 따로 설정하지 않아도 처음 쓸 때 만들어 DB에 보관한다. */
export async function getVapid(db: D1Database, env: PushEnv): Promise<Vapid> {
  const subject = env.VAPID_SUBJECT || (await getConfig(db, 'origin')) || 'https://sugarlog.invalid';
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_JWK) return { publicKey: env.VAPID_PUBLIC_KEY, privateJwk: env.VAPID_PRIVATE_JWK, subject };
  let stored = await getConfig(db, 'vapid');
  if (!stored) {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const publicKey = b64url((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
    const privateJwk = JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey));
    await db.prepare(`INSERT INTO app_config (key, value) VALUES ('vapid', ?) ON CONFLICT (key) DO NOTHING`).bind(JSON.stringify({ publicKey, privateJwk })).run();
    stored = (await getConfig(db, 'vapid'))!; // 동시에 두 번 만들어졌어도 먼저 저장된 것을 쓴다
  }
  return { ...JSON.parse(stored), subject };
}

export async function vapidJwt(v: Pick<Vapid, 'privateJwk' | 'subject'>, audience: string, now = Date.now()): Promise<string> {
  const key = await crypto.subtle.importKey('jwk', JSON.parse(v.privateJwk), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64url(JSON.stringify({ aud: audience, exp: Math.floor(now / 1000) + 12 * 3600, sub: v.subject }));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}

/** 보낸 결과의 HTTP 상태. 404/410이면 그 기기 구독은 끝난 것 */
export async function sendPush(v: Vapid, endpoint: string): Promise<number> {
  try {
    const u = new URL(endpoint);
    const jwt = await vapidJwt(v, u.origin);
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `vapid t=${jwt}, k=${v.publicKey}`, TTL: '3600', Urgency: 'normal', 'Content-Length': '0' },
    });
    return res.status;
  } catch (e) {
    console.error('푸시 전송 실패', e);
    return 0;
  }
}

export async function pushToUser(db: D1Database, env: PushEnv, userId: string): Promise<number> {
  const { results } = await db.prepare(`SELECT id, endpoint FROM push_subscriptions WHERE user_id = ?`).bind(userId).all<{ id: string; endpoint: string }>();
  if (!results.length) return 0;
  const v = await getVapid(db, env);
  let ok = 0;
  for (const s of results) {
    const status = await sendPush(v, s.endpoint);
    if (status === 404 || status === 410) await db.prepare(`DELETE FROM push_subscriptions WHERE id = ?`).bind(s.id).run();
    else if (status >= 200 && status < 300) ok++;
  }
  return ok;
}
