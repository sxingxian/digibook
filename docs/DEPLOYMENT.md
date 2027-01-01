# Deploying digibook

Everything runs on free tiers at launch: **Neon** (Postgres, Singapore) for all data including accounts, and **Cloudflare Workers** for the API and the three web front ends. Cloudflare builds and deploys from GitHub on every push to `main`, and the API's deploy step runs the database migrations. There are no GitHub Actions, and every step below happens in a web dashboard (Neon, Cloudflare, Resend, GitHub): nothing to install or run on your computer. Allow about an hour the first time.

| Host | Serves | Cloudflare Worker | Folder |
| --- | --- | --- | --- |
| `digibook.midnightpoetry.studio` | Landing page | `digibook-landing` | `apps/landing` |
| `digibook.midnightpoetry.studio/admin` | Admin portal, behind Cloudflare Access. The landing Worker hands it every `/admin` request. | `digibook-admin` | `apps/admin` |
| `digibookapp.midnightpoetry.studio` | Reader app | `digibook-app` | `apps/app` |
| (no public address) | API, reached by the Workers above through service bindings | `digibook-api` | `workers/api` |

Both hosts are one level under `midnightpoetry.studio`, so Cloudflare's free Universal SSL certificate covers them. The API has no address of its own: the app sends `/api/*` to it and the admin portal sends `/admin/api/*`, each over a service binding, so sign-in cookies stay on their own site and there is no CORS to configure. The admin portal's cookies are scoped to the `/admin` path, so the landing page never receives them.

## 1. Neon database

1. Create a project at neon.tech. Choose **Region: AWS Asia Pacific 1 (Singapore)** and Postgres 17 or later.
2. Neon → **SQL Editor** → run this. It makes four random values for you; keep the result tab open, you need them in the next sections.

   ```sql
   select
     replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') as database_password,
     replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') as better_auth_secret,
     replace(gen_random_uuid()::text, '-', '') as ip_hash_salt,
     replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') as file_key_secret;
   ```

3. Still in the SQL Editor, run this with `database_password` from step 2 pasted between the quotes. This is the role the API connects as. It only gets the table grants listed in `packages/db/migrations`, and cannot read the migrations table or change the audit log.

   ```sql
   create role digibook_app login password 'paste database_password here';
   ```

   **Create this role in the SQL Editor, not on the Roles page.** Roles made on the Roles page join `neon_superuser`, which can read and write every table, and that would undo the least-privilege setup.

4. Neon → **Connect** → choose the owner role (`neondb_owner`), turn **Connection pooling off**, and copy the connection string. This is `DATABASE_URL_MIGRATE` in section 3. It is only ever a build secret; the running API never sees it.

## 2. Hyperdrive (the API's database connection)

Hyperdrive keeps a warm pool of connections to Neon next to the Worker, so a request doesn't pay for a new database connection each time.

1. Cloudflare → **Storage & Databases → Hyperdrive → Create configuration**.
2. Name `digibook`, and connect with the **`digibook_app`** role and the `database_password` from section 1 (not the owner), to Neon's **direct** host (pooling off; Hyperdrive does the pooling). Leave caching on.
3. Copy the configuration's **ID**. It goes in the `HYPERDRIVE_ID` build variable in section 3. The ID is not a secret: it only works from Workers in your account.

### R2 bucket (hosted book storage)

1. Cloudflare → **Storage & Databases → R2 Object Storage**. If R2 isn't enabled yet, enable it; Cloudflare asks for a payment method even on the free plan, and nothing is charged inside the free allowance (10 GB stored).
2. **Create bucket** → name `digibook-books`, location **Automatic**, default storage class **Standard**. Leave public access **off** and add no custom domain: books are only ever read through the API.
3. No R2 API token is needed: the Worker reaches the bucket through a binding. The admin Overview warns you when hosted books pass 8 GB.

The API Worker binds to this bucket by name, so create it before section 3, or the deploy fails.

## 3. Cloudflare: the API Worker (`digibook-api`)

Create this Worker before the others: they bind to it, and Cloudflare refuses a binding to a Worker that doesn't exist yet.

Cloudflare dashboard → **Workers & Pages → Create → Import a repository** → `sxingxian/digibook`. Fill in the fields exactly as below; each value is pasted into a dashboard field, nothing runs on your computer.

