# Submission check, 14 Dec 2026

Done on the evening of the deadline (Segovia: Mon 14 Dec, 23:59 CET) by an independent pass over the repository, a
reproducibility test from a fresh clone, a load test in Azure, and a look at the real spend. Nothing here changes the game
design or the art.

## 1. Checklist against the handout

| Rule or rubric line | Evidence | Result |
|--|--|--|
| 7 min. req. 1: at least 3 distinct Azure services doing real work | Container Apps, Container Registry, Functions (Flex), Blob + Queue Storage, Event Grid, Log Analytics, App Insights: README 2, `infra/main.tf` | pass |
| 2: containerised component, own Dockerfile, own ACR | `src/game-server/Dockerfile`; `up.sh` pushes `gcacr<hash>.azurecr.io/game-server:<tag>`; the container app pulls it with a managed identity (AcrPull) | pass; proven again by the fresh deploy (section 2) |
| 3: event-driven component on Functions, not a person waiting for HTTP | `src/functions/app/avatar.js`, `director.js`, `debrief.js`, all queue triggers; 6 + 32 + 1 runs seen in the test game (section 2) | pass |
| 4: state in a managed store | Blob `results/<id>.json`, queues; the live game itself is in memory by design (README 6 and 9 say so) | pass, limit stated |
| 5: reproducible from the repository, deployable by someone who is not you | fresh `git clone`, README commands only, new resource group `gc-submit-test-rg` | pass (section 2); one README gap fixed (resource_group) |
| 6: no secrets in the repository | gitleaks over all history: 113 commits, no leaks; own grep for AccountKey, SAS, connection strings, passwords, private keys: only the test file's fake patterns; `secrets.test.js` fails the build if a secret or never-commit file is tracked | pass |
| 7: one member's Azure for Students subscription, an allowed region, within credit | germanywestcentral, subscription "Azure for Students"; actual spend EUR 3.21 (README 5) | pass |
| `.gitignore` excludes state, `.env`, `local.settings.json`, keys | `.gitignore` (`*.tfstate*`, `.terraform/`, `.env*`, `local.settings.json`, `*.pem`, `*.key`, `*.tfvars`); `git ls-files` shows no state, tfvars (only `terraform.tfvars.example`), env, key or log file | pass |
| Layout `README.md`, `infra/`, `src/<component>/`, `docs/` | all four exist; also `tools/` and `.github/workflows/test.yml` | pass |
| README: the 11 sections | headings 1 to 11 in order | pass |
| Cite code not written by the team | `docs/AI-LOG.md`, README 11 (AI); `src/game-server/public/screen/qr.js` is a QR encoder written for the project following ISO 18004 (its header says so, no library); other code from AI is declared in README 11; ship floor plan: see open item 1 | pass with one open item |
| Rubric 15: architecture incl. AWS | README 2 (one line per component with the alternative rejected) and 3 (AWS table) | pass |
| Rubric 15: cost estimate sourced + actual from Cost Management + why they differ | README 5: Retail Prices API read 27 Nov; actual EUR 3.21 from the Cost Management query API, 14 Dec, by meter; line-by-line comparison | pass (was a TODO) |
| Rubric 15: composite SLA, failed events, numbers | README 6 | pass |
| Rubric 10: least privilege | README 7 table: one identity per component, roles scoped to one container or queue | pass |
| Rubric 10: clean repository | no logs, state or zips tracked; one oddity left: `docs/presentation*` decks are kept as evidence of the class demo | pass |
| Tests | `npm test` in `src/game-server`: 50 of 50 pass; in `src/functions`: 6 of 6 pass (14 Dec) | pass |
| README has no TODO or placeholder | three TODOs found and resolved (section 6 below) | pass |

## 2. Reproducibility test (fresh clone, README commands)

Commands, exactly as README 4, in an empty folder:

