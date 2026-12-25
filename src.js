// Quản lý Miyako: Cloudflare Worker + D1. Tự lấy hóa đơn CukCuk, tính doanh thu, cost, kho và loss.
// Cách cài: README.md. Không ghi khóa hay giá cost vào file này.
const START = '2026-12-01';      // lấy dữ liệu từ ngày này
const API = 'https://graphapi.cukcuk.vn';
const MAX_PAGES = 3, MAX_DETAIL = 10;   // giữ dưới giới hạn 50 lần gọi ra ngoài của gói miễn phí
const RATE = { T: 0.05, U: 0.10, O: 0.08, A: 0.08 };
const DRINK_NAMES = /*DRINKS*/[];

const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
const DRINKS = new Set(DRINK_NAMES.map(norm));
const num = v => Number.isFinite(+v) ? +v : 0;
const low = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k.toLowerCase(), v]));
const vnNow = () => new Date(Date.now() + 7 * 36e5).toISOString();
// Tài liệu CukCuk không ghi múi giờ: không có đuôi múi giờ thì hiểu là giờ Việt Nam.
const vnDay = s => /(Z|[+-]\d\d:?\d\d)$/.test(s) ? new Date(Date.parse(s) + 7 * 36e5).toISOString().slice(0, 10) : String(s).slice(0, 10);

function channel(orderType, name, code, kind) {
  const n = norm(name), c = norm(code);
  if (orderType === 2 || orderType === 3 || /take ?a?way|mang ve/.test(n)) return 'T';
  if (/omakase/.test(n) || ['om2', 'om3', 'omm', 'comka', 'djkj'].includes(c)) return 'O';
  if ([5, 6, 10].includes(+kind) || DRINKS.has(n)) return 'U';
  return 'A';
}

let ready = false;
async function init(db) {
  if (ready) return;
  await db.batch([
    `CREATE TABLE IF NOT EXISTS inv(id TEXT PRIMARY KEY, no TEXT, day TEXT, type INTEGER, status INTEGER, total REAL, sig TEXT, need INTEGER DEFAULT 1, warn INTEGER DEFAULT 0)`,
    `CREATE INDEX IF NOT EXISTS inv_day ON inv(day)`,
    `CREATE TABLE IF NOT EXISTS line(inv TEXT, k TEXT, name TEXT, unit TEXT, ch TEXT, qty REAL, gross REAL, net REAL)`,
    `CREATE INDEX IF NOT EXISTS line_inv ON line(inv)`,
    `CREATE TABLE IF NOT EXISTS cost(k TEXT PRIMARY KEY, name TEXT, unit_cost REAL)`,
    `CREATE TABLE IF NOT EXISTS ing(id INTEGER PRIMARY KEY, name TEXT UNIQUE, unit TEXT, loss REAL DEFAULT 0, price REAL DEFAULT 0, price0 REAL DEFAULT 0, grp TEXT DEFAULT 'B', lead INTEGER DEFAULT 2, keep INTEGER DEFAULT 3)`,
    `CREATE TABLE IF NOT EXISTS rec(k TEXT, ing INTEGER, net REAL, PRIMARY KEY(k, ing))`,
    `CREATE TABLE IF NOT EXISTS mv(id INTEGER PRIMARY KEY, day TEXT, type TEXT, ing INTEGER, qty REAL, price REAL, note TEXT, who TEXT, at TEXT)`,
    `CREATE INDEX IF NOT EXISTS mv_day ON mv(day)`,
    `CREATE TABLE IF NOT EXISTS cnt(day TEXT, ing INTEGER, whole REAL, prep REAL, who TEXT, at TEXT, PRIMARY KEY(day, ing))`,
    `CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT)`,
  ].map(s => db.prepare(s)));
  ready = true;
}
const setMeta = (db, o) => db.prepare(`INSERT OR REPLACE INTO meta SELECT key,value FROM json_each(?)`).bind(JSON.stringify(o)).run();
const getMeta = async db => Object.fromEntries((await db.prepare('SELECT k,v FROM meta').all()).results.map(r => [r.k, r.v]));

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

