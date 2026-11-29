// Launch Radar v2 model: ranks pre-token protocols by the expected value of the
// community distribution if they issued a token, and prices the work of farming
// each one. Every input is a field of the sealed snapshot; every constant is
// stated here and shown again in the dashboard's method view. Nothing is keyed
// to a protocol's name except the structural test, which reuses the watchlist's
// own published exclusions (bridged, staked and exchange products of a token
// that already trades cannot launch a first token of their own).

export interface Protocol {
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
  protocols: Protocol[];
  watchlist: string[];
}

/** The model's stated constants. The method view prints these verbatim. */
export const MODEL = {
  version: 'launch-radar-2',
  /** Prior strength, in peers, when a category median is shrunk toward the
   * global median in log space. Twelve, because the backtest below shows a
   * category median trusted sooner than that is mostly noise. */
  shrinkPeers: 12,
  /** No category multiple is trusted beyond this many times the global
   * median, nor below the global median divided by this. One peer in the
   * snapshot trades at 400 times its TVL; uncapped, it would name the board. */
  multipleCapGlobal: 8,
  multipleFloorGlobal: 5,
  /** Assumed share of implied FDV a launch gives the community, in percent. */
  allocationPct: 10,
  /** Seven-day TVL change is trusted only inside this band, in percent. */
  momentumBandPct: 25,
  /** Full no-token-duration credit accrues over about this many days. */
  durationScaleDays: 540,
  /** Most the duration factor can add: 1 + this. */
  durationCap: 0.35,
  /** Prior strength, in protocols, when a launch share is measured. */
  probabilityPrior: 6,
  /** Widen the comparable set to this many protocols before trusting a share. */
  probabilityMinPeers: 12,
  /** Multiplier applied to structurally non-launchable products. */
  structuralFactor: 0.01,
  /** Working assumption: one eligible farmer per this much TVL, in dollars. */
  tvlPerFarmer: 25_000,
  farmersFloor: 500,
  farmersCap: 250_000,
  /** The farm program every plan prices: this many weeks of steady use. */
  programWeeks: 8,
};

/** Gas and bridge costs by chain tier, in dollars: stated assumptions, used
 * everywhere a plan names a cost, so one tier means one price on every row. */
export interface ChainTier { tier: string; swap: number; bridge: number }
const TIER_A: ChainTier = { tier: 'A · Ethereum mainnet', swap: 6.4, bridge: 9 };
const TIER_B: ChainTier = { tier: 'B · busy L1', swap: 0.85, bridge: 2.5 };
const TIER_C: ChainTier = { tier: 'C · rollup / low-fee', swap: 0.12, bridge: 1.2 };
const TIER_B_CHAINS = new Set([
  'Solana', 'Binance', 'Avalanche', 'Tron', 'Sui', 'Aptos', 'Near', 'Bitcoin',
  'Hyperliquid L1', 'Monad', 'Sei', 'Fantom', 'Cronos', 'Ripple',
]);

export function chainTier(chain: string): ChainTier {
  if (chain === 'Ethereum') return TIER_A;
  if (TIER_B_CHAINS.has(chain)) return TIER_B;
  return TIER_C;
}

/** Whole-word and prefix tests the watchlist itself publishes, reused so a
 * wrapped or exchange product of a traded token cannot top this board. */
const STRUCTURAL_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

export function structuralReason(p: Protocol): string | null {
  if (p.category !== null && STRUCTURAL_CATEGORIES.has(p.category)) {
    return `category ${p.category}: a product of a token that already trades`;
  }
  if (WRAPPED_WORD.test(p.name)) return 'the name marks a wrapped or staked product of a traded token';
  if (EXCHANGE_PREFIX.test(p.name)) return 'the name begins with an exchange: its house product, not a first launch';
  if (VERSION_SUFFIX.test(p.name)) return 'the name ends in a version marker: a later version of a protocol, not a first launch';
  return null;
}

export function hasToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, Math.round((a - b) / 86_400_000));
}

function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

/** Tokenised protocols whose record carries both a market cap and a TVL: the
 * only honest yardstick the snapshot holds for what a token trades at. */
