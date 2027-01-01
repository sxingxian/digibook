# digibook

A private ebook library: upload EPUB and PDF, keep the files on storage you choose, and read them anywhere with your place synced across devices.

| Part | Address | Folder |
| --- | --- | --- |
| Landing page | https://digibook.midnightpoetry.studio | `apps/landing` (Astro, GSAP, Lenis) |
| Reader app | https://digibookapp.midnightpoetry.studio | `apps/app` (React + Vite) |
| Admin portal | https://digibook.midnightpoetry.studio/admin | `apps/admin` (React + Vite, behind Cloudflare Access) |
| API | No public address; reached through service bindings | `workers/api` (Hono, Better Auth) |
| Database | Neon Postgres, Singapore | `packages/db` |

Plan and mockups: the digibook Product and Technical Plan (Claude Docs) and the landing, app and admin mockups. Design system "Midnight Ink": `packages/ui/src/tokens.css`. The reader app maps those tokens onto two colours taken from the cover of the book being read ("Open page": `apps/app/src/styles.css`, `apps/app/src/lib/room.ts`).

## Repository layout

```
apps/landing     Landing page (static) and its Worker: security headers, /api/plans, hands /admin to the admin Worker
apps/app         Reader app and its Worker: /api/* to the API, strict CSP
apps/admin       Admin portal (served under /admin) and its Worker: verifies Cloudflare Access on every request
workers/api      API Worker: sign-in (6-digit email codes, passkeys), account, admin endpoints, audit log
packages/db      SQL migrations (run on Cloudflare's deploy step), Drizzle table definitions, migration runner
packages/ui      Design tokens (light and dark), base styles, Auto/Light/Dark switch, shared sign-in screen
packages/edge    Security headers, Content-Security-Policy, Cloudflare Access token check, API forwarding
```

## Getting started

```bash
corepack enable
pnpm install
cp workers/api/.dev.vars.example workers/api/.dev.vars
```

You need a local PostgreSQL 16+ with a `digibook` database. Migrate it as the owner, then let the API's role sign in:

```bash
DATABASE_URL_MIGRATE=postgres://postgres@localhost:5432/digibook pnpm db:migrate
psql postgres://postgres@localhost:5432/digibook -c "alter role digibook_app login password 'dev'"
pnpm dev
```

- Landing: http://localhost:4321 · App: http://localhost:5173 · Admin: http://localhost:5174/admin/ · API: http://localhost:8787
- Sign-in links are printed in the API's terminal while `RESEND_API_KEY` is unset (local only).
- The admin portal needs `DEV_ACCESS_EMAIL=<your email>` in the environment of its dev server, standing in for Cloudflare Access.
- Checks: `pnpm typecheck`, `pnpm test`. `pnpm db:test` runs the migrations and the API's sign-in and admin tests on a throwaway PostgreSQL (needs the server binaries).

See `docs/DEPLOYMENT.md` for Neon, Cloudflare and DNS setup. Deploys and database migrations run on Cloudflare; this repository has no GitHub Actions.

## Status

Built: accounts with passkeys and email links, sign-up modes and invites, light and dark themes, the landing page, book upload with format and DRM checks (each book encrypted on the device, on hosted R2 or your own S3-compatible storage), the EPUB and PDF reader with synced progress, highlights, notes, bookmarks and in-book search, collections, offline reading (installable app), device voiceover and translation, AI help and Plus cloud voices through services the owner adds (cloud or self-hosted), Plus monthly and yearly plans through Stripe with prices set in the admin portal, account export and deletion, and the admin portal (overview, users, plans, files and storage, audit log, settings) with a daily maintenance job. Not built: family sharing, and books with DRM, which are refused.
