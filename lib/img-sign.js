// 관리자 첨부 URL. ADMIN_KEY 를 쿼리에 넣지 않는다.
// 서명은 IMG_SIGNING_SECRET 이 있으면 그 값, 없으면 ADMIN_KEY 에서 파생한 키.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const IMAGE_TTL_SEC = 60 * 60;

export function imageSigningSecret() {
  const explicit = process.env.IMG_SIGNING_SECRET;
  if (typeof explicit === 'string' && explicit.length > 0) return explicit;
  const admin = process.env.ADMIN_KEY;
  if (typeof admin !== 'string' || !admin) return '';
  return createHash('sha256').update('yj-img-v1:' + admin).digest('hex');
}

function payload(objectPath, exp) {
  return objectPath + '\n' + exp;
}

function mac(objectPath, exp) {
  return createHmac('sha256', imageSigningSecret()).update(payload(objectPath, exp)).digest('hex');
}

export function signImageUrl(objectPath, nowMs = Date.now()) {
  const secret = imageSigningSecret();
  if (!secret) {
    const err = new Error('image signing secret not set');
    err.status = 500;
    throw err;
  }
  const exp = Math.floor(nowMs / 1000) + IMAGE_TTL_SEC;
  const q = new URLSearchParams({ path: objectPath, exp: String(exp), sig: mac(objectPath, exp) });
  return '/api/img?' + q.toString();
}

export function verifyImageToken(objectPath, exp, sig, nowMs = Date.now()) {
  if (!imageSigningSecret()) return false;
  if (!objectPath || !/^\d{1,12}$/.test(String(exp || ''))) return false;
  if (!/^[0-9a-f]{64}$/i.test(String(sig || ''))) return false;
  const expN = Number(exp);
  if (expN * 1000 <= nowMs) return false;
  const want = Buffer.from(mac(objectPath, expN));
  const got = Buffer.from(String(sig).toLowerCase());
  if (want.length !== got.length) return false;
  return timingSafeEqual(want, got);
}