export function peerSet(snapshot: Snapshot): Protocol[] {
  return snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
}

export interface MultipleBook {
  global: number;
  /** Category median blended with the global median in log space (ratios span
   * six orders of magnitude, so an arithmetic blend is dragged by the tail),
   * then capped to a band around the global median. */
  forCategory: (category: string | null, excludeSlug?: string) => { multiple: number; peers: number; raw: number };
}

export function multipleBook(peers: Protocol[]): MultipleBook {
  const global = median(peers.map((p) => p.mcap_usd! / p.tvl_usd));
  const byCategory = new Map<string, Protocol[]>();
  for (const p of peers) {
    const key = p.category ?? '';
    const list = byCategory.get(key) ?? [];
    list.push(p);
    byCategory.set(key, list);
  }
  return {
    global,
    forCategory(category, excludeSlug) {
      const list = (byCategory.get(category ?? '') ?? []).filter((p) => p.slug !== excludeSlug);
      if (list.length === 0) return { multiple: global, peers: 0, raw: global };
      const raw = median(list.map((p) => p.mcap_usd! / p.tvl_usd));
      const n = list.length;
      const blended = Math.exp((n * Math.log(raw) + MODEL.shrinkPeers * Math.log(global)) / (n + MODEL.shrinkPeers));
      const multiple = clamp(blended, global / MODEL.multipleFloorGlobal, global * MODEL.multipleCapGlobal);
      return { multiple, peers: n, raw };
    },
  };
}

/** The tokenised share among comparable protocols: same category first, the
 * TVL band widened in when the category is too small to measure. */
export function launchProbability(
  snapshot: Snapshot,
  target: Protocol,
  globalShare: number,
): { probability: number; peers: number; tokenised: number; widened: boolean } {
  const others = snapshot.protocols.filter((p) => p.slug !== target.slug);
  let set = others.filter((p) => p.category === target.category);
  let widened = false;
  if (set.length < MODEL.probabilityMinPeers) {
    widened = true;
    const lo = target.tvl_usd / 4;
    const hi = target.tvl_usd * 4;
    const inBand = others.filter((p) => p.category !== target.category && p.tvl_usd >= lo && p.tvl_usd <= hi);
    set = set.concat(inBand);
  }
  const tokenised = set.filter(hasToken).length;
  const m = MODEL.probabilityPrior;
  const probability = clamp((tokenised + m * globalShare) / (set.length + m), 0.05, 0.95);
  return { probability, peers: set.length, tokenised, widened };
}

export interface Factors {
  multiple: number;
  multiplePeers: number;
  impliedFdv: number;
  momentum: number;
  duration: number;
  age: number | null;
  probability: number;
  probabilityPeers: number;
  structural: string | null;
  structuralFactor: number;
  pool: number;
  farmers: number;
  perFarmer: number;
}

export function scoreProtocol(snapshot: Snapshot, book: MultipleBook, globalShare: number, p: Protocol): Factors {
  const { multiple, peers } = book.forCategory(p.category);
  const impliedFdv = p.tvl_usd * multiple;
  const chg = p.change_7d === null ? 0 : clamp(p.change_7d, -MODEL.momentumBandPct, MODEL.momentumBandPct);
  const momentum = 1 + chg / 100;
  const age = ageDays(snapshot.as_of, p.listed_at);
  const duration = age === null ? 1 : 1 + MODEL.durationCap * (1 - Math.exp(-age / MODEL.durationScaleDays));
  const lp = launchProbability(snapshot, p, globalShare);
  const structural = structuralReason(p);
  const structuralFactor = structural === null ? 1 : MODEL.structuralFactor;
  const pool =
    impliedFdv * momentum * duration * lp.probability * (MODEL.allocationPct / 100) * structuralFactor;
  const farmers = clamp(Math.round(p.tvl_usd / MODEL.tvlPerFarmer), MODEL.farmersFloor, MODEL.farmersCap);
  return {
    multiple,
    multiplePeers: peers,
    impliedFdv,
    momentum,
    duration,
    age,
    probability: lp.probability,
    probabilityPeers: lp.peers,
    structural,
    structuralFactor,
    pool,
    farmers,
    perFarmer: pool / farmers,
  };
}