async function sync(env) {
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


// Giá nhập đổi thì cost món đổi theo: cộng phần chênh so với giá lúc lập cost.
const DELTA = `SELECT r.k,SUM(r.net/(1-g.loss)*(g.price-g.price0)) d FROM rec r JOIN ing g ON g.id=r.ing GROUP BY r.k`;
const SOLD = `i.status IN (1,2,3) AND i.need=0`;

async function data(env, month) {
  const db = env.DB;
  const [a, b, c, w] = await db.batch([
    db.prepare(`SELECT i.day d,l.ch c,l.name n,l.k k,l.unit u,SUM(l.qty) q,SUM(l.gross) g,SUM(l.net) t,c.unit_cost+COALESCE(x.d,0) p FROM line l JOIN inv i ON i.id=l.inv LEFT JOIN cost c ON c.k=l.k LEFT JOIN (${DELTA}) x ON x.k=l.k WHERE i.status IN (1,2,3) AND i.need=0 AND i.day LIKE ? GROUP BY i.day,l.ch,l.k`).bind(month + '-%'),
    db.prepare(`SELECT day d,SUM(total) g,COUNT(*) n,SUM(CASE WHEN need=1 THEN total ELSE 0 END) w,SUM(CASE WHEN need=0 THEN warn ELSE 0 END) r FROM inv WHERE status IN (1,2,3) AND day LIKE ? GROUP BY day`).bind(month + '-%'),
    db.prepare(`SELECT k,v FROM meta`),
    db.prepare(`SELECT no,day d,total FROM inv WHERE warn=1 AND need=0 AND status IN (1,2,3) AND day LIKE ? ORDER BY day LIMIT 50`).bind(month + '-%'),
  ]);
  return { rows: a.results, days: b.results, warns: w.results, meta: Object.fromEntries(c.results.map(r => [r.k, r.v])), today: vnNow().slice(0, 10), start: START };
}

/* ---------- Kho & loss ----------
   net  = lượng lên đĩa mỗi đơn vị bán; lượng trừ kho = net / (1 - loss chuẩn).
   Đếm kho = tồn cuối ngày. Tồn = lần đếm gần nhất + nhập - hủy - bán kể từ sau ngày đếm. */
export function stockCalc({ ings, cnts, mvs, uses, today, month }) {
  const by = (rows) => rows.reduce((m, r) => ((m[r.ing] ??= []).push(r), m), {});
  const C = by(cnts), M = by(mvs), U = by(uses);
  return ings.map(g => {
    const y = 1 - g.loss, inR = (r, a, b) => r.day > a && r.day <= b;
    const sum = (rows, f, a, b) => (rows || []).reduce((s, r) => s + (inR(r, a, b) ? f(r) : 0), 0);
    const inn = (a, b) => sum(M[g.id], r => r.type === 'in' ? r.qty : 0, a, b), out = (a, b) => sum(M[g.id], r => r.type === 'waste' ? r.qty : 0, a, b), net = (a, b) => sum(U[g.id], r => r.net, a, b);
    const cs = (C[g.id] || []).map(c => ({ day: c.day, q: c.whole + c.prep / y })).sort((a, b) => a.day < b.day ? -1 : 1);
    const last = cs.at(-1), r = { id: g.id, name: g.name, unit: g.unit, grp: g.grp, loss: g.loss, price: g.price, lead: g.lead, keep: g.keep, count_day: last?.day ?? null, stock: null, days: null, order: 0 };
    // 7 ngày trọn gần nhất, không tính hôm nay vì chưa bán xong.
    const yest = new Date(Date.parse(today) - 864e5).toISOString().slice(0, 10), from = new Date(Date.parse(yest) - 7 * 864e5).toISOString().slice(0, 10);
    r.avg = net(from, yest) / y / 7;
    if (last) {
      r.stock = last.q + inn(last.day, today) - out(last.day, today) - net(last.day, today) / y;
      if (r.avg > 0) { r.days = r.stock / r.avg; r.order = Math.max(0, r.avg * (g.lead + g.keep) - r.stock); if (r.days > g.lead + 1) r.order = 0; }
    }
    // Loss: so từng cặp lần đếm liền nhau, lần sau nằm trong tháng đang xem.
    let gap = 0, n = 0, raw = 0, pairs = 0, lastGap = null;
    for (let i = 1; i < cs.length; i++) {
      const p = cs[i - 1], c = cs[i]; if (!c.day.startsWith(month)) continue;
      const nn = net(p.day, c.day), avail = p.q + inn(p.day, c.day) - out(p.day, c.day);
      lastGap = { from: p.day, to: c.day, gap: avail - nn / y - c.q }; gap += lastGap.gap; n += nn; raw += avail - c.q; pairs++;
    }
    r.l = pairs ? { gap, money: gap * g.price, real: raw > 0 && n > 0 ? 1 - n / raw : null, waste: out(month + '-00', month + '-31'), pairs, last: lastGap } : null;
    return r;
  });
}
async function stock(env, month) {
  const db = env.DB, today = vnNow().slice(0, 10);
  // Đủ để lấy lần đếm trước đầu tháng; đếm cách nhau quá 45 ngày thì coi như bắt đầu lại.
  const a = new Date(Math.min(Date.parse(month + '-01') - 45 * 864e5, Date.parse(today) - 45 * 864e5)).toISOString().slice(0, 10);
  const [g, c, m, u, un, w] = await db.batch([
    db.prepare('SELECT * FROM ing ORDER BY grp,id'),
    db.prepare('SELECT * FROM cnt WHERE day>=?').bind(a),
    db.prepare('SELECT * FROM mv WHERE day>=?').bind(a),
    db.prepare(`SELECT i.day,r.ing,SUM(l.qty*r.net) net FROM inv i JOIN line l ON l.inv=i.id JOIN rec r ON r.k=l.k WHERE i.day>=? AND ${SOLD} GROUP BY i.day,r.ing`).bind(a),
    db.prepare(`SELECT l.name n,SUM(l.gross) g FROM inv i JOIN line l ON l.inv=i.id WHERE i.day LIKE ? AND ${SOLD} AND l.ch<>'U' AND l.k NOT IN (SELECT k FROM rec) AND l.k NOT IN (SELECT k FROM cost) GROUP BY l.k ORDER BY g DESC LIMIT 30`).bind(month + '-%'),
    db.prepare('SELECT COUNT(*) n FROM inv WHERE need=1 AND status IN (1,2,3)'),
  ]);
  return { today, items: stockCalc({ ings: g.results, cnts: c.results, mvs: m.results, uses: u.results, today, month }), unmapped: un.results, waiting: w.results[0].n,
    moves: m.results.filter(r => r.day.startsWith(month)).sort((x, y) => y.id - x.id).slice(0, 200), counts: c.results.filter(r => r.day === today) };
}

const isDay = d => /^\d{4}-\d\d-\d\d$/.test(d || '') && d <= vnNow().slice(0, 10);
const pos = v => { const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 1e10) throw new Bad('Số không hợp lệ'); return n; };
class Bad extends Error {}
async function post(path, b, env, role) {
  const db = env.DB, now = vnNow(), who = role === 'chu' ? 'Chủ' : 'Bếp';
  const has = async id => { const g = await db.prepare('SELECT * FROM ing WHERE id=?').bind(+b.ing || +id || 0).first(); if (!g) throw new Bad('Chưa chọn nguyên liệu'); return g; };
  if (path === '/api/move') {
    if (!isDay(b.day)) throw new Bad('Ngày không hợp lệ');
    if (!['in', 'waste'].includes(b.type)) throw new Bad('Loại phiếu không hợp lệ');
    const g = await has(), q = pos(b.qty), p = b.price ? pos(b.price) : null; if (!q) throw new Bad('Chưa nhập số lượng');
    const S = [db.prepare('INSERT INTO mv(day,type,ing,qty,price,note,who,at) VALUES(?,?,?,?,?,?,?,?)').bind(b.day, b.type, g.id, q, p, String(b.note || '').slice(0, 200), who, now)];
    if (b.type === 'in' && p) S.push(db.prepare(`UPDATE ing SET price=? WHERE id=? AND NOT EXISTS(SELECT 1 FROM mv WHERE ing=? AND type='in' AND price>0 AND day>?)`).bind(p, g.id, g.id, b.day));
    await db.batch(S); return { ok: 1 };
  }
  if (path === '/api/count') {
    if (!isDay(b.day)) throw new Bad('Ngày không hợp lệ');
    const rows = (b.items || []).map(x => [b.day, +x.ing, pos(x.whole || 0), pos(x.prep || 0), who, now]); if (!rows.length) throw new Bad('Chưa đếm nguyên liệu nào');
    await db.prepare(`INSERT OR REPLACE INTO cnt SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]'),json_extract(value,'$[4]'),json_extract(value,'$[5]') FROM json_each(?) WHERE json_extract(value,'$[1]') IN (SELECT id FROM ing)`).bind(JSON.stringify(rows)).run();
    return { ok: rows.length };
  }
  if (role !== 'chu') return null;
  if (path === '/api/unmove') { await db.prepare('DELETE FROM mv WHERE id=?').bind(+b.id).run(); return { ok: 1 }; }
  if (path === '/api/sync') return sync(env);
  if (path === '/api/cost') {
    const d = await db.prepare(`SELECT d FROM (${DELTA}) WHERE k=?`).bind(norm(b.name)).first();
    if (!b.name) throw new Bad('Thiếu tên món');
    await db.prepare('INSERT OR REPLACE INTO cost VALUES(?,?,?)').bind(norm(b.name), String(b.name), pos(b.cost) - (d?.d || 0)).run(); return { ok: 1 };
  }
  if (path === '/api/ing') {
    const n = String(b.name || '').trim(), loss = pos(b.loss) / 100; if (!n) throw new Bad('Chưa nhập tên'); if (loss >= 1) throw new Bad('Loss phải dưới 100%');
    const v = [n, b.unit === 'con' ? 'con' : 'kg', loss, pos(b.price), b.grp === 'A' ? 'A' : 'B', Math.round(pos(b.lead)), Math.round(pos(b.keep))];
    if (b.id) await db.prepare('UPDATE ing SET name=?,unit=?,loss=?,price=?,grp=?,lead=?,keep=? WHERE id=?').bind(...v, +b.id).run();
    else await db.prepare('INSERT INTO ing(name,unit,loss,price,price0,grp,lead,keep) VALUES(?1,?2,?3,?4,?4,?5,?6,?7)').bind(...v).run();
    return { ok: 1 };
  }
  if (path === '/api/recipe') {
    const k = norm(b.name); if (!k) throw new Bad('Thiếu tên món'); const g = await has(), net = pos(b.net);
    await (net ? db.prepare('INSERT OR REPLACE INTO rec VALUES(?,?,?)').bind(k, g.id, net) : db.prepare('DELETE FROM rec WHERE k=? AND ing=?').bind(k, g.id)).run(); return { ok: 1 };
  }
  if (path === '/api/seed') {
    if (!Array.isArray(b.ing) || !Array.isArray(b.rec) || !Array.isArray(b.cost)) throw new Bad('File không đúng');
    if ((await db.prepare('SELECT COUNT(*) n FROM ing').first()).n) throw new Bad('Đã có dữ liệu nguyên liệu, không nạp lại.');
    const J = i => `json_extract(value,'$[${i}]')`;
    await db.batch([
      db.prepare(`INSERT INTO ing(name,unit,loss,price,price0,grp) SELECT ${J(0)},${J(1)},${J(2)},${J(3)},${J(3)},${J(4)} FROM json_each(?)`).bind(JSON.stringify(b.ing)),
      db.prepare(`INSERT OR REPLACE INTO rec SELECT ${J(0)},(SELECT id FROM ing WHERE name=${J(1)}),${J(2)} FROM json_each(?)`).bind(JSON.stringify(b.rec.map(r => [norm(r[0]), r[1], r[2]]))),
      db.prepare(`INSERT OR REPLACE INTO cost SELECT ${J(0)},${J(1)},${J(2)} FROM json_each(?)`).bind(JSON.stringify(b.cost.map(r => [norm(r[0]), r[0], r[1]]))),
    ]);
    return { ok: b.ing.length };
  }
  return null;
}

