# Honest Tail Telegram — live bot, honest scope

The competition bot **@honest_tail_radar_bot is live** and its profile
description has been verified. The public channel
[@honest_tail_radar](https://t.me/honest_tail_radar) carries the same round
cards for anyone to read; the bot itself serves one shared gate set and two
owner chats. Flow: set gates on the website, the radar
scans new tokens, and a sourced card arrives in Telegram.

Honest scope today: **one shared gate set and two owner chats**. Separate
settings per Telegram user are not built yet, so this is not yet a public
multi-user service. The same card has been delivered to two owner chats,
with duplicate state kept separately for each recipient.

The website frequency is configurable. The competition deployment runs
directly every 15 minutes without an AI agent turn per round, holds reports
from 23:30 to 06:00 WIB, and stops after 22 Dec 2026 19:00 WIB unless the
owner extends it. Submitted evidence is frozen separately before the
deadline; later rounds do not silently change submitted numbers.

Colour is a gate result, not an absolute order to buy:

- **GREEN** — every active gate is known and passed. Not a promise of profit.
- **YELLOW** — every other pool still alive: a gate failed or is still
  unknown, including not enough evidence; the exact risk is named, and the
  user may still take it if that risk fits.
- **RED** — proven hard danger or a dead market; a dead pool is never green.

Every finished round is reported, not only rounds with an early candidate
or pass. The round card prints green/yellow/red counts for all pools, all
greens without a cap and the strongest yellows up to the display top N
(5 today), each with a separate token card carrying its address and risk;
green never removes yellow. Remaining yellows and ordinary reds stay on
the website with their reasons, without token-card spam. Yellow order is
open and deterministic: early pass, not enough evidence, former early
candidate, other yellows; then most user gates passed, fewest failed, most
checks survived, highest last liquidity, highest last 5-minute volume,
pool address as the fixed tie-break.

A 15-minute early pass with unknown evidence is never SAFE or full green.
This round lane is separate from the historical radar ledger (108 verdicts,
including 56 CAUTION accumulated over earlier sweeps; SAFE / CAUTION /
AVOID stay exactly as recorded) — the numbers are never mixed.

## Self-hosted setup — credentials never go through chat

A self-hosted copy without Telegram credentials writes every report to
`data/outbox/` in the exact format the bot would send.

1. On your phone, talk to **@BotFather** and create a bot.
2. Put its token into the local `.env` through a secure local path only.
   **Never paste the token or chat id into chat, an issue, or the repo.**
   `.env` is git-ignored and the code never prints the token.
3. Open your bot in Telegram and send it `/start`.
4. On the machine, use `npm run telegram:chat-id` to find the chat and store
   it locally, then `npm run telegram:test` to prove delivery for that copy.
5. Messages over Telegram's 4096-character limit are split on line
   boundaries.

On-chain data powered by GeckoTerminal (CoinGecko API).
