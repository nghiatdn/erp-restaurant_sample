import { DELTA, LIVE, SOLD, START, all, today as vnToday, shift, getMeta } from './lib.js';
/* ---------- Kho & loss ----------
   net  = lượng lên đĩa mỗi đơn vị bán; lượng trừ kho = net / (1 - loss chuẩn).
   Đếm kho = tồn cuối ngày. Tồn = lần đếm gần nhất + nhập - hủy - bán kể từ sau ngày đếm. */
export function stockCalc({ ings, cnts, mvs, uses, today, month }) {
  const by = (rows) => rows.reduce((m, r) => ((m[r.ing] ??= []).push(r), m), {});
  const C = by(cnts), M = by(mvs), U = by(uses);
  return ings.map(g => {
    const y = 1 - g.loss, inR = (r, a, b) => r.day > a && r.day <= b;
    const sum = (rows, f, a, b) => (rows || []).reduce((s, r) => s + (inR(r, a, b) ? f(r) : 0), 0);
    const inn = (a, b) => sum(M[g.id], r => r.type === 'in' || r.type === 'adj' ? r.qty : 0, a, b), out = (a, b) => sum(M[g.id], r => r.type === 'waste' ? r.qty : 0, a, b), net = (a, b) => sum(U[g.id], r => r.net, a, b);
    const cs = (C[g.id] || []).map(c => ({ day: c.day, q: c.whole + c.prep / y })).sort((a, b) => a.day < b.day ? -1 : 1);
    const last = cs.at(-1), r = { id: g.id, name: g.name, unit: g.unit, grp: g.grp, loss: g.loss, price: g.price, lead: g.lead, keep: g.keep, cat: g.cat || '', min: g.min || 0, count_day: last?.day ?? null, stock: null, days: null, order: 0 };
    // 7 ngày trọn gần nhất, không tính hôm nay vì chưa bán xong.
    const yest = new Date(Date.parse(today) - 864e5).toISOString().slice(0, 10), from = new Date(Date.parse(yest) - 7 * 864e5).toISOString().slice(0, 10);
    r.avg = net(from, yest) / y / 7;
    if (last) {
      r.stock = last.q + inn(last.day, today) - out(last.day, today) - net(last.day, today) / y;
      if (r.avg > 0) { r.days = r.stock / r.avg; r.order = Math.max(0, r.avg * (g.lead + g.keep) - r.stock); if (r.days > g.lead + 1) r.order = 0; }
      if (g.min > 0 && r.stock < g.min) r.order = Math.max(r.order, g.min - r.stock);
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
export async function stock(env, month) {
  const db = env.DB, today = vnToday();
  // Đủ để lấy lần đếm trước đầu tháng; đếm cách nhau quá 45 ngày thì coi như bắt đầu lại.
  const a = shift(month + '-01' < today ? month + '-01' : today, -45);
  const [g, c, m, u, un, w] = await db.batch([
    db.prepare('SELECT * FROM ing WHERE COALESCE(off,0)=0 ORDER BY grp,id'),
    db.prepare('SELECT * FROM cnt WHERE day>=?').bind(a),
    db.prepare('SELECT * FROM mv WHERE day>=?').bind(a),
    db.prepare(`SELECT i.day,r.ing,SUM(l.qty*r.net) net FROM inv i JOIN line l ON l.inv=i.id JOIN rec r ON r.k=l.k WHERE i.day>=? AND ${SOLD} GROUP BY i.day,r.ing`).bind(a),
    db.prepare(`SELECT l.name n,SUM(l.gross) g FROM inv i JOIN line l ON l.inv=i.id WHERE i.day BETWEEN ? AND ? AND ${SOLD} AND l.ch<>'U' AND l.k NOT IN (SELECT k FROM rec) AND l.k NOT IN (SELECT k FROM cost) GROUP BY l.k ORDER BY g DESC LIMIT 30`).bind(month + '-01', month + '-31'),
    db.prepare('SELECT COUNT(*) n FROM inv WHERE need=1 AND status IN (1,2,3)'),
  ]);
  const items = stockCalc({ ings: g.results, cnts: c.results, mvs: m.results, uses: u.results, today, month });
  const L = items.filter(x => x.l);
  // Giữ lại tổng hụt kho của tháng cho báo cáo lãi lỗ.
  await db.prepare(`INSERT OR REPLACE INTO mloss VALUES(?,?,?,?)`).bind(month, L.reduce((s, x) => s + x.l.money, 0), L.length, today).run();
  return { today, items, unmapped: un.results, waiting: w.results[0].n,
    moves: m.results.filter(r => r.day.startsWith(month)).sort((x, y) => y.id - x.id).slice(0, 300), counts: c.results.filter(r => r.day.startsWith(month) || r.day === today) };
}

export async function data(env, month) {
  const db = env.DB;
  const [a, b, w] = await db.batch([
    db.prepare(`SELECT i.day d,l.ch c,l.name n,l.k k,l.unit u,SUM(l.qty) q,SUM(l.gross) g,SUM(l.net) t,COALESCE(z.p,c.p) p,y.grp FROM line l JOIN inv i ON i.id=l.inv LEFT JOIN (${LIVE}) c ON c.k=l.k LEFT JOIN dish y ON y.k=l.k LEFT JOIN pcost z ON z.k=l.k AND z.month=?2 AND ?2<?3 WHERE ${SOLD} AND i.day BETWEEN ?1 AND ?4 GROUP BY i.day,l.ch,l.k`).bind(month + '-01', month, vnToday().slice(0, 7), month + '-31'),
    db.prepare(`SELECT day d,SUM(total) g,COUNT(*) n,SUM(CASE WHEN need=1 THEN total ELSE 0 END) w,SUM(CASE WHEN need=0 THEN warn ELSE 0 END) r FROM inv WHERE status IN (1,2,3) AND day BETWEEN ? AND ? GROUP BY day`).bind(month + '-01', month + '-31'),
    db.prepare(`SELECT no,day d,total FROM inv WHERE warn=1 AND need=0 AND status IN (1,2,3) AND day BETWEEN ? AND ? ORDER BY day LIMIT 50`).bind(month + '-01', month + '-31'),
  ]);
  return { rows: a.results, days: b.results, warns: w.results, meta: await getMeta(db), today: vnToday(), start: START };
}

/* Lãi lỗ theo từng tháng trong khoảng [a, b]. Tháng đã qua dùng cost chốt cuối tháng, tháng này dùng cost hiện tại. */
export async function pnl(env, a, b, by = 7) {
  const db = env.DB, now = vnToday().slice(0, 7), M = `substr(i.day,1,${by})`;
  const [sales, inv, waste, loss, wage, ex, buy] = await db.batch([
    db.prepare(`WITH u AS (SELECT ${M} m,substr(i.day,1,7) mm,l.k,l.ch,SUM(l.qty) q,SUM(l.net) t FROM line l JOIN inv i ON i.id=l.inv WHERE ${SOLD} AND i.day BETWEEN ?1 AND ?2 GROUP BY 1,3,4)
      SELECT u.m,u.ch,SUM(u.t) net,SUM(u.q*COALESCE(z.p,c.p)) cogs,SUM(CASE WHEN COALESCE(z.p,c.p) IS NOT NULL THEN u.t ELSE 0 END) covered FROM u LEFT JOIN (${LIVE}) c ON c.k=u.k LEFT JOIN pcost z ON z.k=u.k AND z.month=u.mm AND u.mm<?3 GROUP BY u.m,u.ch`).bind(a, b, now),
    db.prepare(`SELECT ${M} m,SUM(total) gross,COUNT(*) n,SUM(CASE WHEN need=1 THEN total ELSE 0 END) wait FROM inv i WHERE status IN (1,2,3) AND day BETWEEN ? AND ? GROUP BY 1`).bind(a, b),
    db.prepare(`SELECT substr(v.day,1,${by}) m,SUM(v.qty*COALESCE(v.price,g.price)) s FROM mv v JOIN ing g ON g.id=v.ing WHERE v.type='waste' AND v.day BETWEEN ? AND ? GROUP BY 1`).bind(a, b),
    db.prepare(`SELECT month m,money s FROM mloss WHERE pairs>0 AND month BETWEEN substr(?,1,7) AND substr(?,1,7)`).bind(a, b),
    db.prepare(`SELECT substr(p.b,1,${by}) m,SUM(s.base+s.allow+s.bonus+s.tips-s.pen) s FROM slip s JOIN per p ON p.id=s.per WHERE p.b BETWEEN ? AND ? GROUP BY 1`).bind(a, b),
    db.prepare(`SELECT substr(e.day,1,${by}) m,c.kind,c.name,SUM(e.amount) s FROM ex e JOIN xc c ON c.id=e.cat WHERE e.day BETWEEN ? AND ? GROUP BY 1,2,3`).bind(a, b),
    db.prepare(`SELECT substr(day,1,${by}) m,SUM(total) s FROM po WHERE del IS NULL AND day BETWEEN ? AND ? GROUP BY 1`).bind(a, b),
  ]);
  const R = {}, at = m => R[m] ??= { m, gross: 0, net: 0, n: 0, wait: 0, cogs: 0, covered: 0, guess: 0, waste: 0, short: 0, wage: 0, fixed: 0, variable: 0, buy: 0, ex: [], ch: {} };
  for (const r of inv.results) Object.assign(at(r.m), { gross: r.gross, n: r.n, wait: r.wait });
  for (const r of sales.results) { const x = at(r.m); x.net += r.net; x.cogs += r.cogs || 0; x.covered += r.covered; x.ch[r.ch] = { net: r.net, cogs: r.cogs || 0, covered: r.covered }; }
  for (const r of waste.results) at(r.m).waste = r.s || 0;
  if (by === 7) for (const r of loss.results) at(r.m).short = r.s || 0;
  for (const r of wage.results) at(r.m).wage = r.s || 0;
  for (const r of ex.results) { const x = at(r.m); x[r.kind] += r.s; x.ex.push([r.name, r.kind, r.s]); }
  for (const r of buy.results) at(r.m).buy = r.s || 0;
  for (const x of Object.values(R)) {
    x.net += x.wait / 1.08;                                              // hóa đơn chưa lấy chi tiết: tạm trừ thuế 8%
    x.guess = x.covered > 0 ? x.cogs / x.covered * (x.net - x.covered) : 0;  // món chưa có cost: tạm lấy bằng % cost trung bình
    x.food = x.cogs + x.guess + x.waste + x.short;
    x.gp = x.net - x.food; x.op = x.gp - x.wage - x.fixed - x.variable;
  }
  return Object.values(R).sort((p, q) => p.m < q.m ? -1 : 1);
}
