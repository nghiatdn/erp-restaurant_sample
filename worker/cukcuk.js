// Lấy hóa đơn từ CukCuk Open API.
import { START, RATE, J, norm, num, vnNow, channel, init, setMeta, getMeta } from './lib.js';
const API = 'https://graphapi.cukcuk.vn';
const MAX_PAGES = 3, MAX_DETAIL = 10;   // giữ dưới giới hạn 50 lần gọi ra ngoài của gói miễn phí
const low = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k.toLowerCase(), v]));
// Tài liệu CukCuk không ghi múi giờ: không có đuôi múi giờ thì hiểu là giờ Việt Nam.
const vnDay = s => /(Z|[+-]\d\d:?\d\d)$/.test(s) ? new Date(Date.parse(s) + 7 * 36e5).toISOString().slice(0, 10) : String(s).slice(0, 10);

const ERR = { 1: 'Tham số không hợp lệ', 2: 'Sai Domain (mã nhà hàng)', 3: 'Sai AppID', 4: 'Sai Secret Key hoặc chữ ký hết hạn', 5: 'Vượt số dòng mỗi trang', 6: 'Ngày giờ không hợp lệ', 7: 'Kết nối API trên CukCuk đang tắt, cần bật lại', 102: 'CukCuk đang xử lý yêu cầu trước' };
async function call(url, opt, tries = 3) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, opt);
    const text = await r.text();
    let j; try { j = low(JSON.parse(text)); } catch { throw new Error(`CukCuk trả về HTTP ${r.status}, không đọc được`); }
    if (r.ok && j.success) return j.data;
    if (+j.errortype === 102 && i < tries) { await new Promise(s => setTimeout(s, 1500)); continue; }
    throw new Error(`CukCuk báo lỗi ${j.errortype ?? r.status}: ${ERR[j.errortype] || j.errormessage || 'HTTP ' + r.status}`);
  }
}
async function login(env) {
  for (const k of ['CUKCUK_APPID', 'CUKCUK_DOMAIN', 'CUKCUK_SECRET']) if (!env[k]) throw new Error('Chưa đặt secret ' + k);
  const p = { AppID: env.CUKCUK_APPID.trim(), Domain: env.CUKCUK_DOMAIN.trim(), LoginTime: new Date().toISOString() };
  const e = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', e.encode(env.CUKCUK_SECRET.trim()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, e.encode(JSON.stringify(p))))].map(b => b.toString(16).padStart(2, '0')).join('');
  const d = low(await call(API + '/api/Account/Login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...p, SignatureInfo: sig }) }));
  return { Authorization: 'Bearer ' + d.accesstoken, CompanyCode: d.companycode, 'Content-Type': 'application/json', Accept: 'application/json' };
}

export async function sync(env) {
  const db = env.DB;
  if (!db) throw new Error('Chưa gắn D1 với tên DB');
  await init(db);
  try {
    const H = await login(env), m = await getMeta(db);
    const since = m.full === '1' ? new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 19) : START + 'T00:00:00';
    // Đọc riêng hoá đơn không gắn khách và có gắn khách. Mỗi nhóm luôn đọc trang 1, rồi đọc tiếp từ chỗ lần trước dừng.
    const rows = [], cur = {}; let done = true;
    for (const kh of [false, true]) {
      const key = 'cursor' + (kh ? 1 : 0); let page = 1, next = Math.max(2, +m[key] || 2), end = false;
      for (let i = 0; i < MAX_PAGES && !end; i++) {
        const list = (await call(API + '/api/v1/sainvoices/paging', { method: 'POST', headers: H, body: JSON.stringify({ Page: page, Limit: 100, BranchId: null, HaveCustomer: kh, LastSyncDate: since }) })) || [];
        rows.push(...list.map(low));
        if (list.length < 100) { end = true; next = page === 1 ? 2 : Math.max(2, page - 1); }
        else { page = page === 1 ? next : page + 1; next = page; }
      }
      cur[key] = String(next); if (!end) done = false;
    }
    const seen = new Set();
    const heads = rows.filter(r => r.refid && !seen.has(r.refid) && seen.add(r.refid)).map(r => {
      const day = vnDay(r.refdate), total = num(r.totalamount);
      return [r.refid, r.refno || '', day, num(r.ordertype), num(r.paymentstatus), total, [day, r.ordertype, r.paymentstatus, total].join('|')];
    }).filter(r => r[2] >= START);
    if (heads.length) await db.prepare(`INSERT INTO inv(id,no,day,type,status,total,sig,need) SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]'),json_extract(value,'$[4]'),json_extract(value,'$[5]'),json_extract(value,'$[6]'),1 FROM json_each(?) WHERE true
      ON CONFLICT(id) DO UPDATE SET need=CASE WHEN inv.sig<>excluded.sig THEN 1 ELSE inv.need END,no=excluded.no,day=excluded.day,type=excluded.type,status=excluded.status,total=excluded.total,sig=excluded.sig`).bind(JSON.stringify(heads)).run();

    const todo = (await db.prepare(`SELECT id,type,total FROM inv WHERE need=1 AND status IN (1,2,3) ORDER BY day DESC LIMIT ?`).bind(MAX_DETAIL).all()).results;
    const lines = [], ok = []; let fail = null;
    for (const v of todo) {
      try {
        const d = low(await call(`${API}/api/v1/sainvoices/detail/${encodeURIComponent(v.id)}`, { headers: H }));
        const L = split((d.sainvoicedetails || []).map(low), v);
        lines.push(...L.lines); ok.push([v.id, L.warn]);
      } catch (e) { fail = e; break; }
    }
    if (ok.length) {
      const j = JSON.stringify(ok);
      await db.batch([
        db.prepare(`DELETE FROM line WHERE inv IN (SELECT json_extract(value,'$[0]') FROM json_each(?))`).bind(j),
        db.prepare(`INSERT INTO line SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]'),json_extract(value,'$[4]'),json_extract(value,'$[5]'),json_extract(value,'$[6]'),json_extract(value,'$[7]') FROM json_each(?)`).bind(JSON.stringify(lines)),
        db.prepare(`UPDATE inv SET need=0,warn=(SELECT json_extract(value,'$[1]') FROM json_each(?1) WHERE json_extract(value,'$[0]')=inv.id) WHERE id IN (SELECT json_extract(value,'$[0]') FROM json_each(?1))`).bind(j),
      ]);
    }
    await setMeta(db, { last_ok: vnNow(), ...cur, ...(done ? { full: '1' } : {}), error: fail ? fail.message : '' });
    return { hoa_don: heads.length, chi_tiet: ok.length, con_lai: todo.length === MAX_DETAIL || !done };
  } catch (e) {
    await setMeta(db, { error: e.message, last_err: vnNow() });
    throw e;
  }
}

// Chia tổng hoá đơn (gồm thuế) về từng món theo tỷ trọng tiền món + thuế.
function split(D, v) {
  const L = D.filter(x => +x.refdetailtype !== 4).map(x => {
    const ch = channel(v.type, x.itemname, x.itemcode, x.inventoryitemtype);
    const base = num(x.amount) - num(x.promotionamount);
    const tax = x.taxamount != null ? num(x.taxamount) : base * (x.taxrate != null ? num(x.taxrate) / 100 : RATE[ch]);
    return { x, ch, base, tax };
  });
  const sum = L.reduce((s, l) => s + l.base + l.tax, 0);
  if (!(sum > 0)) return { warn: v.total ? 1 : 0, lines: v.total ? [[v.id, 'khong ro', 'Không rõ món', '', 'X', 0, v.total, v.total / 1.08]] : [] };
  const f = v.total / sum;
  return { warn: Math.abs(f - 1) > 0.02 ? 1 : 0, lines: L.map(l => [v.id, norm(l.x.itemname), String(l.x.itemname || '').trim(), l.x.unitname || '', l.ch, num(l.x.quantity), (l.base + l.tax) * f, l.base * f]) };
}


