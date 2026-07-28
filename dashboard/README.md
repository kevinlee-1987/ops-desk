# Local B2B Operations Desk

Phase 1 foundation for a local-only multi-site B2B operations dashboard.

## What is ready

- Local Next.js dashboard and SQLite storage
- Eland Bag seeded as the first site
- Add sites with GA4 Property ID and Search Console Site URL
- Local-only site and sync APIs
- Sync run history table and safe `needs_configuration` result when credentials are missing
- Dashboard states that never substitute mock metrics for real analytics data

## Run locally

1. Copy `.env.example` to `.env` and set the local service-account JSON path.
2. Run `npm run dev`.
3. Open the local address printed by the server.

## Google access still required

The service account must be granted read access to each GA4 property and Search Console property. The actual GA4 and Search Console API adapters are the next Phase 1 implementation step; the current Sync button records a safe local status and makes no external request until the configuration is complete.