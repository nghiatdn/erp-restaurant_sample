// Hàm dùng chung. Múi giờ: mọi ngày trong hệ thống là ngày Việt Nam, dạng yyyy-mm-dd.
import DRINK_NAMES from './drinks.json';
export const START = '2026-12-01';      // lấy dữ liệu CukCuk từ ngày này
export class Bad extends Error {}
export const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
const DRINKS = new Set(DRINK_NAMES.map(norm));
export const num = v => Number.isFinite(+v) ? +v : 0;
export const vnNow = () => new Date(Date.now() + 7 * 36e5).toISOString();
export const today = () => vnNow().slice(0, 10);
export const shift = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
export const J = i => `json_extract(value,'$[${i}]')`;
export const J1 = i => `json_extract(value,'$.${i}')`;
export const RATE = { T: 0.05, U: 0.10, O: 0.08, A: 0.08 };
export function channel(orderType, name, code, kind) {
  const n = norm(name), c = norm(code);
  if (orderType === 2 || orderType === 3 || /take ?a?way|mang ve/.test(n)) return 'T';
  if (/omakase/.test(n) || ['om2', 'om3', 'omm', 'comka', 'djkj'].includes(c)) return 'O';
  if ([5, 6, 10].includes(+kind) || DRINKS.has(n)) return 'U';
  return 'A';
}

/* Kiểm tra dữ liệu nhập */
export const pos = (v, what = 'Số') => { const n = Number(v ?? 0); if (!Number.isFinite(n) || n < 0 || n > 1e11) throw new Bad(what + ' không hợp lệ'); return n; };
export const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
export const need = (v, what, max = 200) => { const s = str(v, max); if (!s) throw new Bad('Chưa nhập ' + what); return s; };
export const oneOf = (v, L, what) => { if (!L.includes(v)) throw new Bad(what + ' không hợp lệ'); return v; };
export const okDay = d => /^\d{4}-\d\d-\d\d$/.test(d || '') && !Number.isNaN(Date.parse(d)) && new Date(Date.parse(d)).toISOString().slice(0, 10) === d;
export const day = (d, what = 'Ngày', future = false) => { if (!okDay(d) || (!future && d > today())) throw new Bad(what + ' không hợp lệ'); return d; };
export const optDay = (d, what) => d ? day(d, what, true) : null;
export const METHODS = ['cash', 'bank'];

/* Cost món = cost lúc lập bảng + phần giá nguyên liệu đã đổi kể từ đó. */
export const DELTA = `SELECT r.k,SUM(r.net/(1-g.loss)*(g.price-g.price0)) d FROM rec r JOIN ing g ON g.id=r.ing GROUP BY r.k`;
export const LIVE = `SELECT c.k,c.name,c.unit_cost+COALESCE(x.d,0) p FROM cost c LEFT JOIN (${DELTA}) x ON x.k=c.k`;
export const SOLD = `i.status IN (1,2,3) AND i.need=0`;

