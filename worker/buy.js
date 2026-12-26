// Nhà cung cấp, phiếu nhập, thanh toán, chứng từ kho.
import { Bad, J, J1, SOLD, all, one, day, optDay, need, str, pos, oneOf, norm, vnNow, today, shift, METHODS } from './lib.js';

const PAID = `COALESCE((SELECT SUM(a.amount) FROM alloc a WHERE a.po=p.id),0)`;
const PO = `SELECT p.*,s.name sup_name,${PAID} paid,(SELECT COUNT(*) FROM pl WHERE po=p.id) lines FROM po p LEFT JOIN sup s ON s.id=p.sup`;
const getSup = async (db, id) => { const s = await one(db, 'SELECT * FROM sup WHERE id=?', +id || 0); if (!s) throw new Bad('Chưa chọn nhà cung cấp'); return s; };
const getPo = async (db, id) => { const p = await one(db, PO + ' WHERE p.id=?', +id || 0); if (!p) throw new Bad('Không tìm thấy phiếu nhập'); return p; };

/* Gỡ hàng của một phiếu ra khỏi kho và trả giá nguyên liệu về trước đó nếu giá đang lấy từ phiếu này. */
const takeOut = (db, id) => [
  db.prepare(`UPDATE ing SET price=COALESCE((SELECT v.price FROM mv v WHERE v.ing=ing.id AND v.type='in' AND v.price>0 AND COALESCE(v.pl,0) NOT IN (SELECT id FROM pl WHERE po=?1) ORDER BY v.day DESC,v.id DESC LIMIT 1),(SELECT prev FROM pl WHERE po=?1 AND ing=ing.id AND prev>0 LIMIT 1),price)
    WHERE id IN (SELECT ing FROM pl WHERE po=?1) AND EXISTS(SELECT 1 FROM mv v JOIN pl ON pl.id=v.pl WHERE pl.po=?1 AND v.ing=ing.id AND ABS(v.price-ing.price)<0.5)`).bind(id),
  db.prepare(`DELETE FROM mv WHERE pl IN (SELECT id FROM pl WHERE po=?)`).bind(id),
];
const PUT = `INSERT INTO mv(day,type,ing,qty,price,note,who,at,pl) SELECT p.day,'in',l.ing,l.qty*l.factor,l.amount/(l.qty*l.factor),p.no||' '||COALESCE(s.name,''),p.who,p.at,l.id FROM pl l JOIN po p ON p.id=l.po LEFT JOIN sup s ON s.id=p.sup WHERE l.ing IS NOT NULL AND p.no=?`;
/* Giá nguyên liệu = giá của lần nhập mới nhất theo ngày. */
const REPRICE = `UPDATE ing SET price=(SELECT v.price FROM mv v WHERE v.ing=ing.id AND v.type='in' AND v.price>0 ORDER BY v.day DESC,v.id DESC LIMIT 1) WHERE id IN (SELECT l.ing FROM pl l JOIN po p ON p.id=l.po WHERE p.no=? AND l.amount>0)`;

