# Performance review (December 2026)

The goal: better frame rate and response time, and no more hangs, without giving up any of
the graphics.

## How it was measured

The game ran headless in Chromium (WebGL 2 fallback of the WebGPU renderer, software GPU), with
scripts that place Chuck, set day or night, and log every render pass of one frame: draw calls
and triangles per pass, plus a JavaScript CPU profile. A software GPU can't time real GPU work,
so the numbers below are **work counts** (passes, draw calls, triangles, loops per pixel), not
milliseconds. Every change was checked by rendering the same views before and after: the images
match apart from animation timing.

What one daytime frame cost before the fixes (test view at the edge of town, 960×600):

| Pass | Draw calls | Triangles |
| --- | ---: | ---: |
| Sun shadow map (2048², 280 m square) | 183 | 5.8M |
| Lamp spotlight shadow map (lamp off by day) | 97 | 5.8M |
| Main view | ~385 | ~6.9M |
| Trail decay, AO, bloom (10 passes), SMAA | ~18 | – |
| **Frame** | **684** | **18.4M** |

Inside the bakery at night it was about 1,440 draw calls and 35M triangles a frame, because the
windows' view of the town is a second full render, and three.js redraws every shadow map for
each camera.

GPU memory reported by the renderer: about 1.28 GB (600 MB vertex data, 660 MB textures and
render targets). Now about 0.73 GB (item 10).

## Fixed (same picture, less work)

1. **Spotlight shadow only while lit.** By day, or with no lamp within 45 m, the spotlight has
   intensity 0, but its shadow map, a full extra pass over the town, was still drawn every
   frame. `shadow.autoUpdate` now follows the spotlight's intensity. (Turning `castShadow` off
   instead would rebuild every shader.)
2. **Lot buildings upload only what changed.** `houses.updateLOD` re-sent the instance matrices,
   colours and fades of every prototype (about 110 × 3 meshes), plus every impostor card, to the
   GPU every frame. `bufferSubData` was the top JavaScript cost. Now only changed slots are
   written and uploaded. Most frames, nothing changes.
