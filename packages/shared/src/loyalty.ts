/** Customer loyalty tiers (reference spec §8.1). Computed in the API; panel only. */
export const LOYALTY_TIERS = ['super_loyal', 'loyal', 'normal', 'disloyal'] as const;
export type LoyaltyTier = (typeof LOYALTY_TIERS)[number];
