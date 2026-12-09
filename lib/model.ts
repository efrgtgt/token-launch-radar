// Token launch radar, model "radar-4".
//
// The value model is a comparables model, the same function for every
// protocol, with no list of names anywhere in it. A protocol's implied
// value is
//   TVL x comparable multiple x growth x maturity x chain spread
// where the comparable multiple is the median mcap/TVL of the live-token
// protocols in the same category (at least three of them), or the median
// over every live-token protocol when the category has fewer; growth is
// the protocol's own seven-day TVL change; maturity is how long it has
// run with no token on record; chain spread is how many chains it runs
// on. Every figure comes from the snapshot's ten fields.
//
// The board ranks every protocol the snapshot records with no token,
// except the products the watchlist rule itself sets aside: centralised
// exchanges, bridges, liquid staking and restaking, wrapped or staked
// products, version-suffixed names and exchange-prefixed names. That is
// the house's watchlist rule applied to the whole snapshot, so the board
// carries the watchlist (40) and every other rankable pre-token
// protocol, above the floor as well as below it.
//
// Farm plans are built from a playbook per product category: the core
// action, a second action and a weekly habit are different for a DEX, a
// lender, a CDP, an RWA vault and the rest, and every amount follows the
// protocol's own TVL tier and its first chain's gas. The plan is a
// starting point, not advice, and every step states its cost and time.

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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ScoredRow {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_years: number | null;
  multiple: number;
  multiple_basis: string;
  growth_mult: number;
  age_mult: number;
  chain_mult: number;
  implied_value_usd: number;
  watchlist: boolean;
  farm_steps: string[];
}

export interface BoardStats {
  as_of: string;
  floor_usd: number;
  watchlist_total: number;
  watchlist_covered: number;
  rows: number;
  below_floor: number;
  above_floor_non_watchlist: number;
  live_token_set_aside: number;
}