3. **Lot buildings are culled.** Their instanced meshes had `frustumCulled = false`, so every
   prototype was drawn in the main view and in both shadow passes, wherever its buildings were.
   Each one now has bounds around just the buildings it shows, so prototypes out of view (or
   out of a shadow's view) are skipped.
4. **Lamp reflections in the snow only where they show.** The snow shader looped over the lamps
   for every snow pixel on screen, by day too, and multiplied the result by zero outside wet or
   icy patches at night. The loop now runs only where it can show. It contains no texture
   reads, so the branch is also valid WebGPU.
5. **Trail refill in half-second steps.** The pass over the 1024² footprint map ran every frame.
   It now runs every 0.5 s. This also fixes a bug: per frame, the change was smaller than the
   map's half-float numbers can hold, so prints barely refilled on fast machines. They now
   refill over a few minutes, as the README says.
6. **No layout every frame.** HUD text (sacks, clock, location, compass, level HUD) was rewritten
   every frame, and the minimap then read `clientWidth`, which forced a synchronous page layout
   once a frame. Text is now written only when it changes, and the minimap's size comes from a
   `ResizeObserver`.
7. **Bakery: shadow maps once a frame.** From inside, the main view reuses the shadow maps the
   window view drew a moment earlier. The sun and lamp shadows don't depend on the camera.

8. **Town-wide meshes cut into tiles** (`src/chunks.js`). At load, every static mesh more than
   ~140 m across (the merged homes, retaining walls, streets, terrain, joinery, backdrop) is cut
   into tiles by triangle position, with an adaptive quadtree: dense parts of town get small
   tiles, empty land stays in one piece, and no tile holds more than ~60k triangles. The tiles
   share the original material, so they look the same; the frustum just skips the ones out of
   view, in the main view and in each shadow pass. The forest's instanced trees are split the
   same way, about 400 trees a tile. `?chunks=0` turns it off for comparison. It costs about
   ¾ s at load and adds draw calls (more, smaller pieces), but far fewer triangles.
9. **Adaptive resolution.** The pixel ratio stays at its full 2× while frames are quick. If the
   frame rate holds under ~40 fps for 1.5 s, it steps down by 0.25 (no lower than 60 % of full,
   and never below 1×), and steps back up after 4 s of frames over ~52 fps. A level that proved
   too slow is retried only after 20 s, then 40 s, up to 4 min, so it doesn't see-saw. If a step
   down didn't make frames quicker (the processor, not the pixels, was the bottleneck), it is
   undone at once and not tried again for a minute, so the picture isn't blurred for nothing.
   `?dpr=1.5` (any number) pins the ratio instead.
10. **Cooler phones.** Measured on Main Street at night with phone settings: 7.3M triangles a
   frame, 3.7M of them in the sun/moon shadow map. That map now draws 2.8M (`src/shadowlod.js`:
   corners within 7 cm count as one, against 27 cm per dot), 30 times a second instead of every
   frame, so about 63 % fewer shadow triangles at 60 fps and 32 % fewer in all. Off or
   out-of-reach lamps are skipped per pixel (the picture is identical), and the canvas no longer
   has its own 4× samples (the scene pass has them). Cool mode, on by default on phones
   (the switch is in Settings), caps it at 30 fps.
   The software renderer used for testing shows no clear change in frame time from the first
   four: the gain has to be judged on a phone.

10. **GPU memory: 1.29 GB → 0.73 GB.** Measured by logging every buffer and texture the
   renderer allocates:
   - *Each distinct vertex stored once* (`src/weld.js`). The town's buildings, walls and
     streets are built from flat-shaded pieces merged without an index, so a corner shared by
     six triangles was stored six times, with all its attributes. After loading, each big
     static geometry gets an index and keeps one copy of each vertex that is identical bit for
     bit. Every triangle and every value the GPU reads stays the same, so the picture can't
     change. Vertex data went from 600 MB to 170 MB (plus 12 MB more index data), and the GPU
     can reuse a vertex it has just transformed. `?weld=0` turns it off for comparison.
   - *No depth buffers on the impostor atlases.* The two 4096² atlases of distant-building
     snapshots are only copied into, never drawn into, yet each carried a 64 MB depth buffer.

   What's left: 525 MB of textures and render targets (the impostor atlas, 4096² with mipmaps,
   is 255 MB of it, the baked wall atlas 81 MB; the screen-sized
   targets of the post-processing grow with resolution) and 170 MB of vertices. Shrinking
   those further (8-bit normals, 8-bit colours, a smaller atlas) would change the picture,
   if only slightly, so it's left alone.

