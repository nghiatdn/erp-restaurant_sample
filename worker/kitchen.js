// Kho, định lượng, cost món, thực đơn, đơn bán.
import { Bad, J, DELTA, LIVE, SOLD, RATE, START, channel, all, one, day, need, str, pos, oneOf, norm, vnNow, today, shift, manual, groups, setGroup, PUTLINE, BASE } from './lib.js';
const FORGET = `DELETE FROM pcost WHERE k=?`;   // sửa cost hay định lượng bằng tay thì tính lại cả các tháng cũ

export async function getKitchen(path, q, db, u) {
  const money = u.role === 'chu' || u.role === 'quanly';
  if (path === '/api/recipes') return {
    dishes: await all(db, `SELECT x.k,MAX(x.n) n,MAX(x.u) u,MAX(d.cat) cat FROM (SELECT k,name n,NULL u FROM cost UNION ALL SELECT DISTINCT k,name,unit FROM line WHERE inv IN (SELECT id FROM inv WHERE day>=?) UNION ALL SELECT k,name,NULL FROM dish) x LEFT JOIN dish d ON d.k=x.k GROUP BY x.k ORDER BY n`, shift(today(), -60)),
    rec: await all(db, 'SELECT * FROM rec'), ings: await all(db, `SELECT id,name,unit,loss,cat${money ? ',price' : ''} FROM ing WHERE COALESCE(off,0)=0 ORDER BY name`) };
  if (path === '/api/orders') {
    const d = q.get('d') || today();
    return { rows: await all(db, `SELECT i.*,(SELECT COUNT(*) FROM line WHERE inv=i.id) lines,(SELECT GROUP_CONCAT(ch) FROM (SELECT ch FROM line WHERE inv=i.id GROUP BY ch ORDER BY SUM(gross) DESC)) chs${money ? `,(SELECT SUM(l.qty*c.p) FROM line l JOIN (${LIVE}) c ON c.k=l.k WHERE l.inv=i.id) cost,(SELECT SUM(net) FROM line WHERE inv=i.id) net` : ''} FROM inv i WHERE i.day=? ORDER BY i.no DESC LIMIT 400`, d) };
  }
  if (path === '/api/order') {
    const i = await one(db, 'SELECT * FROM inv WHERE id=?', q.get('id') || ''); if (!i) throw new Bad('Không tìm thấy hóa đơn');
    return { inv: i, lines: await all(db, money ? `SELECT l.*,c.p FROM line l LEFT JOIN (${LIVE}) c ON c.k=l.k WHERE l.inv=? ORDER BY l.gross DESC` : 'SELECT * FROM line WHERE inv=? ORDER BY gross DESC', i.id) };
  }
  if (!money) return;
  if (path === '/api/menu') {
    const b = today(), a = [shift(b, -30), START].sort().pop();
    return { a, b, rows: await all(db, `SELECT x.k,COALESCE(x.name,d.name,c.name) name,x.unit,COALESCE(x.ch,d.grp) ch,x.q,x.t,x.g,x.n,c.p,d.grp,d.price,(SELECT COUNT(*) FROM rec WHERE k=x.k) rec FROM
      (SELECT l.k,MAX(l.name) name,MAX(l.unit) unit,l.ch,SUM(l.qty) q,SUM(l.net) t,SUM(l.gross) g,COUNT(DISTINCT l.inv) n FROM line l JOIN inv i ON i.id=l.inv WHERE ${SOLD} AND i.day BETWEEN ?1 AND ?2 AND l.ch<>'X' GROUP BY l.k,l.ch
       UNION ALL SELECT k,name,NULL,NULL,0,0,0,0 FROM cost WHERE k NOT IN (SELECT l.k FROM line l JOIN inv i ON i.id=l.inv WHERE i.day BETWEEN ?1 AND ?2)
       UNION ALL SELECT k,name,NULL,NULL,0,0,0,0 FROM dish WHERE k NOT IN (SELECT k FROM cost) AND k NOT IN (SELECT l.k FROM line l JOIN inv i ON i.id=l.inv WHERE i.day BETWEEN ?1 AND ?2)) x
      LEFT JOIN (${LIVE}) c ON c.k=x.k LEFT JOIN dish d ON d.k=x.k ORDER BY x.g DESC`, a, b) };
  }
}

