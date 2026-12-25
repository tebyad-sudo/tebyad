/** Pure pricing and access-length rules for products (DEC-066). Unit tested in pricing.spec.ts. */

export interface PriceFields {
  priceRial: bigint | null;
  salePriceRial: bigint | null;
  saleStartsAt: Date | null;
  saleEndsAt: Date | null;
}

export function saleActive(p: PriceFields, now: Date): boolean {
  if (p.salePriceRial === null || p.priceRial === null || p.salePriceRial >= p.priceRial) return false;
  if (p.saleStartsAt && now < p.saleStartsAt) return false;
  if (p.saleEndsAt && now >= p.saleEndsAt) return false;
  return true;
}

/** What a buyer pays now before discount codes; null = not priced. */
export function effectivePriceRial(p: PriceFields, now: Date): bigint | null {
  if (p.priceRial === null) return null;
  return saleActive(p, now) ? p.salePriceRial! : p.priceRial;
}

/**
 * End of access after one more purchase. null = permanent (no accessDays, or the
 * user already owns it permanently). A renewal before expiry extends from the old
 * end, so nobody loses days by renewing early.
 */
export function extendAccess(current: { endsAt: Date | null } | null, accessDays: number | null, now: Date): Date | null {
  if (accessDays === null) return null;
  if (current && current.endsAt === null) return null;
  const from = current?.endsAt && current.endsAt > now ? current.endsAt : now;
  return new Date(from.getTime() + accessDays * 86_400_000);
}
