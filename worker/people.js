// Nhân viên, chấm công, bảng lương, chi phí vận hành.
import { Bad, J, all, one, day, optDay, need, str, pos, oneOf, vnNow, METHODS } from './lib.js';
const SHIFTS = ['sang', 'chieu', 'toi', 'ca_ngay', 'khac'];
const hm = s => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s || ''); return m ? +m[1] * 60 + +m[2] : null; };

/* Lương: người lương tháng chưa chấm công buổi nào thì tính đủ tháng; có chấm thì theo số ngày công / ngày chuẩn, tối đa đủ tháng. */
export function wage(e, days, hours) {
  if (e.kind === 'PT') return { base: Math.round(e.hourly * hours), allow: Math.round(e.allow) };
  const r = days ? Math.min(days / (e.std || 26), 1) : 1;
  return { base: Math.round(e.base * r), allow: Math.round(e.allow * r) };
}
async function calc(db, p, fresh) {
  const E = await all(db, `SELECT e.*,COALESCE(t.d,0) d,COALESCE(t.h,0) h FROM emp e LEFT JOIN (SELECT emp,COUNT(DISTINCT day) d,SUM(hours) h FROM tk WHERE day BETWEEN ?1 AND ?2 GROUP BY emp) t ON t.emp=e.id
    WHERE (e.off=0 OR t.d>0 OR (e.stop IS NOT NULL AND e.stop>=?1)) AND (e.start IS NULL OR e.start<=?2) AND (e.stop IS NULL OR e.stop>=?1)`, p.a, p.b);
  const rows = E.map(e => { const w = wage(e, e.d, e.h); return [e.id, e.d, e.h, w.base, w.allow]; });
  await db.batch([
    ...(fresh ? [] : [db.prepare(`DELETE FROM slip WHERE per=? AND emp NOT IN (SELECT ${J(0)} FROM json_each(?)) AND bonus=0 AND tips=0 AND adv=0 AND pen=0`).bind(p.id, JSON.stringify(rows))]),
    db.prepare(`INSERT INTO slip(per,emp,days,hours,base,allow) SELECT ?1,${J(0)},${J(1)},${J(2)},${J(3)},${J(4)} FROM json_each(?2) WHERE true ON CONFLICT(per,emp) DO UPDATE SET days=excluded.days,hours=excluded.hours,base=excluded.base,allow=excluded.allow`).bind(p.id, JSON.stringify(rows)),
  ]);
}
const NET = 's.base+s.allow+s.bonus+s.tips-s.adv-s.pen';

export async function getPeople(path, q, db, month, u) {
  const boss = u.role === 'chu' || u.role === 'quanly';
  if (path === '/api/emps') return { rows: boss ? await all(db, 'SELECT * FROM emp ORDER BY off,name') : await all(db, 'SELECT id,code,name,title,kind,off FROM emp WHERE off=0 ORDER BY name') };
  if (path === '/api/tk') return { emps: await all(db, 'SELECT id,code,name,title,kind,std,off FROM emp ORDER BY off,name'), rows: await all(db, 'SELECT * FROM tk WHERE day LIKE ? ORDER BY day,emp', month + '-%') };
  if (!boss) return;
  if (path === '/api/pers') return { rows: await all(db, `SELECT p.*,COUNT(s.emp) n,COALESCE(SUM(${NET}),0) net,COALESCE(SUM(s.base+s.allow+s.bonus+s.tips-s.pen),0) cost FROM per p LEFT JOIN slip s ON s.per=p.id GROUP BY p.id ORDER BY p.a DESC`) };
  if (path === '/api/per') {
    const p = await one(db, 'SELECT * FROM per WHERE id=?', +q.get('id') || 0); if (!p) throw new Bad('Không tìm thấy kỳ lương');
    return { per: p, rows: await all(db, `SELECT s.*,e.code,e.name,e.title,e.kind,e.std,e.bank,${NET} net FROM slip s JOIN emp e ON e.id=s.emp WHERE s.per=? ORDER BY e.name`, p.id) };
  }
  if (path === '/api/exs') return { cats: await all(db, 'SELECT c.*,(SELECT COUNT(*) FROM ex WHERE cat=c.id) n FROM xc c ORDER BY c.kind,c.name'), rows: await all(db, 'SELECT e.*,c.name cat_name,c.kind FROM ex e JOIN xc c ON c.id=e.cat WHERE e.day LIKE ? ORDER BY e.day DESC,e.id DESC LIMIT 1000', month + '-%') };
}

