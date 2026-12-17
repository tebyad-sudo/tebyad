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
