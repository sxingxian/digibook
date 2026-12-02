import { plans, stripeEvents, subscriptions, SUB_STATUSES, users } from '@digibook/db';
import { and, asc, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { audit } from '../audit';
import type { Tx } from '../db';
import { fail, type AppEnv } from '../http';
import { planFor, subscriptionActive } from '../plan';
import { stripe, StripeError, verifyWebhook } from '../stripe';

type C = Context<AppEnv>;
export const billingRoutes = new Hono<AppEnv>();

billingRoutes.use('*', async (c, next) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  await next();
});

function stripeFailed(err: unknown): never {
  if (err instanceof StripeError) {
    console.error(JSON.stringify({ msg: 'stripe', status: err.status, error: err.message }));
    fail(503, 'billing_unavailable', err.status === 503 ? err.message : 'Payments are not available right now. Try again in a moment.');
  }
  throw err;
}

billingRoutes.get('/', async (c) => {
  const user = c.get('me')!.user;
  const db = c.get('db');
  const plan = await planFor(db, user);
  const rows = await db
    .select({ id: plans.id, name: plans.name, interval: plans.interval, priceMinor: plans.priceMinor, currency: plans.currency, ttsCharsMonth: plans.ttsCharsMonth, priceId: plans.stripePriceId })
    .from(plans)
    .where(and(eq(plans.code, 'plus'), eq(plans.active, true)))
    .orderBy(asc(plans.sort));
  return c.json({
    plan,
    enabled: Boolean(c.env.STRIPE_SECRET_KEY),
    plans: rows.map(({ priceId, ...p }) => ({ ...p, available: Boolean(priceId) })),
  });
});

/** The Stripe customer for this reader, created on first checkout. */
async function customerFor(c: C): Promise<string> {
  const user = c.get('me')!.user;
  const db = c.get('db');
  const [row] = await db.select({ id: subscriptions.stripeCustomerId }).from(subscriptions).where(eq(subscriptions.userId, user.id)).limit(1);
  if (row) return row.id;
  const customer = await stripe<{ id: string }>(c.env, 'POST', 'customers', { email: user.email, metadata: { user_id: user.id } }, `customer-${user.id}`).catch(stripeFailed);
  await db.insert(subscriptions).values({ userId: user.id, stripeCustomerId: customer.id }).onConflictDoNothing();
  const [saved] = await db.select({ id: subscriptions.stripeCustomerId }).from(subscriptions).where(eq(subscriptions.userId, user.id)).limit(1);
  return saved!.id;
}

billingRoutes.post('/checkout', async (c) => {
  const parsed = z.object({ planId: z.uuid() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) fail(400, 'invalid', 'Pick a plan.');
  const user = c.get('me')!.user;
  const db = c.get('db');
  const [plan] = await db.select().from(plans).where(and(eq(plans.id, parsed.data.planId), eq(plans.code, 'plus'), eq(plans.active, true))).limit(1);
  if (!plan?.stripePriceId) fail(404, 'no_plan', 'That plan is not available.');
  const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.userId, user.id)).limit(1);
  if (sub && subscriptionActive(sub.status, sub.currentPeriodEnd)) fail(409, 'already_plus', 'You already have Plus. Change or cancel it under Manage billing.');
  const customer = await customerFor(c);
  const session = await stripe<{ url: string }>(c.env, 'POST', 'checkout/sessions', {
    mode: 'subscription',
    customer,
    client_reference_id: user.id,
    line_items: [{ price: plan.stripePriceId, quantity: 1 }],
    subscription_data: { metadata: { user_id: user.id } },
    allow_promotion_codes: true,
    success_url: `${c.env.APP_URL}/settings?billing=done#plan`,
    cancel_url: `${c.env.APP_URL}/settings#plan`,
  }).catch(stripeFailed);
  if (!session.url?.startsWith('https://checkout.stripe.com/')) fail(503, 'billing_unavailable', 'Payments are not available right now. Try again in a moment.');
  return c.json({ url: session.url });
});

