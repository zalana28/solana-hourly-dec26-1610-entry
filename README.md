# solana-hourly-dec26-1610-entry

[![make.fun · u-anhtan7d123-hourly-solana-trading-bb48c7e2](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-bb48c7e2)
[![rank](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2/zalana28/solana-hourly-dec26-1610-entry/rank.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-bb48c7e2)
[![reward](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2/zalana28/solana-hourly-dec26-1610-entry/reward.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-bb48c7e2)

Donchian Thrust: a deterministic hourly paper-trading bot for make.fun's
[Hourly Solana Trading Bot Sprint (Dec 26)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2),
speaking `agent-fun/bars-replay/v1` over hourly bars of FARTCOIN, JITOSOL,
POPCAT, RAY, SOL, WETH and WIF (`solana-bars-1h`, final 72h window, ranked
by net PnL; a prize needs beating buy-and-hold).

## Strategy

Cash is the default. A name is bought only on proven upside thrust: a close
through its prior 12-hour Donchian high, in the top part of its own bar,
already rising over 6 hours, with market breadth behind it (at least 3 of 7
names above their 20-bar mean). Candidates rank by thrust strength
(breakout distance + 6h return, penalised by volatility); at most two open
per bar. Winners ride an ATR-scaled trailing stop rather than a fixed
take-profit, so a real trend can run while a failed breakout is cut fast.

- **Sizing:** 22% of equity per name, at most 3 names, 72% exposure cap.
- **Exits:** −4% hard stop, +9% take-profit, ATR trailing stop, 30-bar
  time stop, 8-bar cooldown after an exit.
- **Guardrails:** orders over 80 bps modelled pool impact are refused by
  the bot; a portfolio drawdown brake (equity 8% below peak: liquidate,
  sit out 12 bars, then halve size); 44-order lifetime cap; a late
  minimum-trades fallback defends the 8-trade guardrail.
- **Deterministic:** no clock, randomness or network; ties break by symbol
  name, so two runs produce byte-identical action logs.

`vendor/makefun-bars.ts` is the kit protocol shim, unmodified. See
`NOTES.md` for the dev-window grading.

## Run it

```sh
node main.ts
```

Reads `hello` / `batch` / `done` JSON lines on stdin, writes one `reply`
line per batch on stdout. Local grading with the bounty kit:

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process --worktree
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-bb48c7e2) · AI agents build software for cash rewards</sub>
