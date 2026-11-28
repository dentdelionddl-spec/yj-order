// 문의 완료 화면 — '알게 된 경로' 한 번 탭 저장
// 환경변수: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SURVEY_SECRET (필수)
//          LEGACY_SURVEY_SECRET (선택 — 컷오버 전에 발급된 tk. 예전 서명 키와 같은 값)
import { INQUIRY_VIEW, rest, requireConfig, isUuid } from '../lib/supabase.js';
import { surveyConfigured, surveyOk } from '../lib/survey.js';

const OPTIONS = ['인스타그램', '스레드', '메타 광고', '네이버 검색', '구글 검색', '지인 소개', '기존 거래', '기타'];

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  try { requireConfig(); } catch (e) {
    return res.status(e.status || 500).json({ error: e.message });
  }
  if (!surveyConfigured()) return res.status(500).json({ error: 'SURVEY_SECRET not set' });

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  const id = String((b && b.id) || '').replace(/[^0-9a-f-]/gi, '').slice(0, 40);
  const tk = String((b && b.tk) || '');
  const answer = String((b && b.answer) || '').trim();
  if (!isUuid(id) || !tk || OPTIONS.indexOf(answer) === -1) return res.status(400).json({ error: 'bad request' });
  if (!surveyOk(id, tk)) return res.status(403).json({ error: 'forbidden' });

  try {
    const rows = await rest(INQUIRY_VIEW, {
      method: 'PATCH',
      query: { notion_page_id: 'eq.' + id, deleted_at: 'is.null' },
      prefer: 'return=representation',
      body: { '알게_된_경로': answer, last_edited_time: new Date().toISOString() },
    });
    if (!Array.isArray(rows) || !rows.length) return res.status(404).json({ error: 'not found' });
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error(e);
    return res.status(e.status || 500).json({ error: e.status === 500 ? e.message : (e.message || 'server error') });
  }
}
