import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Plus, X } from 'lucide-react';

/* ---------- Số, ngày ---------- */
export const nf = n => Math.round(n || 0).toLocaleString('vi-VN');
export const vnd = n => nf(n) + ' đ';
export const tr = n => (n / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: Math.abs(n) >= 1e8 ? 1 : 2 }) + ' tr';
export const pc = (a, b, d = 0) => b ? (a / b * 100).toLocaleString('vi-VN', { maximumFractionDigits: d }) + '%' : '–';
export const dec = (n, d = 2) => (n || 0).toLocaleString('vi-VN', { maximumFractionDigits: d });
export const dm = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) : '';
export const dmy = d => d ? `${dm(d)}/${d.slice(0, 4)}` : '';
export const when = s => s ? `${s.slice(11, 16)} ${dm(s)}` : '';
export const mth = m => m ? `${m.slice(5)}/${m.slice(0, 4)}` : '';
export const shift = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
export const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().trim();
export const today = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
/* Tiền: 1.250.000 hay 1,250,000 đều là một triệu hai trăm năm mươi nghìn. */
export const money = s => { s = String(s ?? '').trim().replace(/[\sđ]/g, ''); if (!s) return null; s = /^\d{1,3}([.,]\d{3})+$/.test(s) && !/^0/.test(s) ? s.replace(/[.,]/g, '') : s.replace(',', '.'); const n = Number(s); return n >= 0 ? n : NaN; };
/* Số lượng: dấu phẩy hay chấm đều là phần thập phân (3,250 kg = 3,25 kg). */
export const qty = s => { s = String(s ?? '').trim().replace(',', '.'); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : NaN; };
/* Nhóm món lấy từ máy chủ; CH là tên theo mã, GR là danh sách theo thứ tự. */
export const CH = { X: 'Chưa rõ món' }, GR = [];
export const COLORS = [['Đỏ', '#c8102e', '#e5485d', '#ef4a62'], ['Xanh dương', '#2f6fb3', '#4a8fd6', '#5b9be0'], ['Vàng', '#d99000', '#c98a1b', '#e2a02a'], ['Xanh lá', '#12906a', '#2fa07e', '#2fae88'], ['Tím', '#7a4fd0', '#9a7bea', '#a78bf0'], ['Xanh cốm', '#7f9a1a', '#8aa62a', '#9dbb35'], ['Hồng', '#d64f95', '#dd5f9f', '#e873ae'], ['Nâu', '#a8551c', '#bb6a34', '#cd7c45']];
export const ids = (x = true) => [...GR.map(g => g.id), ...(x ? ['X'] : [])], grpOpts = () => GR.map(g => [g.id, g.name]);
export function setGroups(L) {
  GR.splice(0, GR.length, ...L); for (const k in CH) if (k !== 'X') delete CH[k]; for (const g of L) CH[g.id] = g.name;
  let e = document.getElementById('mau-nhom'); if (!e) { e = document.createElement('style'); e.id = 'mau-nhom'; document.head.append(e); }
  const v = i => L.map(g => `--${g.id}:${(COLORS[g.color] || COLORS[0])[i]}`).join(';'); e.textContent = `:root{${v(1)}}:root[data-t=dark]{${v(2)}}:root:not([data-t=dark]) .hero{${v(3)}}`;
}

