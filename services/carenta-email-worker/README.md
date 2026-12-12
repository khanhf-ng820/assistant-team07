# CARENTA Email Worker

Thin Cloudflare Catch-All Email Worker that receives inbound emails on the ingest domain, parses raw RFC 5322 MIME payloads with `postal-mime`, and forwards normalized JSON to CARENTA FastAPI (`POST /api/v1/ingest/email-webhook`).

## Architecture Boundary (ADR-0005)

- **Zero business logic at the edge:** No Shopee filtering, regex parsing, or Gemini calls happen in this worker. Unknown Forwarding Aliases and non-Shopee emails are forwarded as-is so FastAPI can short-circuit them centrally.
- **Zero PII storage at the edge:** No KV, D1, or R2 writes. Error logs emit structured JSON metadata (`event`, `status`, `message_id`) without logging email bodies, subjects, addresses, or secrets.
- **Fail-closed delivery:** Missing configuration (`WEBHOOK_URL`, `WEBHOOK_SECRET`) or non-2xx webhook responses log a structured error and throw so Cloudflare Email Routing treats delivery as failed rather than silently dropping mail.

## Payload Schema

`POST $WEBHOOK_URL` with `Content-Type: application/json` and `X-Webhook-Secret: $WEBHOOK_SECRET`:

```json
{
  "to": "alias@ingest.carenta.vn",
  "from": "no-reply@shopee.vn",
  "subject": "Xác nhận đơn hàng Shopee #261210ABC",
  "date": "2026-12-10T07:30:00.000Z",
  "message_id": "<shopee-261210ABC@mail.shopee.vn>",
  "html_body": "<html>...</html>",
  "text_body": "..."
}
```

## Secrets & Free-Tier Deployment

Cloudflare Email Routing and Workers Free Tier (100,000 requests/day, 10ms CPU/invocation) cover personal Forwarding Alias ingestion without paid add-ons.

1. Install dependencies:
   ```sh
   npm install
   ```
2. Authenticate Wrangler and set required secrets:
   ```sh
   npx wrangler login
   npx wrangler secret put WEBHOOK_URL
   npx wrangler secret put WEBHOOK_SECRET
   ```
3. Configure the matching secret and forwarding domain on FastAPI (`services/carenta-api/.env` or your API hosting environment) and restart the FastAPI service **before** enabling Cloudflare Email Routing:
   - Set `CARENTA_EMAIL_WEBHOOK_SECRET` to the **exact same value** as Cloudflare's `WEBHOOK_SECRET`.
   - Set `CARENTA_FORWARDING_DOMAIN` to the domain configured in your Cloudflare Email Routing Catch-all rule (for example, `ingest.carenta.vn`), so generated forwarding aliases use the domain handled by this Worker.
   - Without `CARENTA_EMAIL_WEBHOOK_SECRET` configured on FastAPI, every inbound webhook is rejected fail-closed with `503 EMAIL_WEBHOOK_SECRET_UNCONFIGURED`.
4. Deploy the worker:
   ```sh
   npm run deploy
   ```
5. In Cloudflare Dashboard -> **Email** -> **Email Routing** -> **Routing rules** -> **Catch-all address**:
   - Set **Action** to **Send to a Worker**
   - Select **`carenta-email-worker`**
   - Enable the rule.

## Local Development & Verification

```sh
npm test
npm run typecheck
```
