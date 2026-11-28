import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

process.env.SUPABASE_URL = 'https://adigccfynizkaijnqrhq.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test_value';
process.env.SURVEY_SECRET = 'survey-secret-value';
process.env.LEGACY_SURVEY_SECRET = 'legacy-signing-secret';
process.env.ADMIN_KEY = 'admin-test-key';
process.env.SLACK_WEBHOOK_URL = 'https://hooks.slack.com/services/test';
delete process.env.META_PIXEL_ID;

const { signImageUrl, verifyImageToken } = await import('../lib/img-sign.js');
const { authHeaders, downloadObject, normalizeObjectPath, rest, storagePathFromFiles, uploadObject } = await import('../lib/supabase.js');
const rows = await import('../lib/rows.js');
const { surveyOk, surveyToken } = await import('../lib/survey.js');
const { bucket, visitPlan } = await import('../api/visit.js');
const visitHandler = (await import('../api/visit.js')).default;
const surveyHandler = (await import('../api/survey.js')).default;
const inquiryHandler = (await import('../api/inquiry.js')).default;
const { __resetHits } = await import('../api/inquiry.js');
const ordersHandler = (await import('../api/orders.js')).default;
const imgHandler = (await import('../api/img.js')).default;

const PAGE = '3c54f7cd-6b86-81aa-98f6-db32a4c2fecb';
const FILE = '_______0_IMG_1328.jpg';
const SQL = 'supabase/migrations/20261128053000_yj_supabase_cutover.sql';

function res() {
  return {
    statusCode: 200,
    body: undefined,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; },
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; return this; },
    send(buf) { this.body = buf; return this; },
  };
}

function http(status, body, headerMap = {}) {
  const text = body == null ? '' : (typeof body === 'string' ? body : JSON.stringify(body));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => headerMap[String(k).toLowerCase()] || null },
    text: async () => text,
    json: async () => (text ? JSON.parse(text) : null),
    arrayBuffer: async () => Uint8Array.from(Buffer.from(body || '')).buffer,
  };
}

async function withFetch(fn, run) {
  const calls = [];
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    calls.push({ url: u, opts });
    return fn(u, opts);
  };
  try { return await run(calls); }
  finally { globalThis.fetch = prev; }
}

function signedQuery(url) {
  const u = new URL(url, 'https://yj-order.vercel.app');
  return { path: u.searchParams.get('path'), exp: u.searchParams.get('exp'), sig: u.searchParams.get('sig') };
}

function assertSignedImage(url, objectPath) {
  const u = new URL(url, 'https://yj-order.vercel.app');
  assert.equal(u.pathname, '/api/img');
  assert.equal(u.searchParams.get('path'), objectPath);
  assert.equal(u.searchParams.get('key'), null);
  assert.equal(u.searchParams.get('url'), null);
  assert.equal(url.includes('admin-test-key'), false);
  assert.equal(verifyImageToken(objectPath, u.searchParams.get('exp'), u.searchParams.get('sig')), true);
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}

function secretHeaders(opts) {
  assert.equal(opts.headers.apikey, 'sb_secret_test_value');
  assert.equal(Object.hasOwn(opts.headers, 'Authorization'), false);
}

test('api and lib modules parse and do not call Notion', () => {
  const files = ['api', 'lib'].flatMap((dir) => walk(join(process.cwd(), dir)));
  const src = files.map((p) => readFileSync(p, 'utf8')).join('\n');
  for (const file of files) {
    const checked = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stderr || file);
  }
  assert.doesNotMatch(src, /api\.notion\.com/);
  assert.doesNotMatch(src, /NOTION_TOKEN|NOTION_DB_ID|VISIT_DB_ID/);
  assert.doesNotMatch(src, /notion-static|amazonaws\.com/);
  const html = readFileSync('index.html', 'utf8') + readFileSync('admin.html', 'utf8');
  assert.doesNotMatch(html, /sb_secret_|SUPABASE_SERVICE_ROLE_KEY/);
});

test('migration locks the API down to service_role and dedupes 2026-11-11', () => {
  const sql = readFileSync(join(process.cwd(), SQL), 'utf8');
  assert.match(sql, /security_invoker = true/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS visit_stats_yj_day_key/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS deleted_at/);
  assert.match(sql, /SET deleted_at = NULL/);
  assert.match(sql, /gen_random_uuid\(\)/);
  assert.match(sql, /CREATE SEQUENCE IF NOT EXISTS notion\.inquiry_no_yj/);
  assert.match(sql, /IF m > cur THEN/);
  assert.match(sql, /ON CONFLICT \("날짜"\)/);
  assert.match(sql, /SECURITY INVOKER/);
  assert.match(sql, /4144f7cd-6b86-81be-9ad6-e5efc4640c4b/);
  assert.match(sql, /4144f7cd-6b86-816b-bd96-dbc1561e9a67/);
  assert.ok(sql.indexOf('4144f7cd-6b86-816b-bd96-dbc1561e9a67') < sql.indexOf('CREATE UNIQUE INDEX IF NOT EXISTS visit_stats_yj_day_key'));
  assert.match(sql, /'폼 시작'/);
  assert.match(sql, /최종_기록/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.yj_visit_bump\(text, jsonb\) TO service_role/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.yj_next_inquiry_no\(\) TO service_role/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.oem_inquiries_yj FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /NOTIFY pgrst, 'reload schema'/);
  assert.doesNotMatch(sql, /SECURITY DEFINER/);
  assert.doesNotMatch(sql, /c_[2-5]단계/);
  assert.doesNotMatch(sql, /GRANT[\s\S]*TO anon/);
});