/** "$6.40" under a hundred dollars, "$154" above: one format everywhere. */
export function usd(x: number): string {
  if (x < 100) return `$${x.toFixed(2)}`;
  return `$${Math.round(x).toLocaleString('en-US')}`;
}

export interface PlanStep {
  text: string;
  cost: number;
  minutes: number;
}

export interface Plan {
  steps: PlanStep[];
  totalCost: number;
  totalMinutes: number;
  hoursPerWeek: number;
  netMultiple: number;
}

interface FarmCtx {
  chain: string;
  tier: ChainTier;
  weeks: number;
}

/** The two product actions a category is farmed with. Costs are counts of the
 * home chain's swap price, so the tier table prices every plan alike. */
function coreActions(category: string | null): { a: string; b: string } {
  switch (category) {
    case 'Dexs':
      return { a: 'swap through the exchange itself', b: 'hold a liquidity position in a main pair' };
    case 'Lending':
      return { a: 'supply an asset and keep it supplied', b: 'run small borrow-and-repay cycles against the supply' };
    case 'Derivatives':
      return { a: 'open and close small perpetual positions', b: 'trade a second market the venue lists' };
    case 'CDP':
    case 'CDP Manager':
      return { a: 'deposit collateral and mint the stablecoin', b: 'adjust the position and repay part of the mint' };
    case 'Liquid Staking':
    case 'Staking Pool':
      return { a: 'stake the base asset through the protocol', b: 'hold the staking receipt and restake the rewards' };
    case 'Restaking':
    case 'Liquid Restaking':
    case 'Restaked BTC':
      return { a: 'restake an asset through the protocol', b: 'hold the restaked position across the season' };
    case 'Bridge':
    case 'Canonical Bridge':
    case 'Cross Chain Bridge':
      return { a: 'bridge assets across in both directions', b: 'bridge a second route the bridge serves' };
    case 'Launchpad':
      return { a: 'take part in the sales the launchpad runs', b: 'join the community rounds between sales' };
    case 'Risk Curators':
      return { a: 'deposit into a curated vault and keep it deposited', b: 'move part of the deposit into a second vault the curator runs' };
    case 'Onchain Capital Allocator':
      return { a: 'allocate into one of the allocator\'s strategies', b: 'rebalance between two of its strategies' };
    case 'RWA':
      return { a: 'subscribe to a real-world-asset vault', b: 'hold the vault share through a full reporting cycle' };
    case 'Leveraged Farming':
    case 'Farm':
      return { a: 'open a farmed position and keep it open', b: 'rebalance the position as its range or rate moves' };
    case 'Chain':
      return { a: 'transact on the chain itself, swaps first', b: 'use a second application deployed on the chain' };
    case 'Yield':
    case 'Yield Aggregator':
    case 'Liquidity Manager':
      return { a: 'deposit into a yield vault and keep it deposited', b: 'claim the yield and restake it into the same vault' };
    default:
      return { a: 'use the core product with a real deposit', b: 'use a second feature of the same product' };
  }
}

/** A costed farm plan: every step names its price in dollars and minutes, and
 * the totals are the sums of the steps, so the page and the board agree. */