11. **Night lights out of the scene by day.** The 17 lamp, bulb, beacon and lantern lights sat at
   intensity 0 all day, still worked through for every pixel. Whenever none of them is lit (by
   day, outside the shops, no beacon or lair lantern burning), they now leave the scene, and
   return the moment one is needed. Only two light sets ever occur. The loading screen
   prepares the shaders for the one in use, and each change of day to night (or back) prepares
   the other behind its own loading screen (the renderer keeps only one set's), so switching doesn't stall. Day frames came out
   about 20 % quicker on the software renderer used for testing (which, like a weak GPU,
   pays per pixel); the picture is the same. `?dayoff=0` keeps them in all day.

Result: the daytime test frame went from 684 → 566 draw calls and **18.4M → 12.4M triangles**
with fixes 1–7, and to **8.9M** with the tiles. At night, with the lamp shadow on, the tiles took
the frame from 17.3M to 12.1M triangles (sun shadow 4.3M, lamp shadow 2.6M), for about 120 more
draw calls.
Inside the bakery at night it went from **~35M → ~16M triangles**.

## Opportunities not yet taken (ranked)

### 1. Lights evaluated on every pixel (high impact, no visual change, medium effort)
The main view has 19 point and spot lights: 10 street-lamp point lights, the shadowed lamp
spotlight, 4 Christmas-bulb lights, the constables' 2 beam spotlights and glow, and the lair
lantern. three.js's WebGPU renderer evaluates **every light for every lit pixel** of every
material, including lights at intensity 0 and pixels far beyond a light's range. By day all 19
are at intensity 0, and they still cost full price. At 2× pixel ratio that is likely the largest
per-pixel cost in the game.
*By day this is now fixed (item 11); at night all 19 are still evaluated everywhere.*
Options, best first:
- three's tiled lighting (`TiledLighting` / `TiledLightsNode` in the addons) gives each screen
  tile its own short light list.
- Give materials only the lights that can reach them (`material.lightsNode`). For example, the
  constables' beams only light streets and characters.
- Separate day and night light sets, with both pipelines compiled behind the loading screen
  (`renderer.compileAsync`) so the first switch doesn't stutter.

### 2. The sun's shadow map is redrawn from scratch every frame (high impact, larger project)
It draws about 5.8M triangles every frame, though nearly all of the casters never move. A
standard fix is two maps: a static one redrawn only when Chuck has moved a few metres, and a
small dynamic one for characters, sacks and snowballs. three's node system makes this a real
project.

### 3. Pixel count on high-DPI screens (high impact)
The pixel ratio goes up to 2, and ambient occlusion (GTAO), bloom and SMAA all run on top. On a
2560×1600 laptop that is 4M pixels through the heaviest shaders (parallax walls, snow, fur).
Two options, both with some visual cost:
- **Adaptive resolution:** done (item 9 above).
- **Half-resolution AO** (`aoPass.resolutionScale = 0.5`): usually hard to tell apart, and
  roughly a quarter of the AO cost.

### 4. Possible stutters from shader compilation (suspected, not confirmed here)
Pipelines are compiled the first time something is drawn. Content that first appears mid-game
(a level's props, the constables' beams, the first gale's effects) may compile then. Calling
`renderer.compileAsync` on level content during the briefing would rule this out. A real GPU
trace (Chrome performance panel → GPU track) would confirm it.

### 5. Smaller items
- With the room lit, the bakery's window view still renders the whole town at half resolution
  every frame. On phones it already updates every other frame. Doing that on desktop too would
  barely show.
- `hideUnported` walks the whole scene every 90 frames, and `freeUploaded` every 4 s. Both are
  cheap now, but they're only needed while new objects are still appearing.

## Loading time
What loading spends its time on, and what was done (all of it leaves the picture as it was):
- **Downloads.** three.js comes minified (about 415 KB instead of 900 KB, compressed), and
  `tools/stamp.mjs` lists every file in `index.html` as a `modulepreload`, so they're all asked for
  at once rather than one level of imports after another.
- **Shaders.** About 150 pipelines are built while loading, down from about 425:
  - The renderer writes an instanced mesh's capacity into its shader, so tiles of trees and patches
    of fur of different sizes each needed their own. They all have room for 1024 now.
  - The pictures of distant houses are taken with one set of meshes, not a new set (and new
    shaders) for each of the 26 designs.
  - The warm-up drew twice in one browser frame, for the day and night lights, but the second draw
    was skipped (the post-processing's scene pass draws once a frame). So it prepared only the day
    shaders, and the first night frame built 80-odd more at once. It now prepares the set in use.
- **JavaScript.** Same results from less work: number keys for the street and solids lookups,
  distance fields skipped far from Chuck's surface, no picture encoding in material keys.
- **Memory.** iPhones closed the page partway through loading (crash reports: twice in a row, in
  "Building 223 houses" and "Painting walls"), and started again. Loading reached about 1.6 GB: the
  houses' loose pieces and the finished meshes were both in memory, with every corner stored several times,
  until the weld near the end. Pieces are now merged and welded as they're made and let go
  (`welder` in `weld.js`), and the hill and streets welded once built. The peak is about 0.8 GB,
  and the triangles are the same, corner for corner.
- **When the graphics die mid-game.** iOS can shut down a page's GPU while the page lives on: every
  frame then fails ("Unable to make command encoder"). `gpuDied` in `main.js` saves a crash report
  ("graphics stopped"), reloads, and goes back to the same place, time of night and haul.

`?timing` shows how long each step took on the device it's opened on.

## Re-running the measurements
The scripts used are simple Playwright scripts that hook `renderer.render` and log
`renderer.info.render` per pass. For real GPU timings, open the game in Chrome on the target
machine. Use the Performance panel's GPU track, or add `?noao`, `?post=0`, `?nocompute` and
`?newsnow=0` to switch parts off and compare frame times.
