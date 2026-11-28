// 오더문의 → Supabase 저장 (Vercel Serverless Function)
// 환경변수: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SURVEY_SECRET (필수)
//          SLACK_WEBHOOK_URL (선택)
//          LEGACY_SURVEY_SECRET (선택 — 응답 서명에는 쓰지 않는다. 설문 검증용)

import { randomUUID } from 'node:crypto';
import { bucket } from './visit.js';
import { INQUIRY_VIEW, requireConfig, rest, rpc, uploadObject } from '../lib/supabase.js';
import { orderNo as makeOrderNo, toInquiryRow } from '../lib/rows.js';
import { surveyConfigured, surveyToken } from '../lib/survey.js';

const MIN_PER_UNIT = 100;
const ITEMS = ['잠옷·파자마', '잠옷원피스', '셔츠·남방', '밴딩슬랙스', '반팔티', '기타'];
const FABRIC = ['확정', '미확정', '공장 소싱 요청'];
const ASSET = ['실물 샘플', '도식화·작업지시서', '사진·이미지만', '없음'];
const SOURCE = ['메타광고', '스레드', '인스타', '직접입력', '기타'];
const GRADE = ['A', 'B', 'C'];
const QCWAY = ['자체검사', '외부검사', '공장 기준 위임'];
const MIME = { 'image/jpeg': 'image/jpeg', 'image/jpg': 'image/jpeg', 'image/png': 'image/png', 'image/webp': 'image/webp', 'image/gif': 'image/gif' };
const ADMIN_URL = 'https://yj-order.vercel.app/admin.html';

const txt = (v, max = 300) => String(v == null ? '' : v).trim().slice(0, max);
const num = (v) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const clamp = (v, lo, hi) => Math.min(Math.max(num(v) || lo, lo), hi);
const pick = (v, list) => (list.includes(v) ? v : null);

const hits = new Map();
export function __resetHits() { hits.clear(); }
function tooMany(ip) {
  const now = Date.now();
  const rec = (hits.get(ip) || []).filter((t) => now - t < 60000);
  rec.push(now);
  hits.set(ip, rec);
  if (hits.size > 500) hits.clear();
  return rec.length > 5;
}

function safeFile(name, idx) {
  const base = String(name || 'image.jpg').split(/[/\\]/).pop();
  let cleaned = base.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 80);
  if (!cleaned || !/[A-Za-z0-9]/.test(cleaned)) cleaned = 'image.jpg';
  if (!/\.[A-Za-z0-9]+$/.test(cleaned)) cleaned += '.jpg';
  return String(idx).padStart(2, '0') + '_' + cleaned;
}

async function uploadOne(id, img, idx) {
  const mime = MIME[txt(img && img.mime, 40).toLowerCase()] || 'image/jpeg';
  const bytes = Buffer.from(String((img && img.data) || ''), 'base64');
  if (!bytes.length || bytes.length > 4 * 1024 * 1024) return null;
  const name = safeFile(img && img.name, idx);
  const path = 'oem_inquiries_yj/' + id + '/' + name;
  await uploadObject(path, bytes, mime);
  return {
    idx,
    name: txt(img && img.name, 80) || name,
    path: 'notion-files/' + path,
    prop: '상품 이미지',
    size: bytes.length,
    content_type: mime,
  };
}

async function notifySlack(o) {
  const url = process.env.SLACK_WEBHOOK_URL;
  if (!url) return;
  const icon = { A: '🔥', B: '🟢', C: '⚪' }[o.grade] || '🔔';
  const lines = o.lines.filter(([, v]) => v).map(([k, v]) => '*' + k + '*  ' + v).join('\n');
  const body = {
    text: icon + ' 새 문의 ' + (o.orderNo || '') + ' · ' + o.grade + '등급 · ' + o.brand,
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: icon + ' 새 문의 · ' + o.grade + '등급' } },
      { type: 'section', text: { type: 'mrkdwn', text: '*' + o.brand + '*' + (o.orderNo ? '  `' + o.orderNo + '`' : '') + '\n' + lines } },
      { type: 'actions', elements: [{ type: 'button', text: { type: 'plain_text', text: '관리자에서 보기' }, url: o.admin, style: 'primary' }] },
    ],
  };
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 3000);
  try {
    await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ac.signal });
  } catch (e) { console.error('slack notify failed', e); } finally { clearTimeout(t); }
}