- **Project name:** `digibook-api` (must match `name` in `workers/api/wrangler.jsonc`)
- **Production branch:** `main`
- **Root directory:** `/` (repository root)
- **Build command:** `pnpm install --frozen-lockfile && pnpm turbo run typecheck test --filter=@digibook/api...`
- **Deploy command:** `pnpm deploy:api`
- **Non-production branch deploy command:** `pnpm upload:api` (no migrations: a branch never changes the live database)
- **Build variables and secrets:**
  - `NODE_VERSION` = `22`
  - `HYPERDRIVE_ID` = the ID from section 2
  - `DATABASE_URL_MIGRATE` (**secret**): the owner connection string from section 1, step 4

The build runs the type checks and tests; if they fail, nothing deploys. The deploy step checks `HYPERDRIVE_ID`, applies any new migrations, then puts the new code live (see "Database changes" below). The first build log ends with `3 migration(s) applied.` and a successful deploy.

> **Don't keep the default deploy command `npx wrangler deploy`.** It can't read this repository's workspace setup and fails with `EUNSUPPORTEDPROTOCOL`. Use the `pnpm deploy:…` and `pnpm upload:…` commands given here.

### Runtime secrets

Worker → **Settings → Variables and secrets** → add, each as type **Secret**:

| Name | Value |
| --- | --- |
| `BETTER_AUTH_SECRET` | `better_auth_secret` from section 1. Signs sessions. Changing it signs everyone out. |
| `IP_HASH_SALT` | `ip_hash_salt` from section 1. The audit log stores a salted hash of each IP address, never the address. |
| `FILE_KEY_SECRET` | `file_key_secret` from section 1. Protects every book's key and every connected storage password. **Never change or lose it**: without it, no stored book can be opened again. Keep a copy in your password manager. |
| `RESEND_API_KEY` | Section 6. Until it is set, sign-in emails fail with an error. |
| `OWNER_EMAIL` | Your own email. This one address can always create an account, and becomes the owner. See section 8. |
| `TURNSTILE_SECRET_KEY` | Optional, section 7. Set it together with the site key on `digibook-app`, never one without the other. |
| `STRIPE_SECRET_KEY` | Optional, section 10. Until it is set, Plus can't be bought and the app says so. |
| `STRIPE_WEBHOOK_SECRET` | Optional, section 10. Set it together with `STRIPE_SECRET_KEY`. |
| `LOOKUP_CONTACT` | Optional (a plain variable is fine). A web page or email address Wikimedia can write to about dictionary lookups. It asks every app to give one, and may slow down apps that do not. |

The daily job (section 12) needs no secret, no setup and no Cloudflare cron trigger.

Then **Deployments → Retry** the latest build (or push any commit) so the Worker starts with its secrets. You can now close the Neon result tab from section 1; every value is stored where it belongs.

`APP_URL`, `ADMIN_URL` and `EMAIL_FROM` are plain variables in `workers/api/wrangler.jsonc`. `keep_vars` is on, so values you add in the dashboard survive each deploy.

## 4. Cloudflare: the three sites

Create three more Workers from the same repository, the same way as section 3 (production branch `main`), in this order: `digibook-admin`, then `digibook-landing`, then `digibook-app`. Names must match `name` in each `wrangler.jsonc`. The landing Worker binds to the admin Worker, so its first deploy fails if `digibook-admin` doesn't exist yet.

### `digibook-admin`

- **Build command:** `pnpm install --frozen-lockfile && pnpm turbo run build --filter=@digibook/admin`
- **Deploy command:** `pnpm deploy:admin`
- **Non-production branch deploy command:** `pnpm upload:admin`
- **Build variables:** `NODE_VERSION` = `22`
- **Runtime variables** (Settings → Variables and secrets): `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` from section 5. Until both are set, `/admin` shows "Admin portal is locked" and refuses every request, on purpose.
- **No domain or route:** this Worker is only reached through the landing Worker.

### `digibook-landing`

- **Build command:** `pnpm install --frozen-lockfile && pnpm turbo run build --filter=@digibook/landing`
- **Deploy command:** `pnpm deploy:landing`
- **Non-production branch deploy command:** `pnpm upload:landing`
- **Build variables:** `NODE_VERSION` = `22`, `PUBLIC_APP_URL` = `https://digibookapp.midnightpoetry.studio`

### `digibook-app`

