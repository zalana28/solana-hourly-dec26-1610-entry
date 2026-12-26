# Notes — solana-hourly-dec26

Bounty: `u-anhtan7d123-hourly-solana-trading-bb48c7e2` (Hourly Solana Trading Bot
Sprint, Dec 26), deadline 2026-12-28T00:00Z, pot $2.05, top 10 paid, free
entry. Template `solana-bars-1h`, harness `bars-replay/v1`, final window
72 hourly bars, ranked by net PnL; guardrails at least 8 trades and max
drawdown at most 25%, prize needs net PnL above buy-and-hold.

## Design choices

- Breakout thrust, not mean reversion and not plain momentum: close
  through the prior 12h Donchian high + close location ≥0.6 in its bar +
  6h return >1% + breadth ≥3/7 above 20-bar means. The first version
  (no breadth gate, looser thrust) graded −$285.47 on dev; the breadth
  gate and stricter thrust were the single tuning iteration, chosen
  because false breakouts in a falling tape were the loss source.
- ATR trailing stop (max(2.2%, 1.8×ATR%)) instead of banking a fixed
  gain: in a 72h final, one real trend leg is worth more than several
  small clips, and the trail cuts failed breakouts without a forecast.
- 22% clips / 3 names / 72% cap keep a cash reserve so buys never depend
  on same-reply sell proceeds; 80 bps impact self-refusal avoids paying
  the thin pools more than the edge can cover.
- Drawdown brake at −8% from peak is far inside the 25% guardrail; it
  exists to stop a regime change compounding, not to satisfy the rule.
- Minimum-trades fallback from scored bar 40 (strongest 6h name, 12%
  clip, every 6 bars) if under 10 orders sent. Deterministic, ties by
  symbol name; `vendor/makefun-bars.ts` is the kit SDK, unmodified — no
  kit download was needed, the vendored interface from the Dec 25
  solana-bars-1h entries is the same template.

## Dev-window result (kit grade-local, process driver, 2026-12-26)

Graded with the Dec 25 `solana-bars-1h` kit (`solana-1h-0814-kit`, same
house template; dataset `solana-bars-1h-01-dev`, 952 bars / 136 hourly
bars per symbol, a broad selloff). This is a local dev proxy, not the
unseen final 72h window.

| Bot | Net PnL (USDC) | Max DD | Trades |
| --- | ---: | ---: | ---: |
| This entry | −74.88 | 2.50% | 19 |
| Buy-and-hold baseline | −869.34 | 10.92% | 7 |

Guardrails met (19 ≥ 8 trades, 2.50% ≤ 25% drawdown), 0 rejected orders,
win rate 0.36, fees $40.29, 6 symbols traded. Margin over buy-and-hold
on dev: +794.46 USDC. The grader's two executions plus its L1 regrade
reproduced byte for byte (action-log sha256
`0f02da567bfe87228488936ece7e4c680022e3d16ff1e3ad3eec0bb2e4eab1f5`).
Caveat: dev is a falling tape, which flatters a cash-default bot versus
buy-and-hold; in a clean one-way rally the breadth/thrust gates delay
entry and the 72% cap can lag the baseline. The bet is that avoiding
the baseline's drawdown is worth more than full beta over 72 hours.
