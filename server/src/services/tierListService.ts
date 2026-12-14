import { getPool } from '../db/connection.js';
import { queryOne, run } from '../utils/dbHelpers.js';

interface TierEntry {
  name: string;
  tier: number;
}

// Last-resort tiers for when masterduelmeta.com can't be reached. Live tiers
// come from MDM power (deriveTier in syncService) and this list must never
// override them: it is a hand-made snapshot that goes stale as the meta moves.
// Applied after every sync, it once kept Dracotail (power 5.0) at Tier 1.
export const FALLBACK_TIERS: readonly TierEntry[] = [
  { name: 'Dracotail', tier: 1 },
  { name: 'Mitsurugi Engine', tier: 1 },
  { name: 'Ryzeal Mitsurugi', tier: 1 },
  { name: 'Yummy Engine', tier: 1 },
  { name: 'K9 Engine', tier: 1 },
  { name: 'Radiant Typhoon', tier: 2 },
  { name: 'Vanquish Soul K9', tier: 2 },
  { name: 'Mitsurugi Yummy', tier: 3 },
  { name: 'Solfachord Yummy', tier: 3 },
  { name: 'White Forest Azamina', tier: 3 },
  { name: 'Yummy', tier: 3 },
];

/**
 * Writes FALLBACK_TIERS into deck_types, but only when no deck has an MDM
 * power at all: MDM was unreachable or returned nothing, and no earlier sync
 * left live data to keep. Returns the number of decks written.
 */
export async function applyFallbackTiers(): Promise<number> {
  const pool = getPool();
  if (await queryOne(pool, 'SELECT 1 FROM deck_types WHERE power IS NOT NULL LIMIT 1')) return 0;

  for (const entry of FALLBACK_TIERS) {
    const existing = await queryOne(pool, 'SELECT id FROM deck_types WHERE LOWER(name) = LOWER($1)', [entry.name]);
    if (existing) {
      await run(pool, 'UPDATE deck_types SET tier = $1 WHERE LOWER(name) = LOWER($2)', [entry.tier, entry.name]);
    } else {
      await run(pool, `INSERT INTO deck_types (id, name, tier, power, updated_at)
        VALUES ($1, $2, $3, NULL, extract(epoch from now())::bigint)
        ON CONFLICT (id) DO NOTHING`,
        [entry.name.toLowerCase().replace(/\s+/g, '-'), entry.name, entry.tier]);
    }
  }

  console.warn(`[TierList] No MDM power data — using ${FALLBACK_TIERS.length} hard-coded fallback tiers`);
  return FALLBACK_TIERS.length;
}
