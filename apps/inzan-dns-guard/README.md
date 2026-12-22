# `inzan-dns-guard` — Hard-Guarded DNS Proxy & MCP Server for INZAN Athletics

Allows the INZAN Athletics owner (and their Claude account) to manage **new owner subdomains** under `inzanathletics.com` via **MCP (`POST /mcp`)** or **REST (`/api/*`)**, while **mechanically blocking** any mutation touching:

- `admin.inzanathletics.com`, `db.inzanathletics.com`, and all CRM/API/portal/kiosk/ops/cdn/www/mail hosts (and any child subdomain nested beneath them)
- Root apex (`inzanathletics.com` / `@`) and wildcards (`*.inzanathletics.com`)
- Email/ACME/Cloudflare verification labels (`_dmarc`, `_domainkey`, `_acme-challenge`, `_mta-sts`, etc.)
- Disallowed record types (`MX`, `NS`, `SOA`, etc.) and TXT records starting with `v=spf1`, `v=dmarc1`, `v=dkim1`
- Any existing DNS record that does **not** carry the `owner-claude-managed` comment tag

## Setup

1. Create a scoped Cloudflare API Token:
   - Permissions: **Zone → Zone → Read** + **Zone → DNS → Edit**
   - Zone Resources: **Include → Specific zone → `inzanathletics.com`**
2. Store secrets inside the Worker (never commit them to Git):
   ```powershell
   cd apps/inzan-dns-guard
   npx wrangler secret put OWNER_ACCESS_TOKEN
   npx wrangler secret put CF_DNS_API_TOKEN
   ```
3. Deploy:
   ```powershell
   npx wrangler deploy
   ```

## Endpoints

| Method & Path | Auth | Purpose |
|---|---|---|
| `GET /health` | Public | Worker health and secret readiness |
| `GET /api/policy` | Bearer / `X-API-Key` | Returns protected denylist & rules |
| `GET /api/crm-health` | Bearer / `X-API-Key` | Checks `db.inzanathletics.com/v1/health` & `admin.inzanathletics.com` |
| `GET /api/records` | Bearer / `X-API-Key` | Lists records with `protected` & `ownerManaged` flags |
| `POST /api/records` | Bearer / `X-API-Key` | Creates a tagged owner subdomain (blocks conflicts & protected hosts) |
| `PATCH /api/records/:id` | Bearer / `X-API-Key` | Updates an `owner-claude-managed` record (preserves tag) |
| `DELETE /api/records/:id` | Bearer / `X-API-Key` | Deletes an `owner-claude-managed` record |
| `POST /mcp` | Bearer / `X-API-Key` | Streamable HTTP MCP server exposing the 6 guarded tools |

## Rotating Access

To immediately revoke or rotate the owner's access token:
```powershell
cd apps/inzan-dns-guard
npx wrangler secret put OWNER_ACCESS_TOKEN
```
