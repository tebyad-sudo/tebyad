import { describe, expect, it } from 'vitest';
import { effectivePriceRial, extendAccess } from './pricing.js';

const now = new Date('2027-01-10T12:00:00Z');
const day = 86_400_000;
const base = { priceRial: 1_000_000n, salePriceRial: 700_000n, saleStartsAt: new Date(now.getTime() - day), saleEndsAt: new Date(now.getTime() + day) };

describe('effectivePriceRial', () => {
  it('sale price inside the window', () => expect(effectivePriceRial(base, now)).toBe(700_000n));
  it('list price after the window', () => expect(effectivePriceRial({ ...base, saleEndsAt: now }, now)).toBe(1_000_000n));
  it('list price before the window', () => expect(effectivePriceRial({ ...base, saleStartsAt: new Date(now.getTime() + 1) }, now)).toBe(1_000_000n));
  it('open-ended sale', () => expect(effectivePriceRial({ ...base, saleStartsAt: null, saleEndsAt: null }, now)).toBe(700_000n));
  it('a sale price not below the list price is ignored', () => expect(effectivePriceRial({ ...base, salePriceRial: 1_000_000n }, now)).toBe(1_000_000n));
  it('no list price = not priced', () => expect(effectivePriceRial({ ...base, priceRial: null }, now)).toBeNull());
});

describe('extendAccess', () => {
  it('permanent when the product has no access length', () => expect(extendAccess(null, null, now)).toBeNull());
  it('first purchase runs from now', () => expect(extendAccess(null, 30, now)).toEqual(new Date(now.getTime() + 30 * day)));
  it('early renewal extends from the old end', () => {
    const end = new Date(now.getTime() + 5 * day);
    expect(extendAccess({ endsAt: end }, 30, now)).toEqual(new Date(end.getTime() + 30 * day));
  });
  it('late renewal runs from now', () => expect(extendAccess({ endsAt: new Date(now.getTime() - day) }, 30, now)).toEqual(new Date(now.getTime() + 30 * day)));
  it('permanent ownership stays permanent', () => expect(extendAccess({ endsAt: null }, 30, now)).toBeNull());
});
