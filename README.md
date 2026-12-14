# Ground Control

Cloud Computing group project (IE, Segovia), final report. Team: Tal Mizrahi, Yasen Dzhenkov.

A whole room flies one space mission on their phones, with one big screen on the projector: selfie → your face on
your character → launch from Earth → tasks on the ship's voyage → land on Mars → build a base. Three random teams
race in three lanes on the big screen; the team with the most points wins.

**Live:** <https://game-server.nicebush-b7bbf3a3.germanywestcentral.azurecontainerapps.io> — open `/screen/` on the
big screen (it opens a lobby and shows a QR code), `/play/` on the phones. The address changes on every fresh deploy;
`./up.sh` prints the new one. The server sleeps when idle, so the first page can take a few seconds (see 9).

**Day one, read in this order:** this README → [docs/GAME.md](docs/GAME.md) (how the game plays) →
[docs/PROTOCOL.md](docs/PROTOCOL.md) (every live message and queue body) → [infra/README.md](infra/README.md)
(deploy, roles, decisions) → [docs/COST.md](docs/COST.md) (prices, SLA, scale measurements).
Decision history: [docs/CONTEXT.md](docs/CONTEXT.md), [docs/PLAN.md](docs/PLAN.md). Handout: [docs/HANDOUT.md](docs/HANDOUT.md).

Layout: `infra/` Terraform and the two scripts · `src/game-server/` the container · `src/functions/` the function
app (avatar, director, debrief) · `docs/` design, evidence and the documents linked here.

---

## 1. Problem

Audiences at lectures and events sit passive. Ground Control turns any room into one live, shared experience on
the phones people already carry: nobody installs anything, everyone scans a QR code, takes a selfie and plays a
five-minute space mission with the whole room watching the race on the projector. It is for **lecturers, event
hosts and student clubs** who want a room of up to 120 people to do something together for five minutes, and for
the players, who need nothing but a phone and a browser.

## 2. Architecture

```mermaid
flowchart LR
  subgraph room[The room]
    phones[Phones /play/]
    screen[Big screen /screen/]
  end
  phones <-- WebSocket --> game
  screen <-- WebSocket --> game
  phones -- selfie POST --> game
  acr[(Container Registry<br/>Basic)] -. image pull .-> game
  game[game-server<br/>Container Apps]
  game -- raw selfie --> blob[(Blob Storage<br/>selfies/raw)]
  blob -- blob created --> eg[Event Grid]
  eg --> q1[[queue selfie-uploaded]]
  q1 --> avatar[fn avatar]
  avatar -- 256 px face --> blob
  avatar --> q2[[queue avatar-ready]] --> game
  game -- summary every 10 s --> q3[[queue game-tick]] --> director[fn director]
  director --> q4[[queue director-events]] --> game
  game -- game over --> q5[[queue mission-ended]] --> debrief[fn debrief]
  debrief --> res[(Blob Storage<br/>results/missionId.json)]
  subgraph fn[Function app, Flex Consumption]
    avatar
    director
    debrief
  end
```

Every arrow between Azure services authenticates with a managed identity; there are no keys or passwords
anywhere (see 7). Each queue-triggered function has a `*-poison` queue for messages that fail 5 times.

