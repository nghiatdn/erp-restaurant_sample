// Quản lý Miyako: Cloudflare Worker + D1. Tự lấy hóa đơn CukCuk, tính doanh thu, cost, kho và loss.
// Cách cài: README.md. Không ghi khóa hay giá cost vào file này.
const START = '2026-12-01';      // lấy dữ liệu từ ngày này
const API = 'https://graphapi.cukcuk.vn';
const MAX_PAGES = 3, MAX_DETAIL = 10;   // giữ dưới giới hạn 50 lần gọi ra ngoài của gói miễn phí
const RATE = { T: 0.05, U: 0.10, O: 0.08, A: 0.08 };
const DRINK_NAMES = ["Dassai 45 (720ml)", "Dassai 45 (300ml)", "Sapporo Beer - nama biru", "Hakkaisan Tokubetsu Honjozo (720ml)", "Dassai 39 (720ml)", "Dassai 39 (300ml)", "yuzu sake 80ml", "trà lúa mạch - mugi cha", "Kurokirishima 900ml", "Kaku (Soda) - haiboru", "Hakkaisan Tokubetsu Honjozo", "Phí Rượu - 持ち込み料", "Hakkaisan Tokubetsu Honjozo (180ml)", "kombucha dâu tằm - muruberi konbucha", "trà ô long - uron cha", "Atsukan 180ml", "kombucha đào - pichi konbucha", "nước cam - orenji jusu", "Coca Cola", "water - mizu", "rượu mơ vảy vàng", "Atsukan 360ml", "Lemonsawa", "soda chai", "trà xanh nhật - oi ocha", "soju", "kombucha chanh leo - pason konbucha", "Kaku (Rock )", "Tiger Beer - taiga biru", "Umeshyu (Soda)"];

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
const PAGE = "<!DOCTYPE html><html lang=\"vi\"><head><meta charset=\"utf-8\"><title>Quản lý Miyako<\/title><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"robots\" content=\"noindex\">\n<style>\n:root{color-scheme:light dark;--bg:light-dark(#fff,#0e0e0e);--ink:light-dark(#0b0b0b,#f4f4f4);--mut:light-dark(#5f5f5f,#a8a8a8);--line:light-dark(#d9d9d9,#333);--A:light-dark(#0b0b0b,#f4f4f4);--T:light-dark(#9a9a9a,#777);--O:light-dark(#e4002b,#ff3b57);--U:light-dark(#ff9fac,#8c2a3c);--X:light-dark(#e6d9a8,#5d5430)}\n*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 \"Segoe UI\",Roboto,\"Helvetica Neue\",Arial,sans-serif;border-top:8px solid var(--ink)}\nsection,header{padding:20px max(4vw,16px);max-width:1100px;margin:auto}h1{font-size:clamp(28px,7vw,44px);line-height:1.1;margin:14px 0 4px}h2{font-size:21px;margin:0 0 10px}p{margin:6px 0}.mut{color:var(--mut);font-size:14px}.bad{color:var(--O);font-weight:700}\n.row{display:flex;gap:8px;flex-wrap:wrap}button,input,select{font:inherit;color:inherit;background:var(--bg);border:1px solid var(--ink);min-height:44px;padding:8px 12px;border-radius:0}button{font-weight:700;cursor:pointer}button.on{background:var(--ink);color:var(--bg)}button:disabled{opacity:.35}#d{flex:1;max-width:230px}\n#bar{display:flex;height:72px;margin:16px 0 8px}#bar i{display:block}table{width:100%;border-collapse:collapse}td,th{padding:10px 6px;border-bottom:1px solid var(--line);text-align:right;font-variant-numeric:tabular-nums}td:first-child,th:first-child{text-align:left;padding-left:0;overflow-wrap:break-word;width:42%}th{font-size:13px;color:var(--mut)}tfoot td{font-weight:800;border-top:2px solid var(--ink)}\n.k{display:inline-block;width:12px;height:12px;margin-right:7px}#days{display:flex;align-items:flex-end;gap:3px;height:180px;border-bottom:2px solid var(--ink)}#days button{flex:1;padding:0;border:0;height:100%;min-height:0;display:flex;flex-direction:column;justify-content:flex-end}#days i{display:block}td button{min-height:36px;padding:4px 8px;font-weight:400;border-color:var(--line)}#q{width:100%;margin:10px 0}\nnav{display:flex;gap:0;overflow-x:auto;position:sticky;top:0;background:var(--bg);border-bottom:2px solid var(--ink);padding:0 max(2vw,8px);z-index:2}nav button{border:0;white-space:nowrap;flex:none;padding:8px 10px;font-size:15px}td:not(:first-child){white-space:nowrap}label{display:block;font-size:14px;font-weight:600}label input,label select{width:100%;margin-top:4px;font-weight:400}.f{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:12px 0}.main{background:var(--ink);color:var(--bg)}[hidden]{display:none!important}.ok{color:light-dark(#0a7a3c,#4cc27e);font-weight:700}.warn{color:light-dark(#9a5b00,#f0b04a);font-weight:700}.cn{display:grid;grid-template-columns:1fr 92px 92px;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line)}#toast{position:fixed;bottom:16px;left:16px;right:16px;max-width:520px;margin:auto;background:var(--ink);color:var(--bg);padding:14px 16px;font-weight:600}\n<\/style><\/head><body>\n<nav id=\"nav\"><\/nav><div id=\"toast\" role=\"status\" hidden><\/div>\n<div id=\"p-dt\" hidden>\n<header><div class=\"row\"><button id=\"pv\" aria-label=\"Ngày trước\">‹<\/button><input type=\"date\" id=\"d\" aria-label=\"Chọn ngày\"><button id=\"nx\" aria-label=\"Ngày sau\">›<\/button><button id=\"all\">Cả tháng<\/button><\/div>\n<h1 id=\"t\">Đang tải…<\/h1><p class=\"mut\" id=\"s\"><\/p><div id=\"bar\"><\/div><table><thead><tr><th>Nhóm<\/th><th>Doanh thu<\/th><th>Tỷ lệ<\/th><th>% cost<\/th><\/tr><\/thead><tbody id=\"ch\"><\/tbody><tfoot id=\"ft\"><\/tfoot><\/table><p class=\"mut\" id=\"cv\"><\/p>\n<div class=\"row\" style=\"margin-top:14px\"><button id=\"go\">Lấy số mới từ CukCuk<\/button><\/div><p id=\"msg\" class=\"mut\" role=\"status\"><\/p><\/header>\n<section><h2>Từng ngày trong tháng<\/h2><div id=\"days\"><\/div><p class=\"mut\">Bấm vào cột để xem ngày đó.<\/p><\/section>\n<section><h2>Món đã bán<\/h2><div class=\"row\" id=\"tabs\"><\/div><input id=\"q\" type=\"search\" placeholder=\"Tìm món\" aria-label=\"Tìm món\"><table><thead><tr><th>Món<\/th><th>Doanh thu<\/th><th>Cost/đv<\/th><th>%<\/th><\/tr><\/thead><tbody id=\"it\"><\/tbody><\/table><p class=\"mut\">Cost tính trên doanh thu chưa thuế. Bấm vào số cost để sửa; sửa xong thì các ngày cũ cũng tính lại theo số mới.<\/p><\/section>\n<\/div>\n<div id=\"p-kho\" hidden><section><h2>Tồn kho<\/h2><p class=\"mut\" id=\"kn\"><\/p><table><thead><tr><th>Nguyên liệu<\/th><th>Tồn<\/th><th>Còn mấy ngày<\/th><th>Nên đặt<\/th><\/tr><\/thead><tbody id=\"kt\"><\/tbody><\/table><p class=\"mut\">Tồn = lần đếm gần nhất + hàng nhập − hàng hủy − hàng đã bán theo định lượng. Chưa đếm lần nào thì chưa có tồn.<\/p><\/section><\/div>\n<div id=\"p-nhap\" hidden><section><h2>Nhập hàng hoặc hủy hàng<\/h2><form id=\"mf\"><div class=\"f\"><label>Loại phiếu<select id=\"mt\"><option value=\"in\">Nhập hàng<\/option><option value=\"waste\">Hủy, hỏng, ăn thử<\/option><\/select><\/label><label>Ngày<input type=\"date\" id=\"md\" required><\/label><label>Nguyên liệu<select id=\"mi\" required><\/select><\/label><label><span id=\"mql\">Số lượng<\/span><input id=\"mq\" inputmode=\"decimal\" required autocomplete=\"off\"><\/label><label id=\"mpl\">Giá nhập (đồng/đơn vị, đã gồm thuế)<input id=\"mp\" inputmode=\"decimal\" autocomplete=\"off\"><\/label><label>Nhà cung cấp, số phiếu, lý do<input id=\"mn\" maxlength=\"200\"><\/label><\/div><button class=\"main\">Lưu phiếu<\/button><\/form><\/section>\n<section><h2>Phiếu trong tháng<\/h2><table><tbody id=\"ml\"><\/tbody><\/table><\/section><\/div>\n<div id=\"p-dem\" hidden><section><h2>Đếm kho cuối ngày<\/h2><p class=\"mut\">Đếm sau khi đóng ca. Ô nào không đếm thì để trống; hết hàng thì ghi 0.<\/p><div class=\"row\"><input type=\"date\" id=\"cd\" aria-label=\"Ngày đếm\"><button id=\"cA\" type=\"button\">Hàng đắt, đếm mỗi ngày<\/button><button id=\"cB\" type=\"button\">Hàng đếm mỗi tuần<\/button><\/div><div class=\"cn mut\"><b>Nguyên liệu<\/b><b>Nguyên<\/b><b>Đã sơ chế<\/b><\/div><div id=\"cl\"><\/div><button class=\"main\" id=\"cs\" style=\"margin-top:14px\">Lưu số đếm<\/button><\/section><\/div>\n<div id=\"p-loss\" hidden><section><h2 id=\"lt\"><\/h2><p class=\"mut\">So hai lần đếm liền nhau: tồn phải có trừ tồn thực tế. Hụt là mất nhiều hơn mức chuẩn.<\/p><p id=\"ls\"><\/p><table><thead><tr><th>Nguyên liệu<\/th><th>Hụt / dư<\/th><th>Tiền<\/th><th>Loss thực / chuẩn<\/th><\/tr><\/thead><tbody id=\"lb\"><\/tbody><\/table><p id=\"lw\" class=\"mut\"><\/p><\/section><\/div>\n<div id=\"p-dl\" hidden><section id=\"seed\" hidden><h2>Nạp dữ liệu ban đầu<\/h2><p>Chọn file <b>du-lieu-miyako.json<\/b> để nạp nguyên liệu, định lượng và cost. Chỉ làm một lần.<\/p><input type=\"file\" id=\"sf\" accept=\".json\"><\/section>\n<section><h2>Định lượng món<\/h2><label>Chọn món<input id=\"rq\" list=\"rl\" placeholder=\"Gõ tên món\" autocomplete=\"off\"><\/label><datalist id=\"rl\"><\/datalist><div id=\"rb\"><\/div><\/section>\n<section><h2>Nguyên liệu<\/h2><p class=\"mut\">Bấm tên để sửa giá, loss, thời gian giao hàng.<\/p><table><thead><tr><th>Tên<\/th><th>Giá<\/th><th>Loss chuẩn<\/th><\/tr><\/thead><tbody id=\"gb\"><\/tbody><\/table><button id=\"gn\" style=\"margin-top:12px\">Thêm nguyên liệu<\/button><form id=\"gf\" hidden><div class=\"f\"><label>Tên<input id=\"g-name\" required><\/label><label>Đơn vị<select id=\"g-unit\"><option>kg<\/option><option>con<\/option><\/select><\/label><label>Giá mua (đồng)<input id=\"g-price\" inputmode=\"decimal\"><\/label><label>Loss chuẩn (%)<input id=\"g-loss\" inputmode=\"decimal\"><\/label><label>Đếm<select id=\"g-grp\"><option value=\"A\">Mỗi ngày<\/option><option value=\"B\">Mỗi tuần<\/option><\/select><\/label><label>Giao hàng mất mấy ngày<input id=\"g-lead\" inputmode=\"numeric\"><\/label><label>Muốn dự trữ mấy ngày<input id=\"g-keep\" inputmode=\"numeric\"><\/label><\/div><button class=\"main\">Lưu nguyên liệu<\/button> <button type=\"button\" id=\"gx\">Đóng<\/button><\/form><\/section><\/div>\n<script>\nconst ROLE='__ROLE__';\nconst $=i=>document.getElementById(i),N={O:'Omakase',T:'Takeaway',A:'À la carte',U:'Đồ uống',X:'Chưa rõ món'},nf=n=>Math.round(n).toLocaleString('vi-VN'),tr=n=>(n/1e6).toLocaleString('vi-VN',{maximumFractionDigits:2})+' tr',pc=(a,b)=>b?(a/b*100).toLocaleString('vi-VN',{maximumFractionDigits:0})+'%':'–',esc=s=>String(s).replace(/[&<>\"']/g,c=>'&#'+c.charCodeAt(0)+';'),norm=s=>s.normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replace(/đ/gi,'d').toLowerCase();\nlet D=null,day='',all=false,tab='',month='';const vn=d=>d.slice(8)+'/'+d.slice(5,7),shift=(d,n)=>new Date(Date.parse(d)+n*864e5).toISOString().slice(0,10);\nasync function api(p,o){const r=await fetch(p,o),j=await r.json().catch(()=>({loi:'Máy chủ không trả lời đúng'}));if(!r.ok)throw Error(j.loi);return j}\nasync function load(m){try{D=await api('/api/data'+(m?'?m='+m:''));month=m||D.today.slice(0,7);if(!day)day=D.today;draw()}catch(e){$('t').textContent='Chưa xem được';$('msg').innerHTML='<span class=\"bad\">'+esc(e.message)+'<\/span>'}}\nasync function pick(d){day=d;all=false;if(d.slice(0,7)!==month)await load(d.slice(0,7));else draw()}\nfunction draw(){const R=D.rows.filter(r=>all||r.d===day),H=D.days.filter(r=>all||r.d===day),tot=H.reduce((s,r)=>s+r.g,0),wait=H.reduce((s,r)=>s+r.w,0),inv=H.reduce((s,r)=>s+r.n,0),warn=H.reduce((s,r)=>s+r.r,0),S={};\nfor(const k in N)S[k]={g:0,t:0,ct:0,c:0};S.X.g=wait;for(const r of R){const x=S[r.c]||S.X;x.g+=r.g;x.t+=r.t;if(r.p!=null){x.ct+=r.t;x.c+=r.p*r.q}}\n$('d').value=day;$('d').max=D.today;$('d').min=D.start;$('nx').disabled=day>=D.today;$('pv').disabled=day<=D.start;$('all').className=all?'on':'';\n$('t').textContent=(all?'Tháng '+month.slice(5)+'/'+month.slice(0,4):day===D.today?'Hôm nay '+vn(day):'Ngày '+vn(day))+': '+tr(tot);$('s').textContent=nf(tot)+' đồng, gồm thuế, '+inv+' hóa đơn.';\nconst ks=Object.keys(N).filter(k=>k!=='X'||S.X.g>0);$('bar').innerHTML=ks.map(k=>'<i style=\"width:'+(tot?S[k].g/tot*100:0)+'%;background:var(--'+k+')\"><\/i>').join('');\n$('ch').innerHTML=ks.map(k=>'<tr><td><span class=\"k\" style=\"background:var(--'+k+')\"><\/span>'+N[k]+'<\/td><td>'+tr(S[k].g)+'<\/td><td>'+pc(S[k].g,tot)+'<\/td><td>'+pc(S[k].c,S[k].ct)+'<\/td><\/tr>').join('');\nconst a=ks.reduce((s,k)=>({t:s.t+S[k].t,ct:s.ct+S[k].ct,c:s.c+S[k].c}),{t:0,ct:0,c:0});$('ft').innerHTML='<tr><td>Tổng<\/td><td>'+tr(tot)+'<\/td><td><\/td><td>'+pc(a.c,a.ct)+'<\/td><\/tr>';\n$('cv').textContent=(a.t?'Đã có cost cho '+pc(a.ct,a.t)+' doanh thu; % cost chỉ tính trên phần này.':'')+(wait?' Còn '+tr(wait)+' đang chờ lấy chi tiết món.':'')+(warn?' '+warn+' hóa đơn có tổng lệch tiền món hơn 2%, nên đối chiếu: '+D.warns.filter(r=>all||r.d===day).map(r=>r.no+' ('+vn(r.d)+', '+nf(r.total)+')').join('; ')+'.':'');\nconst m=D.meta;$('msg').innerHTML=(m.last_ok?'Cập nhật lúc '+m.last_ok.slice(11,16)+' ngày '+vn(m.last_ok.slice(0,10))+'.':'Chưa lấy được lần nào.')+(m.error?' <span class=\"bad\">'+esc(m.error)+'<\/span>':'');\nconst by={};D.days.forEach(r=>by[r.d]={X:r.w,s:r.g});D.rows.forEach(r=>{const x=by[r.d];if(x)x[r.c]=(x[r.c]||0)+r.g});const mx=Math.max(1,...Object.values(by).map(x=>x.s));\n$('days').innerHTML=Object.keys(by).sort().map(d=>'<button data-d=\"'+d+'\" title=\"'+vn(d)+': '+nf(by[d].s)+'\" aria-label=\"'+vn(d)+': '+tr(by[d].s)+'\" style=\"opacity:'+(all||d===day?1:.4)+'\">'+['X','U','A','O','T'].map(k=>'<i style=\"height:'+Math.max(0,by[d][k]||0)/mx*100+'%;background:var(--'+k+')\"><\/i>').join('')+'<\/button>').join('');\n$('tabs').innerHTML=[['','Tất cả'],...ks.map(k=>[k,N[k]])].map(x=>'<button data-k=\"'+x[0]+'\" class=\"'+(tab===x[0]?'on':'')+'\">'+x[1]+'<\/button>').join('');\nconst I={},q=norm($('q').value);for(const r of R){if(tab&&r.c!==tab||q&&!norm(r.n).includes(q))continue;const x=I[r.k]??={n:r.n,u:r.u,q:0,g:0,t:0,p:r.p};x.q+=r.q;x.g+=r.g;x.t+=r.t}\n$('it').innerHTML=Object.values(I).sort((a,b)=>b.g-a.g).map(x=>'<tr><td>'+esc(x.n)+'<br><span class=\"mut\">'+x.q.toLocaleString('vi-VN')+' '+esc(x.u)+'<\/span><\/td><td>'+tr(x.g)+'<\/td><td><button data-n=\"'+esc(x.n)+'\" data-p=\"'+(x.p??'')+'\">'+(x.p==null?'Nhập':nf(x.p))+'<\/button><\/td><td>'+(x.p==null?'–':pc(x.p*x.q,x.t))+'<\/td><\/tr>').join('')||'<tr><td colspan=\"4\">Chưa có món nào.<\/td><\/tr>'}\n$('d').onchange=e=>e.target.value&&pick(e.target.value);$('pv').onclick=()=>pick(shift(day,-1));$('nx').onclick=()=>pick(shift(day,1));$('all').onclick=()=>{all=!all;draw()};$('q').oninput=draw;\n$('days').onclick=e=>{const b=e.target.closest('[data-d]');b&&pick(b.dataset.d)};$('tabs').onclick=e=>{const b=e.target.closest('[data-k]');if(b){tab=b.dataset.k;draw()}};\nconst P={method:'POST',headers:{'X-Miyako':'1','Content-Type':'application/json'}};\n$('go').onclick=async()=>{$('go').disabled=true;let n=0,err=0;try{for(let i=0;i<120;i++){let r;try{r=await api('/api/sync',P);err=0}catch(e){if(++err>=3)throw e;await new Promise(s=>setTimeout(s,3000));continue}n+=r.chi_tiet;if(!r.con_lai)break;$('msg').textContent='Đang lấy… đã xong '+n+' hóa đơn. Giữ trang này mở.';if(i%5===4)await load(month)}await load(month);$('msg').textContent='Đã lấy xong '+n+' hóa đơn. '+$('msg').textContent}catch(e){await load(month);$('msg').innerHTML='<span class=\"bad\">'+esc(e.message)+'<\/span> Đã lấy '+n+' hóa đơn, bấm lại để lấy tiếp.'}$('go').disabled=false};\n$('it').onclick=async e=>{const b=e.target.closest('[data-n]');if(!b)return;const v=prompt('Cost mỗi đơn vị (đồng) của: '+b.dataset.n,b.dataset.p);if(v===null||!v.trim())return;const c=Number(v.trim().replace(/\\.(?=\\d{3}(\\D|$))/g,'').replace(',','.'));if(!(c>=0)){alert('Số không hợp lệ');return}try{await api('/api/cost',{...P,body:JSON.stringify({name:b.dataset.n,cost:c})});await load(month)}catch(x){alert(x.message)}};\n\n/* ---- các tab ---- */\nconst TABS=ROLE==='chu'?[['dt','Doanh thu'],['kho','Tồn kho'],['nhap','Nhập hàng'],['dem','Đếm kho'],['loss','Loss'],['dl','Định lượng']]:[['kho','Tồn kho'],['nhap','Nhập hàng'],['dem','Đếm kho']];\nlet K=null,cg='A',R=null,gid=0,tt=0,draft={};const say=t=>{$('toast').textContent=t;$('toast').hidden=false;clearTimeout(tt);tt=setTimeout(()=>$('toast').hidden=true,4500)};\nconst vnum=s=>{s=String(s).trim().replace(/\\s/g,'');if(!s)return null;if(/^\\d{1,3}([.,]\\d{3})+$/.test(s)&&!/^0/.test(s))s=s.replace(/[.,]/g,'');else s=s.replace(',','.');const n=Number(s);return n>=0?n:NaN};\n// Số lượng: dấu phẩy hay chấm đều là phần thập phân (3,250 kg = 3.25 kg).\nconst vqty=s=>{s=String(s).trim().replace(',','.');if(!s)return null;const n=Number(s);return n>=0?n:NaN};\nconst qn=(n,u)=>n.toLocaleString('vi-VN',{maximumFractionDigits:u==='con'?1:2})+' '+u,send=(p,b)=>api(p,{...P,body:JSON.stringify(b)});\nasync function stock(){K=await api('/api/stock'+(ROLE==='chu'&&month?'?m='+month:''));}\nasync function tab2(t){try{TABS.forEach(x=>{$('p-'+x[0]).hidden=x[0]!==t;$('n-'+x[0]).className=x[0]===t?'on':''});if(t==='dt')return await load(month);await stock();if(t==='dl')R=await api('/api/recipes');({kho,nhap,dem,loss,dl})[t]()}catch(e){say(e.message)}}\n$('nav').innerHTML=TABS.map(x=>'<button id=\"n-'+x[0]+'\">'+x[1]+'<\/button>').join('');TABS.forEach(x=>$('n-'+x[0]).onclick=()=>tab2(x[0]));\nconst NOING=()=>'<tr><td colspan=\"4\">Chưa có nguyên liệu. '+(ROLE==='chu'?'Vào tab Định lượng để nạp file dữ liệu.':'')+'<\/td><\/tr>';\nfunction kho(){const f=x=>x.stock===null?3:x.stock<0||x.days!==null&&x.days<=x.lead?0:x.order>0?1:2;const L=[...K.items].sort((a,b)=>f(a)-f(b)||(a.days??1e9)-(b.days??1e9));const low=L.filter(x=>f(x)===0).length;\n$('kn').innerHTML=(low?'<span class=\"bad\">'+low+' nguyên liệu cần xử lý ngay.<\/span> ':'')+(K.waiting?'<span class=\"warn\">Còn '+K.waiting+' hóa đơn chưa lấy chi tiết, tồn đang cao hơn thật.<\/span>':'');\n$('kt').innerHTML=L.map(x=>'<tr><td>'+esc(x.name)+'<br><span class=\"mut\">'+(x.count_day?'Đếm '+vn(x.count_day):'Chưa đếm')+'<\/span><\/td><td class=\"'+(x.stock<0&&x.stock!==null?'bad':'')+'\">'+(x.stock===null?'–':qn(x.stock,x.unit))+'<\/td><td>'+(x.stock!==null&&x.stock<0?'<span class=\"bad\">Âm kho, đếm lại<\/span>':x.days===null?'–':'<span class=\"'+(['bad','warn','ok'][f(x)])+'\">'+x.days.toLocaleString('vi-VN',{maximumFractionDigits:1})+'<\/span>')+'<\/td><td>'+(x.order>0?qn(x.unit==='con'?Math.ceil(x.order):Math.ceil(x.order*10)/10,x.unit):'–')+'<\/td><\/tr>').join('')||NOING()}\nfunction opts(){return '<option value=\"\">Chọn…<\/option>'+K.items.map(x=>'<option value=\"'+x.id+'\">'+esc(x.name)+'<\/option>').join('')}\nfunction nhap(){$('mi').innerHTML=opts();$('md').max=K.today;$('md').value||=K.today;$('ml').innerHTML=K.moves.map(m=>{const g=K.items.find(x=>x.id===m.ing)||{name:'?',unit:''};return '<tr><td>'+vn(m.day)+' · '+(m.type==='in'?'Nhập':'<span class=\"warn\">Hủy<\/span>')+' <b>'+esc(g.name)+'<\/b><br><span class=\"mut\">'+esc([m.note,m.who].filter(Boolean).join(' · '))+'<\/span><\/td><td>'+qn(m.qty,g.unit)+(m.price?'<br><span class=\"mut\">'+nf(m.price)+'<\/span>':'')+'<\/td>'+(ROLE==='chu'?'<td><button data-x=\"'+m.id+'\">Xóa<\/button><\/td>':'')+'<\/tr>'}).join('')||'<tr><td>Chưa có phiếu nào.<\/td><\/tr>'}\n$('mt').onchange=()=>$('mpl').hidden=$('mt').value!=='in';$('mi').onchange=()=>{const g=K.items.find(x=>x.id==$('mi').value);$('mql').textContent='Số lượng'+(g?' ('+g.unit+')':'')};\n$('mf').onsubmit=async e=>{e.preventDefault();const q=vqty($('mq').value),p=vnum($('mp').value),g=K.items.find(x=>x.id==$('mi').value);if(!(q>0))return say('Số lượng chưa đúng');if(Number.isNaN(p))return say('Giá chưa đúng');if(g.unit==='kg'&&q>=100&&!confirm(qn(q,'kg')+' '+g.name+', đúng không?'))return;const b=e.submitter;b.disabled=true;try{await send('/api/move',{type:$('mt').value,day:$('md').value,ing:g.id,qty:q,price:$('mt').value==='in'?p:null,note:$('mn').value});say('Đã lưu: '+qn(q,g.unit)+' '+g.name);$('mq').value=$('mp').value='';await stock();nhap()}catch(x){say(x.message)}b.disabled=false};\n$('ml').onclick=async e=>{const b=e.target.closest('[data-x]');if(b&&confirm('Xóa phiếu này?')){try{await send('/api/unmove',{id:b.dataset.x});await stock();nhap()}catch(x){say(x.message)}}};\nfunction dem(){$('cd').max=K.today;$('cd').value||=K.today;$('cA').className=cg==='A'?'on':'';$('cB').className=cg==='B'?'on':'';const T=$('cd').value===K.today;$('cl').innerHTML=K.items.filter(x=>x.grp===cg).map(x=>{const c=T&&K.counts.find(c=>c.ing===x.id),v=(k)=>draft[k+x.id]??(c?c[k==='w'?'whole':'prep']:'');return '<div class=\"cn\"><span>'+esc(x.name)+' <span class=\"mut\">'+x.unit+'<\/span><\/span><input id=\"w'+x.id+'\" inputmode=\"decimal\" aria-label=\"'+esc(x.name)+', hàng nguyên\" value=\"'+v('w')+'\"><input id=\"s'+x.id+'\" inputmode=\"decimal\" aria-label=\"'+esc(x.name)+', đã sơ chế\" value=\"'+v('s')+'\"><\/div>'}).join('')||'<p>Chưa có nguyên liệu.<\/p>'}\n$('cl').oninput=e=>draft[e.target.id]=e.target.value;$('cA').onclick=()=>{cg='A';dem()};$('cB').onclick=()=>{cg='B';dem()};$('cd').onchange=()=>{draft={};dem()};\n$('cs').onclick=async()=>{const L=[];for(const x of K.items.filter(x=>x.grp===cg)){const w=vqty($('w'+x.id).value),s=vqty($('s'+x.id).value);if(Number.isNaN(w)||Number.isNaN(s))return say(x.name+': số chưa đúng');if(w!==null||s!==null)L.push({ing:x.id,whole:w||0,prep:s||0})}if(!L.length)return say('Chưa đếm nguyên liệu nào');$('cs').disabled=true;try{const r=await send('/api/count',{day:$('cd').value,items:L});draft={};say('Đã lưu '+r.ok+' nguyên liệu');await stock();dem()}catch(x){say(x.message)}$('cs').disabled=false};\nfunction loss(){const L=K.items.filter(x=>x.l).sort((a,b)=>b.l.money-a.l.money),m=month||K.today.slice(0,7),t=L.reduce((s,x)=>s+x.l.money,0);$('lt').textContent='Loss tháng '+m.slice(5)+'/'+m.slice(0,4);$('ls').innerHTML=L.length?'Cộng lại: <b class=\"'+(t>0?'bad':'ok')+'\">'+(t>0?'hụt ':'dư ')+nf(Math.abs(t))+' đồng<\/b>':'Cần ít nhất 2 lần đếm mới tính được loss.';\n$('lb').innerHTML=L.map(x=>'<tr><td>'+esc(x.name)+'<br><span class=\"mut\">Gần nhất '+vn(x.l.last.from)+' → '+vn(x.l.last.to)+': '+(x.l.last.gap>0?'hụt ':'dư ')+qn(Math.abs(x.l.last.gap),x.unit)+'<\/span><\/td><td>'+(x.l.gap>0?'Hụt ':'Dư ')+qn(Math.abs(x.l.gap),x.unit)+'<\/td><td class=\"'+(x.l.money>1e5?'bad':'')+'\">'+nf(x.l.money)+'<\/td><td>'+(x.l.real===null?'–':Math.round(x.l.real*100)+'%')+' / '+Math.round(x.loss*100)+'%<\/td><\/tr>').join('');\n$('lw').innerHTML=(K.waiting?'<span class=\"warn\">Còn '+K.waiting+' hóa đơn chưa lấy chi tiết nên loss chưa đúng.<\/span> ':'')+(K.unmapped.length?'Món bán chưa có định lượng: '+K.unmapped.map(x=>esc(x.n)).join(', ')+'.':'')}\nfunction dl(){$('seed').hidden=K.items.length>0;$('rl').innerHTML=R.dishes.map(d=>'<option value=\"'+esc(d.n)+'\">').join('');$('gb').innerHTML=K.items.map(x=>'<tr><td><button data-g=\"'+x.id+'\">'+esc(x.name)+'<\/button><\/td><td>'+nf(x.price)+' /'+x.unit+'<\/td><td>'+Math.round(x.loss*1000)/10+'%<\/td><\/tr>').join('');rec()}\nfunction rec(){const n=$('rq').value.trim(),d=R.dishes.find(d=>d.n===n);if(!d){$('rb').innerHTML='';return}const L=R.rec.filter(r=>r.k===d.k);$('rb').innerHTML='<table><thead><tr><th>Nguyên liệu<\/th><th>Lên đĩa<\/th><th><\/th><\/tr><\/thead><tbody>'+(L.map(r=>{const g=K.items.find(x=>x.id===r.ing);return '<tr><td>'+esc(g.name)+'<\/td><td>'+(g.unit==='kg'?(r.net*1000).toLocaleString('vi-VN',{maximumFractionDigits:1})+' g':r.net.toLocaleString('vi-VN')+' con')+'<\/td><td><button data-e=\"'+g.id+'\">Sửa<\/button><\/td><\/tr>'}).join('')||'<tr><td colspan=\"3\">Chưa có định lượng nguyên liệu cần theo dõi.<\/td><\/tr>')+'<\/tbody><\/table><div class=\"row\" style=\"margin-top:10px\"><select id=\"ra\" aria-label=\"Thêm nguyên liệu\">'+opts()+'<\/select><button id=\"rn\">Thêm vào món<\/button><\/div><p class=\"mut\">Tính cho 1 đơn vị bán trên CukCuk. Món bán theo gram thì ghi 1 g.<\/p>';$('rn').onclick=()=>$('ra').value&&net(+$('ra').value)}\nasync function net(id){const g=K.items.find(x=>x.id===id),n=$('rq').value.trim(),d=R.dishes.find(d=>d.n===n),o=R.rec.find(r=>r.k===d.k&&r.ing===id),v=prompt(g.name+' lên đĩa cho 1 '+n+' ('+(g.unit==='kg'?'gram':'con')+'). Ghi 0 để bỏ.',o?Math.round(o.net*(g.unit==='kg'?1e6:1e3))/1e3:'');if(v===null)return;const q=vqty(v);if(q===null||Number.isNaN(q))return say('Số chưa đúng');try{await send('/api/recipe',{name:n,ing:id,net:g.unit==='kg'?q/1000:q});R=await api('/api/recipes');rec();say('Đã lưu định lượng')}catch(x){say(x.message)}}\n$('rq').oninput=rec;$('rb').onclick=e=>{const b=e.target.closest('[data-e]');b&&net(+b.dataset.e)};\nfunction gopen(x){gid=x?.id||0;const d=x||{name:'',unit:'kg',price:'',loss:0,grp:'B',lead:2,keep:3};for(const k of['name','unit','price','grp','lead','keep'])$('g-'+k).value=d[k];$('g-loss').value=Math.round(d.loss*1000)/10;$('gf').hidden=false;$('gf').scrollIntoView({block:'center'})}\n$('gn').onclick=()=>gopen();$('gx').onclick=()=>$('gf').hidden=true;$('gb').onclick=e=>{const b=e.target.closest('[data-g]');b&&gopen(K.items.find(x=>x.id==b.dataset.g))};\n$('gf').onsubmit=async e=>{e.preventDefault();const b={id:gid};for(const k of['name','unit','grp'])b[k]=$('g-'+k).value;b.price=vnum($('g-price').value)??0;for(const k of['loss','lead','keep'])b[k]=vqty($('g-'+k).value)??0;try{await send('/api/ing',b);$('gf').hidden=true;await stock();dl();say('Đã lưu '+b.name)}catch(x){say(x.message)}};\n$('sf').onchange=async e=>{try{const r=await send('/api/seed',JSON.parse(await e.target.files[0].text()));say('Đã nạp '+r.ok+' nguyên liệu');await tab2('dl')}catch(x){say(x.message)}};\ntab2(TABS[0][0]);\n<\/script><\/body><\/html>\n";