export async function getBuy(path, q, db, month) {
  if (path === '/api/sups') return { rows: await all(db, `SELECT s.*,COALESCE(b.total,0) total,COALESCE(b.n,0) n,COALESCE(b.total,0)-COALESCE(a.paid,0) debt,b.last FROM sup s
    LEFT JOIN (SELECT sup,SUM(total) total,COUNT(*) n,MAX(day) last FROM po WHERE del IS NULL GROUP BY sup) b ON b.sup=s.id
    LEFT JOIN (SELECT p.sup,SUM(a.amount) paid FROM alloc a JOIN po p ON p.id=a.po WHERE p.del IS NULL GROUP BY p.sup) a ON a.sup=s.id ORDER BY s.off,debt DESC,s.name`) };
  if (path === '/api/sup') {
    const s = await getSup(db, q.get('id'));
    return { sup: s, pos: await all(db, PO + ' WHERE p.sup=? AND p.del IS NULL ORDER BY p.day DESC,p.id DESC LIMIT 200', s.id), pays: await all(db, 'SELECT * FROM pay WHERE sup=? ORDER BY day DESC,id DESC LIMIT 200', s.id),
      items: await all(db, `SELECT l.name,l.ing,l.unit,SUM(l.qty) qty,SUM(l.amount) amount,MAX(p.day) last FROM pl l JOIN po p ON p.id=l.po WHERE p.sup=? AND p.del IS NULL GROUP BY COALESCE(l.ing,l.name),l.unit ORDER BY amount DESC LIMIT 50`, s.id) };
  }
  if (path === '/api/pos') {
    if (q.get('trash')) return { rows: await all(db, PO + ' WHERE p.del IS NOT NULL ORDER BY p.del DESC LIMIT 200') };
    return { rows: await all(db, PO + ` WHERE p.del IS NULL AND (p.day LIKE ?1 OR (?2='1' AND p.total-${PAID}>0.5)) ORDER BY p.day DESC,p.id DESC LIMIT 500`, month + '-%', q.get('debt') || '') };
  }
  if (path === '/api/po') {
    const p = await getPo(db, q.get('id'));
    return { po: p, lines: await all(db, 'SELECT l.*,g.name ing_name,g.unit ing_unit FROM pl l LEFT JOIN ing g ON g.id=l.ing WHERE l.po=? ORDER BY l.id', p.id),
      pays: await all(db, 'SELECT y.id,y.day,y.method,y.ref,a.amount FROM alloc a JOIN pay y ON y.id=a.pay WHERE a.po=? ORDER BY y.day', p.id),
      log: await all(db, `SELECT * FROM log WHERE what LIKE ? ORDER BY id DESC LIMIT 30`, p.no + '%') };
  }
  if (path === '/api/pays') return { rows: await all(db, `SELECT y.*,s.name sup_name,(SELECT GROUP_CONCAT(p.no,', ') FROM alloc a JOIN po p ON p.id=a.po WHERE a.pay=y.id) pos FROM pay y LEFT JOIN sup s ON s.id=y.sup WHERE y.day LIKE ? ORDER BY y.day DESC,y.id DESC LIMIT 500`, month + '-%') };
  if (path === '/api/ledger') {
    const g = +q.get('ing') || 0;
    return { moves: await all(db, `SELECT v.*,g.name,g.unit,l.po FROM mv v JOIN ing g ON g.id=v.ing LEFT JOIN pl l ON l.id=v.pl WHERE v.day LIKE ?1 AND (?2=0 OR v.ing=?2) ORDER BY v.day DESC,v.id DESC LIMIT 500`, month + '-%', g),
      used: await all(db, `SELECT i.day,r.ing,g.name,g.unit,SUM(l.qty*r.net)/(1-g.loss) qty FROM inv i JOIN line l ON l.inv=i.id JOIN rec r ON r.k=l.k JOIN ing g ON g.id=r.ing WHERE i.day BETWEEN substr(?1,1,8)||'01' AND substr(?1,1,8)||'31' AND ${SOLD} AND (?2=0 OR r.ing=?2) GROUP BY i.day,r.ing ORDER BY i.day DESC,qty*g.price DESC LIMIT ${g ? 40 : 600}`, month + '-%', g),
      counts: await all(db, `SELECT c.*,g.name,g.unit,c.whole+c.prep/(1-g.loss) qty FROM cnt c JOIN ing g ON g.id=c.ing WHERE c.day LIKE ?1 AND (?2=0 OR c.ing=?2) ORDER BY c.day DESC LIMIT 500`, month + '-%', g) };
  }
  if (path === '/api/ing') {
    const id = +q.get('id') || 0, g = await one(db, 'SELECT * FROM ing WHERE id=?', id); if (!g) throw new Bad('Không tìm thấy nguyên liệu');
    return { ing: g, prices: await all(db, `SELECT v.day,v.price,v.qty,v.note,l.po FROM mv v LEFT JOIN pl l ON l.id=v.pl WHERE v.ing=? AND v.type='in' AND v.price>0 ORDER BY v.day DESC,v.id DESC LIMIT 60`, id),
      dishes: await all(db, `SELECT r.k,r.net,COALESCE((SELECT name FROM cost WHERE k=r.k),(SELECT name FROM line WHERE k=r.k LIMIT 1),r.k) name FROM rec r WHERE r.ing=? ORDER BY name`, id) };
  }
}

