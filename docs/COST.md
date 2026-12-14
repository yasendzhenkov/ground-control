# Cost, SLA and what saturates first

Region: the game runs in **germanywestcentral** (the default since 30 Nov; the host subscription blocks francecentral,
which was used on Tal's subscription on 29 Nov; see `infra/README.md`). The prices below were read for germanywestcentral.
Prices: **Azure Retail Prices API** (`https://prices.azure.com/api/retail/prices`, public), filter
`armRegionName eq 'germanywestcentral'`, `priceType eq 'Consumption'`, read **27 Nov 2026**, in USD and EUR.
Small unit prices come back as `0.0` in EUR (rounded), so every EUR figure here is **USD × 0.898**, the API's own
ratio (e.g. Container Registry Basic: EUR 0.1496 / USD 0.1666 = 0.898; Environment hour 0.0898 / 0.1).
Tier 0 prices of 0.0 in the API are the free monthly grants. Whether the Azure for Students offer gets all of them
is **not confirmed**, so the table shows the cost with and without them.

## Sizes and why

| Component | Size | Why this size |
|--|--|--|
| game-server (Container Apps, Consumption) | 1 vCPU, 2 GiB, min 0 / max 1 replica | Node runs the game on one core; measured game logic is 0.1–0.2 ms per 100 ms tick for 30–120 players (laptop, `bots`), so 1 vCPU is plenty; 2 GiB is the pair Container Apps requires for 1 vCPU. Max 1 because the live game is in process memory. |
| Container Registry | Basic | One image, a few pushes; Basic includes the storage we need; no geo-replication needed. |
| Functions | Flex Consumption, 512 MB instances, max 10 | The smallest instance; a 256 px JPEG resize needs far less. 10 × 0.25 cores stays inside the student quota of 15 cores. All three are queue-triggered, so they scale to zero between games. |
| Storage | Standard LRS, Hot, 2 accounts | Photos (at most 300 KB, kept seconds), one small results file per game, 8 small queues; the second account is the Functions host's own. |
| Logs | Log Analytics PerGB2018, **0.1 GB/day cap**, 30 days | The cap is the cost control: logs can never exceed ~3 GB a month. |

## Monthly estimate

Assumptions for one month (30 days) with the resource group left up the whole time: the game server runs
**40 h** (tests, rehearsals, demo; zero replicas otherwise); ~50 games, of which ~10 with real phones (~30 people).
The director now runs only while a game runs (one message every 10 s: ~30 per 5-minute game).
(Updated 28 Nov after Cosmos DB was removed and the director's 10-second timer replaced by a queue.)

| Component | Meter (USD, API) | Usage | Without free grants | With free grants |
|--|--|--|--|--|
| Container Apps | vCPU active 0.000024/s, memory active 0.000003/GiB-s; requests 0.40/M | 144,000 vCPU-s + 288,000 GiB-s (40 h × 1 vCPU, 2 GiB); requests ≪ 2 M | €3.88 (≈ €0.097 per hour running) | €0 — free 180,000 vCPU-s, 360,000 GiB-s, 2 M requests/month (pricing page, see below) |
| Container Apps environment | Consumption only: no management fee | — | €0 | €0 |
| Container Registry Basic | 0.1666/day | 30 days | €4.49 | €4.49 (no grant) |
| Functions, Flex on demand | 0.000037/GB-s above 100,000 GB-s; 0.000004 per 10 executions above 250,000 | ~1,500 director runs + a few thousand avatar and debrief runs, each billed at least 1 s × 0.5 GB ≈ 3,000 GB-s | ≈ €0.10 | €0 |
| Storage (blobs + queues, 2 accounts) | blob write 0.054/10 k, other 0.0043/10 k; queue 0.004/10 k; hot LRS 0.0196/GB | ~150 k queue ops (the server polls 2 queues every 2 s while up; function polling only while an instance is warm), ~3 k photo writes, < 1 GB | ≈ €0.15 (op counts are our estimate) | ≈ €0.15 |
| Event Grid | 0.06 per 100 k ops above the first 100 k | a few thousand "blob created" events | €0 | €0 |
| Log Analytics (+ App Insights, which lands in it) | ingestion 2.99/GB above 5 GB; retention 0.13/GB-month | at most 3 GB (the cap) | ≤ €8.05 | €0 |
| Internet egress | 0.087/GB above 100 GB | 10 real-phone games × 0.7 GB (30 players, 300 s, measured state size, see Scale) ≈ 7 GB | €0.55 | €0 |
| **Total** | | | **≈ €17.2** | **≈ €4.6** |

Before 28 Nov the estimate was ≈ €21.7 / €5.8: the director's timer ran 259,200 times a month whether or not anyone
played (€4.40 / €0.99) and Cosmos DB cost ≈ €0.10. Both are gone.

Both are far under the **€80 cap**. The budget in Terraform is **80 in the subscription's billing currency**
(likely USD on a student subscription — unverified; 80 USD ≈ €71.8) with mails at 25 / 50 / 75 %.

Biggest lever: `./down.sh` after every work session removes the registry's day rate, the only item that bills
while nobody plays (≈ €0.15 a day); the game server and the functions already cost nothing when idle.
For the project window (27 Nov → 14 Dec, 18 days) with the group left up throughout: ~60 % of the table.

**One price to watch:** the API lists *Azure Container Apps – Environment Management Hour*, USD 0.10/h
(€0.0898), effective **1 Nov 2026**. The pricing page (<https://azure.microsoft.com/pricing/details/container-apps/>,
re-read 28 Nov) says the Management meter *"applies to the Dedicated plan, private endpoint, and planned
maintenance"*, none of which we use (no `workload_profile`, no private endpoint, no maintenance window). If it ever
showed up on a Consumption environment it would be ~€65 a month on its own, so **check spend the day after the
first deploy** (infra/README: "Check spend").

**Free grants:** Container Apps gives 180,000 vCPU-s, 360,000 GiB-s and 2 M requests per subscription per month
(pricing page, 28 Nov). Whether Azure for Students receives every grant is not confirmed; hence two columns.

Earlier figure corrected: PLAN.md §5 said ≈ €0.136 per running hour for the game server; the API meters above
give ≈ €0.097 (USD 0.000024 × 3600 + 2 × 0.000003 × 3600 = USD 0.108).

## What we actually spent
In the report: [README.md](../README.md) section 5 (figures so far, why they differ, and the TODO for the final
number from the Azure for Students credit page).

## Composite SLA

Source for every figure: **Service Level Agreements for Microsoft Online Services, November 17, 2026**
(<https://www.microsoft.com/licensing/docs/view/Service-Level-Agreements-SLA-for-Online-Services>, the .docx read 27 Nov 2026).

| Service | SLA | Section |
|--|--|--|
| Azure Container Apps | 99.95 % | "Azure Container Apps" |
| Azure Container Registry (Basic) | 99.9 % | "Azure Container Registry" |
| Azure Functions, Flex Consumption | 99.95 % | "Azure Functions" (Flex Consumption, Premium, Dedicated) |
| Storage, LRS, Hot, read and write | 99.9 % | "Storage Accounts" (queues are storage transactions too) |
| Event Grid | 99.99 % | "Event Grid" |

Paths (a hop through the same storage account is counted every time: pessimistic):

| Path | Chain | Composite |
|--|--|--|
| **Main: phone → Container Apps → game server**, warm (min replicas 1, demo day) | Container Apps | **99.95 %** |
| Main, waking from zero (pulls the image) | Container Apps × Registry | 99.85 % |
| Selfie upload | Container Apps × Blob | 99.85 % (if Blob fails the game still shows the raw photo from memory) |
| avatar | Blob write × Event Grid × queue × Functions × blob read × blob write × queue | 99.44 % |
| director | Container Apps × queue (game-tick) × Functions × queue (director-events) | 99.70 % |
| debrief | Container Apps × queue × Functions × Blob (results) | 99.70 % |

Every figure is now a published SLA: the Cosmos DB serverless figure we could not confirm (and assumed at 99.99 %)
is gone with Cosmos DB. If a side path fails the game goes on: no director = the game's own asteroids only; no
avatar = the raw photo stays; no debrief = the result is not kept (it was already shown in the room).

What the SLA does not cover, stated plainly: the game state lives in **one replica's memory**. If that replica
restarts, the running game is lost (players reconnect to a new lobby). No SLA figure includes that.

## Redundancy choice per data store

| Store | Choice | Why |
|--|--|--|
| Blob (photos) | LRS: 3 copies in one datacenter | Photos live seconds by design; losing one costs a retake. ZRS/GRS would protect data we delete anyway. |
| Blob (results) | LRS, same account | A record of past games: nice to keep, not critical. For production: ZRS (survives a datacenter loss) for little extra. |
| Queues | LRS, same account | Messages live seconds; a lost director event is "no event that tick". |
| Live game | Process memory, no copy | Speed (10 updates a second to every phone); the trade-off above. |

## Failed events (PLAN.md §4)

| Event | Retry | After that |
|--|--|--|
| Blob created → Event Grid | Event Grid retries delivery to the queue up to 10 times within 60 min | dropped; the player keeps the raw photo |
| selfie-uploaded → avatar | 5 tries (host.json `maxDequeueCount`) | `selfie-uploaded-poison`; player keeps the raw photo. A file that is not a JPEG is logged and skipped at once (retrying cannot fix it). |
| game-tick → director | 5 tries | `game-tick-poison`; a summary older than 30 s is ignored anyway, and an unread one expires after 60 s |
| mission-ended (send) | the server retries the send 3 times (1 s, 2 s apart) | logged; the result was already shown in the room |
| mission-ended → debrief | 5 tries | `mission-ended-poison`; re-run by moving the message back (infra/README) |
| director-events / avatar-ready → game server | redelivered after 30 s, 5 tries | dropped and logged |

## Scale: what saturates first

Measured locally with the bots (`game.js` + `bots.js`, full games, 27 Nov), state message size and what one
replica must send (state × 10 per second × every connected page):

| Players | State, average | Game logic per tick | Sent per second | Per 300 s game |
|--|--|--|--|--|
| 30 | 7.1 KB | 0.13 ms | 2.3 MB/s | 0.7 GB |
| 60 | 12.8 KB | 0.09 ms | 8.0 MB/s | 2.4 GB |
| 120 (our cap) | 23.9 KB | 0.18 ms | 29.6 MB/s (≈ 237 Mbit/s) | 8.9 GB |

The game rules are cheap; the **broadcast grows with players²** and is the first thing to saturate the single
replica (its network and the CPU spent in `ws.send`). The exact break point on a Container Apps replica is
**measured on 14 Dec in Azure** (README section 8 and docs/SUBMISSION-CHECK-2026-12-14.md): the replica's single thread reaches 86 % CPU at 10 full lobbies (1,200 players) and it crashes at about 1,000 WebSockets (file-descriptor limit); one lobby of 120 uses 16 %. What we would do: round the numbers and compress the
state **once per tick** (built 30 Nov on branch `compress-state`, measured below), then send each phone only its own team; and only then scale out, which first needs the connections and fan-out out
of the process (Azure Web PubSub), because a second replica today would run a second, separate game.

**Compressed state, measured 30 Nov** (full 320 s bot games, Node 24 in Docker on a laptop; `src/game-server/pack.js`:
numbers rounded to 3 decimals, then deflate-raw level 6, once per tick). Players only; each big screen adds one more
copy. The state is larger than on 27 Nov because the game grew (voyage stations, Mars).

| Players | State, text | Compressed | Smaller by | Compress time per tick | Sent per second, text → compressed | Per 300 s game |
|--|--|--|--|--|--|--|
| 30 | 10.6 KB | 1.5 KB | 7.0× | 0.48 ms | 3.25 → 0.46 MB/s | 0.98 → 0.14 GB |
| 60 | 17.2 KB | 2.0 KB | 8.4× | 0.70 ms | 10.6 → 1.26 MB/s | 3.2 → 0.38 GB |
| 120 | 30.7 KB | 3.0 KB | 10.1× | 1.03 ms | 37.7 → 3.75 MB/s | 11.3 → 1.1 GB |

So **7–10 times less** leaves the replica, not the 15 times first estimated (28 Nov). The price is about 1 ms of CPU
per lobby per tick at 120 players: 20 full lobbies would spend about 20 ms of every 100 ms tick compressing.
