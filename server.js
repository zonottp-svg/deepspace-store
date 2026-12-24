// Deep Space bookstore — Node built-ins only. Storage abstraction: JSON files + private/ dir.
// Production migration: replace load/save with Postgres/Supabase and private/ with S3/R2 (see README).
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),url=require('url');
const ROOT=__dirname, PUB=path.join(ROOT,'public'), DATA=path.join(ROOT,'data'), PRIV=path.join(ROOT,'private');
const PORT=process.env.PORT||3000;
const PASS=process.env.ADMIN_PASSCODE||(process.env.NODE_ENV==='production'?null:'dev-only-change-me');
if(!PASS){console.error('ADMIN_PASSCODE env required in production');process.exit(1)}
const SECRET=process.env.TOKEN_SECRET||crypto.createHash('sha256').update('ds-'+PASS).digest('hex');
const load=(f,d)=>{try{return JSON.parse(fs.readFileSync(path.join(DATA,f),'utf8'))}catch{return d}};
const save=(f,v)=>{fs.mkdirSync(DATA,{recursive:true});const t=path.join(DATA,f+'.tmp');fs.writeFileSync(t,JSON.stringify(v,null,1));fs.renameSync(t,path.join(DATA,f))};
let catalog=load('catalog.json',{settings:{},books:[]}), orders=load('orders.json',[]);
const hmac=s=>crypto.createHmac('sha256',SECRET).update(s).digest('hex');
const adminToken=()=>{const e=Date.now()+8*3600e3;return e+'.'+hmac('admin.'+e)};
const isAdmin=req=>{const t=req.headers['x-admin-token']||'';const[e,s]=t.split('.');return e&&+e>Date.now()&&s===hmac('admin.'+e)};
const dlToken=(code,phone,book,type)=>hmac([code,phone,book,type].join('|')).slice(0,32);
const json=(res,c,o)=>{res.writeHead(c,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(o))};
const body=req=>new Promise((r,j)=>{let b='',n=0;req.on('data',c=>{n+=c.length;if(n>30e6){req.destroy();j(new Error('too large'))}b+=c});req.on('end',()=>{try{r(b?JSON.parse(b):{})}catch{j(new Error('bad json'))}})});
const normPhone=p=>String(p||'').replace(/[\s-]/g,'').replace(/^\+855/,'0');
const vipRate=phone=>{const total=orders.filter(o=>o.status==='approved'&&normPhone(o.phone)===normPhone(phone)).reduce((s,o)=>s+o.total,0);return total>=50?{rate:.10,tier:'Gold',total}:total>=30?{rate:.05,tier:'Silver',total}:{rate:0,tier:null,total}};
const pubBook=b=>({...b,pdfFile:undefined,audioFile:undefined,copiesSold:catalog.settings.showCopiesSold?b.copiesSold:undefined,pdfReady:!!(b.pdfFile&&fs.existsSync(path.join(PRIV,'pdfs',b.pdfFile))),audioReady:!!(b.audioFile&&fs.existsSync(path.join(PRIV,'audio',b.audioFile)))});
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.jpg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon'};
function serveFile(res,file,downloadName,rangeCap){
 if(!fs.existsSync(file))return json(res,404,{error:'file not imported yet'});
 const st=fs.statSync(file);let start=0,end=st.size-1;
 const h={'Content-Type':file.endsWith('.pdf')?'application/pdf':file.endsWith('.mp3')?'audio/mpeg':'application/octet-stream','Accept-Ranges':'bytes'};
 if(downloadName)h['Content-Disposition']=`attachment; filename="${downloadName}"`;
 res.writeHead(200,{...h,'Content-Length':end-start+1});fs.createReadStream(file,{start,end}).pipe(res);
}
const server=http.createServer(async(req,res)=>{
 const u=new url.URL(req.url,'http://x'),p=u.pathname;
 try{
  if(p==='/api/catalog')return json(res,200,{settings:catalog.settings,books:catalog.books.map(pubBook)});
  if(p==='/api/orders'&&req.method==='POST'){
   const d=await body(req);const name=String(d.name||'').trim(),phone=normPhone(d.phone),ids=[...new Set(d.items||[])];
   if(!name||phone.length<8||!ids.length)return json(res,400,{error:'សូមបំពេញឈ្មោះ លេខទូរស័ព្ទ និងជ្រើសសៀវភៅ'});
   const items=ids.map(id=>catalog.books.find(b=>b.id===id));
   if(items.some(b=>!b||b.preorder||b.importNeeded))return json(res,400,{error:'សៀវភៅខ្លះមិនទាន់លក់ (Pre-Order/import)'});
   if(!d.slip||!String(d.slip).startsWith('data:image/'))return json(res,400,{error:'សូមភ្ជាប់រូប slip'});
   const subtotal=+items.reduce((s,b)=>s+b.price,0).toFixed(2),vip=vipRate(phone),discount=+(subtotal*vip.rate).toFixed(2);
   const code='DS'+crypto.randomBytes(4).toString('hex').toUpperCase();
   const ext=d.slip.includes('png')?'png':'jpg';fs.mkdirSync(path.join(PRIV,'slips'),{recursive:true});
   fs.writeFileSync(path.join(PRIV,'slips',code+'.'+ext),Buffer.from(d.slip.split(',')[1],'base64'));
   const order={code,name,phone,items:items.map(b=>({id:b.id,title:b.title,price:b.price})),subtotal,discount,vipTier:vip.tier,total:+(subtotal-discount).toFixed(2),status:'pending',slip:code+'.'+ext,createdAt:new Date().toISOString(),counted:false};
   orders.unshift(order);save('orders.json',orders);return json(res,201,{code,total:order.total,discount,vipTier:vip.tier});
  }
  if(p==='/api/orders/lookup'&&req.method==='POST'){
   const d=await body(req),o=orders.find(x=>x.code===String(d.code||'').trim().toUpperCase()&&normPhone(x.phone)===normPhone(d.phone));
   if(!o)return json(res,404,{error:'រកមិនឃើញ — ពិនិត្យលេខកូដ និងទូរស័ព្ទ'});
   const links=o.status==='approved'?o.items.flatMap(it=>{const b=catalog.books.find(x=>x.id===it.id);const L=[{bookId:it.id,title:it.title,type:'pdf',url:`/api/download/${it.id}?type=pdf&code=${o.code}&phone=${encodeURIComponent(o.phone)}&token=${dlToken(o.code,o.phone,it.id,'pdf')}`}];if(b&&b.hasAudio)L.push({bookId:it.id,title:it.title+' 🎧',type:'audio',url:`/api/download/${it.id}?type=audio&code=${o.code}&phone=${encodeURIComponent(o.phone)}&token=${dlToken(o.code,o.phone,it.id,'audio')}`});return L}):[];
   return json(res,200,{order:{code:o.code,status:o.status,total:o.total,items:o.items,createdAt:o.createdAt},links,vip:vipRate(o.phone)});
  }
  if(p.startsWith('/api/download/')){
   const id=p.split('/')[3],type=u.searchParams.get('type')||'pdf',code=u.searchParams.get('code'),phone=u.searchParams.get('phone'),token=u.searchParams.get('token');
   const o=orders.find(x=>x.code===code&&normPhone(x.phone)===normPhone(phone)&&x.status==='approved'&&x.items.some(i=>i.id===id));
   if(!o||token!==dlToken(code,o.phone,id,type))return json(res,403,{error:'មិនទាន់អនុម័ត ឬ token មិនត្រឹមត្រូវ'});
   const b=catalog.books.find(x=>x.id===id);if(!b)return json(res,404,{error:'no book'});
   return type==='audio'?serveFile(res,path.join(PRIV,'audio',b.audioFile||''),id+'.mp3'):serveFile(res,path.join(PRIV,'pdfs',b.pdfFile||''),id+'.pdf');
  }
  if(p.startsWith('/api/audio-preview/')){
   const b=catalog.books.find(x=>x.id===p.split('/')[3]);if(!b||!b.audioFile)return json(res,404,{error:'no audio'});
   const file=path.join(PRIV,'audio',b.audioFile);if(!fs.existsSync(file))return json(res,404,{error:'audio not imported'});
   const cap=Math.min(fs.statSync(file).size,1000000); // ~1 minute cap
   res.writeHead(200,{'Content-Type':'audio/mpeg','Content-Length':cap,'Accept-Ranges':'none'});return fs.createReadStream(file,{start:0,end:cap-1}).pipe(res);
  }
  if(p==='/api/admin/login'&&req.method==='POST'){const d=await body(req);if(d.passcode!==PASS)return json(res,401,{error:'passcode មិនត្រឹមត្រូវ'});return json(res,200,{token:adminToken()})}
  if(p.startsWith('/api/admin/')){
   if(!isAdmin(req))return json(res,401,{error:'admin login required'});
   if(p==='/api/admin/orders')return json(res,200,{orders,books:catalog.books,settings:catalog.settings});
   if(p.startsWith('/api/admin/slip/')){const o=orders.find(x=>x.code===p.split('/')[4]);if(!o)return json(res,404,{});return serveFile(res,path.join(PRIV,'slips',o.slip))}
   if(p==='/api/admin/order-status'&&req.method==='POST'){const d=await body(req),o=orders.find(x=>x.code===d.code);if(!o)return json(res,404,{});o.status=d.status;
     if(d.status==='approved'&&!o.counted){o.counted=true;o.items.forEach(it=>{const b=catalog.books.find(x=>x.id===it.id);if(b)b.copiesSold=(b.copiesSold||0)+1});save('catalog.json',catalog)}
     save('orders.json',orders);return json(res,200,{ok:true})}
   if(p==='/api/admin/settings'&&req.method==='POST'){const d=await body(req);catalog.settings.showCopiesSold=!!d.showCopiesSold;save('catalog.json',catalog);return json(res,200,{ok:true})}
   if(p.startsWith('/api/admin/books/')&&req.method==='POST'){const b=catalog.books.find(x=>x.id===p.split('/')[4]);if(!b)return json(res,404,{});const d=await body(req);
     ['title','price','pages','chapters','preorder','hasAudio','importNeeded','description'].forEach(k=>{if(k in d)b[k]=d[k]});
     if(d.upload&&d.upload.data){const kind=d.upload.kind,buf=Buffer.from(d.upload.data.split(',')[1],'base64');
       if(kind==='pdf'){fs.mkdirSync(path.join(PRIV,'pdfs'),{recursive:true});b.pdfFile=b.id+'.pdf';fs.writeFileSync(path.join(PRIV,'pdfs',b.pdfFile),buf);b.importNeeded=false}
       if(kind==='audio'){fs.mkdirSync(path.join(PRIV,'audio'),{recursive:true});b.audioFile=b.id+'.mp3';fs.writeFileSync(path.join(PRIV,'audio',b.audioFile),buf);b.hasAudio=true}
       if(kind==='cover'){b.cover='/covers/'+b.id+'.jpg';fs.writeFileSync(path.join(PUB,'covers',b.id+'.jpg'),buf)}}
     save('catalog.json',catalog);return json(res,200,{ok:true,book:pubBook(b)})}
  }
  // SPA static
  let file=path.join(PUB,p==='/'?'index.html':p);
  if(!file.startsWith(PUB)||!fs.existsSync(file)||fs.statSync(file).isDirectory()){
    file=path.join(PUB,'index.html');
    for(const part of ['deepspace-images-part1','deepspace-images-part2','deepspace-images-part3']){
      const alt=path.join(ROOT,part,'public',p);
      if(alt.startsWith(path.join(ROOT,part))&&fs.existsSync(alt)&&!fs.statSync(alt).isDirectory()){file=alt;break}
    }
  }
  res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'});fs.createReadStream(file).pipe(res);
 }catch(e){json(res,500,{error:e.message})}
});
server.listen(PORT,()=>console.log('Deep Space store http://localhost:'+PORT+(process.env.ADMIN_PASSCODE?'':' (dev admin passcode: dev-only-change-me)')));