test('storage paths accept migrated keys and reject other hosts', () => {
  const key = 'oem_inquiries_yj/' + PAGE + '/' + FILE;
  assert.equal(normalizeObjectPath(key), key);
  assert.equal(normalizeObjectPath('notion-files/' + key), key);
  const signed = process.env.SUPABASE_URL + '/storage/v1/object/sign/notion-files/' + key + '?token=abc';
  assert.equal(normalizeObjectPath(signed), key);
  const authed = process.env.SUPABASE_URL + '/storage/v1/object/authenticated/notion-files/' + encodeURIComponent(key.split('/')[0]) + '/' + PAGE + '/' + FILE;
  assert.equal(normalizeObjectPath(authed), key);
  assert.equal(normalizeObjectPath('https://evil.example/storage/v1/object/sign/notion-files/' + key), null);
  assert.equal(normalizeObjectPath('https://www.notion.so/image.jpg'), null);
  assert.equal(normalizeObjectPath('https://s3.amazonaws.com/bucket/a.jpg'), null);
  assert.equal(normalizeObjectPath('https://other.supabase.co/storage/v1/object/notion-files/' + key), null);
  assert.equal(normalizeObjectPath('oem_inquiries_yj/' + PAGE + '/../secret.jpg'), null);
  assert.equal(normalizeObjectPath('oem_inquiries_ekint/' + PAGE + '/a.jpg'), null);
  assert.equal(normalizeObjectPath('oem_inquiries_yj/' + PAGE + '/a b.jpg'), null);
  const paths = storagePathFromFiles([
    { idx: 1, path: 'notion-files/' + key.replace(FILE, '01_b.jpg') },
    { idx: 0, path: key },
  ]);
  assert.deepEqual(paths, [key, key.replace(FILE, '01_b.jpg')]);
});

test('shape reads migrated columns and does not turn 6.0 into 60', () => {
  const order = rows.shape({
    notion_page_id: PAGE,
    '브랜드_회사명': '테스트',
    '담당자': '김담당',
    '연락처': '010-0000-0000',
    '진행_상태': '상담 전',
    '등급': 'B',
    '품목': ['잠옷·파자마', '기타'],
    '스타일_수': '2.0',
    '컬러_수': '2.0',
    '사이즈_수': '3.0',
    '총_수량': '60.0',
    moq_충족: true,
    '발주_구성': '2스타일 × 2컬러 × 3사이즈 × 5장 = 총 60장',
    '유입_경로': '직접입력',
    '접수일시': '2026-11-19 11:56:18+00',
    '문의번호': '6.0',
    '오더번호': '20261119-YJ-06',
    '최종_납기일_start': '2026-12-01',
    '미팅일_start': '2026-11-24',
    '검사_방식': ['자체검사'],
    '상품_이미지': ['not-a-storage-path'],
    files_storage: [
      { idx: 1, path: 'notion-files/oem_inquiries_yj/' + PAGE + '/01_b.jpg' },
      { idx: 0, path: 'notion-files/oem_inquiries_yj/' + PAGE + '/' + FILE },
    ],
    properties: { '브랜드·회사명': 'properties-should-not-win', '품목': '["반팔티"]', 'MOQ 충족': '__NO__' },
  });
  assert.equal(order.id, PAGE);
  assert.equal(order.no, 6);
  assert.equal(String(order.no).replace(/[^0-9]/g, ''), '6');
  assert.equal(order.orderNo, '20261119-YJ-06');
  assert.equal(order.brand, '테스트');
  assert.equal(order.items, '잠옷·파자마, 기타');
  assert.equal(order.styles, 2);
  assert.equal(order.qty, 60);
  assert.equal(order.moqOk, true);
  assert.equal(order.qcWays, '자체검사');
  assert.equal(order.created, '2026-11-19T11:56:18.000Z');
  assert.equal(order.due, '2026-12-01');
  assert.equal(order.meetDate, '2026-11-24');
  assertSignedImage(order.images[0], 'oem_inquiries_yj/' + PAGE + '/' + FILE);
  assertSignedImage(order.images[1], 'oem_inquiries_yj/' + PAGE + '/01_b.jpg');
  assert.match(order.images[0], /_______0_IMG_1328\.jpg/);
});

