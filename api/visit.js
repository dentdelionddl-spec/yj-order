// 일별 방문 · 폼 시작 — Supabase notion.visit_stats_yj (public 뷰 + yj_visit_bump)
// 환경변수: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (필수), META_PIXEL_ID (선택)
//
// 요청 두 가지
//  - 방문: { ref, first, utm:{source,medium,...} }  → 방문 · 순방문 · 유입처 칸 +1
//  - 퍼널: { step: '폼 시작' } → 해당 칸 +1

import { rpc, requireConfig } from '../lib/supabase.js';
import { todayKST, STEP_TO_COL } from '../lib/rows.js';

const STEPS = Object.keys(STEP_TO_COL);

// 유입처 분류 — UTM이 있으면 UTM 우선, 없으면 리퍼러
export function bucket(ref, host, utm) {
  const s = String((utm && utm.source) || '').toLowerCase();
  const m = String((utm && utm.medium) || '').toLowerCase();
  if (s) {
    if (/^(fb|facebook|meta|ig|instagram|an)$/.test(s) && /(paid|cpc|cpm|ad|ads|meta)/.test(m)) return '메타광고';
    if (/meta|facebook|^fb$/.test(s)) return '메타광고';
    if (s.indexOf('thread') > -1 || s.indexOf('스레드') > -1) return '스레드';
    if (s.indexOf('insta') > -1 || s === 'ig' || s.indexOf('인스타') > -1) return '인스타';
    if (s.indexOf('메타') > -1) return '메타광고';
    return '기타';
  }
  const r = String(ref || '').toLowerCase();
  if (!r) return '직접';
  if (host && r.indexOf(String(host).toLowerCase()) > -1) return null;
  if (r.indexOf('threads') > -1) return '스레드';
  if (r.indexOf('instagram') > -1 || r.indexOf('cdninstagram') > -1) return '인스타';
  if (r.indexOf('facebook') > -1 || r.indexOf('fb.') > -1) return '메타광고';
  return '기타';
}

export function visitPlan(body, host) {
  const b = body && typeof body === 'object' ? body : {};
  if (b.step) {
    if (STEPS.indexOf(b.step) === -1) return { error: 'bad step' };
    return { inc: { [STEP_TO_COL[b.step]]: 1 } };
  }
  const src = bucket(b.ref, host, b.utm);
  if (src === null) return { skip: 'internal' };
  const inc = { '방문': 1 };
  if (b.first === true || b.first === 'true') inc['순방문'] = 1;
  inc[src] = 1;
  return { inc };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  try { requireConfig(); } catch (e) {
    return res.status(e.status || 500).json({ error: e.message });
  }

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  if (!b || typeof b !== 'object') b = {};
  const day = todayKST();
  const pixel = process.env.META_PIXEL_ID || '';
  const plan = visitPlan(b, req.headers && req.headers.host);
  if (plan.error) return res.status(400).json({ error: plan.error });
  if (plan.skip) return res.status(200).json({ ok: true, skipped: plan.skip, pixel });

  try {
    const data = await rpc('yj_visit_bump', { p_day: day, p_inc: plan.inc });
    const created = !!(data && data.created);
    const body = { ok: true, day, pixel };
    if (created) body.created = true;
    else body.updated = true;
    return res.status(200).json(body);
  } catch (e) {
    console.error(e);
    return res.status(e.status || 500).json({ error: e.status === 500 ? e.message : (e.message || 'server error') });
  }
}