- **Build command:** `pnpm install --frozen-lockfile && pnpm turbo run build --filter=@digibook/app`
- **Deploy command:** `pnpm deploy:app`
- **Non-production branch deploy command:** `pnpm upload:app`
- **Build variables:** `NODE_VERSION` = `22`, and `VITE_TURNSTILE_SITE_KEY` if you use Turnstile (section 7)

### Build watch paths (optional, saves build minutes)

Each Worker → Settings → Build → **Build watch paths**, so a change to one app doesn't rebuild the others:

| Worker | Include paths |
| --- | --- |
| `digibook-api` | `workers/api/*`, `packages/db/*`, `pnpm-lock.yaml` |
| `digibook-landing` | `apps/landing/*`, `packages/edge/*`, `pnpm-lock.yaml` |
| `digibook-app` | `apps/app/*`, `packages/ui/*`, `packages/edge/*`, `pnpm-lock.yaml` |
| `digibook-admin` | `apps/admin/*`, `packages/ui/*`, `packages/edge/*`, `pnpm-lock.yaml` |

### Custom domains

The landing and app `wrangler.jsonc` files each claim their hostname as a Worker custom domain, so the first deploy creates the DNS record and certificate, provided `midnightpoetry.studio` is a zone in the same Cloudflare account. The Workers have no `workers.dev` address and no preview URLs (`workers_dev` and `preview_urls` are off), so the only way in is through the real hostnames.

Keep the orange-cloud proxy on: the audit log hashes the real client IP from `CF-Connecting-IP`.

## 5. Cloudflare Access (admin portal)

The admin portal sits behind Cloudflare Access (free for up to 50 people). Access checks who you are before the page loads; the Worker then checks Access's signed token on every request, and the API only creates an admin session for the same email Access saw.

1. Cloudflare → **Zero Trust**. If asked, choose a team name (for example `midnightpoetry`) and the **Free** plan. Your team domain is `<team>.cloudflareaccess.com`.
2. **Access → Applications → Add an application → Self-hosted.**
   - Name: `digibook admin`
   - Domain: `digibook.midnightpoetry.studio`, path `admin`. This covers `/admin` and everything under it, including the portal's API at `/admin/api`. The rest of the landing page stays public.
   - Session duration: 8 hours
   - Identity: the default **One-time PIN** works with no setup; add Google or GitHub later if you prefer.
3. Add a policy: **Action: Allow**, **Include: Emails** → the email of each admin. Nobody else gets past this screen.
4. Open the application → **Overview** → copy the **Application Audience (AUD) Tag**.
5. `digibook-admin` → Settings → Variables and secrets: `CF_ACCESS_TEAM_DOMAIN` = `<team>.cloudflareaccess.com`, `CF_ACCESS_AUD` = the tag. Deploy again (Deployments → Retry, or push a commit).

Check it: open `https://digibook.midnightpoetry.studio/admin` in a private window. You should get the Access sign-in screen, and the landing page at `/` should still open without one.

## 6. Email (Resend)

1. Create a Resend account and add the domain `app.midnightpoetry.studio` (the sending address is on this subdomain). Add the DNS records it asks for (SPF, DKIM) in Cloudflare DNS, and a DMARC record if the domain has none: `_dmarc` TXT `v=DMARC1; p=quarantine; rua=mailto:<your address>`.
2. Create an API key with **Sending access** only, for `app.midnightpoetry.studio` → `RESEND_API_KEY` on `digibook-api`.
3. Sign-in codes come from `EMAIL_FROM` (`digibook <digibook-noreply@app.midnightpoetry.studio>` in `workers/api/wrangler.jsonc`).

Each sign-in sends one email with a 6-digit code (10 minutes, one use, 3 tries). One address can get at most 3 codes a minute and 10 an hour. The free tier sends 100 emails a day. Passkeys keep that low: after the first sign-in, readers are asked to add a passkey and stop needing emails.

## 7. Cloudflare Turnstile (optional, recommended before opening sign-up)

Cloudflare dashboard → Turnstile → **Add widget**:

- Hostname: `digibookapp.midnightpoetry.studio`
- Mode: Managed

Then put the **site key** in the `digibook-app` build variable `VITE_TURNSTILE_SITE_KEY` and redeploy it, and the **secret key** in `TURNSTILE_SECRET_KEY` on `digibook-api`. Set both at the same time: with only the secret set, sign-in codes are refused; with only the site key set, the check is shown but not enforced.

