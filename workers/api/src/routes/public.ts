import { plans } from '@digibook/db';
import { and, asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppEnv } from '../http';

export const publicRoutes = new Hono<AppEnv>();

/** Plans shown on the pricing page and in the app. Prices are set in the admin portal. */
publicRoutes.get('/plans', async (c) => {
  const rows = await c
    .get('db')
    .select({ code: plans.code, name: plans.name, interval: plans.interval, priceMinor: plans.priceMinor, currency: plans.currency, ttsCharsMonth: plans.ttsCharsMonth })
    .from(plans)
    .where(and(eq(plans.active, true), eq(plans.showOnPricing, true)))
    .orderBy(asc(plans.sort));
  c.header('Cache-Control', 'public, max-age=300');
  return c.json({ plans: rows });
});
