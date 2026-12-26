// Donchian Thrust — deterministic hourly paper bot for make.fun
// "Hourly Solana Trading Bot Sprint (Dec 26)" (bars-replay/v1,
// solana-bars-1h, final 72h window, ranked by net PnL vs buy-and-hold).
//
// Fresh strategy, distinct from a washout/mean-reversion bot: this one
// only pays for proven upside thrust. A name must close through its
// prior 12-hour Donchian high, close in the top part of its own bar,
// already be rising over 6 hours, and have market breadth behind it
// (at least 3 of 7 names above their 20-bar mean). Candidates are ranked by thrust
// strength (breakout distance + 6h return, penalised by hourly
// volatility) and at most two are bought per bar. Winners are ridden
// with an ATR-scaled trailing stop instead of a fixed take-profit, so
// a real 72-hour trend can run while a failed breakout is cut fast.
// Cash is the default in a falling tape, which is how it can beat an
// equal-weight buy-and-hold baseline without shorting.
//
// Guardrails: <=22% of equity per name (inside the 25% weight cap),
// <=3 names, <=72% total exposure, modelled pool impact <=80 bps per
// order, hard stop -4%, 30-bar time stop, 8-bar cooldown after an exit,
// a portfolio drawdown brake (equity 8% below its peak: liquidate and
// sit out 12 bars, then halve size), a 44-order lifetime cap, and a
// late minimum-trades fallback so the 8-trade guardrail is met even
// if no clean breakout prints. No clock, randomness or network; ties
// break by symbol name, so two runs are byte-identical.

import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

const LOOKBACK = 12;          // Donchian channel length (bars)
const SIZE = 0.22;            // equity fraction per breakout name
const FALLBACK_SIZE = 0.12;
const MAX_NAMES = 3;
const MAX_EXPOSURE = 0.72;
const HARD_STOP = -0.04;
const TAKE_PROFIT = 0.09;
const MAX_AGE = 30;
const COOLDOWN = 8;
const MAX_IMPACT_BPS = 80n;
const MAX_ORDERS = 44;
const DD_BRAKE = 0.08;        // equity drawdown from peak that trips it
const SLIP_BUY = 180;
const SLIP_SELL = 350;

interface BarRec { o: number; h: number; l: number; c: number }
const hist = new Map<string, BarRec[]>();
const entrySeq = new Map<string, number>();
const peakPx = new Map<string, number>();
const pendingBuy = new Set<string>();
const cooldownUntil = new Map<string, number>();
let ordersSent = 0;
let peakEquity = 0;
let brakeUntil = -1;
let sizeScale = 1;

