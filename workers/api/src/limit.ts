import type { Db } from '@digibook/db';
import { sql } from 'drizzle-orm';
import { fail } from './http';

/** At most `max` calls per `windowMs` for this key. One statement, so parallel requests can't slip past together. Shares the sign-in limiter's table. */
export async function limit(db: Db, key: string, max: number, windowMs: number, message = 'That was a lot in a short time. Try again in a few minutes.'): Promise<void> {
  const now = Date.now();
  // last_request holds the start of the window here.
  const [row] = await db.execute<{ count: number }>(sql`
    insert into rate_limits (key, count, last_request) values (${key}, 1, ${now})
    on conflict (key) do update set
      count = case when rate_limits.last_request < ${now - windowMs} then 1 else rate_limits.count + 1 end,
      last_request = case when rate_limits.last_request < ${now - windowMs} then ${now} else rate_limits.last_request end
    returning count`);
  if ((row?.count ?? 0) > max) fail(429, 'slow_down', message);
}
