# Hooville

A walkable, Seuss-inspired Hooville that you explore as Chuck, in third-person 3D in the
browser. It's based on the town layout in the 2018 animated film: 223 houses on a hill town,
with Mount Curmudgeon to the north. All art is original and procedural.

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

- **Sacks:** every house you pilfer adds a sack of presents to a wobbling pile on Chuck's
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
- **Quirks:** when nothing else is going on he does little things at random, never the same
  one twice in a row. Standing still: picking his nose (and flicking it), scratching an ear,
  yawning, looking around, tapping a foot, drumming his fingers, sniffing, grumbling or
  straightening his scarf. Walking: rubbing his belly, sneezing (a spray of snow and a sound),
  scratching an ear or looking back. Wading through deep powder: flinging up an armful of snow,
  shaking his head or sneezing. Each tumble picks its own variations (a windmill, hop or grab
  stagger; a plough, starfish or paddling slide; lying flat, making a snow angel, pounding the
  snow or lying dazed), and he gets up with a shake, by brushing himself off or wobbling dizzily.
  Belly slides come in styles too: superman, penguin, waving, chin-down kicking and swimming.
- **Snow coat:** after a fall he's caked white (fur, face and clumps of snow stuck on him).
  It fades over about 15 seconds, the clumps dropping off one at a time.
- **The sleds:** one waits at the bottom of the Curmudgeon trail by the bridge, and on a night of
  free roaming there are two more, in the Town Square and up on Lantern Square. Walk up to any of
  them and the sacks on your back fly in and are safe for good; its heap of presents grows.
  Travel is off while you carry sacks. To find a sled, look for its column of golden light
  (brighter while you carry sacks), the compass at the top of the screen (it points to the nearest
  one, even with empty hands), and the dotted line on the minimap. Dropped sacks show as orange dots.
- **The night:** roaming free, it runs from 10 PM to 5 AM in 35 minutes. The clock stands still in
  menus, in levels and by day. There are goals to reach on the way: 50, 100 and 150 sacks, then every
  last one of the 223 homes. At dawn the haul is counted up; N starts another night, with the town
  stocked up afresh.
- **Night Watch** (level 12, `nightwatch.js`): 12 homes on Jingle Steps, Flummox Lane and the
  Corkscrew, with constables walking a beat on each. They see only what their lanterns light, until
  they're after you. A snowball's splat turns a constable's head for a few seconds; a hit leaves him
  seeing stars. Two sleds to choose from, and three times nabbed is the end of it.
- **Stars:** every level in Game mode has three stars to earn, each for a challenge done on a
  winning run. The briefing lists them, the result screen lights up the ones earned (new ones pop
  in), and the level list shows each level's stars and the total. They're saved one by one, so
  they can be earned over several runs. On every level with more than one present to get away
  with, one star is for the whole haul in one go: in one trip to the sled, or on Toboggan
  Getaway, down the Zig-Zag in a single ride without a crash. The others are the level's own:
  - *Warm-Up:* never run; done in 0:40; no tumbles.
  - *Special Delivery:* one trip; never drop a sack; done in 1:10.
  - *Nosy Neighbours:* one trip to Wobble Hollow; never spotted; no snowball hits a townsperson.
  - *Heavy Load:* all 8 in one trip; the constable never gives chase; never topple.
  - *Long Night:* all 10 in one trip; no shrieks and no whistles; done in 4:00.
  - *The Pie Heist:* the baker never wakes; not one creaky floorboard; the pie never falls.
  - *Snowman Shuffle:* one trip; no guard ever comes to look; all 3 swiped from inside the snowman.
  - *The Music Hall:* one trip; never in the follow spot; no "THIEF!".
  - *The Clockworks:* one trip; the cuckoo never sees you; the pendulum never hits you.
  - *Toboggan Getaway:* one ride; bowl over both constables at the bends; a shortcut (fly off a
    hairpin and land on the road below).
  - *Market Day:* one trip (with an armful that looks suspicious); never spotted; snatch a present
    while its owner stares at a snowball splat.
  - *Night Watch:* all 12 in one trip; no constable ever gives chase; leave 3 different constables
    seeing stars.

![A tumble](docs/heist-tumble.png)
![At the sled](docs/heist-sled.png)

## Snow

The snow is built from fast approximations that run in real time, not a full physics
simulation. Everything is driven by one wind field (`src/snow/wind.js`). Most of the time it's a light wind
of 10–20 km/h with small gusts. Every 4–8 minutes a gale builds over about 10 seconds,
blows at 45–65 km/h for 25–50 seconds, then dies away. The first gale arrives a minute or
two in, and **G** summons one on demand.

