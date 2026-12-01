import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export * from './schema';
export { schema };

/**
 * One client per request, as Hyperdrive recommends: Hyperdrive keeps the real pool, so opening a "connection" here is
 * cheap. Call `end()` in waitUntil when the response is done.
 */
export function connect(connectionString: string) {
  const client = postgres(connectionString, { max: 5, fetch_types: false, prepare: true, connect_timeout: 10 });
  return { db: drizzle(client, { schema }), end: () => client.end({ timeout: 2 }) };
}

export type Db = ReturnType<typeof connect>['db'];