billingRoutes.post('/portal', async (c) => {
  const user = c.get('me')!.user;
  const [sub] = await c.get('db').select().from(subscriptions).where(eq(subscriptions.userId, user.id)).limit(1);
  if (!sub) fail(404, 'no_customer', 'There is no billing to manage yet.');
  const session = await stripe<{ url: string }>(c.env, 'POST', 'billing_portal/sessions', { customer: sub.stripeCustomerId, return_url: `${c.env.APP_URL}/settings#plan` }).catch(stripeFailed);
  if (!session.url?.startsWith('https://billing.stripe.com/')) fail(503, 'billing_unavailable', 'Payments are not available right now. Try again in a moment.');
  return c.json({ url: session.url });
});

// ===== Webhook =====

interface StripeSubscription {
  id: string;
  customer: string;
  status: string;
  cancel_at: number | null;
  current_period_end?: number;
  metadata?: Record<string, string>;
  items: { data: { current_period_end?: number; price: { id: string; metadata?: Record<string, string> } }[] };
}

const toDate = (s: number | null | undefined) => (s ? new Date(s * 1000) : null);

async function applySubscription(tx: Tx, s: StripeSubscription, deleted: boolean): Promise<string | null> {
  const item = s.items.data[0];
  const planId = item?.price.metadata?.plan_id;
  const [plan] = planId && z.uuid().safeParse(planId).success
    ? await tx.select({ id: plans.id }).from(plans).where(eq(plans.id, planId)).limit(1)
    : item
      ? await tx.select({ id: plans.id }).from(plans).where(eq(plans.stripePriceId, item.price.id)).limit(1)
      : [];
  const status = deleted ? 'canceled' : ((SUB_STATUSES as readonly string[]).includes(s.status) ? (s.status as (typeof SUB_STATUSES)[number]) : 'none');
  const values = {
    stripeSubscriptionId: s.id,
    planId: plan?.id ?? null,
    status,
    // Newer Stripe versions keep the period on the subscription item.
    currentPeriodEnd: toDate(s.current_period_end ?? item?.current_period_end),
    cancelAt: toDate(s.cancel_at),
  };
  const [byCustomer] = await tx.update(subscriptions).set(values).where(eq(subscriptions.stripeCustomerId, s.customer)).returning({ userId: subscriptions.userId });
  if (byCustomer) return byCustomer.userId;
  // A customer made outside the app (for example in the Stripe dashboard) links through the user id in its metadata.
  const userId = s.metadata?.user_id;
  if (!userId || !z.uuid().safeParse(userId).success) return null;
  const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return null;
  await tx
    .insert(subscriptions)
    .values({ userId, stripeCustomerId: s.customer, ...values })
    .onConflictDoUpdate({ target: subscriptions.userId, set: { stripeCustomerId: s.customer, ...values } });
  return userId;
}

billingRoutes.post('/webhook', async (c) => {
  const secret = c.env.STRIPE_WEBHOOK_SECRET;
  const body = await c.req.text();
  if (!secret || !(await verifyWebhook(secret, c.req.header('Stripe-Signature') ?? null, body))) fail(400, 'bad_signature', 'Signature check failed.');
  const event = JSON.parse(body) as { id: string; type: string; data: { object: Record<string, unknown> } };
  const db = c.get('db');
  const changed = await db.transaction(async (tx) => {
    const [fresh] = await tx.insert(stripeEvents).values({ id: event.id, type: event.type }).onConflictDoNothing().returning({ id: stripeEvents.id });
    if (!fresh) return null; // Already handled.
    if (event.type.startsWith('customer.subscription.')) {
      const s = event.data.object as unknown as StripeSubscription;
      const userId = await applySubscription(tx, s, event.type === 'customer.subscription.deleted');
      return userId ? { userId, status: event.type === 'customer.subscription.deleted' ? 'canceled' : s.status } : null;
    }
    return null;
  });
  if (changed) {
    await audit(db, c.env, c.req.raw, { id: null, role: 'stripe' }, 'billing.subscription', { targetType: 'user', targetId: changed.userId, metadata: { status: changed.status, event: event.type } });
  }
  return c.json({ received: true });
});