/* ---------- Gọi máy chủ ---------- */
let onOut = () => {}; export const setOnOut = f => { onOut = f; };
export async function api(p, body) {
  let r; try { r = await fetch('/api/' + p, body ? { method: 'POST', headers: { 'X-Miyako': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined); } catch { throw new Error('Mất kết nối mạng. Kiểm tra mạng rồi thử lại.'); }
  const j = await r.json().catch(() => ({ loi: 'Máy chủ không trả lời đúng. Thử lại sau ít phút.' }));
  if (r.status === 401) onOut(); if (!r.ok) throw new Error(j.loi || 'Có lỗi'); return j;
}
const cache = new Map(); export const clearCache = () => cache.clear();
export function useApi(p) {
  const [s, set] = useState({ p, d: cache.get(p), e: null }), last = useRef(p); last.current = p;
  const load = useCallback(async () => { if (!p) return; try { const d = await api(p); cache.set(p, d); if (last.current === p) set({ p, d, e: null }); } catch (e) { if (last.current === p) set({ p, d: cache.get(p), e: e.message }); } }, [p]);
  useEffect(() => { load(); }, [load]);
  return [s.p === p ? s.d : cache.get(p), load, s.p === p ? s.e : null];
}

/* ---------- Thông báo, hỏi lại ---------- */
let push = () => {}; export const say = (t, bad) => push({ t, bad, n: Date.now() });
/* Dùng popover để thông báo nổi trên cả hộp thoại đang mở. */
export function Toast() {
  const [m, set] = useState(null), r = useRef(); push = set;
  useEffect(() => { if (!m) return; const e = r.current; try { e.hidePopover(); } catch { /* chưa mở */ } try { e.showPopover(); } catch { /* trình duyệt cũ: vẫn hiện, chỉ nằm dưới hộp thoại */ } const t = setTimeout(() => set(null), m.bad ? 7000 : 3500); return () => clearTimeout(t); }, [m]);
  return m ? <div ref={r} popover="manual" className={'toast' + (m.bad ? ' bad' : '')} role="status" onClick={() => set(null)}>{m.t}</div> : null;
}
let askFn = null; export const sure = (t, ok = 'Xóa', more) => new Promise(r => askFn({ t, ok, more, r }));
export function Asker() { const [q, set] = useState(null); askFn = set; if (!q) return null; const end = v => { q.r(v); set(null); }; return <Modal title={q.t} onClose={() => end(false)} foot={<><button className="btn" onClick={() => end(false)}>Không</button><button className="btn pri" autoFocus onClick={() => end(true)}>{q.ok}</button></>}>{q.more && <p>{q.more}</p>}</Modal>; }
/* Chạy một lệnh ghi: khóa nút khi đang chạy, báo kết quả. */
export function useRun() { const [busy, set] = useState(false), lock = useRef(false); return [busy, async (f, ok) => { if (lock.current) return; lock.current = true; set(true); try { const r = await f(); if (ok) say(ok); return r ?? true; } catch (e) { say(e.message, true); return null; } finally { lock.current = false; set(false); } }]; }

/* ---------- Khối giao diện ---------- */
export const Page = ({ title, act, children }) => <><div className="top"><h1>{title}</h1>{act && <div className="act">{act}</div>}</div>{children}</>;
export const Card = ({ title, act, flush, children }) => <section className={'card' + (flush ? ' flush' : '')}>{(title || act) && <header>{title && <h2>{title}</h2>}{act}</header>}{children}</section>;
export const Badge = ({ t = '', children }) => <span className={'bdg ' + t}>{children}</span>;
export const Note = ({ t = '', children }) => <div className={'note ' + t}>{children}</div>;
export const Stats = ({ items }) => <div className="stats">{items.filter(Boolean).map(([l, v, s, c]) => <div className="stat" key={l}><span>{l}</span><b className={c || ''}>{v}</b>{s && <em>{s}</em>}</div>)}</div>;
export const Seg = ({ v, set, opts }) => <div className="seg" role="group">{opts.map(([k, l]) => <button key={k} type="button" className={v === k ? 'on' : ''} aria-pressed={v === k} onClick={() => set(k)}>{l}</button>)}</div>;
export const Load = ({ e, retry }) => e ? <Note t="bad">{e} {retry && <button className="btn sml" onClick={retry}>Thử lại</button>}</Note> : <><div className="skel" /><div className="skel" /></>;
export const Empty = ({ children }) => <div className="empty">{children}</div>;
export const AddBtn = ({ children, ...p }) => <button className="btn pri" {...p}><Plus size={18} />{children}</button>;
export const Dot = ({ c }) => <i className="dot" style={{ background: `var(--${c})` }} />;
export function Modal({ title, onClose, children, foot, big, onSubmit }) {
  const r = useRef(), close = useRef(onClose); close.current = onClose; useEffect(() => { const d = r.current; d.showModal(); const f = e => { e.preventDefault(); close.current(); }; d.addEventListener('cancel', f); return () => d.removeEventListener('cancel', f); }, []);
  const In = onSubmit ? 'form' : 'div';
  return <dialog ref={r} className={big ? 'big' : ''} aria-label={title}><In onSubmit={onSubmit && (e => { e.preventDefault(); e.stopPropagation(); onSubmit(e); })}><div className="dh"><h2>{title}</h2><button type="button" className="btn ghost sml" aria-label="Đóng" onClick={onClose}><X size={20} /></button></div><div className="db">{children}</div>{foot && <div className="df">{foot}</div>}</In></dialog>;
}
export function MonthPick({ m, set, min = '2026-12' }) {
  const go = n => { const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5) - 1 + n, 1)).toISOString().slice(0, 7); if (d >= min && d <= today().slice(0, 7)) set(d); };
  return <div className="mp"><button className="btn sml" aria-label="Tháng trước" disabled={m <= min} onClick={() => go(-1)}><ChevronLeft size={18} /></button><span className="btn sml" style={{ cursor: 'default' }}>Tháng {mth(m)}</span><button className="btn sml" aria-label="Tháng sau" disabled={m >= today().slice(0, 7)} onClick={() => go(1)}><ChevronRight size={18} /></button></div>;
}
export function DayPick({ d, set, min = '2026-12-01' }) { return <div className="mp"><button className="btn sml" aria-label="Ngày trước" disabled={d <= min} onClick={() => set(shift(d, -1))}><ChevronLeft size={18} /></button><input type="date" aria-label="Chọn ngày" value={d} min={min} max={today()} onChange={e => e.target.value && set(e.target.value)} /><button className="btn sml" aria-label="Ngày sau" disabled={d >= today()} onClick={() => set(shift(d, 1))}><ChevronRight size={18} /></button></div>; }
/* Tháng đang xem dùng chung giữa các trang. */
let curM = null; export function useMonth() { const [m, set] = useState(curM || today().slice(0, 7)); return [m, v => { curM = v; set(v); }]; }

