// Quản lý Miyako: Cloudflare Worker + D1 + trang tĩnh trong public/. Cách cài: README.md.
import { Bad, J, init, all, one, need, str, oneOf, okDay, setMeta, getMeta, vnNow, today, START, groups } from './lib.js';
import { sync } from './cukcuk.js';
import { data, stock, pnl } from './calc.js';
import { sale, bills, saleOrder } from './sale.js';
import { getBuy, postBuy } from './buy.js';
import { getPeople, postPeople } from './people.js';
import { getKitchen, postKitchen } from './kitchen.js';
import { dash, daily, nightly, sendReport } from './report.js';
import { ocr, ask } from './ai.js';

/* ---------- Đăng nhập ---------- */
const enc = new TextEncoder(), hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const sha = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const mac = async (key, s) => hex(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), enc.encode(s)));
const ROUNDS = 25000;   // giữ trong giới hạn CPU của gói miễn phí; số vòng lưu cùng mật khẩu nên tăng sau được
async function hashPass(p, salt = hex(crypto.getRandomValues(new Uint8Array(16))), n = ROUNDS) {
  const k = await crypto.subtle.importKey('raw', enc.encode(p), 'PBKDF2', false, ['deriveBits']);
  return `${n}$${salt}$${hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: n }, k, 256))}`;
}
const checkPass = async (p, h) => { const [n, s] = h.split('$'); return same(await hashPass(p, s, +n), h); };
const COOKIE = '__Host-miyako', DAYS = 30;
const envPass = (env, role) => role === 'chu' ? env.PAGE_PASSWORD : env.KITCHEN_PASSWORD;