## 8. First owner

1. Make sure `OWNER_EMAIL` on `digibook-api` is your email (section 3).
2. Open `https://digibookapp.midnightpoetry.studio`, enter that email, and open the link. Your account is created as the **owner**, even though sign-up starts as **Invite only**.
3. Add that same email to the Access policy (section 5), open `https://digibook.midnightpoetry.studio/admin`, pass Access, and sign in with an email link.
4. Admin → **Settings → Add a passkey**. Changes to people and settings ask for the passkey again if your sign-in is more than 15 minutes old.
5. Optional: remove `OWNER_EMAIL` now. Your account stays the owner.

To add another admin: invite them (Settings → Sign-up → Invite someone), have them sign in to the app once, add their email to the Access policy, then Users → **Make admin** (owner only).

## 9. After the first deploy

- [ ] Landing page: the hero book opens as you scroll, prices show in the pricing section (they come from the database), and `/admin` asks for Cloudflare Access.
- [ ] Sign in to the app with an email link, then add a passkey in Settings, sign out, and sign back in with the passkey.
- [ ] Theme: switch to Dark in the app, sign in on a second browser, and check it opens in Dark.
- [ ] Admin: Overview loads, Users shows your account, Audit log shows your sign-ins.
- [ ] Settings → Sign-up: switch to Open and back to Invite only. It asks for your passkey and both changes appear in the Audit log.
- [ ] Invite a second email; check it arrives and that address can create an account while sign-up is Invite only.
- [ ] Suspend that test account, and check it is signed out and can't sign back in. Restore it.
- [ ] Open `/admin` in a private window: you should see the Cloudflare Access screen, not the portal.
- [ ] Add books: upload one EPUB and one PDF. A store-bought EPUB with DRM is refused with a plain reason.
- [ ] Open each book. Try the themes and text size in the EPUB, zoom and night mode in the PDF, and Read aloud in both. Close the tab, reopen the book on another browser, and check it opens where you stopped.
- [ ] Admin → Settings → Storage: it starts as **Staff only**. Overview shows how much of the bucket is used.
- [ ] In a book: select text and pick a colour, add a note, bookmark a page, search for a word. Open the same book on another browser: the highlights and bookmarks are there.
- [ ] Library: make a collection from a book's details, filter by it, and tap **Keep offline**. Turn off the network and open that book.
- [ ] Settings → Your data: download your highlights as Markdown.
- [ ] Admin → Files lists both books without titles; Admin → Plans lists the three plans.
- [ ] Run `https://securityheaders.com` against the landing page, the app and `/admin`. You should get an A.

## 10. Stripe: Plus plans (optional)

Prices are set in the admin portal and pushed to Stripe from there. You never create products or prices in Stripe yourself. Start in Stripe's **test mode** (the toggle at the top of the Stripe dashboard), try a purchase with the card `4242 4242 4242 4242`, then repeat these steps in live mode.

1. **API key.** Stripe → **Developers → API keys → Create restricted key** → "Building your own integration". Give it **Write** on: Customers, Checkout Sessions, Customer portal, Prices, Products, Subscriptions. Leave everything else at None. Copy the key (it starts `rk_`) into `digibook-api` as the secret `STRIPE_SECRET_KEY`.
2. **Webhook.** Stripe → **Developers → Webhooks → Add destination** → "Your account", API version `2025-03-31.basil` or newer → events `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted` → endpoint URL `https://digibookapp.midnightpoetry.studio/api/billing/webhook`. Open the destination, reveal the **Signing secret** (it starts `whsec_`) and add it to `digibook-api` as `STRIPE_WEBHOOK_SECRET`. Then **Deployments → Retry** on `digibook-api`.
3. **Prices.** Admin → **Plans**. Edit Plus monthly and Plus yearly (name, price, currency, cloud voice characters), then **Push to Stripe**. Each plan shows **Synced** when Stripe matches. A changed price makes a new Stripe price and archives the old one; people already subscribed keep what they bought.
4. **Customer portal.** Stripe → **Settings → Billing → Customer portal**. Turn on: update payment method, view invoices, cancel subscriptions (at the end of the period), and switch plans with the product **digibook Plus** and both its prices. Save. Readers reach this page from the app under Settings → Plan → Manage billing.
5. **Who gets hosted storage.** Admin → **Settings → Storage** → **Plus**. Plus readers and staff can then store books on digibook; everyone else uses their own storage.