test('shape falls back to properties when a column is empty', () => {
  const order = rows.shape({
    notion_page_id: PAGE,
    '브랜드_회사명': null,
    moq_충족: null,
    '품목': null,
    '문의번호': null,
    properties: {
      '브랜드·회사명': '속성브랜드',
      '품목': '["잠옷원피스","셔츠·남방"]',
      'MOQ 충족': '__YES__',
      '문의번호': 6,
      'date:미팅일:start': '2026-11-24',
      '알게 된 경로': '스레드',
    },
  });
  assert.equal(order.brand, '속성브랜드');
  assert.equal(order.items, '잠옷원피스, 셔츠·남방');
  assert.equal(order.moqOk, true);
  assert.equal(order.no, 6);
  assert.equal(order.meetDate, '2026-11-24');
  assert.equal(order.heard, '스레드');
  assert.deepEqual(order.images, []);
});

test('order numbers use the KST date and stage dates fill only empty earlier steps', () => {
  assert.equal(rows.orderNo(29, new Date('2026-11-27T15:30:00Z')), '20261128-YJ-29');
  assert.equal(rows.orderNo(3, new Date('2026-11-18T16:30:00Z')), '20261119-YJ-03');
  assert.equal(rows.todayKST(new Date('2026-11-18T16:30:00Z')), '2026-11-19');
  const filled = rows.stageDatePatch('견적 발송', { '미팅일_start': '2026-11-01' });
  assert.equal(filled['미팅일_start'], undefined);
  assert.equal(filled['견적일_start'], rows.todayKST());
  assert.equal(filled['견적일_is_datetime'], false);
  const mass = rows.stageDatePatch('양산 진행', {});
  assert.equal(mass['수주일_start'], rows.todayKST());
  assert.equal(mass['샘플일_start'], rows.todayKST());
  const all = rows.stageDatePatch('납품 완료', {});
  assert.equal(all['미팅일_start'], rows.todayKST());
  assert.equal(all['견적일_start'], rows.todayKST());
  assert.equal(all['샘플일_start'], rows.todayKST());
  assert.equal(all['수주일_start'], rows.todayKST());
  assert.equal(Object.keys(all).filter((k) => k === '수주일_start').length, 1);
  assert.deepEqual(rows.stageDatePatch('보류', {}), {});
  assert.deepEqual(rows.stageDatePatch('상담 전', {}), {});
});

test('visit classification and stat rows keep the admin keys', () => {
  assert.equal(bucket('', 'yj-order.vercel.app', { source: 'facebook', medium: 'cpc' }), '메타광고');
  assert.equal(bucket('https://www.threads.net/x', 'yj-order.vercel.app', {}), '스레드');
  assert.equal(bucket('', 'yj-order.vercel.app', {}), '직접');
  assert.equal(bucket('https://yj-order.vercel.app/admin.html', 'yj-order.vercel.app', {}), null);
  assert.deepEqual(visitPlan({ step: '폼 시작' }, 'yj-order.vercel.app'), { inc: { '폼_시작': 1 } });
  assert.equal(visitPlan({ step: '2단계' }, 'h').error, 'bad step');
  assert.equal(visitPlan({ step: '5단계' }, 'h').error, 'bad step');
  assert.deepEqual(visitPlan({ ref: '', first: true, utm: {} }, 'h').inc, { '방문': 1, '순방문': 1, '직접': 1 });
  assert.equal(visitPlan({ ref: 'https://h/a', utm: {} }, 'h').skip, 'internal');
  const stat = rows.statVisit({ '일자_start': '2026-11-11', '방문': '9.0', '순방문': '9', '직접': '9', '폼_시작': null, properties: { '폼 시작': '2' } });
  assert.equal(stat.d, '2026-11-11');
  assert.equal(stat['방문'], 9);
  assert.equal(stat['순방문'], 9);
  assert.equal(stat['직접'], 9);
  assert.equal(stat['폼 시작'], 2);
  assert.equal(stat['2단계'], undefined);
  assert.deepEqual(Object.keys(stat).sort(), ['d', '기타', '메타광고', '방문', '순방문', '스레드', '인스타', '직접', '폼 시작'].sort());
  const q = rows.statInquiry({ created_time: '2026-11-18T16:30:00Z', '진행_상태': '상담 전', '총_수량': '60.0', '미팅일_start': '2026-11-24' });
  assert.equal(q.d, '2026-11-19');
  assert.equal(q.qty, 60);
  assert.equal(q.meet, '2026-11-24');
});

