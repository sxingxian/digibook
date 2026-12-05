import { appSettings, plans } from '@digibook/db';
import { and, asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppEnv } from '../http';
import { resolvePricingCopy } from '../pricing';

export const publicRoutes = new Hono<AppEnv>();

/**
 * Plans and words for the pricing page and the app, all set in the admin portal. Public fields only: no Stripe ids,
 * caps or flags. Cached for a minute, so an admin edit shows on the landing page within about a minute.
 */
publicRoutes.get('/plans', async (c) => {
  const db = c.get('db');
  const [rows, [s]] = await Promise.all([
    db
      .select({ code: plans.code, name: plans.name, interval: plans.interval, priceMinor: plans.priceMinor, currency: plans.currency, ttsCharsMonth: plans.ttsCharsMonth })
      .from(plans)
      .where(and(eq(plans.active, true), eq(plans.showOnPricing, true)))
      .orderBy(asc(plans.sort)),
    db.select({ pricingCopy: appSettings.pricingCopy }).from(appSettings).limit(1),
  ]);
  c.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  return c.json({ plans: rows, copy: resolvePricingCopy(s?.pricingCopy).copy });
});