/* ---------- Bảng: cột {h: tiêu đề, v: giá trị, f: cách hiện, n: là số}. Có tìm kiếm, sắp xếp, tải Excel ---------- */
export function Table({ cols, rows, find, name, onRow, empty = 'Chưa có dữ liệu.', foot, left, limit = 150, plain }) {
  const [q, setQ] = useState(''), [sort, setSort] = useState(null), [more, setMore] = useState(false), C = cols.filter(Boolean);
  let R = rows; if (q && find) { const w = norm(q); R = R.filter(r => norm(find(r)).includes(w)); }
  if (sort) { const { v } = C[sort[0]]; R = [...R].sort((a, b) => { const x = v(a), y = v(b); return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), 'vi')) * sort[1]; }); }
  const show = more ? R : R.slice(0, limit), cell = (c, r) => c.f ? c.f(r) : c.n ? nf(c.v(r)) : c.v(r);
  return <>{(find || name || left) && <div className="bar-">{left}{find && <input type="search" placeholder="Tìm" aria-label="Tìm trong bảng" value={q} onChange={e => setQ(e.target.value)} />}{name && R.length > 0 && <button className="btn sml" style={{ marginLeft: 'auto' }} onClick={() => toExcel(name, C.filter(c => c.v && c.h), R)}><Download size={16} />Excel</button>}</div>}
    {R.length ? <div className={plain ? 'tw-' : 'tw- rs'}><table><thead><tr>{C.map((c, i) => <th key={i} className={c.n ? 'num' : ''} aria-sort={sort?.[0] === i ? (sort[1] > 0 ? 'ascending' : 'descending') : undefined}>{c.v && c.h ? <button onClick={() => setSort(sort?.[0] === i ? (sort[1] > 0 ? [i, -1] : null) : [i, 1])}>{c.h}{sort?.[0] === i ? (sort[1] > 0 ? ' ↑' : ' ↓') : ''}</button> : c.h}</th>)}</tr></thead>
      <tbody>{show.map((r, i) => <tr key={r.id ?? r.k ?? i} className={onRow ? 'go' : ''} onClick={onRow && (e => { if (!e.target.closest('button,a,input,select')) onRow(r); })}>{C.map((c, j) => { const x = cell(c, r); return <td key={j} data-l={c.h} className={(c.n ? 'num' : '') + (c.b ? ' bt' : '') + (j > 1 && (x === '–' || x === '' || x == null) ? ' no' : '')}>{j === 0 && onRow ? <button className="lk" onClick={() => onRow(r)}>{x}</button> : x}</td>; })}</tr>)}</tbody>{foot && <tfoot><tr>{foot.map((x, i) => <td key={i} data-l={C[i]?.h} className={C[i]?.n ? 'num' : ''}>{x}</td>)}</tr></tfoot>}</table></div> : <Empty>{q ? `Không có dòng nào khớp "${q}".` : empty}</Empty>}
    {!more && R.length > limit && <div className="empty"><button className="btn" onClick={() => setMore(true)}>Xem thêm {R.length - limit} dòng</button></div>}</>;
}
const save = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
export async function toExcel(name, cols, rows) {
  try {
    const { default: write } = await import('write-excel-file/universal-single-thread');
    const cell = v => v === null || v === undefined || v === '' ? null : typeof v === 'number' ? { value: Number.isInteger(v) ? v : Math.round(v * 1e4) / 1e4, type: Number, format: Number.isInteger(v) || Math.abs(v) > 1000 ? '#,##0' : '#,##0.00' } : { value: String(v), type: String };
    const data = [cols.map(c => ({ value: c.h, fontWeight: 'bold', backgroundColor: '#1d2a4d', textColor: '#ffffff' })), ...rows.map(r => cols.map(c => cell(c.v(r))))];
    save(await write(data, { columns: cols.map((c, i) => ({ width: i === 0 ? 32 : 18 })), stickyRowsCount: 1 }).toBlob(), `${name}.xlsx`);
  } catch (e) { console.error(e); say('Không tạo được file Excel', true); }
}
export async function fromExcel(file) { const { readSheet } = await import('read-excel-file/universal-single-thread'); return (await readSheet(file)).slice(1).filter(r => r.some(c => c !== null && c !== '')).map(r => r.map(c => c instanceof Date ? c.toISOString().slice(0, 10) : c)); }