A payment that fails keeps Plus working for 7 days while Stripe retries, then it stops. Books already stored stay readable; only new uploads to hosted storage stop.

## 11. AI services and cloud voices (optional)

Translation, AI help (the story so far, people and questions) and cloud voices each use a service you pick. Everything is set in Admin → **Settings → AI and voices**; no key goes into Cloudflare. Only the owner can add a service. Keys are sealed with `FILE_KEY_SECRET` before they are saved, and the portal never shows them again.

**Add a service**, pick what it is, enter its key or address, then **Check connection**. Pick a model from the list; for voices, tick the ones readers can pick and press play to hear each. Then add it. After that, choose which service does each job, who can use it, and the limits for each reader and for the whole site. Set a spending limit at the provider as well. Readers are asked before the first use in each book, by the name you gave the service, and again when you pick another one.

| Service | Where the key is |
| --- | --- |
| Cloudflare Workers AI | Nothing to add: the deploy connects it. It stops for the day at 9,000 of the 10,000 neurons that are free. The plain variable `AI_MODEL` on `digibook-api` picks another model. |
| OpenAI, Claude, Gemini, OpenRouter, Mistral, Groq, DeepSeek | The API keys page of each one. Make a key for digibook alone. |
| Azure Translator, Azure Speech | `portal.azure.com` → **Create a resource** → **Translator** or **Speech**, tier **Free F0** (two million and 500,000 characters a month), region **Southeast Asia**. Then **Keys and Endpoint** → **KEY 1**, and the region without spaces (`southeastasia`). |
| Other | Any address that takes the OpenAI format. |

Device voices are free and always on. Cloud voices are a Plus extra; Admin → **Plans** sets how many characters a month each Plus reader gets.

If you had set `AZURE_SPEECH_KEY` or `AZURE_TRANSLATOR_KEY` on `digibook-api`, they are no longer used. Delete them there and add the keys in the portal.

**AI on your own computer or NAS** (Ollama, LM Studio, or Kokoro for voices). Cloudflare can't see your network, so the AI needs an https address:

1. Cloudflare → **Zero Trust → Networks → Tunnels** → create a tunnel and install its connector on the machine that runs the AI. Cloudflare shows the installer or the Docker line for it. No router ports are opened.
2. Add a public hostname one level deep, such as `ollama.midnightpoetry.studio`, pointing at `http://localhost:11434` (Ollama), `:1234` (LM Studio) or `:8880` (Kokoro). For Ollama, set **HTTP Host Header** to `localhost:11434` in the hostname's settings.
3. **Access → Service auth** → create a service token and copy its client ID and secret. Then **Access → Applications** → add that hostname with one policy: action **Service Auth**, include that token. Without this, anyone who finds the address can use your AI; the check in the portal warns about it.
4. In the portal, add the service with the address and the token.

The machine has to be on. When it isn't, readers are told, and digibook does not switch to another service by itself. Cloudflare stops waiting after about two minutes, so pick a model your machine runs quickly. Ollama reads only about 4,000 tokens at once on most machines: keep **Characters at once** at 12,000, or raise Ollama's context length first.

## 11a. New features, one by one

Bigger additions arrive switched off. Admin → **Settings → Features** has one line for each, with who gets it: off, staff, Plus or everyone. Try each one with **Staff** first. Nothing to set up at Cloudflare or Neon.

