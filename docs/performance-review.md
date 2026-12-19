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
render targets).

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

Result: the daytime test frame went from 684 → 566 draw calls and **18.4M → 12.4M triangles**.
Inside the bakery at night it went from **~35M → ~16M triangles**.

## Opportunities not yet taken (ranked)

### 1. Lights evaluated on every pixel (high impact, no visual change, medium effort)
The main view has 19 point and spot lights: 10 street-lamp point lights, the shadowed lamp
spotlight, 4 Christmas-bulb lights, the constables' 2 beam spotlights and glow, and the lair
lantern. three.js's WebGPU renderer evaluates **every light for every lit pixel** of every
material, including lights at intensity 0 and pixels far beyond a light's range. By day all 19
are at intensity 0, and they still cost full price. At 2× pixel ratio that is likely the largest
per-pixel cost in the game.
Options, best first:
- three's tiled lighting (`TiledLighting` / `TiledLightsNode` in the addons) gives each screen
  tile its own short light list.
- Give materials only the lights that can reach them (`material.lightsNode`). For example, the
  constables' beams only light streets and characters.
- Separate day and night light sets, with both pipelines compiled behind the loading screen
  (`renderer.compileAsync`) so the first switch doesn't stutter.

### 2. Town-wide meshes that can never be culled (high impact, no visual change, medium effort)
Several meshes span the whole town, so they are drawn whole in the main view and in every
shadow pass, even when almost all of them is behind the camera or outside the lamp's 40 m cone:

| Mesh | Triangles |
| --- | ---: |
| Trees (3 instanced meshes, ~6,800 trees) | 1.43M |
| The 223 homes, merged | 0.51M |
| Distant mountains / backdrop | 0.42M |
| Retaining walls | 0.37M |
| Street, terrain and joinery meshes | ~0.8M |

Splitting them into ~64 m tiles at load (and trees into per-tile instanced meshes, or a
`BatchedMesh`) would let the frustum skip most of them, typically half of the main view's
share and nearly all of the night spotlight's. It would also cut draw-call CPU cost.

### 3. The sun's shadow map is redrawn from scratch every frame (high impact, larger project)
It draws about 5.8M triangles every frame, though nearly all of the casters never move. A
standard fix is two maps: a static one redrawn only when Chuck has moved a few metres, and a
small dynamic one for characters, sacks and snowballs. three's node system makes this a real
project.

### 4. Pixel count on high-DPI screens (high impact, your call)
The pixel ratio goes up to 2, and ambient occlusion (GTAO), bloom and SMAA all run on top. On a
2560×1600 laptop that is 4M pixels through the heaviest shaders (parallax walls, snow, fur).
Two options, both with some visual cost, so they're your decision:
- **Adaptive resolution:** stay at 2× while frames are fast, and step down to 1.5× or 1.25×
  only during sustained slow stretches (a gale over the square at night). This targets the
  "hangs on intense graphics" directly, and costs sharpness only while the machine is
  struggling.
- **Half-resolution AO** (`aoPass.resolutionScale = 0.5`): usually hard to tell apart, and
  roughly a quarter of the AO cost.

### 5. GPU memory, about 1.3 GB (medium impact, no visual change, medium effort)
Vertex data is 600 MB, stored as full 32-bit floats. The largest single mesh has 1.5M vertices
(71 MB). Storing normals as 8-bit, colours as 8-bit and UVs as 16-bit values would save
roughly 40% of the vertex memory with no visible change. On laptops whose integrated GPU shares
system memory, running near the limit causes exactly the stalls and hangs you described.

### 6. Possible stutters from shader compilation (suspected, not confirmed here)
Pipelines are compiled the first time something is drawn. Content that first appears mid-game
(a level's props, the constables' beams, the first gale's effects) may compile then. Calling
`renderer.compileAsync` on level content during the briefing would rule this out. A real GPU
trace (Chrome performance panel → GPU track) would confirm it.

### 7. Smaller items
- With the room lit, the bakery's window view still renders the whole town at half resolution
  every frame. On phones it already updates every other frame. Doing that on desktop too would
  barely show.
- `hideUnported` walks the whole scene every 90 frames, and `freeUploaded` every 4 s. Both are
  cheap now, but they're only needed while new objects are still appearing.

## Re-running the measurements
The scripts used are simple Playwright scripts that hook `renderer.render` and log
`renderer.info.render` per pass. For real GPU timings, open the game in Chrome on the target
machine. Use the Performance panel's GPU track, or add `?noao`, `?post=0`, `?nocompute` and
`?newsnow=0` to switch parts off and compare frame times.