export async function postKitchen(path, b, db, u) {
  const now = vnNow(), who = u.name, boss = u.role === 'chu' || u.role === 'quanly';
  const has = async () => { const g = await one(db, 'SELECT * FROM ing WHERE id=?', +b.ing || 0); if (!g) throw new Bad('Chưa chọn nguyên liệu'); return g; };
  if (path === '/api/move') {
    const d = day(b.day), t = oneOf(b.type, boss ? ['in', 'waste', 'adj'] : ['in', 'waste'], 'Loại phiếu'), g = await has();
    let q; if (t === 'adj') { q = Number(b.qty); if (!Number.isFinite(q) || Math.abs(q) > 1e6) throw new Bad('Số lượng không hợp lệ'); } else q = pos(b.qty, 'Số lượng');
    if (!q) throw new Bad('Chưa nhập số lượng');
    if (t === 'adj' && !str(b.note)) throw new Bad('Điều chỉnh kho phải ghi lý do');
    const p = t === 'in' ? (b.price ? pos(b.price, 'Giá') : null) : g.price;
    const S = [db.prepare('INSERT INTO mv(day,type,ing,qty,price,note,who,at) VALUES(?,?,?,?,?,?,?,?)').bind(d, t, g.id, q, p, str(b.note), who, now)];
    if (t === 'in' && p) S.push(db.prepare(`UPDATE ing SET price=? WHERE id=? AND NOT EXISTS(SELECT 1 FROM mv WHERE ing=? AND type='in' AND price>0 AND day>?)`).bind(p, g.id, g.id, d));
    await db.batch(S); return { ok: 1, log: `${{ in: 'Nhập', waste: 'Hủy', adj: 'Điều chỉnh' }[t]} ${g.name} ${q} ${g.unit}` };
  }
  if (path === '/api/count') {
    const d = day(b.day), rows = (b.items || []).map(x => [d, +x.ing, pos(x.whole || 0, 'Số đếm'), pos(x.prep || 0, 'Số đếm'), who, now]); if (!rows.length) throw new Bad('Chưa đếm nguyên liệu nào');
    await db.prepare(`INSERT OR REPLACE INTO cnt SELECT ${[0, 1, 2, 3, 4, 5].map(J).join(',')} FROM json_each(?) WHERE ${J(1)} IN (SELECT id FROM ing)`).bind(JSON.stringify(rows)).run();
    return { ok: rows.length, log: `${rows.length} nguyên liệu ngày ${d}` };
  }
  if (!boss) return;
  const okGroup = async g => { if (!g) return null; if (!(await groups(db)).some(x => x.id === g)) throw new Bad('Nhóm này không còn'); return g; };
  if (path === '/api/grp') {
    const n = need(b.name, 'tên nhóm', 40), G = await groups(db), id = str(b.id, 10), c = Math.round(pos(b.color, 'Màu')); if (c > 7) throw new Bad('Màu không hợp lệ'); if (G.some(g => g.id !== id && norm(g.name) === norm(n))) throw new Bad('Tên nhóm này đã có');
    if (id) { if (!G.some(g => g.id === id)) throw new Bad('Nhóm này không còn'); await db.prepare('UPDATE sgrp SET name=?,color=? WHERE id=?').bind(n, c, id).run(); return { ok: 1, id, log: n }; }
    if (G.length >= 8) throw new Bad('Tối đa 8 nhóm, nhiều hơn thì biểu đồ khó đọc');
    const nid = 'G' + ((await one(db, `SELECT MAX(CAST(SUBSTR(id,2) AS INTEGER)) n FROM (SELECT id FROM sgrp WHERE id LIKE 'G%' UNION SELECT ch FROM line WHERE ch LIKE 'G%')`))?.n + 1 || 1);
    await db.prepare('INSERT INTO sgrp VALUES(?,?,?,(SELECT COALESCE(MAX(ord),0)+1 FROM sgrp))').bind(nid, n, c).run(); return { ok: 1, id: nid, log: n };
  }
  if (path === '/api/grpset') {
    const g = await okGroup(b.grp), L = (b.items || []).map(n => [norm(need(n, 'tên món')), str(n), g]); if (!L.length) throw new Bad('Chưa chọn món nào'); if (L.length > 1000) throw new Bad('Quá nhiều món');
    await db.batch(setGroup(db, L)); return { ok: L.length, log: `${L.length} món vào ${g ? (await groups(db)).find(x => x.id === g).name : 'tự xếp'}` };
  }
  if (path === '/api/grpdel') {
    const g = await okGroup(str(b.id)); if (!g || BASE.includes(g)) throw new Bad('Bốn nhóm gốc không xóa được, chỉ đổi tên');
    const name = (await groups(db)).find(x => x.id === g).name, L = (await all(db, 'SELECT k,name FROM dish WHERE grp=?', g)).map(d => [d.k, d.name, null]);
    await db.batch([...setGroup(db, L), db.prepare('DELETE FROM sgrp WHERE id=?').bind(g)]); return { ok: 1, log: name };
  }
  if (path === '/api/uncount') { await db.prepare('DELETE FROM cnt WHERE day=? AND ing=?').bind(str(b.day), +b.ing).run(); return { ok: 1, log: `${b.day} mã ${b.ing}` }; }
  if (path === '/api/unmove') {
    const v = await one(db, 'SELECT v.*,g.name FROM mv v LEFT JOIN ing g ON g.id=v.ing WHERE v.id=?', +b.id || 0); if (!v) throw new Bad('Không tìm thấy phiếu');
    if (v.pl) throw new Bad('Dòng này thuộc phiếu nhập nhiều hàng. Hãy sửa ở mục Phiếu nhập.');
    await db.prepare('DELETE FROM mv WHERE id=?').bind(v.id).run(); return { ok: 1, log: `${v.name} ${v.qty}, ${v.day}` };
  }
  if (path === '/api/cost') {
    const n = need(b.name, 'tên món'), k = norm(n), d = await one(db, `SELECT d FROM (${DELTA}) WHERE k=?`, k), S = [];
    if (b.cost !== undefined && b.cost !== null) S.push(db.prepare('INSERT OR REPLACE INTO cost VALUES(?,?,?)').bind(k, n, pos(b.cost, 'Cost') - (d?.d || 0)), db.prepare(FORGET).bind(k));
    if (b.price !== undefined) S.push(db.prepare('INSERT INTO dish(k,name,price) VALUES(?1,?2,?3) ON CONFLICT(k) DO UPDATE SET price=?3').bind(k, n, b.price ? pos(b.price, 'Giá bán') : null));
    if (b.grp !== undefined) S.push(...setGroup(db, [[k, n, await okGroup(b.grp)]]));
    if (!S.length) throw new Bad('Chưa có gì để lưu');
    await db.batch(S); return { ok: 1, log: n };
  }
  if (path === '/api/dishdel') {
    const k = norm(b.name); if (await one(db, 'SELECT 1 x FROM line WHERE k=? LIMIT 1', k)) throw new Bad('Món đã có trên hóa đơn CukCuk nên không xóa được');
    await db.batch(['cost', 'rec', 'dish', 'pcost'].map(t => db.prepare(`DELETE FROM ${t} WHERE k=?`).bind(k))); return { ok: 1, log: b.name };
  }
  if (path === '/api/ing') {
    const n = need(b.name, 'tên'), loss = pos(b.loss, 'Loss') / 100; if (loss >= 1) throw new Bad('Loss phải dưới 100%');
    const v = [n, str(b.unit, 20) || 'kg', loss, pos(b.price, 'Giá'), b.grp === 'A' ? 'A' : 'B', Math.round(pos(b.lead ?? 2)), Math.round(pos(b.keep ?? 3)), str(b.cat, 60), pos(b.min, 'Tồn tối thiểu'), b.off ? 1 : 0];
    if (b.id) await db.prepare('UPDATE ing SET name=?,unit=?,loss=?,price=?,grp=?,lead=?,keep=?,cat=?,min=?,off=? WHERE id=?').bind(...v, +b.id).run();
    else await db.prepare('INSERT INTO ing(name,unit,loss,price,price0,grp,lead,keep,cat,min,off) VALUES(?1,?2,?3,?4,?4,?5,?6,?7,?8,?9,?10)').bind(...v).run();
    return { ok: 1, id: +b.id || (await one(db, 'SELECT id FROM ing WHERE name=?', n)).id, log: n };
  }
  if (path === '/api/ingdel') {
    const id = +b.id || 0; if (await one(db, 'SELECT 1 x FROM mv WHERE ing=?1 UNION SELECT 1 FROM cnt WHERE ing=?1 UNION SELECT 1 FROM rec WHERE ing=?1 UNION SELECT 1 FROM pl WHERE ing=?1', id)) throw new Bad('Nguyên liệu đã có phiếu hoặc định lượng, không xóa được. Hãy chọn Ngừng dùng.');
    await db.prepare('DELETE FROM ing WHERE id=?').bind(id).run(); return { ok: 1, log: String(id) };
  }
  if (path === '/api/recipe') {
    const k = norm(need(b.name, 'tên món')), g = await has(), net = pos(b.net, 'Định lượng');
    await db.batch([net ? db.prepare('INSERT OR REPLACE INTO rec VALUES(?,?,?)').bind(k, g.id, net) : db.prepare('DELETE FROM rec WHERE k=? AND ing=?').bind(k, g.id), db.prepare(FORGET).bind(k)]);
    return { ok: 1, log: `${b.name}: ${g.name} ${net}` };
  }
  if (path === '/api/combo') {
    // Combo = cộng định lượng và cost của các món thành phần. Lưu lại thì ghi đè định lượng cũ của combo.
    const n = need(b.name, 'tên combo'), k = norm(n), L = (b.items || []).map(x => [norm(x.name), pos(x.qty, 'Số phần')]).filter(x => x[0] && x[1]); if (!L.length) throw new Bad('Combo chưa có món nào'); if (L.some(x => x[0] === k)) throw new Bad('Combo không thể chứa chính nó');
    const j = JSON.stringify(L), miss = await all(db, `SELECT ${J(0)} k FROM json_each(?) WHERE ${J(0)} NOT IN (SELECT k FROM cost)`, j); if (miss.length) throw new Bad('Món thành phần chưa có cost: ' + miss.map(m => m.k).join(', '));
    await db.batch([
      db.prepare('DELETE FROM rec WHERE k=?').bind(k),
      db.prepare(`INSERT INTO rec SELECT ?1,r.ing,SUM(r.net*${J(1)}) FROM json_each(?2) JOIN rec r ON r.k=${J(0)} GROUP BY r.ing`).bind(k, j),
      db.prepare(`INSERT OR REPLACE INTO cost SELECT ?1,?2,SUM(c.unit_cost*${J(1)}) FROM json_each(?3) JOIN cost c ON c.k=${J(0)}`).bind(k, n, j),
      db.prepare(FORGET).bind(k),
      db.prepare(`INSERT OR IGNORE INTO dish(k,name) VALUES(?1,?2)`).bind(k, n),
    ]); return { ok: 1, log: n };
  }
  if (path === '/api/import') {
    const R = b.rows || []; if (!Array.isArray(R) || !R.length) throw new Bad('File không có dòng nào'); if (R.length > 3000) throw new Bad('File quá 3000 dòng');
    const row = (i, f) => { try { return f(R[i]); } catch (e) { throw new Bad(`Dòng ${i + 2}: ${e.message}`); } }, map = f => R.map((_, i) => row(i, f));
    if (b.kind === 'ing') {
      const L = map(r => { const loss = pos(r[2], 'Loss'); if (loss >= 100) throw new Bad('Loss phải dưới 100%'); return [need(r[0], 'tên'), str(r[1], 20) || 'kg', loss / 100, pos(r[3], 'Giá'), str(r[4], 60), /ngày|a/i.test(str(r[5])) ? 'A' : 'B', pos(r[6], 'Tồn tối thiểu')]; });
      await db.prepare(`INSERT INTO ing(name,unit,loss,price,price0,cat,grp,min) SELECT ${J(0)},${J(1)},${J(2)},${J(3)},${J(3)},${J(4)},${J(5)},${J(6)} FROM json_each(?) WHERE true ON CONFLICT(name) DO UPDATE SET unit=excluded.unit,loss=excluded.loss,price=excluded.price,cat=excluded.cat,grp=excluded.grp,min=excluded.min`).bind(JSON.stringify(L)).run();
    } else if (b.kind === 'rec' || b.kind === 'cnt') {
      const ids = new Map((await all(db, 'SELECT id,name FROM ing')).map(g => [norm(g.name), g.id])), id = n => { const x = ids.get(norm(n)); if (!x) throw new Bad(`chưa có nguyên liệu "${str(n)}"`); return x; };
      if (b.kind === 'rec') {
        const L = map(r => [norm(need(r[0], 'tên món')), id(r[1]), pos(r[2], 'Định lượng')]);
        await db.batch([db.prepare(`INSERT OR REPLACE INTO rec SELECT ${J(0)},${J(1)},${J(2)} FROM json_each(?)`).bind(JSON.stringify(L)), db.prepare('DELETE FROM rec WHERE net=0'), db.prepare(`DELETE FROM pcost WHERE k IN (SELECT ${J(0)} FROM json_each(?))`).bind(JSON.stringify(L))]);
      } else { const d = day(b.day), L = map(r => [d, id(r[0]), pos(r[1], 'Số nguyên'), pos(r[2], 'Số sơ chế'), who, now]); await db.prepare(`INSERT OR REPLACE INTO cnt SELECT ${[0, 1, 2, 3, 4, 5].map(J).join(',')} FROM json_each(?)`).bind(JSON.stringify(L)).run(); }
    } else if (b.kind === 'cost') {
      const G = new Map((await groups(db)).map(g => [norm(g.name), g.id])), grp = v => { const n = str(v, 60); if (!n) return null; const g = G.get(norm(n)); if (!g) throw new Bad(`chưa có nhóm "${n}", tạo ở mục Nhóm món trước`); return g; };
      const L = map(r => [norm(need(r[0], 'tên món')), str(r[0]), r[1] === null || r[1] === '' || r[1] === undefined ? null : pos(r[1], 'Cost'), grp(r[2]), r[3] ? pos(r[3], 'Giá bán') : null]), j = JSON.stringify(L);
      await db.batch([
        db.prepare(`INSERT OR REPLACE INTO cost SELECT ${J(0)},${J(1)},${J(2)}-COALESCE((SELECT d FROM (${DELTA}) WHERE k=${J(0)}),0) FROM json_each(?) WHERE ${J(2)} IS NOT NULL`).bind(j),
        db.prepare(`INSERT INTO dish(k,name,price) SELECT ${J(0)},${J(1)},${J(4)} FROM json_each(?) WHERE true ON CONFLICT(k) DO UPDATE SET price=COALESCE(excluded.price,price)`).bind(j),
        ...(L.some(r => r[3]) ? setGroup(db, L.filter(r => r[3]).map(r => [r[0], r[1], r[3]])) : []),
        db.prepare(`DELETE FROM pcost WHERE k IN (SELECT ${J(0)} FROM json_each(?))`).bind(j)]);
    } else throw new Bad('Loại file không hợp lệ');
    return { ok: R.length, log: `${b.kind}: ${R.length} dòng` };
  }
  if (path === '/api/order') {
    const d = day(b.day), type = oneOf(+b.type || 1, [1, 2], 'Loại đơn'), id = 'M-' + crypto.randomUUID(), p = 'TC-' + d.replace(/-/g, '') + '-';
    const own = await manual(db), L = (b.lines || []).map((l, i) => { const n = need(l.name, `tên món dòng ${i + 1}`), q = pos(l.qty, `Số lượng dòng ${i + 1}`), g = pos(l.price, `Giá dòng ${i + 1}`) * q; if (!q) throw new Bad(`Dòng ${i + 1}: chưa có số lượng`); const c = channel(type, n, '', 0); return [id, norm(n), n, str(l.unit, 20), own.get(norm(n)) || c, q, g, g / (1 + RATE[c]), c]; });
    if (!L.length) throw new Bad('Đơn chưa có món nào');
    const sum = L.reduce((t, l) => t + l[6], 0), off = pos(b.discount, 'Giảm giá'); if (off > sum) throw new Bad('Giảm giá lớn hơn tổng đơn');
    const f = sum ? (sum - off) / sum : 1; for (const l of L) { l[6] *= f; l[7] *= f; }
    const m = await one(db, 'SELECT MAX(no) m FROM inv WHERE no LIKE ?', p + '%'), no = p + String((+(m?.m || '').slice(p.length) || 0) + 1).padStart(3, '0');
    await db.batch([db.prepare(`INSERT INTO inv(id,no,day,type,status,total,sig,need) VALUES(?,?,?,?,3,?,?,0)`).bind(id, no, d, type, sum - off, str(b.note)), db.prepare(PUTLINE).bind(JSON.stringify(L))]);
    return { ok: 1, id, log: `${no}: ${Math.round(sum - off).toLocaleString('vi-VN')}` };
  }
  if (path === '/api/orderstatus') {
    const i = await one(db, 'SELECT * FROM inv WHERE id=?', str(b.id)); if (!i) throw new Bad('Không tìm thấy hóa đơn'); if (!i.id.startsWith('M-')) throw new Bad('Hóa đơn CukCuk phải hủy trên CukCuk');
    if (b.purge) { if (i.status !== 5) throw new Bad('Hủy đơn trước rồi mới xóa hẳn được'); await db.batch([db.prepare('DELETE FROM line WHERE inv=?').bind(i.id), db.prepare('DELETE FROM inv WHERE id=?').bind(i.id)]); }
    else await db.prepare('UPDATE inv SET status=? WHERE id=?').bind(b.cancel ? 5 : 3, i.id).run();
    return { ok: 1, log: `${i.no}: ${b.purge ? 'xóa hẳn' : b.cancel ? 'hủy' : 'khôi phục'}` };
  }
  if (path === '/api/seed') {
    if (u.role !== 'chu') return;
    if (!Array.isArray(b.ing) || !Array.isArray(b.rec) || !Array.isArray(b.cost)) throw new Bad('File không đúng');
    if ((await one(db, 'SELECT COUNT(*) n FROM ing')).n) throw new Bad('Đã có dữ liệu nguyên liệu, không nạp lại.');
    await db.batch([
      db.prepare(`INSERT INTO ing(name,unit,loss,price,price0,grp) SELECT ${J(0)},${J(1)},${J(2)},${J(3)},${J(3)},${J(4)} FROM json_each(?)`).bind(JSON.stringify(b.ing)),
      db.prepare(`INSERT OR REPLACE INTO rec SELECT ${J(0)},(SELECT id FROM ing WHERE name=${J(1)}),${J(2)} FROM json_each(?)`).bind(JSON.stringify(b.rec.map(r => [norm(r[0]), r[1], r[2]]))),
      db.prepare(`INSERT OR REPLACE INTO cost SELECT ${J(0)},${J(1)},${J(2)} FROM json_each(?)`).bind(JSON.stringify(b.cost.map(r => [norm(r[0]), r[0], r[1]]))),
    ]); return { ok: b.ing.length, log: 'Nạp dữ liệu ban đầu' };
  }
}
