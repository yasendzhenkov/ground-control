# Ship design V1

Our ship drawn with an FTL-inspired look: layered hull plates, tiled floors, sliding orange doors, furniture in all 13 rooms, small crew and a fault alarm.

**Status:** saved as version 1. Since 28 Nov the game's ship in [`../ship/`](../ship/) uses this design and floor plan, with solid furniture.

## Run it

From the repository root:

```bash
python -m http.server 8000 --bind 127.0.0.1 --directory src/game-server/public
```

Open <http://localhost:8000/ship-design-v1/>. Walk with the arrow keys, WASD, or by dragging. `V` switches between the whole ship and the follow camera, `F` toggles the sample alarm, `N` shows or hides room names.

Pictures are in [docs/design/ship-design-v1](../../../../docs/design/ship-design-v1/).

## Files

| File | What it holds |
|--|--|
| `ship-map.json` | The floor plan this design is drawn on, with large furniture listed under `obstacles` |
| `index.html` | Walk-around demo |
| `art/renderer.js` | `createShipArt(map).draw(ctx, state)`: doors, flames, lamps, alarms and crew over the still layers |
| `art/furniture.js` | Each room's equipment, placed in world units |
| `art/kit.js` | Furniture building blocks; reports pieces that cover a door, station, label or wall |
| `art/hull.js`, `art/interior.js`, `art/space.js` | Hull, floors and walls, background |
| `art/crew.js` | Crew sprites, with an optional face image |
| `art/pixels.js` | Pixel drawing, pixel font and colours |

Walking and collision come from [`../ship/ship-map.js`](../ship/ship-map.js).

## Moving it to another floor plan

The hull plates, windows, engine nozzles, room symbols and furniture are placed by coordinates, so a different floor plan needs them placed again. The drawing tools, floors, walls, doors, crew and alarms read the map or are independent of it.

After changing the map or furniture, open the demo and run `art.problems` and `ship.unreachable()` in the browser console. All lists should be empty.

## Sources

- **Floor plan:** the first draft (commit `fe00872`), converted from a design-tool export captioned "traced from image": Tal drew it himself, with Claude's help (confirmed by Tal, 14 Dec 2026); the design-tool caption "traced from image" refers to his own drawing, not an outside image (details in [`../ship/README.md`](../ship/README.md), "Layout and source").
- **Style:** inspired by FTL: Faster Than Light by Subset Games ([reference board](../../../../docs/design/ftl-references.html)). All art here is drawn by our code; no FTL images or files are included.
