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
and scroll to zoom. E pilfers a house, N toggles day and night, M opens the big map, G summons a
gale, and H hides the help. 1–4 travel to the Overlook, Bridge, Town Square and Summit.

**On a phone or tablet:** drag on the left half of the screen to move (push far to run). Drag on
the right half to look, and pinch to zoom the camera. Use the on-screen buttons to jump and
pilfer; Night, Gale and Travel are at the side, and tapping the minimap enlarges it. Touch
devices get a lighter graphics setting automatically, and `?full` forces the full one. The page
itself never zooms.

URL options for testing: `?spot=1..4`, `?mode=day`, and `&yaw=` `&pitch=` `&dist=` to set the camera.
Add `&wind=0..1` to pin the wind strength (1 is a gale), or `&lite` for slower machines.

## Snow

The snow is built from fast approximations that run in real time, not a full physics
simulation. Everything is driven by one wind field (`src/snow/wind.js`). Most of the time it's a light wind
of 10–20 km/h with small gusts. Every 4–8 minutes a gale builds over about 10 seconds,
blows at 45–65 km/h for 25–50 seconds, then dies away. The first gale arrives a minute or
two in, and **G** summons one on demand.

- **Footprints** (`trail.js`, `layer.js`): a world-space *trail map* texture records pressed
  snow (footprints, the furrow he plows through deep powder, landing craters) and pushed-up
  snow (rims, mounds). A dense snow blanket, about 12 cm between points, follows the Grinch
  and reads the trail map in its vertex shader, so prints have real depth, shading and rims.
  Pressed snow is bluer. Fresh snowfall fills prints back in over a few minutes. The depth
  varies: deep powder in the open, packed on streets, thin on ramps and the bridge. He sinks
  into it, and deep snow slows him down.
- **Falling snow** (`flakes.js`): GPU flakes that fall at their own speeds, tumble, and get
  shoved together by gusts. **Spindrift** streams along the ground when it blows hard.
- **Roof snow** (`houses.js`, `particles.js`): heavy overhanging caps with sagging lips, drips
  and icicles. Gusts strip powder off the downwind edge of nearby roofs, and strong gusts
  knock clumps off the eaves. A clump thumps down in a burst of powder and leaves a mound.
- **Kicked-up snow** (`particles.js`): each step and landing throws powder that the wind carries off.

![Footprints](docs/snow-footprints.png)
![Gale](docs/snow-gale.png)

## Storybook streets

Main Street and Holly Lane use a procedural storybook house generator (`src/whohouse.js`).
It's an original design in a whimsical, Seussian architectural style:

- **Bodies:** tall, narrow buildings with flat walls whose outline flares at a stone base,
  pinches in, leans and twists as it rises. They're lofted from soft-cornered rectangles,
  with board siding.
- **Roofs:** arched (rounded or pointed) and buried under a thick, bevelled slab of snow that
  overhangs the walls, with drips along its edges.
- **Windows:** tall pointed-arch windows in fat trim, with flared shutters and snow on the
  sills, plus round gable windows and wreaths.
- **Details:** stacked-stone chimneys with snow caps, a garland of coloured lights along the
  roof edge, and pointed-arch doors with steps. Some houses get a taller tower joined to the
  side (its roof turned the other way) or a curving outdoor stair up to a side door.
- **Shops on Main Street:** a shop window, a striped awning and a glowing sign.
- **Street dressing:** curly lamp posts and spiral topiaries on Holly Lane, and lantern arches
  over Main Street.

To roll this out to another street, add it to `WHIMSY_STREETS` in `src/houses.js`.

![Holly Lane](docs/holly-lane.png)
![Main Street](docs/main-street-day.png)
![A house at night](docs/house-closeup-night.png)

## The character

He's our own original creation (`src/character.js`), not a copy of any film design. He's a
tall, lanky, hunched green grump with floppy ears, heavy-lidded amber eyes, a scowl, long
three-fingered hands and a knitted mustard-and-plum scarf.

- **A jointed rig:** hips, a hunched torso, a head that looks around when idle, and arms and
  legs with elbows, knees and ankles, so the walk and run actually bend.
- **Fur:** about 5,000 individual strands, around 2,200 on a phone. Each strand sways in the
  wind his body feels, which includes his own speed, so it streams back when he runs. A
  shaggy mop sits on his head.
- **Scarf:** a knitted ring with two fringed tails simulated as cloth (Verlet integration).
  The tails hang with gravity, flap in the wind, and don't pass through his body.

![At night](docs/character-night.png)
![In the wind](docs/character-wind.png)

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
- `npm run stamp` (`node tools/stamp.mjs`): **run before every commit that changes code or
  `town.json`.** It writes a version hash into `index.html`, so GitHub Pages visitors never get a
  mix of new and cached files. `npm run check` fails if you forget.

![Plan](docs/plan.png)
