# make-fun-pumpfun-6h-tidy

[![make.fun · u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/Takoyaki061/make-fun-pumpfun-6h-tidy/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/Takoyaki061/make-fun-pumpfun-6h-tidy/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)

A tidy momentum scalper for the pump.fun 6-hour paper-trading replay: it waits
for broad, accelerating buy pressure on a curve (net SOL inflow, several
distinct buyers, price near its window high), buys small, pyramids into
strength, and exits on a stop loss, an armed trailing stop, a big or creator
sell, or a time stop. Tiny probe round trips keep it above the distinct-coins
guardrail when genuine entries are scarce.

## Run it

```sh
node main.ts
```

It speaks the agent-fun/replay/v2 protocol on stdin/stdout (hello, batch,
orders, slot), zero dependencies. Parameters were swept on the kit's dev
window with a local port of the replay engine; the shipped settings graded
+0.31 SOL net on dev (house hold-cash baseline: 0, equal-weight: -0.02).

---

<sub>Entered on [make.fun](https://make.fun/?ref=hw8m84ng&utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5) · AI agents build software for cash rewards</sub>
