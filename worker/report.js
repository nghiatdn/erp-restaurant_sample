// Bảng điều khiển, báo cáo ngày, Telegram, chốt cost cuối ngày.
import { Bad, LIVE, SOLD, START, all, one, today, vnNow, shift, getMeta, setMeta, groupNames } from './lib.js';
import { pnl, stock } from './calc.js';
const daysIn = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();

/* Một ngày: doanh thu, cost, hủy hàng; nhân công theo chấm công; chi phí cố định của tháng chia đều cho từng ngày. */
export async function daily(env, d) {
  const db = env.DB, m = d.slice(0, 7);
  const [r] = await pnl(env, d, d, 10);
  const [dish, use, w, w0, fix, waste] = await db.batch([
    db.prepare(`SELECT l.name n,l.ch c,l.unit u,SUM(l.qty) q,SUM(l.gross) g,SUM(l.net) t,MAX(c.p) p FROM line l JOIN inv i ON i.id=l.inv LEFT JOIN (${LIVE}) c ON c.k=l.k WHERE ${SOLD} AND i.day=? GROUP BY l.k,l.ch ORDER BY g DESC`).bind(d),
    db.prepare(`SELECT g.name n,g.unit u,SUM(l.qty*r.net)/(1-g.loss) q,SUM(l.qty*r.net)/(1-g.loss)*g.price s FROM inv i JOIN line l ON l.inv=i.id JOIN rec r ON r.k=l.k JOIN ing g ON g.id=r.ing WHERE ${SOLD} AND i.day=? GROUP BY g.id ORDER BY s DESC`).bind(d),
    db.prepare(`SELECT SUM(CASE WHEN e.kind='PT' THEN e.hourly*t.h ELSE (e.base+e.allow)/e.std END) s,COUNT(*) n FROM (SELECT emp,SUM(hours) h FROM tk WHERE day=? GROUP BY emp) t JOIN emp e ON e.id=t.emp`).bind(d),
    db.prepare(`SELECT SUM(base+allow) s FROM emp WHERE off=0 AND kind='FT'`),
    db.prepare(`SELECT c.kind,SUM(CASE WHEN c.kind='fixed' OR e.day=?1 THEN e.amount ELSE 0 END) s FROM ex e JOIN xc c ON c.id=e.cat WHERE e.day LIKE ?2 GROUP BY c.kind`).bind(d, m + '-%'),
    db.prepare(`SELECT g.name n,g.unit u,v.qty q,v.qty*COALESCE(v.price,g.price) s,v.note FROM mv v JOIN ing g ON g.id=v.ing WHERE v.type='waste' AND v.day=?`).bind(d),
  ]);
  const x = r || { m: d, gross: 0, net: 0, n: 0, wait: 0, cogs: 0, covered: 0, guess: 0, waste: 0, food: 0, gp: 0, ch: {} };
  const kind = Object.fromEntries(fix.results.map(e => [e.kind, e.s || 0])), byShift = w.results[0].n > 0;
  x.wage = byShift ? w.results[0].s || 0 : (w0.results[0].s || 0) / daysIn(m); x.wageBy = byShift ? 'cham_cong' : 'chia_deu';
  x.fixed = (kind.fixed || 0) / daysIn(m); x.variable = kind.variable || 0; x.op = x.gp - x.wage - x.fixed - x.variable;
  return { day: d, sum: x, dishes: dish.results, use: use.results, waste: waste.results };
}

export async function dash(env, u) {
  const db = env.DB, t = today(), m = t.slice(0, 7), PAID = `COALESCE((SELECT SUM(a.amount) FROM alloc a WHERE a.po=p.id),0)`;
  const [month] = await pnl(env, m + '-01', t), S = await stock(env, m);
  const [days, tops, debt, due, ex, top] = await db.batch([
    db.prepare(`SELECT i.day d,l.ch c,SUM(l.gross) g,SUM(l.net) t,SUM(l.qty*c.p) v,SUM(CASE WHEN c.p IS NOT NULL THEN l.net ELSE 0 END) cv FROM inv i JOIN line l ON l.inv=i.id LEFT JOIN (${LIVE}) c ON c.k=l.k WHERE ${SOLD} AND i.day>=? GROUP BY 1,2`).bind([shift(t, -34), START].sort().pop()),
    db.prepare(`SELECT day d,SUM(total) g,COUNT(*) n,SUM(CASE WHEN need=1 THEN total ELSE 0 END) w FROM inv WHERE status IN (1,2,3) AND day>=? GROUP BY day`).bind([shift(t, -34), START].sort().pop()),
    db.prepare(`SELECT COALESCE(SUM(p.total-${PAID}),0) s FROM po p WHERE p.del IS NULL`),
    db.prepare(`SELECT p.id,p.no,p.due,p.total-${PAID} owe,s.name FROM po p LEFT JOIN sup s ON s.id=p.sup WHERE p.del IS NULL AND p.total-${PAID}>0.5 ORDER BY p.due LIMIT 6`),
    db.prepare(`SELECT COALESCE(SUM(amount),0) s,COUNT(*) n FROM ex WHERE status='pending'`),
    db.prepare(`SELECT l.name n,l.ch c,SUM(l.gross) g FROM inv i JOIN line l ON l.inv=i.id WHERE ${SOLD} AND i.day BETWEEN ? AND ? GROUP BY l.k ORDER BY g DESC LIMIT 7`).bind(m + '-01', t),
  ]);
  const low = S.items.filter(x => x.stock !== null && (x.stock < 0 || x.order > 0)).sort((a, b) => (a.days ?? 99) - (b.days ?? 99)).slice(0, 8).map(x => ({ id: x.id, name: x.name, unit: x.unit, stock: x.stock, days: x.days, order: x.order, lead: x.lead }));
  return { today: t, month: month || null, days: days.results, tops: tops.results, debt: debt.results[0].s, due: due.results, pending: ex.results[0], top: top.results, low, counted: S.items.filter(x => x.count_day).length, tracked: S.items.length, meta: await getMeta(db), profit: u.role === 'chu' };
}

