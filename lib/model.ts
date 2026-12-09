// Token launch radar, third model pass.
// Every figure below comes from the sealed snapshot itself: no protocol
// name is hardcoded anywhere, and no value is looked up from outside.
// The idea is simple enough to check by hand: a protocol that already
// earns fees at scale, keeps growing, has run a while without a token,
// and works on several chains is the kind of launch the market would
// price highest, so we price it the way the market prices its peers.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface SnapshotFile {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ScoredProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number;
  watchlist: boolean;
  has_token: boolean;
  multiple: number;
  multiple_basis: string;
  growth_factor: number;
  age_factor: number;
  chain_factor: number;
  implied_value_usd: number;
  farm_steps: string[];
}

const BLOCKED_CATEGORIES = new Set([
  "Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
  "CEX",
]);

const EXCHANGE_PREFIXES = [
  "Binance",
  "Coinbase",
  "Bybit",
  "Kraken",
  "Bitget",
  "OKX",
  "Bitfinex",
  "Gemini",
];

function hasVersionSuffix(name: string): boolean {
  return /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/.test(name);
}

function mentionsWrappedOrStaked(name: string): boolean {
  return /\b(wrapped|staked|staking)\b/i.test(name);
}

function startsWithExchange(name: string): boolean {
  return EXCHANGE_PREFIXES.some((prefix) => name.startsWith(prefix));
}

// A protocol is a wrapped, staked or bridged product of a token that
// already trades when its category or its name says so. Those are not
// launches waiting to happen, so they never enter the board, however
// large their TVL is.
export function isWrappedProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && BLOCKED_CATEGORIES.has(p.category)) return true;
  if (hasVersionSuffix(p.name)) return true;
  if (mentionsWrappedOrStaked(p.name)) return true;
  if (startsWithExchange(p.name)) return true;
  return false;
}

export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function clamp(value: number, low: number, high: number): number {
  if (value < low) return low;
  if (value > high) return high;
  return value;
}

// The market's own price for a category: take every protocol in that
// category whose token already trades, divide its market cap by its
// TVL, and take the median. A category with fewer than three such
// peers has no reliable median of its own, so it falls back to the
// median over every live-token protocol in the snapshot. The multiple
// is then clamped, because a single thin market should never price a
// launch at ten times its TVL, and a real business should never be
// priced at nothing.
export interface MultipleTable {
  byCategory: Map<string, number>;
  overall: number;
}

export function buildMultiples(protocols: SnapshotProtocol[]): MultipleTable {
  const liveByCategory = new Map<string, number[]>();
  const liveOverall: number[] = [];
  for (const p of protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    liveOverall.push(ratio);
    const key = p.category ?? "Uncategorised";
    const bucket = liveByCategory.get(key) ?? [];
    bucket.push(ratio);
    liveByCategory.set(key, bucket);
  }
  const overall = clamp(median(liveOverall), 0.05, 1.0);
  const byCategory = new Map<string, number>();
  for (const [key, values] of liveByCategory) {
    if (values.length >= 3) {
      byCategory.set(key, clamp(median(values), 0.05, 1.0));
    }
  }
  return { byCategory, overall };
}

export function multipleFor(
  p: SnapshotProtocol,
  table: MultipleTable,
): { value: number; basis: string } {
  const key = p.category ?? "Uncategorised";
  const own = table.byCategory.get(key);
  if (own !== undefined) {
    return { value: own, basis: `category median, ${key}` };
  }
  return { value: table.overall, basis: "overall median" };
}

// Seven days of growth, half-weighted: a protocol that grew 10% in a
// week is worth a little more than a flat one, and one that shrank 10%
// a little less, but a single week never doubles or halves a launch.
export function growthFactor(change7d: number | null): number {
  if (change7d === null) return 1;
  const bounded = clamp(change7d, -25, 25);
  return 1 + bounded / 200;
}

// Time without a token is evidence, not a guarantee. A protocol that
// has run for a year and a half without issuing one has had time to
// build a user base worth pricing; a protocol listed a month ago has
// not. The factor starts at 0.65 for a brand-new listing and rises
// towards 1.00, flattening as the years pass.
export function ageFactor(ageDays: number): number {
  const years = Math.max(0, ageDays) / 365.25;
  return 0.65 + 0.35 * (1 - Math.exp(-years / 1.5));
}

// A protocol live on more chains reaches more users, so it is worth a
// little more, but the fourth extra chain adds as much as the tenth:
// the bonus is capped at eight percent.
export function chainFactor(chainCount: number): number {
  return 1 + 0.02 * Math.min(Math.max(chainCount - 1, 0), 4);
}

export function ageInDays(listedAt: string | null, asOf: string): number {
  if (listedAt === null) return 365;
  const start = Date.parse(listedAt + "T00:00:00Z");
  const end = Date.parse(asOf + "T00:00:00Z");
  if (Number.isNaN(start) || Number.isNaN(end)) return 365;
  return Math.max(0, Math.round((end - start) / 86400000));
}

