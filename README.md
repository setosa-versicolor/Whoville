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

## The heist

- **Sacks:** every house you pilfer adds a sack of presents to a wobbling pile on the Grinch's
  back (up to 20).
- **Balance:** a meter shows how close he is to toppling. It rises faster the more sacks he
  carries, and faster still when running, turning hard, wading through deep powder or rushing
  down stairs. Walking gently or standing still settles it.
- **Tumbles:** losing balance, or landing from too high, sends him tumbling. He pitches onto
  his face and slides through the snow (leaving a body-shaped furrow) with floppy,
  spring-driven limbs, lies there a moment, then gets up caked in snow. Every sack on his back
  goes flying and lands somewhere in the snow; walk over them to pick them up.
- **Momentum:** he keeps his speed through the air, skids on landing (a spray and skid marks
  in snow, a short furrow in deep powder), and the frozen river is walkable, slippery ice: slow
  to get going, slow to stop, and a running jump onto it sends him a long way. Sliding wobbles
  a pile of sacks, and tumbles keep their momentum.
- **Falls:** a tumble plays out in stages: a windmilling stagger, a dive, a belly flop with the
  heels flipping up, a slide, lying still (then lifting his head to shake the snow off his
  face), pushing up on his arms, a knee, standing with a wobble, and a big shake. Each joint is
  a damped spring chasing the stage's pose, so it overshoots and follows through. In snow, a
  fast landing in deep powder (or a sprint through it) trips him face-first; on packed streets
  and ice he skids instead.
- **Snow coat:** after a fall he's caked white (fur, face and clumps of snow stuck on him).
  It fades over about 15 seconds, the clumps dropping off one at a time.
- **The sled:** it waits at the bottom of the Crumpit trail by the bridge. Walk up to it and
  the sacks on your back fly in and are safe for good; the heap of presents in the sled grows.
  Travel is off while you carry sacks. To find the sled, look for its column of golden light
  above the bridge (brighter while you carry sacks), the compass at the top of the screen,
  and the dotted line on the minimap. Dropped sacks show as orange dots.

![A tumble](docs/heist-tumble.png)
![At the sled](docs/heist-sled.png)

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

- **The snow itself** (`look.js`): every snow surface has soft lumps and wind ripples bent into
  its shading, cool blue shadows with a faint inner glow, contact darkening where it meets
  buildings, walls and posts (from a top-down map baked at load), and twinkling ice crystals.
- **Drifts and banks:** snow heaps against the backs and sides of buildings and along the foot
  of every retaining wall, and banks run along street edges (open at doors and stairs). Snow
  also sits on fence rails, lamps and benches.
- **Weather:** snowfall comes and goes, from flurries to heavy spells, and is heaviest in a gale.
  Flakes come in mixed sizes, big soft ones drift past the camera, and at night flakes glint in
  lamplight. `&snow=0..1` pins the snowfall.
- **Reactions:** gusts shake clumps off trees and stream powder off the wall tops, little
  whirls of snow chase down the streets, snow settles on the Grinch's fur while he stands
  still (he shakes it off when he moves), and his breath puffs in the cold.

![Footprints](docs/snow-footprints.png)
![Gale](docs/snow-gale.png)

## The hill

The terraces aren't flat rings. Each one **rises and falls** as it goes round the hill (by up
to about 3 m either way), so the streets climb and dip and the retaining walls change height.
For each pair of neighbouring terraces there's one **meeting point** where the lower street
rises and the upper one dips until they're level, so you can walk straight up. The four meeting
points are staggered round the hill (southwest, southeast, west, southeast again), so the
easy way up spirals. Everywhere else, **whimsical staircases** link the terraces:

- **Swoop stairs:** leave the upper edge, curl out over the wall and wind down its face in
  an S-curve, on stone piers, with curly iron railings and a lantern at each end.
- **Spiral stair towers:** steps corkscrew round a stone column with a snowy pointed cap
  and a lantern, then a short bridge leads back to the upper street. The summit is reached
  this way.

The north face stays flat so the Zig-Zag ramp still works. It's all configured under
`terrace_shape` in `layout/town.json`, and `npm run check` verifies that walls never go
negative, merges meet, stairs land on streets and no two stairs collide.

![The undulating hill](docs/hill-undulating.png)
![A swoop stair and a spiral tower](docs/hill-stairs.png)

## Storybook streets

Main Street and Holly Lane are **row streets** (`"row": true` in `town.json`). Rectangular
lots of random width and depth are packed shoulder to shoulder along both sides, with gaps of
half a metre to a metre and a half. The street's homes are spread evenly among the lots, and
the rest become shops (`L.fillers`): not pilferable, and set apart by awnings and glowing
signs. The town still has exactly 223 homes. The layout check verifies that no two lots
overlap, and the Grinch collides with each lot's rectangle, so he can't cut through the gaps
between buildings.

Every building is assembled from **reusable, randomised building blocks** in
`src/whohouse.js`. It's an original design in a whimsical, Seussian architectural style:

- **`body`:** a lofted, soft-cornered volume that flares at a stone base, pinches, leans and
  twists. It comes in board, shingle or log siding and can be stacked on top of another body.
- **`roof`:** an arched gable in five styles (round, pointed, steep, low, lopsided saltbox),
  facing either way, under a bevelled snow slab with drips and a garland of fairy lights.
- **`window`:** pointed-arch, round-top, tall or porthole, with fat trim, flared shutters and
  snow on the sill. **`door`**, **`porchHood`** and **`wreath`** go with them.
- **`chimney`:** stacked stone, brick, or a bendy pipe, each with a snow cap.
- **Add-ons:** `bay` (window), `balcony`, `frontStair` (to an upper door), `cupola` (on the
  ridge) and `shopFront` (window, striped awning and sign).
- **Layouts that combine them:** tower, house, cottage, twin (two buildings joined), towered
  (main body plus a taller side tower) and stacked (a narrower storey set back on top). Each
  is sized to fit its lot.

To make another street a row street, set `"row": true` on it in `layout/town.json`.

![Holly Lane](docs/holly-lane.png)
![Main Street at night](docs/main-street-night.png)

## Distant buildings (impostors)

The terraces are row streets too, so the town has about 600 lot buildings. To keep full detail
without melting phones:

- **Prototypes:** lot buildings are instances of about 110 prototype designs. Each lot uses
  the closest-sized prototype, stretched slightly to fit and given a slight colour shift.
- **Snapshots:** at startup each prototype is photographed from 8 directions (6 on phones)
  into a texture atlas (`src/impostors.js`).
- **Far away:** a building is one card that turns to face you and shows the snapshot nearest
  your viewing angle. It's sampled slightly blurred and hazed, like distance. Windows still
  glow at night.
- **Close up:** detail follows your view. Buildings in front of the camera load full detail
  out to about 170 m (110 m on phones); behind you and off to the sides it's about 38 m
  (28 m on phones). The check runs every frame, so turning around brings detail straight in.
- **No popping:** a building cross-dissolves between snapshot and full detail over about half a
  second, using complementary dither patterns on the card and the 3D building.

![The town from the Overlook](docs/overlook-night.png)
![A terrace street up close](docs/terrace-street.png)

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