| Component | What it does | Service | Why this and not the obvious alternative |
|--|--|--|--|
| game-server | Serves every page, runs up to 20 lobbies (games) at once, 10 state updates a second over WebSocket, takes selfie uploads | Azure Container Apps, Consumption, 1 vCPU / 2 GiB, 0–1 replica | Needs long-lived WebSockets and scale to zero. Functions cannot hold a WebSocket; App Service has no scale to zero; AKS is a cluster to run for one container |
| Registry | Holds the game-server image, built on the deployer's machine for linux/amd64 | Container Registry, Basic | The managed registry Container Apps pulls from with a managed identity. `az acr build` is not used: ACR Tasks are paused on free-credit subscriptions |
| avatar | Cuts a centred square from the selfie and makes the 256 px face for the character's head | Azure Functions, Flex Consumption, queue trigger | Event-driven and idle most of the time, so pay per run. Flex, not classic Consumption: Flex runs fully on managed identities (classic needs a storage connection string) |
| director | The "dungeon master": chooses which ship rooms break, more often for the leading team | Functions (Flex), queue trigger on `game-tick` | Decoupled from the game loop and redeployable mid-game. Queue, not a 10-second timer: it runs only while a game runs (the timer was 259,200 runs a month for nothing) |
| debrief | Podium, awards per player, writes one result file per game | Functions (Flex), queue trigger on `mission-ended` | Work after the game that must not slow the game loop; the queue keeps the message if it fails |
| Photos and results | Selfies for seconds; one JSON file per finished game | Blob Storage, Standard LRS | Nothing queries across games, so a database (Cosmos DB, removed 28 Nov) would add a service and roles for no query |
| Queues | The five message flows above, plus three poison queues | Storage Queues (same account) | Already in the storage account, retry → poison built in. Service Bus adds sessions and topics we do not need |
| Blob events | "Blob created" in `selfies/raw/` → queue `selfie-uploaded` | Event Grid system topic | Flex has no polling blob trigger; Event Grid into a queue needs no function key and gives the same retry → poison story |
| Logs | Container and function logs, function telemetry | Log Analytics (0.1 GB/day cap) + Application Insights | The built-in pair for both services; the daily cap means logs can never become the big bill |
| Identities | One per component, each with only its own roles | 4 user-assigned managed identities + 2 system-assigned | No secrets to store or rotate |
| Budget | Mails at 25/50/75 % of 80 a month | Consumption budget on the resource group | Warns; the real stop is scale to zero plus `./down.sh` |

Everything above is created by Terraform from [infra/main.tf](infra/main.tf) in one resource group,
`ground-control-rg`, tagged `project=ground-control`. More on each decision: [infra/README.md](infra/README.md)
"Decisions (and why)"; the review that led to this design: [docs/AZURE-OPTIMIZATION.md](docs/AZURE-OPTIMIZATION.md)
(a 28 Nov snapshot: it still describes Cosmos DB and a timer, which were removed after it).

## 3. Azure ↔ AWS

| Component | Azure (what we use) | AWS (what we would use) |
|--|--|--|
| game-server | Container Apps, Consumption | ECS on Fargate behind an ALB (WebSockets). Not App Runner: closed to new customers |
| Registry | Container Registry, Basic | ECR |
| avatar, director, debrief | Functions, Flex Consumption, queue triggers | Lambda with SQS event source mappings |
| Queues and poison queues | Storage Queues | SQS with a dead-letter queue (redrive policy, maxReceiveCount 5) |
| Blob events | Event Grid system topic → queue | S3 event notification → SQS |
| Photos, results | Blob Storage, LRS | S3 Standard |
| Logs | Log Analytics + Application Insights | CloudWatch Logs + X-Ray |
| Identities | Managed identities + Azure RBAC | IAM roles (task role, Lambda execution roles) |
| Budget | Cost Management budget | AWS Budgets |
| Infrastructure as code | Terraform, azurerm provider | Terraform, aws provider |

## 4. Deploy and tear down