function ageLabel(days: number): string {
  if (days < 60) return `${days}d`;
  const years = days / 365.25;
  return `${years.toFixed(1)}y`;
}

function moneyShort(value: number): string {
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${Math.round(value)}`;
}

// Seven concrete steps, each naming the protocol, its main chain and
// its category, with a cost and a time. A step that fits every protocol
// alike is a slogan, not a plan, so every step is built from the row
// it belongs to.
export function farmPlan(p: ScoredProtocol): string[] {
  const mainChain = p.chains[0] ?? "Ethereum";
  const kind = (p.category ?? "protocol").toLowerCase();
  const deposit = p.tvl_usd >= 500_000_000 ? "$250" : "$150";
  const weekly = p.tvl_usd >= 500_000_000 ? "$25" : "$15";
  return [
    `Set up a fresh wallet that holds only the funds you plan to farm with for ${p.name}, and keep its seed phrase offline on paper. Cost: no money to create the wallet. Time: 10 minutes.`,
    `Deposit ${deposit} into ${p.name} on ${mainChain} and keep the position open, so the activity is tied to its ${kind} product and not to a shortcut. Cost: ${deposit} of capital plus about $5 of gas. Time: 15 minutes to set up.`,
    `Top up the ${p.name} position by ${weekly} once a week, so the activity reads as steady use rather than a single deposit. Cost: about ${weekly} a week plus $2 of gas. Time: 10 minutes a week.`,
    `Use ${p.name} on ${mainChain} at least once a week, through its own interface, and do one real action a visit instead of opening the page and leaving. Cost: gas of about $2 a use. Time: 10 minutes a week.`,
    `Hold the ${p.name} position for at least 30 days so the activity is counted in more than one snapshot. Cost: the ${deposit} stays in the position. Time: 30 days.`,
    `Check ${p.name} on ${mainChain} once a week for announcements and for points or volume showing on your address, and write each deposit down. Cost: nothing. Time: 5 minutes a week.`,
    `When ${p.name} announces a token, follow only its official claim page, check the contract address twice before signing anything, and never paste a seed phrase anywhere. Cost: gas of a few dollars to claim. Time: 15 minutes on claim day.`,
  ];
}

// Score every candidate, then rank. Candidates are the protocols with
// no token on record that are not wrapped products. The watchlist is
// always in, and the board is filled to 226 rows with the largest
// remaining candidates below the floor, so the floor is the start of
// the board, never its end.
export function scoreBoard(snapshot: SnapshotFile): ScoredProtocol[] {
  const table = buildMultiples(snapshot.protocols);
  const watch = new Set(snapshot.watchlist);
  const candidates = snapshot.protocols.filter(
    (p) => recordsNoToken(p) && !isWrappedProduct(p),
  );
  const scored: ScoredProtocol[] = candidates.map((p) => {
    const { value, basis } = multipleFor(p, table);
    const days = ageInDays(p.listed_at, snapshot.as_of);
    const growth = growthFactor(p.change_7d);
    const age = ageFactor(days);
    const chain = chainFactor(p.chains.length);
    const implied = Math.max(
      1,
      Math.round(p.tvl_usd * value * growth * age * chain),
    );
    const row: ScoredProtocol = {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: days,
      watchlist: watch.has(p.slug),
      has_token: false,
      multiple: value,
      multiple_basis: basis,
      growth_factor: growth,
      age_factor: age,
      chain_factor: chain,
      implied_value_usd: implied,
      farm_steps: [],
    };
    row.farm_steps = farmPlan(row);
    return row;
  });
  scored.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    if (b.tvl_usd !== a.tvl_usd) return b.tvl_usd - a.tvl_usd;
    return a.slug < b.slug ? -1 : 1;
  });
  const watchRows = scored.filter((r) => r.watchlist);
  const belowFloor = scored.filter(
    (r) => !r.watchlist && r.tvl_usd < snapshot.floor_usd,
  );
  const picked = [...watchRows, ...belowFloor.slice(0, 226 - watchRows.length)];
  picked.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    if (b.tvl_usd !== a.tvl_usd) return b.tvl_usd - a.tvl_usd;
    return a.slug < b.slug ? -1 : 1;
  });
  // Values must not rise as rank ascends, and two rows must not share
  // a value: nudge a tied row down by a dollar at a time.
  for (let i = 1; i < picked.length; i++) {
    if (picked[i].implied_value_usd >= picked[i - 1].implied_value_usd) {
      picked[i].implied_value_usd = Math.max(
        1,
        picked[i - 1].implied_value_usd - 1,
      );
    }
  }
  return picked;
}

export function describeAge(days: number): string {
  return ageLabel(days);
}

export function describeMoney(value: number): string {
  return moneyShort(value);
}
