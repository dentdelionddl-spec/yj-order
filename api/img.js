// 첨부 이미지 중계 (내부용) — 비공개 Storage를 같은 출처로 내려 캔버스에 그린다.
// 권한: 1시간짜리 HMAC (path, exp, sig) 또는 헤더 x-admin-key.
// 쿼리 key= 는 받지 않는다. ADMIN_KEY 가 URL·로그·리퍼러에 남지 않게 한다.
// 환경변수: ADMIN_KEY (헤더 인증·서명 파생), IMG_SIGNING_SECRET (선택), SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY

import { verifyImageToken } from '../lib/img-sign.js';
import { downloadObject, normalizeObjectPath, requireConfig } from '../lib/supabase.js';

function imageType(ct, path) {
  const base = String(ct || '').split(';')[0].trim().toLowerCase();
  if (base.startsWith('image/') && base !== 'image/svg+xml') return base;
  const ext = String(path || '').toLowerCase().split('.').pop();
  return { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' }[ext] || '';
}

function headerKey(req) {
  const h = req.headers || {};
  return h['x-admin-key'] || h['X-Admin-Key'] || '';
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'method not allowed' });
  try { requireConfig(); } catch (e) {
    return res.status(e.status || 500).json({ error: e.message });
  }

  const raw = (req.query && (req.query.path || req.query.url)) || '';
  const objectPath = normalizeObjectPath(raw);
  if (!objectPath) return res.status(400).json({ error: 'bad path' });

  const viaHeader = headerKey(req);
  if (viaHeader) {
    if (!process.env.ADMIN_KEY) return res.status(500).json({ error: 'ADMIN_KEY not set' });
    if (viaHeader !== process.env.ADMIN_KEY) return res.status(401).json({ error: 'unauthorized' });
  } else if (!verifyImageToken(objectPath, req.query && req.query.exp, req.query && req.query.sig)) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  try {
    const { buf, contentType, path } = await downloadObject(objectPath);
    const ct = imageType(contentType, path);
    if (!ct) return res.status(415).json({ error: 'not an image' });
    if (buf.length > 8 * 1024 * 1024) return res.status(413).json({ error: 'too large' });
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.status(200).send(buf);
  } catch (e) {
    console.error(e);
    return res.status(e.status || 500).json({ error: e.status === 500 ? e.message : 'server error' });
  }
}