- **Footprints** (`trail.js`, `layer.js`): a world-space *trail map* texture records pressed
  snow (footprints, the trenches he wades, landing craters) and pushed-up snow (rims, mounds).
  Powder mostly squashes down, so only a little is shoved up round a print.
  The snow Chuck moves is wherever his body actually touches it (`contact.js`): his limbs are
  tubes from joint to joint (thigh, shin and foot; upper arm and forearm) and his seat, belly
  and chest spheres. Any piece that dips below the snow carves the ground it sweeps through, as
  wide as it is from above (an upright leg cuts a narrow trench, an arm swept out flat a long
  one) and as deep as it went. In a skim of snow only his feet print it; knee-deep his feet and shins
  plough through between steps; in a drift his thighs, seat and belly carve it too, and his
  hands where they trail. Only the topmost part of each limb shoves snow aside. He doesn't
  walk like a machine either: every step lands a little wider or longer, and lifts a little
  higher or lower, than the last; his right leg steps out wider and longer than his left,
  and his right arm swings wider and freer.
  Everyone leaves marks, not just Chuck: the townsfolk's and constables' boots, the toboggan's
  flat groove (and two furrows behind it when he brakes with his heels), and the dent where a
  snowball lands. A dense snow blanket, about 12 cm between points, follows Chuck
  and reads the trail map in its vertex shader, so prints have real depth, shading and rims.
  The sides of prints and trenches are solid snow that slumps a little, as loose powder does, so
  you never see through the blanket however deep he wades. Pressed snow is bluer. Fresh
  snowfall fills prints back in over a few minutes: faster while it snows hard, and faster in
  sheltered spots (the deep drifts by houses and walls) than out in the open, where the wind
  wears heaps down instead. He sinks into the snow, and deep snow slows him down.
- **Settled snow** (`settle.js`): how deep the snow lies is simulated once, at load, rather
  than set by rule. A snowfall on the wind leaves less on exposed ground and builds drifts in
  the lee of houses, walls and ridges, with a gentle unevenness over it all (but never in front
  of a door). The town moves its snow about too, a winter's worth of it: the ploughs push
  what falls on the streets and plazas out to their edges in banks (or heap it in the gaps
  between the houses round a plaza), everyone digs a path from the front door out to the street
  and throws the snow either side, and the roofs shed theirs in a heap along the back walls.
  Then everyone's been walking about all winter: worn lines between neighbours' doors, short
  cuts and meandering tracks across yards and the open ground, some trodden hard and some barely
  dimpled (and people go round the deepest drifts rather than wade them).
  Doorsteps stay clear. Then the snow slides: wherever it's steeper than snow can stand (about 35°) the
  loose snow runs downhill, off walls and steep banks, heaping at their feet and rounding every
  crest. Streets and plazas stay ploughed (snow that slides onto them is cleared), with soft
  edges, and stairs, decks and the bridge keep their thin layer. It takes about a second.
  `?settle=0` shows the old rule-by-rule depths for comparison. (The older WebGL renderer,
  `?gpu=0`, still uses the rules.)
- **Loose snow, live** (`gpusnow.js`): round Chuck, disturbed snow keeps moving. Wherever it
  stands steeper than snow can hold, loose snow slides to its lower neighbours: the walls of a
  trench he ploughs slump into it, tall rims and flung clumps crumble, a clump from a roof
  spreads, and snow knocked loose on a slope runs downhill. It depends on the snow's age:
  freshly stirred-up powder barely sticks and slumps to about 36°, and snow already sliding
  keeps going down to about 27°, so a slide that starts on a slope runs on down it; after half
  a minute it has set, and holds a steep wall. Small lumps in a rim survive (steepness is
  judged over a few cells). No snow is made or lost; snow sliding into a print fills it, and
  pressed snow stays put. It runs on the GPU for a few seconds after each disturbance, in a
  square about 26 m across round him (`?slump=0` turns it off; not on `?gpu=0`).
- **Falling snow** (`flakes.js`): GPU flakes that fall at their own speeds, tumble, and get
  shoved together by gusts. **Spindrift** streams along the ground when it blows hard.
- **Roof snow** (`houses.js`, `particles.js`): heavy overhanging caps with sagging lips, drips
  and icicles. Gusts strip powder off the downwind edge of nearby roofs, and strong gusts
  knock clumps off the eaves. A clump thumps down in a burst of powder and leaves a mound.