export function farmPlan(p: Protocol, perFarmer: number): Plan {
  const chain = p.chains[0] ?? 'Ethereum';
  const ctx: FarmCtx = { chain, tier: chainTier(chain), weeks: MODEL.programWeeks };
  const { swap, bridge } = ctx.tier;
  const core = coreActions(p.category);
  const steps: PlanStep[] = [];
  const push = (text: string, cost: number, minutes: number) =>
    steps.push({ text, cost: Math.round(cost * 100) / 100, minutes });

  const capital = ctx.tier === chainTier('Ethereum') ? 1000 : swap <= 0.2 ? 250 : 400;
  push(
    `Set up one wallet and fund it on ${chain} with about ${usd(capital)} of working capital. Bridging in costs about ${usd(bridge)} and 20 minutes. One wallet used steadily is the unit most eligibility snapshots count.`,
    bridge,
    20,
  );
  const aCount = 24;
  push(
    `Weeks 1-${ctx.weeks}: ${core.a}, 3 times a week, ${aCount} actions at ${usd(swap)} gas each, ${usd(aCount * swap)} in fees and about ${aCount * 3} minutes in all. Activity spread over weeks reads as a user; the same volume in one day reads as a script.`,
    aCount * swap,
    aCount * 3,
  );
  const bCost = 2 * 1.4 * swap;
  push(
    `From week 2: ${core.b}. Opening and later closing the position is 2 actions at ${usd(1.4 * swap)} gas each, ${usd(bCost)} in fees and about 25 minutes; the capital stays at risk in between, which is the part a snapshot can see.`,
    bCost,
    25,
  );
  const rhythmCount = ctx.weeks;
  push(
    `Every week after that, one small maintenance action — a rebalance, a claim of rewards or a top-up — ${rhythmCount} actions at ${usd(swap)} each, ${usd(rhythmCount * swap)} and about ${rhythmCount * 4} minutes. A wallet that returns weekly is rarely filtered as a sybil.`,
    rhythmCount * swap,
    rhythmCount * 4,
  );
  if (p.chains.length > 1) {
    const second = p.chains[1]!;
    const t2 = chainTier(second);
    push(
      `In week 4, repeat the core action on ${second}, the protocol's second chain: bridging over costs about ${usd(t2.bridge)}, 4 actions there cost ${usd(4 * t2.swap)}, about 35 minutes with the bridge wait. Multi-chain use is cheap insurance if eligibility is read per chain.`,
      t2.bridge + 4 * t2.swap,
      35,
    );
  } else {
    push(
      `In week 4, vote in the protocol's governance or join its public community call and leave a traceable comment: about ${usd(0.3 * swap)} in gas, 20 minutes. Off-chain and governance traces are the second thing eligibility lists most often ask for.`,
      0.3 * swap,
      20,
    );
  }
  push(
    `Hold the position through week ${ctx.weeks} without withdrawing, and check the position twice a month: no gas, about 20 minutes in all. Closing early to chase the next farm is how wallets fall out of snapshot windows.`,
    0,
    20,
  );
  push(
    `From week 6, keep a note of every transaction hash. If a token or points program is announced, claim from this same wallet: one claim transaction, about ${usd(swap)} in gas and 15 minutes. Claiming from a fresh wallet forfeits the history the plan built.`,
    swap,
    15,
  );

  const totalCost = steps.reduce((sum, s) => sum + s.cost, 0);
  const totalMinutes = steps.reduce((sum, s) => sum + s.minutes, 0);
  return {
    steps,
    totalCost: Math.round(totalCost * 100) / 100,
    totalMinutes,
    hoursPerWeek: Math.round((totalMinutes / ctx.weeks / 60) * 10) / 10,
    netMultiple: totalCost > 0 ? perFarmer / totalCost : 0,
  };
}

/** Backtest on the snapshot's own tokenised protocols: hide each one's token,
 * predict its value from TVL with the same peer multiples the board uses, and
 * measure the miss. Leave-one-out in-sample, plus a held-out split where the
 * multiples are fitted on one half of the peers and tested on the other. */
export interface Calibration {
  peers: number;
  looMedianRatio: number;
  looWithin2x: number;
  looWithin3x: number;
  looMedianAbsLog2: number;
  looSpearman: number;
  heldOutMedianRatio: number;
  heldOutWithin2x: number;
  naiveMedianRatio: number;
  naiveWithin2x: number;
  naiveHeldOutWithin2x: number;
}

function ratioStats(pairs: { predicted: number; actual: number }[]): {
  medianRatio: number;
  within2: number;
  within3: number;
  medianAbsLog2: number;
} {
  const ratios = pairs.map(({ predicted, actual }) => predicted / actual);
  const within = (band: number) =>
    pairs.filter(({ predicted, actual }) => {
      const r = predicted / actual;
      return r >= 1 / band && r <= band;
    }).length / pairs.length;
  return {
    medianRatio: median(ratios),
    within2: within(2),
    within3: within(3),
    medianAbsLog2: median(pairs.map(({ predicted, actual }) => Math.abs(Math.log2(predicted / actual)))),
  };
}

