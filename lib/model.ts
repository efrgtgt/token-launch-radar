// Token launch radar, model "radar-5".
//
// The value model is comparables: a pre-token protocol is worth what the
// market pays for the same kind of business, measured on the live-token
// protocols in the same snapshot. For each protocol the peer multiple is
// the median mcap/TVL of live-token protocols in its own category (at
// least three of them), otherwise the overall median across all
// live-token protocols, clamped to [0.05, 1.00]. The implied value is
//   TVL x peer multiple x growth x maturity x chain spread
// where growth comes from the protocol's own seven-day TVL change,
// maturity from how long it has run with no token, and chain spread
// from how many chains it runs on. Nothing here names a protocol in
// advance: the same function scores every protocol from the snapshot's
// own figures, and the board is whatever it returns, sorted by value.
//
// Farm plans are built from the same snapshot fields: the protocol's
// own product and category, its chains by name, its TVL tier, its age
// and its seven-day TVL direction. No step invents a fact the snapshot
// does not carry: amounts are sized from the protocol's TVL, chains are
// named only when the snapshot lists them, and the age a step quotes is
// the age the snapshot's listed_at implies.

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

export interface BoardRow {
  slug: string;
  name: string;
  category: string | null;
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

export interface ScoredBoard {
  rows: BoardRow[];
  asOf: string;
  floor: number;
  watchlistTotal: number;
  watchlistCovered: number;
  belowFloor: number;
  aboveFloor: number;
  setAside: number;
}

const EXCLUDED_CATEGORIES = new Set([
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

// The watchlist rule's own exclusions: a wrapped, staked or bridged
// product of a token that already trades, a version-suffixed copy, or a
// product named after an exchange. A protocol the rule leaves out is
// not rankable here, whatever its TVL.
export function isExcluded(p: SnapshotProtocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return true;
  if (/\s(V2|v2|2\.0|V3|v3|3\.0)$/.test(p.name)) return true;
  for (const prefix of EXCHANGE_PREFIXES) {
    if (p.name.startsWith(prefix)) return true;
  }
  return false;
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null && !isExcluded(p);
}

function ageYears(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const start = new Date(listedAt + "T00:00:00Z").getTime();
  const end = new Date(asOf + "T00:00:00Z").getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return (end - start) / (365.25 * 24 * 3600 * 1000);
}

// --- farm plans -------------------------------------------------------

interface Playbook {
  product: string;
  core: string;
  extra: string;
  claim?: string;
}

// {name} the protocol, {chain} its first chain, {D} the deposit sized
// from its TVL, {T} a tenth of that, {B} a third of that, {gas} the gas
// on its first chain. Each fragment is one concrete action with a cost
// and a time, never a slogan.
const PLAYBOOKS: Record<string, Playbook> = {
  Dexs: {
    product: "swap and liquidity pool",
    core: "Swap ${D} through {name} on {chain}, splitting it into two trades a few days apart so the volume reads as real use, and keep the receipts. Cost: ${D} of capital plus about ${gas} of gas. Time: 20 minutes to set up.",
    extra: "Add ${D} to a {name} liquidity pool on {chain} and leave it earning fees instead of withdrawing after a day. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes.",
    claim: "When {name} announces a token, withdraw your pool position only after claiming, follow only its official claim page, check the contract address twice before signing anything, and never paste a seed phrase anywhere. Cost: gas of a few dollars to claim. Time: 15 minutes on claim day.",
  },
  Lending: {
    product: "lending market",
    core: "Supply ${D} of USDC as collateral on {name} on {chain}, and keep the supply in place rather than moving it between pools. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes to set up.",
    extra: "Borrow about ${B} against that collateral on {name} — roughly a third of what you supplied — and repay it within a week so the loan looks like real use. Cost: interest of a few dollars plus about ${gas} of gas. Time: 10 minutes.",
    claim: "When {name} announces a token, repay any borrow first, then follow only its official claim page, check the contract address twice before signing anything, and never paste a seed phrase anywhere. Cost: gas of a few dollars to claim. Time: 15 minutes on claim day.",
  },
  CDP: {
    product: "collateralized debt position",
    core: "Lock ${D} of collateral in a {name} vault on {chain} and mint a small amount of its stablecoin against it, keeping the collateral ratio well above the minimum. Cost: ${D} of capital plus about ${gas} of gas. Time: 20 minutes to set up.",
    extra: "Open a second, smaller vault on {name} on {chain} with ${T} of collateral and close it after a month, so the activity shows two vaults, not one. Cost: about ${T} plus about ${gas} of gas. Time: 15 minutes.",
    claim: "When {name} announces a token, close or top up any open vault first so a liquidation cannot eat the position on claim day, then follow only its official claim page and check the contract address twice before signing anything. Cost: gas of a few dollars to claim. Time: 15 minutes on claim day.",
  },
  "CDP Manager": {
    product: "vault manager",
    core: "Use {name} on {chain} to open and manage a vault with ${D} of collateral, and set its health-factor alert before doing anything else. Cost: ${D} of capital plus about ${gas} of gas. Time: 20 minutes to set up.",
    extra: "Rebalance the vault through {name} once, moving ${T} of collateral to the safer vault it suggests, and leave it there for a month. Cost: about ${T} plus about ${gas} of gas. Time: 15 minutes.",
  },
  RWA: {
    product: "tokenized real-world asset",
    core: "Buy ${D} of the tokenized asset {name} offers on {chain} and hold it in the same wallet for the whole farm, so the holding is easy to trace. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes to set up.",
    extra: "Reinvest the yield the {name} position pays into the same asset once, adding about ${T}, instead of withdrawing it. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
  },
  Yield: {
    product: "yield vault",
    core: "Deposit ${D} into the highest-yield vault {name} lists on {chain} and leave it compounding instead of harvesting every day. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes to set up.",
    extra: "Move ${T} to the second-best vault {name} lists on {chain} after a month, so the activity spans two vaults. Cost: about ${T} plus about ${gas} of gas. Time: 15 minutes.",
  },
  "Yield Aggregator": {
    product: "auto-compounding vault",
    core: "Deposit ${D} into {name}'s auto-compounding vault on {chain} and let it compound for a month without withdrawing. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes to set up.",
    extra: "Split ${T} into a second {name} strategy on {chain} after two weeks, so the activity covers two strategies. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
  },
  "Onchain Capital Allocator": {
    product: "capital allocation",
    core: "Allocate ${D} through {name} on {chain} to the allocator's top strategy and keep the allocation in place for a month. Cost: ${D} of capital plus about ${gas} of gas. Time: 20 minutes to set up.",
    extra: "Reallocate ${T} to a second strategy {name} lists on {chain} after a month of watching returns. Cost: about ${T} plus about ${gas} of gas. Time: 15 minutes.",
  },
  "Risk Curators": {
    product: "curated vault",
    core: "Deposit ${D} into a {name}-curated vault on {chain} and keep the position open, so the activity is tied to its curated vaults and not to a shortcut. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes to set up.",
    extra: "Compare the curator fees and returns of the {name} vaults on {chain}, and move ${T} to the best one only after a month of watching. Cost: about ${T} plus about ${gas} of gas. Time: 20 minutes.",
  },
  Derivatives: {
    product: "derivatives position",
    core: "Open a ${D} position on {name} on {chain} with the lowest leverage it offers, and close it after a week instead of holding it open. Cost: ${D} of capital plus about ${gas} of gas. Time: 20 minutes to set up.",
    extra: "Open a second, smaller ${T} position on {name} on {chain} to hedge the first, and close both together. Cost: about ${T} plus about ${gas} of gas. Time: 15 minutes.",
  },
  "Interest Rate Derivatives": {
    product: "fixed-rate position",
    core: "Buy ${D} of fixed-rate exposure through {name} on {chain} and hold it to its first maturity instead of trading out early. Cost: ${D} of capital plus about ${gas} of gas. Time: 20 minutes to set up.",
    extra: "Split ${T} into a floating-rate leg on {name} on {chain} so the activity covers both sides of the rate market. Cost: about ${T} plus about ${gas} of gas. Time: 15 minutes.",
  },
  "Options Vault": {
    product: "options vault",
    core: "Deposit ${D} into an options vault on {name} on {chain} and leave it through one full weekly epoch. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes to set up.",
    extra: "Roll ${T} of the position into the next epoch on {name} on {chain} instead of withdrawing at expiry. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
  },
  "Liquidity Manager": {
    product: "managed liquidity position",
    core: "Deposit ${D} into a {name}-managed liquidity position on {chain} and let it rebalance on its own for a month. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes to set up.",
    extra: "Move ${T} to a second range {name} manages on {chain} after two weeks, so the activity spans two ranges. Cost: about ${T} plus about ${gas} of gas. Time: 15 minutes.",
    claim: "When {name} announces a token, withdraw your managed position only after claiming, follow only its official claim page, check the contract address twice before signing anything, and never paste a seed phrase anywhere. Cost: gas of a few dollars to claim. Time: 15 minutes on claim day.",
  },
  "Staking Pool": {
    product: "staking pool",
    core: "Stake ${D} in the {name} staking pool on {chain} and leave the stake untouched for a month. Cost: ${D} of capital plus about ${gas} of gas. Time: 10 minutes to set up.",
    extra: "Restake the rewards the {name} pool pays once, adding about ${T} to the stake instead of claiming them. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
    claim: "When {name} announces a token, unstake only after claiming, follow only its official claim page, check the contract address twice before signing anything, and never paste a seed phrase anywhere. Cost: gas of a few dollars to claim. Time: 15 minutes on claim day.",
  },
  Restaking: {
    product: "restaked position",
    core: "Restake ${D} through {name} on {chain} and keep the restaked position open for a month. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes to set up.",
    extra: "Point ${T} of the restake at a second operator {name} lists on {chain} after two weeks. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
    claim: "When {name} announces a token, unstake only after claiming, follow only its official claim page, check the contract address twice before signing anything, and never paste a seed phrase anywhere. Cost: gas of a few dollars to claim. Time: 15 minutes on claim day.",
  },
  "Prediction Market": {
    product: "prediction market",
    core: "Place ${D} of trades on {name} on {chain} across at least three different markets, staking a small amount on each outcome you follow. Cost: ${D} of capital plus about ${gas} of gas. Time: 20 minutes to set up.",
    extra: "Close one winning {name} market position on {chain} and open a new ${T} position in a market closing next week. Cost: about ${T} plus about ${gas} of gas. Time: 15 minutes.",
  },
  Chain: {
    product: "chain activity",
    core: "Move ${D} onto {name} and use it in the chain's own apps on {chain}, keeping the funds moving for a week instead of parking them. Cost: ${D} of capital plus about ${gas} of gas. Time: 20 minutes to set up.",
    extra: "Stake ${T} with a validator on {name} through {chain} and leave it staked for a month. Cost: about ${T} plus about ${gas} of gas. Time: 15 minutes.",
  },
  Insurance: {
    product: "insurance cover",
    core: "Buy ${D} of cover from {name} on {chain} for a position you already hold, and keep the cover active for a month. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes to set up.",
    extra: "Provide ${T} of underwriting capital to a {name} pool on {chain} and leave it there for a month. Cost: about ${T} plus about ${gas} of gas. Time: 15 minutes.",
  },
  Payments: {
    product: "payment flow",
    core: "Pay ${D} through {name} on {chain} in at least three separate payments over two weeks, so the volume reads as real use. Cost: ${D} of capital plus about ${gas} of gas. Time: 20 minutes to set up.",
    extra: "Set up a recurring ${T} payment through {name} on {chain} and let it run for a month. Cost: about ${T} a month plus about ${gas} of gas. Time: 10 minutes.",
  },
  Indexes: {
    product: "index holding",
    core: "Buy ${D} of the {name} index on {chain} and hold it for a month instead of trading in and out. Cost: ${D} of capital plus about ${gas} of gas. Time: 10 minutes to set up.",
    extra: "Add ${T} to the index on a dip through {name} on {chain}, and record the entry price. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
  },
  "OTC Marketplace": {
    product: "over-the-counter trade",
    core: "Complete one ${D} over-the-counter trade through {name} on {chain}, and keep the trade receipt. Cost: ${D} of capital plus about ${gas} of gas. Time: 20 minutes to set up.",
    extra: "Post a second, smaller ${T} offer on {name} on {chain} and fill it a week later. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
  },
  "Basis Trading": {
    product: "basis trade",
    core: "Open a ${D} basis trade through {name} on {chain} and hold it through one funding cycle. Cost: ${D} of capital plus about ${gas} of gas. Time: 20 minutes to set up.",
    extra: "Close half the basis position on {name} on {chain} after a week and reopen it with ${T}. Cost: about ${T} plus about ${gas} of gas. Time: 15 minutes.",
  },
  Farm: {
    product: "farm stake",
    core: "Stake ${D} in the {name} farm on {chain} and harvest the rewards once a week instead of daily. Cost: ${D} of capital plus about ${gas} of gas. Time: 10 minutes to set up.",
    extra: "Move ${T} to a second {name} farm pool on {chain} after two weeks. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
    claim: "When {name} announces a token, unstake only after claiming, follow only its official claim page, check the contract address twice before signing anything, and never paste a seed phrase anywhere. Cost: gas of a few dollars to claim. Time: 15 minutes on claim day.",
  },
  "Leveraged Farming": {
    product: "leveraged farm position",
    core: "Open a ${D} leveraged farm position on {name} on {chain} at the lowest leverage it offers, and close it after a week. Cost: ${D} of capital plus about ${gas} of gas. Time: 20 minutes to set up.",
    extra: "Reduce the leverage on the {name} position on {chain} once, adding ${T} of collateral to de-risk it. Cost: about ${T} plus about ${gas} of gas. Time: 15 minutes.",
    claim: "When {name} announces a token, close the leveraged position first so a liquidation cannot eat it on claim day, then follow only its official claim page and check the contract address twice before signing anything. Cost: gas of a few dollars to claim. Time: 15 minutes on claim day.",
  },
  "Collateral Markets": {
    product: "collateral market",
    core: "Supply ${D} of collateral to a {name} market on {chain} and keep it supplied for a month. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes to set up.",
    extra: "Borrow ${B} against the collateral on {name} on {chain} and repay it within a week. Cost: interest of a few dollars plus about ${gas} of gas. Time: 10 minutes.",
    claim: "When {name} announces a token, repay any borrow first, then follow only its official claim page, check the contract address twice before signing anything, and never paste a seed phrase anywhere. Cost: gas of a few dollars to claim. Time: 15 minutes on claim day.",
  },
  "Governance Incentives": {
    product: "governance lock",
    core: "Lock ${D} of governance tokens through {name} on {chain} and vote on at least two proposals while locked. Cost: ${D} of capital plus about ${gas} of gas. Time: 20 minutes to set up.",
    extra: "Delegate ${T} of voting power through {name} on {chain} to a delegate who votes every week. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
  },
  "Stablecoin Wrapper": {
    product: "wrapped stablecoin",
    core: "Wrap ${D} into the stablecoin {name} issues on {chain} and hold the wrapped coins for a month. Cost: ${D} of capital plus about ${gas} of gas. Time: 10 minutes to set up.",
    extra: "Unwrap ${T} and re-wrap it on {name} on {chain} after two weeks, so the activity shows two wraps. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
  },
  "Dual-Token Stablecoin": {
    product: "stablecoin pair",
    core: "Mint ${D} of the {name} stablecoin pair on {chain} and hold both sides for a month. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes to set up.",
    extra: "Redeem ${T} of one side on {name} on {chain} and mint it back a week later. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
  },
  CeDeFi: {
    product: "CeDeFi vault",
    core: "Deposit ${D} into the {name} CeDeFi vault on {chain} and leave it for a month. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes to set up.",
    extra: "Move ${T} to a second {name} strategy on {chain} after two weeks. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
  },
  "Anchor BTC": {
    product: "BTC-backed position",
    core: "Deposit ${D} of BTC-backed collateral through {name} on {chain} and hold the position for a month. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes to set up.",
    extra: "Add ${T} of BTC collateral to the {name} position on {chain} after two weeks. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
  },
  "Decentralized BTC": {
    product: "BTC position",
    core: "Bridge ${D} of BTC into {name} on {chain} and use it in the protocol's own pools for a month. Cost: ${D} of capital plus about ${gas} of gas. Time: 20 minutes to set up.",
    extra: "Move ${T} of the BTC position to a second {name} pool on {chain} after two weeks. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
  },
  "Cross Chain Bridge": {
    product: "bridge transfer",
    core: "Bridge ${D} through {name} on {chain} in two separate transfers a few days apart, and keep the receipts. Cost: ${D} of capital plus about ${gas} of gas. Time: 20 minutes to set up.",
    extra: "Bridge ${T} back through {name} on {chain} after a week, so the activity shows both directions. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
  },
  "Crypto Card Issuer": {
    product: "card spending",
    core: "Spend ${D} through the {name} card on {chain} across at least three purchases over two weeks. Cost: ${D} of capital plus about ${gas} of gas. Time: 20 minutes to set up.",
    extra: "Top up the {name} card with ${T} on {chain} and spend it within a week. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
  },
  Privacy: {
    product: "private transfer",
    core: "Route ${D} through {name}'s private pool on {chain} and keep the funds there for a week before moving them. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes to set up.",
    extra: "Send a second, smaller ${T} private transfer through {name} on {chain} a week later. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
  },
  "Uncollateralized Lending": {
    product: "unsecured loan",
    core: "Lend ${D} through {name} on {chain} to a borrower pool and keep the loan open for a month. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes to set up.",
    extra: "Add ${T} to a second borrower pool on {name} on {chain} after two weeks. Cost: about ${T} plus about ${gas} of gas. Time: 10 minutes.",
  },
};

const DEFAULT_CLAIM =
  "When {name} announces a token, follow only its official claim page, check the contract address twice before signing anything, and never paste a seed phrase anywhere. Cost: gas of a few dollars to claim. Time: 15 minutes on claim day.";

function gasFor(chain: string): number {
  if (chain === "Ethereum") return 6;
  if (chain === "Base" || chain === "Solana" || chain === "Arbitrum") return 1;
  return 2;
}

function depositFor(tvl: number): number {
  if (tvl >= 1_000_000_000) return 500;
  if (tvl >= 250_000_000) return 250;
  if (tvl >= 100_000_000) return 150;
  if (tvl >= 50_000_000) return 100;
  return 50;
}

function fill(template: string, values: Record<string, string>): string {
  let out = template;
  for (const [key, value] of Object.entries(values)) {
    // A function replacer: a "$" in a value stays literal, so amounts
    // written as "${D}" in a template come out as "$500", never "$$500".
    out = out.replaceAll("{" + key + "}", () => value);
  }
  return out;
}

function money(n: number): string {
  return "$" + n.toLocaleString("en-US");
}

function buildFarmSteps(row: Omit<BoardRow, "farm_steps">): string[] {
  const playbook =
    (row.category !== null && PLAYBOOKS[row.category]) ||
    ({
      product: (row.category ?? "protocol") + " product",
      core: "Use ${D} in {name}'s {category} product on {chain} and keep the position open for a full week before touching it again. Cost: ${D} of capital plus about ${gas} of gas. Time: 15 minutes to set up.",
      extra: "Compare the {category} options inside {name} on {chain}, and move ${T} to the best one only after a month of watching. Cost: about ${T} plus about ${gas} of gas. Time: 20 minutes.",
    } as Playbook);
  const chain = row.chains[0] ?? "Ethereum";
  const chain2 = row.chains.length > 1 ? row.chains[1] : null;
  const deposit = depositFor(row.tvl_usd);
  const topUp = Math.max(5, Math.round(deposit / 10));
  const borrow = Math.max(5, Math.round(deposit / 3));
  const gas = gasFor(chain);
  const values: Record<string, string> = {
    name: row.name,
    chain,
    category: row.category ?? "protocol",
    product: playbook.product,
    D: String(deposit),
    T: String(topUp),
    B: String(borrow),
    gas: String(gas),
  };

  const step1 = fill(
    "Set up a fresh wallet on {chain} that holds only the funds you plan to farm with for {name}, and keep its seed phrase offline on paper. Cost: no money to create the wallet, about ${gas} of gas to fund it. Time: 10 minutes.",
    values,
  );
  const step2 = fill(playbook.core, values);
  const step3 =
    chain2 !== null
      ? fill(
          "Repeat the {product} position on {chain2}, the second chain {name} runs on, with ${T} — a tenth of the first deposit — so the activity shows on two chains instead of one. Cost: about ${T} plus about ${gas2} of gas. Time: 15 minutes.",
          { ...values, chain2, gas2: String(gasFor(chain2)) },
        )
      : fill(playbook.extra, values);
  const growthClause =
    row.change_7d === null
      ? ""
      : row.change_7d > 0
        ? ` while its TVL keeps growing (up ${row.change_7d.toFixed(2)}% in seven days)`
        : row.change_7d < 0
          ? `, and skip a week if its TVL keeps falling (down ${Math.abs(row.change_7d).toFixed(2)}% in seven days)`
          : "";
  const step4 = fill(
    `Add \${T} to your {name} position once a week${growthClause}, and check the {product} rate before each top-up. Cost: about \${T} a week plus about \${gas} of gas. Time: 10 minutes a week.`,
    values,
  );
  const age = row.age_years;
  const holdDays = age === null ? 60 : age >= 2 ? 90 : age >= 1 ? 60 : age >= 0.5 ? 45 : 30;
  const ageClause =
    age === null
      ? " — the snapshot gives no start date for it"
      : age >= 2
        ? ` — it has run ${age.toFixed(1)} years with no token, so long activity counts`
        : age >= 1
          ? " — it has run about a year with no token"
          : age >= 0.5
            ? ` — it has run ${Math.round(age * 12)} months with no token`
            : " — it has only run a few months with no token, so early steady activity counts";
  const step5 = fill(
    `Hold the {name} position for at least ${holdDays} days${ageClause} so the activity is counted in more than one snapshot. Cost: the \${D} stays in the position. Time: ${holdDays} days.`,
    values,
  );
  const step6 =
    chain2 !== null
      ? fill(
          "Check {name} on {chain} and {chain2} once a week for announcements and for points or volume showing on your address, and write each deposit down. Cost: nothing. Time: 5 minutes a week.",
          { ...values, chain2 },
        )
      : fill(
          "Check {name} on {chain} once a week for announcements and for points or volume showing on your address, and write each deposit down. Cost: nothing. Time: 5 minutes a week.",
          values,
        );
  const step7 = fill(playbook.claim ?? DEFAULT_CLAIM, values);
  return [step1, step2, step3, step4, step5, step6, step7];
}

// --- scoring ----------------------------------------------------------

export function scoreBoard(snapshot: Snapshot): ScoredBoard {
  const watchlist = new Set(snapshot.watchlist);
  const liveToken = snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.tvl_usd > 0,
  );
  const overallRatios = liveToken.map((p) => (p.mcap_usd as number) / p.tvl_usd);
  const overallMedian = median(overallRatios);
  const byCategory = new Map<string, number[]>();
  for (const p of liveToken) {
    if (p.category === null) continue;
    const list = byCategory.get(p.category) ?? [];
    list.push((p.mcap_usd as number) / p.tvl_usd);
    byCategory.set(p.category, list);
  }

  const scored: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    if (!isPreToken(p)) continue;
    const peers = p.category !== null ? (byCategory.get(p.category) ?? []) : [];
    const useCategory = peers.length >= 3;
    const multiple = clamp(useCategory ? median(peers) : overallMedian, 0.05, 1.0);
    const age = ageYears(p.listed_at, snapshot.as_of);
    const growthMult = 1 + clamp(p.change_7d ?? 0, -25, 25) / 200;
    const ageMult = 0.65 + 0.35 * (1 - Math.exp(-(age ?? 0) / 1.5));
    const chainMult = 1 + 0.02 * Math.min(p.chains.length - 1, 4);
    const implied = Math.round(p.tvl_usd * multiple * growthMult * ageMult * chainMult);
    const partial: Omit<BoardRow, "farm_steps"> = {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_years: age,
      multiple,
      multiple_basis: useCategory ? "category median" : "overall median",
      growth_mult: growthMult,
      age_mult: ageMult,
      chain_mult: chainMult,
      implied_value_usd: implied,
      watchlist: watchlist.has(p.slug),
    };
    scored.push({ ...partial, farm_steps: buildFarmSteps(partial) });
  }
  scored.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    return a.slug < b.slug ? -1 : 1;
  });

  const belowFloor = scored.filter((r) => r.tvl_usd < snapshot.floor_usd).length;
  const aboveFloor = scored.filter(
    (r) => r.tvl_usd >= snapshot.floor_usd && !r.watchlist,
  ).length;
  return {
    rows: scored,
    asOf: snapshot.as_of,
    floor: snapshot.floor_usd,
    watchlistTotal: snapshot.watchlist.length,
    watchlistCovered: scored.filter((r) => r.watchlist).length,
    belowFloor,
    aboveFloor,
    setAside: snapshot.protocols.filter((p) => p.gecko_id !== null || p.symbol !== null).length,
  };
}