test('survey accepts the new secret and then the legacy secret', () => {
  const fresh = surveyToken(process.env.SURVEY_SECRET, PAGE);
  const old = surveyToken(process.env.LEGACY_SURVEY_SECRET, PAGE);
  assert.notEqual(fresh, old);
  assert.equal(surveyOk(PAGE, fresh), true);
  assert.equal(surveyOk(PAGE, old), true);
  assert.equal(surveyOk(PAGE, 'a'.repeat(32)), false);
  assert.equal(surveyOk(PAGE, 'short'), false);
});

test('inquiry inserts one row, stores the file, signs with SURVEY_SECRET, and skips a Notion button', async () => {
  __resetHits();
  const r = res();
  await withFetch((url, opts) => {
    if (url.includes('supabase.co')) secretHeaders(opts);
    if (url.includes('/rpc/yj_next_inquiry_no')) return http(200, 29);
    if (url.includes('/storage/v1/object/notion-files/')) return http(200, { Key: 'ok' });
    if (url.includes('/rest/v1/oem_inquiries_yj')) return http(201, '');
    if (url.includes('hooks.slack.com')) return http(200, 'ok');
    throw new Error('unexpected fetch ' + url);
  }, async (calls) => {
    await inquiryHandler({
      method: 'POST',
      headers: { 'x-forwarded-for': '203.0.113.10', host: 'yj-order.vercel.app' },
      body: {
        brand: '테스트브랜드', manager: '김담당', phone: '010-0000-0000',
        items: ['잠옷·파자마', '없는품목'], qcWays: ['자체검사', '없는검사'],
        styles: 1, colors: 2, sizes: 2, perUnit: 100,
        grade: 'A', due: '2026-12-20', fabric: '확정', company_addr: '',
        utm: { source: 'instagram', first: '2026-11-01' },
        images: [{ name: 'ref.jpg', mime: 'image/jpeg', data: Buffer.from('jpeg-bytes').toString('base64') }],
      },
    }, r);
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.ok, true);
    assert.equal(r.body.no, 29);
    assert.match(r.body.orderNo, /^\d{8}-YJ-29$/);
    assert.match(r.body.id, /^[0-9a-f-]{36}$/i);
    assert.equal(r.body.tk, surveyToken(process.env.SURVEY_SECRET, r.body.id));
    assert.notEqual(r.body.tk, surveyToken(process.env.LEGACY_SURVEY_SECRET, r.body.id));
    const urls = calls.map((c) => c.url);
    assert.equal(urls.some((u) => u.includes('notion.com')), false);
    const writes = calls.filter((c) => c.url.includes('/rest/v1/oem_inquiries_yj'));
    assert.equal(writes.length, 1);
    assert.equal(writes[0].opts.method, 'POST');
    const row = JSON.parse(writes[0].opts.body);
    assert.equal(row.notion_page_id, r.body.id);
    assert.equal(row['브랜드_회사명'], '테스트브랜드');
    assert.equal(row['담당자'], '김담당');
    assert.equal(row['연락처'], '010-0000-0000');
    assert.equal(row['문의번호'], 29);
    assert.equal(row['오더번호'], r.body.orderNo);
    assert.equal(row['진행_상태'], '상담 전');
    assert.equal(row['등급'], 'A');
    assert.deepEqual(row['품목'], ['잠옷·파자마']);
    assert.deepEqual(row['검사_방식'], ['자체검사']);
    assert.equal(row['스타일_수'], 1);
    assert.equal(row['컬러_수'], 2);
    assert.equal(row['사이즈_수'], 2);
    assert.equal(row['총_수량'], 400);
    assert.equal(row.moq_충족, true);
    assert.match(row['발주_구성'], /1스타일 × 2컬러 × 2사이즈 × 100장 = 총 400장/);
    assert.equal(row['유입_경로'], '인스타');
    assert.equal(row['첫_방문일_start'], '2026-11-01');
    assert.equal(row['최종_납기일_start'], '2026-12-20');
    assert.equal(row['원단_부자재'], '확정');
    assert.equal(row.notion_url, undefined);
    assert.equal(row.files_storage[0].path, 'notion-files/oem_inquiries_yj/' + r.body.id + '/00_ref.jpg');
    assert.equal(row.files_storage[0].prop, '상품 이미지');
    assert.match(row['오더번호'], /-YJ-/);
    assert.match(calls.find((c) => c.url.includes('/storage/')).url, /oem_inquiries_yj/);
    const slack = JSON.parse(calls.find((c) => c.url.includes('hooks.slack.com')).opts.body);
    const buttons = slack.blocks.find((b) => b.type === 'actions').elements;
    assert.equal(buttons.length, 1);
    assert.equal(buttons[0].text.text, '관리자에서 보기');
    assert.equal(buttons[0].url, 'https://yj-order.vercel.app/admin.html');
    assert.equal(JSON.stringify(slack).includes('노션'), false);
  });
});