/* Bảng dữ liệu. Chỉ được thêm bảng, thêm cột; không xóa, không đổi tên vì dữ liệu thật đang nằm ở đây. */
const TABLES = [
  `inv(id TEXT PRIMARY KEY, no TEXT, day TEXT, type INTEGER, status INTEGER, total REAL, sig TEXT, need INTEGER DEFAULT 1, warn INTEGER DEFAULT 0)`,
  `line(inv TEXT, k TEXT, name TEXT, unit TEXT, ch TEXT, qty REAL, gross REAL, net REAL)`,
  `cost(k TEXT PRIMARY KEY, name TEXT, unit_cost REAL)`,
  `ing(id INTEGER PRIMARY KEY, name TEXT UNIQUE, unit TEXT, loss REAL DEFAULT 0, price REAL DEFAULT 0, price0 REAL DEFAULT 0, grp TEXT DEFAULT 'B', lead INTEGER DEFAULT 2, keep INTEGER DEFAULT 3)`,
  `rec(k TEXT, ing INTEGER, net REAL, PRIMARY KEY(k, ing))`,
  `mv(id INTEGER PRIMARY KEY, day TEXT, type TEXT, ing INTEGER, qty REAL, price REAL, note TEXT, who TEXT, at TEXT)`,
  `cnt(day TEXT, ing INTEGER, whole REAL, prep REAL, who TEXT, at TEXT, PRIMARY KEY(day, ing))`,
  `meta(k TEXT PRIMARY KEY, v TEXT)`,
  // Từ đây là phần ERP
  `dish(k TEXT PRIMARY KEY, name TEXT, cat TEXT, price REAL)`,
  `pcost(month TEXT, k TEXT, p REAL, PRIMARY KEY(month, k))`,
  `mloss(month TEXT PRIMARY KEY, money REAL, pairs INTEGER, at TEXT)`,
  `sup(id INTEGER PRIMARY KEY, name TEXT UNIQUE, phone TEXT, contact TEXT, address TEXT, tax TEXT, bank TEXT, terms INTEGER DEFAULT 0, note TEXT, off INTEGER DEFAULT 0)`,
  `po(id INTEGER PRIMARY KEY, no TEXT UNIQUE, sup INTEGER, day TEXT, due TEXT, inv_no TEXT, tax REAL DEFAULT 0, total REAL, note TEXT, img INTEGER, who TEXT, at TEXT, del TEXT)`,
  `pl(id INTEGER PRIMARY KEY, po INTEGER, ing INTEGER, name TEXT, qty REAL, unit TEXT, factor REAL DEFAULT 1, price REAL, amount REAL, prev REAL)`,
  `pay(id INTEGER PRIMARY KEY, sup INTEGER, day TEXT, amount REAL, method TEXT, ref TEXT, note TEXT, who TEXT, at TEXT)`,
  `alloc(pay INTEGER, po INTEGER, amount REAL, PRIMARY KEY(pay, po))`,
  `emp(id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT, phone TEXT, email TEXT, title TEXT, kind TEXT, base REAL DEFAULT 0, hourly REAL DEFAULT 0, allow REAL DEFAULT 0, std REAL DEFAULT 26, start TEXT, stop TEXT, bank TEXT, note TEXT, off INTEGER DEFAULT 0)`,
  `tk(id INTEGER PRIMARY KEY, emp INTEGER, day TEXT, shift TEXT, tin TEXT, tout TEXT, hours REAL, note TEXT, who TEXT, UNIQUE(emp, day, shift))`,
  `per(id INTEGER PRIMARY KEY, name TEXT, a TEXT, b TEXT, status TEXT DEFAULT 'draft', paid_at TEXT)`,
  `slip(per INTEGER, emp INTEGER, days REAL, hours REAL, base REAL, allow REAL, bonus REAL DEFAULT 0, tips REAL DEFAULT 0, adv REAL DEFAULT 0, pen REAL DEFAULT 0, note TEXT, PRIMARY KEY(per, emp))`,
  `xc(id INTEGER PRIMARY KEY, name TEXT UNIQUE, kind TEXT)`,
  `ex(id INTEGER PRIMARY KEY, cat INTEGER, title TEXT, amount REAL, day TEXT, status TEXT, method TEXT, vendor TEXT, inv_no TEXT, img INTEGER, note TEXT, who TEXT, at TEXT)`,
  `img(id INTEGER PRIMARY KEY, data TEXT, at TEXT)`,
  `usr(id INTEGER PRIMARY KEY, login TEXT UNIQUE, name TEXT, role TEXT, hash TEXT, off INTEGER DEFAULT 0, at TEXT)`,
  `sess(h TEXT PRIMARY KEY, uid INTEGER, role TEXT, name TEXT, sig TEXT, exp TEXT)`,
  `try(ip TEXT PRIMARY KEY, n INTEGER, at INTEGER)`,
  `sec(k TEXT PRIMARY KEY, v TEXT)`,
  `log(id INTEGER PRIMARY KEY, at TEXT, who TEXT, act TEXT, what TEXT)`,
  `sgrp(id TEXT PRIMARY KEY, name TEXT UNIQUE, color INTEGER, ord INTEGER)`,
];
const INDEX = ['inv_day ON inv(day)', 'line_inv ON line(inv)', 'inv_need ON inv(need) WHERE need=1', 'mv_day ON mv(day)', 'mv_ing ON mv(ing,day)', 'pl_po ON pl(po)', 'po_sup ON po(sup,day)', 'alloc_po ON alloc(po)'];
const COLS = { mv: ['pl INTEGER'], ing: ['cat TEXT', 'min REAL', 'off INTEGER'], line: ['ch0 TEXT'], dish: ['grp TEXT'] };
const GROUPS = [['O', 'Omakase', 0, 1], ['T', 'Takeaway', 1, 2], ['A', 'À la carte', 2, 3], ['U', 'Đồ uống', 3, 4]];
const XC = [['Mặt bằng', 'fixed'], ['Điện', 'variable'], ['Nước', 'variable'], ['Gas', 'variable'], ['Marketing', 'variable'], ['Sửa chữa', 'variable'], ['Bảo trì', 'fixed'], ['Khấu hao', 'fixed'], ['Phần mềm', 'fixed'], ['Khác', 'variable']];
const VERSION = '4';
let ready = false;
export async function init(db) {
  if (ready) return;
  try { if ((await db.prepare(`SELECT v FROM meta WHERE k='schema'`).first())?.v === VERSION) { ready = true; return; } } catch { /* cơ sở dữ liệu mới tinh */ }
  await db.batch([...TABLES.map(t => 'CREATE TABLE IF NOT EXISTS ' + t), ...INDEX.map(i => 'CREATE INDEX IF NOT EXISTS ' + i)].map(s => db.prepare(s)));
  const has = new Set((await db.prepare(Object.keys(COLS).map(t => `SELECT '${t}.'||name n FROM pragma_table_info('${t}')`).join(' UNION ALL ')).all()).results.map(r => r.n));
  for (const [t, cols] of Object.entries(COLS)) for (const c of cols) if (!has.has(`${t}.${c.split(' ')[0]}`)) await db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c}`).run().catch(e => { if (!/duplicate column/i.test(e.message)) throw e; });
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO xc(name,kind) SELECT ${J(0)},${J(1)} FROM json_each(?)`).bind(JSON.stringify(XC)),
    db.prepare(`INSERT OR IGNORE INTO sgrp SELECT ${J(0)},${J(1)},${J(2)},${J(3)} FROM json_each(?)`).bind(JSON.stringify(GROUPS)),
    db.prepare(`INSERT OR REPLACE INTO meta VALUES('schema',?)`).bind(VERSION),
  ]);
  ready = true;
  return 'new';
}
export const setMeta = (db, o) => db.prepare(`INSERT OR REPLACE INTO meta SELECT key,value FROM json_each(?)`).bind(JSON.stringify(o)).run();
export const getMeta = async db => Object.fromEntries((await db.prepare('SELECT k,v FROM meta').all()).results.map(r => [r.k, r.v]));
export const all = async (db, sql, ...b) => (await db.prepare(sql).bind(...b).all()).results;
export const one = (db, sql, ...b) => db.prepare(sql).bind(...b).first();

