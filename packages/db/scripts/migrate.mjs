// Applies packages/db/migrations/*.sql in order, each in its own transaction, and records them in schema_migrations.
// Runs on Cloudflare's deploy step for the API Worker (see docs/DEPLOYMENT.md), or by hand: pnpm db:migrate.
//
// DATABASE_URL_MIGRATE must be the Neon *owner* role on the direct (non-pooled) host. It is a build secret only;
// the running Worker never sees it.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const url = process.env.DATABASE_URL_MIGRATE;
if (!url) {
  console.error('DATABASE_URL_MIGRATE is not set. Add it as a build secret on the digibook-api Worker (docs/DEPLOYMENT.md, section 2).');
  process.exit(1);
}

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const files = (await readdir(dir)).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort();
const sql = postgres(url, { max: 1, onnotice: () => {}, connect_timeout: 30 });

try {
  // One deploy at a time: a second build waits here instead of racing the first.
  await sql`select pg_advisory_lock(hashtext('digibook_migrations'))`;
  await sql`create table if not exists schema_migrations (name text primary key, checksum text not null, applied_at timestamptz not null default now())`;
  const applied = new Map((await sql`select name, checksum from schema_migrations`).map((r) => [r.name, r.checksum]));

  let ran = 0;
  for (const file of files) {
    const body = await readFile(join(dir, file), 'utf8');
    const checksum = createHash('sha256').update(body).digest('hex');
    if (applied.has(file)) {
      if (applied.get(file) !== checksum) {
        throw new Error(`${file} was changed after it was applied. Add a new migration instead of editing an old one.`);
      }
      continue;
    }
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`insert into schema_migrations (name, checksum) values (${file}, ${checksum})`;
    });
    console.log(`applied ${file}`);
    ran++;
  }
  console.log(ran ? `${ran} migration(s) applied.` : 'Database is up to date.');
} catch (err) {
  console.error(`Migration failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
