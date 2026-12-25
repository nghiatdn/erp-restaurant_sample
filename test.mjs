import {Miniflare,Response as R} from 'miniflare';import {createHmac} from 'crypto';import assert from 'assert';import fs from 'fs';
const near=(a,b,m,t=1e-6)=>assert(Math.abs(a-b)<t,`${m}: ${a} vs ${b}`);
const vn=n=>new Date(Date.now()+7*36e5-n*864e5).toISOString().slice(0,10),T0=vn(0);
let inv=[],calls=0;const add=(id,ago,type,items,o={})=>inv.push({RefId:id,RefNo:id,RefDate:vn(ago)+'T19:00:00',OrderType:type,PaymentStatus:3,cust:false,L:items.map(([n,q,a,r,u])=>({ItemName:n,Quantity:q,Amount:a,TaxRate:r,UnitName:u||'Phần',RefDetailType:1})),TotalAmount:items.reduce((s,[,,a,r])=>s+a*(1+r/100),0),...o});
for(let d=0;d<10;d++){add('t'+d,d,2,[['Cá Hồi TakeAway 01',650,650000,5,'Gram']]);add('o'+d,d,1,[['Omakase 1000',2,2000000,8],['Món lạ',1,100000,8]])}
const start=vn(12);
const mf=new Miniflare({modules:true,script:fs.readFileSync('worker.js','utf8').replace(/const START = '[^']+'/,`const START = '${start}'`),port:+process.argv[2]||0,compatibilityDate:'2026-01-01',d1Databases:['DB'],bindings:{CUKCUK_APPID:'A',CUKCUK_DOMAIN:'m',CUKCUK_SECRET:'S',PAGE_PASSWORD:'chu-pass',KITCHEN_PASSWORD:'bep-pass'},
outboundService:async q=>{calls++;const u=new URL(q.url),J=o=>R.json(o);if(u.pathname.endsWith('/Login')){const{SignatureInfo:s,...p}=await q.json();return J(s===createHmac('sha256','S').update(JSON.stringify(p)).digest('hex')?{Success:true,Data:{AccessToken:'t',CompanyCode:'m'}}:{Success:false,ErrorType:4})}
if(u.pathname.endsWith('/paging')){const b=await q.json();return J({Success:true,Data:inv.filter(x=>x.cust===b.HaveCustomer).slice((b.Page-1)*100,b.Page*100).map(({L,cust,...x})=>x)})}return J({Success:true,Data:{SAInvoiceDetails:inv.find(x=>x.RefId===u.pathname.split('/').pop()).L}})}});
const mk=p=>async(path,b,h={})=>{const r=await mf.dispatchFetch('http://x'+path,{method:b?'POST':'GET',body:b?JSON.stringify(b):undefined,headers:{Authorization:'Basic '+Buffer.from('u:'+p).toString('base64'),'X-Miyako':'1',...h}});return{s:r.status,j:await r.json().catch(()=>null)}};
const chu=mk('chu-pass'),bep=mk('bep-pass');
assert.equal((await mk('')('/api/data')).s,401);assert.equal((await mk('sai')('/')).s,401);
const seed=JSON.parse(fs.readFileSync('du-lieu-miyako.json'));assert.equal((await bep('/api/seed',seed)).s,403);assert.equal((await chu('/api/seed',seed)).j.ok,41);assert.equal((await chu('/api/seed',seed)).s,400);
let r,n=0;do{const c=calls;r=(await chu('/api/sync',{})).j;assert(!r.loi,r.loi);assert(calls-c<43)}while(r.con_lai&&++n<20);
const K=async m=>(await chu('/api/stock'+(m?'?m='+m:''))).j;let k=await K();const it=(k,n)=>k.items.find(x=>x.name===n);const hoi=it(k,'Cá hồi');
assert.equal(hoi.stock,null);assert.equal(k.waiting,0);assert.deepEqual(k.unmapped.map(x=>x.n),['Món lạ']);
// Cost: doanh thu và cost giống cách tính cũ
const d=(await chu('/api/data')).j,row=d.rows.find(x=>x.d===T0&&x.n==='Cá Hồi TakeAway 01');near(row.p,539.27,'cost cá hồi');near(row.g,682500,'dt',1);
// Dùng mỗi ngày cá hồi: takeaway 650g/0.65=1kg + omakase
const om=seed.rec.filter(x=>x[0]==='Omakase 1000'&&x[1]==='Cá hồi').reduce((s,x)=>s+x[2],0)*2/.65,use=1+om;
near(hoi.avg,use,'TB 7 ngày');
// Đếm 5 ngày trước: 10kg nguyên + 1.3kg sơ chế (=2kg); nhập 5kg, hủy 0.5kg
await bep('/api/count',{day:vn(5),items:[{ing:hoi.id,whole:10,prep:1.3}]});assert.equal((await bep('/api/move',{type:'in',day:vn(3),ing:hoi.id,qty:5,price:400000,note:'x'})).s,200);await bep('/api/move',{type:'waste',day:vn(2),ing:hoi.id,qty:.5});
k=await K();near(it(k,'Cá hồi').stock,12+5-.5-5*use,'tồn');assert.equal(it(k,'Cá hồi').price,400000);
// Giá tăng 333k→400k: cost cá hồi tăng đúng phần chênh
near((await chu('/api/data')).j.rows.find(x=>x.d===T0&&x.n==='Cá Hồi TakeAway 01').p,539.27+.001/.65*67000,'cost theo giá mới');
// Đếm hôm qua thấy ít hơn 0.7kg
const exp=12+5-.5-4*use;await bep('/api/count',{day:vn(1),items:[{ing:hoi.id,whole:exp-.7,prep:0}]});const mth=vn(1).slice(0,7);k=await K(mth);const l=it(k,'Cá hồi').l;
near(l.gap,.7,'hụt');near(l.money,280000,'tiền',.01);const netu=4*use*.65;near(l.real,1-netu/(4*use+.7),'loss thực');
near(it(k,'Cá hồi').stock,exp-.7-use,'tồn sau đếm');
// Bếp không thấy tiền, không vào được doanh thu
const b=(await bep('/api/stock')).j;assert(!('price' in b.items[0])&&!('l' in b.items[0])&&b.moves.every(m=>!('price' in m)));for(const p of['/api/data','/api/recipes'])assert.equal((await bep(p)).s,404);assert.equal((await bep('/api/cost',{name:'x',cost:1})).s,403);assert.equal((await bep('/api/unmove',{id:1})).s,403);
assert.equal((await chu('/api/move',{type:'in',day:'2099-01-01',ing:1,qty:1})).s,400);assert.equal((await chu('/api/move',{type:'in',day:T0,ing:999,qty:1})).s,400);assert.equal((await chu('/api/move',{type:'in',day:T0,ing:1,qty:1},{'X-Miyako':''})).s,403);
await chu('/api/cost',{name:'Cá Hồi TakeAway 01',cost:700});near((await chu('/api/data')).j.rows.find(x=>x.d===T0&&x.n==='Cá Hồi TakeAway 01').p,700,'sửa cost');
await chu('/api/recipe',{name:'Món lạ',ing:hoi.id,net:.065});assert.equal((await K()).unmapped.length,0);
assert.equal((await chu('/api/ing',{name:'Cá hồi',unit:'kg',loss:0,price:1,grp:'A',lead:1,keep:1})).s,400);
console.log('TẤT CẢ ĐẠT');if(process.argv[2]){console.log(String(await mf.ready))}else await mf.dispose();