// Hai mật khẩu: PAGE_PASSWORD xem tất cả; KITCHEN_PASSWORD (không bắt buộc) chỉ nhập hàng, hủy, đếm kho và xem tồn, không thấy tiền.
async function who(req, env) {
  let got = ''; try { got = new TextDecoder().decode(Uint8Array.from(atob((req.headers.get('Authorization') || '').replace(/^Basic /, '')), c => c.charCodeAt(0))); } catch {}
  const h = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), x = await h(got.slice(got.indexOf(':') + 1));
  const same = async p => { if (!p) return false; const y = await h(p); let d = 0; for (let i = 0; i < 32; i++) d |= x[i] ^ y[i]; return d === 0; };
  const [chu, bep] = [await same(env.PAGE_PASSWORD), await same(env.KITCHEN_PASSWORD)];
  return chu ? 'chu' : bep ? 'bep' : null;
}

const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json;charset=utf-8', 'Cache-Control': 'no-store' } });
export default {
  async scheduled(ev, env, ctx) { ctx.waitUntil(sync(env)); },
  async fetch(req, env) {
    const text = (t, s, h = {}) => new Response(t, { status: s, headers: { 'Content-Type': 'text/plain;charset=utf-8', ...h } });
    if (!env.PAGE_PASSWORD) return text('Chưa đặt secret PAGE_PASSWORD nên trang đang khóa.', 503);
    if (!env.DB) return text('Chưa gắn D1 với tên DB.', 503);
    const role = await who(req, env);
    if (!role) return text('Cần mật khẩu.', 401, { 'WWW-Authenticate': 'Basic realm="Miyako", charset="UTF-8"' });
    const u = new URL(req.url), q = u.searchParams.get('m') || '', month = /^\d{4}-\d\d$/.test(q) ? q : vnNow().slice(0, 7);
    try {
      if (u.pathname === '/') return new Response(PAGE.replace('__ROLE__', role), { headers: { 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' } });
      await init(env.DB);
      if (req.method === 'POST') {
        if (req.headers.get('X-Miyako') !== '1') return json({ loi: 'Từ chối' }, 403);
        const r = await post(u.pathname, await req.json().catch(() => ({})), env, role);
        return r ? json(r) : json({ loi: 'Không có quyền' }, 403);
      }
      if (u.pathname === '/api/stock') {
        const s = await stock(env, month); if (role === 'chu') return json(s);
        // Bếp: không thấy tiền, không thấy chênh lệch loss để đếm khách quan.
        return json({ today: s.today, counts: s.counts, items: s.items.map(({ price, l, ...x }) => x), moves: s.moves.map(({ price, ...x }) => x), unmapped: [], waiting: 0 });
      }
      if (role === 'chu' && u.pathname === '/api/data') return json(await data(env, month));
      if (role === 'chu' && u.pathname === '/api/recipes') return json({
        dishes: (await env.DB.prepare(`SELECT k,MAX(n) n FROM (SELECT k,name n FROM cost UNION ALL SELECT DISTINCT k,name FROM line) GROUP BY k ORDER BY n`).all()).results,
        rec: (await env.DB.prepare('SELECT * FROM rec').all()).results });
      return json({ loi: 'Không có trang này' }, 404);
    } catch (e) { return json({ loi: /UNIQUE/.test(e.message) ? 'Tên này đã có rồi' : e.message }, e instanceof Bad || /UNIQUE/.test(e.message) ? 400 : 500); }
  },
};
const PAGE = /*PAGE*/'';
