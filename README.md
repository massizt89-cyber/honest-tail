# Honest Tail

![Honest Tail Radar logo](web/honest-tail-radar-logo.png)

**Your trenching style. Your gates. Your radar.**

> Honest Tail is a Solana long-tail radar with a public honesty scoreboard: 108 timestamped
> verdicts, 60 re-graded against live data, 94.7% accuracy on the 19 decided
> verdicts (41 unresolved, mostly quiet pools — printed, not hidden), and
> 50 guard change alerts, and a mature second look for all 100 judged pools.
> Through funnel run 47 (frozen 14 Dec 2026, 20:21 WIB): 878 pools,
> 2,996 timed checks, 34 early candidates, 14 early passes, 1,086 re-grades, and
> 0 of the 7 early passes already re-graded at 24 hours were healthy and
> actively trading two-sided in the last hour. The website recomputes these
> numbers from the append-only records on every load; the public demo copy
> carries this same frozen timestamp, and later rounds do not change it.

![Radar — the home page, live verdict table with real token icons](docs/screenshots/radar.png)
![15-minute funnel — aggregate evidence through run 47, then the latest run](docs/screenshots/funnel.png)
![My Gates — your own screening checklist](docs/screenshots/my-gates.png)
![Honesty — the public scoreboard](docs/screenshots/honesty.png)

