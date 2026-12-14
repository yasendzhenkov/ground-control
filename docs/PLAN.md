# Ground Control: plan v3 (27 Nov, night)

Cloud Computing group project, IE Segovia. Tal Mizrahi + Yasen Dzhenkov.
**Demo: Mon 30 Nov (40 %). Repo + report: Mon 14 Dec 23:59 (60 %).**
How each stage plays: [GAME.md](GAME.md). Why we chose this: [CONTEXT.md](CONTEXT.md). Handout: [HANDOUT.md](HANDOUT.md).

**What changed in v3:** 3 teams racing in 3 lanes · first base wins · one secret mole per team · pixel art · the selfie as a flat 2D face on a round head. Design: [GAME.md](GAME.md).
**Kept from v2:** 4 stages instead of 6 · gameplay is 5 minutes · Azure spend capped at €80 · choices made by Yasen + Tal in §9.

## 1. The idea (no tech)
Audiences at lectures and events sit passive. Ground Control turns a room into one live space mission played on the phones people already carry. Everyone takes a selfie and becomes a character with their own face. Three random teams race from Earth across space to Mars, doing tasks on their ship and building a base; the team with the most points wins, and each team hides one mole working for a rival.

## 2. The 5 minutes
Joining happens before the clock starts (QR on screen while we introduce the project).

| Part | Phone | Big screen (3 lanes, one per team) | Cap |
|--|--|--|--|
| **Join + face scan** (before the clock) | QR → name → selfie → your face on your character | Lobby fills with characters | — |
| **Team draw + secret role** | Team colour; hold to reveal CREW or MOLE | Everyone dealt into **3 random teams**, equal sizes | 15 s |
| **1 Launch** | Shake | Three rockets fuelling; each lifts off when full | 30 s |
| **2 Ship voyage** | Walk the ship, do solo tasks at 13 stations, repair broken rooms | Three ships from inside, stations lit with their points | 135 s |
| **3 Landing** | Vote a site, tap BRAKE on time | Three landers coming down | 35 s |
| **4 Mars base** | Walk, carry and start modules, keep the supply chain going | Three bases on Mars, points and time left | ≈ 70 s (until the game ends) |
| **Finish** | Hero card | Podium, mole reveal | 15 s |

Teams move through the stages at their own speed; the caps keep the whole game at 285 s. The team with the most points wins.

All times sit in one config file.

## 3. Architecture
(Updated 28 Nov, branch `azure/optimise`: Cosmos DB removed, director queue-triggered. Why: `docs/AZURE-OPTIMIZATION.md` C3, C4.)
```
 phones + big screen (browser)
        │  WebSocket (live)                     selfie upload
        ▼                                            │
 [game-server]  Azure Container Apps  ◄── image from Azure Container Registry
   │      ▲          ▲                               ▼
   │      │          └── queue avatar-ready ◄── Blob Storage selfies/raw/
   │      │                       ▲                  │ blob created → Event Grid → queue selfie-uploaded
   │      │                       └──────────── [fn avatar] (256 px face → selfies/face/)
   │      └── queue director-events ◄── [fn director] ◄── queue game-tick ◄── game-server (every 10 s while a game runs)
   ▼
 queue mission-ended ──► [fn debrief] ──► Blob Storage results/<missionId>.json
```
Live game state stays in the game server's memory (fast; 10 updates a second). **It is not saved during a game:**
a restart, a redeploy or scaling to zero loses the running game (players rejoin a new lobby). What is kept is the
result of every finished game, one JSON file in Blob Storage (the managed store, requirement 4). Photos stay in
Blob Storage only while the avatar function works on them. Infra from Terraform (`infra/`). Managed identity
between services; no keys in the repo.

