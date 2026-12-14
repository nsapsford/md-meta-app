import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runFullSync } from './fullSyncService.js';
import { FALLBACK_TIERS } from './tierListService.js';

// The 2026-12-13 sync stored Dracotail (MDM power 5.0) and Ryzeal Mitsurugi
// (power 2.0) as Tier 1, because a hard-coded tier list was written over the
// tiers derived from MDM power. These tests run the real full sync against
// SQLite loaded from schema.sql; only the upstream sources are faked.

// ── SQLite stand-in for the Neon pool ──

let db: Database.Database;

/** Rewrites the few Postgres-only constructs that schema.sql and the sync use. */
const toSqlite = (sql: string) => sql
  .replace(/extract\s*\(\s*epoch\s+from\s+now\(\)\s*\)\s*::\s*(?:bigint|integer|int)\b/gi, "CAST(strftime('%s','now') AS INTEGER)")
  .replace(/\bSERIAL\s+PRIMARY\s+KEY\b/gi, 'INTEGER PRIMARY KEY AUTOINCREMENT');

function loadSchema(target: Database.Database) {
  const schema = readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8').replace(/--[^\n]*/g, '');
  for (const raw of schema.split(';')) {
    const stmt = raw.trim();
    if (!stmt) continue;
    // SQLite has no ADD COLUMN IF NOT EXISTS, so skip the ALTER when the column is already there.
    const alter = /^ALTER TABLE (\w+) ADD COLUMN IF NOT EXISTS (\w+)/i.exec(stmt);
    if (alter) {
      const columns = target.prepare(`PRAGMA table_info(${alter[1]})`).all() as { name: string }[];
      if (!columns.some((c) => c.name === alter[2])) target.exec(toSqlite(stmt.replace(/ IF NOT EXISTS/i, '')));
      continue;
    }
    target.exec(toSqlite(stmt));
  }
}

const pool = {
  async query(sql: string, params: unknown[] = []) {
    // Postgres placeholders are numbered ($1, reusable in any order); SQLite's `?` bind in sequence.
    const args: unknown[] = [];
    const stmt = db.prepare(toSqlite(sql).replace(/\$(\d+)/g, (_match, n: string) => {
      args.push(params[Number(n) - 1]);
      return '?';
    }));
    if (stmt.reader) return { rows: stmt.all(...args) };
    stmt.run(...args);
    return { rows: [] };
  },
};

vi.mock('../db/connection.js', () => ({ getPool: () => pool }));

// ── Upstream sources ──

const mdm = vi.hoisted(() => ({ getDeckTypes: vi.fn(), scrapeTierList: vi.fn() }));
vi.mock('./mdmService.js', () => ({
  getDeckTypes: mdm.getDeckTypes,
  scrapeTierList: mdm.scrapeTierList,
  getTopDecks: async () => [],
  getTournaments: async () => [],
}));

// The other sources return nothing, so their stages run without writing rows.
vi.mock('./ygoprodeckService.js', () => ({ getAllCards: async () => [], getArchetypes: async () => [] }));
vi.mock('./untappedService.js', () => ({ scrapeTierList: async () => [], getRankStats: async () => [] }));
vi.mock('./untappedAuthService.js', () => ({ getValidAccessToken: async () => null, invalidateToken: () => {} }));

// In-process HTTP response caches: re-warming them is not under test.
vi.mock('../routes/tierList.js', () => ({ invalidateTierListCache: () => {}, warmTierListCache: async () => {} }));
vi.mock('../routes/decks.js', () => ({ invalidateFeaturedCache: () => {}, warmFeaturedCache: async () => {} }));

// No request leaves the test: any other HTTP call fails as if offline.
vi.mock('axios', () => {
  const offline = () => Promise.reject(new Error('offline in tests'));
  return { default: { get: offline, post: offline, create: () => ({ get: offline, post: offline }) } };
});

// ── Fixtures and helpers ──

/** A deck type as MDM's /deck-types API returns it. */
const apiDeck = (name: string, tournamentPower: number) => ({
  _id: `mdm-${name.toLowerCase().replace(/\s+/g, '-')}`,
  name,
  tier: null,
  tournamentPower,
  tournamentPowerTrend: 0,
  popRank: 10,
  masterPopRank: 10,
  parsedOverview: '',
  thumbnailImage: null,
  tournamentStats: null,
  avgUrPrice: 0,
  avgSrPrice: 0,
});

function seedDeck(id: string, name: string, power: number | null, tier: number | null) {
  db.prepare('INSERT INTO deck_types (id, name, power, tier) VALUES (?, ?, ?, ?)').run(id, name, power, tier);
}