- **Kicked-up snow** (`particles.js`): each step and landing throws powder that the wind carries off.

- **The snow itself** (`look.js`): every snow surface has soft lumps and wind ripples bent into
  its shading, cool blue shadows with a faint inner glow, contact darkening where it meets
  buildings, walls and posts (from a top-down map baked at load), and twinkling ice crystals.
- **Drifts and banks:** snow heaps in the lee of buildings and walls and slides to the foot of
  every retaining wall (see settled snow), and ploughed banks run along street edges (open at
  doors and stairs). Snow
  also sits on fence rails, lamps and benches.
- **Weather:** snowfall comes and goes, from flurries to heavy spells, and is heaviest in a gale.
  Flakes come in mixed sizes, big soft ones drift past the camera, and at night flakes glint in
  lamplight. `&snow=0..1` pins the snowfall.
- **Reactions:** gusts shake clumps off trees and stream powder off the wall tops, little
  whirls of snow chase down the streets, snow settles on Chuck's fur while he stands
  still (he shakes it off when he moves), and his breath puffs in the cold.

- **Light at night:** pools of lamplight and the glow spilling from shop and house windows are
  baked into a light map that every snow, street and hillside surface picks up at night, so
  the light follows slopes and steps. The street lamps nearest Chuck are real lights (four,
  or two on phones), so he, the walls and the house fronts catch warm light as he passes. The
  lamps flicker a little, and their warm amber globes have a soft glow round them.
  On WebGPU the colours of every Christmas bulb in town are added to that map too
  (`paintBulbGlow` in `gpulights.js`; `?bulbglow=0` leaves them out), so strings of lights
  colour the snow and lower walls at no extra cost per frame. The few nearest Chuck are also
  real lights, picked a little ahead of him and faded in and out as they change.
- **Streets:** packed snow over cobblestones. The stones show through in worn tracks and
  scuffed patches, so streets stand out from the snow, even from far away.

- **Night lighting:** the night is genuinely dark and blue, so light comes in pools. Lamps
  fall off with distance, the six nearest light the scene for real (three on phones), and the
  nearest is a spotlight that casts shadows of posts and Chuck across the snow.
- **Trampled snow:** streets and squares show overlapping boot prints and lumps, plus darker,
  glossy slush that catches the lamps' highlights. At night, the snow sparkles where
  lamplight falls.
- **Wall relief:** wall patterns have depth that catches the light: proud clapboard edges,
  sunken brick and stone joints, round logs, raised timber beams and fish-scale shingles.
  Desktop only.
- **Post-processing** (`src/post.js`):
  - **Ambient occlusion (GTAO):** soft contact shadows under eaves, in corners and between
    houses.
  - **Bloom:** at night, windows, lamps, Christmas lights and signs are driven brighter than
    anything they light, so only real light sources glow. Windows and signs right in front of
    the camera glow without glare.
  - **Storybook grade:** after the ACES tone mapping, warm highlights, cool blue shadows,
    gently richer colour, a soft vignette and faint film grain, so the night sky doesn't band.

  Phones get half-resolution bloom and the grade, without AO. `&post=0` turns it all off,
  and `&ao=0` turns off just the AO.

- **Frame rate:** the resolution adapts. It stays sharp (up to 2× pixel ratio) while frames are
  quick and steps down a notch during a sustained slow stretch, then back up; `?dpr=1.5` (or
  any number) pins it. Big town-wide meshes and the forest are cut into tiles at load, so the
  parts out of view aren't drawn; `?chunks=0` keeps them whole. Big static geometry stores
  each distinct vertex once (about 400 MB less GPU memory, same picture; `?weld=0` to compare).
  By day the lamp, bulb and beacon lights leave the scene while none of them is lit
  (`?dayoff=0` keeps them in).
  See `docs/performance-review.md`.

- **Cooler phones:** on a phone the sun's (or moon's) shadow map is redrawn 30 times a second
  rather than every frame (`?shadowrate=0`), from shorter triangle lists that leave out detail too
  small for it to show (`src/shadowlod.js`, `?shadowlod=0`). Everywhere, a lamp's shading is
  skipped where none of its light reaches (`?lightskip=0`). **Cool mode** runs at
  30 frames a second, about half the work. It's on by default on phones; the switch is in
  Settings (⚙), remembered (`?cool=0` or `1` overrides it).

