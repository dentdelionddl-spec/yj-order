// 첨부 이미지 중계 (내부용) — 비공개 Storage를 같은 출처로 내려 캔버스에 그린다.
// 환경변수: ADMIN_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// 쿼리: url 또는 path = oem_inquiries_yj/<uuid>/<file>
//        (notion-files/ 접두사나 이 프로젝트의 Storage URL도 허용)

import { downloadObject, normalizeObjectPath, requireConfig } from '../lib/supabase.js';

function imageType(ct, path) {
  const base = String(ct || '').split(';')[0].trim().toLowerCase();
  if (base.startsWith('image/') && base !== 'image/svg+xml') return base;
  const ext = String(path || '').toLowerCase().split('.').pop();
  return { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' }[ext] || '';
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'method not allowed' });
  if (!process.env.ADMIN_KEY) return res.status(500).json({ error: 'ADMIN_KEY not set' });
  try { requireConfig(); } catch (e) {
    return res.status(e.status || 500).json({ error: e.message });
  }

  const key = (req.query && req.query.key) || '';
  if (key !== process.env.ADMIN_KEY) return res.status(401).json({ error: 'unauthorized' });

  const raw = (req.query && (req.query.path || req.query.url)) || '';
  const objectPath = normalizeObjectPath(raw);
  if (!objectPath) return res.status(400).json({ error: 'bad path' });

  try {
    const { buf, contentType, path } = await downloadObject(objectPath);
    const ct = imageType(contentType, path);
    if (!ct) return res.status(415).json({ error: 'not an image' });
    if (buf.length > 8 * 1024 * 1024) return res.status(413).json({ error: 'too large' });
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'private, max-age=600');
    return res.status(200).send(buf);
  } catch (e) {
    console.error(e);
    return res.status(e.status || 500).json({ error: e.status === 500 ? e.message : 'server error' });
  }
}