test('a failed upload still saves the inquiry', async () => {
  __resetHits();
  const r = res();
  await withFetch((url) => {
    if (url.includes('/rpc/yj_next_inquiry_no')) return http(200, 30);
    if (url.includes('/storage/')) return http(500, 'nope');
    if (url.includes('/rest/v1/oem_inquiries_yj')) return http(201, '');
    if (url.includes('hooks.slack.com')) return http(200, 'ok');
    throw new Error('unexpected fetch ' + url);
  }, async (calls) => {
    await inquiryHandler({
      method: 'POST',
      headers: { 'x-forwarded-for': '203.0.113.20', host: 'yj-order.vercel.app' },
      body: {
        brand: '브랜드', manager: '담당', phone: '010',
        items: ['기타'], styles: 1, colors: 2, sizes: 2, perUnit: 100,
        images: [{ name: 'x.jpg', mime: 'image/jpeg', data: Buffer.from('jpeg').toString('base64') }],
      },
    }, r);
    assert.equal(r.statusCode, 200);
    assert.match(r.body.orderNo, /-YJ-30$/);
    const row = JSON.parse(calls.find((c) => c.url.includes('/rest/v1/oem_inquiries_yj')).opts.body);
    assert.deepEqual(row.files_storage, []);
  });
});

test('honeypot and missing fields do not write', async () => {
  __resetHits();
  await withFetch(() => { throw new Error('should not fetch'); }, async () => {
    const honeypot = res();
    await inquiryHandler({
      method: 'POST', headers: { 'x-forwarded-for': '203.0.113.11' },
      body: { company_addr: 'spam', brand: 'x', manager: 'y', phone: 'z' },
    }, honeypot);
    assert.equal(honeypot.statusCode, 200);
    assert.deepEqual(honeypot.body, { ok: true, no: null });
    const missing = res();
    await inquiryHandler({
      method: 'POST', headers: { 'x-forwarded-for': '203.0.113.12' },
      body: { brand: '만' },
    }, missing);
    assert.equal(missing.statusCode, 400);
    assert.equal(missing.body.error, 'required fields missing');
  });
});

test('visit bump is one rpc and keeps the old response shape', async () => {
  const created = res();
  await withFetch((url, opts) => {
    secretHeaders(opts);
    assert.match(url, /\/rpc\/yj_visit_bump$/);
    const sent = JSON.parse(opts.body);
    assert.equal(sent.p_inc['폼_시작'], 1);
    assert.equal(sent.p_inc['2단계'], undefined);
    return http(200, { created: true, id: PAGE });
  }, async () => {
    await visitHandler({
      method: 'POST', headers: { host: 'yj-order.vercel.app' },
      body: { step: '폼 시작' },
    }, created);
  });
  assert.equal(created.statusCode, 200);
  assert.equal(created.body.ok, true);
  assert.equal(created.body.created, true);
  assert.equal(created.body.updated, undefined);
  assert.match(created.body.day, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(created.body.pixel, '');

  const updated = res();
  await withFetch((url, opts) => {
    assert.match(url, /\/rpc\/yj_visit_bump$/);
    assert.deepEqual(JSON.parse(opts.body).p_inc, { '방문': 1, '인스타': 1 });
    return http(200, { created: false, id: PAGE });
  }, async () => {
    await visitHandler({
      method: 'POST', headers: { host: 'yj-order.vercel.app' },
      body: { ref: 'https://instagram.com/p/1', first: false, utm: {} },
    }, updated);
  });
  assert.equal(updated.body.ok, true);
  assert.equal(updated.body.updated, true);
  assert.equal(updated.body.created, undefined);
  assert.equal(typeof updated.body.day, 'string');

  const skipped = res();
  await withFetch(() => { throw new Error('should not fetch'); }, async () => {
    await visitHandler({
      method: 'POST', headers: { host: 'yj-order.vercel.app' },
      body: { ref: 'https://yj-order.vercel.app/admin.html', utm: {} },
    }, skipped);
    assert.deepEqual(skipped.body, { ok: true, skipped: 'internal', pixel: '' });
    const bad = res();
    await visitHandler({
      method: 'POST', headers: { host: 'yj-order.vercel.app' },
      body: { step: '2단계' },
    }, bad);
    assert.equal(bad.statusCode, 400);
  });
});

test('survey writes the answer for the new secret and the legacy secret', async () => {
  for (const secret of [process.env.SURVEY_SECRET, process.env.LEGACY_SURVEY_SECRET]) {
    const ok = res();
    await withFetch((url, opts) => {
      secretHeaders(opts);
      assert.match(url, /oem_inquiries_yj/);
      assert.equal(opts.method, 'PATCH');
      assert.match(decodeURIComponent(url), /deleted_at=is\.null/);
      assert.equal(JSON.parse(opts.body)['알게_된_경로'], '인스타그램');
      return http(200, [{ notion_page_id: PAGE }]);
    }, async () => {
      await surveyHandler({
        method: 'POST', headers: {},
        body: { id: PAGE, tk: surveyToken(secret, PAGE), answer: '인스타그램' },
      }, ok);
    });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.body.ok, true);
  }
  const denied = res();
  await withFetch(() => { throw new Error('should not fetch'); }, async () => {
    await surveyHandler({
      method: 'POST', headers: {},
      body: { id: PAGE, tk: 'b'.repeat(32), answer: '기타' },
    }, denied);
    assert.equal(denied.statusCode, 403);
  });
});

