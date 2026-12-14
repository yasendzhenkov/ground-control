# Ship map (stage 2, the voyage)

The game's ship: Ship design V1, lying with its nose to the right, the Commons forward and the engines aft. From 27 to 28 Nov the game used an upright rocket floor plan instead (in git up to commit `59f2961`).

## Run it

From the repository root:

```bash
python -m http.server 8000 --bind 127.0.0.1 --directory src/game-server/public
```

Open <http://localhost:8000/ship/>. Walk with the arrow keys, WASD, or by dragging. The demo starts with the camera following you, as on the phone (220 world units across the short side). `V` switches to the whole ship (big screen), `F` toggles the sample alarm, `N` shows or hides room names, `G` shows doorways, stations and coordinates.

For pictures: `?shot=ship`, `alarm`, `front`, `middle` or `rear` draws one still frame; `?faces` gives the crew made-up selfies on their round heads; `?follow` starts in the phone camera. Saved pictures are in [docs/design/ship-design-v1](../../../../docs/design/ship-design-v1/).

## Files

| File | What it holds |
|--|--|
| `ship-map.json` | The map. All furniture is listed under `obstacles`. Do not run `tools/gen_ship.py`: it writes the upright plan over it |
| `ship-map.js` | Walking, collisions, rooms, stations, spawn points. No DOM |
| `art/renderer.js` | `createShipArt(map)` → `{ draw(ctx, state), problems }`: the ship art (below) |
| `art/furniture.js` | Each room's equipment, placed in world units for this floor plan |
| `art/kit.js` | Furniture building blocks; reports pieces that cover a door, station, label or wall |
| `art/hull.js` | Hull plates, accent stripes, vents, hatches, guns, sensor booms, engine nozzles |
| `art/interior.js` | Floors, walls, windows, room symbols and names (`SIGNS`, `WINDOWS` placed for this plan) |
| `art/space.js` | Background: space, nebula, stars, planet |
| `art/crew.js` | The crew as Tal's astronaut ([`../suit/`](../suit/)): suit colour per player, antenna in the team colour, the selfie behind the glass |
| `art/pixels.js` | Pixel drawing, pixel font and colours |
| `ship-render.js` | The older blueprint drawing (kept for `drawDebug` and for pages not yet on the art) |
| `index.html` | Walk-around demo |

## The art

Ship design V1 by Tal (FTL-inspired: layered hull plates, tiled floors, sliding orange doors, furniture in all 13 rooms, small crew, fault alarm), on its own floor plan. The room layout was traced from a reference image whose origin was not recorded (stated openly, not invented): see "Layout and source" below.

```js
import { createShipArt } from "./art/renderer.js";
const art = createShipArt(mapData); // paints the still layers once: 2 to 3 seconds on a laptop, so do it before the voyage
// every frame, with ctx already mapping world units to the screen:
art.draw(ctx, {
  scale,              // screen pixels per world unit (device pixels)
  time,               // seconds, for doors, flames, lamps and alarms
  players: [{ x, y, color, name, moving, self, face, yaw, id }], // face: selfie image or null
  alarm: new Set(["fusion-core"]), // room ids in a fault
  names: true,        // room names on or off (off for the small projector lanes)
});
art.problems; // furniture that covers a door, station, label or wall, or that can be walked on
```

Check after any furniture or map change: `art.problems` in the demo's console must list only the chart room shelves (12 units of their left end stay walkable so the star chart station can be reached), and from the repository root `node tools/check_ship.mjs "$PWD/src/game-server/public/ship"` must report no unreachable rooms or stations and 40 spawn points.

## Coordinates

World units, origin top-left, 1600 x 960. `move {x, y}` in [PLAN.md](../../../../docs/PLAN.md) section 5 should use these units. The player's position is the point at its feet, with a collision radius of 5 (`playerRadius`, which also sizes the figure). The demo walks at 120 units per second.

## Rooms and stations

Use the room id in `fault {faultId, room}`. Each room has one station, `<room id>-station`, where a fault is fixed. Station names and positions are placeholders.

The 13 rooms: `bridge`, `lookout`, `chart-room`, `commons` (spawn), `hydroponics`, `signal-deck`, `cargo-hold`, `power-bay`, `watch-room`, `sick-bay`, `fusion-core`, `port-thruster`, `starboard-thruster`.

## Using it

```js
import { createShip } from "./ship-map.js";
const ship = createShip(mapData); // parsed ship-map.json

ship.spawnPoint(playerIndex);            // { x, y }
ship.move(position, dx, dy);             // new { x, y }, slides along walls
ship.roomAt(x, y);                       // room id, or null in a corridor
ship.stationAt(x, y);                    // station within reach, or null
ship.isValidMove(from, to, maxDistance); // server check on a phone's move
```

The files are ES modules. A Node game server needs `"type": "module"` in its `package.json`.

After editing the map, open the demo and run `ship.unreachable()` in the browser console. Both lists should be empty.

## Layout and source

**Citation: the source of the traced image was not recorded and cannot be found in the repository; Tal, who made the blueprint, is asked to confirm it.** The floor plan the game uses (Ship design V1's, from 28 Nov) goes back to the first ship map, commit `fe00872` (Tal, 27 Nov 2026, "Walkable ship map from our blueprint"). That map was converted from the team's design-tool export, whose caption read **"traced from image"**. Which image it was traced from was never written down: not in the docs, the commits or the reference lists (`docs/design/ship-references.md`, `ftl-references.html`, `art-styles.html` name the boards we looked at, not this image). Only the arrangement of rooms follows that image; every pixel of the art, the 13 rooms' names, stations and furniture are our own code and design. If the image is named later, add its title, author, link and licence here and in `docs/PLAN.md` §9.4, or replace the layout with our own (`tools/gen_ship.py` generates one). From 27 to 28 Nov the game briefly used our own generated rocket plan instead (`a2e4172` to `59f2961`).

Checks run on it: `node tools/check_ship.mjs` (no unreachable rooms or stations, every station inside its room, 40 spawn points in the Commons) and the reach test in `game.test.js`.

Every piece of furniture blocks walking. An obstacle is a rectangle `{x, y, w, h}` or an ellipse `{x, y, rx, ry}`. The two tables are written in `tools/gen_ship.py`; the rest are in `tools/furniture_obstacles.json`, worked out from the art. After moving furniture, replace that file with the output of `JSON.stringify(art.footprints)` from the demo's console, run `python3 tools/gen_ship.py src/game-server/public/ship/ship-map.json`, and check that `art.problems` is empty.
