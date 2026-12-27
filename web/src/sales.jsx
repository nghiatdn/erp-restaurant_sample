import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Send } from 'lucide-react';
import { AddBtn, Badge, CH, Card, DayChart, DayPick, Dot, Empty, F, HBars, Load, Modal, MonthPick, Note, Page, Seg, Stats, Table, api, dec, dm, dmy, go, grpOpts, ids, money, mth, nf, norm, pc, qty, shift, say, sure, take, today, tr, useApi, useForm, useMonth, useRun, vnd } from './ui.jsx';

/* Lấy số từ CukCuk, lặp tới khi hết. */
export function SyncBtn({ after }) {
  const [t, set] = useState('');
  const run = async () => { let n = 0, err = 0; set('Đang lấy…'); try { for (let i = 0; i < 120; i++) { let r; try { r = await api('sync', {}); err = 0; } catch (e) { if (++err >= 3) throw e; await new Promise(s => setTimeout(s, 3000)); continue; } n += r.chi_tiet; if (!r.con_lai) break; set(`Đã lấy ${n} hóa đơn…`); } say(`Đã cập nhật từ CukCuk, ${n} hóa đơn mới`); } catch (e) { say(e.message, true); } set(''); after?.(); };
  return <button className="btn" disabled={!!t} onClick={run}><RefreshCw size={17} />{t || 'Lấy số ngay'}</button>;
}
/* Thanh đầu trang: lần cuối lấy số, lần tự lấy kế tiếp, nút lấy ngay. */
const SLOTS = [12, 14, 19, 21, 23];
function SyncBar({ meta, after, view }) {
  const now = new Date(Date.now() + 7 * 36e5).toISOString(), h = +now.slice(11, 13), next = SLOTS.find(x => x > h), last = meta.last_ok, ago = last ? Math.max(0, Math.round((Date.parse(now) - Date.parse(last)) / 6e4)) : null;
  const span = ago === null ? '' : ago < 1 ? 'vừa xong' : ago < 60 ? `${ago} phút trước` : ago < 1440 ? `${Math.floor(ago / 60)} giờ trước` : `${Math.floor(ago / 1440)} ngày trước`;
  return <section className="card sync"><div><b>{last ? <>Lấy số lần cuối: {last.slice(11, 16)}{last.slice(0, 10) === now.slice(0, 10) ? ' hôm nay' : ` ngày ${dm(last)}`} <span className="mut" style={{ fontWeight: 400 }}>({span})</span></> : 'Chưa lấy số lần nào'}</b><div className="mut sm">Tự lấy tiếp lúc {next ? `${next}:00` : '12:00 ngày mai'}.{!view && ' Cần số ngay thì bấm nút.'}</div></div>{!view && <SyncBtn after={after} />}</section>;
}
const Strip = ({ S, tot }) => <div className="strip" aria-hidden="true">{ids().filter(k => S[k]?.g > 0).map(k => <i key={k} style={{ width: S[k].g / tot * 100 + '%', background: `var(--${k})` }} />)}</div>;
/* Hai số: gồm thuế và chưa thuế. Bấm vào nhóm nào thì ra các hóa đơn của nhóm đó. */
const Two = ({ g, t }) => <div className="two"><div><span className="lbl">Gồm thuế</span><div className="big">{nf(g)} đ</div></div><div><span className="lbl">Chưa thuế</span><div className="big">{nf(t)} đ</div></div></div>;
const Hero = ({ title, sub, tot, net, S, open }) => <section className="hero"><div className="lbl b">{title}</div><Two g={tot} t={net} /><div className="mut">{sub}{open && tot > 0 && <> <button className="lk" style={{ color: '#fff', textDecoration: 'underline' }} onClick={() => open({ title: title })}>Xem từng hóa đơn</button></>}</div>
  {tot > 0 && <><Strip S={S} tot={tot} /><div className="keys">{ids().filter(k => k !== 'X' || S.X?.g > 0).map(k => { const x = S[k] || { g: 0, t: 0 }; return <button key={k} disabled={!open || k === 'X' || !x.g} onClick={() => open({ ch: k, title: `${CH[k]}, ${title.toLowerCase()}` })}><i style={{ background: `var(--${k})` }} /><span>{CH[k]}</span><b>{pc(x.g, tot)}</b><em>Gồm thuế {tr(x.g)}</em><em>Chưa thuế {tr(x.t || 0)}</em>{x.ct > 0 && <em>Cost {pc(x.c, x.ct)}</em>}</button>; })}</div></>}</section>;
