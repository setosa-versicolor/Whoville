# Whoville

A walkable, Seuss-inspired Whoville that you explore as the Grinch, in third-person 3D in the
browser. It's based on the town layout in the 2018 animated film: 223 houses on a terraced hill,
with Mount Crumpit to the north. All art is original and procedural.

![Day](docs/screenshot-day.png)

## Run it

The game is plain HTML and JavaScript modules, with no build step. three.js loads from a CDN.
Browsers won't load modules from `file://`, so serve the folder:

```sh
python3 -m http.server 8000     # or: npx serve
# then open http://localhost:8000
```

**Controls:** WASD to move, Shift to run, Space to jump. Drag to look (double-click locks the mouse),
and scroll to zoom. E pilfers a house, N toggles day and night, M opens the big map, and H hides
the help. 1–4 travel to the Overlook, Bridge, Town Square and Summit.

URL options for testing: `?spot=1..4`, `?mode=day`, and `&yaw=` `&pitch=` `&dist=` to set the camera.

## Layout

- `docs/layout-spec.md`: the layout spec, with source facts, terraces, streets, landmarks and
  heist timing
- `layout/town.json`: the layout as data. **The game reads this file directly**, so edit it to
  change the town.
- `src/layout.js`: turns `town.json` into terrain rules and the 223 house placements (pure JS)
- `src/world.js`, `src/houses.js`, `src/grinch.js`, `src/main.js`: the three.js game
- `npm run check` (`node tools/check_layout.mjs`): checks for exactly 223 houses, no overlaps,
  none in the river, and that every ramp connects its levels
- `python3 tools/render_plan.py`: redraws `docs/plan.svg` from `town.json`

![Plan](docs/plan.png)
