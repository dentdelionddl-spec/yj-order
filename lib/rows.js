// 옮겨 둔 행과 새로 넣는 행을 같은 관리자 JSON으로 맞춘다.
// 칼럼이 비어 있으면 properties(평탄화된 원본)를 본다. 첨부 경로는 files_storage만 쓴다.

import { signImageUrl } from './img-sign.js';
import { storagePathFromFiles } from './supabase.js';

export const STEP_TO_COL = {
  '폼 시작': '폼_시작',
};

export const STAGE_DATE = [
  ['미팅 예정', '미팅일'],
  ['견적 발송', '견적일'],
  ['샘플 진행', '샘플일'],
  ['양산 진행', '수주일'],
  ['납품 완료', '수주일'],
];

// 관리자 PATCH fields 키. 칼럼명은 스키마의 밑줄 표기.
export const FIELD_MAP = {
  brand: ['브랜드_회사명', 'title'],
  manager: ['담당자', 'text'],
  phone: ['연락처', 'text'],
  channel: ['판매_채널_현황', 'text'],
  source: ['유입_경로', 'text'],
  items: ['품목', 'list'],
  styles: ['스타일_수', 'number'],
  colors: ['컬러_수', 'number'],
  sizes: ['사이즈_수', 'number'],
  qty: ['총_수량', 'number'],
  compose: ['발주_구성', 'text'],
  due: ['최종_납기일', 'date'],
  price: ['희망_단가', 'text'],
  fabric: ['원단_부자재', 'text'],
  asset: ['보유_자료', 'text'],
  material: ['소재_구성', 'text'],
  detailSpec: ['디테일_내용', 'text'],
  sizeSpec: ['사이즈_스펙', 'text'],
  sewing: ['봉제_가공_방식', 'text'],
  packing: ['포장_명세', 'text'],
  qc: ['qc_기준', 'text'],
  qcWays: ['검사_방식', 'list'],
  detail: ['상세_내용', 'text'],
  brandUrl: ['브랜드_url', 'url'],
  lossReason: ['실패_사유', 'text'],
  meetDate: ['미팅일', 'date'],
  heard: ['알게_된_경로', 'text'],
};

export function kstParts(date = new Date()) {
  const k = new Date(date.getTime() + 9 * 3600 * 1000);
  const ymd = k.toISOString().slice(0, 10);
  return { ymd, compact: ymd.replace(/-/g, '') };
}

export function todayKST(date = new Date()) {
  return kstParts(date).ymd;
}

export function orderNo(no, date = new Date()) {
  return kstParts(date).compact + '-YJ-' + String(no).padStart(2, '0');
}

export function asNumber(v) {
  if (v == null || v === '') return '';
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return '';
  return Math.round(n * 1000) / 1000;
}

// numeric "6.0" stays 6. Stripping the dot would turn it into 60.
export function asInt(v) {
  const n = asNumber(v);
  if (n === '') return '';
  return Math.trunc(n);
}

export function asBool(v) {
  if (v === true || v === false) return v;
  if (v == null || v === '') return false;
  const s = String(v).trim();
  if (s === '__YES__' || s === 'true' || s === '1') return true;
  if (s === '__NO__' || s === 'false' || s === '0') return false;
  return false;
}

export function asList(v) {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean).join(', ');
  if (v == null || v === '') return '';
  const s = String(v).trim();
  if (s.startsWith('[')) {
    try {
      const j = JSON.parse(s);
      if (Array.isArray(j)) return asList(j);
    } catch { /* 평문 */ }
  }
  return s;
}