/* ---------- Biểu mẫu ---------- */
export function useForm(init) { const [v, set] = useState(init), up = (k, x) => set(o => ({ ...o, [k]: x })); return [v, k => ({ value: v[k] ?? '', onChange: e => up(k, e.target.value) }), up, set]; }
export const F = ({ l, s, wide, children }) => <label className={wide ? 'wide' : ''}>{l}{children}{s && <small>{s}</small>}</label>;
export const Check = ({ l, v, set }) => <label className="ck"><input type="checkbox" checked={!!v} onChange={e => set(e.target.checked)} />{l}</label>;
/* Đọc một ô số trong biểu mẫu; sai thì báo tên ô. */
export const take = (v, l, f = money) => { const n = f(v); if (Number.isNaN(n)) throw new Error(`${l}: số chưa đúng`); return n; };
/* Thu nhỏ ảnh chụp trước khi gửi. */
export async function shrink(file) {
  const b = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error('Không mở được ảnh này. Dùng ảnh JPG hoặc PNG.'); });
  for (const [max, q] of [[1600, .8], [1400, .7], [1100, .6]]) { const k = Math.min(1, max / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(b, 0, 0, c.width, c.height); const s = c.toDataURL('image/jpeg', q).split(',')[1]; if (s.length < 1.2e6) return s; }
  throw new Error('Ảnh quá lớn');
}
export const upload = async file => (await api('img', { data: await shrink(file) })).id;
export const go = h => { location.hash = h; };

/* ---------- Biểu đồ cột chồng theo ngày ---------- */
export function DayChart({ days, on, pick, one }) {
  const [h, setH] = useState(null), mx = Math.max(1, ...days.map(d => d.s)), step = Math.ceil(days.length / 10);
  return <div className="ch" onMouseLeave={() => setH(null)}>{!one && <div className="leg">{ids(false).map(k => <span key={k}><Dot c={k} />{CH[k]}</span>)}</div>}
    <div style={{ position: 'relative' }}>{h !== null && days[h] && <div className="tip" style={{ left: `clamp(80px, ${(h + .5) / days.length * 100}%, calc(100% - 80px))`, bottom: '100%', top: 'auto' }}><b>{dm(days[h].d)}: {tr(days[h].s)}</b>{ids().filter(k => days[h][k] > 0).map(k => <div key={k}>{CH[k]}: {tr(days[h][k])}</div>)}</div>}
      <div className="cols">{days.map((d, i) => <button key={d.d} className={on === d.d ? 'on' : ''} aria-label={`${dm(d.d)}: ${tr(d.s)}`} onMouseEnter={() => setH(i)} onFocus={() => setH(i)} onBlur={() => setH(null)} onClick={() => pick?.(d.d)}>{ids().reverse().filter(k => d[k] > 0).map(k => <i key={k} style={{ height: d[k] / mx * 100 + '%', background: `var(--${k})` }} />)}</button>)}</div></div>
    <div className="xs">{days.map((d, i) => <span key={d.d} style={{ visibility: i % step ? 'hidden' : 'visible' }}>{+d.d.slice(8)}</span>)}</div></div>;
}
export const HBars = ({ rows }) => { const m = Math.max(1, ...rows.map(r => r.v)); return rows.map(r => <div className="hb" key={r.n}><span>{r.n}</span><b>{r.t}</b><u><i style={{ width: r.v / m * 100 + '%', background: `var(--${r.c || 'T'})` }} /></u></div>); };
