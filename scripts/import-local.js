// Copy local Deep Space PDFs + Book1 audio into private/ (gitignored). Run on owner's machine.
const fs=require('fs'),path=require('path'),os=require('os');
const base=path.join(os.homedir(),'workspace/goals/page-deep-space-content-monetization/files');
const root=path.join(__dirname,'..');
for(let i=1;i<=44;i++){const n=String(i).padStart(2,'0');
 const cands=[`${base}/deep-space-book-${n}/deep-space-book-${n}.pdf`,`${base}/deep-space-book-${n}-bun/deep-space-book-${n}-bun.pdf`];
 const src=cands.find(f=>fs.existsSync(f));
 if(src){fs.copyFileSync(src,path.join(root,'private/pdfs',`book-${n}.pdf`));console.log('pdf',n)}else console.log('MISSING pdf',n)}
const mp3=`${base}/deep-space-book-01/deep-space-book-01-audio-full.mp3`;
if(fs.existsSync(mp3)){fs.copyFileSync(mp3,path.join(root,'private/audio/book-01.mp3'));console.log('audio book-01')}
console.log('3 pre-existing titles: upload PDF via Admin (import-needed).');