function spearman(pairs: { predicted: number; actual: number }[]): number {
  const ranks = (values: number[]): number[] => {
    const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
    const out = new Array<number>(values.length);
    for (let at = 0; at < order.length; at++) out[order[at]!.i] = at + 1;
    return out;
  };
  const rx = ranks(pairs.map((p) => p.predicted));
  const ry = ranks(pairs.map((p) => p.actual));
  const n = pairs.length;
  const mx = rx.reduce((a, b) => a + b, 0) / n;
  const my = ry.reduce((a, b) => a + b, 0) / n;
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < n; i++) {
    cov += (rx[i]! - mx) * (ry[i]! - my);
    vx += (rx[i]! - mx) ** 2;
    vy += (ry[i]! - my) ** 2;
  }
  return vx === 0 || vy === 0 ? 0 : cov / Math.sqrt(vx * vy);
}

export function calibrate(snapshot: Snapshot): { calibration: Calibration; book: MultipleBook } {
  const peers = peerSet(snapshot);
  const book = multipleBook(peers);
  const looPairs = peers.map((p) => ({
    predicted: p.tvl_usd * book.forCategory(p.category, p.slug).multiple,
    actual: p.mcap_usd!,
  }));
  const naivePairs = peers.map((p) => ({ predicted: p.tvl_usd * book.global, actual: p.mcap_usd! }));
  const loo = ratioStats(looPairs);
  const naive = ratioStats(naivePairs);

  // Held out: a deterministic split on the slug's character sum. Multiples are
  // fitted on one half only, then read the other half, both ways round.
  const half = (p: Protocol): number =>
    [...p.slug].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 2;
  const heldPairs: { predicted: number; actual: number }[] = [];
  const naiveHeldPairs: { predicted: number; actual: number }[] = [];
  for (const testHalf of [0, 1]) {
    const fitBook = multipleBook(peers.filter((p) => half(p) !== testHalf));
    for (const p of peers.filter((q) => half(q) === testHalf)) {
      heldPairs.push({ predicted: p.tvl_usd * fitBook.forCategory(p.category).multiple, actual: p.mcap_usd! });
      naiveHeldPairs.push({ predicted: p.tvl_usd * fitBook.global, actual: p.mcap_usd! });
    }
  }
  const held = ratioStats(heldPairs);
  const naiveHeld = ratioStats(naiveHeldPairs);
  return {
    book,
    calibration: {
      peers: peers.length,
      looMedianRatio: loo.medianRatio,
      looWithin2x: loo.within2,
      looWithin3x: loo.within3,
      looMedianAbsLog2: loo.medianAbsLog2,
      looSpearman: spearman(looPairs),
      heldOutMedianRatio: held.medianRatio,
      heldOutWithin2x: held.within2,
      naiveMedianRatio: naive.medianRatio,
      naiveWithin2x: naive.within2,
      naiveHeldOutWithin2x: naiveHeld.within2,
    },
  };
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface RadarRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl: number;
  change7d: number | null;
  ageDays: number | null;
  watch: boolean;
  rank: number;
  impliedFdv: number;
  multiple: number;
  multiplePeers: number;
  momentum: number;
  duration: number;
  probability: number;
  probabilityPeers: number;
  structural: string | null;
  value: number;
  farmers: number;
  perFarmer: number;
  planCost: number;
  planMinutes: number;
  hoursPerWeek: number;
  net: number;
  steps: { t: string; c: number; m: number }[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  tvl: number;
  mcap: number;
  actualMultiple: number;
  predictedFdv: number;
  ratio: number;
}

export interface RadarData {
  asOf: string;
  source: string;
  floorUsd: number;
  modelVersion: string;
  counts: { protocols: number; preToken: number; tokenised: number; watchlist: number };
  globalMultiple: number;
  globalShare: number;
  calibration: Calibration;
  rows: RadarRow[];
  live: LiveRow[];
}

const roundTo = (x: number, dp: number): number => {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
};

export function buildEntry(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { calibration, book } = calibrate(snapshot);
  const tokenised = snapshot.protocols.filter(hasToken).length;
  const globalShare = tokenised / snapshot.protocols.length;
  const watch = new Set(snapshot.watchlist);

  const scored = snapshot.protocols
    .filter((p) => !hasToken(p))
    .map((p) => {
      const f = scoreProtocol(snapshot, book, globalShare, p);
      const plan = farmPlan(p, f.perFarmer);
      return { p, f, plan };
    })
    .sort((a, b) => b.f.pool - a.f.pool || (a.p.slug < b.p.slug ? -1 : 1));

  const board: BoardRow[] = [];
  const rows: RadarRow[] = [];
  scored.forEach(({ p, f, plan }, i) => {
    const rank = i + 1;
    const value = Math.max(1, Math.round(f.pool));
    board.push({ slug: p.slug, name: p.name, rank, implied_value_usd: value, farm_steps: plan.steps.map((s) => s.text) });
    rows.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl: p.tvl_usd,
      change7d: p.change_7d,
      ageDays: f.age,
      watch: watch.has(p.slug),
      rank,
      impliedFdv: Math.round(f.impliedFdv),
      multiple: roundTo(f.multiple, 4),
      multiplePeers: f.multiplePeers,
      momentum: roundTo(f.momentum, 4),
      duration: roundTo(f.duration, 4),
      probability: roundTo(f.probability, 4),
      probabilityPeers: f.probabilityPeers,
      structural: f.structural,
      value,
      farmers: f.farmers,
      perFarmer: roundTo(f.perFarmer, 2),
      planCost: plan.totalCost,
      planMinutes: plan.totalMinutes,
      hoursPerWeek: plan.hoursPerWeek,
      net: roundTo(plan.netMultiple, 2),
      steps: plan.steps.map((s) => ({ t: s.text, c: s.cost, m: s.minutes })),
    });
  });

  const live: LiveRow[] = peerSet(snapshot)
    .map((p) => {
      const predicted = p.tvl_usd * book.forCategory(p.category, p.slug).multiple;
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        tvl: p.tvl_usd,
        mcap: p.mcap_usd!,
        actualMultiple: roundTo(p.mcap_usd! / p.tvl_usd, 4),
        predictedFdv: Math.round(predicted),
        ratio: roundTo(predicted / p.mcap_usd!, 3),
      };
    })
    .sort((a, b) => b.mcap - a.mcap);

  return {
    board,
    radar: {
      asOf: snapshot.as_of,
      source: snapshot.source,
      floorUsd: snapshot.floor_usd,
      modelVersion: MODEL.version,
      counts: {
        protocols: snapshot.protocols.length,
        preToken: scored.length,
        tokenised,
        watchlist: snapshot.watchlist.length,
      },
      globalMultiple: roundTo(book.global, 4),
      globalShare: roundTo(globalShare, 4),
      calibration,
      rows,
      live,
    },
  };
}

export function parseSnapshot(text: string): Snapshot {
  const parsed = JSON.parse(text) as Snapshot;
  if (!Array.isArray(parsed.protocols) || !Array.isArray(parsed.watchlist) || typeof parsed.as_of !== 'string') {
    throw new Error('snapshot does not carry the expected shape');
  }
  return parsed;
}

/** The gate's board rules, checked before anything is written. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100 to 4000`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < byRank.length; i++) {
    const row = byRank[i]!;
    if (row.rank !== i + 1) return `ranks are not exactly 1 to N at ${row.slug}`;
    if (!known.has(row.slug)) return `row ${row.slug} is not a protocol in the snapshot`;
    if (seen.has(row.slug)) return `slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0 || row.implied_value_usd > 100_000_000_000_000) {
      return `row ${row.slug} carries an implied value outside the gate's band`;
    }
    if (i > 0 && row.implied_value_usd > byRank[i - 1]!.implied_value_usd) {
      return `implied value rises at rank ${row.rank}`;
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${row.slug} holds ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `a farm step of ${row.slug} runs ${len} characters`;
    }
  }
  if (new Set(board.map((r) => r.implied_value_usd)).size === 1) return 'every implied value is the same';
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist protocol ${slug} is missing from the board`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
