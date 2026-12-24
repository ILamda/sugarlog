/**
 * 웹 푸시. 내용 없는 푸시만 보내고(건강 정보가 푸시 서비스를 거치지 않게),
 * 기기의 서비스워커가 받은 뒤 /api/push/pending 에서 문구를 가져와 보여 준다.
 */
export interface PushEnv { VAPID_PUBLIC_KEY?: string; VAPID_PRIVATE_JWK?: string; VAPID_SUBJECT?: string }

const b64url = (buf: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof buf === 'string' ? new TextEncoder().encode(buf) : buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const pushConfigured = (env: PushEnv) => !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_JWK);

export async function vapidJwt(env: PushEnv, audience: string, now = Date.now()): Promise<string> {
  const key = await crypto.subtle.importKey('jwk', JSON.parse(env.VAPID_PRIVATE_JWK!), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64url(JSON.stringify({ aud: audience, exp: Math.floor(now / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT || 'mailto:admin@example.com' }));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}

/** 보낸 결과의 HTTP 상태. 404/410이면 그 기기 구독은 끝난 것 */
export async function sendPush(env: PushEnv, endpoint: string): Promise<number> {
  try {
    const u = new URL(endpoint);
    const jwt = await vapidJwt(env, u.origin);
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`, TTL: '3600', Urgency: 'normal', 'Content-Length': '0' },
    });
    return res.status;
  } catch (e) {
    console.error('푸시 전송 실패', e);
    return 0;
  }
}

export async function pushToUser(db: D1Database, env: PushEnv, userId: string): Promise<number> {
  const { results } = await db.prepare(`SELECT id, endpoint FROM push_subscriptions WHERE user_id = ?`).bind(userId).all<{ id: string; endpoint: string }>();
  let ok = 0;
  for (const s of results) {
    const status = await sendPush(env, s.endpoint);
    if (status === 404 || status === 410) await db.prepare(`DELETE FROM push_subscriptions WHERE id = ?`).bind(s.id).run();
    else if (status >= 200 && status < 300) ok++;
  }
  return ok;
}