async function pay(db, b, who, now) {
  const s = await getSup(db, b.sup), amount = Math.round(pos(b.amount, 'Số tiền')); if (!amount) throw new Bad('Chưa nhập số tiền');
  const d = day(b.day), m = oneOf(b.method || 'bank', METHODS, 'Cách trả');
  let open = await all(db, PO + ` WHERE p.sup=? AND p.del IS NULL AND p.total-${PAID}>0.5 ORDER BY COALESCE(p.due,p.day),p.day,p.id`, s.id);
  if (b.po) { open = open.filter(p => p.id === +b.po); if (!open.length) throw new Bad('Phiếu này đã trả đủ'); }
  const debt = Math.round(open.reduce((t, p) => t + p.total - p.paid, 0));
  if (amount > debt) throw new Bad(`Số tiền lớn hơn nợ còn lại (${debt.toLocaleString('vi-VN')} đồng)`);
  const A = []; let left = amount;
  for (const p of open) { if (left <= 0) break; const x = Math.min(left, Math.round(p.total - p.paid)); if (x > 0) { A.push([p.id, x]); left -= x; } }
  await db.batch([
    db.prepare('INSERT INTO pay(sup,day,amount,method,ref,note,who,at) VALUES(?,?,?,?,?,?,?,?)').bind(s.id, d, amount, m, str(b.ref), str(b.note), who, now),
    db.prepare(`INSERT INTO alloc SELECT (SELECT MAX(id) FROM pay),${J(0)},${J(1)} FROM json_each(?)`).bind(JSON.stringify(A)),
  ]);
  return `${s.name}: ${amount.toLocaleString('vi-VN')}`;
}

