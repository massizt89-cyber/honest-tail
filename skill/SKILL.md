---
name: honest-tail
description: Run Honest Tail — sweep fresh Solana long-tail pools via CoinGecko onchain data, judge each token against the user's own screening gates, record timestamped SAFE/CAUTION/AVOID verdicts, and report to Telegram. Use when asked to scan new Solana tokens, check the radar, or explain a verdict.
---

# Honest Tail (Agent Skill)

Your trenching style. Your gates. Your radar.

## What it does
The agent autonomously polls CoinGecko's onchain (GeckoTerminal) endpoints for
new Solana pools — the user never pastes an address. Each candidate is
researched (liquidity, holder concentration, mint/freeze authority, pool age,
honeypot/security flags, developer holding) and judged against a checklist of
gates the user controls. Every verdict is recorded with a timestamp in
`data/verdicts.jsonl` so calls can later be re-scored against reality
(honesty scoreboard).

## Commands
- `npm run sol` — one live CoinGecko call (SOL price), proves the key works.
- `npm run scan` — one radar sweep: detect, judge, record, report.
- `npm run watch` — sweep forever at the user's configured frequency.
- `npm run settings` — print the active user settings JSON.

## Rules
- API key lives only in `.env` (see `.env.example`); never print or commit it.
- Every number in a report comes from a CoinGecko response field and carries
  its source endpoint. Missing data is reported as unknown — never invented.
- No data is not a scam: unknown gates yield CAUTION, not AVOID.
- Show "On-chain data powered by GeckoTerminal (CoinGecko API)" wherever data appears.
- Settings (`data/settings.json`) are shared JSON: frequency, top-N display,
  and the gate checklist are edited identically by the website and the bot.
