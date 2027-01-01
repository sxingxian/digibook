import { dropDraft } from './routes/editions';
import { appSettings, books, connect, stripeEvents, storageSources, users } from '@digibook/db';
import { and, asc, eq, inArray, isNotNull, lt, or, isNull, sql } from 'drizzle-orm';
import { audit } from './audit';
import { asSystem } from './db';
import { linkEmail, sendEmail } from './email';
import type { Env } from './env';
import { driverFor, StorageError, testDriver } from './storage';

/** Staff get an email when hosted books pass this (the free R2 allowance is 10 GB). */
export const HOSTED_ALERT_BYTES = 8 * 1000 ** 3;
// Workers Free allows 50 outbound requests per invocation, and this now shares one with a reader's request.
const STALE_LIMIT = 10;
const CHECK_LIMIT = 3;
const DAY_MS = 86400_000;
// Each Worker instance asks the database at most this often whether the daily run is due.
const PROBE_MS = 10 * 60_000;
let nextProbe = 0;

const SYSTEM = new Request('https://digibook.internal/daily-job', { headers: { 'User-Agent': 'digibook daily job' } });

/**
 * Runs the daily job when it is due. Called after each API response instead of a Cloudflare cron trigger. One
 * conditional update claims the run, so only the first request after 24 hours does the work. Never throws.
 */
export async function maybeDaily(env: Env): Promise<void> {
  const now = Date.now();
  if (now < nextProbe) return;
  nextProbe = now + PROBE_MS;
  try {
    const { db, end } = connect(env.HYPERDRIVE.connectionString);
    let claimed = false;
    try {
      const rows = await db
        .update(appSettings)
        .set({ dailyJobAt: sql`now()` })
        .where(and(eq(appSettings.id, 1), or(isNull(appSettings.dailyJobAt), lt(appSettings.dailyJobAt, sql`now() - interval '1 day'`))))
        .returning({ id: appSettings.id });
      claimed = rows.length > 0;
    } finally {
      await end();
    }
    if (claimed) await daily(env);
  } catch (err) {
    console.error(JSON.stringify({ msg: 'daily_job_failed', error: String(err) }));
  }
}

/** The daily job: tidy abandoned uploads, check readers' storage, warn about hosted space. */
export async function daily(env: Env): Promise<void> {
  const { db, end } = connect(env.HYPERDRIVE.connectionString);
  const log: Record<string, unknown> = {};
  try {
    // 1. Uploads abandoned for a day.
    const stale = await asSystem(db, (tx) =>
      tx
        .select({ book: books, source: storageSources })
        .from(books)
        .innerJoin(storageSources, eq(storageSources.id, books.sourceId))
        .where(and(eq(books.status, 'uploading'), lt(books.createdAt, new Date(Date.now() - DAY_MS))))
        .limit(STALE_LIMIT),
    );
    for (const { book, source } of stale) {
      if (book.uploadId) await (await driverFor(env, source)).abort(book.objectKey, book.uploadId).catch(() => {});
      await asSystem(db, async (tx) => (await tx.delete(books).where(eq(books.id, book.id)), await dropDraft(tx, book)));
    }
    log.staleUploads = stale.length;

    // 2. Readers' own storage: the ones checked longest ago. A source that starts failing gets its owner an email.
    const due = await asSystem(db, (tx) =>
      tx
        .select({ source: storageSources, email: users.email })
        .from(storageSources)
        .innerJoin(users, eq(users.id, storageSources.ownerId))
        .where(and(isNotNull(storageSources.ownerId), or(isNull(storageSources.lastCheckAt), lt(storageSources.lastCheckAt, new Date(Date.now() - 20 * 3600_000)))))
        .orderBy(asc(storageSources.lastCheckAt))
        .limit(CHECK_LIMIT),
    );
    let failing = 0;
    for (const { source, email } of due) {
      let ok = true;
      try {
        await testDriver(await driverFor(env, source));
      } catch (err) {
        if (!(err instanceof StorageError)) throw err;
        ok = false;
      }
      await asSystem(db, (tx) => tx.update(storageSources).set({ status: ok ? 'ok' : 'failing', lastCheckAt: new Date() }).where(eq(storageSources.id, source.id)));
      if (!ok) failing++;
      if (!ok && source.status === 'ok') {
        const mail = linkEmail({
          heading: 'Your storage stopped answering',
          body: `digibook couldn't write to "${source.name}" during its daily check. Books stored there won't open until it is back. Check that your NAS or bucket is online, then run Check in Settings.`,
          button: 'Open Settings',
          url: `${env.APP_URL}/settings#storage`,
          footer: 'We check each storage source once a day.',
        });
        await sendEmail(env, { to: email, subject: 'Your digibook storage failed its check', ...mail }).catch(() => {});
      }
    }
    log.sourcesChecked = due.length;
    log.sourcesFailing = failing;

    // 3. Hosted storage nearly full: tell staff, at most once a week.
    const [totals] = await db.execute<{ hosted_bytes: string }>(sql`select hosted_bytes from storage_totals()`);
    const hosted = Number(totals?.hosted_bytes ?? 0);
    const [s] = await db.select({ alertAt: appSettings.storageAlertAt }).from(appSettings).limit(1);
    if (hosted >= HOSTED_ALERT_BYTES && (!s?.alertAt || s.alertAt.getTime() < Date.now() - 7 * 86400_000)) {
      const staff = await db.select({ email: users.email }).from(users).where(inArray(users.role, ['owner', 'admin'])).limit(5);
      const gb = (hosted / 1000 ** 3).toFixed(1);
      const mail = linkEmail({
        heading: 'Hosted storage is nearly full',
        body: `Books on digibook's hosted storage now take ${gb} GB of the 10 GB free R2 allowance. Set a per-reader cap, limit hosted storage to Plus, or add storage before uploads start to cost money.`,
        button: 'Open the admin portal',
        url: `${env.ADMIN_URL}/settings`,
        footer: 'This reminder repeats once a week while hosted storage stays above 8 GB.',
      });
      for (const { email } of staff) await sendEmail(env, { to: email, subject: 'digibook hosted storage is above 8 GB', ...mail }).catch(() => {});
      await db.update(appSettings).set({ storageAlertAt: new Date() }).where(eq(appSettings.id, 1));
      log.storageAlert = gb;
    }

    // 4. Stripe event ids only need keeping while Stripe might retry (3 days).
    await db.delete(stripeEvents).where(lt(stripeEvents.receivedAt, new Date(Date.now() - 30 * 86400_000)));

    await audit(db, env, SYSTEM, { id: null, role: 'system' }, 'job.daily', { metadata: log });
  } finally {
    await end();
  }
}