const EXCLUDED_CATEGORIES = new Set([
  "CEX",
  "Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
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

function hasToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

function isExcludedProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return true;
  if (/\s(V2|v2|2\.0|V3|v3|3\.0)\s*$/.test(p.name)) return true;
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return true;
  return false;
}

export function isRankable(p: SnapshotProtocol): boolean {
  return !hasToken(p) && !isExcludedProduct(p);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function ageYears(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const days =
    (Date.parse(asOf) - Date.parse(listedAt)) / (1000 * 60 * 60 * 24);
  if (!Number.isFinite(days) || days < 0) return 0;
  return days / 365.25;
}

function ageMult(age: number | null): number {
  if (age === null) return 0.8;
  return 0.65 + 0.35 * (1 - Math.exp(-age / 1.5));
}

function growthMult(change7d: number | null): number {
  if (change7d === null) return 1;
  return 1 + clamp(change7d, -25, 25) / 200;
}

function chainMult(chains: string[]): number {
  return 1 + 0.02 * Math.min(chains.length - 1, 4);
}

// Deposit tiers by TVL: the plan sizes the position to the protocol, so
// a $2B vault gets a $500 position and a $6M one a $50 position.
function depositFor(tvlUsd: number): number {
  if (tvlUsd >= 1_000_000_000) return 500;
  if (tvlUsd >= 250_000_000) return 250;
  if (tvlUsd >= 50_000_000) return 150;
  if (tvlUsd >= 10_000_000) return 100;
  return 50;
}

function gasPhrase(chain: string): string {
  const gas: Record<string, string> = {
    Ethereum: "about $6 of gas",
    Base: "about $1 of gas",
    Arbitrum: "about $1 of gas",
    Optimism: "about $1 of gas",
    Solana: "a few cents of gas",
    Binance: "about $0.30 of gas",
    Polygon: "about $0.10 of gas",
    Avalanche: "about $0.50 of gas",
  };
  return gas[chain] ?? "about $2 of gas";
}

interface PlanAmounts {
  name: string;
  chain: string;
  category: string;
  deposit: number;
  topup: number;
  borrow: number;
  mint: number;
  gas: string;
  holdDays: number;
}

interface Playbook {
  core: (a: PlanAmounts) => string;
  second: (a: PlanAmounts) => string;
  weekly: (a: PlanAmounts) => string;
}

const PLAYBOOKS: Record<string, Playbook> = {
  Dexs: {
    core: (a) =>
      `Swap $${a.deposit} through ${a.name} on ${a.chain}, splitting it into two trades a few days apart so the volume reads as real use, and keep the receipts. Cost: $${a.deposit} of capital plus ${a.gas}. Time: 20 minutes to set up.`,
    second: (a) =>
      `Add $${a.deposit} to a ${a.name} liquidity pool on ${a.chain} and leave it earning fees instead of withdrawing after a day. Cost: $${a.deposit} of capital plus ${a.gas}. Time: 15 minutes.`,
    weekly: (a) =>
      `Make one swap of at least $${a.topup} through ${a.name} on ${a.chain} each week, and add $${a.topup} to your pool position once a month. Cost: about $${a.topup} a week plus ${a.gas}. Time: 10 minutes a week.`,
  },
  Lending: {
    core: (a) =>
      `Supply $${a.deposit} of USDC as collateral on ${a.name} on ${a.chain}, and keep the supply in place rather than moving it between pools. Cost: $${a.deposit} of capital plus ${a.gas}. Time: 15 minutes to set up.`,
    second: (a) =>
      `Borrow about $${a.borrow} against that collateral on ${a.name} — roughly a third of what you supplied — and repay it within a week so the loan looks like real use. Cost: interest of a few dollars plus ${a.gas}. Time: 10 minutes.`,
    weekly: (a) =>
      `Top up your ${a.name} collateral by $${a.topup} once a week, and check the borrow rate before each top-up. Cost: about $${a.topup} a week plus ${a.gas}. Time: 10 minutes a week.`,
  },
  CDP: {
    core: (a) =>
      `Lock $${a.deposit} of ETH as collateral in a ${a.name} vault on ${a.chain} and mint about $${a.mint} of its stablecoin, keeping the collateral ratio above 150%. Cost: $${a.deposit} of capital plus ${a.gas}. Time: 20 minutes to set up.`,
    second: (a) =>
      `Use the minted stablecoin for one real payment or swap through ${a.name} on ${a.chain}, then repay a third of the mint so the vault stays healthy. Cost: ${a.gas}. Time: 15 minutes.`,
    weekly: (a) =>
      `Check your ${a.name} vault ratio once a week and top up collateral by $${a.topup} whenever it falls below 175%. Cost: about $${a.topup} a week plus ${a.gas}. Time: 10 minutes a week.`,
  },
  RWA: {
    core: (a) =>
      `Buy $${a.deposit} of ${a.name}'s tokenized assets on ${a.chain} and hold them in the same wallet you will claim from. Cost: $${a.deposit} of capital plus ${a.gas}. Time: 15 minutes to set up.`,
    second: (a) =>
      `Read ${a.name}'s latest backing report and confirm the assets behind your position, then add $${a.topup} to the same position. Cost: about $${a.topup} plus ${a.gas}. Time: 20 minutes.`,
    weekly: (a) =>
      `Add $${a.topup} to your ${a.name} position once a week, and keep a note of each purchase date and amount. Cost: about $${a.topup} a week plus ${a.gas}. Time: 10 minutes a week.`,
  },
  Yield: {
    core: (a) =>
      `Deposit $${a.deposit} into ${a.name}'s largest vault on ${a.chain} and leave it compounding instead of withdrawing after a day. Cost: $${a.deposit} of capital plus ${a.gas}. Time: 15 minutes to set up.`,
    second: (a) =>
      `Compound the yield back into the same ${a.name} vault once a week, so the position grows from use rather than from one deposit. Cost: ${a.gas} each time. Time: 10 minutes a week.`,
    weekly: (a) =>
      `Add $${a.topup} to your ${a.name} vault once a week, and move it only if a vault's rate stays below the others for a month. Cost: about $${a.topup} a week plus ${a.gas}. Time: 10 minutes a week.`,
  },
  "Onchain Capital Allocator": {
    core: (a) =>
      `Allocate $${a.deposit} to a ${a.name} allocator vault on ${a.chain} and keep the allocation in place for the full season. Cost: $${a.deposit} of capital plus ${a.gas}. Time: 15 minutes to set up.`,
    second: (a) =>
      `Read ${a.name}'s strategy report for the vault you joined, and move $${a.topup} to its best-performing strategy only if the report names one. Cost: about $${a.topup} plus ${a.gas}. Time: 20 minutes.`,
    weekly: (a) =>
      `Check your ${a.name} allocation once a week and add $${a.topup} to it, keeping a note of each allocation. Cost: about $${a.topup} a week plus ${a.gas}. Time: 10 minutes a week.`,
  },
  "Risk Curators": {
    core: (a) =>
      `Deposit $${a.deposit} into a ${a.name}-curated vault on ${a.chain} and keep the position open, so the activity is tied to its curated vaults and not to a shortcut. Cost: $${a.deposit} of capital plus ${a.gas}. Time: 15 minutes to set up.`,
    second: (a) =>
      `Compare the curator fees and returns of the ${a.name} vaults on ${a.chain}, and move $${a.topup} to the best one only after a month of watching. Cost: about $${a.topup} plus ${a.gas}. Time: 20 minutes.`,
    weekly: (a) =>
      `Add $${a.topup} to your ${a.name} vault once a week, and keep a note of which curator runs it. Cost: about $${a.topup} a week plus ${a.gas}. Time: 10 minutes a week.`,
  },
  Derivatives: {
    core: (a) =>
      `Open a $${a.deposit} perpetual position on ${a.name} on ${a.chain} with no more than 2x leverage and a stop-loss set before you open it. Cost: $${a.deposit} of margin plus ${a.gas}. Time: 20 minutes to set up.`,
    second: (a) =>
      `Close the position on ${a.name} after a few days and open a fresh one of about $${a.topup}, so the activity shows repeated use rather than one trade. Cost: about $${a.topup} of margin plus ${a.gas}. Time: 15 minutes.`,
    weekly: (a) =>
      `Make one small trade of at least $${a.topup} on ${a.name} on ${a.chain} each week, and never raise leverage to chase a loss. Cost: about $${a.topup} a week plus ${a.gas}. Time: 10 minutes a week.`,
  },
  "Liquidity Manager": {
    core: (a) =>
      `Deposit $${a.deposit} into a ${a.name} managed liquidity position on ${a.chain} and let it rebalance instead of withdrawing after a day. Cost: $${a.deposit} of capital plus ${a.gas}. Time: 15 minutes to set up.`,
    second: (a) =>
      `Check the position's range after a week, and add $${a.topup} only if it is still earning fees in range. Cost: about $${a.topup} plus ${a.gas}. Time: 15 minutes.`,
    weekly: (a) =>
      `Add $${a.topup} to your ${a.name} position once a week, and keep a note of each rebalance. Cost: about $${a.topup} a week plus ${a.gas}. Time: 10 minutes a week.`,
  },
  "Staking Pool": {
    core: (a) =>
      `Stake $${a.deposit} through ${a.name} on ${a.chain} and keep it staked for the full season instead of unstaking after a day. Cost: $${a.deposit} of capital plus ${a.gas}. Time: 15 minutes to set up.`,
    second: (a) =>
      `Restake the rewards back into ${a.name} once they pass $${a.topup}, so the stake compounds from use. Cost: ${a.gas}. Time: 10 minutes.`,
    weekly: (a) =>
      `Add $${a.topup} to your ${a.name} stake once a week, and check the pool status before each top-up. Cost: about $${a.topup} a week plus ${a.gas}. Time: 10 minutes a week.`,
  },
  "Prediction Market": {
    core: (a) =>
      `Buy $${a.deposit} of shares in one market on ${a.name} on ${a.chain} that you have actually read the rules of, and hold them to resolution. Cost: $${a.deposit} of capital plus ${a.gas}. Time: 20 minutes to set up.`,
    second: (a) =>
      `Place a second $${a.topup} trade on a different market on ${a.name} the following week, so the activity shows more than one market. Cost: about $${a.topup} plus ${a.gas}. Time: 15 minutes.`,
    weekly: (a) =>
      `Make one trade of at least $${a.topup} on ${a.name} each week, and keep a note of each market and outcome. Cost: about $${a.topup} a week plus ${a.gas}. Time: 10 minutes a week.`,
  },
  Chain: {
    core: (a) =>
      `Bridge $${a.deposit} onto ${a.name} and hold it in a wallet that transacts there every week, so the activity is tied to the chain itself. Cost: $${a.deposit} of capital plus bridge fees of a few dollars. Time: 20 minutes to set up.`,
    second: (a) =>
      `Use $${a.topup} in one of ${a.name}'s own apps — a swap or a deposit — and keep the receipt in the same wallet. Cost: about $${a.topup} plus ${a.gas}. Time: 15 minutes.`,
    weekly: (a) =>
      `Transact on ${a.name} at least once a week, spending at least $${a.topup}, and keep a note of each app you used. Cost: about $${a.topup} a week plus ${a.gas}. Time: 10 minutes a week.`,
  },
  Insurance: {
    core: (a) =>
      `Buy $${a.deposit} of cover from ${a.name} on ${a.chain} for a position you actually hold, and keep the policy active. Cost: $${a.deposit} of cover plus a premium of a few dollars and ${a.gas}. Time: 20 minutes to set up.`,
    second: (a) =>
      `File no claim unless a covered event happens; instead renew the cover when it nears expiry and add $${a.topup} of cover. Cost: about $${a.topup} plus a small premium. Time: 15 minutes.`,
    weekly: (a) =>
      `Check your ${a.name} cover once a week and note its expiry date, topping up by $${a.topup} before it lapses. Cost: about $${a.topup} a week. Time: 5 minutes a week.`,
  },
  Payments: {
    core: (a) =>
      `Spend $${a.deposit} through ${a.name} on ${a.chain} on a purchase you would make anyway, and keep the receipt. Cost: $${a.deposit} plus ${a.gas}. Time: 15 minutes to set up.`,
    second: (a) =>
      `Make a second $${a.topup} payment through ${a.name} the following week, from the same wallet, so the activity shows repeated use. Cost: about $${a.topup} plus ${a.gas}. Time: 10 minutes.`,
    weekly: (a) =>
      `Pay at least $${a.topup} through ${a.name} each week, and keep a note of each payment. Cost: about $${a.topup} a week. Time: 10 minutes a week.`,
  },
  Indexes: {
    core: (a) =>
      `Buy $${a.deposit} of ${a.name}'s index on ${a.chain} and hold it in the same wallet you will claim from. Cost: $${a.deposit} of capital plus ${a.gas}. Time: 15 minutes to set up.`,
    second: (a) =>
      `Read the index's holdings, and add $${a.topup} only to the index whose mix you understand. Cost: about $${a.topup} plus ${a.gas}. Time: 20 minutes.`,
    weekly: (a) =>
      `Add $${a.topup} to your ${a.name} index position once a week, and keep a note of each purchase. Cost: about $${a.topup} a week plus ${a.gas}. Time: 10 minutes a week.`,
  },
  "OTC Marketplace": {
    core: (a) =>
      `List or fill a $${a.deposit} trade on ${a.name} on ${a.chain}, and settle it through the platform's escrow rather than off-platform. Cost: $${a.deposit} of capital plus a fee of a few dollars. Time: 20 minutes to set up.`,
    second: (a) =>
      `Complete a second $${a.topup} trade on ${a.name} the following week with a different counterparty. Cost: about $${a.topup} plus a small fee. Time: 15 minutes.`,
    weekly: (a) =>
      `Trade at least $${a.topup} on ${a.name} each week, and keep a note of each counterparty and settlement. Cost: about $${a.topup} a week. Time: 10 minutes a week.`,
  },
};

function resolvePlaybook(category: string): Playbook {
  if (PLAYBOOKS[category]) return PLAYBOOKS[category];
  if (/lending|collateral/i.test(category)) return PLAYBOOKS["Lending"];
  if (/yield|farm/i.test(category)) return PLAYBOOKS["Yield"];
  if (/stak/i.test(category)) return PLAYBOOKS["Staking Pool"];
  if (/deriv|basis|options|perps/i.test(category)) return PLAYBOOKS["Derivatives"];
  if (/cdp|stablecoin/i.test(category)) return PLAYBOOKS["CDP"];
  if (/btc/i.test(category)) return PLAYBOOKS["Chain"];
  if (/prediction/i.test(category)) return PLAYBOOKS["Prediction Market"];
  if (/insurance/i.test(category)) return PLAYBOOKS["Insurance"];
  if (/payment|card/i.test(category)) return PLAYBOOKS["Payments"];
  if (/index/i.test(category)) return PLAYBOOKS["Indexes"];
  if (/otc/i.test(category)) return PLAYBOOKS["OTC Marketplace"];
  return {
    core: (a) =>
      `Deposit $${a.deposit} into ${a.name}'s ${a.category.toLowerCase()} product on ${a.chain} and keep the position open, so the activity is tied to its own product and not to a shortcut. Cost: $${a.deposit} of capital plus ${a.gas}. Time: 15 minutes to set up.`,
    second: (a) =>
      `Use ${a.name}'s ${a.category.toLowerCase()} product a second way — a second position or a second feature on ${a.chain} — and leave it open for a week. Cost: about $${a.topup} plus ${a.gas}. Time: 15 minutes.`,
    weekly: (a) =>
      `Use ${a.name} on ${a.chain} at least once a week, and do one real action a visit instead of opening the page and leaving. Cost: about $${a.topup} a week plus ${a.gas}. Time: 10 minutes a week.`,
  };
}

function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const deposit = depositFor(p.tvl_usd);
  const chain = p.chains[0] ?? "Ethereum";
  const amounts: PlanAmounts = {
    name: p.name,
    chain,
    category: p.category ?? "DeFi",
    deposit,
    topup: Math.max(10, Math.round(deposit / 10)),
    borrow: Math.round(deposit / 3),
    mint: Math.round(deposit / 2),
    gas: gasPhrase(chain),
    holdDays: age !== null && age < 0.25 ? 30 : 60,
  };
  const book = resolvePlaybook(p.category ?? "");
  return [
    `Set up a fresh wallet that holds only the funds you plan to farm with for ${p.name}, and keep its seed phrase offline on paper. Cost: no money to create the wallet. Time: 10 minutes.`,
    book.core(amounts),
    book.second(amounts),
    book.weekly(amounts),
    `Hold the ${p.name} position for at least ${amounts.holdDays} days so the activity is counted in more than one snapshot. Cost: the $${deposit} stays in the position. Time: ${amounts.holdDays} days.`,
    `Check ${p.name} on ${chain} once a week for announcements and for points or volume showing on your address, and write each deposit down. Cost: nothing. Time: 5 minutes a week.`,
    `When ${p.name} announces a token, follow only its official claim page, check the contract address twice before signing anything, and never paste a seed phrase anywhere. Cost: gas of a few dollars to claim. Time: 15 minutes on claim day.`,
  ];
}

export function scoreBoard(snapshot: Snapshot): {
  rows: ScoredRow[];
  stats: BoardStats;
} {
  const livePeers = snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.tvl_usd > 0,
  );
  const overallMultiple = median(
    livePeers.map((p) => (p.mcap_usd as number) / p.tvl_usd),
  );
  const watchlist = new Set(snapshot.watchlist);

  const scored: ScoredRow[] = [];
  for (const p of snapshot.protocols) {
    if (!isRankable(p)) continue;
    const peers = livePeers.filter((q) => q.category === p.category);
    const useCategory = peers.length >= 3;
    const multiple = clamp(
      useCategory
        ? median(peers.map((q) => (q.mcap_usd as number) / q.tvl_usd))
        : overallMultiple,
      0.05,
      1.0,
    );
    const age = ageYears(p.listed_at, snapshot.as_of);
    const growth = growthMult(p.change_7d);
    const ageM = ageMult(age);
    const chainM = chainMult(p.chains);
    const implied = Math.max(
      1,
      Math.round(p.tvl_usd * multiple * growth * ageM * chainM),
    );
    scored.push({
      slug: p.slug,
      name: p.name,
      category: p.category ?? "DeFi",
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_years: age,
      multiple,
      multiple_basis: useCategory ? "category median" : "overall median",
      growth_mult: growth,
      age_mult: ageM,
      chain_mult: chainM,
      implied_value_usd: implied,
      watchlist: watchlist.has(p.slug),
      farm_steps: farmSteps(p, age),
    });
  }

  scored.sort(
    (a, b) =>
      b.implied_value_usd - a.implied_value_usd ||
      b.tvl_usd - a.tvl_usd ||
      a.slug.localeCompare(b.slug),
  );
  // Keep the values strictly non-increasing after rounding: a later row
  // never ties the one above it.
  for (let i = 1; i < scored.length; i++) {
    if (scored[i].implied_value_usd >= scored[i - 1].implied_value_usd) {
      scored[i].implied_value_usd = Math.max(
        1,
        scored[i - 1].implied_value_usd - 1,
      );
    }
  }

  const stats: BoardStats = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    watchlist_total: snapshot.watchlist.length,
    watchlist_covered: scored.filter((r) => r.watchlist).length,
    rows: scored.length,
    below_floor: scored.filter(
      (r) => !r.watchlist && r.tvl_usd < snapshot.floor_usd,
    ).length,
    above_floor_non_watchlist: scored.filter(
      (r) => !r.watchlist && r.tvl_usd >= snapshot.floor_usd,
    ).length,
    live_token_set_aside: snapshot.protocols.filter((p) => hasToken(p)).length,
  };
  return { rows: scored, stats };
}
