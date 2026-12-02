import { appSettings, plans, subscriptions } from '@digibook/db';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '@digibook/db';
import type { Tx } from './db';
import { isStaff } from './policy';

/** A failed payment keeps Plus working for this long after the paid period ends, while Stripe retries the card. */
export const GRACE_MS = 7 * 86400_000;

export interface PlanState {
  /** Plus features (hosted storage when the admin allows it, cloud voices). Staff always count as Plus. */
  plus: boolean;
  status: string;
  planName: string | null;
  interval: 'month' | 'year' | null;
  currentPeriodEnd: Date | null;
  cancelAt: Date | null;
  /** Cloud voice characters a month. */
  ttsChars: number;
  hasCustomer: boolean;
}

/** Pure rule, so it is easy to test: whether a subscription counts as paid right now. */
export function subscriptionActive(status: string, periodEnd: Date | null, now = Date.now()): boolean {
  if (status === 'active' || status === 'trialing') return true;
  if (status === 'past_due' && periodEnd) return now < periodEnd.getTime() + GRACE_MS;
  return false;
}

/** The reader's plan, computed on the server from Stripe's webhooks. Never taken from the browser. */
export async function planFor(db: Db | Tx, user: { id: string; role: string }): Promise<PlanState> {
  const [row] = await db
    .select({ sub: subscriptions, plan: plans })
    .from(subscriptions)
    .leftJoin(plans, eq(plans.id, subscriptions.planId))
    .where(eq(subscriptions.userId, user.id))
    .limit(1);
  const paid = row ? subscriptionActive(row.sub.status, row.sub.currentPeriodEnd) : false;
  let ttsChars = paid ? (row?.plan?.ttsCharsMonth ?? 0) : 0;
  if (isStaff(user.role) && !paid) {
    const [best] = await db.select({ n: sql<number>`coalesce(max(${plans.ttsCharsMonth}), 0)::int` }).from(plans).where(eq(plans.code, 'plus'));
    ttsChars = best?.n ?? 0;
  }
  return {
    plus: paid || isStaff(user.role),
    status: row?.sub.status ?? 'none',
    planName: paid ? (row?.plan?.name ?? 'Plus') : null,
    interval: paid ? (row?.plan?.interval ?? null) : null,
    currentPeriodEnd: row?.sub.currentPeriodEnd ?? null,
    cancelAt: row?.sub.cancelAt ?? null,
    ttsChars,
    hasCustomer: Boolean(row),
  };
}

/** Whether this reader may put books on digibook's hosted storage, and their cap and use. */
export async function hostedAccess(tx: Tx, user: { id: string; role: string }) {
  const [s] = await tx.select({ mode: appSettings.hostedStorage, cap: appSettings.hostedCapBytes }).from(appSettings).limit(1);
  const mode = s?.mode ?? 'staff';
  const allowed =
    mode === 'everyone' || (mode !== 'off' && isStaff(user.role)) || (mode === 'plus' && (await planFor(tx, user)).plus);
  const [totals] = await tx.execute<{ hosted_bytes: string }>(sql`select hosted_bytes from storage_totals(${user.id})`);
  return { allowed, mode, cap: s?.cap ?? null, used: Number(totals?.hosted_bytes ?? 0) };
}
