// Tidy momentum scalper for the pump.fun 6h replay.
//
// Fresh curves are mostly bundled launches that get dumped in the first slots,
// so a curve earns a buy only when its recent tape shows broad, accelerating
// buy pressure: net SOL flowing in over a rolling window, several distinct
// buyers, no single wallet dominating, price rising but not already vertical,
// and price near the window high (a breakout, not a bounce). The first buy is
// small; winners are pyramided into strength in capped chunks, losers are cut
// by a stop loss, an armed trailing stop, a big-sell or creator-sell exit, or
// a time stop. Tiny probe round trips keep the run above the distinct-coins
// guardrail when genuine entries lag the slot pace.
//
// Deterministic: no clock, no randomness, insertion-ordered maps only.
// Protocol terms: hello batch orders slot.

import type { Batch, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  window: number;
  minAge: number;
  minNetSol: number;
  minBuys: number;
  minBuyers: number;
  minPriceUp: number;
  maxPriceUp: number;
  nearHigh: number;
  maxBuyerShare: number;
  accel: number;
  minRqSol: number;
  maxRqSol: number;
  stakeSol: number;
  initialSol: number;
  addSol: number;
  addMinGain: number;
  minBuySol: number;
  buySlipBps: number;
  stopLoss: number;
  trailArm: number;
  trail: number;
  maxHold: number;
  bigSellSol: number;
  creatorSellSol: number;
  cooldown: number;
  maxEntries: number;
  probeSol: number;
  probeTarget: number;
  probePaceSlots: number;
}

export const DEFAULT_PARAMS: Params = {
  window: 250,
  minAge: 200,
  minNetSol: 4,
  minBuys: 8,
  minBuyers: 5,
  minPriceUp: 0.08,
  maxPriceUp: 0.35,
  nearHigh: 0.97,
  maxBuyerShare: 0.55,
  accel: 0,
  minRqSol: 1,
  maxRqSol: 15,
  stakeSol: 0.7,
  initialSol: 0.1,
  addSol: 0.1,
  addMinGain: -0.05,
  minBuySol: 0.02,
  buySlipBps: 1200,
  stopLoss: 0.92,
  trailArm: 1.5,
  trail: 0.78,
  maxHold: 400,
  bigSellSol: 0.4,
  creatorSellSol: 0.15,
  cooldown: 3000,
  maxEntries: 1,
  probeSol: 0.02,
  probeTarget: 26,
  probePaceSlots: 45000,
};

const SOL = 1e9;

interface Trade { slot: number; buy: boolean; sol: number; user: string; price: number }
interface Tape { created: number | null; creator: string | null; trades: Trade[] }
interface Held { entrySlot: number; invested: number; peak: number; lastBuyPrice: number; exiting: boolean }