- **WebGPU renderer (the default):** the game runs on three.js's WebGPU renderer (`src/gpu.js`),
  falling back to WebGL 2 by itself where WebGPU isn't available; `?gpu=0` gives the older
  WebGL renderer. It has its own node-based post-processing (ambient occlusion, bloom, tone
  mapping, the storybook grade), and everything custom is written in the node system (TSL):
  - **snow** (`src/gpusnow.js`): one camera-following snow cover over town and mountain alike,
    pressed by footprints from the trail map, and snowfall simulated by a compute shader;
  - **walls and joinery** (`src/gpuwalls.js`): every wall material, frame, door and shutter is
    baked at load into one tiling texture atlas (colour, relief, roughness), and drawn with
    parallax occlusion mapping, so stones, timbers and boards have real depth; variants are
    compared on the material board (`materials.html`) and picked in `src/wallvariants.js`;
  - **windows** (`src/gpuglass.js`): wavy old glass with reflections, glare, frost and rooms
    with depth, and every lit window throwing a pool of light onto the snow in step with it;
  - Chuck's fur and snow coat, flakes, smoke, lamp glows and the beacon (`src/gpufx.js`),
    and distant-building impostors (`src/impostors-gpu.js`).

![The town at night, with bloom](docs/night-bloom.png)
![Crossroads Square market at night](docs/market-bloom.png)
![Main Street by lamplight](docs/main-street-lamplight.png)
![Footprints](docs/snow-footprints.png)
![Gale](docs/snow-gale.png)

## The town plan

Hooville is laid out like a real hill town that grew up a steep hill, not as rings of terraces.
The plan is generated in `src/layout.js`:

- **Corkscrew Way** winds twice round the hill from the **Hill Gate** to **Summit Plaza**. It
  bulges out round knolls and ducks into hollows, and it climbs steadily all the way, never
  steeper than about 11%.
- **The Zig-Zag** switchbacks up the north face from the bridge. Where it crosses Corkscrew Way
  there's a square: **Crossroads Square** and **Lantern Square**, with benches, a snowman and
  a lit fir.
- **Lanes** branch off along the contours between the loops and end in little **courts**.
  **Hem Lane** follows the river side of the hill foot from the Hill Gate to the bridge.
- **Market squares:** Crossroads and Lantern Squares are little shopping districts, ringed by
  shops facing in. Each has market stalls with lanterns, a big lit tree with a star, and
  strings of lights looping from poles round the rim up over the tree. Corkscrew Way and the
  Zig-Zag run level across them.
- **Stairs** climb between the loops, straight up where the slope allows and slanting across
  it where it doesn't, with railings, lanterns and signposts at both ends. **Spiral stair
  towers** drop from ledge lanes to the loop below. Where two stairs cross, the higher one leaps over the
  lower on a little stone arch, and you can walk either. If no crossing happens on its own,
  the plan searches for one, so the town always has at least one over-and-under. A stair never
  comes near a street it doesn't serve, so it can't cut across a road.
- **Houses climb the hillside.** Each street cuts a narrow ledge into the hill. In places
  there's a deeper shelf on the uphill side for a row of houses at street level, and elsewhere
  the houses perch on the bank above. Behind the street front, more houses step up and down
  the natural slope on tall stone foundations. Retaining walls only appear where the ground
  was cut, and clumps of fir fill the steep bits in between.
- **Squares and courts are ringed by buildings** facing in, with gaps where streets and stairs
  come in.
- **The lower town:** Main Street meanders west from the Hill Gate to the **Town Square**.
  From there, six crooked streets wander out into the countryside, branching into lanes and
  courts, and are joined by bowed cross streets, so the town has blocks and loops rather than
  spokes. The houses thin out as you go. Two more lanes run back to the hill, so Main Street isn't
  the only way across: **Marmalade Lane** from Toffee Court up to Corkscrew Way, and **Thistle Lane**
  from Bauble Court to Hem Lane.
- **The Town Square's market:** a ring of stalls stands between the giant tree and the house fronts,
  with a garland arch facing every street that comes in.

`npm run check` verifies the plan:

- exactly 223 homes;
- no overlapping lots, and none on a street, square, stair, the river or the trail;
- walkable street grades;
- the ground matches every street's level;
- every stair lands on the ground at both ends;
- every street can be reached from Main Street.

`node tools/render_plan.mjs` redraws the top-down plan in `docs/plan.svg`.