| Feature | What it does |
| --- | --- |
| Moving in from Kindle | Add books → **Kindle**. Explains which Kindle books can be moved (only those sold without DRM), and puts the highlights from `My Clippings.txt` or a Kindle notebook export in the matching books. The highlights file is read in the browser and never uploaded. |
| Learning words | **Save word** when looking up or translating. Library → **Words** lists them, with a review of up to 20 a day and a download for Anki. Saved words and their sentences are stored in Neon, like highlights. |
| Audiobooks | Readers add M4B or MP3 audiobooks without DRM, up to 2 GB, **on their own storage only**. MP3s picked together become one audiobook. It plays while it loads, decrypted on the device, and goes with the ebook of the same title. A reader's storage must answer range requests (R2, MinIO and AWS S3 do). |
| Family library | A reader with Plus invites up to 5 people by email and picks the books each one may read (Settings → **Family**, then the family icon in a book's details). An invitation only works for the address it was sent to, for 7 days. While sign-up is **invite only**, it also lets that person create an account; when sign-up is closed, it does not. When Plus ends, sharing pauses until it is back. |
| Book clubs | A reader with Plus starts a club for a book (Library → **Clubs**) and sends a link that works for 7 days. Up to 12 people with an account join, each with their own copy; no book is ever shared. Highlights and notes stay hidden until a member has read that far. A member can share at most 400 characters in one highlight and 5,000 in all. While sign-up is **invite only**, a club link does not let new people create an account. Notes that members report are in Admin → **Reported notes**. |
| Books from authors | You approve an author in Admin → **Users** (Make author). They publish a book in Settings → **Publishing**, up to 200 MB in all on hosted storage, and make links that work once, for a year. A buyer signs in and gets the book for good; it is stored once however many readers have it. Money never passes through digibook: authors sell where they like. While sign-up is **invite only**, a link does not let new people create an account, so open sign-up before an author sells to strangers. After a rights complaint, take a book down in Admin → **Published books**. |

## 12. Daily checks

Once a day the API Worker cleans up unfinished uploads, tests up to three readers' own storage connections and emails a reader when theirs starts failing, and emails staff once a week while hosted storage is above 8 GB of the 10 GB free pool. Each run is written to the audit log as `job.daily`.

digibook uses no Cloudflare cron triggers (Workers Free allows only 5 per account). Instead, the first visit to the app, admin portal or landing page after 24 hours starts the run in the background, after that visitor's page has loaded. With no visitors for a day, the run waits for the next one, which is fine: nothing in it is urgent. `digibook-api` → **Settings → Triggers** should list no cron schedules.

## Books with DRM

digibook refuses protected books at upload with a plain message, Readium LCP books included, and never removes or bypasses DRM. EDRLab does not license LCP for web apps.

## Upgrading a deployment made before book uploads

If `digibook-api` was already live before book uploads (the release that added `0002_books.sql`), do these two dashboard steps **before** merging, then merge as usual:

1. Create the R2 bucket `digibook-books` (section 2, "R2 bucket").
2. Neon → **SQL Editor** → run `select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') as file_key_secret;` and add the result to `digibook-api` as the secret `FILE_KEY_SECRET` (section 3). Keep a copy in your password manager.

The merge then deploys as usual. Its build log shows `2 migration(s) applied.` (books, then reading and plans). Stripe, cloud voices and the daily job need nothing before the merge: set them up afterwards with sections 10 to 12, in any order.

## Database changes

Migrations are plain SQL files in `packages/db/migrations`, named `0002_what_it_does.sql` and so on. On every production deploy of `digibook-api`, `pnpm db:migrate` applies the new ones in order, each in its own transaction, before the new code goes live.

- Never edit a migration that has run. The migrator stores each file's checksum and stops the deploy if an applied file changed. Add a new file instead.
- New code goes live after the migration, while old code may still be answering for a few seconds. Keep each migration safe for the code that is already running: add columns and tables first, start using them in the same release, and drop old ones in a later release.
- A failed migration rolls back and stops the deploy, so the old code keeps running against the old schema. Fix it in a new commit.
- Two deploys at once can't race: the migrator holds a Postgres advisory lock while it runs.

## Local development (developers only)

Not needed to deploy. See the README. `pnpm db:test` runs every migration twice on a throwaway PostgreSQL 16 and then the API's sign-in and admin tests against it (needs the PostgreSQL server binaries).

## Release safety

- Cloudflare only deploys a build whose type checks and tests passed.
- Only the production deploy runs migrations. Pull request and branch builds upload a preview version without touching the database.
- `DATABASE_URL_MIGRATE` is a build secret. The running API connects as `digibook_app` through Hyperdrive and has no rights to change the schema, the audit log, or the migrations table.
- Workers serve only their custom domains (`workers_dev` and `preview_urls` are off). The API and the admin Worker have no route at all.
- The admin portal shares a host with the landing page, so the landing page stays fully static with a strict CSP (`script-src 'self'`, no inline scripts, no third parties). Admin cookies are HttpOnly, SameSite=Strict and limited to `/admin`, admin sessions last 8 hours, and changes to people and settings ask for the passkey again after 15 minutes.
- Every page is first-party only: no CDNs, no Google Fonts, no trackers. Fonts are self-hosted, and GSAP and Lenis are bundled with the landing page.