/* Nhóm món. Bốn nhóm gốc O, T, A, U tự xếp theo tên món và loại đơn (ch0). Món được chọn nhóm bằng tay thì luôn theo nhóm đó (ch). */
export const BASE = ['O', 'T', 'A', 'U'];
export const groups = db => all(db, 'SELECT id,name,color FROM sgrp ORDER BY ord,id');
export const groupNames = async db => ({ ...Object.fromEntries((await groups(db)).map(g => [g.id, g.name])), X: 'Chưa rõ món' });
export const manual = async db => new Map((await all(db, 'SELECT k,grp FROM dish WHERE grp IS NOT NULL')).map(r => [r.k, r.grp]));
export const PUTLINE = `INSERT INTO line(inv,k,name,unit,ch,qty,gross,net,ch0) SELECT ${[0, 1, 2, 3, 4, 5, 6, 7, 8].map(J).join(',')} FROM json_each(?)`;
/* L = [[k, tên, nhóm hoặc null]]; null là trả về tự xếp. */
export const setGroup = (db, L) => { const j = JSON.stringify(L); return [
  db.prepare(`INSERT INTO dish(k,name,grp) SELECT ${J(0)},${J(1)},${J(2)} FROM json_each(?) WHERE true ON CONFLICT(k) DO UPDATE SET grp=excluded.grp`).bind(j),
  db.prepare(`UPDATE line SET ch0=COALESCE(ch0,ch),ch=COALESCE((SELECT ${J(2)} FROM json_each(?1) WHERE ${J(0)}=line.k),ch0,ch) WHERE k IN (SELECT ${J(0)} FROM json_each(?1))`).bind(j)]; };