test('admin list, stage-date fill, field edit, and soft delete', async () => {
  const row = {
    notion_page_id: PAGE,
    '브랜드_회사명': '테스트',
    '문의번호': '6.0',
    '오더번호': '20261119-YJ-06',
    '접수일시': '2026-11-19T11:56:18.000Z',
    '진행_상태': '상담 전',
    '등급': 'B',
    '총_수량': '60.0',
    moq_충족: false,
    files_storage: [{ idx: 0, path: 'notion-files/oem_inquiries_yj/' + PAGE + '/' + FILE }],
  };
  const listed = res();
  await withFetch((url, opts) => {
    secretHeaders(opts);
    const u = decodeURIComponent(url);
    assert.match(u, /deleted_at=is\.null/);
    assert.match(u, /접수일시\.desc/);
    return http(200, [row]);
  }, async () => {
    await ordersHandler({ method: 'GET', headers: { 'x-admin-key': 'admin-test-key' }, query: {} }, listed);
  });
  assert.equal(listed.statusCode, 200);
  assert.equal(listed.body.count, 1);
  assert.equal(listed.body.orders[0].no, 6);
  assert.equal(listed.body.orders[0].orderNo, '20261119-YJ-06');
  assert.equal(listed.body.orders[0].moqOk, false);
  assertSignedImage(listed.body.orders[0].images[0], 'oem_inquiries_yj/' + PAGE + '/' + FILE);

  const denied = res();
  await ordersHandler({ method: 'GET', headers: {}, query: {} }, denied);
  assert.equal(denied.statusCode, 401);

  const patched = res();
  await withFetch((url, opts) => {
    if (opts.method === 'PATCH') {
      const body = JSON.parse(opts.body);
      assert.equal(body['진행_상태'], '미팅 예정');
      assert.equal(body['미팅일_start'], rows.todayKST());
      assert.equal(body['견적일_start'], undefined);
      assert.equal(body['수주일_start'], undefined);
      return http(200, [{ notion_page_id: PAGE }]);
    }
    return http(200, [{ notion_page_id: PAGE, '미팅일_start': null }]);
  }, async () => {
    await ordersHandler({
      method: 'PATCH', headers: { 'x-admin-key': 'admin-test-key' },
      query: { id: PAGE, status: '미팅 예정' }, body: {},
    }, patched);
  });
  assert.equal(patched.statusCode, 200);
  assert.equal(patched.body.status, '미팅 예정');

  const delivered = res();
  await withFetch((url, opts) => {
    if (opts.method === 'PATCH') {
      const body = JSON.parse(opts.body);
      assert.equal(body['진행_상태'], '납품 완료');
      assert.equal(body['미팅일_start'], rows.todayKST());
      assert.equal(body['견적일_start'], rows.todayKST());
      assert.equal(body['샘플일_start'], rows.todayKST());
      assert.equal(body['수주일_start'], rows.todayKST());
      assert.equal(Object.keys(body).filter((k) => k === '수주일_start').length, 1);
      return http(200, [{ notion_page_id: PAGE }]);
    }
    return http(200, [{ notion_page_id: PAGE }]);
  }, async () => {
    await ordersHandler({
      method: 'PATCH', headers: { 'x-admin-key': 'admin-test-key' },
      query: { id: PAGE, status: '납품 완료' }, body: {},
    }, delivered);
  });
  assert.equal(delivered.body.status, '납품 완료');

  const fields = res();
  await withFetch((url, opts) => {
    assert.equal(opts.method, 'PATCH');
    const body = JSON.parse(opts.body);
    assert.equal(body['브랜드_회사명'], '새브랜드');
    assert.equal(body['최종_납기일_start'], '2026-12-01');
    assert.equal(body['최종_납기일_is_datetime'], false);
    assert.deepEqual(body['품목'], ['잠옷·파자마', '기타']);
    assert.deepEqual(body['검사_방식'], ['자체검사', '외부검사']);
    assert.equal(body['알게_된_경로'], '스레드');
    assert.equal(body['진행_상태'], undefined);
    return http(200, [{ notion_page_id: PAGE }]);
  }, async () => {
    await ordersHandler({
      method: 'PATCH', headers: { 'x-admin-key': 'admin-test-key' },
      query: { id: PAGE },
      body: { fields: { brand: '새브랜드', due: '2026-12-01', items: '잠옷·파자마, 기타', qcWays: '자체검사, 외부검사', heard: '스레드' } },
    }, fields);
  });
  assert.equal(fields.statusCode, 200);

  const removed = res();
  await withFetch((url, opts) => {
    assert.equal(opts.method, 'PATCH');
    assert.match(url, /deleted_at=is\.null/);
    assert.equal(typeof JSON.parse(opts.body).deleted_at, 'string');
    assert.equal(url.includes('/storage/'), false);
    return http(200, [{ notion_page_id: PAGE }]);
  }, async () => {
    await ordersHandler({
      method: 'DELETE', headers: { 'x-admin-key': 'admin-test-key' },
      query: { ids: PAGE },
    }, removed);
  });
  assert.deepEqual(removed.body, { ok: true, deleted: 1, total: 1 });

  const stats = res();
  await withFetch((url) => {
    const u = decodeURIComponent(url);
    if (u.includes('visit_stats_yj')) {
      assert.doesNotMatch(u, /deleted_at/);
      assert.match(u, /일자_start\.asc/);
      return http(200, [{ '날짜': '2026-11-11', '일자_start': '2026-11-11', '방문': '9.0', '순방문': '9', '직접': '9', '폼_시작': '1' }]);
    }
    assert.match(u, /oem_inquiries_yj/);
    assert.match(u, /deleted_at=is\.null/);
    assert.match(u, /접수일시\.asc/);
    return http(200, [row]);
  }, async () => {
    await ordersHandler({ method: 'GET', headers: { 'x-admin-key': 'admin-test-key' }, query: { stats: '1' } }, stats);
  });
  assert.equal(stats.body.ok, true);
  assert.equal(stats.body.visits[0].d, '2026-11-11');
  assert.equal(stats.body.visits[0]['방문'], 9);
  assert.equal(stats.body.visits[0]['폼 시작'], 1);
  assert.equal(stats.body.visits[0]['2단계'], undefined);
  assert.equal(stats.body.inquiries[0].qty, 60);
});

