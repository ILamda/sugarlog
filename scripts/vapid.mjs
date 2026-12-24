// 알림용 키 한 쌍 만들기: node scripts/vapid.mjs
const { subtle } = globalThis.crypto;
const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const raw = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
const pub = Buffer.from(raw).toString('base64url');
const jwk = JSON.stringify(await subtle.exportKey('jwk', pair.privateKey));
console.log('아래 두 값을 각각 wrangler secret 으로 넣으세요.\n');
console.log('VAPID_PUBLIC_KEY:\n' + pub + '\n');
console.log('VAPID_PRIVATE_JWK:\n' + jwk + '\n');