| Component | Azure | AWS twin | Always-on / event-driven |
|--|--|--|--|
| game-server (Node.js, WebSocket, serves all pages) | Container Apps, consumption (+ ACR Basic) | ECS Fargate (+ ECR). Not App Runner: closed to new customers | always-on while a session runs, **zero replicas otherwise** |
| avatar | Functions (Flex), queue trigger fed by Event Grid "blob created" | Lambda, S3 event → SQS | event-driven |
| director | Functions (Flex), queue trigger (`game-tick`) | Lambda + SQS | event-driven |
| debrief | Functions (Flex), queue trigger (`mission-ended`) | Lambda + SQS | event-driven |
| photos, results | Blob Storage | S3 | managed store |
| queues | Storage Queues | SQS | managed |
| blob events | Event Grid | EventBridge / S3 event notifications | managed |

## 4. Event-driven parts (source, trigger, failed event)
| Function | Event source | Trigger | What it does | Failed event |
|--|--|--|--|--|
| **avatar** | Selfie lands in Blob `selfies/raw/<missionId>.<playerId>.jpg` | Blob created → Event Grid → queue `selfie-uploaded` (no function key needed) | Cuts a centred square from the selfie and makes the 256 px face picture for the character's head, saves it in `selfies/face/`, tells game-server (queue `avatar-ready`) | Retried 5x, then `selfie-uploaded-poison`; the player keeps the raw photo |
| **director** | game-server, every 10 s while a game runs | Queue `game-tick` | Chooses which ship rooms break for teams in the voyage (more often for a clear leader, at most 2 broken a team), puts it on queue `director-events` | Retried 5x, then `game-tick-poison`; a late tick is ignored (older than 30 s): no event that tick |
| **debrief** | game-server posts the result on queue `mission-ended` | Queue message | Podium, mole results and awards per player; writes `results/<missionId>.json` | Retried 5x, then `mission-ended-poison`; can be re-run by hand |

Photos: the game server deletes each photo from Blob Storage once it has the face (and the rest when a new game
starts); a 1-day lifecycle rule is the backstop. After Monday: `asteroid-feed` (daily timer, real asteroid names from NASA).

## 5. Budget: hard limit €80 for the whole project
Full table, sources, SLA and scale numbers: [COST.md](COST.md) (Azure Retail Prices API, region **Germany West Central**, read 27 Nov 2026). The game runs in **France Central** since 29 Nov. The student subscription allows francecentral, belgiumcentral, polandcentral, austriaeast and germanywestcentral (29 Nov).

| | Per month, resource group left up, game server running 40 h |
|--|--|
| Without free monthly grants | ≈ €17.2 |
| With free grants (not confirmed for the student subscription) | ≈ €4.6 |

The game server costs ≈ €0.097 per running hour and nothing at zero replicas. The registry (≈ €0.15 a day) is the only thing that bills while nobody plays.