test('sb_secret_ keys use apikey only; JWT keys also send Bearer', async () => {
  const secret = 'sb_secret_example';
  const publishable = 'sb_publishable_example';
  const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.signature';
  assert.deepEqual(authHeaders(secret), { apikey: secret });
  assert.deepEqual(authHeaders(publishable), { apikey: publishable });
  assert.deepEqual(authHeaders(jwt), { apikey: jwt, Authorization: 'Bearer ' + jwt });

  const prev = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const storageOk = () => ({
    ok: true, status: 200,
    headers: { get: () => 'image/jpeg' },
    text: async () => '',
    arrayBuffer: async () => new ArrayBuffer(0),
  });
  try {
    process.env.SUPABASE_SERVICE_ROLE_KEY = secret;
    await withFetch((url, opts) => {
      assert.equal(opts.headers.apikey, secret);
      assert.equal(Object.hasOwn(opts.headers, 'Authorization'), false);
      return url.includes('/storage/') ? storageOk() : http(200, []);
    }, async (calls) => {
      await rest('oem_inquiries_yj', { query: { limit: '1' } });
      await uploadObject('oem_inquiries_yj/' + PAGE + '/00_a.jpg', Buffer.from('x'), 'image/jpeg');
      await downloadObject('oem_inquiries_yj/' + PAGE + '/' + FILE);
      assert.equal(calls.some((c) => c.url.includes('/rest/v1/oem_inquiries_yj')), true);
      assert.equal(calls.filter((c) => c.url.includes('/storage/v1/object/')).length, 2);
      assert.match(calls.find((c) => c.opts.method === 'POST' && c.url.includes('/storage/')).url, /oem_inquiries_yj/);
    });

    process.env.SUPABASE_SERVICE_ROLE_KEY = jwt;
    await withFetch((url, opts) => {
      assert.equal(opts.headers.apikey, jwt);
      assert.equal(opts.headers.Authorization, 'Bearer ' + jwt);
      return url.includes('/storage/') ? storageOk() : http(200, []);
    }, async (calls) => {
      await rest('rpc/yj_next_inquiry_no', { method: 'POST', body: {} });
      await uploadObject('oem_inquiries_yj/' + PAGE + '/00_a.jpg', Buffer.from('x'), 'image/jpeg');
      await downloadObject('notion-files/oem_inquiries_yj/' + PAGE + '/' + FILE);
      assert.equal(calls.length, 3);
      assert.equal(calls.some((c) => c.url.includes('/rest/v1/rpc/yj_next_inquiry_no')), true);
      assert.equal(calls.filter((c) => c.url.includes('/storage/v1/object/')).length, 2);
    });
  } finally {
    process.env.SUPABASE_SERVICE_ROLE_KEY = prev;
  }
});

