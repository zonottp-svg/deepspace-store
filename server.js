// Local dev server. Production: Vercel api/index.js + Supabase (see README).
const http=require('http');
const handler=require('./lib/store').createHandler(__dirname);
const PORT=process.env.PORT||3000;
http.createServer(handler).listen(PORT,()=>console.log('Deep Space store http://localhost:'+PORT));