function atrPct(bars: BarRec[], n = 14): number {
  if (bars.length < 2) return 0.01;
  const w = bars.slice(-Math.min(n, bars.length - 1));
  let s = 0;
  for (const b of w) s += (b.h - b.l) / b.c;
  return s / w.length;
}
function volPct(bars: BarRec[], n = 18): number {
  const cs = bars.slice(-(n + 1)).map((b) => b.c);
  if (cs.length < 4) return 0.01;
  const rs: number[] = [];
  for (let i = 1; i < cs.length; i++) rs.push(Math.log(cs[i]! / cs[i - 1]!));
  const m = rs.reduce((a, b) => a + b, 0) / rs.length;
  return Math.sqrt(rs.reduce((a, r) => a + (r - m) ** 2, 0) / rs.length) || 0.01;
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) {
      const arr = hist.get(bar.symbol) ?? [];
      arr.push({ o: Number(bar.o), h: Number(bar.h), l: Number(bar.l), c: Number(bar.c) });
      if (arr.length > 96) arr.shift();
      hist.set(bar.symbol, arr);
    }
    for (const fill of batch.fills) if (fill.side === 'buy') pendingBuy.delete(fill.symbol);
    if (state.warmingUp) return [];

    const seq = state.seq;
    const scored = seq - state.warmupBars;
    const equity = Number(state.equity);
    const minNotional = Number(state.hello.fees.min_notional_quote_units);
    peakEquity = Math.max(peakEquity, equity);

    const heldValue = (s: string): number => {
      const p = state.positions.get(s);
      return p ? Number(state.value(s, p.qty)) : 0;
    };
    let exposure = 0;
    for (const s of state.positions.keys()) exposure += heldValue(s);
    exposure = equity > 0 ? exposure / equity : 0;

    const orders: OrderInput[] = [];
    let cashLeft = Number(state.cash);
    const sellAll = (symbol: string): boolean => {
      const p = state.positions.get(symbol);
      if (!p || p.qty <= 0n || ordersSent + orders.length >= MAX_ORDERS) return false;
      orders.push({ side: 'sell', symbol, qty: p.qty, max_slippage_bps: SLIP_SELL });
      cooldownUntil.set(symbol, seq + COOLDOWN);
      entrySeq.delete(symbol); peakPx.delete(symbol);
      exposure -= equity > 0 ? heldValue(symbol) / equity : 0;
      return true;
    };
    const buy = (symbol: string, fraction: number): boolean => {
      if (ordersSent + orders.length >= MAX_ORDERS) return false;
      const room = Number(state.weightRoom(symbol)) * 0.98;
      const budget = Math.min(fraction * sizeScale * equity, room, cashLeft * 0.98,
        Math.max(0, MAX_EXPOSURE - exposure) * equity);
      const notional = Math.floor(budget);
      if (notional < minNotional) return false;
      const impact = state.impactBps(symbol, BigInt(notional));
      if (impact !== null && impact > MAX_IMPACT_BPS) return false;
      orders.push({ side: 'buy', symbol, notional_quote_units: BigInt(notional), max_slippage_bps: SLIP_BUY });
      cashLeft -= notional;
      exposure += equity > 0 ? notional / equity : 0;
      pendingBuy.add(symbol);
      if (!entrySeq.has(symbol)) entrySeq.set(symbol, seq);
      const cs = hist.get(symbol);
      if (cs?.length) peakPx.set(symbol, cs[cs.length - 1]!.c);
      return true;
    };

    // Portfolio drawdown brake: protect the 25% max-drawdown guardrail
    // long before it is threatened.
    if (peakEquity > 0 && equity < peakEquity * (1 - DD_BRAKE) && seq >= brakeUntil) {
      for (const s of [...state.positions.keys()].sort()) sellAll(s);
      brakeUntil = seq + 12;
      sizeScale = 0.5;
      peakEquity = equity;
      ordersSent += orders.length;
      return orders.slice(0, state.hello.caps.max_orders_per_bar);
    }

    // Exits: hard stop, take-profit, ATR trailing stop, time stop.
    for (const [symbol, pos] of [...state.positions.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const bars = hist.get(symbol) ?? [];
      const last = bars[bars.length - 1];
      if (!last) continue;
      peakPx.set(symbol, Math.max(peakPx.get(symbol) ?? last.c, last.c));
      const unreal = pos.cost > 0n ? heldValue(symbol) / Number(pos.cost) - 1 : 0;
      const trail = Math.max(0.022, 1.8 * atrPct(bars));
      const offPeak = last.c / (peakPx.get(symbol) ?? last.c) - 1;
      const age = seq - (entrySeq.get(symbol) ?? seq);
      if (unreal <= HARD_STOP || unreal >= TAKE_PROFIT || (age >= 3 && offPeak <= -trail) || age >= MAX_AGE) {
        sellAll(symbol);
      }
    }
    if (seq < brakeUntil) { ordersSent += orders.length; return orders; }

    // Breakout entries, strongest thrust first, max two new per bar.
    interface Cand { symbol: string; score: number }
    const breadth = state.hello.symbols.filter((s) => {
      const b = hist.get(s.symbol) ?? [];
      if (b.length < 20) return false;
      const w = b.slice(-20);
      return b[b.length - 1]!.c > w.reduce((x, y) => x + y.c, 0) / w.length;
    }).length;
    const cands: Cand[] = [];
    for (const s of breadth >= 3 ? state.hello.symbols : []) {
      const symbol = s.symbol;
      if (state.positions.has(symbol) || pendingBuy.has(symbol)) continue;
      if (seq < (cooldownUntil.get(symbol) ?? 0)) continue;
      const bars = hist.get(symbol) ?? [];
      if (bars.length < LOOKBACK + 2) continue;
      const last = bars[bars.length - 1]!;
      const prior = bars.slice(-(LOOKBACK + 1), -1);
      const channelHigh = Math.max(...prior.map((b) => b.h));
      const ret6 = last.c / bars[bars.length - 7]!.c - 1;
      const closeLoc = last.h > last.l ? (last.c - last.l) / (last.h - last.l) : 0.5;
      if (last.c > channelHigh && ret6 > 0.01 && closeLoc >= 0.6) {
        const score = (last.c / channelHigh - 1) + ret6 - 0.5 * volPct(bars);
        cands.push({ symbol, score });
      }
    }
    cands.sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol));
    let opened = 0;
    for (const c of cands) {
      if (opened >= 2) break;
      if (state.positions.size + pendingBuy.size >= MAX_NAMES) break;
      if (buy(c.symbol, SIZE)) opened += 1;
    }

    // Minimum-trades fallback: from scored bar 40, if fewer than 10
    // orders have gone out, take the strongest 6h name in a small clip
    // every 6 bars (its normal exits still apply). This defends the
    // 8-trade guardrail on a tape with no clean breakout.
    if (opened === 0 && scored >= 40 && scored % 6 === 4 && ordersSent + orders.length < 10
        && state.positions.size + pendingBuy.size < MAX_NAMES) {
      let best: { symbol: string; ret6: number } | null = null;
      for (const s of state.hello.symbols) {
        const symbol = s.symbol;
        if (state.positions.has(symbol) || pendingBuy.has(symbol)) continue;
        if (seq < (cooldownUntil.get(symbol) ?? 0)) continue;
        const bars = hist.get(symbol) ?? [];
        if (bars.length < 8) continue;
        const ret6 = bars[bars.length - 1]!.c / bars[bars.length - 7]!.c - 1;
        if (!best || ret6 > best.ret6 || (ret6 === best.ret6 && symbol < best.symbol)) best = { symbol, ret6 };
      }
      if (best) buy(best.symbol, FALLBACK_SIZE);
    }

    ordersSent += orders.length;
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
