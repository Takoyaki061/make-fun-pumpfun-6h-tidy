// Entrypoint: hand the tidy momentum strategy to the replay shim.
// The shim reads hello/batch lines, we answer each batch with orders for that slot.
// Shipped parameters (strategy.ts DEFAULT_PARAMS) came from sweeping the dev
// window: selective entries (net inflow >= 4 SOL in 250 slots, curve real
// reserve 1-15 SOL), small first buy, pyramid adds while the signal holds,
// 400-slot time stop, big-sell exit. Dev grade: +0.31 SOL net.
import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

await runBot(createStrategy());
