# បណ្ណាគារ លំហអារម្មណ៍ — Deep Space Bookstore (GitHub version)

Replacement for the Base44 store. Same black/gold layout, bright covers.
Node 20+ built-ins only — no npm dependencies.

## Run locally
```bash
node scripts/import-local.js   # copy local PDFs + Book 1 audio into private/ (gitignored)
ADMIN_PASSCODE='your-secret' npm start   # http://localhost:3000  (admin: /#/admin)
npm test                       # end-to-end order→approve→download test
```
Without `ADMIN_PASSCODE` in non-production, dev passcode is `dev-only-change-me`.
**Production refuses to start without `ADMIN_PASSCODE`.** Also set `TOKEN_SECRET` (long random).

## Features
47 titles (Books 1–44 bright covers + 3 pre-existing, PDF import-needed), search, detail + previews,
cart, KHQR checkout (name/phone/slip), order code, `/orders` lookup (code+phone), protected
PDF/audio download (approved orders only, HMAC token), 1-minute audio preview, 🎧 badge,
Pre-Order editing books (2,14,16,17,18,20,25,26 — Telegram sign-up, no checkout),
VIP Silver 5% ($30+) / Gold 10% ($50+) by phone, copies-sold hidden toggle (Admin),
Admin: approve/reject, view slip, edit price/pages/pre-order, upload/replace PDF/audio/cover.

## Data & backup (IMPORTANT)
- `data/catalog.json` — books/settings (committed to Git).
- `data/orders.json`, `private/pdfs|audio|slips/` — **gitignored, never commit.**
  Back these up separately (private storage) — losing them loses orders/paid files.
- Storage is a simple file abstraction (`load/save` in server.js). For production scale,
  migrate: catalog/orders → Postgres/Supabase, private files → Cloudflare R2/S3 with signed URLs.

## Deploy (free options)
GitHub Pages alone cannot run this (needs a Node server + private files). Put code on GitHub, deploy from it:
1. **Render / Railway / Fly.io** free/low tier: connect repo, start `npm start`, set env
   `ADMIN_PASSCODE`, `TOKEN_SECRET`, `NODE_ENV=production`, attach a persistent disk for `data/`+`private/`.
2. **VPS** (any cheap host): `git clone`, set env, run behind Caddy/Nginx HTTPS, backup `data/`+`private/` daily.
3. Later scale: frontend on GitHub Pages/Cloudflare Pages + API on Workers + D1/R2 (needs code port).

⚠️ Free tiers with ephemeral disks will lose orders/uploads on restart — persistent disk or DB/object storage is required before real sales.