async function login(b, req, env) {
  const db = env.DB, ip = req.headers.get('CF-Connecting-IP') || 'local', now = Math.floor(Date.now() / 1000), t = await one(db, 'SELECT * FROM try WHERE ip=?', ip);
  if (t && t.n >= 10 && now - t.at < 900) throw new Bad('Sai quá nhiều lần. Đợi 15 phút rồi thử lại.');
  const name = str(b.login, 60).toLowerCase(), pass = String(b.pass ?? '').slice(0, 200); let u = null;
  const usr = name ? await one(db, 'SELECT * FROM usr WHERE login=? AND off=0', name) : null;
  if (usr) { if (await checkPass(pass, usr.hash)) u = { uid: usr.id, role: usr.role, name: usr.name }; }
  else if (pass) for (const role of ['chu', 'bep']) { const p = envPass(env, role); if (p && same(await sha(pass), await sha(p))) { u = { uid: 0, role, name: role === 'chu' ? 'Chủ' : 'Bếp' }; break; } }
  if (!u) { await db.prepare('INSERT INTO try VALUES(?1,1,?2) ON CONFLICT(ip) DO UPDATE SET n=CASE WHEN ?2-at<900 THEN n+1 ELSE 1 END,at=?2').bind(ip, now).run(); throw new Bad('Sai tên đăng nhập hoặc mật khẩu'); }
  const tok = hex(crypto.getRandomValues(new Uint8Array(32))), h = await sha(tok);
  await db.batch([db.prepare('DELETE FROM try WHERE ip=? OR at<?').bind(ip, now - 86400), db.prepare('DELETE FROM sess WHERE exp<?').bind(vnNow()),
    db.prepare('INSERT INTO sess VALUES(?,?,?,?,?,?)').bind(h, u.uid, u.role, u.name, u.uid ? '' : await mac(envPass(env, u.role), h), new Date(Date.now() + 7 * 36e5 + DAYS * 864e5).toISOString())]);
  return [{ ok: 1, role: u.role, name: u.name }, { 'Set-Cookie': `${COOKIE}=${tok}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${DAYS * 86400}` }];
}
async function who(req, env) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})`).exec(req.headers.get('Cookie') || ''); if (!m) return null;
  const h = await sha(m[1]), s = await one(env.DB, 'SELECT s.*,u.role urole,u.name uname,u.off FROM sess s LEFT JOIN usr u ON u.id=s.uid AND s.uid>0 WHERE s.h=? AND s.exp>?', h, vnNow()); if (!s) return null;
  // Tài khoản bị khóa hoặc đổi vai trò có hiệu lực ngay; đổi mật khẩu chủ thì các phiên cũ hết hiệu lực.
  if (s.uid) return s.urole && !s.off ? { uid: s.uid, role: s.urole, name: s.uname, h } : null;
  const p = envPass(env, s.role); return p && same(s.sig, await mac(p, h)) ? { uid: 0, role: s.role, name: s.name, h } : null;
}

/* ---------- Cài đặt, tài khoản (chỉ chủ) ---------- */
const SECRETS = ['tele_token', 'tele_chat', 'ai_gemini', 'ai_groq', 'ai_openai'], ROLES = ['chu', 'quanly', 'bep', 'nhanvien', 'sale'];
async function admin(path, b, env, u) {
  const db = env.DB;
  if (path === '/api/settings') {
    const S = {}, D = []; for (const k of SECRETS) { if (b[k] === null) D.push(k); else if (b[k]) S[k] = str(b[k], 2000); }
    if (S.tele_token && !/^\d+:[\w-]{20,}$/.test(S.tele_token)) throw new Bad('Mã bot Telegram không đúng dạng'); if (S.tele_chat && !/^-?\d+$|^@\w+$/.test(S.tele_chat)) throw new Bad('Chat ID không đúng dạng');
    const M = {}; if (b.tele_on !== undefined) M.tele_on = b.tele_on ? '1' : '0'; if (b.tele_hour !== undefined) { const n = +b.tele_hour; if (!(n >= 0 && n <= 23)) throw new Bad('Giờ gửi không hợp lệ'); M.tele_hour = String(n); }
    if (Object.keys(S).length) await db.prepare('INSERT OR REPLACE INTO sec SELECT key,value FROM json_each(?)').bind(JSON.stringify(S)).run();
    if (D.length) await db.prepare('DELETE FROM sec WHERE k IN (SELECT value FROM json_each(?))').bind(JSON.stringify(D)).run();
    if (Object.keys(M).length) await setMeta(db, M);
    return { ok: 1, log: [...Object.keys(S), ...D.map(k => 'xóa ' + k), ...Object.keys(M)].join(', ') };
  }
  if (path === '/api/telenow') { await sendReport(env, okDay(b.day) ? b.day : today()); return { ok: 1, log: b.day || today() }; }
  if (path === '/api/user') {
    const id = +b.id || 0, l = need(b.login, 'tên đăng nhập', 60).toLowerCase(), n = need(b.name, 'họ tên', 80), r = oneOf(b.role, ROLES, 'Vai trò'), p = String(b.pass || ''); if (!/^[a-z0-9._@-]{3,}$/.test(l)) throw new Bad('Tên đăng nhập cần từ 3 ký tự, không dấu, không cách');
    if ((p || !id) && p.length < 8) throw new Bad('Mật khẩu cần từ 8 ký tự');
    if (id) await db.batch([db.prepare('UPDATE usr SET login=?,name=?,role=?,off=? WHERE id=?').bind(l, n, r, b.off ? 1 : 0, id), ...(p ? [db.prepare('UPDATE usr SET hash=? WHERE id=?').bind(await hashPass(p), id), db.prepare('DELETE FROM sess WHERE uid=?').bind(id)] : [])]);
    else await db.prepare('INSERT INTO usr(login,name,role,hash,at) VALUES(?,?,?,?,?)').bind(l, n, r, await hashPass(p), vnNow()).run();
    return { ok: 1, log: `${l} (${r})` };
  }
  if (path === '/api/userdel') { const x = await one(db, 'SELECT * FROM usr WHERE id=?', +b.id || 0); if (!x) throw new Bad('Không tìm thấy tài khoản'); if (x.id === u.uid) throw new Bad('Không tự xóa tài khoản đang dùng'); await db.batch([db.prepare('DELETE FROM sess WHERE uid=?').bind(x.id), db.prepare('DELETE FROM usr WHERE id=?').bind(x.id)]); return { ok: 1, log: x.login }; }
}

const LABEL = { move: 'Phiếu kho', count: 'Đếm kho', uncount: 'Xóa số đếm', unmove: 'Xóa phiếu kho', cost: 'Sửa món', dishdel: 'Xóa món', ing: 'Lưu nguyên liệu', ingdel: 'Xóa nguyên liệu', recipe: 'Sửa định lượng', combo: 'Lưu combo', import: 'Nhập Excel', grp: 'Lưu nhóm món', grpset: 'Xếp nhóm món', grpdel: 'Xóa nhóm món', order: 'Tạo đơn', orderstatus: 'Đổi trạng thái đơn', seed: 'Nạp dữ liệu', sup: 'Lưu nhà cung cấp', supdel: 'Xóa nhà cung cấp', supmerge: 'Gộp nhà cung cấp', po: 'Lưu phiếu nhập', podel: 'Bỏ phiếu nhập vào thùng rác', porestore: 'Khôi phục phiếu nhập', popurge: 'Xóa hẳn phiếu nhập', pay: 'Trả nhà cung cấp', paydel: 'Xóa khoản trả', tk: 'Chấm công', tkall: 'Chấm công nhóm', tkdel: 'Xóa chấm công', emp: 'Lưu nhân viên', empdel: 'Xóa nhân viên', per: 'Tạo kỳ lương', percalc: 'Tính lại lương', slip: 'Sửa phiếu lương', perstatus: 'Đổi trạng thái lương', perdel: 'Xóa kỳ lương', xc: 'Lưu danh mục chi', xcdel: 'Xóa danh mục chi', ex: 'Lưu khoản chi', exdel: 'Xóa khoản chi', settings: 'Đổi cài đặt', telenow: 'Gửi Telegram', user: 'Lưu tài khoản', userdel: 'Xóa tài khoản', password: 'Đổi mật khẩu' };
const BUY = new Set(['/api/sup', '/api/supdel', '/api/supmerge', '/api/po', '/api/podel', '/api/porestore', '/api/popurge', '/api/pay', '/api/paydel']);
const KITCHEN = new Set(['/api/move', '/api/count']), STAFF = new Set(['/api/tk', '/api/tkall']);

async function post(path, b, env, u) {
  const db = env.DB, boss = u.role === 'chu' || u.role === 'quanly';
  if (path === '/api/password') {
    if (!u.uid) throw new Bad('Mật khẩu này đổi trên Cloudflare (Settings, Variables and Secrets)');
    const x = await one(db, 'SELECT * FROM usr WHERE id=?', u.uid); if (!await checkPass(String(b.old || ''), x.hash)) throw new Bad('Mật khẩu cũ không đúng'); if (String(b.pass || '').length < 8) throw new Bad('Mật khẩu cần từ 8 ký tự');
    await db.batch([db.prepare('UPDATE usr SET hash=? WHERE id=?').bind(await hashPass(String(b.pass)), u.uid), db.prepare('DELETE FROM sess WHERE uid=? AND h<>?').bind(u.uid, u.h)]); return { ok: 1, log: x.login };
  }
  if (KITCHEN.has(path)) return !boss && u.role !== 'bep' ? null : postKitchen(path, b, db, u);
  if (STAFF.has(path)) return !boss && u.role !== 'nhanvien' ? null : postPeople(path, b, db, u);
  if (!boss) return null;
  if (path === '/api/sync') return sync(env);
  if (path === '/api/img') {
    const s = String(b.data || ''); if (!/^\/9j\/[A-Za-z0-9+/]+=*$/.test(s)) throw new Bad('Chỉ nhận ảnh JPEG'); if (s.length > 1.3e6) throw new Bad('Ảnh quá lớn');
    const r = await db.prepare('INSERT INTO img(data,at) VALUES(?,?)').bind(s, vnNow()).run(); return { ok: 1, id: r.meta.last_row_id };
  }
  if (path === '/api/ocr') return ocr(env, b.img);
  if (path === '/api/ask') return ask(env, b.q, u);
  if (BUY.has(path)) return postBuy(path, b, db, u);
  return (await postKitchen(path, b, db, u)) || (await postPeople(path, b, db, u)) || (u.role === 'chu' ? await admin(path, b, env, u) : null) || null;
}

async function get(path, q, env, u) {
  const db = env.DB, m = q.get('m') || '', month = /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : today().slice(0, 7), chu = u.role === 'chu', boss = chu || u.role === 'quanly';
  if (path === '/api/me') { const M = boss ? await getMeta(db) : {}; return { role: u.role, name: u.name, own: u.uid > 0, today: today(), start: START, groups: await groups(db), sync: M.last_ok || null, err: M.error || '' }; }
  // Sale: chỉ doanh thu và hóa đơn takeaway, không thấy cost. Chặn hết mọi mục khác ngay tại đây.
  if (u.role === 'sale') return path === '/api/sale' ? sale(db, month) : path === '/api/bills' ? bills(db, q, 'T') : path === '/api/order' ? saleOrder(db, q.get('id')) : null;
  if (path === '/api/stock') {
    if (!boss && u.role !== 'bep') return null;
    const s = await stock(env, month); if (boss) return s;
    // Bếp: không thấy tiền, không thấy chênh lệch loss để đếm khách quan.
    return { today: s.today, counts: s.counts, items: s.items.map(({ price, l, ...x }) => x), moves: s.moves.map(({ price, ...x }) => x), unmapped: [], waiting: 0 };
  }
  if (path === '/api/recipes') return getKitchen(path, q, db, u);
  if ((path === '/api/emps' || path === '/api/tk') && u.role !== 'bep') return getPeople(path, q, db, month, u);
  if ((path === '/api/orders' || path === '/api/order') && u.role !== 'bep') return getKitchen(path, q, db, u);
  if (!boss) return null;
  if (path === '/api/data') return data(env, month);
  if (path === '/api/bills') return bills(db, q);
  if (path === '/api/dash') return dash(env, u);
  if (path === '/api/daily') { const d = q.get('d'); return daily(env, okDay(d) ? d : today()); }
  if (path === '/api/log') return { rows: await all(db, 'SELECT * FROM log ORDER BY id DESC LIMIT 300') };
  const r = await getBuy(path, q, db, month) || await getKitchen(path, q, db, u) || await getPeople(path, q, db, month, u); if (r) return r;
  if (!chu) return null;
  if (path === '/api/pnl') { const y = /^\d{4}$/.test(q.get('y') || '') ? q.get('y') : today().slice(0, 4); return { year: y, today: today(), start: START, rows: await pnl(env, y + '-01-01', y + '-12-31') }; }
  if (path === '/api/settings') {
    const S = new Map((await all(db, 'SELECT k,v FROM sec')).map(r => [r.k, r.v])), M = await getMeta(db);
    // Không bao giờ trả khóa ra ngoài, chỉ cho biết đã có hay chưa.
    return { has: Object.fromEntries(SECRETS.map(k => [k, S.has(k)])), tele_on: M.tele_on === '1', tele_hour: +(M.tele_hour || 23), tele_sent: M.tele_sent || '', tele_err: M.tele_err || '', ai: !!env.AI, sync: M.last_ok || '', err: M.error || '', cukcuk: !!(env.CUKCUK_APPID && env.CUKCUK_SECRET && env.CUKCUK_DOMAIN) };
  }
  if (path === '/api/users') return { rows: await all(db, 'SELECT id,login,name,role,off,at FROM usr ORDER BY off,name'), kitchen: !!env.KITCHEN_PASSWORD, me: u.uid };
  return null;
}

const json = (o, s = 200, h = {}) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json;charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...h } });
export default {
  async scheduled(ev, env, ctx) {
    ctx.waitUntil((async () => {
      if (await init(env.DB) === 'new') return;   // vừa nâng cấp bảng: để lần chạy sau mới lấy số
      const late = new Date(ev.scheduledTime).getUTCMinutes() === 15;
      // Hai việc chạy ở hai lượt khác nhau để không vượt giới hạn số lần gọi của gói miễn phí.
      if (late) await nightly(env); else await sync(env);
    })());
  },
  async fetch(req, env) {
    const u = new URL(req.url), path = u.pathname;
    if (!path.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(req) : json({ loi: 'Không có trang này' }, 404);
    if (!env.PAGE_PASSWORD) return json({ loi: 'Chưa đặt secret PAGE_PASSWORD nên trang đang khóa.' }, 503);
    if (!env.DB) return json({ loi: 'Chưa gắn D1 với tên DB.' }, 503);
    try {
      await init(env.DB);
      const isPost = req.method === 'POST'; let b = {};
      if (isPost) { if (req.headers.get('X-Miyako') !== '1') return json({ loi: 'Từ chối' }, 403); b = await req.json().catch(() => null); if (!b || typeof b !== 'object') b = {}; }
      if (isPost && path === '/api/login') { const [o, h] = await login(b, req, env); return json(o, 200, h); }
      const me = await who(req, env); if (!me) return json({ loi: 'Cần đăng nhập' }, 401);
      if (isPost) {
        if (path === '/api/logout') { await env.DB.prepare('DELETE FROM sess WHERE h=?').bind(me.h).run(); return json({ ok: 1 }, 200, { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` }); }
        const r = await post(path, b, env, me); if (!r) return json({ loi: 'Không có quyền làm việc này' }, 403);
        const { log, ...out } = r, act = LABEL[path.slice(5)]; if (act && log !== undefined) await env.DB.prepare('INSERT INTO log(at,who,act,what) VALUES(?,?,?,?)').bind(vnNow(), me.name, act, String(log).slice(0, 300)).run();
        return json(out);
      }
      if (path === '/api/img') {
        if (me.role !== 'chu' && me.role !== 'quanly') return json({ loi: 'Không có quyền xem' }, 403);
        const i = await one(env.DB, 'SELECT data FROM img WHERE id=?', +u.searchParams.get('id') || 0); if (!i) return json({ loi: 'Không có ảnh' }, 404);
        return new Response(Uint8Array.from(atob(i.data), c => c.charCodeAt(0)), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' } });
      }
      const r = await get(path, u.searchParams, env, me); return r ? json(r) : json({ loi: 'Không có quyền xem mục này' }, 404);
    } catch (e) {
      const dup = /UNIQUE/.test(e.message); if (!(e instanceof Bad) && !dup) console.error(path, e.message);
      return json({ loi: dup ? (/tk\./.test(e.message) ? 'Nhân viên đã được chấm ca này trong ngày' : 'Tên hoặc mã này đã có rồi') : e.message }, e instanceof Bad || dup ? 400 : 500);
    }
  },
};