/* Tổng hợp từng hóa đơn của một nhóm, một món hoặc cả ngày. */
export function Bills({ q, close }) {
  const [id, setId] = useState(null), u = new URLSearchParams({ a: q.a, b: q.b, ch: q.ch || '', k: q.k || '' }), [D, load, e] = useApi('bills?' + u); if (!D) return <Modal big title={q.title} onClose={close}><Load e={e} retry={load} /></Modal>;
  const R = D.rows, s = k => R.reduce((t, x) => t + (x[k] || 0), 0), g = s('g'), t = s('t'), cost = R.some(x => 'cost' in x), many = q.a !== q.b;
  return <Modal big title={q.title} onClose={close}><Stats items={[['Gồm thuế', vnd(g)], ['Chưa thuế', vnd(t), `thuế ${nf(g - t)}`], ['Số hóa đơn', nf(R.length), R.length ? `trung bình ${nf(g / R.length)}` : ''], q.k && R.length > 0 && ['Số lượng bán', `${dec(s('q'))} ${R[0].u || ''}`], cost && ['Cost', pc(s('cost'), s('covered'), 1), tr(s('cost'))]]} />
    {(q.ch || q.k) && <p className="mut sm" style={{ marginBottom: 6 }}>Hóa đơn có cả nhóm khác thì ở đây chỉ cộng phần {q.k ? 'món này' : CH[q.ch]}.</p>}
    <Table name={'hoa-don-' + norm(q.title).replace(/[^a-z0-9]+/g, '-')} find={x => x.no + ' ' + x.items} rows={R} onRow={x => setId(x.id)} empty="Không có hóa đơn nào." cols={[{ h: 'Số hóa đơn', v: x => x.no }, { h: 'Gồm thuế', n: 1, v: x => Math.round(x.g) }, { h: 'Chưa thuế', n: 1, v: x => Math.round(x.t) }, { h: 'Thuế', n: 1, v: x => Math.round(x.g - x.t) }, many && { h: 'Ngày', v: x => x.day, f: x => dm(x.day) }, q.k ? { h: 'Số lượng', n: 1, v: x => x.q, f: x => `${dec(x.q)} ${x.u || ''}` } : { h: 'Món', v: x => x.items }]} />{id && <OrderView id={id} boss={cost} close={() => setId(null)} after={load} />}</Modal>;
}
const costTone = (a, b) => !b ? '' : a / b > .5 ? 'tb' : a / b > .4 ? 'tw' : 'tg';
const dayRows = (days, tops) => tops.map(t => { const x = { d: t.d, s: t.g, X: t.w }; for (const r of days) if (r.d === t.d) { x[r.c] = (x[r.c] || 0) + r.g; } return x; }).sort((a, b) => a.d < b.d ? -1 : 1);