![The hill town](docs/hill-town.png)
![The hill town at night](docs/hill-town-night.png)
![A street on the hill](docs/hill-street.png)
![A long stair between the loops](docs/hill-stair.png)
![Crossroads Square market at night](docs/crossroads-market.png)
![Two stairs crossing over and under](docs/stair-crossover.png)
![Plan](docs/plan.png)

## Storybook streets

Along every street, rectangular lots of random width and depth are packed shoulder to
shoulder on both sides, with gaps of half a metre to a metre and a half (wider
out in the countryside). The 223 homes are spread evenly among all the lots, and
the rest become shops (`L.fillers`): not pilferable, and set apart by awnings and glowing
signs. The town still has exactly 223 homes. The layout check verifies that no two lots
overlap, and Chuck collides with each lot's rectangle, so he can't cut through the gaps
between buildings.

Every building is assembled from **reusable, randomised building blocks** in
`src/townhouse.js`. It's an original design in a whimsical, Seussian architectural style:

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

![A lower-town street](docs/holly-lane.png)
![Main Street at night](docs/main-street-night.png)

## Building materials

Walls and windows are drawn procedurally by two shaders in `src/buildmat.js`, so hundreds of
buildings need no textures:

- **Walls:** every wall carries a surface. Painted surfaces are clapboard, board-and-batten and
  fish-scale shingles. Natural ones are wood planks with knots, and logs. Brick comes in red,
  brown, orange, cream or painted, with the odd over-fired brick. Stucco is chipped here and
  there to show the brick behind it. Half-timbering has oak posts and braces, and rough stone
  covers foundations and the bands at the foot of walls. Each kind of building draws its
  surfaces from a set that suits it. Towers are painted wood, shingle, stucco or brick, and
  cottages are logs, wood, half-timber or stucco. Stacked houses put brick, stone or stucco
  below and wood above, and shops are mostly brick and stucco.
- **Windows:** glass with painted muntins and a reflection of the sky by day. At night only
  some are lit, like real homes: each house is home or away, each room's light comes on and
  goes off at its own pace, rooms glow amber to gold with curtains at the sides, and some
  flicker with a fire.
- **Details:** Christmas lights round the windows, snowy window boxes with a few flowers
  poking through, wreaths, door lanterns and garlands. There's gingerbread icing under the
  gables, and chimneys include crooked stacks and chimney pots.
- **More whimsy:**
  - every gable can wear a crown: a candy-cane curl, an iron scroll, a weathervane or a gold star;
  - cupolas get coloured witch's-hat cones with a snow collar;
  - many ridges are swaybacked, with icicles hanging along the eaves;
  - side-gabled roofs sprout crooked dormers with round windows;
  - window shapes include ovals and diamonds and change from storey to storey, with smaller
    or round windows at the top, the odd big round window, and a few households whose windows
    all sit at a jaunty tilt;
  - doorsteps have crooked mailboxes, candy-cane posts, little snowmen and bird feeders.
- **Design studio:** `studio.html` lays out randomly generated buildings side by side, by day
  or night, for checking the generation rules (`?seed=`, `?n=`, `?kind=home|shop|marquee`,
  `?night`). `?kind=chuck` shows Chuck in studio lighting.

- **Generation rules** (from reviewing generated buildings in the studio), so nothing looks
  broken while the whimsy stays:
  - Extras (a bay, balcony or outside stair to a second door) are placed first and claim
    their patch of wall, and windows keep clear of them.
  - Stairs start on the far side from the door and climb over it.
  - Shops keep their ground floor for the shop window, awning and sign. They never get a
    balcony, and their upper windows start higher.
  - A row fits only as many windows as it has room for, with shutters only where they won't
    collide. The outermost windows stay off the corners.
  - Glass stands clear of leaning and tapering walls. The front building's flared foot stays
    modest, so doors and shop windows sit flush.
  - The stone band at a wall's foot meets the wall in a clean line under a little ledge.
    Wall patterns run round the building, with their only seam at the back.
  - "Low" roofs go only on wide bodies, so narrow towers never wear a snow mattress.
  - Stucco shows chipped brick only when it's pale, and half-timber braces meet in pairs.
- **Marquee buildings** use the same wall surfaces: the Toy Emporium is brick, and the Wobbly
  Inn's upper storey is half-timbered.

![The design studio by day](docs/studio-day.png)
![Windows at night](docs/studio-night.png)
![The marquee buildings in the studio](docs/studio-marquees.png)
![Crowns, cones and doorstep scenes](docs/studio-whimsy.png)

