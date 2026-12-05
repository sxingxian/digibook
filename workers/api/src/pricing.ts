import { z } from 'zod';

/**
 * The words on the landing page pricing section. Prices, currency, the yearly saving and the voice quota are not here:
 * they come from the plans table, so the words can never disagree with what Stripe charges.
 */

// Plain text only: no control characters or angle brackets. The landing sets these with textContent, so this is a
// second wall, not the only one.
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\u0000-\u001f\u007f<>]*$/);

const features = z.array(text(120)).min(1).max(8);

export const pricingCopySchema = z.object({
  heading: text(120),
  free: z.object({ title: text(40), priceNote: text(40), features, cta: text(30) }),
  plus: z.object({ title: text(40), features, cta: text(30) }),
  footnote: text(400),
});

export type PricingCopy = z.infer<typeof pricingCopySchema>;

/** Matches the words built into apps/landing/src/pages/index.astro, which the landing shows if the API is down. */
export const DEFAULT_PRICING_COPY: PricingCopy = {
  heading: 'Free with your storage. Plus when you want us to hold it.',
  free: {
    title: 'Free',
    priceNote: 'forever',
    features: ['Your own NAS or S3-compatible bucket', 'DRM-free EPUB and PDF', "Voiceover with your device's voices", 'Sync, highlights, light and dark themes'],
    cta: 'Start free',
  },
  plus: {
    title: 'Plus',
    features: ['Everything in Free', 'Hosted storage on Cloudflare R2, nothing to set up', 'Protected EPUB with Readium LCP', 'Natural cloud voices, {voice} characters a month'],
    cta: 'Choose Plus',
  },
  footnote: 'Hosted storage is shared fairly across readers, and your account shows how much you use. Cancel any time; hosted books stay readable for 30 days so you can move them.',
};

/** Saved words, or the defaults when nothing is saved or a saved value no longer fits the schema. */
export function resolvePricingCopy(saved: unknown): { copy: PricingCopy; isDefault: boolean } {
  if (saved == null) return { copy: DEFAULT_PRICING_COPY, isDefault: true };
  const parsed = pricingCopySchema.safeParse(saved);
  return parsed.success ? { copy: parsed.data, isDefault: false } : { copy: DEFAULT_PRICING_COPY, isDefault: true };
}