export function Dash() {
  const [D, load, e] = useApi('dash'), [bill, setBill] = useState(null);
  // Quay lại trang sau hơn 15 phút thì tải lại. Không tự tải liên tục để khỏi tốn hạn mức đọc của D1.
  useEffect(() => { let at = Date.now(); const f = () => { if (!document.hidden && Date.now() - at > 9e5) { at = Date.now(); load(); } }; document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f); }, [load]);
  if (!D) return <Page title="Tổng quan"><Load e={e} retry={load} /></Page>;
  const days = dayRows(D.days, D.tops), now = days.find(x => x.d === D.today), n = D.tops.find(x => x.d === D.today)?.n || 0, S = {}; for (const k of ids()) S[k] = { g: now?.[k] || 0, t: D.days.filter(x => x.d === D.today && x.c === k).reduce((s, x) => s + x.t, 0) }; S.X.t += S.X.g / 1.08; const net = Object.values(S).reduce((s, x) => s + x.t, 0);
  const M = D.month, late = D.due.filter(x => x.due < D.today);
  return <Page title="Tổng quan"><SyncBar meta={D.meta} after={load} />
    {D.meta.error && <Note t="bad">CukCuk: {D.meta.error}</Note>}
    <Hero title={`Hôm nay ${dm(D.today)}`} tot={now?.s || 0} net={net} S={S} open={q => setBill({ a: D.today, b: D.today, ...q })} sub={now ? `${n} hóa đơn, trung bình ${nf(now.s / n)} đ` : 'Chưa có hóa đơn'} />
    <Stats items={[M && ['Tháng này, gồm thuế', tr(M.gross), `${M.n} hóa đơn`], M && ['Tháng này, chưa thuế', tr(M.net), `thuế ${tr(M.gross - M.net)}`], M && ['Cost tháng này', pc(M.food, M.net, 1), `gồm hủy và hụt kho`, costTone(M.food, M.net)], D.profit && M && ['Lãi tạm tính', tr(M.op), M.wage || M.fixed || M.variable ? 'đã trừ lương, chi phí đã nhập' : 'chưa nhập lương và chi phí', M.op < 0 ? 'tb' : 'tg'], ['Nợ nhà cung cấp', tr(D.debt), late.length ? <span className="tb">{late.length} phiếu quá hạn</span> : 'không có phiếu quá hạn'], D.pending.n > 0 && ['Chi phí chưa trả', tr(D.pending.s), `${D.pending.n} khoản`]]} />
    <div className="grid g21"><Card title="Doanh thu 14 ngày"><DayChart days={days} on={D.today} pick={d => go('/doanh-thu/' + d)} /></Card>
      <Card title="Món bán chạy tháng này">{D.top.length ? <HBars rows={D.top.map(x => ({ n: x.n, v: x.g, t: tr(x.g), c: x.c }))} /> : <Empty>Chưa có số bán.</Empty>}</Card></div>
    <div className="grid g2"><Card title="Hàng cần xử lý" flush act={<a className="lk" href="#/kho">Xem tồn kho</a>}>{D.counted === 0 ? <Empty>Chưa đếm kho lần nào nên chưa biết tồn.<br /><a className="btn" href="#/dem-kho">Đếm kho</a></Empty> : <Table rows={D.low} empty="Không có mặt hàng nào sắp hết." cols={[{ h: 'Nguyên liệu', v: x => x.name }, { h: 'Còn', f: x => <Badge t={x.stock < 0 || x.days <= x.lead ? 'bad' : 'warn'}>{x.stock < 0 ? 'Âm kho' : `${dec(x.stock, 1)} ${x.unit}`}</Badge>, n: 1 }, { h: 'Nên đặt', f: x => x.order > 0 ? `${dec(Math.ceil(x.order * 10) / 10, 1)} ${x.unit}` : 'Đếm lại', n: 1 }]} />}</Card>
      <Card title="Tiền hàng phải trả" flush act={<a className="lk" href="#/thanh-toan">Trả tiền</a>}><Table rows={D.due} onRow={x => go('/xem-phieu/' + x.id)} empty="Không nợ nhà cung cấp nào." cols={[{ h: 'Nhà cung cấp', v: x => x.name }, { h: 'Còn nợ', v: x => x.owe, n: 1 }, { h: 'Hạn trả', f: x => <Badge t={x.due < D.today ? 'bad' : ''}>{x.due < D.today ? 'Quá hạn ' : ''}{dm(x.due)}</Badge> }]} /></Card></div>{bill && <Bills q={bill} close={() => setBill(null)} />}
  </Page>;
}