## Marquee buildings

Twelve hand-designed showpieces (`src/marquee.js`) stand at the key places, so the town has
landmarks you can steer by. Every design is original:

| Building | Kind | Where |
|---|---|---|
| Toy Emporium, Music Hall, Tiered Bakery | shops | round the Town Square |
| Wobbly Inn, Clockworks | shops | Main Street |
| Bell House | home | the Hill Gate |
| Bauble Shop, Teetering Tower | shop, home | Crossroads Square, facing the Overlook |
| Lantern Lighthouse | home | Lantern Square |
| Hat Stack House | home | the Zig-Zag |
| Fir Hollow | home | Hem Lane, by the bridge |
| Gumdrop Manor | home | the edge of Summit Plaza |

They're built from the same blocks as the other houses, plus their own shapes: stacked
twisting storeys, candy-striped towers, gumdrop domes, organ pipes, a tiered-cake roof and
chunky glowing letter signs. They're always drawn in full detail. The six homes count among the
223 and can be pilfered. The sites are listed in `MARQUEE_SITES` in `src/layout.js`.

![Marquee buildings](docs/marquee-buildings.png)

## Court landmarks

The clock tower and the giant tree can't be seen from the lanes tucked behind the hill or out at the
edges of town, so eight courts have a tall, lit landmark of their own in place of a fir
(`src/landmarks.js`):

| Landmark | Court |
|---|---|
| Crescent moon | Hush Court |
| Candy cane | Snickerdoodle Court |
| Glass pickle | Pickle Court |
| Snowflake | Wobble Court |
| Mitten | Mitten Court |
| Tower of baubles | Bauble Court |
| Sleigh bell | Jingle Court |
| Cogwheels | Gizmo Court |

## Distant buildings (impostors)

The town has about 1,000 lot buildings. To keep full detail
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
![A street up close](docs/terrace-street.png)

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
- **Realistic look** (`src/chuckrealize.js`) wherever WebGPU runs, phones included. Where the browser has no WebGPU and the renderer
  falls back to WebGL 2 (or with `&gpu=0`), he keeps the simpler model above. `&chuck=game`
  shows the simpler model anywhere; `&chuck=real` the realistic one even on the fallback.
  - *Fur* (`chuckreal.js`): a denser, longer coat of hair cards, each carrying fine tapered
    hairs shaded as round fibres, with a highlight stretched across them, shadowed roots and
    paler tips, graded from lime to olive.
  - *Head* (`chuckhead.js`): one sculpted surface (shapes as signed distance fields, blended
    and meshed with surface nets when he's built, `sdf.js`): jowls, a brow ridge, eye sockets
    with puffy rims, a lumpy pink pored nose, a pouty lip and a carved frown. Velvet fur on
    his face, an upright spiky mop, thick brown brows, glassy amber eyes under a wet clear
    coat, and big ears cupped with pink skin.
  - *Hands and feet* (`chuckhands.js`): sculpted the same way and hung on the same joints, so
    they still curl and roll: knuckles, pads, a flat-soled foot with heel and arch, chubby
    toes, curved claws, leathery pads.
  - *Scarf* (`chuckscarf.js`): chunky knit (every stitch a pair of twisted yarn loops), a
    rumpled wrapped ring, and thick tails rebuilt each frame round the cloth simulation.
  - In the design studio (`studio.html?kind=chuck`) he stands in soft studio light (a
    softbox environment, soft shadows, ambient occlusion); `&head=game`, `&hands=game` and
    `&scarf=game` swap single parts back, for comparison.

![At night](docs/character-night.png)
![In the wind](docs/character-wind.png)

## Layout

- `docs/layout-spec.md`: the layout spec, with source facts, landmarks and heist timing
- `layout/town.json`: the fixed data (house count, river, bridge, Oak Street, landmarks, heist
  timing). The game reads it directly.
- `src/layout.js`: generates the street plan, the carved terrain and the building lots from
  it (pure JS, runs in Node)
- `src/world.js`, `src/houses.js`, `src/chuck.js`, `src/main.js`: the three.js game
- `npm run check` (`node tools/check_layout.mjs`): checks the plan (see above)
- `node tools/render_plan.mjs`: redraws `docs/plan.svg`
- `npm run stamp` (`node tools/stamp.mjs`): **run before every commit that changes code or
  `town.json`.** It writes a version hash into `index.html`, so GitHub Pages visitors never get a
  mix of new and cached files. `npm run check` fails if you forget.