export async function postBuy(path, b, db, u) {
  const who = u.name, now = vnNow(), id = +b.id || 0;
  if (path === '/api/sup') {
    const v = [need(b.name, 'tên nhà cung cấp'), str(b.phone, 40), str(b.contact), str(b.address), str(b.tax, 40), str(b.bank), Math.round(pos(b.terms)), str(b.note, 500), b.off ? 1 : 0];
    if (id) await db.prepare('UPDATE sup SET name=?,phone=?,contact=?,address=?,tax=?,bank=?,terms=?,note=?,off=? WHERE id=?').bind(...v, id).run();
    else await db.prepare('INSERT INTO sup(name,phone,contact,address,tax,bank,terms,note,off) VALUES(?,?,?,?,?,?,?,?,?)').bind(...v).run();
    return { ok: 1, id: id || (await one(db, 'SELECT id FROM sup WHERE name=?', v[0])).id, log: v[0] };
  }
  if (path === '/api/supdel') {
    const s = await getSup(db, id);
    if (await one(db, 'SELECT 1 x FROM po WHERE sup=?1 UNION SELECT 1 FROM pay WHERE sup=?1', id)) throw new Bad('Nhà cung cấp đã có phiếu, không xóa được. Hãy chọn Ngừng dùng hoặc gộp vào nhà khác.');
    await db.prepare('DELETE FROM sup WHERE id=?').bind(id).run(); return { ok: 1, log: s.name };
  }
  if (path === '/api/supmerge') {
    const s = await getSup(db, id), t = await getSup(db, b.to); if (s.id === t.id) throw new Bad('Chọn hai nhà cung cấp khác nhau');
    await db.batch([db.prepare('UPDATE po SET sup=? WHERE sup=?').bind(t.id, s.id), db.prepare('UPDATE pay SET sup=? WHERE sup=?').bind(t.id, s.id), db.prepare('DELETE FROM sup WHERE id=?').bind(s.id)]);
    return { ok: 1, log: `${s.name} vào ${t.name}` };
  }
  if (path === '/api/po') {
    const old = id ? await getPo(db, id) : null; if (old?.del) throw new Bad('Phiếu đang trong thùng rác, hãy khôi phục trước');
    const s = await getSup(db, b.sup), d = day(b.day, 'Ngày nhập'), tax = pos(b.tax, 'Thuế'); if (tax > 30) throw new Bad('Thuế không hợp lệ');
    if (old && old.paid > 0 && old.sup !== s.id) throw new Bad('Phiếu đã có thanh toán, không đổi nhà cung cấp được');
    const due = optDay(b.due, 'Hạn trả') || shift(d, s.terms || 0);
    const L = (b.lines || []).map((l, i) => {
      const name = need(l.name, `tên hàng ở dòng ${i + 1}`), qty = pos(l.qty, `Số lượng dòng ${i + 1}`), f = l.ing ? pos(l.factor ?? 1, `Quy đổi dòng ${i + 1}`) : 1, price = pos(l.price, `Đơn giá dòng ${i + 1}`);
      if (!qty || !f) throw new Bad(`Dòng ${i + 1} (${name}): chưa có số lượng`);
      return [+l.ing || null, name, qty, str(l.unit, 20), f, price, Math.round(qty * price * (1 + tax / 100))];
    });
    if (!L.length) throw new Bad('Phiếu chưa có dòng hàng nào');
    if (L.length > 200) throw new Bad('Phiếu quá 200 dòng');
    const ids = [...new Set(L.map(l => l[0]).filter(Boolean))];
    if (ids.length && (await one(db, `SELECT COUNT(*) n FROM ing WHERE id IN (SELECT value FROM json_each(?))`, JSON.stringify(ids))).n !== ids.length) throw new Bad('Có nguyên liệu không còn tồn tại');
    const total = L.reduce((t, l) => t + l[6], 0);
    if (old && total < old.paid - 0.5) throw new Bad('Tổng phiếu nhỏ hơn số đã trả');
    const paid = old ? 0 : Math.round(pos(b.paid, 'Số trả ngay')); if (paid > total) throw new Bad('Số trả ngay lớn hơn tổng phiếu');
    const invNo = str(b.inv_no, 60);
    if (invNo && !b.force) { const dup = await one(db, 'SELECT no FROM po WHERE sup=? AND inv_no=? AND del IS NULL AND id<>?', s.id, invNo, id); if (dup) throw new Bad(`Hóa đơn ${invNo} đã nhập ở phiếu ${dup.no}`); }
    let no = old?.no;
    if (!no) { const p = 'PO-' + d.replace(/-/g, '') + '-'; const m = await one(db, 'SELECT MAX(no) m FROM po WHERE no LIKE ?', p + '%'); no = p + String((+(m?.m || '').slice(p.length) || 0) + 1).padStart(4, '0'); }
    const head = [s.id, d, due, invNo, tax, total, str(b.note, 500), +b.img || null];
    await db.batch([
      ...(old ? [...takeOut(db, id), db.prepare('DELETE FROM pl WHERE po=?').bind(id), db.prepare('UPDATE po SET sup=?,day=?,due=?,inv_no=?,tax=?,total=?,note=?,img=? WHERE id=?').bind(...head, id)]
        : [db.prepare('INSERT INTO po(sup,day,due,inv_no,tax,total,note,img,no,who,at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(...head, no, who, now)]),
      db.prepare(`INSERT INTO pl(po,ing,name,qty,unit,factor,price,amount,prev) SELECT (SELECT id FROM po WHERE no=?1),${J(0)},${J(1)},${J(2)},${J(3)},${J(4)},${J(5)},${J(6)},(SELECT price FROM ing WHERE id=${J(0)}) FROM json_each(?2)`).bind(no, JSON.stringify(L)),
      db.prepare(PUT).bind(no), db.prepare(REPRICE).bind(no),
    ]);
    const nid = (await one(db, 'SELECT id FROM po WHERE no=?', no)).id;
    if (paid) await pay(db, { sup: s.id, po: nid, amount: paid, day: d, method: b.method || 'cash', note: 'Trả ngay khi nhập' }, who, now);
    return { ok: 1, id: nid, no, log: `${no} ${s.name}, ${total.toLocaleString('vi-VN')}` + (old ? ` (trước đó ${old.total.toLocaleString('vi-VN')})` : '') };
  }
  if (path === '/api/podel') {
    const p = await getPo(db, id); if (p.del) throw new Bad('Phiếu đã ở trong thùng rác'); if (p.paid > 0) throw new Bad('Phiếu đã có thanh toán. Xóa thanh toán trước rồi mới xóa phiếu.');
    await db.batch([...takeOut(db, id), db.prepare('UPDATE po SET del=? WHERE id=?').bind(now, id)]); return { ok: 1, log: p.no };
  }
  if (path === '/api/porestore') {
    const p = await getPo(db, id); if (!p.del) throw new Bad('Phiếu không ở trong thùng rác');
    await db.batch([db.prepare('UPDATE po SET del=NULL WHERE id=?').bind(id), db.prepare(PUT).bind(p.no), db.prepare(REPRICE).bind(p.no)]); return { ok: 1, log: p.no };
  }
  if (path === '/api/popurge') {
    const p = await getPo(db, id); if (!p.del) throw new Bad('Chỉ xóa hẳn được phiếu trong thùng rác');
    await db.batch([db.prepare('DELETE FROM pl WHERE po=?').bind(id), db.prepare('DELETE FROM img WHERE id=? AND id NOT IN (SELECT img FROM ex WHERE img IS NOT NULL)').bind(p.img || 0), db.prepare('DELETE FROM po WHERE id=?').bind(id)]); return { ok: 1, log: p.no };
  }
  if (path === '/api/pay') return { ok: 1, log: await pay(db, b, who, now) };
  if (path === '/api/paydel') {
    const y = await one(db, 'SELECT y.*,s.name FROM pay y LEFT JOIN sup s ON s.id=y.sup WHERE y.id=?', id); if (!y) throw new Bad('Không tìm thấy khoản trả');
    await db.batch([db.prepare('DELETE FROM alloc WHERE pay=?').bind(id), db.prepare('DELETE FROM pay WHERE id=?').bind(id)]); return { ok: 1, log: `${y.name}: ${y.amount.toLocaleString('vi-VN')}` };
  }
}
