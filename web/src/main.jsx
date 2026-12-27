import { useEffect, useState, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BarChart3, BookOpen, Boxes, CalendarCheck, ClipboardCheck, ClipboardList, CreditCard, FileSpreadsheet, FileText, History, LayoutDashboard, LineChart, LogOut, Menu, Moon, PackagePlus, PieChart, Receipt, Scale, Settings, ShoppingBag, ShoppingCart, Sparkles, Sun, Tags, TrendingDown, Truck, UserCog, Users, UtensilsCrossed, Wallet, Banknote, KeyRound } from 'lucide-react';
import './style.css';
import { Asker, F, Load, Modal, Note, Page, Toast, api, clearCache, go, say, setGroups, setOnOut, useForm, useRun } from './ui.jsx';
import { Dash, Revenue, Orders, Ask, Takeaway } from './sales.jsx';
import { Stock, Ing, Ledger, Move, Count, Loss } from './stock.jsx';
import { Dishes, Groups, Recipe, Engineering, Import } from './menu.jsx';
import { Suppliers, Supplier, Purchases, PoEdit, PoView, Payments } from './buy.jsx';
import { Employees, Timekeeping, Payroll, PayrollView } from './people.jsx';
import { Expenses, Pnl, Daily } from './money.jsx';
import { Setup, Accounts, Logs } from './system.jsx';