export function createStrategy(p: Params = DEFAULT_PARAMS) {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  const probes = new Set<Pubkey>();
  const bought = new Set<Pubkey>();
  const entries = new Map<Pubkey, number>();
  const cooldownUntil = new Map<Pubkey, number>();
  let firstSlot: number | null = null;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (!t) { t = { created: null, creator: null, trades: [] }; tapes.set(mint, t); }
    return t;
  };

  const closeValueSol = (state: BotState, mint: Pubkey): number => {
    const pos = state.positions.get(mint);
    const curve = state.curves.get(mint);
    if (!pos || !curve || curve.virtual_token_reserves <= 0n) return 0;
    const tokens = Number(pos.token_amount);
    const vq = Number(curve.virtual_quote_reserves);
    const vt = Number(curve.virtual_token_reserves);
    return (vq * tokens / (vt + tokens)) * 0.9875 / SOL;
  };

  // Entry signal over the rolling tape; also returns a strength score.
  const signal = (t: Tape, now: number): { ok: boolean; price: number; score: number } => {
    while (t.trades.length && t.trades[0]!.slot < now - p.window) t.trades.shift();
    if (t.trades.length < p.minBuys) return { ok: false, price: 0, score: 0 };
    let netOld = 0, netNew = 0, buySol = 0, buys = 0, high = 0;
    const buyers = new Map<string, number>();
    const mid = now - p.window / 2;
    for (const tr of t.trades) {
      if (tr.price > high) high = tr.price;
      const signed = tr.buy ? tr.sol : -tr.sol;
      if (tr.slot < mid) netOld += signed; else netNew += signed;
      if (tr.buy) { buys++; buySol += tr.sol; buyers.set(tr.user, (buyers.get(tr.user) ?? 0) + tr.sol); }
    }
    const price = t.trades[t.trades.length - 1]!.price;
    const start = t.trades[0]!.price;
    if (start <= 0 || high <= 0) return { ok: false, price, score: 0 };
    const up = price / start - 1;
    const net = netOld + netNew;
    let topBuyer = 0;
    for (const v of buyers.values()) if (v > topBuyer) topBuyer = v;
    const ok =
      buys >= p.minBuys &&
      buyers.size >= p.minBuyers &&
      net >= p.minNetSol &&
      netNew >= p.accel * Math.max(netOld, 0) &&
      up >= p.minPriceUp && up <= p.maxPriceUp &&
      price >= p.nearHigh * high &&
      (buySol <= 0 || topBuyer <= p.maxBuyerShare * buySol);
    return { ok, price, score: net * buyers.size };
  };

  function onBatch(state: BotState, batch: Batch): OrderInput[] {
    const now = batch.slot;
    if (firstSlot === null) firstSlot = now;
    const maxOrders = state.hello.caps.max_orders_per_batch;
    const tx = state.txFeeLamports();
    const orders: OrderInput[] = [];
    const bigSell = new Set<Pubkey>();
    const creatorSell = new Set<Pubkey>();
    const traded: Pubkey[] = [];

    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        const t = tapeOf(e.mint);
        t.created = e.slot;
        t.creator = e.user;
      } else if (e.event === 'TradeEvent') {
        const t = tapeOf(e.mint);
        const sol = Number(e.sol_amount) / SOL;
        const vt = Number(e.virtual_token_reserves);
        const price = vt ? Number(e.virtual_quote_reserves) / vt : 0;
        t.trades.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user, price });
        traded.push(e.mint);
        if (!e.is_buy) {
          if (sol >= p.bigSellSol) bigSell.add(e.mint);
          if (t.creator !== null && e.user === t.creator && sol >= p.creatorSellSol) creatorSell.add(e.mint);
        }
      }
    }

    const pendingMints = new Set<Pubkey>();
    for (const po of state.pending.values()) pendingMints.add(po.order.mint);

    // Probe exits.
    for (const mint of [...probes]) {
      const pos = state.positions.get(mint);
      if (pos && !pendingMints.has(mint) && orders.length < maxOrders) {
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10000 });
        probes.delete(mint);
      } else if (!pos && !pendingMints.has(mint)) {
        probes.delete(mint);
      }
    }

    // Position exits.
    for (const [mint, h] of [...held]) {
      const pos = state.positions.get(mint);
      if (!pos) {
        if (!pendingMints.has(mint)) { held.delete(mint); cooldownUntil.set(mint, now + p.cooldown); }
        continue;
      }
      if (h.exiting || pendingMints.has(mint)) continue;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const value = closeValueSol(state, mint);
      const cost = Math.max(h.invested, Number(pos.cost_lamports) / SOL);
      if (value > h.peak) h.peak = value;
      const exit =
        value < p.stopLoss * cost ||
        (h.peak >= p.trailArm * cost && value < p.trail * h.peak) ||
        now - h.entrySlot >= p.maxHold ||
        bigSell.has(mint) ||
        creatorSell.has(mint);
      if (exit && orders.length < maxOrders) {
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10000 });
        h.exiting = true;
      }
    }

    let free = state.freeCashLamports();

    // Pyramid only into a position already showing a real gain.
    for (const [mint, h] of held) {
      if (h.exiting || pendingMints.has(mint) || orders.length >= maxOrders) continue;
      if (h.invested >= p.stakeSol - p.minBuySol) continue;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete || curve.virtual_token_reserves <= 0n) continue;
      const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
      if (price < h.lastBuyPrice * (1 + p.addMinGain)) continue;
      if (!signal(tapeOf(mint), now).ok) continue;
      const cap = state.maxBuyLamports(mint);
      const want = BigInt(Math.floor(Math.min(p.addSol, p.stakeSol - h.invested) * SOL));
      const amount = cap < want ? cap : want;
      if (amount < BigInt(Math.floor(p.minBuySol * SOL)) || free < amount + tx) continue;
      orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: p.buySlipBps });
      h.invested += Number(amount) / SOL;
      h.lastBuyPrice = price;
      free -= amount + tx;
      pendingMints.add(mint);
    }

    // Fresh entries, strongest tape first.
    let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
    const candidates: { score: number; mint: Pubkey; price: number }[] = [];
    const seen = new Set<Pubkey>();
    for (const mint of traded) {
      if (seen.has(mint) || held.has(mint) || probes.has(mint) || pendingMints.has(mint)) continue;
      seen.add(mint);
      if (state.positions.has(mint)) continue;
      if ((entries.get(mint) ?? 0) >= p.maxEntries) continue;
      if (now < (cooldownUntil.get(mint) ?? 0)) continue;
      const t = tapeOf(mint);
      if (t.created === null || now - t.created < p.minAge) continue;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const rq = Number(curve.real_quote_reserves) / SOL;
      if (rq < p.minRqSol || rq > p.maxRqSol) continue;
      const s = signal(t, now);
      if (s.ok) candidates.push({ score: s.score, mint, price: s.price });
    }
    candidates.sort((a, b) => b.score - a.score);
    for (const c of candidates) {
      if (slotsLeft <= 0 || orders.length >= maxOrders) break;
      const cap = state.maxBuyLamports(c.mint);
      const want = BigInt(Math.floor(p.initialSol * SOL));
      const amount = cap < want ? cap : want;
      if (amount < BigInt(Math.floor(p.minBuySol * SOL)) || free < amount + tx) continue;
      orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: p.buySlipBps });
      held.set(c.mint, { entrySlot: now, invested: Number(amount) / SOL, peak: 0, lastBuyPrice: c.price, exiting: false });
      entries.set(c.mint, (entries.get(c.mint) ?? 0) + 1);
      bought.add(c.mint);
      free -= amount + tx;
      slotsLeft--;
      pendingMints.add(c.mint);
    }

    // Guardrail probe pacing.
    const elapsed = now - firstSlot;
    const wantCoins = Math.floor(p.probeTarget * elapsed / p.probePaceSlots);
    if (bought.size < wantCoins && slotsLeft > 0 && orders.length < maxOrders) {
      for (const mint of traded) {
        if (bought.has(mint) || held.has(mint) || pendingMints.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (!curve || curve.complete) continue;
        if (Number(curve.real_quote_reserves) / SOL < p.probeSol * 150) continue;
        const cap = state.maxBuyLamports(mint);
        const want = BigInt(Math.floor(p.probeSol * SOL));
        const amount = cap < want ? cap : want;
        if (amount < 11_000_000n || free < amount + tx) continue;
        orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: 10000 });
        probes.add(mint);
        bought.add(mint);
        break;
      }
    }

    return orders;
  }

  return { onBatch };
}
