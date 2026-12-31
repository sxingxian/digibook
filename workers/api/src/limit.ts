import type { Db } from '@digibook/db';
import { sql } from 'drizzle-orm';
import { fail } from './http';

/** At most `max` calls per `windowMs` for this key, or `max` of what `cost` counts. What would go over is not counted, so a smaller ask still fits. One statement, so parallel requests can't slip past together. Shares the sign-in limiter's table. */
export async function limit(db: Db, key: string, max: number, windowMs: number, message = 'That was a lot in a short time. Try again in a few minutes.', cost = 1): Promise<void> {
  if (cost > max) fail(429, 'slow_down', message);
  const now = Date.now();
  // last_request holds the start of the window here.
  const [row] = await db.execute<{ count: number }>(sql`
    insert into rate_limits (key, count, last_request) values (${key}, ${cost}, ${now})
    on conflict (key) do update set
      count = case when rate_limits.last_request < ${now - windowMs} then ${cost}::int else rate_limits.count + ${cost}::int end,
      last_request = case when rate_limits.last_request < ${now - windowMs} then ${now} else rate_limits.last_request end
      where rate_limits.last_request < ${now - windowMs} or rate_limits.count + ${cost}::int <= ${max}
    returning count`);
  if (!row) fail(429, 'slow_down', message);
}