export function EditDish({ d, close, after }) {
  const [v, bind] = useForm({ name: d.name || '', cost: d.p == null ? '' : nf(d.p), grp: d.grp || '', price: d.price ? nf(d.price) : '' }), [busy, run] = useRun(), isNew = !d.name;
  return <Modal title={d.name || 'Thêm món'} onClose={close} onSubmit={() => run(async () => { await api('cost', { name: v.name, cost: take(v.cost, 'Cost'), grp: v.grp, ...(d.full ? { price: take(v.price, 'Giá bán') } : {}) }); close(); after(); }, 'Đã lưu món')} foot={<button className="btn pri" disabled={busy}>Lưu món</button>}>
    <div className="f">{isNew && <F l="Tên món" wide s="Gõ đúng như trên CukCuk để tự khớp"><input required {...bind('name')} /></F>}<F l="Cost mỗi đơn vị bán (đồng)" s={d.unit ? `Đơn vị bán: ${d.unit}` : 'Món bán theo gram thì ghi cost 1 gram'}><input inputMode="decimal" {...bind('cost')} /></F><F l="Nhóm món" s="Chọn nhóm thì mọi lần bán món này, kể cả mang về, đều vào nhóm đó"><select {...bind('grp')}><option value="">Tự xếp</option>{grpOpts().map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select></F>{d.full && <F l="Giá bán niêm yết (đồng)"><input inputMode="decimal" {...bind('price')} /></F>}</div>
    <p className="mut sm" style={{ marginTop: 12 }}>Sửa cost thì các tháng trước cũng tính lại theo số mới.</p></Modal>;
}
export function Revenue({ args }) {
  const [day, setDay] = useState(args[0] || today()), [whole, setWhole] = useState(false), [tab, setTab] = useState(''), [ed, setEd] = useState(null), [bill, setBill] = useState(null), m = day.slice(0, 7), [D, load, e] = useApi('data?m=' + m);
  const V = useMemo(() => { if (!D) return null; const R = D.rows.filter(r => whole || r.d === day), H = D.days.filter(r => whole || r.d === day), S = {}; for (const k of ids()) S[k] = { g: 0, t: 0, ct: 0, c: 0 }; const I = {};
    for (const h of H) S.X.g += h.w; for (const r of R) { const x = S[r.c] || S.X; x.g += r.g; x.t += r.t; if (r.p != null) { x.ct += r.t; x.c += r.p * r.q; } const y = I[r.c + r.k] ??= { k: r.c + r.k, dish: r.k, name: r.n, unit: r.u, c: r.c, grp: r.grp, q: 0, g: 0, t: 0, p: r.p }; y.q += r.q; y.g += r.g; y.t += r.t; }
    const A = Object.values(S).reduce((a, x) => ({ g: a.g + x.g, t: a.t + x.t, ct: a.ct + x.ct, c: a.c + x.c }), { g: 0, t: 0, ct: 0, c: 0 });
    return { S, A, n: H.reduce((s, h) => s + h.n, 0), tot: H.reduce((s, h) => s + h.g, 0), items: Object.values(I).sort((a, b) => b.g - a.g), warns: D.warns.filter(w => whole || w.d === day) }; }, [D, day, whole]);
  const act = <><DayPick d={day} set={d => { setDay(d); setWhole(false); }} /><Seg v={whole} set={setWhole} opts={[[false, 'Một ngày'], [true, 'Cả tháng']]} /></>;
  if (!V) return <Page title="Doanh thu" act={act}><Load e={e} retry={load} /></Page>;
  const items = V.items.filter(x => !tab || x.c === tab), span = whole ? { a: m + '-01', b: m + '-31' } : { a: day, b: day }, open = q => setBill({ ...(whole ? { a: m + '-01', b: shift(shift(m + '-28', 4).slice(0, 7) + '-01', -1) } : span), ...q });
  return <Page title="Doanh thu" act={act}><SyncBar meta={D.meta} after={load} />{D.meta.error && <Note t="bad">CukCuk: {D.meta.error}</Note>}
    <Hero title={whole ? `Tháng ${mth(m)}` : `Ngày ${dm(day)}`} tot={V.tot} net={V.A.t + V.S.X.g / 1.08} S={V.S} open={open} sub={`${V.n} hóa đơn, trung bình ${nf(V.n ? V.tot / V.n : 0)} đ`} />
    <Stats items={[['Tiền thuế', tr(V.tot - V.A.t - V.S.X.g / 1.08)], ['Cost', pc(V.A.c, V.A.ct, 1), tr(V.A.c), costTone(V.A.c, V.A.ct)], ['Đã có cost cho', pc(V.A.ct, V.A.t), 'doanh thu; % cost tính trên phần này']]} />
    {V.S.X.g > 0 && <Note t="warn">Còn {tr(V.S.X.g)} chưa lấy xong chi tiết món. Bấm “Lấy số ngay” để lấy tiếp.</Note>}
    <Card title={`Từng ngày trong tháng ${mth(m)}`}><DayChart days={dayRows(D.rows.map(r => ({ d: r.d, c: r.c, g: r.g })), D.days.map(x => ({ ...x })))} on={whole ? '' : day} pick={d => { setDay(d); setWhole(false); }} /></Card>
    <Card title="Món đã bán" flush><Table name={`mon-ban-${whole ? m : day}`} find={x => x.name} left={<Seg v={tab} set={setTab} opts={[['', 'Tất cả'], ...grpOpts()]} />} rows={items} empty="Chưa bán món nào." onRow={x => open({ ch: x.c, k: x.dish, title: `${x.name}, ${whole ? 'tháng ' + mth(m) : 'ngày ' + dm(day)}` })} cols={[
      { h: 'Món', v: x => x.name, f: x => <><Dot c={x.c} />{x.name}</> }, { h: 'Gồm thuế', v: x => Math.round(x.g), n: 1 }, { h: 'Chưa thuế', v: x => Math.round(x.t), n: 1 }, { h: 'Số lượng', v: x => x.q, n: 1, f: x => `${dec(x.q)} ${x.unit || ''}` }, { h: 'Cost mỗi đơn vị', v: x => x.p, n: 1, f: x => <button className="lk" onClick={() => setEd(x)}>{x.p == null ? 'Nhập cost' : nf(x.p)}</button> }, { h: '% cost', v: x => x.p == null ? null : x.p * x.q / x.t, n: 1, f: x => x.p == null ? '–' : <span className={costTone(x.p * x.q, x.t)}>{pc(x.p * x.q, x.t)}</span> }]} /></Card>
    {V.warns.length > 0 && <Card title="Hóa đơn có giảm giá cả bill"><p className="mut sm">Tổng hóa đơn lệch hơn 2% so với cộng tiền món. Doanh thu vẫn đúng; phần giảm đã chia đều vào các món.</p><p style={{ marginTop: 6 }}>{V.warns.map(w => `${w.no} (${dm(w.d)}, ${nf(w.total)})`).join('; ')}</p></Card>}
    {ed && <EditDish d={ed} close={() => setEd(null)} after={load} />}{bill && <Bills q={bill} close={() => setBill(null)} />}</Page>;
}

const ST = { 1: ['', 'Đã bán'], 2: ['', 'Đã bán'], 3: ['good', 'Đã trả'], 4: ['bad', 'Đã hủy'], 5: ['bad', 'Đã hủy'], 0: ['warn', 'Chờ trả'] };
export function Orders({ me }) {
  const [d, setD] = useState(today()), [D, load, e] = useApi('orders?d=' + d), [id, setId] = useState(null), [add, setAdd] = useState(false), boss = me.role !== 'nhanvien';
  const act = <><DayPick d={d} set={setD} />{boss && <AddBtn onClick={() => setAdd(true)}>Thêm đơn ngoài CukCuk</AddBtn>}</>;
  if (!D) return <Page title="Đơn bán" act={act}><Load e={e} retry={load} /></Page>;
  const ok = D.rows.filter(x => [1, 2, 3].includes(x.status)), sum = ok.reduce((s, x) => s + x.total, 0);
  return <Page title="Đơn bán" act={act}><Stats items={[['Doanh thu', vnd(sum)], ['Số đơn', ok.length], ['Trung bình', vnd(ok.length ? sum / ok.length : 0)], boss && ['Chưa thuế', vnd(ok.reduce((s, x) => s + (x.net || 0), 0)), `thuế ${nf(ok.reduce((s, x) => s + (x.net ? x.total - x.net : 0), 0))}`]]} />
    <Card flush><Table name={'don-ban-' + d} find={x => x.no} rows={D.rows} onRow={x => setId(x.id)} empty="Ngày này chưa có đơn." cols={[{ h: 'Số hóa đơn', v: x => x.no }, { h: 'Tổng gồm thuế', v: x => x.total, n: 1 }, { h: 'Nhóm', v: x => (x.chs || '').split(',').filter(Boolean).map(c => CH[c] || 'Khác').join(', '), f: x => (x.chs || '').split(',').filter(Boolean).map(c => <span key={c} style={{ marginRight: 12, whiteSpace: 'nowrap' }}><Dot c={c} />{CH[c] || 'Khác'}</span>) }, boss && { h: 'Tiền thuế', v: x => x.net ? Math.round(x.total - x.net) : null, n: 1, f: x => x.net ? nf(x.total - x.net) : '–' }, { h: 'Số món', v: x => x.lines, n: 1 }, boss && { h: '% cost', v: x => x.net ? x.cost / x.net : null, n: 1, f: x => pc(x.cost, x.net) }, { h: 'Trạng thái', v: x => ST[x.status]?.[1], f: x => <Badge t={ST[x.status]?.[0]}>{ST[x.status]?.[1] || 'Khác'}</Badge> }]} /></Card>
    {id && <OrderView id={id} boss={boss} close={() => setId(null)} after={load} />}{add && <OrderNew d={d} close={() => setAdd(false)} after={load} />}</Page>;
}
function OrderView({ id, boss, close, after }) {
  const [D, , e] = useApi('order?id=' + encodeURIComponent(id)), [busy, run] = useRun(); if (!D) return <Modal title="Đơn bán" onClose={close}><Load e={e} /></Modal>;
  const i = D.inv, net = D.lines.reduce((s, x) => s + x.net, 0), own = i.id.startsWith('M-'), st = b => run(async () => { await api('orderstatus', { id, ...b }); close(); after(); }, 'Đã cập nhật đơn');
  return <Modal big title={`Hóa đơn ${i.no}`} onClose={close} foot={own && boss && (i.status === 5 ? <><button className="btn dan" disabled={busy} onClick={async () => await sure('Xóa hẳn đơn này?', 'Xóa hẳn') && st({ purge: 1 })}>Xóa hẳn</button><button className="btn" disabled={busy} onClick={() => st({ cancel: 0 })}>Khôi phục</button></> : <button className="btn dan" disabled={busy} onClick={async () => await sure('Hủy đơn này?', 'Hủy đơn', 'Doanh thu và lượng dùng kho của đơn sẽ được bỏ ra.') && st({ cancel: 1 })}>Hủy đơn</button>)}>
    <p className="mut" style={{ marginBottom: 10 }}>{dmy(i.day)}, {own ? 'nhập tay' : 'từ CukCuk'}{own && i.sig ? `. ${i.sig}` : ''}</p>{i.need === 1 && <Note t="warn">Chưa lấy chi tiết món của hóa đơn này.</Note>}{D.part && <p className="mut sm" style={{ marginBottom: 8 }}>Chỉ gồm các món takeaway của hóa đơn.</p>}
    {i.need !== 1 && <Stats items={[['Tiền món, chưa thuế', vnd(net)], ['Tiền thuế', vnd(i.total - net), net ? pc(i.total - net, net, 1) : ''], ['Khách trả', vnd(i.total)]]} />}
    <Table rows={D.lines} cols={[{ h: 'Món', v: x => x.name, f: x => <><Dot c={x.ch} />{x.name}</> }, { h: 'Gồm thuế', v: x => x.gross, n: 1 }, { h: 'Chưa thuế', v: x => x.net, n: 1 }, { h: 'Thuế', v: x => x.gross - x.net, n: 1, f: x => `${nf(x.gross - x.net)} (${pc(x.gross - x.net, x.net)})` }, { h: 'Số lượng', v: x => x.qty, n: 1, f: x => `${dec(x.qty)} ${x.unit || ''}` }, boss && { h: 'Cost', n: 1, v: x => x.p == null ? null : x.p * x.qty, f: x => x.p == null ? '–' : `${nf(x.p * x.qty)} (${pc(x.p * x.qty, x.net)})` }]} foot={['Tổng', nf(i.total), nf(net), nf(i.total - net), '', ...(boss ? [''] : [])]} /></Modal>;
}
function OrderNew({ d, close, after }) {
  const [R] = useApi('recipes'), [v, bind] = useForm({ day: d, type: '1', discount: '', note: '' }), [L, setL] = useState([{ name: '', qty: '1', price: '' }]), [busy, run] = useRun(), up = (i, k, x) => setL(L.map((l, j) => j === i ? { ...l, [k]: x } : l));
  const sum = L.reduce((s, l) => s + (qty(l.qty) || 0) * (money(l.price) || 0), 0) - (money(v.discount) || 0);
  return <Modal big title="Thêm đơn ngoài CukCuk" onClose={close} onSubmit={() => run(async () => { await api('order', { ...v, discount: take(v.discount, 'Giảm giá') || 0, lines: L.filter(l => l.name).map(l => ({ name: l.name, unit: R?.dishes.find(x => x.n === l.name)?.u, qty: take(l.qty, l.name, qty), price: take(l.price, l.name) })) }); close(); after(); }, 'Đã lưu đơn')} foot={<><b style={{ marginRight: 'auto', alignSelf: 'center' }}>Tổng {vnd(sum)}</b><button className="btn pri" disabled={busy}>Lưu đơn</button></>}>
    <Note t="warn">Chỉ dùng cho tiệc, đơn bán không bấm trên CukCuk. Đơn đã có trên CukCuk thì tự về, nhập thêm sẽ bị tính hai lần.</Note>
    <div className="f"><F l="Ngày"><input type="date" max={today()} {...bind('day')} /></F><F l="Loại"><select {...bind('type')}><option value="1">Tại bàn</option><option value="2">Mang về</option></select></F><F l="Giảm giá (đồng)"><input inputMode="decimal" {...bind('discount')} /></F><F l="Ghi chú"><input {...bind('note')} /></F></div>
    <datalist id="dsmon">{R?.dishes.map(x => <option key={x.k} value={x.n} />)}</datalist><div className="lines" style={{ marginTop: 14 }}>{L.map((l, i) => <div key={i} style={{ display: 'grid', gridTemplateColumns: '2fr .7fr 1fr', gap: 8 }}><input aria-label="Tên món" placeholder="Tên món" list="dsmon" value={l.name} onChange={e => up(i, 'name', e.target.value)} /><input aria-label="Số lượng" inputMode="decimal" value={l.qty} onChange={e => up(i, 'qty', e.target.value)} /><input aria-label="Giá bán gồm thuế" placeholder="Giá gồm thuế" inputMode="decimal" value={l.price} onChange={e => up(i, 'price', e.target.value)} /></div>)}<button type="button" className="btn sml" style={{ justifySelf: 'start' }} onClick={() => setL([...L, { name: '', qty: '1', price: '' }])}>Thêm món</button></div></Modal>;
}

export function Ask() {
  const [L, setL] = useState([]), [q, setQ] = useState(''), [busy, run] = useRun(), EX = ['Tuần này nhóm nào có cost cao nhất?', 'Cá hồi gần đây nhập của ai, giá bao nhiêu?', 'Tháng này món nào bán chạy nhất?', 'Mặt hàng nào sắp hết?'];
  const send = t => { if (!t.trim()) return; setL(l => [...l, { me: 1, t }]); setQ(''); run(async () => { const r = await api('ask', { q: t }); setL(l => [...l, { t: r.text }]); }); };
  return <Page title="Hỏi AI"><div className="chat">{!L.length && <Card title="Hỏi về doanh thu, cost, kho, giá nhập, công nợ"><div className="menu-g">{EX.map(x => <a key={x} href="#/hoi-ai" onClick={e => { e.preventDefault(); send(x); }}>{x}</a>)}</div></Card>}{L.map((m, i) => <div key={i} className={'msg' + (m.me ? ' me' : '')}>{m.t}</div>)}{busy && <div className="msg mut">Đang xem số liệu…</div>}
    <form onSubmit={e => { e.preventDefault(); send(q); }} style={{ display: 'flex', gap: 8 }}><input aria-label="Câu hỏi" placeholder="Gõ câu hỏi" value={q} maxLength={500} onChange={e => setQ(e.target.value)} /><button className="btn pri" disabled={busy}><Send size={17} />Hỏi</button></form><p className="mut sm">AI có thể nhầm. Trước khi quyết định, đối chiếu lại ở trang tương ứng.</p></div></Page>;
}

/* Trang của Sale: chỉ takeaway, không có cost. */
export function Takeaway() {
  const [day, setDay] = useState(today()), [whole, setWhole] = useState(false), [bill, setBill] = useState(null), m = day.slice(0, 7), [D, load, e] = useApi('sale?m=' + m), span = whole ? { a: m + '-01', b: shift(shift(m + '-28', 4).slice(0, 7) + '-01', -1) } : { a: day, b: day }, [L, loadL, eL] = useApi(`bills?a=${span.a}&b=${span.b}&ch=T&k=`);
  const act = <><DayPick d={day} set={d => { setDay(d); setWhole(false); }} /><Seg v={whole} set={setWhole} opts={[[false, 'Một ngày'], [true, 'Cả tháng']]} /></>, when = whole ? `tháng ${mth(m)}` : `ngày ${dm(day)}`; if (!D) return <Page title="Takeaway" act={act}><Load e={e} retry={load} /></Page>;
  const R = D.rows.filter(r => whole || r.d === day), n = D.days.filter(r => whole || r.d === day).reduce((s, x) => s + x.n, 0), g = R.reduce((s, x) => s + x.g, 0), t = R.reduce((s, x) => s + x.t, 0), I = {}; for (const r of R) { const x = I[r.k] ??= { k: r.k, n: r.n, u: r.u, q: 0, g: 0, t: 0 }; x.q += r.q; x.g += r.g; x.t += r.t; }
  const days = D.days.map(x => { const v = D.rows.filter(r => r.d === x.d).reduce((s, r) => s + r.g, 0); return { d: x.d, s: v, T: v }; });
  return <Page title="Takeaway" act={act}><SyncBar meta={D.meta} view /><section className="hero"><div className="lbl b">Doanh thu takeaway {when}</div><Two g={g} t={t} /><div className="mut">{n} hóa đơn{n > 0 && `, trung bình ${nf(g / n)} đ`}</div></section>
    <Card title={`Từng ngày trong tháng ${mth(m)}`}>{days.length ? <DayChart one days={days} on={whole ? '' : day} pick={d => { setDay(d); setWhole(false); }} /> : <Empty>Tháng này chưa có số.</Empty>}</Card>
    <Card title="Món takeaway đã bán" flush><Table name={'takeaway-mon-' + (whole ? m : day)} find={x => x.n} rows={Object.values(I).sort((a, b) => b.g - a.g)} onRow={x => setBill({ ...span, ch: 'T', k: x.k, title: `${x.n}, ${when}` })} empty="Chưa bán món nào." cols={[{ h: 'Món', v: x => x.n }, { h: 'Gồm thuế', n: 1, v: x => Math.round(x.g) }, { h: 'Chưa thuế', n: 1, v: x => Math.round(x.t) }, { h: 'Số lượng', n: 1, v: x => x.q, f: x => `${dec(x.q)} ${x.u || ''}` }]} /></Card>
    <Card title="Hóa đơn takeaway" flush>{L ? <Table name={'takeaway-hoa-don-' + (whole ? m : day)} find={x => x.no + ' ' + x.items} rows={L.rows} limit={50} onRow={x => setBill({ order: x.id })} empty="Chưa có hóa đơn nào." cols={[{ h: 'Số hóa đơn', v: x => x.no }, { h: 'Gồm thuế', n: 1, v: x => Math.round(x.g) }, { h: 'Chưa thuế', n: 1, v: x => Math.round(x.t) }, whole && { h: 'Ngày', v: x => x.day, f: x => dm(x.day) }, { h: 'Món', v: x => x.items }]} /> : <Load e={eL} retry={loadL} />}</Card>
    {bill?.order && <OrderView id={bill.order} close={() => setBill(null)} />}{bill?.title && <Bills q={bill} close={() => setBill(null)} />}</Page>;
}