function readNo(data) {
  const raw = (data && typeof data === 'object') ? (data.yj_next_inquiry_no ?? data.no) : data;
  const no = Math.trunc(Number(raw));
  if (!Number.isFinite(no) || no <= 0) {
    const err = new Error('inquiry number failed');
    err.status = 502;
    throw err;
  }
  return no;
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  try { requireConfig(); } catch (e) {
    return res.status(e.status || 500).json({ error: e.message });
  }
  if (!surveyConfigured()) return res.status(500).json({ error: 'SURVEY_SECRET not set' });

  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (tooMany(ip)) return res.status(429).json({ error: 'too many requests' });

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  if (!b || typeof b !== 'object') return res.status(400).json({ error: 'bad body' });

  if (txt(b.company_addr)) return res.status(200).json({ ok: true, no: null });

  const brand = txt(b.brand, 60);
  const manager = txt(b.manager, 30);
  const phone = txt(b.phone, 30);
  if (!brand || !manager || !phone) return res.status(400).json({ error: 'required fields missing' });

  const items = Array.isArray(b.items) ? b.items.filter((i) => ITEMS.includes(i)).slice(0, 6) : [];
  const qcWays = Array.isArray(b.qcWays) ? b.qcWays.filter((i) => QCWAY.includes(i)).slice(0, 3) : [];

  const styles = clamp(b.styles, 1, 99);
  const colors = clamp(b.colors, 1, 99);
  const sizes = clamp(b.sizes, 1, 99);
  const minUnit = (colors === 1 && sizes === 1) ? 200 : MIN_PER_UNIT;
  const perUnit = clamp(b.perUnit, minUnit, 100000);
  const qty = styles * colors * sizes * perUnit;
  const moqOk = perUnit >= minUnit;
  const rowsText = styles + '스타일 × ' + colors + '컬러 × ' + sizes + '사이즈 × ' + perUnit.toLocaleString() + '장 = 총 ' + qty.toLocaleString() + '장';

  const email = txt(b.email, 60);
  const utm = (b.utm && typeof b.utm === 'object') ? b.utm : {};
  const srcBucket = bucket(utm.ref, req.headers && req.headers.host, utm);
  const source = srcBucket === '직접' || !srcBucket ? '직접입력' : (pick(srcBucket, SOURCE) || '기타');
  let brandUrl = txt(b.brandUrl, 200);
  if (brandUrl && !/^https?:\/\//i.test(brandUrl)) brandUrl = 'https://' + brandUrl;
  if (brandUrl && !/^https?:\/\/[^\s.]+\.[^\s]+$/i.test(brandUrl)) brandUrl = '';
  const firstRaw = txt(utm.first, 10);
  const firstDay = /^\d{4}-\d{2}-\d{2}$/.test(firstRaw) ? firstRaw : '';
  const dueRaw = txt(b.due, 10);
  const due = (dueRaw.length === 10 && dueRaw[4] === '-' && dueRaw[7] === '-' && !isNaN(Date.parse(dueRaw))) ? dueRaw : '';
  const grade = pick(b.grade, GRADE) || 'B';

  const id = randomUUID();
  try {
    const no = readNo(await rpc('yj_next_inquiry_no', {}));
    const orderNo = makeOrderNo(no);
    let files = [];
    try {
      const imgs = Array.isArray(b.images) ? b.images.slice(0, 5) : [];
      if (imgs.length) {
        files = (await Promise.all(imgs.map((img, i) => uploadOne(id, img, i).catch((e) => {
          console.error('image upload skipped', e && e.detail ? e.detail : e);
          return null;
        })))).filter(Boolean);
      }
    } catch (e) { console.error('image upload skipped', e); }

    const row = toInquiryRow({
      id, no, orderNo, brand, manager, phone, email, kakao: txt(b.kakao, 40),
      grade, items, qcWays, styles, colors, sizes, qty, moqOk, compose: rowsText, source, brandUrl,
      utmSource: txt(utm.source, 100), utmMedium: txt(utm.medium, 100),
      utmCampaign: txt(utm.campaign, 200), utmContent: txt(utm.content, 200),
      firstDay, due, fabric: pick(txt(b.fabric), FABRIC) || '', asset: pick(txt(b.asset), ASSET) || '',
      price: txt(b.price, 40), channel: txt(b.channel, 60),
      material: txt(b.material, 1900), detailSpec: txt(b.detailSpec, 1900), sizeSpec: txt(b.sizeSpec, 1900),
      sewing: txt(b.sewing, 1900), packing: txt(b.packing, 1900), qc: txt(b.qc, 1900), detail: txt(b.detail, 1900),
      files,
    });
    await rest(INQUIRY_VIEW, { method: 'POST', prefer: 'return=minimal', body: row });

    await notifySlack({
      grade, brand, orderNo, admin: ADMIN_URL,
      lines: [
        ['담당자', manager + ' · ' + phone],
        ['품목', items.join(', ')],
        ['수량', rowsText + (moqOk ? '' : ' (MOQ 미달)')],
        ['최종 납기', due],
        ['원단', txt(b.fabric)],
        ['보유 자료', txt(b.asset)],
        ['희망 단가', txt(b.price, 40)],
        ['브랜드 URL', brandUrl],
        ['유입', source + (utm.campaign ? ' · ' + txt(utm.campaign, 80) : '') + (utm.content ? ' / ' + txt(utm.content, 80) : '')],
      ],
    });

    const tk = surveyToken(process.env.SURVEY_SECRET, id);
    return res.status(200).json({ ok: true, no, orderNo, id, tk });
  } catch (e) {
    console.error(e);
    return res.status(e.status || 500).json({ error: e.status === 500 ? e.message : (e.message || 'server error') });
  }
}