Honest Tail is an autonomous agent that watches Solana's long tail so you don't have to.
Built for the Superteam x CoinGecko **Long Tail hackathon**; Long Tail is
the hackathon name, Honest Tail is this product.
It detects brand-new small-cap pools the moment they launch, researches each
candidate with CoinGecko onchain data, judges it against **your own screening
gates**, and sends a sourced card to Telegram
(**@honest_tail_radar_bot is live**, with its profile description verified;
public channel [@honest_tail_radar](https://t.me/honest_tail_radar)).
You never paste an address — the radar comes to you.

**Colour is a gate result, not an absolute order to buy.** Set your gates on
the website, the radar scans new tokens, and the card arrives in Telegram.
**GREEN** means every active gate is known and passed; it is not a promise
of profit. **YELLOW** is every other pool still alive — a gate failed or is
still unknown, including not enough evidence — with the exact risk named,
and you may still take it if that risk fits you. **RED** means proven hard
danger or a dead market, and a dead pool is never shown green. Every pool
in a 15-minute round gets exactly one colour: the Telegram round card prints
the green/yellow/red counts, all greens without a cap and the strongest
yellows up to the display top N (5 today), so green never removes yellow;
the remaining yellows and ordinary reds stay on the website with their
reasons instead of becoming token-card spam. Yellow order is open and
deterministic, not a secret score: early pass, then not enough evidence,
then former early candidate, then other yellows; then most user gates
passed, fewest failed, most checks survived, highest last liquidity,
highest last 5-minute volume, and pool address as the fixed tie-break.
A 15-minute early pass that still has unknown evidence is never SAFE or
full green. This round lane is separate from the historical radar ledger
(108 verdicts, including 56 CAUTION accumulated over earlier sweeps;
SAFE / CAUTION / AVOID stay exactly as recorded) — the numbers are never
mixed, and old verdicts and runs are not rewritten. Honest scope of the competition deployment today:
**one shared gate set and two owner Telegram chats** — separate settings per
Telegram user are not built yet. The website frequency is configurable;
the competition deployment now runs the staged radar directly every 15
minutes without an AI agent turn per round, through 22 Dec 2026 19:00 WIB.
Submission evidence in this repository and the public demo was frozen
14 Dec 2026, 20:21 WIB (funnel run 47); later rounds prove the product stayed alive and do
not silently change the submitted numbers. Live demo:
https://massizt89-cyber.github.io/honest-tail/ — repository:
https://github.com/massizt89-cyber/honest-tail

This is our own daily screening workflow turned into a product: every morning
we screened new launches by hand against the same gates (liquidity depth,
holder concentration, mint/freeze authority, token age, security flags,
developer holding, locked liquidity). Honest Tail runs that exact discipline automatically,
around the clock, with every number tied to its source.

## Judge path — 3 minutes

1. **Radar** (home): press **Fresh noise cut** or **Active** — trenching
   view filters, display only — then open any row. The original verdict
   comes first, the mature second look under it, actual times printed,
   then the recorded chart, trades and holders.
2. **15-minute funnel**: aggregate evidence through run 47 first (878 pools,
   2,996 checks, 34 early candidates, 14 early passes, 1,086 re-grades, 0 of 7
   early passes already re-graded at 24 hours healthy and active), then the
   latest run with every elimination reason printed. Open a token for its
   full check timeline. This lane is separate from SAFE and is not a buy signal.
3. **My Gates**: move the liquidity line and watch the preview change on
   recorded verdict-time data. The ledger does not move.
4. **Honesty**: read the decided and unresolved counts together, including
   the wrong call and the old accuracy kept in the history.
5. **Overview**: guard alerts with then → now numbers, sweep accounting for
   every scanned pool, the second-look summary, and why 0 SAFE is printed
   instead of loosened. The same path is printed inside the app.

## How it works

Build order: **(3) radar → (2) honesty scoreboard → (1) guardian.**

1. **Radar (live now)** — polls CoinGecko's onchain `new_pools` endpoint for
   Solana, enriches each candidate via `tokens/{address}/info`, applies the
   user's gate checklist, records every verdict with a timestamp, and reports
   the strongest tokens. The competition bot @honest_tail_radar_bot is live
   for one shared gate set and two owner chats; a self-hosted copy without
   Telegram credentials writes the exact report to `data/outbox/`.
2. **Honesty scoreboard (live)** — every verdict in `data/verdicts.jsonl` is
   re-graded against live pool + token data (`data/scoreboard.json`): liquidity
   and price then vs now, authority/flag changes, outcome
   (dead/collapsed/weakened/healthy/unknown) and grade
   (correct/wrong/unresolved) under rules printed on the website itself.
   First grading (9 Dec 2026, 24 verdicts): 9 correct, 11 wrong,
   4 unresolved — 45% of decided verdicts. Rules v2 (11 Dec 2026) require
   real two-sided 24h trading for "healthy" and grade only verdicts at
   least 24h old; flat pools with no market are "quiet"/unresolved, not a
   win for anyone. That grading: 60 verdicts, 16 correct, 1 wrong,
   43 unresolved; re-graded 12 Dec 2026, 18 correct, 1 wrong, 41 unresolved.
   The old 45% and 94.1% stay in the printed history; that is the point.
3. **Guardian (live, Night 3)** — re-checks every already-judged pool and
   warns on liquidity pulled, price collapsed, pool gone, mint/freeze
   authority changes, honeypot flags, and holder surges, at alert lines the
   user sets. One alert per pool per change type, then -> now numbers from
   live data. First check (11 Dec 2026): 52 pools, 21 real alerts.

The Telegram bot is the mouth; the website is the face (live radar table,
gate checklist with instant preview, frequency, top-N, public scoreboard).
The Radar is the home page — a top menu (Radar, 15-minute funnel, Overview, My Gates,
Honesty; a dropdown on phones) shows one section at a time, with hash
deep links and a working browser back button.
The Radar is one scannable, sortable row per token — life stage with a
Bonding / Graduated / Regular filter, age, liquidity and percent locked,
FDV and verified market cap, 1h volume and price change, buys/sells,
unique traders with an open active/thin/unknown signal, holders, verdict
with its one-line top risk, and confidence. Clicking a row opens the full
gate detail, the activity numbers and rule, and 5m/1h/6h/24h windows.
Every row carries the token's real CoinGecko icon next to its name plus a
short unique address (6+6 characters; full address in the row detail),
because thousands of small tokens share near-identical names and pictures
— the icon is never the only differentiator. Icons are display metadata
in `data/token-icons.json`, downloaded once and served by the radar
itself (no image CDN in the browser); the verdict ledger is never
rewritten for them, no gate reads them, and a token with no reported icon
gets a neutral "?" marker, never an invented logo (measured 11 Dec 2026:
38 real icons, 2 none reported, of 40 feed tokens).
Opening a row now also shows the live evidence behind the verdict, fetched
by the server only at that moment (five CoinGecko calls, cached five minutes,
and only for a pool already in the ledger — never an open API proxy):
website/social links labelled unverified unless GeckoTerminal verified them,
the pool fee when reported (null on all 40 feed pools measured 11 Dec 2026,
printed unknown, never 0%), a real OHLCV candlestick chart drawn from traded
intervals only (`include_empty_intervals=false`; gaps with no swap are marked
and counted, never drawn as flat candles, and the axis says it is not a
clock), the pool's latest trades with Solscan proof links and a developer
mark when the sender is CoinGecko's `developer_address` (counted over every
trade returned — the last 300 of the past 24 hours — with no bundle,
wash-trading or intent claim), and Beta top holders per wallet, labelled
Beta and unclustered, with only the judged pool identified as "pool".
Measured on the 40 feed tokens, 11 Dec 2026: charts 40/40 (1–240 candles,
23 with gaps), trades 36/40 (the 4 empty ones are two days old; the developer
wallet traded in 21, sold in 17), any social link 22/40 (0 GT-verified),
top holders only 4/40 — Beta coverage for brand-new tokens is thin, and the
page prints that instead of hiding it. None of this changes a verdict or a
gate. You can also star a watchlist and hide tokens; both live only in your
browser (localStorage, keyed by pool), no account.
Anything CoinGecko did not report prints "—" or unknown and always sorts
to the bottom; it is never shown as zero. Older verdicts keep their
original record — fields that did not exist when they were issued say so.
One agent engine behind both — settings and verdicts are plain JSON shared
by both surfaces, and saving the checklist writes the exact
`data/settings.json` the radar reads before every sweep.

### Trenching view filters — display only, separate from the verdict

Studied 12 Dec 2026 from publicly shown trenching workflows (20 filter
guides/settings and 4 complaint sources; **not** a representative trader
survey, and this product never claims one). The recurring needs were stage,
maximum age, FDV/capitalisation range, volume, liquidity, developer share
and a two-sided market — so the Radar filter panel now has exactly those as
**view** filters on verdict-time CoinGecko fields, with two editable
presets: **Fresh noise cut** (FDV ≥ $4,000, 1h volume ≥ $50, age at verdict
≤ 30 minutes) and **Active** (FDV ≥ $4,000, 1h volume ≥ $1,200, developer
≤ 5% when known), plus **My gates only**. FDV is labelled FDV, never market
cap (CoinGecko verified a market cap for 0 of 108 verdicts). Not reported
is unknown, never zero: unknown rows stay visible and counted unless the
user ticks "Hide unknown", and the panel prints how many feed tokens pass,
how many are unknown, and how many the table shows. These filters only
choose rows — verdicts, the ledger and the honesty scoreboard do not move.
Bundle, sniper, insider, smart-wallet, global-fee and real-time claims are
deliberately absent: CoinGecko summaries cannot carry them honestly.

### 15-minute funnel — a risky early lane, separate from SAFE

The verdict ledger answers "is this proven clean?" and honestly prints
0 SAFE. Trenching also asks a different, riskier question: "what is still
standing after 15 minutes, and why did the rest fall out?" The funnel
(`npm run staged`) follows the same brand-new pools through five timed
checks — 0–1 min (proven hard danger only), 1–3 (is the market alive?),
3–5 (crowd and control), 5–10 (does it endure?), 10–15 (passed, out, or
not enough evidence) — with thresholds declared before the first live run
and not lowered after the result. Its top label is `PASSED_EARLY`, never
SAFE: an early candidate is risky, the evidence score 0–100 only measures data known plus measured
positive signs (see colours and risk below), and nothing here is a buy recommendation.
Unknown data never eliminates at the start and never counts as clean;
holder counts were missing in 63/63 checks of the run below, honeypot
`unknown` 63/63, and top-10 stays unscored while bonding-curve semantics
are unverified — printed, not patched over.

The first clean run (12 Dec 2026, 04:26–04:38 UTC; the app now shows the latest run plus the aggregate): **20 pools
entered, checked 20 → 20 → 12 → 10 → 1, 0 early candidates, 0 passed,
20 eliminated**, each with its reason and full timeline (dead markets,
developer share over the user's 5% line, one wallet at 93.8% of returned
buy volume, liquidity gone, and the one pool that reached 10–15 minutes
fell on FDV, no recent buys, and liquidity below the user's $5,000 line).
An earlier 13-pool run is kept in the append-only record too: it exposed
a real data bug — graduated pools read $0 liquidity because liquidity had
moved to the destination pool — which was fixed by reading the migrated
pool CoinGecko itself names, thresholds unchanged. 60-minute and 24-hour
re-grading (`npm run staged-regrade`) refuses to grade tokens that are not
truly that old yet. A staged re-grade may only call a pool healthy while it
is still trading two-sided in the last hour; flat liquidity with no market
is quiet, never healthy.

**Aggregate through run 47, recomputed from the records (frozen 14 Dec 2026, 20:21 WIB):**
47 finished runs, 878 pools, 2,996 timed checks, 34 unique early candidates,
14 early passes (14 of them still had unknown evidence, so none is SAFE or full
green), 5 not-enough-evidence, and 1,086 re-grades (842 at 60 minutes, 244 at
24 hours). Of the 7 early passes already re-graded at 24 hours, **0 were
healthy and actively trading two-sided in the last hour**. That is printed,
not loosened: the funnel is proven as a rejection and monitoring lane, not
yet as a winner picker, and thresholds were not changed for this update.

#### Colours and the risk score (Telegram cards and website, same number)

Every funnel pool gets one colour, decided by the gates first — never by a
score cutoff. Beside the colour sits an open **risk score, 0–100, higher is
riskier**, which only measures weight inside that colour:

| Colour | Rule (last check) | Risk score |
|---|---|---|
| GREEN | Every active gate known and passed. Not a profit promise. | 0–29 |
| YELLOW | Everything else still alive: a failed gate, an unknown gate, or not enough evidence. The exact risk is printed; taking it is the user's call. | 30–69 |
| RED | Proven hard danger or a dead market. Red beats green, so a dead pool never shows green. | 70–100 |

The full formula: start at **15** (a brand-new token is risky by birth),
**+8** for each failed active gate, **+4** for each unknown active gate,
**+(100 − evidence score) × 0.15**, and **+35** for proven hard danger or a
dead market. The result is rounded, then **fenced per colour** (green 0–29,
yellow 30–69, red 70–100) so the number can never argue with the gates: a
yellow with one unknown gate stays yellow however clean the rest looks, and
a red with plenty of measured data stays red because the danger is proven.
It is an open rule index, **not a probability of rug or profit**, and it has
not been calibrated as one.

The risk score is not the **evidence score** printed next to it. Evidence
0–100 is up to 60 points for data actually known (authorities, developer
share, liquidity, FDV, volume, traders, largest buyer, holders, pool
account, honeypot, locked liquidity, socials) plus up to 40 for measured
positive signs (both authorities off, developer under the line, two-sided
trading, volume, traders, FDV, liquidity, recent 5-minute volume). Evidence
ranges overlap across colours, which is exactly why colour never comes from
it. Observed in the frozen demo evidence (run 47, frozen 14 Dec 2026,
20:21 WIB; 878 pools): green 0 pools; yellow 118 pools, risk 30–66, median
39, evidence 38–89; red 760 pools, risk 70–100, median 84, evidence 17–81.
Those are observed results, not the colour rule. This 15-minute colour lane
is separate from the historical SAFE/CAUTION/AVOID verdict book; the two
are never mixed.

## Your gates, your settings

Nothing is hard-coded. `data/settings.json` (same JSON the website checklist
writes) controls:

- **Frequency** — sweep every N minutes, or N times a day.
- **Display** — every token that is not AVOID (CAUTION is not a pass), or only the strongest top N.
- **Gate checklist** — toggle each gate and set its threshold:
  minimum liquidity (USD), max top-10 holder %, mint authority must be off,
  freeze authority must be off, minimum pool age, security flags
  (honeypot/NSFW), max developer holding %, minimum locked liquidity %
  (CoinGecko `locked_liquidity_percentage`; not reported = unknown, never
  a pass or a fail — it updates daily, so most brand-new pools are unknown,
  and a bonding curve reporting 100% is governed by the curve, which the
  verdict says out loud instead of calling it safe). Each new verdict also
  records the pool's life stage (bonding / graduated / regular, from
  `launchpad_details`), an open 1h activity signal (unique traders,
  transactions per trader, volume/liquidity, two-sided or not — displayed
  with its numbers, not a gate, and not a wash-trading claim), market cap
  when CoinGecko has verified one (null otherwise, never copied from FDV),
  5m/1h/24h windows, and a one-line risk label next to the verdict.

Ships with our **"our-screening-standard"** preset as an editable starting
point. Verdict logic: a critical gate failure (mint/freeze authority on,
honeypot) or 2+ failures → **AVOID**; one failure or any unknown data →
**CAUTION**; all gates pass → **SAFE**. No data is not a scam — unknowns are
reported as unknown, never invented.

## Setup

```bash
npm install
cp .env.example .env   # fill in your CoinGecko API key (+ optional Telegram)
npm run build
npm run sol            # one live call: SOL price (proves the key)
npm run scan           # one radar sweep
npm run watch          # sweep forever at your configured frequency
npm run scoreboard     # re-grade verdicts at least 24h old against live data
npm run guard          # change alerts for already-judged tokens
npm run second-look    # one mature second look per pool, >=15 min after its verdict
npm run staged         # 15-minute funnel: follow fresh pools through five timed checks
npm run staged-regrade # re-grade funnel tokens once they are truly 60 min / 24 h old
npm run icons          # backfill real token icons for the feed (display cache)
npm run serve          # website dashboard at http://localhost:4173/
npm run serve:watch    # dashboard + autonomous sweeps on your schedule
```

The competition bot **@honest_tail_radar_bot is live** and its profile
description has been verified, serving one shared gate set and two owner
chats; the public channel [@honest_tail_radar](https://t.me/honest_tail_radar)
carries the same round cards for anyone to read. For a self-hosted copy without Telegram credentials, reports are
written to `data/outbox/` in the exact format the bot would send.
`docs/telegram.md` is the full setup; credentials stay in the local `.env`
through a secure path only, never through chat or the repo.

### Read-only demo from recorded evidence (no API key)

`data/snapshot/` is a frozen, hash-manifested copy of the recorded evidence
(`npm run snapshot` re-freezes it and refuses if a local secret appears).
To serve it exactly as a judge would see it:

```bash
cp -R data/snapshot/. data/   # recorded verdicts, scoreboard, alerts, detail
npm run build
npm run demo                  # DEMO_READ_ONLY=1
```

Read-only mode refuses every POST endpoint, makes no CoinGecko calls, needs
no key, and labels itself in the UI — a visitor cannot change the owner's
gates or burn API credits. Token detail comes from the recorded cache with
its fetch time printed.

### Mature second look — and why 0 SAFE so far, measured not loosened

108 verdicts, 52 AVOID / 56 CAUTION / 0 SAFE (12 Dec 2026). SAFE requires
every active gate known and passing, and at detection the data cannot carry
that: every judged pool was 0.1–2.9 minutes old against a 10-minute age
line (unknown, not guilty); top-10 holder share was not reported at verdict
time for 108/108; CoinGecko reported honeypot `unknown` for 108/108;
locked liquidity was unreported for 24/24 pools judged since that gate
existed (it updates daily). Liquidity itself failed 81 times.

So the radar now asks the same saved gates again once a token has lived:
**one mature second look per pool, at least 15 minutes after the verdict,
its own timestamped record in `data/second-looks.jsonl`, the original
verdict never rewritten** (`npm run second-look`; watch mode runs it each
cycle; the run refuses to start if the remaining CoinGecko credits cannot
cover the eligible pools). First run, 12 Dec 2026 03:14 UTC: **100 of 100
judged pools checked** (108 verdicts, 100 unique pools — the latest verdict
per pool), 16 minutes to 3.6 days after their verdicts, actual times
printed rather than dressed up as an exact 15-minute snapshot. 104
CoinGecko calls; monthly credits 498,871 → 498,769.

What maturity actually changed: age passed 100/100; holders became known
for 88/100 (0/108 at verdict time), top-10 reported for 88/100, locked
liquidity known for 52/100 (47 at or above the 80% line), 2 pools had
graduated, 61 had a social link (0 GT-verified). Results: **88 CAUTION /
12 AVOID / still 0 SAFE**; 43 changed from the original verdict
(38 AVOID → CAUTION, mostly old verdicts whose only second failure had
been pool youth under the first rules; 5 CAUTION → AVOID on measured
liquidity/developer/locked failures; 57 unchanged). Liquidity still failed
98/100 — most of the long tail really is thin. Exactly 2 pools failed no
gate at all, and both stay CAUTION on unknowns alone: one with $669,675
liquidity, 2,422 holders, 100% locked, mint/freeze off, blocked only by
top-10 and the honeypot flag; one with $34,428, blocked by those two plus
unreported locked liquidity.

That is the honest answer on SAFE: with the current gates it is **still
structurally blocked**, not merely unlucky. Top-10 is unknown 100/100
because it is deliberately not pass/fail scored while bonding-curve tokens
report about 98–100% there (the field evidently includes the curve; the
regular-pool example above reports 9.8%, which is printed, not scored),
and CoinGecko reported honeypot `unknown` for 100/100 even days later.
A user can switch either gate off in My Gates — that is their call, made in
the open. We did not loosen a line, score an unverified field, or call
unknown clean to manufacture a green stamp.

The sample is small and the page says so wherever the number appears:
94.7% is 18 correct and 1 wrong of **19 decided** verdicts, with 41 of 60
re-graded verdicts unresolved (mostly quiet pools with no two-sided
market) and 48 too young to grade. It is a public ledger that can be
checked, not a proven accuracy claim about Solana launches in general —
the candidates are also the highest-liquidity pools from the first page of
new pools at sweep time, not every launch, and the sweep accounting prints
the ones left over quota.

## How CoinGecko API is used

- `GET /simple/price` — live SOL price sanity call.
- `GET /onchain/networks/solana/new_pools` — detects fresh Solana pools
  (liquidity reserve, FDV, volume, transactions, pool age).
- `GET /onchain/networks/solana/tokens/{address}/info` — mint/freeze
  authority, honeypot/NSFW flags, holder distribution, developer holding,
  GT score, and the real token icon (`image.small`, display only).
- `GET /onchain/networks/solana/pools/multi/{addresses}` — one call per
  sweep enriches every candidate with the fields the new-pools list does
  not carry: `locked_liquidity_percentage`, `launchpad_details`
  (graduation %, completed, destination pool), and verified market cap.
- `GET /onchain/networks/solana/pools/{pool_address}` — current pool state
  for honesty-scoreboard re-grading (liquidity/price now vs at verdict).
- The mature second look reuses `pools/multi` (50 pools per call) plus
  `tokens/{address}/info`, and `GET /key` first when the plan supports it,
  so a run never starts without the credits to finish.
- Token detail, only when a judged token is opened:
  `pools/{pool}/ohlcv/{second|minute}` (15-second candles for pools under
  48 hours, stepping up with age; empty intervals excluded),
  `pools/{pool}/trades?include_anomalous=true` (last 300 trades of 24h,
  anomalous ones labelled), `tokens/{address}/top_holders` (Beta, max 40 on
  Solana), plus token info (`developer_address`, socials, `gt_verified`) and
  the pool's `pool_fee_percentage`.
- **CoinGecko MCP** is wired in `.mcp.json`
  (`https://mcp.pro-api.coingecko.com/mcp`) so AI agents can query the same
  data conversationally, and `skill/SKILL.md` packages the radar as an
  Agent Skill.

Every number in a report comes from a CoinGecko response field and carries
its source endpoint. **On-chain data powered by [GeckoTerminal](https://www.geckoterminal.com) (CoinGecko API)**, following CoinGecko's [attribution guide](https://brand.coingecko.com/resources/attribution-guide): the same linked credit sits in the website footer, next to the data.

## How Solana is used

Honest Tail watches Solana specifically: new pools across Solana DEXes
(Pump.fun, Raydium, …), Solana token authorities and holder structure, and
developer-wallet concentration — the exact signals that decide whether a
fresh long-tail launch is tradeable or a trap.

## Status

Night 1 (8 Dec 2026): engine, gates, settings, verdict ledger, and report
pipeline live against real launches (24 verdicts recorded).

Night 2 (9 Dec 2026): website dashboard (live radar feed, gate checklist
that writes `data/settings.json`, public honesty scoreboard), scoreboard
re-grading, dedupe (a pool is never judged/reported twice), and watch mode
that re-reads your settings before every sweep. Fonts and GSAP are
self-hosted; the dashboard makes no external requests except to its own
API, and the CoinGecko key never reaches the browser.

Night 3 (11 Dec 2026): guardian alerts, evidence-first website (six proof
cards, full sweep accounting where every scanned pool lands in exactly one
bucket, self-check strip, verdict confidence from gate completeness), and
gate fixes measured from the scoreboard — pool youth is unknown evidence,
not guilt; top-10 holder share is shown but not scored while bonding-curve
tokens report 97.8–100% there; missing authorities are unknown, not failed.

11 Dec 2026, later: five measured adoptions from studying DexScreener and
FOMO, without becoming either — a locked-liquidity gate you can slide or
switch off (default 80%; CoinGecko updates the field daily, so the 12 pools
in the first sweep with it were all unknown, printed as unknown), the
sortable Radar table with stage filter described above, the open activity
signal with its numbers (not a gate, not a wash-trading claim), pool life
stage, and a one-line risk label next to every new verdict. Ledger: 96
verdicts (51 AVOID / 45 CAUTION / 0 SAFE). What was deliberately not
adopted: trading, copy-trading, social feeds, secret trend scores, paid boosts.

11 Dec 2026, later still: the Radar became the home page (top menu
Radar / Overview / My Gates / Honesty, one section at a time), and every
Radar row shows the token's real icon plus a short unique address, so
look-alike tokens can be told apart at a glance.

11 Dec 2026, later again: the token-detail evidence package described above
(watchlist/hide without an account, copy address, Solscan proof links,
socials and pool fee, real candlestick chart, latest trades with developer
marks, Beta top holders), adopted from studying Axiom, GMGN, Photon, BullX,
RugCheck, GoPlus, Bubblemaps and SolSniffer — without their trading, secret
scores or bundle claims. Ledger unchanged: 96 verdicts, the Telegram bot was not live yet at that point.

12 Dec 2026, audit: a judge's-eye pass over the real server found and fixed
a filter labelled "Passed my gates" that only meant not-AVOID, a countdown
to a sweep that was never scheduled in on-demand mode, a gate preview mixing
today's age with verdict-time data and dropping NSFW, Telegram messages that
would have exceeded the 4096-character limit, and POST endpoints a public
demo visitor could have abused (now a read-only demo mode). Fresh sweep
(20 scanned, 12 judged, 11 CAUTION / 1 AVOID), re-grading (18 correct,
1 wrong, 41 unresolved of 60) and guard check (100 pools, 24 new alerts,
50 total). Ledger: 108 verdicts, old verdicts byte-identical.

12 Dec 2026, later: neighbour and trenching-user research applied locally —
display-only trenching view filters with Fresh noise cut / Active presets and
counted unknowns, the mature second look above (100/100 pools, 0 SAFE still,
blockers printed), a 3-minute judge path in the app, README back to 4
screenshots, and the attribution wording and link from CoinGecko's guide
("On-chain data powered by GeckoTerminal"). One gap stays open: the guide
also asks for the official GeckoTerminal logo file from the Brand Kit next
to that text. Rechecked 12 Dec 2026: the official guide names the Brand Kit,
but its retrieved text exposes no Brand Kit download link, the official
brand overview and support article only point back to the guidelines, and
the guide explicitly says its sample images are not for direct use. No
unofficial or third-party logo was substituted; the linked text attribution
stays visible next to the data.

12 Dec 2026, later still: the product was renamed **Honest Tail** across
the website, reports, Telegram message templates, README and package after
public competitor research found the earlier product name already in use.
The hackathon is still called Long Tail. Recorded verdicts and evidence
were not rewritten for the rename.

12 Dec 2026, later again: the 15-minute funnel above — five timed checks
on the same fresh pools, thresholds declared first, a 13-pool run that
found and fixed the graduated-pool liquidity bug, then a fresh 20-pool run
at identical parameters (20 → 20 → 12 → 10 → 1, 0 candidates, 0 passed).
Ledger and scoreboard byte-identical; README stays at 4 screenshots, the
funnel replacing Overview.

14 Dec 2026: @honest_tail_radar_bot is live with a verified profile
description (one shared gate set, two owner chats; per-user Telegram settings
are not built yet), the logo and the GREEN/YELLOW/RED gate-result language
above were added, and the funnel page gained the aggregate evidence. The
public channel @honest_tail_radar went live the same day. A direct systemd
runner keeps completing rounds every 15 minutes, including recovery of an
interrupted run, due re-grades, and the same image card to two owner chats
and the public channel. No threshold, old verdict, or old run was changed.

14 Dec 2026, evening: this repository and the read-only demo
(https://massizt89-cyber.github.io/honest-tail/) were published with the
evidence frozen 14 Dec 2026, 20:21 WIB through funnel run 47. The runner continues
through 22 Dec 2026 19:00 WIB; rounds after the freeze are separate and do
not change the numbers above.

Demo video: https://youtu.be/bj1dJHD3wMU — the evidence remains frozen
through funnel run 47.