export async function postPeople(path, b, db, u) {
  const id = +b.id || 0, now = vnNow(), per = async (draft = true) => { const p = await one(db, 'SELECT * FROM per WHERE id=?', id); if (!p) throw new Bad('Không tìm thấy kỳ lương'); if (draft && p.status !== 'draft') throw new Bad('Kỳ lương đã chốt. Mở lại trước khi sửa.'); return p; };
  if (path === '/api/tk') {
    const e = await one(db, 'SELECT * FROM emp WHERE id=?', +b.emp || 0); if (!e) throw new Bad('Chưa chọn nhân viên');
    const d = day(b.day), s = oneOf(b.shift || 'ca_ngay', SHIFTS, 'Ca'), i = hm(b.tin), o = hm(b.tout);
    // Ra ca sau nửa đêm thì cộng thêm một ngày.
    const h = i !== null && o !== null ? ((o - i + 1440) % 1440) / 60 : pos(b.hours, 'Số giờ'); if (h > 24) throw new Bad('Số giờ không hợp lệ');
    if (await one(db, `SELECT 1 x FROM per WHERE status<>'draft' AND ? BETWEEN a AND b`, d)) throw new Bad('Ngày này thuộc kỳ lương đã chốt');
    const v = [e.id, d, s, i === null ? null : b.tin, o === null ? null : b.tout, h, str(b.note), u.name];
    if (id) await db.prepare('UPDATE tk SET emp=?,day=?,shift=?,tin=?,tout=?,hours=?,note=?,who=? WHERE id=?').bind(...v, id).run();
    else await db.prepare('INSERT INTO tk(emp,day,shift,tin,tout,hours,note,who) VALUES(?,?,?,?,?,?,?,?)').bind(...v).run();
    return { ok: 1, log: `${e.name} ${d}, ${h} giờ` };
  }
  if (path === '/api/tkall') {
    // Chấm cả nhóm một ngày; người đã chấm ca đó thì giữ nguyên.
    const d = day(b.day), s = oneOf(b.shift || 'ca_ngay', SHIFTS, 'Ca'), h = pos(b.hours, 'Số giờ'), L = (b.emps || []).map(Number); if (!L.length) throw new Bad('Chưa chọn nhân viên'); if (h > 24) throw new Bad('Số giờ không hợp lệ');
    if (await one(db, `SELECT 1 x FROM per WHERE status<>'draft' AND ? BETWEEN a AND b`, d)) throw new Bad('Ngày này thuộc kỳ lương đã chốt');
    await db.prepare(`INSERT OR IGNORE INTO tk(emp,day,shift,hours,who) SELECT value,?1,?2,?3,?4 FROM json_each(?5) WHERE value IN (SELECT id FROM emp)`).bind(d, s, h, u.name, JSON.stringify(L)).run(); return { ok: 1, log: `${L.length} người ${d}` };
  }
  if (u.role !== 'chu' && u.role !== 'quanly') return;
  if (path === '/api/tkdel') {
    const t = await one(db, 'SELECT * FROM tk WHERE id=?', id); if (!t) throw new Bad('Không tìm thấy dòng công');
    if (await one(db, `SELECT 1 x FROM per WHERE status<>'draft' AND ? BETWEEN a AND b`, t.day)) throw new Bad('Ngày này thuộc kỳ lương đã chốt');
    await db.prepare('DELETE FROM tk WHERE id=?').bind(id).run(); return { ok: 1, log: `${t.emp} ${t.day}` };
  }
  if (path === '/api/emp') {
    const v = [need(b.name, 'tên nhân viên'), str(b.phone, 40), str(b.email), str(b.title), oneOf(b.kind || 'FT', ['FT', 'PT'], 'Loại'), pos(b.base, 'Lương'), pos(b.hourly, 'Lương giờ'), pos(b.allow, 'Phụ cấp'), pos(b.std ?? 26, 'Ngày công chuẩn') || 26, optDay(b.start, 'Ngày vào'), optDay(b.stop, 'Ngày nghỉ'), str(b.bank), str(b.note, 500), b.off ? 1 : 0];
    let code = str(b.code, 20); if (!code) code = 'NV' + String(((await one(db, `SELECT MAX(CAST(SUBSTR(code,3) AS INTEGER)) n FROM emp WHERE code LIKE 'NV%'`))?.n || 0) + 1).padStart(3, '0');
    if (id) await db.prepare('UPDATE emp SET name=?,phone=?,email=?,title=?,kind=?,base=?,hourly=?,allow=?,std=?,start=?,stop=?,bank=?,note=?,off=?,code=? WHERE id=?').bind(...v, code, id).run();
    else await db.prepare('INSERT INTO emp(name,phone,email,title,kind,base,hourly,allow,std,start,stop,bank,note,off,code) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(...v, code).run();
    return { ok: 1, log: `${code} ${v[0]}` };
  }
  if (path === '/api/empdel') {
    if (await one(db, 'SELECT 1 x FROM tk WHERE emp=?1 UNION SELECT 1 FROM slip WHERE emp=?1', id)) throw new Bad('Nhân viên đã có chấm công hoặc lương, không xóa được. Hãy chọn Đã nghỉ.');
    await db.prepare('DELETE FROM emp WHERE id=?').bind(id).run(); return { ok: 1, log: String(id) };
  }
  if (path === '/api/per') {
    const a = day(b.a, 'Từ ngày', true), z = day(b.b, 'Đến ngày', true); if (a > z) throw new Bad('Từ ngày phải trước đến ngày');
    const o = await one(db, 'SELECT name FROM per WHERE a<=? AND b>=?', z, a); if (o) throw new Bad(`Trùng ngày với kỳ "${o.name}"`);
    await db.prepare('INSERT INTO per(name,a,b) VALUES(?,?,?)').bind(need(b.name, 'tên kỳ lương'), a, z).run();
    const p = await one(db, 'SELECT * FROM per WHERE a=? AND b=?', a, z); await calc(db, p, true); return { ok: 1, id: p.id, log: p.name };
  }
  if (path === '/api/percalc') { const p = await per(); await calc(db, p); return { ok: 1, log: p.name }; }
  if (path === '/api/slip') {
    const p = await per(), v = ['bonus', 'tips', 'adv', 'pen'].map(k => pos(b[k], 'Số tiền'));
    await db.prepare('UPDATE slip SET bonus=?,tips=?,adv=?,pen=?,note=? WHERE per=? AND emp=?').bind(...v, str(b.note), p.id, +b.emp).run(); return { ok: 1, log: `${p.name}, nhân viên ${b.emp}` };
  }
  if (path === '/api/perstatus') {
    const p = await per(false), to = { draft: ['finalized'], finalized: ['draft', 'paid'], paid: [] }[p.status]; if (!to.includes(b.status)) throw new Bad('Không chuyển được sang trạng thái này');
    if (b.status === 'finalized' && !await one(db, 'SELECT 1 x FROM slip WHERE per=?', id)) throw new Bad('Kỳ lương chưa có nhân viên nào');
    await db.prepare('UPDATE per SET status=?,paid_at=? WHERE id=?').bind(b.status, b.status === 'paid' ? now : null, id).run(); return { ok: 1, log: `${p.name}: ${b.status}` };
  }
  if (path === '/api/perdel') { const p = await per(); await db.batch([db.prepare('DELETE FROM slip WHERE per=?').bind(id), db.prepare('DELETE FROM per WHERE id=?').bind(id)]); return { ok: 1, log: p.name }; }
  if (path === '/api/xc') {
    const n = need(b.name, 'tên danh mục', 60), k = oneOf(b.kind, ['fixed', 'variable'], 'Loại');
    await (id ? db.prepare('UPDATE xc SET name=?,kind=? WHERE id=?').bind(n, k, id) : db.prepare('INSERT INTO xc(name,kind) VALUES(?,?)').bind(n, k)).run(); return { ok: 1, log: n };
  }
  if (path === '/api/xcdel') { if (await one(db, 'SELECT 1 x FROM ex WHERE cat=?', id)) throw new Bad('Danh mục đang có chi phí, không xóa được'); await db.prepare('DELETE FROM xc WHERE id=?').bind(id).run(); return { ok: 1, log: String(id) }; }
  if (path === '/api/ex') {
    if (!await one(db, 'SELECT 1 x FROM xc WHERE id=?', +b.cat || 0)) throw new Bad('Chưa chọn danh mục');
    const v = [+b.cat, need(b.title, 'nội dung chi'), Math.round(pos(b.amount, 'Số tiền')), day(b.day, 'Ngày', true), oneOf(b.status || 'paid', ['pending', 'paid'], 'Trạng thái'), oneOf(b.method || 'bank', METHODS, 'Cách trả'), str(b.vendor), str(b.inv_no, 60), +b.img || null, str(b.note, 500)]; if (!v[2]) throw new Bad('Chưa nhập số tiền');
    if (id) await db.prepare('UPDATE ex SET cat=?,title=?,amount=?,day=?,status=?,method=?,vendor=?,inv_no=?,img=?,note=? WHERE id=?').bind(...v, id).run();
    else await db.prepare('INSERT INTO ex(cat,title,amount,day,status,method,vendor,inv_no,img,note,who,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(...v, u.name, now).run();
    return { ok: 1, log: `${v[1]}: ${v[2].toLocaleString('vi-VN')}` };
  }
  if (path === '/api/exdel') { const e = await one(db, 'SELECT * FROM ex WHERE id=?', id); if (!e) throw new Bad('Không tìm thấy khoản chi'); await db.prepare('DELETE FROM ex WHERE id=?').bind(id).run(); return { ok: 1, log: `${e.title}: ${e.amount.toLocaleString('vi-VN')}` }; }
}