test('img accepts a signed url or the admin header, and rejects key=', async () => {
  const ok = res();
  const bytes = Buffer.from('jpeg-bytes');
  const path = 'oem_inquiries_yj/' + PAGE + '/00_a.jpg';
  const jpeg = () => ({
    ok: true,
    status: 200,
    headers: { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'image/jpeg' : null) },
    text: async () => '',
    arrayBuffer: async () => Uint8Array.from(bytes).buffer,
  });
  await withFetch((url, opts) => {
    secretHeaders(opts);
    assert.match(url, /\/storage\/v1\/object\/notion-files\/oem_inquiries_yj\//);
    return jpeg();
  }, async () => {
    await imgHandler({ method: 'GET', query: signedQuery(signImageUrl(path)), headers: {} }, ok);
  });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.headers['content-type'], 'image/jpeg');
  assert.equal(ok.headers['referrer-policy'], 'no-referrer');
  assert.equal(Buffer.compare(ok.body, bytes), 0);

  const sniffed = res();
  const migrated = 'oem_inquiries_yj/' + PAGE + '/' + FILE;
  await withFetch((url, opts) => {
    secretHeaders(opts);
    assert.match(decodeURIComponent(url), /_______0_IMG_1328\.jpg/);
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/octet-stream' },
      text: async () => '',
      arrayBuffer: async () => Uint8Array.from(bytes).buffer,
    };
  }, async () => {
    await imgHandler({
      method: 'GET',
      headers: {},
      query: signedQuery(signImageUrl(migrated)),
    }, sniffed);
  });
  assert.equal(sniffed.statusCode, 200);
  assert.equal(sniffed.headers['content-type'], 'image/jpeg');

  const hosted = res();
  await withFetch((url, opts) => {
    secretHeaders(opts);
    assert.match(url, /\/storage\/v1\/object\/notion-files\/oem_inquiries_yj\//);
    return jpeg();
  }, async () => {
    const objectPath = normalizeObjectPath(process.env.SUPABASE_URL + '/storage/v1/object/sign/notion-files/' + path + '?token=abc');
    await imgHandler({ method: 'GET', headers: {}, query: signedQuery(signImageUrl(objectPath)) }, hosted);
  });
  assert.equal(hosted.statusCode, 200);

  const viaHeader = res();
  await withFetch(() => jpeg(), async () => {
    await imgHandler({
      method: 'GET',
      headers: { 'x-admin-key': 'admin-test-key' },
      query: { path },
    }, viaHeader);
  });
  assert.equal(viaHeader.statusCode, 200);

  await withFetch(() => { throw new Error('should not fetch'); }, async () => {
    const badHost = res();
    await imgHandler({
      method: 'GET', headers: {},
      query: { url: 'https://s3.amazonaws.com/bucket/a.jpg' },
    }, badHost);
    assert.equal(badHost.statusCode, 400);

    const notion = res();
    await imgHandler({
      method: 'GET', headers: {},
      query: { url: 'https://www.notion.so/image.jpg' },
    }, notion);
    assert.equal(notion.statusCode, 400);

    const other = res();
    await imgHandler({
      method: 'GET', headers: {},
      query: { path: 'oem_inquiries_ekint/' + PAGE + '/a.jpg' },
    }, other);
    assert.equal(other.statusCode, 400);

    const queryKey = res();
    await imgHandler({
      method: 'GET', headers: {},
      query: { key: 'admin-test-key', path },
    }, queryKey);
    assert.equal(queryKey.statusCode, 401);

    const expired = res();
    await imgHandler({
      method: 'GET', headers: {},
      query: signedQuery(signImageUrl(path, Date.now() - 2 * 60 * 60 * 1000)),
    }, expired);
    assert.equal(expired.statusCode, 401);

    const forged = signedQuery(signImageUrl(path));
    forged.sig = forged.sig.replace(/.$/, forged.sig.endsWith('a') ? 'b' : 'a');
    const tampered = res();
    await imgHandler({ method: 'GET', headers: {}, query: forged }, tampered);
    assert.equal(tampered.statusCode, 401);
  });
});

test('admin page uses signed image URLs and a restore confirm', () => {
  const html = readFileSync(join(process.cwd(), 'admin.html'), 'utf8');
  const vercel = readFileSync(join(process.cwd(), 'vercel.json'), 'utf8');
  assert.match(html, /name="referrer" content="no-referrer"/);
  assert.doesNotMatch(html, /\/api\/img\?key=/);
  assert.doesNotMatch(html, /노션 휴지통/);
  assert.match(html, /건을 숨깁니다/);
  assert.match(html, /복구할 수 있습니다/);
  assert.match(vercel, /Referrer-Policy/);
  assert.match(vercel, /no-referrer/);
});