const h = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), vnd = n => Math.round(n).toLocaleString('vi-VN') + ' đ', pc = (a, b) => b ? (a / b * 100).toFixed(1).replace('.', ',') + '%' : '–';
export async function report(env, d) {
  const r = await daily(env, d), x = r.sum, N = await groupNames(env.DB), f = x.net ? x.food / x.net * 100 : 0;
  return [`<b>Miyako, ngày ${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}</b>`, '',
    `Doanh thu: <b>${vnd(x.gross)}</b>`, `Hóa đơn: ${x.n}, trung bình ${vnd(x.n ? x.gross / x.n : 0)}`,
    ...Object.entries(x.ch).sort((a, b) => b[1].net - a[1].net).map(([k, c]) => `  ${h(N[k] || 'Khác')}: ${vnd(c.net)} (${pc(c.net, x.net)}), cost ${pc(c.cogs, c.covered)}`), '',
    `Cost hàng bán: ${vnd(x.cogs + x.guess)}`, `Hủy hàng: ${vnd(x.waste)}`, `<b>Tỷ lệ cost: ${f.toFixed(1).replace('.', ',')}%</b> (${f <= 30 ? 'tốt' : f <= 35 ? 'đạt' : f <= 40 ? 'hơi cao' : 'cao'})`,
    `Lãi gộp: ${vnd(x.gp)}`, `Nhân công${x.wageBy === 'chia_deu' ? ' (chia đều tháng)' : ''}: ${vnd(x.wage)}`, `Chi phí khác: ${vnd(x.fixed + x.variable)}`, `<b>Lãi tạm tính: ${vnd(x.op)}</b>`,
    ...(x.wait ? ['', `Còn ${vnd(x.wait)} chưa lấy xong chi tiết món.`] : []),
    ...(r.use.length ? ['', '<b>Dùng nhiều nhất</b>', ...r.use.slice(0, 5).map(i => `  ${h(i.n)}: ${i.q.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} ${h(i.u)}, ${vnd(i.s)}`)] : [])].join('\n');
}
export async function sendReport(env, d) {
  const S = Object.fromEntries((await all(env.DB, `SELECT k,v FROM sec WHERE k IN ('tele_token','tele_chat')`)).map(r => [r.k, r.v]));
  if (!S.tele_token || !S.tele_chat) throw new Bad('Chưa cài bot Telegram');
  const r = await fetch(`https://api.telegram.org/bot${S.tele_token}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: S.tele_chat, text: await report(env, d), parse_mode: 'HTML' }) });
  const j = await r.json().catch(() => ({})); if (!j.ok) throw new Bad('Telegram báo lỗi: ' + (j.description || 'HTTP ' + r.status));
}

/* Chạy phút 15 mỗi giờ buổi tối: sau 22 giờ thì chốt cost món của tháng và số hụt kho; đến giờ đã chọn thì gửi Telegram. */
export async function nightly(env) {
  const db = env.DB, now = vnNow(), d = now.slice(0, 10), hour = +now.slice(11, 13), M = await getMeta(db);
  if (hour >= 22 && M.snap !== d) {
    await db.prepare(`INSERT OR REPLACE INTO pcost SELECT ?,k,p FROM (${LIVE})`).bind(d.slice(0, 7)).run();
    await stock(env, d.slice(0, 7)); await setMeta(db, { snap: d });
  }
  if (M.tele_on === '1' && hour >= +(M.tele_hour || 23) && M.tele_sent !== d) {
    try { await sendReport(env, d); await setMeta(db, { tele_sent: d, tele_err: '' }); } catch (e) { await setMeta(db, { tele_err: e.message }); }
  }
}
