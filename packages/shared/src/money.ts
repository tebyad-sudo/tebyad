/**
 * Money is always an integer number of Iranian Rials (IRR) — never floats.
 * The database stores it as BIGINT; JS uses bigint for ledger math and
 * converts to number only for display (all realistic amounts fit safely).
 *
 * Toman is a display unit only: 1 Toman = 10 Rial.
 */

export type Rial = bigint;

export function rialToToman(amount: Rial): bigint {
  return amount / 10n;
}

export function tomanToRial(amount: bigint | number): Rial {
  return BigInt(amount) * 10n;
}

/** "۱۲۳٬۴۵۶ تومان" style formatting for the UI. */
export function formatToman(amount: Rial): string {
  return `${new Intl.NumberFormat('fa-IR').format(rialToToman(amount))} تومان`;
}

export interface DiscountRule {
  /** 1..100, or null when the code is a fixed amount. */
  percentOff: number | null;
  amountOffRial: Rial | null;
}

/**
 * Discount amount for a price. Percent discounts round DOWN to whole Rials so the
 * customer never gets more than the stated percent; a fixed amount never exceeds
 * the price (the payable amount is never negative).
 */
export function discountFor(price: Rial, rule: DiscountRule): Rial {
  if (price < 0n) throw new RangeError('price must not be negative');
  let off: Rial;
  if (rule.percentOff !== null) {
    if (!Number.isInteger(rule.percentOff) || rule.percentOff < 1 || rule.percentOff > 100) throw new RangeError('percentOff must be 1..100');
    off = (price * BigInt(rule.percentOff)) / 100n;
  } else if (rule.amountOffRial !== null) {
    if (rule.amountOffRial <= 0n) throw new RangeError('amountOffRial must be positive');
    off = rule.amountOffRial;
  } else {
    throw new RangeError('discount needs percentOff or amountOffRial');
  }
  return off > price ? price : off;
}
