import { describe, expect, it } from 'vitest';
import { DEFAULT_PRICING_COPY, pricingCopySchema, resolvePricingCopy } from '../src/pricing';

describe('pricing page words', () => {
  it('accepts the defaults', () => {
    expect(pricingCopySchema.safeParse(DEFAULT_PRICING_COPY).success).toBe(true);
  });

  it('refuses markup, line breaks, empty and long values', () => {
    const bad = (patch: object) => pricingCopySchema.safeParse({ ...DEFAULT_PRICING_COPY, ...patch }).success;
    expect(bad({ heading: '<script>x</script>' })).toBe(false);
    expect(bad({ footnote: 'one\ntwo' })).toBe(false);
    expect(bad({ heading: '   ' })).toBe(false);
    expect(bad({ heading: 'x'.repeat(121) })).toBe(false);
    expect(bad({ plus: { ...DEFAULT_PRICING_COPY.plus, features: Array(9).fill('ok') } })).toBe(false);
    expect(bad({ free: { ...DEFAULT_PRICING_COPY.free, features: [] } })).toBe(false);
  });

  it('drops unknown fields so only known words are served', () => {
    const parsed = pricingCopySchema.parse({ ...DEFAULT_PRICING_COPY, stripeKey: 'sk_x' });
    expect('stripeKey' in parsed).toBe(false);
  });

  it('falls back to the defaults for nothing saved or a broken value', () => {
    expect(resolvePricingCopy(null)).toEqual({ copy: DEFAULT_PRICING_COPY, isDefault: true });
    expect(resolvePricingCopy({ heading: 1 })).toEqual({ copy: DEFAULT_PRICING_COPY, isDefault: true });
    const edited = { ...DEFAULT_PRICING_COPY, heading: 'Read anywhere.' };
    expect(resolvePricingCopy(edited)).toEqual({ copy: edited, isDefault: false });
  });
});