export function asDate(v) {
  if (v == null || v === '') return '';
  const m = String(v).match(/\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : '';
}

export function asIso(v) {
  if (v == null || v === '') return '';
  let s = String(v).trim();
  if (s.includes(' ') && !s.includes('T')) s = s.replace(' ', 'T');
  s = s.replace(/([+-]\d{2})$/, '$1:00');
  s = s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return String(v).trim();
  return d.toISOString();
}

export function kstDay(v) {
  const iso = asIso(v);
  if (!iso) return '';
  return todayKST(new Date(iso));
}

export function dateCols(name, ymd) {
  if (!ymd) {
    return { [name + '_start']: null, [name + '_end']: null, [name + '_is_datetime']: null };
  }
  return { [name + '_start']: ymd, [name + '_end']: null, [name + '_is_datetime']: false };
}

function prop(row, key) {
  const p = row && row.properties;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return undefined;
  return p[key];
}

function textCol(row, col, propKey) {
  const v = row[col];
  if (v != null && v !== '') return String(v);
  const pv = prop(row, propKey);
  if (pv == null || pv === '') return '';
  return String(pv);
}

function numCol(row, col, propKey) {
  const v = row[col];
  if (v != null && v !== '') return asNumber(v);
  return asNumber(prop(row, propKey));
}

function dateCol(row, col, propKey) {
  const v = asDate(row[col]);
  if (v) return v;
  return asDate(prop(row, propKey));
}

export function shape(row) {
  const r = row || {};
  const created = asIso(r['접수일시'] || r.created_time || prop(r, '접수일시') || prop(r, 'createdTime'));
  const moqRaw = r.moq_충족 != null ? r.moq_충족 : prop(r, 'MOQ 충족');
  return {
    id: r.notion_page_id || prop(r, 'id') || '',
    no: asInt(r['문의번호'] != null && r['문의번호'] !== '' ? r['문의번호'] : prop(r, '문의번호')),
    orderNo: textCol(r, '오더번호', '오더번호'),
    brand: textCol(r, '브랜드_회사명', '브랜드·회사명'),
    manager: textCol(r, '담당자', '담당자'),
    phone: textCol(r, '연락처', '연락처'),
    status: textCol(r, '진행_상태', '진행 상태'),
    grade: textCol(r, '등급', '등급'),
    items: asList(r['품목'] != null && r['품목'] !== '' ? r['품목'] : prop(r, '품목')),
    styles: numCol(r, '스타일_수', '스타일 수'),
    colors: numCol(r, '컬러_수', '컬러 수'),
    sizes: numCol(r, '사이즈_수', '사이즈 수'),
    qty: numCol(r, '총_수량', '총 수량'),
    moqOk: asBool(moqRaw),
    compose: textCol(r, '발주_구성', '발주 구성'),
    due: dateCol(r, '최종_납기일_start', 'date:최종 납기일:start'),
    price: textCol(r, '희망_단가', '희망 단가'),
    fabric: textCol(r, '원단_부자재', '원단·부자재'),
    asset: textCol(r, '보유_자료', '보유 자료'),
    channel: textCol(r, '판매_채널_현황', '판매 채널·현황'),
    material: textCol(r, '소재_구성', '소재 구성'),
    detailSpec: textCol(r, '디테일_내용', '디테일 내용'),
    sizeSpec: textCol(r, '사이즈_스펙', '사이즈 스펙'),
    sewing: textCol(r, '봉제_가공_방식', '봉제·가공 방식'),
    packing: textCol(r, '포장_명세', '포장 명세'),
    qc: textCol(r, 'qc_기준', 'QC 기준'),
    qcWays: asList(r['검사_방식'] != null && r['검사_방식'] !== '' ? r['검사_방식'] : prop(r, '검사 방식')),
    detail: textCol(r, '상세_내용', '상세 내용'),
    source: textCol(r, '유입_경로', '유입 경로'),
    created,
    images: storagePathFromFiles(r.files_storage).map((p) => signImageUrl(p)),
    memo: textCol(r, '메모', '메모'),
    brandUrl: textCol(r, '브랜드_url', '브랜드 URL'),
    utmSource: textCol(r, 'utm_소스', 'UTM 소스'),
    utmMedium: textCol(r, 'utm_매체', 'UTM 매체'),
    utmCampaign: textCol(r, 'utm_캠페인', 'UTM 캠페인'),
    utmContent: textCol(r, 'utm_콘텐츠', 'UTM 콘텐츠'),
    firstVisit: dateCol(r, '첫_방문일_start', 'date:첫 방문일:start'),
    meetDate: dateCol(r, '미팅일_start', 'date:미팅일:start'),
    quoteDate: dateCol(r, '견적일_start', 'date:견적일:start'),
    sampleDate: dateCol(r, '샘플일_start', 'date:샘플일:start'),
    winDate: dateCol(r, '수주일_start', 'date:수주일:start'),
    lossReason: textCol(r, '실패_사유', '실패 사유'),
    heard: textCol(r, '알게_된_경로', '알게 된 경로'),
  };
}

export function stageDatePatch(status, existing) {
  const idx = STAGE_DATE.findIndex((x) => x[0] === status);
  if (idx < 0 || !existing) return {};
  const today = todayKST();
  const patch = {};
  for (let i = 0; i <= idx; i++) {
    const name = STAGE_DATE[i][1];
    if (existing[name + '_start']) continue;
    if (patch[name + '_start']) continue;
    Object.assign(patch, dateCols(name, today));
  }
  return patch;
}

export function applyFields(fields) {
  const patch = {};
  if (!fields || typeof fields !== 'object') return patch;
  for (const key of Object.keys(fields)) {
    const spec = FIELD_MAP[key];
    if (!spec) continue;
    const [name, type] = spec;
    const raw = fields[key];
    const v = raw == null ? '' : String(raw).trim();
    if (type === 'title') {
      if (!v) continue;
      patch[name] = v.slice(0, 200);
    } else if (type === 'text') {
      patch[name] = v ? v.slice(0, 1900) : null;
    } else if (type === 'url') {
      if (!v) patch[name] = null;
      else patch[name] = (/^https?:\/\//i.test(v) ? v : 'https://' + v).slice(0, 300);
    } else if (type === 'number') {
      const n = parseInt(v, 10);
      patch[name] = Number.isNaN(n) ? null : n;
    } else if (type === 'date') {
      Object.assign(patch, dateCols(name, /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ''));
    } else if (type === 'list') {
      patch[name] = v
        ? v.split(',').map((x) => x.trim().slice(0, 90)).filter(Boolean).slice(0, 20)
        : [];
    }
  }
  return patch;
}

function putText(row, col, value) {
  if (value) row[col] = value;
}

export function toInquiryRow(f) {
  const now = f.now || new Date().toISOString();
  const row = {
    notion_page_id: f.id,
    created_time: now,
    last_edited_time: now,
    '접수일시': now,
    '브랜드_회사명': f.brand,
    '담당자': f.manager,
    '연락처': f.phone,
    '진행_상태': '상담 전',
    '등급': f.grade,
    '품목': f.items || [],
    '스타일_수': f.styles,
    '컬러_수': f.colors,
    '사이즈_수': f.sizes,
    '총_수량': f.qty,
    'moq_충족': !!f.moqOk,
    '발주_구성': f.compose,
    '유입_경로': f.source,
    '문의번호': f.no,
    '오더번호': f.orderNo,
    files_storage: f.files || [],
  };
  putText(row, '이메일', f.email);
  putText(row, '카톡id', f.kakao);
  putText(row, '브랜드_url', f.brandUrl);
  putText(row, 'utm_소스', f.utmSource);
  putText(row, 'utm_매체', f.utmMedium);
  putText(row, 'utm_캠페인', f.utmCampaign);
  putText(row, 'utm_콘텐츠', f.utmContent);
  putText(row, '보유_자료', f.asset);
  putText(row, '희망_단가', f.price);
  putText(row, '판매_채널_현황', f.channel);
  putText(row, '원단_부자재', f.fabric);
  putText(row, '소재_구성', f.material);
  putText(row, '디테일_내용', f.detailSpec);
  putText(row, '사이즈_스펙', f.sizeSpec);
  putText(row, '봉제_가공_방식', f.sewing);
  putText(row, '포장_명세', f.packing);
  putText(row, 'qc_기준', f.qc);
  putText(row, '상세_내용', f.detail);
  if (f.qcWays && f.qcWays.length) row['검사_방식'] = f.qcWays;
  if (f.firstDay) Object.assign(row, dateCols('첫_방문일', f.firstDay));
  if (f.due) Object.assign(row, dateCols('최종_납기일', f.due));
  row.properties = {
    id: f.id,
    createdTime: now,
    '브랜드·회사명': f.brand,
    '담당자': f.manager,
    '연락처': f.phone,
    '진행 상태': '상담 전',
    '등급': f.grade,
    '문의번호': f.no,
    '오더번호': f.orderNo,
    '유입 경로': f.source,
    '품목': JSON.stringify(f.items || []),
    'MOQ 충족': f.moqOk ? '__YES__' : '__NO__',
  };
  if (f.due) row.properties['date:최종 납기일:start'] = f.due;
  if (f.firstDay) row.properties['date:첫 방문일:start'] = f.firstDay;
  return row;
}

function num0(v) {
  const n = asNumber(v);
  return n === '' ? 0 : n;
}

function counter(row, col, propKey) {
  const v = row[col];
  if (v != null && v !== '') return num0(v);
  return num0(prop(row, propKey));
}

export function statVisit(row) {
  const d = asDate(row['일자_start'] || row['날짜'] || prop(row, 'date:일자:start') || prop(row, '날짜'));
  if (!d) return null;
  return {
    d,
    '방문': counter(row, '방문', '방문'),
    '순방문': counter(row, '순방문', '순방문'),
    '메타광고': counter(row, '메타광고', '메타광고'),
    '스레드': counter(row, '스레드', '스레드'),
    '인스타': counter(row, '인스타', '인스타'),
    '직접': counter(row, '직접', '직접'),
    '기타': counter(row, '기타', '기타'),
    '폼 시작': counter(row, '폼_시작', '폼 시작'),
  };
}

export function statInquiry(row) {
  const created = row.created_time || row['접수일시'];
  return {
    d: kstDay(created),
    status: textCol(row, '진행_상태', '진행 상태'),
    grade: textCol(row, '등급', '등급'),
    source: textCol(row, '유입_경로', '유입 경로'),
    campaign: textCol(row, 'utm_캠페인', 'UTM 캠페인'),
    content: textCol(row, 'utm_콘텐츠', 'UTM 콘텐츠'),
    loss: textCol(row, '실패_사유', '실패 사유'),
    heard: textCol(row, '알게_된_경로', '알게 된 경로'),
    meet: dateCol(row, '미팅일_start', 'date:미팅일:start'),
    quote: dateCol(row, '견적일_start', 'date:견적일:start'),
    sample: dateCol(row, '샘플일_start', 'date:샘플일:start'),
    win: dateCol(row, '수주일_start', 'date:수주일:start'),
    qty: num0(row['총_수량'] != null && row['총_수량'] !== '' ? row['총_수량'] : prop(row, '총 수량')),
  };
}
