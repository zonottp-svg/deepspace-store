// Seed catalog + upload local private PDFs/audio to Supabase. Run ONLY with env set:
// SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/seed-supabase.js
const fs=require('fs'),path=require('path');
const ROOT=path.join(__dirname,'..');
const SB=(process.env.SUPABASE_URL||'').replace(/\/$/,''),KEY=process.env.SUPABASE_SERVICE_ROLE_KEY||'';
if(!SB||!KEY){console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY env first (never commit them)');process.exit(1)}
const H={apikey:KEY,Authorization:'Bearer '+KEY};
async function req(p,opts={}){const r=await fetch(SB+p,{...opts,headers:{...H,...(opts.headers||{})}});if(!r.ok)throw new Error(p+' '+r.status+' '+(await r.text()).slice(0,300));return r}
(async()=>{
 const catalog=JSON.parse(fs.readFileSync(path.join(ROOT,'data/catalog.json'),'utf8'));
 await req('/rest/v1/books?on_conflict=id',{method:'POST',headers:{'Content-Type':'application/json',Prefer:'resolution=merge-duplicates'},body:JSON.stringify(catalog.books.map(b=>({id:b.id,data:b})))});
 await req('/rest/v1/settings?on_conflict=key',{method:'POST',headers:{'Content-Type':'application/json',Prefer:'resolution=merge-duplicates'},body:JSON.stringify([{key:'main',value:catalog.settings}])});
 console.log('catalog seeded',catalog.books.length,'books');
 for(const [dir,bucket,ctype] of [['private/pdfs','pdfs','application/pdf'],['private/audio','audio','audio/mpeg']]){
  const full=path.join(ROOT,dir);if(!fs.existsSync(full))continue;
  for(const f of fs.readdirSync(full)){if(f.startsWith('.'))continue;
   await req(`/storage/v1/object/${bucket}/${encodeURIComponent(f)}`,{method:'POST',headers:{'Content-Type':ctype,'x-upsert':'true'},body:fs.readFileSync(path.join(full,f))});
   console.log('uploaded',bucket,f);}
 }
 console.log('DONE. 3 pre-existing books still need PDF upload via Admin if importNeeded.');
})().catch(e=>{console.error(e.message);process.exit(1)});