How we stay under €80:
1. **Zero when idle.** game-server has min replicas 0 (1 only for rehearsals and the demo) and max replicas 1: the live game is in that one process's memory, which is also our "what saturates first" answer.
2. **Consumption only.** No Dedicated plan, no Premium, no GPU, no paid AI service. One meter to watch after the first deploy: the Container Apps "Environment Management Hour" (should not apply to us; it would be about €65 a month if it did).
3. **Budget on the resource group** at 80 (in the subscription's billing currency) with mails at 25, 50, 75 %. A budget warns, it does not stop anything; the stop is rule 1 plus `infra/down.sh` after work sessions.
4. **Cost check** in Cost Management after every session (the report needs "what we actually spent").
5. Everything runs in **Tal's** Azure for Students subscription (one subscription, as the handout asks; [CONTEXT.md](CONTEXT.md) 18). Its credit is the hard stop.

## 6. Live messages (contract between front end and back end)
The contract is [PROTOCOL.md](PROTOCOL.md): every message, state field and event, and the cloud queue bodies. Change it there first, in the same commit as the code.

## 7. Lanes (changed 28 Nov evening)
**Tal: the game's design.** Stages and how they play, phone + big-screen pages, pixel art. The ship voyage replaced the asteroid Flight stage (28 Nov); a stage is one file in `src/game-server/stages/` (see its README).
**Yasen: the presentation, and cloud + back end.** Slides and talk, game-server, 3 functions, Blob + queues, Terraform, registry, deploy, budget, load test, report.
Both: backup recording, Q&A drill (no AI allowed in the questions).

## 8. Tasks for Monday (build order: if time runs out, the top of the list still demos)
- [x] Y1 game-server: join, 3 random balanced teams, per-team stage machine with caps, race order, test bots, WebSocket server ([PROTOCOL.md](PROTOCOL.md)), host page
- [x] Y1b moles: secret roles, sabotage with cooldown, suspect marks, verdicts, reveal data (rules + tests)
- [x] T0 ship art: the game's ship is Tal's Ship design V1 (`public/ship`); every scene uses its tools and palette
- [x] T1 phone join + face-oval selfie + CLASSIFIED card · T2 big screen: lobby, 3-team draw, 3 lanes, race strip (pixel art)
- [x] Y2 Dockerfile, registry, Container Apps, Terraform, budget + alerts (`infra/`), deployed (Azure runs an older build until the next `infra/up.sh`)
- [x] Y3 avatar function (selfie → head texture) + Blob Storage
- [x] T3 + Y4 Stage 1 Launch (visuals / shake scoring)
- [x] T4 + Y5 Stage 2 Ship voyage (13 tasks, cooldowns, gun console, broken rooms and repairs, Sick Bay / Watch Room / Lookout) + director function (chooses which rooms break). Flight deleted
- [x] T5 + Y6 Stage 3 Landing (vote, brake)
- [x] T6 + Y7 Stage 4 Mars base (carry, start, supply chain). Old Base deleted
- [x] Y8 debrief function (results to Blob Storage) · T7 debrief screen (podium, mole reveal, awards, hero cards)
- [x] Sound made by code: big screen (events + ambient bed per stage) and phones (light, mute toggle)
- [ ] Redeploy main to Azure and run the full Azure check (selfie → face, director breaks rooms, results file, podium)
- [x] Y9 load test with simulated phones, in Azure, 14 Dec (`tools/azure-e2e.mjs`; result in README section 8)
- [ ] B1 talk + backup recording · B2 Q&A drill
### 30 Nov → 14 Dec
Back-end refinement (cleanup + asteroid-feed functions, kill-a-replica test, X-ray view of the architecture), cost estimate vs actual, README report (11 sections).

## 9. Decided (Yasen + Tal, 27 Nov)
1. **Flight stage:** gunners shoot, engineers fix, roles swap at half time. *Replaced 28 Nov by the ship voyage (GAME.md stage 2); Flight is deleted.*
2. **5-minute game in the 8-minute slot:** stays 5 minutes; we have some leeway on time.
3. **Faces (changed 27 Nov, late):** 2D. The selfie is drawn flat on a round head, in every stage, on a pixel-art body. (3D heads were built and then dropped.)
4. **Ship layout (changed 28 Nov, Tal):** the game uses Ship design V1 and its floor plan, nose to the right (`src/game-server/public/ship`), in place of the upright rocket plan of 27 Nov. The V1 plan is our own: Tal drew it himself, with Claude's help (confirmed by Tal, 14 Dec 2026); the design-tool caption "traced from image" refers to his own drawing, not an outside image (see `src/game-server/public/ship/README.md`, "Layout and source").
5. **Azure account:** first Yasen's; now **Tal's** (CONTEXT.md 18). The handout requires ONE member's subscription; we do not split across two.
6. **Group:** the two of us.
9. **Mobile only (Yasen, 28 Nov):** players use their phones; the only other screen is one big screen on the projector (plus the host page).

7. **v3 (Yasen, 27 Nov night):** three teams, three lanes, a race to the base, one secret mole per team, pixel art, extra fun ideas (★ in GAME.md).

8. **Art (27 Nov night):** the game's pixel-art style is Tal's Ship design V1; the plan and stages stay as they are.

## 10. Rules we follow
- Maps and art are our own; anything not ours is cited.
- Selfies: a face texture only, no face recognition, kept in Blob Storage only while the face is made (in the server's memory until the next game), anyone can skip.
- No secrets in the repo; AI use in `docs/AI-LOG.md` + commit trailers.
- Everything tagged `project=ground-control`.