const B = ['chu', 'quanly'], NAV = [
  ['Tổng quan', [['', 'Tổng quan', LayoutDashboard, Dash, B], ['takeaway', 'Takeaway', ShoppingBag, Takeaway, ['sale']], ['doanh-thu', 'Doanh thu', PieChart, Revenue, B], ['don-ban', 'Đơn bán', Receipt, Orders, [...B, 'nhanvien']], ['hoi-ai', 'Hỏi AI', Sparkles, Ask, B]]],
  ['Kho', [['kho', 'Tồn kho', Boxes, Stock, [...B, 'bep']], ['nhap-nhanh', 'Nhập, hủy hàng', PackagePlus, Move, [...B, 'bep']], ['dem-kho', 'Đếm kho', ClipboardCheck, Count, [...B, 'bep']], ['loss', 'Hao hụt', TrendingDown, Loss, B], ['so-kho', 'Sổ kho', BookOpen, Ledger, B]]],
  ['Thực đơn', [['mon', 'Món và cost', UtensilsCrossed, Dishes, B], ['nhom-mon', 'Nhóm món', Tags, Groups, B], ['dinh-luong', 'Định lượng', Scale, Recipe, [...B, 'bep', 'nhanvien']], ['phan-tich-mon', 'Phân tích món', LineChart, Engineering, B]]],
  ['Mua hàng', [['phieu-nhap', 'Phiếu nhập', ShoppingCart, Purchases, B], ['ncc', 'Nhà cung cấp', Truck, Suppliers, B], ['thanh-toan', 'Trả tiền hàng', Wallet, Payments, B]]],
  ['Nhân sự', [['cham-cong', 'Chấm công', CalendarCheck, Timekeeping, [...B, 'nhanvien']], ['nhan-vien', 'Nhân viên', Users, Employees, B], ['luong', 'Bảng lương', Banknote, Payroll, B]]],
  ['Tài chính', [['chi-phi', 'Chi phí', CreditCard, Expenses, B], ['bao-cao-ngay', 'Báo cáo ngày', FileText, Daily, B], ['lai-lo', 'Lãi lỗ', BarChart3, Pnl, ['chu']]]],
  ['Hệ thống', [['nhap-excel', 'Nhập từ Excel', FileSpreadsheet, Import, B], ['nhat-ky', 'Nhật ký', History, Logs, B], ['tai-khoan', 'Tài khoản', UserCog, Accounts, ['chu']], ['cai-dat', 'Cài đặt', Settings, Setup, ['chu']]]],
];
const SUB = { 'nguyen-lieu': [Ing, B, 'kho'], 'nha-cung-cap': [Supplier, B, 'ncc'], 'sua-phieu': [PoEdit, B, 'phieu-nhap'], 'xem-phieu': [PoView, B, 'phieu-nhap'], 'ky-luong': [PayrollView, B, 'luong'] };
const FAST = { chu: ['', 'doanh-thu', 'kho', 'phieu-nhap'], quanly: ['', 'kho', 'phieu-nhap', 'cham-cong'], bep: ['kho', 'nhap-nhanh', 'dem-kho', 'dinh-luong'], nhanvien: ['cham-cong', 'don-ban', 'dinh-luong'], sale: ['takeaway'] };
const ROLE = { chu: 'Chủ', quanly: 'Quản lý', bep: 'Bếp', nhanvien: 'Nhân viên', sale: 'Sale' };
const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } };
const setTheme = t => { document.documentElement.dataset.t = t; }; setTheme(ls('mau') || (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light'));
const hash = () => decodeURIComponent(location.hash.replace(/^#\/?/, ''));

function Login({ done }) {
  const [v, bind] = useForm({ login: '', pass: '' }), [busy, run] = useRun(), [e, setE] = useState('');
  return <div className="login"><form onSubmit={x => { x.preventDefault(); setE(''); run(async () => { try { await api('login', v); } catch (r) { setE(r.message); return; } done(); }); }}>
    <div className="brand"><i />Miyako</div>{e && <Note t="bad">{e}</Note>}
    <label className="fl">Tên đăng nhập<input autoComplete="username" autoCapitalize="none" {...bind('login')} /><small>Chủ và bếp dùng mật khẩu chung thì để trống ô này.</small></label>
    <label className="fl">Mật khẩu<input type="password" autoComplete="current-password" required {...bind('pass')} /></label>
    <button className="btn pri" disabled={busy}>{busy ? 'Đang vào…' : 'Đăng nhập'}</button></form></div>;
}
function Password({ close }) {
  const [v, bind] = useForm({ old: '', pass: '' }), [busy, run] = useRun();
  return <Modal title="Đổi mật khẩu" onClose={close} onSubmit={() => run(async () => { await api('password', v); close(); }, 'Đã đổi mật khẩu')} foot={<button className="btn pri" disabled={busy}>Đổi mật khẩu</button>}><div className="f"><F l="Mật khẩu cũ"><input type="password" autoComplete="current-password" required {...bind('old')} /></F><F l="Mật khẩu mới" s="Từ 8 ký tự"><input type="password" autoComplete="new-password" minLength={8} required {...bind('pass')} /></F></div></Modal>;
}

function App() {
  const [me, setMe] = useState(null), [out, setOut] = useState(false), [err, setErr] = useState(''), [h, setH] = useState(hash()), [menu, setMenu] = useState(false), [pw, setPw] = useState(false), [dark, setDark] = useState(document.documentElement.dataset.t === 'dark');
  const load = () => { setErr(''); api('me').then(m => { setGroups(m.groups); setMe(m); setOut(false); }).catch(e => { if (!/đăng nhập/.test(e.message)) setErr(e.message); }); };
  useEffect(() => { setOnOut(() => { clearCache(); setMe(null); setOut(true); }); const f = () => { setH(hash()); setMenu(false); scrollTo(0, 0); }; addEventListener('hashchange', f); load(); return () => removeEventListener('hashchange', f); }, []);
  if (out) return <><Login done={load} /><Toast /></>;
  if (!me) return <div className="main" style={{ margin: 'auto' }}><Load e={err} retry={load} /></div>;
  const groups = NAV.map(([t, L]) => [t, L.filter(x => x[4].includes(me.role))]).filter(g => g[1].length), flat = groups.flatMap(g => g[1]);
  const [key, ...args] = h.split('/'), sub = SUB[key], home = flat[0], item = flat.find(x => x[0] === key), View = item?.[3] || (sub?.[1].includes(me.role) ? sub[0] : null) || home[3], cur = item ? key : sub ? sub[2] : home[0];
  const link = ([k, t, I], cls) => <a key={k} href={'#/' + k} className={cur === k ? 'on' : ''} aria-current={cur === k ? 'page' : undefined}><I size={cls || 19} strokeWidth={2} />{t}</a>;
  const theme = () => { const t = dark ? 'light' : 'dark'; setTheme(t); ls('mau', t); setDark(!dark); };
  const leave = async () => { try { await api('logout', {}); } catch { /* vẫn thoát trên máy này */ } setMenu(false); clearCache(); setMe(null); setOut(true); };
  const tools = <><button className="btn sml" onClick={theme}>{dark ? <Sun size={17} /> : <Moon size={17} />}{dark ? 'Nền sáng' : 'Nền tối'}</button>{me.own && <button className="btn sml" onClick={() => { setMenu(false); setPw(true); }}><KeyRound size={17} />Đổi mật khẩu</button>}<button className="btn sml" onClick={leave}><LogOut size={17} />Thoát</button></>;
  return <div className="app"><nav className="side" aria-label="Menu chính"><div className="brand"><i />Miyako</div>{groups.map(([t, L]) => <div key={t}><h3>{t}</h3>{L.map(x => link(x))}</div>)}<h3>{me.name} ({ROLE[me.role]})</h3><div style={{ display: 'grid', gap: 7, padding: '4px 10px' }}>{tools}</div></nav>
    <main className="main"><View key={h} me={me} args={args} /></main>
    <nav className="tabs" aria-label="Menu nhanh">{FAST[me.role].map(k => flat.find(x => x[0] === k)).filter(Boolean).map(x => link(x, 21))}<button onClick={() => setMenu(true)}><Menu size={21} />Tất cả</button></nav>
    {menu && <Modal title="Tất cả mục" onClose={() => setMenu(false)} foot={tools}>{groups.map(([t, L]) => <div key={t} style={{ marginBottom: 16 }}><h3 style={{ marginBottom: 8 }}>{t}</h3><div className="menu-g" onClick={() => setMenu(false)}>{L.map(x => link(x))}</div></div>)}</Modal>}
    {pw && <Password close={() => setPw(false)} />}<Toast /><Asker /></div>;
}
createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);
