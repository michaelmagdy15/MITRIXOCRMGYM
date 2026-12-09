# INZAN Athletics — Internal Management OS (`apps/inzan-management`)

Standalone internal corporate management web application for **INZAN Athletics**, built to move operations from ad-hoc startup workflows to structured corporate execution at **$0/month on Cloudflare**.

## Architecture ($0/month)

- **Frontend:** React 19 + TypeScript + Tailwind CSS v4 + Recharts (`src/`), served via **Cloudflare Workers Static Assets** (unlimited free bandwidth; does not consume Worker invocation quota).
- **Backend API & Scheduled Automation:** Cloudflare Workers (`worker/index.ts`) — 100,000 requests/day free + hourly & daily Cron Triggers.
- **Database:** Cloudflare D1 SQLite (`migrations/`) — 5M free reads/day, 100k free writes/day.
- **Authentication:** Reuses existing INZAN Firebase Auth (`inzan-crm-spark-26`) verified via zero-cost WebCrypto JWKS inside the Worker. **Zero Firestore reads**, so INZAN CRM's 50k/day Spark quota is completely untouched.
- **Email Alerts (Optional $0/mo):** Plug in free-tier **Resend** (3,000 emails/mo) or **Brevo** (300 emails/day) via Wrangler secrets.

## Local Development

```powershell
cd apps/inzan-management
npm install
Copy-Item .dev.vars.example .dev.vars
npm run db:migrate:local
npm run db:seed:local
```

Run Worker + D1 API and Vite frontend together (in two terminals):
```powershell
npm run dev:worker   # http://127.0.0.1:8787
npm run dev          # http://localhost:5175
```

Or serve the production bundle locally through Wrangler directly:
```powershell
npm run build
npm run dev:worker   # http://127.0.0.1:8787
```

## Verification Checks

```powershell
npm run lint
npm run test
npm run build
```

## Production Deployment to Cloudflare ($0/month)

1. **Create the D1 database** (one-time):
   ```powershell
   npx wrangler d1 create inzan-management-db
   ```
   Copy the printed `database_id` into `wrangler.toml` under `[[d1_databases]]`.

2. **Apply database migrations** (and optionally seed starter staff):
   ```powershell
   npm run db:migrate:remote
   ```

3. **Optional free-tier email alerts (Resend or Brevo):**
   ```powershell
   npx wrangler secret put RESEND_API_KEY
   npx wrangler secret put EMAIL_FROM
   ```

4. **Build and deploy to Cloudflare Workers:**
   ```powershell
   npm run cf:deploy
   ```

5. **Attach custom domain (`ops.inzanathletics.com`):**
   In Cloudflare Dashboard → Workers & Pages → `inzan-ops` → **Settings → Domains & Routes → Add Custom Domain** → `ops.inzanathletics.com`.

6. **Optional Google Drive Picker OAuth (Free Tier):**
   In Google Cloud Console (project `inzan-crm-spark-26` or any free project), enable **Google Picker API**, create an OAuth Web Client ID (authorized origin `https://ops.inzanathletics.com`) and Browser API Key, and save both in **Org & Settings → Integrations**. Pasting any Google Drive/Docs/Sheets/Forms link works immediately without OAuth.