/** deck_types rows as { name: tier }. */
function tiersOf(where = ''): Record<string, number | null> {
  const rows = db.prepare(`SELECT name, tier FROM deck_types ${where}`).all() as { name: string; tier: number | null }[];
  return Object.fromEntries(rows.map((r) => [r.name, r.tier]));
}

const MDM_DOWN = new Error('connect ETIMEDOUT');

beforeEach(() => {
  db = new Database(':memory:');
  loadSchema(db);
  mdm.getDeckTypes.mockReset();
  mdm.scrapeTierList.mockReset().mockResolvedValue([]);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

describe('full sync: deck tiers', () => {
  it('stores the tier MDM power implies for every deck MDM rates', async () => {
    // Dracotail's and Ryzeal Mitsurugi's powers are from the 2026-12-13 sync;
    // the rest are illustrative and sit on or near each tier cut-off.
    mdm.getDeckTypes.mockResolvedValue([
      apiDeck('Dracotail', 5.0),
      apiDeck('Ryzeal Mitsurugi', 2.0),
      apiDeck('Radiant Typhoon', 11.0), // the website's 12.0 replaces this
      apiDeck('Vanquish Soul K9', 7.0),
      apiDeck('White Forest Azamina', 8.5),
      apiDeck('Solfachord Yummy', 6.9),
      apiDeck('Mitsurugi Yummy', 3.0),
      apiDeck('Yummy', 1.5),
      apiDeck('Maliss', 14.2),
    ]);
    // The tier-list page also rates engine decks that the API doesn't list.
    mdm.scrapeTierList.mockResolvedValue([
      { name: 'Mitsurugi Engine', tier: 1, power: 13.0 },
      { name: 'Radiant Typhoon', tier: 1, power: 12.0 },
      { name: 'K9 Engine', tier: 2, power: 7.5 },
      { name: 'Yummy Engine', tier: 3, power: 4.0 },
    ]);

    const result = await runFullSync();

    expect(result.errors).toEqual([]);
    // MDM's cut-offs: power >= 12 is Tier 1, >= 7 Tier 2, >= 3 Tier 3, anything lower is untiered.
    // Trailing comments give the tier the hard-coded list used to force instead.
    expect(tiersOf('WHERE power IS NOT NULL')).toEqual({
      'Dracotail': 3, // was 1
      'K9 Engine': 2, // was 1
      'Maliss': 1,
      'Mitsurugi Engine': 1,
      'Mitsurugi Yummy': 3,
      'Radiant Typhoon': 1, // was 2
      'Ryzeal Mitsurugi': null, // was 1
      'Solfachord Yummy': 3,
      'Vanquish Soul K9': 2,
      'White Forest Azamina': 2, // was 3
      'Yummy': null, // was 3
      'Yummy Engine': 3, // was 1
    });
  });

  it('leaves a deck untiered once MDM stops rating it', async () => {
    seedDeck('scraped-k9-engine', 'K9 Engine', 7.5, 2); // rated by an earlier sync
    mdm.getDeckTypes.mockResolvedValue([apiDeck('Dracotail', 5.0)]);

    await runFullSync();

    expect(tiersOf()).toEqual({ 'Dracotail': 3, 'K9 Engine': null });
  });
});

describe('full sync: deck tiers when MDM has none to give', () => {
  const fallback = () => Object.fromEntries(FALLBACK_TIERS.map((e) => [e.name, e.tier]));

  it('falls back to the hard-coded tiers when MDM is unreachable', async () => {
    mdm.getDeckTypes.mockRejectedValue(MDM_DOWN);

    await runFullSync();

    expect(tiersOf()).toEqual(fallback());
  });

  it('falls back to the hard-coded tiers when MDM returns no deck data', async () => {
    mdm.getDeckTypes.mockResolvedValue([]);
    mdm.scrapeTierList.mockRejectedValue(MDM_DOWN);

    await runFullSync();

    expect(tiersOf()).toEqual(fallback());
  });

  it('keeps the tiers of the last good sync when MDM is unreachable', async () => {
    seedDeck('mdm-dracotail', 'Dracotail', 5.0, 3);
    seedDeck('mdm-ryzeal-mitsurugi', 'Ryzeal Mitsurugi', 2.0, null);
    mdm.getDeckTypes.mockRejectedValue(MDM_DOWN);

    await runFullSync();

    expect(tiersOf()).toEqual({ 'Dracotail': 3, 'Ryzeal Mitsurugi': null });
  });

  it('still records the MDM sync as failed after falling back', async () => {
    mdm.getDeckTypes.mockRejectedValue(MDM_DOWN);

    const result = await runFullSync();

    expect(result.errors).toEqual([{ stage: 'mdm_deck_types', message: 'connect ETIMEDOUT' }]);
    expect(db.prepare(`SELECT status FROM sync_log WHERE source = 'mdm_deck_types'`).get()).toEqual({ status: 'failed' });
  });
});
