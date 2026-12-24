# បណ្ណាគារ លំហអារម្មណ៍ — Deep Space Bookstore (GitHub + Vercel + Supabase)

ហាងដូច Base44 ដដែល (ខ្មៅ/មាស, Admin, KHQR slip, ពិនិត្យការកម្ម៉ង់, download ការពារ, សម្លេង, VIP)
តែដំណើរការលើ **Vercel (វេបសាយ) + Supabase (ទិន្នន័យ/ឯកសារ)** ឥតគិតថ្លៃ មិនស៊ី Base44 credit ទៀត។

## ជំហាន deploy (ធ្វើម្តង)

### ១. បង្កើត Supabase project
1. ចូល **supabase.com** → Sign in with GitHub → **New project**
2. Name: `deepspace-store` · បង្កើត Database password រួចរក្សាទុកខ្លួនឯង (កុំផ្ញើក្នុង chat)
3. Region ជ្រើស Singapore (ជិតបំផុត) → Create រង់ចាំ ~២ នាទី

### ២. រត់ SQL
1. ក្នុង project → **SQL Editor** (ឆ្វេង) → **New query**
2. បើកឯកសារ `supabase/schema.sql` ក្នុង repo នេះ copy ទាំងអស់ paste ចូល → **Run**
3. SQL នេះបង្កើត table `books/orders/settings` និង bucket `pdfs/audio/slips` (private) + `covers` (public) ដោយស្វ័យប្រវត្តិ

### ៣. យក keys
Project Settings → **API**: copy **Project URL** និង **service_role key**
(⚠️ service_role ជាសម្ងាត់ កុំដាក់ក្នុង code/GitHub/chat ដាច់ខាត)

### ៤. Deploy លើ Vercel
1. ចូល **vercel.com** → **Add New → Project** → Import repo **zonottp-svg/deepspace-store**
2. Framework Preset: **Other** (កុំប្តូរអ្វីផ្សេង)
3. មុន Deploy បើក **Environment Variables** ដាក់ ៤ នេះ៖
   - `SUPABASE_URL` = Project URL ពីជំហាន ៣
   - `SUPABASE_SERVICE_ROLE_KEY` = service_role key
   - `ADMIN_PASSCODE` = passcode Admin ដែល Deep ជ្រើសខ្លួនឯង
   - `TOKEN_SECRET` = អក្សរចៃដន្យវែងមួយ (វាយខ្លួនឯង ៣២ តួឡើង)
4. ចុច **Deploy** → បានលីង `https://deepspace-store-....vercel.app`

### ៥. Seed សៀវភៅ + PDF ចូល Supabase
លើកុំព្យូទ័រដែលមាន folder នេះ (មាន `private/pdfs` + `private/audio`)៖
```bash
SUPABASE_URL=https://xxxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=eyJ... node scripts/seed-supabase.js
```
Script នេះបញ្ចូល catalog ៤៧ ក្បាល និង upload PDF/សម្លេងទាំងអស់ចូល bucket private។
សៀវភៅដើម ៣ ក្បាលដែលគ្មាន PDF ក្នុងម៉ាស៊ីន: upload តាម Admin ក្នុងហាងផ្ទាល់។

### ៦. ពិនិត្យ
បើកលីង Vercel → សៀវភៅឃើញខូវើភ្លឺ → សាកកម្ម៉ង់ ១ ក្បាល upload slip →
ចូល `/#/admin` ដាក់ passcode → Approve → ពិនិត្យការកម្ម៉ង់ download បាន = រួចរាល់ ✅

## Local dev (គ្មាន Supabase)
```bash
ADMIN_PASSCODE=... npm start   # http://localhost:3000  (ទិន្នន័យក្នុង data/ + private/)
npm test
```
បើគ្មាន env `SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY` code ប្រើ local file mode ដោយស្វ័យប្រវត្តិ។

## ចំណាំ
- PDF/សម្លេង/slip នៅ bucket private — download បានតែ order approved + token ប៉ុណ្ណោះ
- Backup: Supabase Dashboard → Database → Backups (free tier) + រក្សា folder `private/` ដើម
- កុំ commit `.env`, key, PDF, slip ចូល GitHub (`.gitignore` បិទរួច)