```text
git clone https://github.com/yasendzhenkov/ground-control && cd ground-control/infra
az login (already done) ; az account set --subscription <id>
cp terraform.tfvars.example terraform.tfvars      # subscription_id, budget_email, resource_group = "gc-submit-test-rg"
./up.sh                                           # "yes" typed at both Terraform prompts
```

- Result: **deployed first time, no retry, about 10 minutes** (18:15 to 18:25 CET), in a **new** resource group
  `gc-submit-test-rg`, germanywestcentral. It printed `https://game-server.salmonsky-999c3480.germanywestcentral.azurecontainerapps.io`.
- README bug found and fixed: a stranger who wants a second copy beside another one needs `resource_group` in `terraform.tfvars`
  (the default `ground-control-rg` would collide). README 4 now says so, and that Terraform asks for `yes` twice.
- Pages: `/` 302, `/screen/` 200, `/play/` 200, `/healthz` ok (screenshot: `docs/evidence-2026-12-14/test-deploy-screen.png`,
  big screen with its QR code and lobby code; `test-deploy-play.png`, the phone page).

**Full game on the test deployment** (`node tools/azure-e2e.mjs game <url> 6 12`): one big-screen socket opened lobby YSYG;
6 phone sockets joined and each uploaded a selfie (HTTP 204); the host added 12 bots and started. The game ran
**draw, launch, voyage, landing, base, over** in 315 s of game clock; the three teams ended green 816, red 706, blue 556; every phone
received 10.0 state frames a second. Event-driven part, read afterwards from Azure:

| Check | Evidence |
|--|--|
| avatar function fired on the selfies | Application Insights `requests`: avatar 6 runs, 6 successful (= the 6 selfies) |
| director fired during the game | director 32 runs, 32 successful (one per 10 s tick, the game-tick queue) |
| debrief fired at game over | debrief 1 run, successful |
| result in the managed store | `az storage blob list -c results`: `e774d105-b7fc-457e-a0da-d51eeaeddef9.json`, 4,801 bytes, created 17:31:25 UTC; content: podium green 1st 816, red 2nd 706, blue 3rd 556, awards shaker/gunner/mechanic/builder, 18 players |
| nothing failed | all queues empty afterwards, all three `*-poison` queues empty |
| selfies not kept | `selfies` container empty after the game (deleted once the face was in memory) |

**Live system, same evening** (`ground-control-rg`, started again with the Container Apps `start` call; functions Running; minimum
replicas 0): `/healthz`, `/screen/`, `/play/` all 200; a full game with 4 selfie phones + 14 bots ended with
avatar 4/4, director 32/32, debrief 1/1 successful, 10.0 frames a second per phone.

## 3. Load test (fills README 8)