**You need:** Azure CLI, Terraform ≥ 1.9, Docker (engine running), bash (Git Bash on Windows), and **Owner** on
the subscription (it creates role assignments; a student subscription's owner has it). Node is not needed: the image
and the functions package are built inside Linux containers.

**From a fresh clone to a working system:**

```bash
git clone https://github.com/yasendzhenkov/ground-control && cd ground-control/infra
az login
az account set --subscription "<subscription id>"
cp terraform.tfvars.example terraform.tfvars
# edit terraform.tfvars: subscription_id and budget_email. If your subscription does not allow
# germanywestcentral, also set location (list yours: see infra/README.md "Pick a region").
# To keep a second copy beside another one (e.g. a test), also set resource_group = "<a new name>".
./up.sh   # Terraform shows its plan twice and waits for you to type yes each time
```

`up.sh` creates the registry, builds and pushes the image, creates everything else, deploys the three functions and
prints the game URL. Each `terraform apply` shows its plan and waits for `yes`. A first deploy took about 20 minutes
(28 Nov). Nothing secret goes into `terraform.tfvars`, and it is git-ignored anyway.

**Play:** open `<game URL>/screen/` on the big screen; it opens a lobby with a code and a QR. Phones scan it (or open
`/play/` and type the code). The big screen starts the game.

**Back to nothing:**

```bash
./down.sh          # deletes the resource group and everything in it; WAIT=1 ./down.sh waits until it is gone
```

Why not `terraform destroy`: Azure adds an alert action group Terraform did not create, so destroy could not delete
the group (28 Nov). If the budget is refused (Azure for Students may not support Cost Management), set
`budget_enabled = false` in `terraform.tfvars` and run `./up.sh` again. For the demo set `min_replicas = 1` (no
cold start), then back to 0. Details, every step `up.sh` runs, and how to add a teammate: [infra/README.md](infra/README.md).

**On your own laptop, no Azure:** `cd src/game-server && docker build -t ground-control . && docker run --rm -p 8080:8080 ground-control`
(or `npm ci && node server.js` with Node 24), then open <http://localhost:8080/screen/> and join from other tabs at
<http://localhost:8080/play/>. Phones over plain http get no camera, shake or tilt, so use arrow keys on a laptop.
Without Azure there are no face pictures or director; the game still runs.

**Tests:** `npm test` in `src/game-server` (50 tests, including a scan that fails if a secret or a never-commit file
is tracked) and in `src/functions` (6 tests). All pass (14 Dec 2026).

## 5. Cost

**Estimate, per month** ([docs/COST.md](docs/COST.md) has every meter and quantity). Prices from the Azure Retail
Prices API, region germanywestcentral, read 27 Nov 2026, in USD and converted to EUR at the API's own ratio (× 0.898).
Assumptions: resource group up for 30 days, game server running 40 h (tests, rehearsals, demo; zero replicas
otherwise), ~50 games of which ~10 with ~30 real phones.

| Component | Without free grants | With free grants |
|--|--|--|
| Container Apps (40 h × 1 vCPU, 2 GiB) | €3.88 | €0 |
| Container Registry Basic (30 days) | €4.49 | €4.49 |
| Functions, Flex (~3,000 GB-s) | ≈ €0.10 | €0 |
| Storage, blobs and queues | ≈ €0.15 | ≈ €0.15 |
| Event Grid | €0 | €0 |
| Log Analytics (≤ 3 GB, the cap) | ≤ €8.05 | €0 |
| Internet egress (~7 GB) | €0.55 | €0 |
| **Total** | **≈ €17.2** | **≈ €4.6** |

Whether Azure for Students gets every free grant is not confirmed, hence two columns. The only thing that bills
while nobody plays is the registry's day rate (≈ €0.15 a day), which `./down.sh` removes. The one price to watch is
the Container Apps *Environment Management Hour* (USD 0.10/h, ~€65 a month), which by the pricing page applies only
to the Dedicated plan; we use Consumption only.

**What we actually spent** (Cost Management, `az rest` POST to `Microsoft.CostManagement/query`, ActualCost, read 14 Dec 2026
in the host's Azure for Students subscription; the same figures as the portal, billing currency EUR):

| Meter category (resource group `ground-control-rg`) | 28 Nov - 14 Dec | Share |
|--|--|--|
| Container Registry (Basic, day rate) | **€2.26** | 70 % |
| Container Apps (the game-server's vCPU and memory seconds) | **€0.86** | 27 % |
| Storage (blobs and queues) | €0.09 | 3 % |
| Functions, Event Grid, Log Analytics, bandwidth, App Service plan | €0.00 | 0 % |
| **Total, `ground-control-rg`, 17 days** | **€3.21** | |

Other resource groups in the same subscription are not ours (a CRM for another project, class exercises) and are not
counted. A one-day fresh-clone test group from earlier cost €0.004. Daily cost of the group while idle is **€0.15** (the
registry); the rest came from play: 28-29 Nov €0.52-0.54 a day (deploys, tests, rehearsals), 30 Nov €0.06 (the class demo, one
game with 18 players), then €0.15-0.16 a day. Earlier figures: $1.67 in total at 29 Nov 01:47 (the credit page, from our
30 Nov deck) and 1.05 for 30 Nov in the budget view. **The submission test of 14 Dec** (a full second deployment in
`gc-submit-test-rg`, one full game, a load test) is described in [docs/SUBMISSION-CHECK-2026-12-14.md](docs/SUBMISSION-CHECK-2026-12-14.md);
its cost shows up in Cost Management a day or two late and is not in the table above.

Why the usage API looked empty before: `az consumption usage list` returns `pretaxCost: None` for this subscription type;
the query API above returns real numbers.

**Why estimate and actual differ.** The estimate (€4.6 with free grants, €17.2 without) is a whole 30-day month with 40
hours of play; the actual €3.21 is 17 days. Line by line:

- **Registry: €2.26 actual, €4.49 a month estimated.** The same price (≈ €0.15 a day); we simply had it for 17 days, not 30.
  It bills around the clock and is **70 % of everything we spent**: for a system that is idle most of the time, the always-on
  Basic registry costs more than all the compute.
- **Container Apps: €0.86 actual, €0 (with grants) to €3.88 (without) estimated.** At the estimate's own rate (€3.88 for
  40 h) €0.86 is about 9 hours of running time if no free grant applied. We did not log the hours, so we cannot say whether the
  student subscription applied the free grant; the actual sits between the two estimate columns. The server was at zero
  replicas whenever nobody played.
- **Storage €0.09 actual, ≈ €0.15 estimated; Functions, Event Grid, Log Analytics, bandwidth €0.00.** Selfies live seconds, so
  storage stays tiny, and the free grants on these services covered our small volume (the cap of 0.1 GB a day on logs was never
  near).
- **Projection for 30 days with the same pattern:** about €5.5 (registry 30 × €0.15 plus the €0.95 of everything else), a bit
  above the "with free grants" estimate of €4.6 because the first days were rehearsals and deploys beyond the 40 hours
  assumed. **All of it is far below the €80 budget and the credit.**

## 6. Reliability

**Composite SLA** (Microsoft "Service Level Agreements for Online Services", November 17 2026, read 27 Nov):
Container Apps 99.95 %, Container Registry 99.9 %, Functions Flex 99.95 %, Storage LRS 99.9 %, Event Grid 99.99 %.

| Path | Chain | Composite |
|--|--|--|
| **Main path: phone → game server**, warm (`min_replicas = 1`) | Container Apps | **99.95 %** |
| Main path, waking from zero (the default; pulls the image) | Container Apps × Registry | **99.85 %** |
| Selfie upload | Container Apps × Blob | 99.85 % |
| avatar | Blob × Event Grid × queue × Functions × blob × blob × queue | 99.44 % |
| director | Container Apps × queue × Functions × queue | 99.70 % |
| debrief | Container Apps × queue × Functions × Blob | 99.70 % |

The side paths are not on the main path: no avatar = the player keeps the raw photo; no director = no room breaks
that tick; no debrief = the result is not kept (it was already shown in the room). What no SLA covers: the running
game lives in **one replica's memory**, so a restart loses that game (see 9).

**Redundancy per data store:**

| Store | Choice | Why |
|--|--|--|
| Blob, photos | LRS (3 copies in one datacenter) | Photos live seconds by design; losing one costs a retake. ZRS/GRS would protect data we delete anyway |
| Blob, results | LRS | A record of past games, not critical. In production: ZRS for little extra |
| Queues | LRS | Messages live seconds; a lost director event is "no event that tick" |
| Live game | Process memory, no copy | Speed (10 updates a second to every phone); the trade-off above |

**What happens to a failed event:**

| Event | Retry | After that |
|--|--|--|
| Blob created → Event Grid → queue | Up to 10 deliveries within 60 min | Dropped; the player keeps the raw photo |
| selfie-uploaded → avatar | 5 tries (`host.json` `maxDequeueCount`) | `selfie-uploaded-poison`; a file that is not a JPEG is skipped at once |
| game-tick → director | 5 tries | `game-tick-poison`; summaries older than 30 s are ignored, unread ones expire after 60 s |
| mission-ended (send by the server) | 3 tries, 1 s and 2 s apart | Logged; the result was already shown in the room |
| mission-ended → debrief | 5 tries | `mission-ended-poison`; re-run by moving the message back ([infra/README.md](infra/README.md) "Re-running a failed debrief") |
| director-events / avatar-ready → game server | Redelivered after 30 s, 5 tries | Dropped and logged |

**Evidence from the class demo (30 Nov 2026, Session 14):** one real game with 18 players, 17:17–17:24 UTC.
Application Insights showed 50 function runs, all successful (17 avatar, 32 director, 1 debrief), and debrief wrote
`results/<missionId>.json`.

**Evidence from the reproducibility test (14 Dec 2026):** a fresh clone deployed with `./up.sh` into a new resource group in about
10 minutes; one full game (6 phones with selfies + 12 bots) ended with avatar 6/6, director 32/32 and debrief 1/1 runs successful, the
result file in `results/`, and every queue and poison queue empty ([docs/SUBMISSION-CHECK-2026-12-14.md](docs/SUBMISSION-CHECK-2026-12-14.md)).

## 7. Security

**Where secrets live: there are none.** Every service-to-service call uses a managed identity. Both storage accounts
refuse keys (`shared_access_key_enabled = false`), the registry has no admin user, Application Insights accepts only
Entra ID, and the container app has no secrets. Control of a lobby is a random per-lobby token that the server gives
the big screen that opened it; it lives only in memory. The deployer's own values (subscription id, budget e-mail) sit
in `infra/terraform.tfvars` and the Terraform state on the deployer's machine; `.gitignore` excludes `*.tfvars`,
`*.tfstate*`, `.env*`, `local.settings.json` and keys, and a test fails if any of them, or a secret-looking string,
is ever tracked.

**Identities and roles** (from [infra/main.tf](infra/main.tf); one identity per component, each scoped to the single
container or queue it uses):

| Identity | Role | Scope |
|--|--|--|
| game (container) | AcrPull | the registry |
| | Storage Blob Data Contributor | container `selfies` |
| | Storage Queue Data Message Sender | queues `game-tick`, `mission-ended` |
| | Storage Queue Data Message Processor | queues `director-events`, `avatar-ready` |
| avatar | Storage Blob Data Contributor | container `selfies` |
| | Storage Queue Data Contributor | queues `selfie-uploaded`, `selfie-uploaded-poison` |
| | Storage Queue Data Message Sender | queue `avatar-ready` |
| director | Storage Queue Data Contributor | queues `game-tick`, `game-tick-poison` |
| | Storage Queue Data Message Sender | queue `director-events` |
| debrief | Storage Queue Data Contributor | queues `mission-ended`, `mission-ended-poison` |
| | Storage Blob Data Contributor | container `results` |
| Function host (system identity) | Storage Blob Data Owner, Storage Queue Data Contributor | its own storage account `gcfn…` only |
| | Monitoring Metrics Publisher | the Application Insights resource |
| Event Grid topic (system identity) | Storage Queue Data Message Sender | the data storage account `gcdata…` (a queue-scoped role failed Event Grid's delivery check; it only delivers to `selfie-uploaded`) |
| The deployer | Owner (subscription), plus AcrPush on the registry from Terraform | subscription / registry |
| Teammates | Contributor | the resource group, added by object ID |

Queue triggers get *Contributor* on their queue and its poison queue, not just *Processor*, because the Functions
runtime writes the poison queue itself. One function app hosts three functions, yet each signs in as its own identity
(one connection prefix per function, `Avatar__…`, `Director__…`, `Debrief__…`).

**Players' data:** a selfie is used only as a face picture (no recognition). It is deleted from Blob Storage as soon
as the server holds the face in memory, and a 1-day lifecycle rule is the backstop. Each picture is served at a new,
unguessable address. Anyone can skip the selfie.

## 8. Scale

**What saturates first: the one node.js thread of the single game-server replica (1 vCPU), at about 10 full lobbies.**
Measured on 14 Dec in Azure itself (a load generator container in the same environment and region; each lobby = 60 real
WebSocket phones with compressed state + 60 bots = 120 players, all playing; full method and logs:
[docs/SUBMISSION-CHECK-2026-12-14.md](docs/SUBMISSION-CHECK-2026-12-14.md), tool `tools/azure-e2e.mjs`):

| Lobbies | Players | WebSockets | State frames a second per phone (10 = perfect) | Server CPU, peak of 1 vCPU |
|--|--|--|--|--|
| 1 | 120 | 60 | 9.9 | 16 % |
| 3 | 360 | 180 | 9.8 | 39 % |
| 6 | 720 | 360 | 9.6 | 68 % |
| **10** | **1,200** | **600** | **9.0** | **86 %** |
| 15 | 1,800 | 900 | 8.2 | 88 % |
| 17 | 2,040 | 1,020 | server crashed | 88 % |

- **Number to remember: about 600 phones in 10 full lobbies is where the CPU reaches 86 % and phones start receiving fewer
  than 10 updates a second.** A real class is one lobby of at most 120, which used **16 %**: six times headroom.
- **Hard ceiling: about 1,000 simultaneous WebSockets.** At 17 lobbies the server ran out of open files (`getaddrinfo EMFILE`,
  the container's default limit is 1,024), restarted 19 seconds later, every running game was lost and new connections got
  502. Memory was never the problem (0.38 GB of 2 GiB).
- The earlier laptop numbers (30 Nov: state 10.6 to 30.7 KB as text, 1.5 to 3.0 KB compressed, 3.75 MB/s per lobby of 120) still
  explain *why* traffic grows with players squared; the first fix (numbers rounded, state compressed once per tick, 7 to 10 times less
  traffic) is built.
- What we would do next, in order: refuse new sockets above ~900 with a "server full" message instead of crashing (a few lines);
  send each phone only its own team's part of the state; then move the connections and fan-out to **Azure Web PubSub**
  (AWS: API Gateway WebSockets) and the game state to a shared store, which is what allows more than one replica.

## 9. Limitations

| What does not work, or is not done | What we would do with another month |
|--|--|
| **One replica, game state in memory.** A restart, a redeploy or scaling to zero during a game loses that game; players rejoin a new lobby. `max_replicas = 1` on purpose: a second replica would run a second, separate game | Azure Web PubSub for the connections, state in Redis or a document store, then several replicas |
| **Cold start.** With `min_replicas = 0` (the default, costs nothing idle) the first request after idle took **6.7 s** (measured 30 Nov), the next ones ~0.2 s. Functions also cold-start on the first message after a quiet spell | `min_replicas = 1` during events (already a one-line setting); a warm-up call when a lobby opens |
| **Break point known, not removed.** About 1,000 WebSockets (10 lobbies is the comfortable edge) on one replica; beyond that the process crashes on the file-descriptor limit and loses every running game | A "server full" refusal at ~900 sockets, then Web PubSub and several replicas (section 8) |
| **Ship floor plan: origin of the layout not recorded.** The arrangement of the 13 rooms was traced by Tal from a reference image whose title, author and licence were not written down and cannot be found in the repository; Tal is asked to confirm it. The pixel art, room names, stations and furniture are our own code | Name the image, or replace the layout with our own (`tools/gen_ship.py` generates one) |
| **Moles are switched off** (`moles: false` in `game.js`): built and tested, but left out of the demo game | Turn them on after playtesting |
| **Anyone with the address can open a lobby**, up to 20 per server; idle lobbies close after 10 minutes. No sign-in | A per-address limit, or sign-in for hosts |
| **Results hold player names and never expire** | A lifecycle rule on `results/`, or names dropped from the file |
| **Spend reporting.** The budget only warns, it stops nothing; `az consumption usage list` shows no cost for this subscription type, the Cost Management query API does (section 5) | A scheduled check that runs `./down.sh` past a threshold |
| **Phones need https for camera, shake and tilt**, so local play over http uses arrow keys | — (Azure serves https) |
| **Teammates cannot run the full deploy.** Contributor cannot create role assignments, and the Contributor grant must be re-added after each redeploy (the group is recreated) | A long-lived group for people and roles, separate from the one `down.sh` deletes |

## 10. Team

From `git log` (126 commits: Yasen 70, Tal 50, and 6 more of Tal's work, 28–29 Nov, that his Claude Code agent
committed under the author name "Claude"; see the matching AI-LOG rows) and [docs/CONTEXT.md](docs/CONTEXT.md). Both of us worked on both sides at times; the
table says who led what.

| Person | Led | Also did |
|--|--|--|
| **Yasen Dzhenkov** (yasendzhenkov) | Azure and back end: Terraform, `up.sh`/`down.sh`, the three functions, the game server's cloud wiring, cost, SLA, deploy and the live system (hosted in his Azure for Students subscription since 30 Nov); the presentation and decks; this report | Game rules engine, bots and tests, the WebSocket server, phone and big-screen pages (first versions), the voyage's room breaks and the director's job, the landing animation wiring, playtest fixes |
| **Tal Mizrahi** (Talmzr) | Game design and front end: Ship design V1 and all pixel art, the 13 ship tasks, the voyage, Mars base, landing art, scoring, astronaut suits; lobbies (many games at once, the big screen as host) | The Azure review and redesign (Cosmos DB removed, queue-triggered director, results to Blob), faster teardown, first-deploy fixes, the compressed state, the move between regions; hosted the system in his subscription before 30 Nov |

## 11. AI acknowledgement

In the course format (Session 1, syllabus "AI policy"):

> We acknowledge the use of **Claude Code** (<https://claude.com/claude-code>), Anthropic's coding agent, with the
> models Claude Opus 5.5, Claude Sonnet 5.5 and Claude Fable 5.2, to design and develop this project: planning and
> game design, writing and testing the game server, the phone and big-screen pages, the pixel-art drawing code, the
> three functions, the Terraform and deploy scripts, reviewing the Azure architecture against Microsoft's
> documentation, reading prices from the Azure Retail Prices API and the SLA document, the presentation decks, and
> writing the documentation, including this report. Both of us used it (Yasen mostly Claude Opus 5.5 and Claude
> Fable 5.2; Tal mostly Claude Sonnet 5.5 for art and design briefs and Claude Opus 5.5 for code).
> The prompts used include (paraphrased; the sessions are not stored in the repository): "build the per-team stage
> machine with bots and tests", "draw the ship in an FTL-inspired pixel-art style from our floor plan", "review our
> Azure architecture, code and Terraform against the handout and Microsoft docs and write a brief",
> "remove Cosmos DB and trigger the director from a queue", "write Terraform for Container Apps, Flex Functions,
> Blob, queues and Event Grid with managed identities only", "measure the state size with bots and compress it once
> per tick", "make the big screen host its own lobby", and "write the report README from our docs and main.tf".
> The output of these prompts was used as code, configuration, art code and documents that we reviewed, tested
> (unit tests, real-browser checks, the live Azure deploy and the class demo) and changed before committing; every
> design and architecture decision was made by us, and is recorded with its reason in docs/CONTEXT.md and
> infra/README.md.

123 of the 126 commits carry a `Co-Authored-By: Claude …` trailer. What each AI session was used for, by date and
person: [docs/AI-LOG.md](docs/AI-LOG.md).
