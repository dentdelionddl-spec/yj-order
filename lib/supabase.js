// 서버 전용 Supabase 접근. 서비스 롤 키는 이 모듈 밖으로 나가지 않는다.
// 테이블은 notion 스키마에 있고 Data API에 노출돼 있지 않다.
// 마이그레이션이 public 뷰(security_invoker)와 RPC를 만든 뒤에만 호출이 성공한다.

export const INQUIRY_VIEW = 'oem_inquiries_yj';
export const VISIT_VIEW = 'visit_stats_yj';
export const BUCKET = 'notion-files';
const OBJECT_PREFIX = 'oem_inquiries_yj/';

export function requireConfig() {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
  if (!url || !key) {
    const err = new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set');
    err.status = 500;
    throw err;
  }
  return { url, key };
}

// sb_secret_ / sb_publishable_ keys are not JWTs. PostgREST and Storage return
// PGRST301 if they are also sent as Authorization: Bearer. Bearer is only for
// legacy service-role JWTs (eyJ...).
export function authHeaders(key) {
  const headers = { apikey: key };
  if (typeof key === 'string' && key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;
  return headers;
}

function errorMessage(data, fallback) {
  if (data && typeof data === 'object') return data.message || data.error || data.hint || fallback || 'supabase error';
  if (typeof data === 'string' && data.trim()) return data.trim().slice(0, 300);
  return fallback || 'supabase error';
}

export async function rest(pathname, opts = {}) {
  const { url, key } = requireConfig();
  const u = new URL(url + '/rest/v1/' + pathname);
  if (opts.query) {
    for (const [k, v] of Object.entries(opts.query)) {
      if (v != null && v !== '') u.searchParams.set(k, String(v));
    }
  }
  const headers = { ...authHeaders(key), Accept: 'application/json' };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.prefer) headers.Prefer = opts.prefer;
  const r = await fetch(u, {
    method: opts.method || 'GET',
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await r.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  if (!r.ok) {
    const err = new Error(errorMessage(data, r.statusText));
    err.status = 502;
    err.upstream = r.status;
    throw err;
  }
  return data;
}

export function rpc(name, args) {
  return rest('rpc/' + name, { method: 'POST', body: args || {}, prefer: 'return=representation' });
}

// 스토리지 객체 키. 버킷 접두사·이 프로젝트의 Storage URL도 받되, Y&J 문의 접두사만 허용한다.
export function normalizeObjectPath(input) {
  if (input == null) return null;
  let p = String(input).trim();
  if (!p) return null;
  if (/^https?:\/\//i.test(p)) {
    let u;
    try { u = new URL(p); } catch { return null; }
    let allowed = '';
    try { allowed = new URL(String(process.env.SUPABASE_URL || '')).host; } catch { return null; }
    if (u.protocol !== 'https:' || !allowed || u.host !== allowed) return null;
    const m = u.pathname.match(/\/storage\/v1\/object\/(?:(?:sign|public|authenticated)\/)?notion-files\/(.+)$/);
    if (!m) return null;
    try { p = decodeURIComponent(m[1]); } catch { return null; }
  }
  p = p.replace(/^notion-files\//, '').replace(/^\/+/, '');
  if (p.includes('..') || p.includes('\\') || p.includes('\0') || p.includes('?') || p.includes('#')) return null;
  if (!p.startsWith(OBJECT_PREFIX)) return null;
  const restPath = p.slice(OBJECT_PREFIX.length);
  const slash = restPath.indexOf('/');
  if (slash <= 0) return null;
  const id = restPath.slice(0, slash);
  const file = restPath.slice(slash + 1);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  if (!file || file.includes('/') || !/^[A-Za-z0-9._-]{1,180}$/.test(file)) return null;
  return OBJECT_PREFIX + id + '/' + file;
}

export function storagePathFromFiles(files) {
  if (!Array.isArray(files)) return [];
  return files
    .map((f, i) => {
      if (typeof f === 'string') return { idx: i, path: normalizeObjectPath(f) };
      if (f && typeof f === 'object') return { idx: Number.isFinite(f.idx) ? f.idx : i, path: normalizeObjectPath(f.path) };
      return { idx: i, path: null };
    })
    .filter((f) => f.path)
    .sort((a, b) => a.idx - b.idx)
    .map((f) => f.path);
}

function encodedObjectUrl(objectPath) {
  const { url } = requireConfig();
  const safe = normalizeObjectPath(objectPath);
  if (!safe) {
    const err = new Error('bad path');
    err.status = 400;
    throw err;
  }
  return url + '/storage/v1/object/' + BUCKET + '/' + safe.split('/').map(encodeURIComponent).join('/');
}

export async function uploadObject(objectPath, bytes, contentType) {
  const { key } = requireConfig();
  const u = encodedObjectUrl(objectPath);
  const r = await fetch(u, {
    method: 'POST',
    headers: {
      ...authHeaders(key),
      'Content-Type': contentType || 'application/octet-stream',
      'x-upsert': 'true',
      'cache-control': 'private, max-age=3600',
    },
    body: bytes,
  });
  if (!r.ok) {
    const t = await r.text();
    const err = new Error('storage upload failed');
    err.status = 502;
    err.detail = t.slice(0, 300);
    throw err;
  }
}

export async function downloadObject(objectPath) {
  const { key } = requireConfig();
  const safe = normalizeObjectPath(objectPath);
  if (!safe) {
    const err = new Error('bad path');
    err.status = 400;
    throw err;
  }
  const r = await fetch(encodedObjectUrl(safe), { headers: authHeaders(key) });
  if (!r.ok) {
    const err = new Error('storage fetch failed');
    err.status = 502;
    err.upstream = r.status;
    throw err;
  }
  const buf = Buffer.from(await r.arrayBuffer());
  return { buf, contentType: r.headers.get('content-type') || '', path: safe };
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v) {
  return UUID_RE.test(String(v || ''));
}
