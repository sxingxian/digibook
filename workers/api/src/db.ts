import type { Db } from '@digibook/db';
import { sql } from 'drizzle-orm';

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Runs `fn` in a transaction with app.user_id set, so the row-level security policies on books, reading_progress and
 * storage_sources (migrations/0002_books.sql) limit every query to this reader's rows.
 */
export function asUser<T>(db: Db, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
    return fn(tx);
  });
}

/**
 * As asUser, and also shows the books a family organiser shares with this reader (migrations/0015_family.sql). They can
 * be read, never changed. Use it where a book is read or where the reader's own notes and places are.
 */
export function asReader<T>(db: Db, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${userId}, true), set_config('app.family', 'on', true)`);
    return fn(tx);
  });
}

/**
 * Runs `fn` with app.system set, which the row-level security policies (migrations/0003) let see every reader's rows.
 * Only for the daily checks and the admin Files page; anything that changes data there is written to the audit log.
 */
export function asSystem<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.system', 'on', true)`);
    return fn(tx);
  });
}
