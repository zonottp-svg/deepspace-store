// Shared handler: local file mode (no Supabase env) or Supabase mode (Vercel production).
const ICONS=require('./icons.js');const KHQR=require('./khqr');
const fs=require('fs'),path=require('path'),crypto=require('crypto'),url=require('url');
function createHandler(ROOT){
 const PUB=path.join(ROOT,'public'),DATA=path.join(ROOT,'data'),PRIV=path.join(ROOT,'private');
 const SB_URL=(process.env.SUPABASE_URL||'').replace(/\/$/,''),SB_KEY=process.env.SUPABASE_SERVICE_ROLE_KEY||'';
 const useSB=!!(SB_URL&&SB_KEY);
 const PASS=process.env.ADMIN_PASSCODE||(process.env.NODE_ENV==='production'||useSB?null:'dev-only-change-me');
 const SECRET=process.env.TOKEN_SECRET||(PASS?crypto.createHash('sha256').update('ds-'+PASS).digest('hex'):'');
 const hmac=s=>crypto.createHmac('sha256',SECRET).update(s).digest('hex');
 const adminToken=()=>{const e=Date.now()+8*3600e3;return e+'.'+hmac('admin.'+e)};
 const isAdmin=req=>{const t=req.headers['x-admin-token']||'';const[e,s]=t.split('.');return PASS&&e&&+e>Date.now()&&s===hmac('admin.'+e)};
 const dlToken=(code,phone,book,type)=>hmac([code,phone,book,type].join('|')).slice(0,32);
 const json=(res,c,o)=>{res.writeHead(c,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(o))};
 const body=req=>new Promise((r,j)=>{let b='',n=0;req.on('data',c=>{n+=c.length;if(n>30e6){req.destroy();j(new Error('too large'))}b+=c});req.on('end',()=>{try{r(b?JSON.parse(b):{})}catch{j(new Error('bad json'))}})});
 const normPhone=p=>String(p||'').replace(/[\s\-().]/g,'').replace(/^\+855/,'0');
 // Simple best-effort rate limit for the phone-only VIP check (per server
 // instance): max 15 checks per IP per 5 minutes, to slow phone enumeration.
 const clientIp=req=>String(req.headers['x-forwarded-for']||'').split(',')[0].trim()||(req.socket&&req.socket.remoteAddress)||'unknown';
 const vipCheckHits=new Map();
 const vipCheckRetryAfter=req=>{
  const ip=clientIp(req);
  const now=Date.now(),windowMs=5*60e3,max=15;
  const hits=(vipCheckHits.get(ip)||[]).filter(t=>now-t<windowMs);
  if(hits.length>=max){vipCheckHits.set(ip,hits);return Math.max(1,Math.ceil((windowMs-(now-hits[0]))/1000))}
  hits.push(now);vipCheckHits.set(ip,hits);
  if(vipCheckHits.size>5000)for(const[k,v]of vipCheckHits)if(!v.some(t=>now-t<windowMs))vipCheckHits.delete(k);
  return 0;
 };
 const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.jpg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.webmanifest':'application/manifest+json'};
 // ---- storage adapters ----
 const loadLocal=(f,d)=>{try{return JSON.parse(fs.readFileSync(path.join(DATA,f),'utf8'))}catch{return d}};
 const saveLocal=(f,v)=>{fs.mkdirSync(DATA,{recursive:true});const t=path.join(DATA,f+'.tmp');fs.writeFileSync(t,JSON.stringify(v,null,1));fs.renameSync(t,path.join(DATA,f))};
 async function sb(pathname,opts={}){const r=await fetch(SB_URL+pathname,{...opts,headers:{apikey:SB_KEY,Authorization:'Bearer '+SB_KEY,...(opts.headers||{})}});if(!r.ok)throw new Error('Supabase '+r.status+' '+(await r.text()).slice(0,200));return r}
 async function loadState(){
  if(!useSB)return{catalog:loadLocal('catalog.json',{settings:{},books:[]}),orders:loadLocal('orders.json',[])};
  const books=await(await sb('/rest/v1/books?select=data&order=id')).json();
  const orders=await(await sb('/rest/v1/orders?select=data&order=created_at.desc')).json();
  const settings=await(await sb('/rest/v1/settings?select=value&key=eq.main')).json();
  return{catalog:{settings:settings[0]?.value||{},books:books.map(r=>r.data)},orders:orders.map(r=>r.data)};
 }
 async function saveCatalog(catalog){
  if(!useSB)return saveLocal('catalog.json',catalog);
  await sb('/rest/v1/books?on_conflict=id',{method:'POST',headers:{'Content-Type':'application/json',Prefer:'resolution=merge-duplicates'},body:JSON.stringify(catalog.books.map(b=>({id:b.id,data:b})))});
  await sb('/rest/v1/settings?on_conflict=key',{method:'POST',headers:{'Content-Type':'application/json',Prefer:'resolution=merge-duplicates'},body:JSON.stringify([{key:'main',value:catalog.settings}])});
 }
 async function saveSettings(catalog){
  if(!useSB)return saveLocal('catalog.json',catalog);
  await sb('/rest/v1/settings?on_conflict=key',{method:'POST',headers:{'Content-Type':'application/json',Prefer:'resolution=merge-duplicates'},body:JSON.stringify([{key:'main',value:catalog.settings}])});
 }
 async function saveOrder(o){
  if(!useSB)return; // local: saveOrders below
  await sb('/rest/v1/orders?on_conflict=code',{method:'POST',headers:{'Content-Type':'application/json',Prefer:'resolution=merge-duplicates'},body:JSON.stringify([{code:o.code,phone:o.phone,status:o.status,total:o.total,data:o}])});
 }
 async function saveOrders(orders){if(!useSB)saveLocal('orders.json',orders)}
 async function deleteOrderRow(code){
  if(!useSB)return;
  await sb('/rest/v1/orders?code=eq.'+encodeURIComponent(code),{method:'DELETE',headers:{Prefer:'return=minimal'}});
 }
 async function deleteBookRow(id){
  if(!useSB)return; // local: saveCatalog rewrites the whole file
  await sb('/rest/v1/books?id=eq.'+encodeURIComponent(id),{method:'DELETE',headers:{Prefer:'return=minimal'}});
 }
 const BUCKET={pdf:'pdfs',audio:'audio',slip:'slips',cover:'covers'};
 async function deleteFile(kind,name){
  if(!name)return;
  if(!useSB){try{fs.unlinkSync(kind==='cover'?path.join(PUB,'covers',name):path.join(PRIV,BUCKET[kind],name))}catch{}return} // local covers live in public/covers (see putFile)
  await sb(`/storage/v1/object/${BUCKET[kind]}`,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({prefixes:[name]})});
 }
 async function putFile(kind,name,buf,ctype){
  if(!useSB){const dir=kind==='cover'?path.join(PUB,'covers'):path.join(PRIV,BUCKET[kind]);fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,name),buf);return}
  await sb(`/storage/v1/object/${BUCKET[kind]}/${encodeURIComponent(name)}`,{method:'POST',headers:{'Content-Type':ctype||'application/octet-stream','x-upsert':'true'},body:buf});
 }

 const IMG_EXT=['jpg','jpeg','png','webp'];
 // kind 'preview' = 3-min AUDIO preview (from 20% into the book); 'preview1'..'preview5' = sample-reading IMAGES (covers bucket).
 const previewNum=kind=>{const m=/^preview([1-5])$/.exec(kind||'');return m?+m[1]:0};
 const UPLOAD_EXT={pdf:['pdf'],audio:['mp3','m4a','wav'],preview:['wav','mp3'],cover:IMG_EXT,preview1:IMG_EXT,preview2:IMG_EXT,preview3:IMG_EXT,preview4:IMG_EXT,preview5:IMG_EXT};
 const uploadPath=(b,kind,ext)=>kind==='pdf'?b.id+'.pdf':kind==='audio'?b.id+'.'+ext:kind==='preview'?b.id+'-preview.'+ext:previewNum(kind)?b.id+'-preview'+previewNum(kind)+'.'+(ext==='jpeg'?'jpg':ext):b.id+'.'+(ext==='jpeg'?'jpg':ext);
 const uploadBucket=kind=>kind==='preview'?'audio':previewNum(kind)?'covers':BUCKET[kind];
 function applyUpload(b,kind,ext){
  const name=uploadPath(b,kind,ext);
  if(kind==='pdf'){b.pdfFile=name;b.importNeeded=false}
  if(kind==='audio'){b.audioFile=name;b.hasAudio=true}
  if(kind==='preview'){b.previewFile=name}
  if(kind==='cover'){b.cover=useSB?`${SB_URL}/storage/v1/object/public/covers/${name}`:'/covers/'+name}
  const pn=previewNum(kind);
  if(pn){if(pn===1)b.previewUrls=[]; // uploading a new set replaces the old one (fewer files = old extras dropped)
   b.previewUrls=b.previewUrls||[];
   b.previewUrls[pn-1]=(useSB?`${SB_URL}/storage/v1/object/public/covers/${name}`:'/covers/'+name)+'?v='+Date.now()} // cache-bust: same filename on replace
  return name;
 }
 const fileCands=name=>{const num=(name.match(/(\d+)/)||[])[1];const part=num&&+num<=22?1:2;
  return[name,`deepspace-pdfs-part${part}/pdfs/${name}`,`deepspace-audio-book01/audio/${name}`]};
 // range: number = first N bytes; {start,end} = inclusive byte slice.
 async function getFile(kind,name,range){
  if(!useSB){const f=path.join(PRIV,BUCKET[kind],name);if(!fs.existsSync(f))return null;const buf=fs.readFileSync(f);
   return!range?buf:typeof range==='number'?buf.subarray(0,range):buf.subarray(range.start,range.end+1)}
  const rangeHdr=!range?{}:{Range:typeof range==='number'?`bytes=0-${range-1}`:`bytes=${range.start}-${range.end}`};
  for(const c of fileCands(name)){const r=await fetch(`${SB_URL}/storage/v1/object/${BUCKET[kind]}/${c.split('/').map(encodeURIComponent).join('/')}`,{headers:{apikey:SB_KEY,Authorization:'Bearer '+SB_KEY,...rangeHdr}});if(r.ok)return Buffer.from(await r.arrayBuffer())}
  return null;
 }
 async function getFileSize(kind,name){
  if(!useSB){const f=path.join(PRIV,BUCKET[kind],name);return fs.existsSync(f)?fs.statSync(f).size:null}
  for(const c of fileCands(name)){try{const r=await fetch(`${SB_URL}/storage/v1/object/${BUCKET[kind]}/${c.split('/').map(encodeURIComponent).join('/')}`,{headers:{apikey:SB_KEY,Authorization:'Bearer '+SB_KEY,Range:'bytes=0-0'}});
   if(!r.ok)continue;const total=(r.headers.get('content-range')||'').split('/')[1];
   if(total&&+total>0)return+total;const len=+r.headers.get('content-length');if(len>1)return len}catch{}}
  return null;
 }
 // Telegram secrets live only in settings (Supabase settings table / local catalog file), server-side.
 const TG_BASE=(process.env.TELEGRAM_API_BASE||'https://api.telegram.org').replace(/\/$/,'');
 // Visitor analytics in settings.visits: per-day unique visitors are stored
 // ONLY as HMAC hashes of IP+User-Agent+date (Asia/Phnom_Penh) — never a raw
 // IP or UA. Hash lists for past days are pruned on the next visit (only the
 // counts remain), day entries older than 90 days are dropped, and the
 // all-time counters keep running. totalVisitors = sum of daily uniques
 // (a returning visitor counts once per day they visit).
 const phnomPenhDate=(now=new Date())=>{try{const p=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Phnom_Penh',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);const g=t=>p.find(x=>x.type===t).value;return g('year')+'-'+g('month')+'-'+g('day')}catch{return now.toISOString().slice(0,10)}};
 const visitSummary=st=>{const v=(st&&st.visits)||{},today=phnomPenhDate(),day=(v.days&&v.days[today])||{};
  return{date:today,todayVisitors:typeof day.unique==='number'?day.unique:(Array.isArray(day.visitors)?day.visitors.length:0),
   todayPageViews:day.pageViews||0,totalVisitors:v.totalVisitors||0,totalPageViews:v.totalPageViews||0}};
 let visitQueue=Promise.resolve(); // serialize visit writes within this instance
 const pubSettings=st=>{const{telegramBotToken,telegramChatId,visits,...rest}=st||{};return rest}; // hashes never go public
 const adminSettings=st=>({...pubSettings(st),telegramChatId:(st&&st.telegramChatId)||'',telegramTokenSet:!!(st&&st.telegramBotToken),promo25:!!(st&&st.promo25),promoActive:promoActive(st),bundlePreview:!!(st&&st.bundlePreview),bundleActive:bundleActive(st),analytics:visitSummary(st)});
 // Christmas promo: 25% off everything on 25 Dec (Asia/Phnom_Penh), or any day
 // while Admin turns settings.promo25 on (manual enable / testing). VIP discount
 // stacks AFTER the promo: total = subtotal -> -25% promo -> -VIP% .
 const PROMO_RATE=.25;
 const phnomPenhMonthDay=(now=new Date())=>{try{const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Phnom_Penh',month:'numeric',day:'numeric'}).formatToParts(now);return{month:+parts.find(x=>x.type==='month').value,day:+parts.find(x=>x.type==='day').value}}catch{return{month:now.getMonth()+1,day:now.getDate()}}};
 const promoActive=(st,now=new Date())=>!!(st&&st.promo25)||(()=>{const d=phnomPenhMonthDay(now);return d.month===12&&d.day===25})();
 const promoInfo=st=>({active:promoActive(st),rate:PROMO_RATE,name:'Christmas 25%',manual:!!(st&&st.promo25)});
 // New Year bundle: ONLY 2026-12-27..31 Asia/Phnom_Penh (or Admin bundlePreview
 // toggle for testing). Any 10 buyable books = $9.99 total for the 10 most
 // expensive; books beyond 10 pay normal price. One bundle per order.
 // VIP discount stacks AFTER bundle (and after Christmas promo if both on).
 const BUNDLE={books:10,price:9.99,name:'New Year Bundle 10 ក្បាល $9.99',from:'2026-12-27',to:'2026-12-31'};
 const bundleActive=(st,now=new Date())=>!!(st&&st.bundlePreview)||(()=>{const d=phnomPenhDate(now);return d>=BUNDLE.from&&d<=BUNDLE.to})();
 const bundleInfo=st=>({active:bundleActive(st),books:BUNDLE.books,price:BUNDLE.price,name:BUNDLE.name,from:BUNDLE.from,to:BUNDLE.to,preview:!!(st&&st.bundlePreview)});
 const bundleCalc=(st,items)=>{if(!bundleActive(st)||items.length<BUNDLE.books)return{discount:0,bundle:null};
  const sorted=[...items].sort((a,b)=>b.price-a.price),top=sorted.slice(0,BUNDLE.books),extra=sorted.slice(BUNDLE.books);
  const topSum=money(top.reduce((x,b)=>x+b.price,0)),discount=money(topSum-BUNDLE.price);
  if(discount<=0)return{discount:0,bundle:null};
  return{discount,bundle:{name:BUNDLE.name,books:BUNDLE.books,price:BUNDLE.price,discount,extraCount:extra.length,extraTotal:money(extra.reduce((x,b)=>x+b.price,0))}}};
 const money=n=>Math.round((+n+Number.EPSILON)*100)/100;
 // Two buy choices for voiced books: PDF only, or PDF + full audio.
 // Stored book.price is the PDF+audio price (page tier + $2 voice premium),
 // so PDF-only = price - $2. Unvoiced books are PDF only at book.price.
 const AUDIO_PREMIUM=2;
 const pdfPrice=b=>b.hasAudio?Math.max(money(b.price-AUDIO_PREMIUM),0.99):money(b.price);
 const variantPrice=(b,format)=>format==='audio'&&b.hasAudio?money(b.price):pdfPrice(b);
 const fmtLabel=f=>f==='audio'?'PDF + 🎧 សម្លេងពេញ':'PDF ទទេ (គ្មានសម្លេង)';
 async function sendTelegram(st,text){
  const token=st&&st.telegramBotToken,chat=st&&st.telegramChatId;
  if(!token||!chat)return{ok:false,configured:false,error:'Telegram មិនទាន់កំណត់ (token/chat ID)'};
  try{
   const r=await fetch(`${TG_BASE}/bot${token}/sendMessage`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:chat,text}),signal:AbortSignal.timeout(6000)});
   const d=await r.json().catch(()=>({}));
   if(!r.ok||d.ok===false)return{ok:false,configured:true,error:'Telegram: '+String(d.description||('HTTP '+r.status)).slice(0,160)};
   return{ok:true,configured:true};
  }catch{return{ok:false,configured:true,error:'Telegram ផ្ញើមិនបាន (network/timeout)'}} // never leak token/URL
 }
 function sendBuf(res,buf,ctype,downloadName){if(!buf)return json(res,404,{error:'file not imported yet'});const h={'Content-Type':ctype,'Content-Length':buf.length};if(downloadName)h['Content-Disposition']=`attachment; filename="${downloadName}"`;res.writeHead(200,h);res.end(buf)}
 return async function handler(req,res){
  let u=new url.URL(req.url,'http://x'),p=u.pathname;
  if(p.startsWith('/api/index')||p==='/api'){const q=u.searchParams.get('path')||'';p=q.startsWith('__static/')?'/'+q.slice(9):q.startsWith('book/')?'/'+q:'/api/'+q} // Vercel rewrite
  try{
   if(!PASS&&p.startsWith('/api/admin'))return json(res,500,{error:'ADMIN_PASSCODE env required'});
   const iconMatch=p.match(/^\/api\/icon-(192|512|180|maskable)\.jpg$/);
   if(iconMatch){const buf=Buffer.from(ICONS[iconMatch[1]],'base64');res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':buf.length,'Cache-Control':'public,max-age=604800'});return res.end(buf)}
   const isApi=p.startsWith('/api/')||/^\/book\//.test(p);
   let catalog,orders;
   if(isApi){({catalog,orders}=await loadState())}
   const vipRate=phone=>{const total=orders.filter(o=>o.status==='approved'&&normPhone(o.phone)===normPhone(phone)).reduce((s,o)=>s+o.total,0);return total>=50?{rate:.10,tier:'Gold',total}:total>=30?{rate:.05,tier:'Silver',total}:{rate:0,tier:null,total}};
   const RAW='https://raw.githubusercontent.com/zonottp-svg/deepspace-store/main/';
   const img=u=>{if(!u||u.startsWith('http'))return u;const m=u.match(/book-(\d+)(?:-(\d+))?/);const n=m?+m[1]:0;const part=u.startsWith('/covers/')||n<9||(n===9&&+(m[2]||0)<=3)?1:(n<29?2:3);return RAW+'deepspace-images-part'+part+'/public'+u};
   const CAT_SELF=new Set([1,3,6,10,11,12,13,14,18,19,21,22,24,28,29,35,39,43]);
   const bookCategory=b=>b.category||(+(String(b.id).match(/\d+/)||[0])[0]===8?'ជំនាញ & ការគ្រប់គ្រងគំនិត':CAT_SELF.has(+(String(b.id).match(/\d+/)||[0])[0])?'អភិវឌ្ឍខ្លួន':'អាជីវកម្ម & ហិរញ្ញវត្ថុ');
   const pubBook=b=>({...b,category:bookCategory(b),cover:img(b.cover),previews:((b.previewUrls&&b.previewUrls.filter(Boolean).length)?b.previewUrls.filter(Boolean):(b.previews||[])).map(u=>u&&u.startsWith('/covers/')?u:img(u)),previewUrls:undefined,pdfFile:undefined,audioFile:undefined,copiesSold:catalog.settings.showCopiesSold?b.copiesSold:undefined,previewFile:undefined,hidden:undefined,pdfReady:!!b.pdfFile&&!b.importNeeded,audioReady:!!(b.hasAudio&&b.audioFile),pdfPrice:pdfPrice(b),audioPrice:b.hasAudio?money(b.price):null,audioPremium:AUDIO_PREMIUM});
   // CATEGORIES are only defaults/suggestions for the Admin dropdown. Any custom
   // category string is accepted (trimmed, whitespace collapsed, max 60 chars),
   // e.g. ជីវិតប្រចាំថ្ងៃ — storefront chips/footer derive categories from books.
   const CATEGORIES=['អភិវឌ្ឍខ្លួន','អាជីវកម្ម & ហិរញ្ញវត្ថុ','ជំនាញ & ការគ្រប់គ្រងគំនិត','រឿងនិទាន','ភាសា','ប្រលោមលោក'];
   const cleanCategory=v=>{const c=String(v??'').trim().replace(/\s+/g,' ');return c&&c.length<=60?c:null};
   const optInt=(v,label)=>{if(v===null||v===undefined||v==='')return null;const n=Number(v);if(!Number.isInteger(n)||n<0||n>100000)throw new Error(label+' ត្រូវជាលេខចំនួនគត់ ០ ឬលើស');return n};
   const optPrice=(v,pages)=>{if(v===null||v===undefined||v==='')return pages>=50?2.99:pages>=40?2.49:1.99;const n=Number(v);if(!Number.isFinite(n)||n<0||n>100000)throw new Error('តម្លៃមិនត្រឹមត្រូវ');return Math.round(n*100)/100};

   // Link preview (Open Graph) for shared book links: /book/book-NN serves
   // og:/twitter: meta (title, description, cover) so Telegram/Facebook show
   // a rich card like the old store, then sends humans to the SPA detail
   // page /#/book/book-NN (meta refresh + JS). Known preview bots get the
   // meta only, no redirect, so they never follow into the hash app.
   const bookPageMatch=p.match(/^\/book\/([A-Za-z0-9_-]+)\/?$/);
   if(bookPageMatch){
    const escHtml=v=>String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    const proto=String(req.headers['x-forwarded-proto']||'https').split(',')[0].trim();
    const host=req.headers['x-forwarded-host']||req.headers.host||'deepspace-store.vercel.app';
    const origin=/^(localhost|127\.)/.test(host)?'http://'+host:proto+'://'+host;
    const b=catalog.books.find(x=>x.id===bookPageMatch[1]&&!x.hidden);
    const isBot=/bot|crawler|spider|facebookexternalhit|telegram|whatsapp|slack|discord|linkedin|twitter|preview|embed/i.test(req.headers['user-agent']||'');
    let title,desc,image,target,status=200;
    if(b){
     const pb=pubBook(b);
     title=b.title+' · បណ្ណាគារ លំហអារម្មណ៍';
     const meta=[b.author,b.pages?b.pages+' ទំព័រ':null,b.chapters?b.chapters+' ជំពូក':null,pb.audioReady?null:'$'+Number(b.price).toFixed(2),pb.audioReady?('PDF $'+pb.pdfPrice.toFixed(2)+' · PDF+🎧 $'+pb.audioPrice.toFixed(2)):'PDF ខ្មែរ'].filter(Boolean).join(' · ');
     const extra=b.description&&!/^សៀវភៅទី\d+\s*·/.test(b.description)?b.description+' ':'';
     desc=extra+meta+' — សាកអាន និងស្ដាប់សាកល្បងមុនទិញនៅបណ្ណាគារ លំហអារម្មណ៍។';
     image=pb.cover&&pb.cover.startsWith('http')?pb.cover:origin+(pb.cover||'/api/icon-512.jpg');
     target='/#/book/'+b.id;
    }else{
     status=404;title='បណ្ណាគារ លំហអារម្មណ៍ · Khmer E-Book Store';
     desc='សៀវភៅអេឡិចត្រូនិចខ្មែរ ផ្ទៀងផ្ទាត់រួច ទើបទាញយកបាន។';
     image=origin+'/api/icon-512.jpg';target='/#/';
    }
    const canonical=origin+'/book/'+bookPageMatch[1];
    const redirect=isBot?'':`<meta http-equiv="refresh" content="0;url=${target}"><script>location.replace(${JSON.stringify(target)})</script>`;
    const html=`<!DOCTYPE html><html lang="km"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
     +`<title>${escHtml(title)}</title><meta name="description" content="${escHtml(desc)}">`
     +`<link rel="canonical" href="${escHtml(canonical)}">`
     +`<meta property="og:type" content="book"><meta property="og:site_name" content="បណ្ណាគារ លំហអារម្មណ៍">`
     +`<meta property="og:title" content="${escHtml(title)}"><meta property="og:description" content="${escHtml(desc)}">`
     +`<meta property="og:url" content="${escHtml(canonical)}"><meta property="og:image" content="${escHtml(image)}">`
     +`<meta property="og:image:alt" content="${escHtml(b?b.title:title)}">`
     +`<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${escHtml(title)}">`
     +`<meta name="twitter:description" content="${escHtml(desc)}"><meta name="twitter:image" content="${escHtml(image)}">`
     +redirect+`</head><body><p><a href="${target}">${escHtml(title)}</a></p></body></html>`;
    res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'public,max-age=300'});
    return res.end(req.method==='HEAD'?'':html);
   }
   if(p==='/api/catalog')return json(res,200,{settings:{...pubSettings(catalog.settings),promo25:!!catalog.settings.promo25,promo:promoInfo(catalog.settings),bundle:bundleInfo(catalog.settings)},books:catalog.books.filter(b=>!b.hidden).map(pubBook)});
   if(p==='/api/visit'&&req.method==='POST'){
    const ua=String(req.headers['user-agent']||'').slice(0,300);
    await body(req).catch(()=>({})); // drain/ignore payload; page path is not stored
    if(/bot|crawler|spider|facebookexternalhit|telegram|whatsapp|slack|discord|linkedin|twitter|preview|embed|headless|lighthouse/i.test(ua))
     return json(res,200,{ok:true,counted:false}); // link-preview bots are not visitors
    const run=async()=>{
     const fresh=await loadState();catalog=fresh.catalog;orders=fresh.orders; // fresh settings, avoid clobbering concurrent admin saves
     const today=phnomPenhDate();
     const hash=hmac(['visit',today,clientIp(req),ua].join('|')); // raw IP/UA never stored or logged
     catalog.settings=catalog.settings||{};
     const v=catalog.settings.visits=(catalog.settings.visits&&typeof catalog.settings.visits==='object')?catalog.settings.visits:{days:{},totalVisitors:0,totalPageViews:0};
     v.days=(v.days&&typeof v.days==='object')?v.days:{};
     v.totalVisitors=+v.totalVisitors||0;v.totalPageViews=+v.totalPageViews||0;
     const cutoff=new Date(Date.parse(today+'T00:00:00Z')-90*86400e3).toISOString().slice(0,10);
     for(const d of Object.keys(v.days)){
      if(d<cutoff){delete v.days[d];continue}
      const e=v.days[d];
      if(d!==today&&e&&Array.isArray(e.visitors)){if(typeof e.unique!=='number')e.unique=e.visitors.length;delete e.visitors} // keep counts, drop old hashes
     }
     const day=v.days[today]=(v.days[today]&&typeof v.days[today]==='object')?v.days[today]:{visitors:[],unique:0,pageViews:0};
     day.visitors=Array.isArray(day.visitors)?day.visitors:[];
     if(typeof day.unique!=='number')day.unique=day.visitors.length;
     day.pageViews=+day.pageViews||0;
     if(!day.visitors.includes(hash)){day.visitors.push(hash);day.unique++;v.totalVisitors++}
     day.pageViews++;v.totalPageViews++;
     await saveSettings(catalog); // settings row only — books are not rewritten per visit
    };
    const task=visitQueue.then(run,run);visitQueue=task.catch(()=>{});
    await task;
    return json(res,200,{ok:true,counted:true}); // counts are Admin-only, not returned publicly
   }
   if(p==='/api/orders'&&req.method==='POST'){
    const d=await body(req);const name=String(d.name||'').trim(),phone=normPhone(d.phone);
    // items: [{id,format:'pdf'|'audio'}]; plain id strings (old clients) = audio if voiced, else pdf.
    const wanted=[];const seenKey=new Set();
    for(const raw of (Array.isArray(d.items)?d.items:[])){
      const id=typeof raw==='string'?raw:String((raw&&raw.id)||'');
      const b=catalog.books.find(x=>x.id===id);
      let format=raw&&typeof raw==='object'?String(raw.format||''):''; 
      if(format!=='pdf'&&format!=='audio')format=b&&b.hasAudio?'audio':'pdf';
      if(format==='audio'&&!(b&&b.hasAudio))format='pdf';
      const key=id+':'+format;if(!id||seenKey.has(key))continue;seenKey.add(key);
      wanted.push({book:b,format,price:b?variantPrice(b,format):0});
    }
    if(!name||phone.length<8||!wanted.length)return json(res,400,{error:'សូមបំពេញឈ្មោះ លេខទូរស័ព្ទ និងជ្រើសសៀវភៅ'});
    const items=wanted;
    if(items.some(x=>!x.book||x.book.hidden||x.book.preorder||x.book.importNeeded))return json(res,400,{error:'សៀវភៅខ្លះមិនទាន់លក់ (Pre-Order/import)'});
    if(!d.slip||!String(d.slip).startsWith('data:image/'))return json(res,400,{error:'សូមភ្ជាប់រូប slip'});
    const subtotal=money(items.reduce((s,x)=>s+x.price,0)),vip=vipRate(phone);
    const {discount:bundleDiscount,bundle}=bundleCalc(catalog.settings,items);
    const afterBundle=money(subtotal-bundleDiscount);
    const promo=promoInfo(catalog.settings);
    const promoDiscount=promo.active?money(afterBundle*PROMO_RATE):0;
    const afterPromo=money(afterBundle-promoDiscount);
    const discount=money(afterPromo*vip.rate); // VIP stacks after promo
    const code='DS'+crypto.randomBytes(4).toString('hex').toUpperCase();
    const ext=d.slip.includes('png')?'png':'jpg';
    await putFile('slip',code+'.'+ext,Buffer.from(d.slip.split(',')[1],'base64'),'image/'+(ext==='png'?'png':'jpeg'));
    const order={code,name,phone,items:items.map(x=>({id:x.book.id,title:x.book.title,format:x.format,price:x.price,...(promo.active?{promoPrice:money(x.price*(1-PROMO_RATE))}:{})})),subtotal,bundle,bundleDiscount,afterBundle,promo:promo.active?{name:promo.name,rate:PROMO_RATE,discount:promoDiscount}:null,promoDiscount,afterPromo,discount,vipTier:vip.tier,total:money(afterPromo-discount),status:'pending',slip:code+'.'+ext,createdAt:new Date().toISOString(),counted:false};
    orders.unshift(order);await saveOrder(order);await saveOrders(orders);
    await sendTelegram(catalog.settings,'🛒 កម្ម៉ង់ថ្មី!\nកូដ៖ '+order.code+'\n'+order.items.map(i=>'📖 '+i.title+' ('+fmtLabel(i.format)+') — $'+i.price.toFixed(2)).join('\n')+'\nតម្លៃដើម៖ $'+subtotal.toFixed(2)+(bundleDiscount?'\n🎆 New Year Bundle ១០ ក្បាល $9.99៖ -$'+bundleDiscount.toFixed(2):'')+(promoDiscount?'\n🎄 Christmas 25%៖ -$'+promoDiscount.toFixed(2):'')+(discount?'\n👑 VIP '+vip.tier+'៖ -$'+discount.toFixed(2):'')+'\nសរុប៖ $'+order.total.toFixed(2)+'\n👤 '+order.name+'\n📱 '+order.phone+'\n⏳ រង់ចាំពិនិត្យ slip ក្នុង Admin'); // best-effort: failure never blocks the order
    return json(res,201,{code,subtotal,bundle,bundleDiscount,afterBundle,promo:order.promo,promoDiscount,afterPromo,discount,vipTier:vip.tier,total:order.total});
   }
   if(p==='/api/orders/lookup'&&req.method==='POST'){
    const d=await body(req),o=orders.find(x=>x.code===String(d.code||'').trim().toUpperCase()&&normPhone(x.phone)===normPhone(d.phone));
    if(!o)return json(res,404,{error:'រកមិនឃើញ — ពិនិត្យលេខកូដ និងទូរស័ព្ទ'});
    const linkSeen=new Set();
    const links=o.status==='approved'?o.items.flatMap(it=>{const b=catalog.books.find(x=>x.id===it.id);const L=[];
      const add=(type,title)=>{const k=it.id+':'+type;if(linkSeen.has(k))return;linkSeen.add(k);
        L.push({bookId:it.id,title,type,format:it.format||null,url:`/api/download/${it.id}?type=${type}&code=${o.code}&phone=${encodeURIComponent(o.phone)}&token=${dlToken(o.code,o.phone,it.id,type)}`})};
      add('pdf',it.title);
      // Audio only when the buyer chose PDF+audio. Legacy orders (no format) paid the full voiced price.
      if(b&&b.hasAudio&&(it.format==='audio'||!it.format))add('audio',it.title+' 🎧');
      return L}):[];
    return json(res,200,{order:{code:o.code,status:o.status,subtotal:o.subtotal,bundle:o.bundle||null,bundleDiscount:o.bundleDiscount||0,afterBundle:o.afterBundle,promo:o.promo||null,promoDiscount:o.promoDiscount||0,afterPromo:o.afterPromo,discount:o.discount||0,vipTier:o.vipTier||null,total:o.total,items:o.items,downloads:o.downloads||[],lastDownloadAt:o.lastDownloadAt||null,createdAt:o.createdAt},links,vip:vipRate(o.phone)});
   }
   if(p==='/api/vip/check'&&req.method==='POST'){
    const retry=vipCheckRetryAfter(req);
    if(retry){res.setHeader('Retry-After',String(retry));return json(res,429,{error:'ពិនិត្យញឹកពេក សូមរង់ចាំបន្តិច រួចសាកម្តងទៀត'})}
    const d=await body(req),phone=normPhone(d.phone);
    if(!/^\+?\d{8,15}$/.test(phone))return json(res,400,{error:'សូមដាក់លេខទូរស័ព្ទឱ្យបានត្រឹមត្រូវ'});
    const vip=vipRate(phone),approvedTotal=money(vip.total);
    const nextTier=vip.tier==='Gold'?null:vip.tier==='Silver'?'Gold':'Silver';
    const target=nextTier==='Gold'?50:nextTier==='Silver'?30:null;
    // Tier summary only — no order codes, items, names or download links.
    return json(res,200,{tier:vip.tier,approvedTotal,discountRate:vip.rate,nextTier,nextTierRemaining:target?money(Math.max(0,target-approvedTotal)):0});
   }
   if(p.startsWith('/api/download/')){
    const id=p.split('/')[3],type=u.searchParams.get('type')||'pdf',code=u.searchParams.get('code'),phone=u.searchParams.get('phone'),token=u.searchParams.get('token');
    const o=orders.find(x=>x.code===code&&normPhone(x.phone)===normPhone(phone)&&x.status==='approved'&&x.items.some(i=>i.id===id&&(type!=='audio'||i.format==='audio'||!i.format)));
    if(!o||token!==dlToken(code,o.phone,id,type))return json(res,403,{error:'មិនទាន់អនុម័ត ឬ token មិនត្រឹមត្រូវ'});
    const b=catalog.books.find(x=>x.id===id);if(!b)return json(res,404,{error:'no book'});
    const buf=await getFile(type==='audio'?'audio':'pdf',type==='audio'?b.audioFile:b.pdfFile);
    if(!buf)return json(res,404,{error:'file not imported yet'});
    // Download tracking (since 2026-12-29): record that this buyer actually
    // fetched the file, so Admin can see downloaded vs not-yet per order.
    // via=reader = opened in the flip reader; otherwise a file download.
    try{
      const mode=u.searchParams.get('via')==='reader'?'read':'download';
      const now=new Date().toISOString();
      o.downloads=Array.isArray(o.downloads)?o.downloads:[];
      let rec=o.downloads.find(d=>d.bookId===id&&d.type===type);
      if(!rec){rec={bookId:id,title:b.title,type,count:0,downloadCount:0,readCount:0,firstAt:now,lastAt:now};o.downloads.push(rec)}
      rec.count=(rec.count||0)+1;
      if(mode==='read')rec.readCount=(rec.readCount||0)+1;else rec.downloadCount=(rec.downloadCount||0)+1;
      rec.lastAt=now;if(!rec.firstAt)rec.firstAt=now;
      o.lastDownloadAt=now;
      await saveOrder(o);await saveOrders(orders);
    }catch(e){/* tracking must never block the buyer's download */}
    const fn=type==='audio'?b.audioFile:b.pdfFile;return sendBuf(res,buf,type==='audio'?(fn.endsWith('.wav')?'audio/wav':fn.endsWith('.m4a')?'audio/mp4':'audio/mpeg'):'application/pdf',fn||id+'.pdf');
   }
   if(p==='/api/khqr'){return sendBuf(res,Buffer.from(KHQR,'base64'),'image/jpeg')}
   if(p.startsWith('/api/audio-preview/')){
    const b=catalog.books.find(x=>x.id===p.split('/')[3]);if(!b||b.hidden||!b.audioFile)return json(res,404,{error:'no audio'});
    // Auto-generated 3-min preview first (wav from Admin upload; older 1-min previews
    // stay until the audio is re-uploaded), byte-sliced full file only as fallback.
    for(const name of [b.previewFile,b.id+'-preview.wav',b.id+'-preview.mp3'].filter(Boolean)){
      const buf=await getFile('audio',name);if(buf)return sendBuf(res,buf,name.endsWith('.wav')?'audio/wav':'audio/mpeg');
    }
    // Fallback: approx 3 minutes from 20% into the file (important middle section).
    // ~64kbps narration => 180s ≈ 1.44MB; exact length varies with the file's bitrate.
    const size=await getFileSize('audio',b.audioFile);
    if(size){const start=Math.floor(size*0.20);
     return sendBuf(res,await getFile('audio',b.audioFile,{start,end:Math.min(size-1,start+1440000-1)}),'audio/mpeg')}
    return sendBuf(res,await getFile('audio',b.audioFile,1440000),'audio/mpeg');
   }
   if(p==='/api/admin/login'&&req.method==='POST'){const d=await body(req);if(!PASS||d.passcode!==PASS)return json(res,401,{error:'passcode មិនត្រឹមត្រូវ'});return json(res,200,{token:adminToken()})}
   if(p.startsWith('/api/admin/')){
    if(!isAdmin(req))return json(res,401,{error:'admin login required'});
    if(p==='/api/admin/orders')return json(res,200,{orders,books:catalog.books,settings:adminSettings(catalog.settings)});
    if(p.startsWith('/api/admin/slip/')){const o=orders.find(x=>x.code===p.split('/')[4]);if(!o)return json(res,404,{});return sendBuf(res,await getFile('slip',o.slip),o.slip.endsWith('.png')?'image/png':'image/jpeg')}
    if(p==='/api/admin/order-status'&&req.method==='POST'){const d=await body(req),o=orders.find(x=>x.code===d.code);if(!o)return json(res,404,{});o.status=d.status;
      if(d.status==='approved'&&!o.counted){o.counted=true;o.items.forEach(it=>{const b=catalog.books.find(x=>x.id===it.id);if(b)b.copiesSold=(b.copiesSold||0)+1});await saveCatalog(catalog)}
      await saveOrder(o);await saveOrders(orders);return json(res,200,{ok:true})}
    if(p==='/api/admin/order-delete'&&req.method==='POST'){const d=await body(req),code=String(d.code||'').trim().toUpperCase();
      const i=orders.findIndex(x=>x.code===code);if(i<0)return json(res,404,{error:'រកមិនឃើញកម្ម៉ង់ '+code});
      const o=orders[i];
      await deleteOrderRow(o.code);
      orders.splice(i,1);await saveOrders(orders);
      if(o.counted){o.items.forEach(it=>{const b=catalog.books.find(x=>x.id===it.id);if(b)b.copiesSold=Math.max(0,(b.copiesSold||0)-1)});await saveCatalog(catalog)}
      try{await deleteFile('slip',o.slip)}catch{} // slip cleanup is best-effort
      return json(res,200,{ok:true,code:o.code})}
    if(p==='/api/admin/settings'&&req.method==='POST'){const d=await body(req);
      if('showCopiesSold' in d)catalog.settings.showCopiesSold=!!d.showCopiesSold;
      if('promo25' in d)catalog.settings.promo25=!!d.promo25;
      if('bundlePreview' in d)catalog.settings.bundlePreview=!!d.bundlePreview; // New Year bundle test toggle (auto 27-31 Dec 2026) // manual Christmas promo (auto on 25 Dec regardless)
      if('telegramChatId' in d){const chat=String(d.telegramChatId||'').trim();
        if(chat&&!/^-?\d+$/.test(chat)&&!/^@[A-Za-z0-9_]{4,}$/.test(chat))return json(res,400,{error:'Telegram Chat ID មិនត្រឹមត្រូវ (ឧ. 123456789 ឬ -1001234567890)'});
        catalog.settings.telegramChatId=chat}
      if(d.telegramBotTokenClear)catalog.settings.telegramBotToken='';
      else if(typeof d.telegramBotToken==='string'&&d.telegramBotToken.trim()){const tok=d.telegramBotToken.replace(/\s+/g,'');
        if(!/^\d+:[A-Za-z0-9_-]{20,}$/.test(tok))return json(res,400,{error:'Telegram Bot Token មិនត្រឹមត្រូវ (ទម្រង់ 123456:ABC... ពី @BotFather)'});
        catalog.settings.telegramBotToken=tok} // blank = keep existing token
      await saveCatalog(catalog);return json(res,200,{ok:true,settings:adminSettings(catalog.settings)})}
    if(p==='/api/admin/telegram-test'&&req.method==='POST'){
      const r=await sendTelegram(catalog.settings,'✅ សាកល្បងពីបណ្ណាគារ លំហអារម្មណ៍ — Telegram notification ដំណើរការហើយ! ពេលមានកម្ម៉ង់ថ្មី សារនឹងមកទីនេះ។');
      if(!r.ok)return json(res,r.configured?502:400,{error:r.error});
      return json(res,200,{ok:true})}
    if(p==='/api/admin/books-create'&&req.method==='POST'){const d=await body(req);
      const title=String(d.title||'').trim();
      if(!title)return json(res,400,{error:'សូមបំពេញចំណងជើងសៀវភៅ'});
      const category=cleanCategory(d.category);
      if(d.category!==undefined&&String(d.category).trim()&&!category)
        return json(res,400,{error:'ប្រភេទសៀវភៅមិនត្រឹមត្រូវ (មិនលើស ៦០ តួ)'});
      const bookCategoryValue=category||CATEGORIES[0];
      let pages,chapters,price;
      try{pages=optInt(d.pages,'ចំនួនទំព័រ');chapters=optInt(d.chapters,'ចំនួនជំពូក');price=optPrice(d.price,pages)}
      catch(e){return json(res,400,{error:e.message})}
      const num=catalog.books.reduce((m,b)=>Math.max(m,+b.num||0,+(String(b.id).match(/\d+/)||[0])[0]||0),0)+1;
      const id='book-'+String(num).padStart(2,'0');
      const book={id,num,title,
        author:String(d.author||'').trim()||'Deep Space - លំហអារម្មណ៍',
        pages,chapters,price,category:bookCategoryValue,
        cover:null,previews:[],previewUrls:[],preorder:false,hasAudio:false,audioFile:null,pdfFile:null,
        importNeeded:true,hidden:false,copiesSold:0,
        description:String(d.description||'').trim()||'PDF ត្រូវនាំចូល (import-needed) មុនលក់'};
      catalog.books.push(book);
      await saveCatalog(catalog);
      return json(res,201,{ok:true,book:pubBook(book)})}
    if(p==='/api/admin/book-visibility'&&req.method==='POST'){const d=await body(req);
      const b=catalog.books.find(x=>x.id===d.id);if(!b)return json(res,404,{error:'រកមិនឃើញសៀវភៅ'});
      b.hidden=!!d.hidden;await saveCatalog(catalog);
      return json(res,200,{ok:true,id:b.id,hidden:b.hidden})}
    if(p==='/api/admin/book-delete'&&req.method==='POST'){const d=await body(req);
      const i=catalog.books.findIndex(x=>x.id===d.id);if(i<0)return json(res,404,{error:'រកមិនឃើញសៀវភៅ'});
      const b=catalog.books[i];
      await deleteBookRow(b.id); // Supabase row first: saveCatalog only upserts, it cannot remove
      catalog.books.splice(i,1);await saveCatalog(catalog);
      // Best-effort file cleanup; order history (titles/prices) is kept untouched.
      const coverName=u=>{const m=String(u||'').match(/\/covers\/([^?]+)/);return m?decodeURIComponent(m[1]):null};
      for(const[kind,name]of[['pdf',b.pdfFile],['audio',b.audioFile],['audio',b.previewFile],
        ['cover',coverName(b.cover)],...(b.previewUrls||[]).map(u=>['cover',coverName(u)])]){
        if(name)try{await deleteFile(kind,name)}catch{}}
      return json(res,200,{ok:true,id:b.id,title:b.title})}
    if(p==='/api/admin/book-audio-remove'&&req.method==='POST'){const d=await body(req);
      const b=catalog.books.find(x=>x.id===d.id);if(!b)return json(res,404,{error:'រកមិនឃើញសៀវភៅ'});
      for(const name of [b.audioFile,b.previewFile]){if(name)try{await deleteFile('audio',name)}catch{}}
      b.hasAudio=false;b.audioFile=null;b.previewFile=null;await saveCatalog(catalog);
      return json(res,200,{ok:true,id:b.id,hasAudio:false})}
    if(p==='/api/admin/sign-upload'&&req.method==='POST'){const d=await body(req);
      const kind=String(d.kind||''),ext=String(d.ext||'').toLowerCase().replace(/^\./,'');
      const b=catalog.books.find(x=>x.id===d.id);
      if(!b)return json(res,404,{error:'រកមិនឃើញសៀវភៅ'});
      if(!UPLOAD_EXT[kind]||!UPLOAD_EXT[kind].includes(ext))return json(res,400,{error:'ប្រភេទឯកសារមិនត្រឹមត្រូវ'});
      const name=uploadPath(b,kind,ext),bucket=uploadBucket(kind);
      if(!useSB)return json(res,200,{mode:'local',kind,id:b.id,ext,bucket,path:name}); // small base64 fallback locally
      const r=await sb(`/storage/v1/object/upload/sign/${bucket}/${name.split('/').map(encodeURIComponent).join('/')}`,{method:'POST',headers:{'Content-Type':'application/json','x-upsert':'true'},body:'{}'});
      const signed=await r.json().catch(()=>({}));
      if(!signed.url)return json(res,502,{error:'Supabase signed upload failed'});
      return json(res,200,{mode:'supabase',kind,id:b.id,ext,bucket,path:name,token:signed.token||null,uploadUrl:signed.url.startsWith('http')?signed.url:SB_URL+(signed.url.startsWith('/storage/v1/')?signed.url:'/storage/v1'+(signed.url.startsWith('/')?signed.url:'/'+signed.url))})}
    if(p==='/api/admin/register-upload'&&req.method==='POST'){const d=await body(req);
      const kind=String(d.kind||''),ext=String(d.ext||'').toLowerCase().replace(/^\./,'');
      const b=catalog.books.find(x=>x.id===d.id);
      if(!b)return json(res,404,{error:'រកមិនឃើញសៀវភៅ'});
      if(!UPLOAD_EXT[kind]||!UPLOAD_EXT[kind].includes(ext))return json(res,400,{error:'ប្រភេទឯកសារមិនត្រឹមត្រូវ'});
      if(!useSB)return json(res,400,{error:'local mode: use base64 upload'});
      const name=uploadPath(b,kind,ext);
      if(d.path&&d.path!==name)return json(res,400,{error:'upload path mismatch'});
      applyUpload(b,kind,ext);
      await saveCatalog(catalog);return json(res,200,{ok:true,kind,id:b.id,path:name,book:pubBook(b)})}
    if(p.startsWith('/api/admin/books/')&&req.method==='POST'){const b=catalog.books.find(x=>x.id===p.split('/')[4]);if(!b)return json(res,404,{});const d=await body(req);
      if('category' in d){const c=cleanCategory(d.category);if(!c)return json(res,400,{error:'ប្រភេទសៀវភៅមិនត្រឹមត្រូវ'});b.category=c}
      ['title','author','price','pages','chapters','preorder','hasAudio','importNeeded','hidden'].forEach(k=>{if(k in d)b[k]=d[k]});
      if('description' in d)b.description=String(d.description||'').trim();
      if(d.upload&&d.upload.data){const kind=d.upload.kind,buf=Buffer.from(d.upload.data.split(',')[1],'base64');
        // Legacy/local small-file fallback only; production uses signed direct upload.
        if(kind==='pdf'){await putFile('pdf',applyUpload(b,kind,'pdf'),buf,'application/pdf')}
        if(kind==='audio'){await putFile('audio',applyUpload(b,kind,'mp3'),buf,'audio/mpeg')}
        if(kind==='preview'){const ext=/^data:audio\/(mpeg|mp3)/.test(d.upload.data)?'mp3':'wav';await putFile('audio',applyUpload(b,kind,ext),buf,ext==='wav'?'audio/wav':'audio/mpeg')}
        if(kind==='cover'){await putFile('cover',applyUpload(b,kind,'jpg'),buf,'image/jpeg')}
        if(previewNum(kind)){const ext=/^data:image\/png/.test(d.upload.data)?'png':/^data:image\/webp/.test(d.upload.data)?'webp':'jpg';await putFile('cover',applyUpload(b,kind,ext),buf,'image/'+(ext==='jpg'?'jpeg':ext))}}
      await saveCatalog(catalog);return json(res,200,{ok:true,book:pubBook(b)})}
   }
   if(isApi)return json(res,404,{error:'not found'});
   // SPA static (local + Vercel function fallback incl. uploaded image part folders)
   let file=path.join(PUB,p==='/'?'index.html':p);
   if(!file.startsWith(PUB)||!fs.existsSync(file)||fs.statSync(file).isDirectory()){
     file=fs.existsSync(path.join(PUB,'index.html'))?path.join(PUB,'index.html'):path.join(ROOT,'index.html');
     for(const part of ['deepspace-images-part1','deepspace-images-part2','deepspace-images-part3']){
       const alt=path.join(ROOT,part,'public',p);
       if(alt.startsWith(path.join(ROOT,part))&&fs.existsSync(alt)&&!fs.statSync(alt).isDirectory()){file=alt;break}
     }
   }
   const buf=fs.readFileSync(file);res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Content-Length':buf.length});res.end(buf);
  }catch(e){json(res,500,{error:e.message})}
 };
}
module.exports={createHandler};
