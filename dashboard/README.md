# Local B2B Operations Desk

A local-only multi-site B2B operations dashboard: GA4 traffic, Search Console SEO,
index coverage, and the inquiry-to-order funnel in one place.

## What is ready

**Traffic and SEO**

- GA4 daily, landing-page, channel, event, country, source/medium and device metrics
- Search Console daily metrics plus 7/28/90-day query, page and query x page snapshots
- Sitemap totals and rotating URL Inspection checks for real index coverage
- Realtime users, top pages and countries, requested on demand and never stored
- Keyword cannibalisation, rank movers, per-site comparison cards, prior-period deltas
- Alerts for traffic, click, impression and ranking drops, stale GA4 data and sync failures

**Keywords**

- Catalog merging Search Console terms, terms seen on real inquiries, imported
  Keyword Planner ideas and manual entries, with B2B intent auto-classified
- Coverage matrix: keyword to intent, target country, current page, product line
  and content status (covered / weak / missing). Editing a row locks it against
  the automatic rules.
- Opportunity list with named rules and the numbers behind each one: high
  impressions with low CTR, position 4-20, qualified inquiries with no ranking
  page, rising trend with no target page, search volume with no target page,
  and pages with traffic but zero inquiries
- Keyword Planner and Google Trends data arrive as official CSV exports and are
  labelled as manually imported. The Trends API is a limited alpha; no
  unofficial scraping is used, and relative interest is never mixed with
  absolute search volume.

**B2B funnel**

- Inquiry, qualified, quoted and ordered stages, cohorted by lead creation date
- Breakdowns by channel, keyword, landing page, country, product line and sales owner
- Unknown attribution is always counted separately, never spread across attributed rows
- Order value listed per currency; no exchange rate is ever invented
- Median first-response time and a count of leads still awaiting a reply

**Data in**

- Form webhook: `POST /api/webhooks/leads/<site-id-or-domain>`, JSON or form-encoded,
  understands self-built forms and Formspree payloads. Requires `OPS_DESK_WEBHOOK_SECRET`.
- CSV import: `POST /api/sites/<id>/import?kind=leads|orders`, English or Chinese headers.
  Idempotent, and failed rows are reported with row numbers instead of aborting the batch.
- Reacho-AI connector: read-only pull of website inquiries over that CRM's REST API,
  authenticated with a scoped agent token. Only prospects whose `source` matches the
  site's domain are taken -- the rest of that CRM is outbound prospecting and would
  inflate the funnel. Optional; everything else works without it.

Every ingest path writes a row to `data_import_runs`, visible in the funnel page.

## Run locally

1. Copy `.env.example` to `.env` and set the service-account JSON path.
2. `npm run dev`
3. Open the address the server prints. It binds `127.0.0.1` only.

## Google access

The service account needs read access on each GA4 property and Search Console property.
Until both identifiers and the credentials file are set, Sync records a safe
`needs_configuration` result and makes no external request.

## Webhook reachability

The desk binds `127.0.0.1` and is reached over Tailscale (see `deploy/DEPLOY.md`), so a
hosted form service on the public internet cannot call the webhook directly. Either post
to it from your own server, or import CSV exports instead.
