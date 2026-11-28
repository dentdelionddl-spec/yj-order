// 오더문의 조회 (내부용) — Supabase에서 목록/상세를 읽는다.
// 환경변수: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ADMIN_KEY
// 삭제: 행을 지우지 않고 deleted_at 을 채운다. 목록·상세·통계에서 빠진다.
// Storage 객체는 그대로 둔다. 복구는 deleted_at = NULL.

import { INQUIRY_VIEW, VISIT_VIEW, isUuid, requireConfig, rest } from '../lib/supabase.js';
import { applyFields, shape, STAGE_DATE, stageDatePatch, statInquiry, statVisit } from '../lib/rows.js';

const STATUS = ['상담 전', '미팅 예정', '견적 발송', '샘플 진행', '양산 진행', '납품 완료', '보류', '실패'];
const GRADE = ['A', 'B', 'C'];

async function listAll(view, query) {
  const out = [];
  for (let offset = 0; offset < 2000; offset += 1000) {
    const page = await rest(view, {
      query: Object.assign({ select: '*', limit: '1000', offset: String(offset) }, query || {}),
    });
    const rows = Array.isArray(page) ? page : [];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out.slice(0, 2000);
}

function bodyOf(req) {
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  return (b && typeof b === 'object' && !Array.isArray(b)) ? b : {};
}

export default async function handler(req, res) {
  const OK_M = ['GET', 'DELETE', 'PATCH'];
  if (OK_M.indexOf(req.method) === -1) return res.status(405).json({ error: 'method not allowed' });
  try { requireConfig(); } catch (e) {
    return res.status(e.status || 500).json({ error: e.message });
  }
  if (!process.env.ADMIN_KEY) return res.status(500).json({ error: 'ADMIN_KEY not set' });

  const key = (req.headers && req.headers['x-admin-key']) || (req.query && req.query.key) || '';
  if (key !== process.env.ADMIN_KEY) return res.status(401).json({ error: 'unauthorized' });

  if (req.method === 'DELETE') {
    const raw = (req.query && req.query.ids) || '';
    const ids = String(raw).split(',').map((s) => s.trim()).filter(isUuid);
    if (!ids.length) return res.status(400).json({ error: 'no ids' });
    if (String(raw).split(',').filter((s) => s.trim()).length > 50) return res.status(400).json({ error: 'too many' });
    try {
      const now = new Date().toISOString();
      const rows = await rest(INQUIRY_VIEW, {
        method: 'PATCH',
        query: { notion_page_id: 'in.(' + ids.join(',') + ')', deleted_at: 'is.null' },
        prefer: 'return=representation',
        body: { deleted_at: now, last_edited_time: now },
      });
      const done = Array.isArray(rows) ? rows.length : 0;
      return res.status(200).json({ ok: true, deleted: done, total: ids.length });
    } catch (e) {
      console.error(e);
      return res.status(e.status || 500).json({ error: e.message || 'server error' });
    }
  }

  if (req.method === 'PATCH') {
    const b = bodyOf(req);
    const pid = (req.query && req.query.id) || b.id || '';
    const st = (req.query && req.query.status) || b.status || '';
    const gr = (req.query && req.query.grade) || b.grade || '';
    const hasMemo = Object.prototype.hasOwnProperty.call(b, 'memo');
    if (!isUuid(pid)) return res.status(400).json({ error: 'id required' });
    const hasF = b.fields && typeof b.fields === 'object' && Object.keys(b.fields).length > 0;
    if (!st && !gr && !hasMemo && !hasF) return res.status(400).json({ error: 'nothing to update' });
    if (st && STATUS.indexOf(st) === -1) return res.status(400).json({ error: 'invalid status' });
    if (gr && GRADE.indexOf(gr) === -1) return res.status(400).json({ error: 'invalid grade' });

    const patch = { last_edited_time: new Date().toISOString() };
    if (st) {
      patch['진행_상태'] = st;
      if (STAGE_DATE.some((x) => x[0] === st)) {
        try {
          const rows = await rest(INQUIRY_VIEW, {
            query: { select: '*', notion_page_id: 'eq.' + pid, deleted_at: 'is.null', limit: '1' },
          });
          Object.assign(patch, stageDatePatch(st, (rows && rows[0]) || null));
        } catch (e) { console.error('stage date skipped', e); }
      }
    }
    if (gr) patch['등급'] = gr;
    if (hasMemo) {
      const memo = String(b.memo == null ? '' : b.memo).slice(0, 1900);
      patch['메모'] = memo || null;
    }
    if (b.fields && typeof b.fields === 'object') Object.assign(patch, applyFields(b.fields));

    try {
      const rows = await rest(INQUIRY_VIEW, {
        method: 'PATCH',
        query: { notion_page_id: 'eq.' + pid, deleted_at: 'is.null' },
        prefer: 'return=representation',
        body: patch,
      });
      if (!Array.isArray(rows) || !rows.length) return res.status(404).json({ error: 'not found' });
      return res.status(200).json({ ok: true, status: st || null });
    } catch (e) {
      console.error(e);
      return res.status(e.status || 500).json({ error: e.message || 'server error' });
    }
  }

  const id = (req.query && req.query.id) || '';

  if (req.query && req.query.stats) {
    try {
      const [vis, inq] = await Promise.all([
        listAll(VISIT_VIEW, { order: '일자_start.asc' }),
        listAll(INQUIRY_VIEW, { deleted_at: 'is.null', order: '접수일시.asc' }),
      ]);
      const visits = vis.map(statVisit).filter(Boolean);
      const inquiries = inq.map(statInquiry).filter((q) => q.d);
      return res.status(200).json({ ok: true, visits, inquiries });
    } catch (e) {
      console.error(e);
      return res.status(502).json({ error: String(e.message || e) });
    }
  }

  try {
    if (id) {
      if (!isUuid(id)) return res.status(400).json({ error: 'bad id' });
      const rows = await rest(INQUIRY_VIEW, {
        query: { select: '*', notion_page_id: 'eq.' + id, deleted_at: 'is.null', limit: '1' },
      });
      if (!rows || !rows[0]) return res.status(404).json({ error: 'not found' });
      return res.status(200).json({ ok: true, order: shape(rows[0]) });
    }
    const list = (await listAll(INQUIRY_VIEW, { deleted_at: 'is.null', order: '접수일시.desc' })).map(shape);
    return res.status(200).json({ ok: true, count: list.length, orders: list });
  } catch (e) {
    console.error(e);
    return res.status(e.status || 500).json({ error: e.message || 'server error' });
  }
}
