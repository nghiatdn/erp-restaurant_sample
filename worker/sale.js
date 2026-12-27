// Danh sách hóa đơn theo nhóm hoặc theo món, và phần chỉ dành cho vai trò Sale (takeaway, không có cost).
import { Bad, LIVE, SOLD, START, all, one, okDay, today, getMeta } from './lib.js';

/* Mỗi dòng là một hóa đơn, tiền chỉ cộng các món khớp bộ lọc. only: ép về một nhóm và giấu cost. */
export async function bills(db, q, only) {
  const a = okDay(q.get('a')) ? q.get('a') : today(), b = okDay(q.get('b')) ? q.get('b') : a, ch = only || q.get('ch') || '', k = q.get('k') || '';
  return { rows: await all(db, `SELECT i.id,i.no,i.day,i.status,SUM(l.gross) g,SUM(l.net) t,SUM(l.qty) q,MAX(l.unit) u,GROUP_CONCAT(l.name||CASE WHEN lower(l.unit)='gram' THEN ' '||REPLACE(printf('%g',l.qty),'.',',')||' g' ELSE ' × '||REPLACE(printf('%g',l.qty),'.',',') END,'; ') items${only ? '' : ',SUM(l.qty*c.p) cost,SUM(CASE WHEN c.p IS NOT NULL THEN l.net ELSE 0 END) covered'}
    FROM inv i JOIN line l ON l.inv=i.id ${only ? '' : `LEFT JOIN (${LIVE}) c ON c.k=l.k`} WHERE ${SOLD} AND i.day BETWEEN ?1 AND ?2 AND (?3='' OR l.ch=?3) AND (?4='' OR l.k=?4) GROUP BY i.id ORDER BY i.day DESC,i.no DESC LIMIT 1500`, a, b, ch, k) };
}
export async function sale(db, month) {
  const [rows, M] = [await all(db, `SELECT i.day d,l.k,l.name n,l.unit u,SUM(l.qty) q,SUM(l.gross) g,SUM(l.net) t FROM inv i JOIN line l ON l.inv=i.id WHERE ${SOLD} AND l.ch='T' AND i.day BETWEEN ? AND ? GROUP BY i.day,l.k`, month + '-01', month + '-31'), await getMeta(db)];
  const bills = await all(db, `SELECT i.day d,SUM(l.gross) g FROM inv i JOIN line l ON l.inv=i.id WHERE ${SOLD} AND l.ch='T' AND i.day BETWEEN ? AND ? GROUP BY i.id`, month + '-01', month + '-31'), N = {}; for (const x of bills) N[x.d] = (N[x.d] || 0) + 1;
  const days = Object.entries(N).sort().map(([d, n]) => ({ d, n }));
  return { rows, days, sizes: bills.map(x => Math.round(x.g)), meta: { last_ok: M.last_ok || '' }, today: today(), start: START };
}
/* Hóa đơn có cả món ngồi tại quán thì Sale chỉ thấy phần takeaway. */
export async function saleOrder(db, id) {
  const i = await one(db, `SELECT id,no,day,status,need FROM inv i WHERE id=? AND ${SOLD}`, id || ''), L = i ? await all(db, `SELECT name,unit,ch,qty,gross,net FROM line WHERE inv=? AND ch='T' ORDER BY gross DESC`, i.id) : [];
  if (!L.length) throw new Bad('Không tìm thấy hóa đơn takeaway này');
  return { inv: { ...i, total: L.reduce((s, l) => s + l.gross, 0) }, lines: L, part: 1 };
}
