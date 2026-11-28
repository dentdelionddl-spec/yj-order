import { createHmac, timingSafeEqual } from 'node:crypto';

// 새 링크는 SURVEY_SECRET. 이미 발급된 완료 화면은 LEGACY_SURVEY_SECRET 으로도 통과한다.
export function surveyToken(secret, id) {
  return createHmac('sha256', secret).update('survey:' + id).digest('hex').slice(0, 32);
}

export function surveySecrets() {
  return [process.env.SURVEY_SECRET, process.env.LEGACY_SURVEY_SECRET]
    .filter((s) => typeof s === 'string' && s.length > 0);
}

export function surveyConfigured() {
  return typeof process.env.SURVEY_SECRET === 'string' && process.env.SURVEY_SECRET.length > 0;
}

export function surveyOk(id, tk) {
  const secrets = surveySecrets();
  if (!surveyConfigured()) return false;
  if (!/^[0-9a-f]{32}$/i.test(String(tk || ''))) return false;
  const given = Buffer.from(String(tk));
  let ok = false;
  for (const secret of secrets) {
    const want = Buffer.from(surveyToken(secret, id));
    if (want.length === given.length && timingSafeEqual(want, given)) ok = true;
  }
  return ok;
}