Method: `tools/azure-e2e.mjs load`, run **inside Azure** (a 2 vCPU container app in the same environment and region, so the test
is not limited by a laptop's line: a first run from a laptop with a 2 MB/s downlink was discarded, it measured the home line).
Each lobby = 60 real WebSocket phones (compressed state, as the pages ask) + 60 server-side bots = 120 players, all started,
playing a normal game. Lobbies were added in steps of 1, 3, 6, 10, 15, 20 and held 35 to 40 s each. The server is the shipped
configuration: **1 vCPU / 2 GiB, one replica**. CPU and memory from Azure Monitor metrics of the container app.

| Lobbies | Players | Sockets | State frames/s per phone (10 = perfect) | Longest gap | Server CPU (peak, of 1000 m) |
|--|--|--|--|--|--|
| 1 | 120 | 60 | 9.9 | 0.5 to 0.7 s | 160 m |
| 3 | 360 | 180 | 9.8 | 0.4 s | 390 m |
| 6 | 720 | 360 | 9.6 to 9.7 | 0.5 s | 680 m |
| 10 | 1,200 | 600 | 8.9 to 9.1 | 0.4 to 0.5 s | **855 m (86 %)** |
| 15 | 1,800 | 900 | 8.2 | 0.5 s | 875 m |
| 17 | 2,040 | 1,020 | 8.4, then the server **crashed** | | 875 m |

- **First to saturate: the single node.js event loop on the 1 vCPU** (one thread: the game ticks, the JSON and the compression of
  every lobby). It is at about 86 % from 10 full lobbies (1,200 players) and frames fall below 10 a second, without errors,
  memory only 0.38 GB of 2 GiB.
- **Hard ceiling: about 1,000 simultaneous WebSockets.** At 17 lobbies the server logged `getaddrinfo EMFILE` (out of file
  descriptors, the container's default limit of 1,024 open files), the process restarted 19 s later, all running games were lost,
  and the ingress answered 502 to new connections. That is the real break point on this replica: **~1,000 sockets, i.e. 8 full
  lobbies of 120 are comfortable (9.6 frames/s), 10 are the edge, 17 break it.**
- A real class is one lobby of at most 120 players: **1 lobby used 16 % of the CPU**, so the demo has about 6 times headroom.
- The test also found that an open WebSocket does not count as traffic for Container Apps: a first run without the big
  screen's `/healthz` ping (README 9) had the replica scaled to zero in the middle of the games. The load tool now pings like the
  big screen does.

## 4. Actual spend (fills README 5)

Source: Cost Management query API (`az rest` POST `.../providers/Microsoft.CostManagement/query`, `ActualCost`), read 14 Dec 2026.
`az consumption usage list` returns `pretaxCost: None` for this subscription, which is why it looked empty before.

| | EUR |
|--|--|
| `ground-control-rg`, 28 Nov to 14 Dec (17 days) | **3.21** |
| of which Container Registry | 2.26 |
| of which Container Apps | 0.86 |
| of which Storage | 0.09 |
| Functions, Event Grid, Log Analytics, bandwidth | 0.00 |
| `gc-fresh-test-rg` (earlier one-day clean-deploy test) | 0.004 |

Cost of today's test (`gc-submit-test-rg`, about 2 hours: registry, a 2 vCPU load generator for about 30 minutes, server time of the
games) will appear in Cost Management with a delay of a day; estimated below EUR 0.50. It is not in the README figure.

## 5. What was changed in the repository

- `README.md`: section 4 (resource_group, the two `yes` prompts), section 5 (actual spend and the comparison), section 8 (measured
  numbers, TODO removed), section 9 (limits table updated; floor plan TODO replaced by an honest statement), team and AI sections kept.
- `tools/azure-e2e.mjs`: the end-to-end and load tool used above (no secrets, only the public URL).
- `docs/evidence-2026-12-14/`: two screenshots of the test deployment.
- Floor-plan notes: `src/game-server/public/ship/README.md`, `src/game-server/public/ship-design-v1/README.md`, `docs/PLAN.md`.
- No game code, art, or Terraform was changed.

## 6. TODOs that were in the README

1. Project total spend: filled, EUR 3.21 (section 4).
2. Load test: filled (section 3).
3. Ship floor-plan source: **could not be found** in git history (first map `fe00872`, Tal, 27 Nov, "traced from image"),
   commit messages, Tal's design-tool export notes, `ship/README.md`, `gen_ship.py`, or the reference lists. Replaced by an honest
   statement; nothing invented.

## 7. Open items for Yasen

1. **Ask Tal** which image the ship's floor plan was traced from (title, author, link, licence); if he names it, add one line to
   README section 9 and `src/game-server/public/ship/README.md`. If he cannot, the honest statement stays.
2. Delete `gc-submit-test-rg` after your yes (it holds a registry that bills about EUR 0.15 a day, the game server at zero, a
   stopped-to-zero `gc-loadgen`): `az group delete -n gc-submit-test-rg`.
3. Send the repository link to the professor yourself; `fjsuarez` is already a collaborator.
4. Not verified: the Azure credit page in the portal (read-only check in your Chrome); the figures above are from the same
   Cost Management data, not from the page.
