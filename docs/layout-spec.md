# Whoville Layout Spec (v0.3.1)

This spec describes a walkable Whoville for a browser game where you play the Grinch.
It is based on the 2018 animated film *The Grinch*. The machine-readable version is
[`layout/town.json`](../layout/town.json), and the game reads it directly.
`python3 tools/render_plan.py` draws [`plan.svg`](plan.svg) from that data.

![Plan](plan.png)

**Changes in v0.3:** two film stills show that Whoville is a **hill town**, with terraced
streets climbing a steep, cone-shaped hill to a clock tower. That replaces v0.1's flat
ring-and-spoke plan.

## 1. Source facts

**Confidence** says how sure we are of each fact. Everything not in this table is our own
design.

| # | Fact | Source | Confidence |
|---|------|--------|------------|
| F1 | Whoville has **223 houses**. | Grinch's planning scene, per a fan transcript (seen only in a search snippet) | Medium. Check against the film. |
| F2 | The heist has **about 7 hours of darkness**. | Same line | Medium |
| F3 | Max's first scouting tally is **6 houses on Oak Street**. | Same scene | Medium |
| F4 | Mount Crumpit is **just north** of Whoville. | Opening narration, plot summaries | High |
| F5 | The giant tree is in the **town square**. | Plot summaries | High |
| F6 | **Cindy Lou's house is the last house** the Grinch hits. | Plot summaries | High |
| F7 | **Bricklebaum** lives **at the bottom of the mountain**. The sleigh comes from his roof. | CGW [C1], plot summary | High |
| F8 | The grocery store is the **Who Foods Market**. | CGW [C1] | High |
| F9 | Reindeer live in a **field** outside town. | Plot summary | Medium (location not given) |
| F10 | There is an **entrance to the city**. The layout "followed real-world logic". | CGW [C1] | High |
| F11 | Whoville is a "bustling city" with shops, restaurants and a town square. | CGW [C1] | High |
| F12 | The buildings are "teetering, swerving" and "never straight". The palette is warm, saturated and bright. | CGW [C1] | High |
| F13 | Heist shots don't follow the real geography. | CGW [C1] | High |
| F14 | The town is built on a **steep, roughly conical hill**, packed with houses from the base to the top. | Aerial still [S1] | High |
| F15 | Streets are **terraces** held up by brick and stone **retaining walls**. **Diagonal ramps** zig-zag up one face, some on arched viaducts. | Aerial still [S1] | High |
| F16 | An **ornate clock-tower building** crowns the summit, with a **colonnade** of tall arches on one side. | Aerial still [S1] | High |
| F17 | A **river or moat** curves around part of the base, and a **white arched bridge** leads in. | Aerial still [S1] | High |
| F18 | Flatter **lower-town sprawl** spreads out to one side of the hill. | Aerial still [S1] | High |
| F19 | The town is surrounded by **dense snowy pine forest**, with jagged white peaks behind. The Grinch looks down on it from a **snowy rise** with his sleigh. | Aerial still [S1] | High |
| F20 | Streets are lined with **shops on both sides** (awnings, signs) and homes above. **Garlands** with bows and bells hang across the street. Lamp posts carry wreaths. **Stone walls and steps** connect levels. Streets are snowy, gently sloped and curving. | Street still [S2] | High |
| F21 | A **cable car** with coloured cabins runs from the upper terraces out over the forest toward the mountains. | Aerial still, high-res crop [S1b] | High |
| F22 | Early concept art shows the giant tree in a **round plaza** ringed by dense houses. | 2013 concept sketches V21 and V24 by the film's concept artist [A1] | Low. Exploratory, not the final film. |

- [C1]: Computer Graphics World, "Spoiler Alert!" (2018), https://www.cgw.com/Publications/CGW/2018/Volume-41-Issue-4-Edition-4-2018-/Spoiler-Alert-.aspx
- [S1] and [S2]: film stills. [S1b] is a sharper crop of S1 from the PDF of [C1] (https://web.engr.oregonstate.edu/~mjb/cs550/grinch.pdf).
- [A1]: John Bell's concept art, https://www.johnbell.studio/grinch. These are 2013 explorations and don't show the final design.
- All references are kept locally in `docs/reference/` and not committed (see §2).

**Inferences we've made (please check):**
- The aerial still is taken from the **north** (from Crumpit's side). That puts the
  zig-zag, the bridge and the river on the north and east faces, and the lower town to
  the west.
- The bridge is the **city entrance** (F10).
- The **town square and tree are in the lower town**. The summit looks too small for a
  giant tree, but it might really be up top.
- The clock-tower building is Town Hall / the Mayor's.
- The film's pre-heist planning scene isn't reliable for these, so check them against
  other scenes.

## 2. IP guardrails

- Take **layout facts** from the film, and nothing else: counts, where things sit, the
  hill-and-terrace form.
- Make all art, models and audio ourselves, in a Seuss-*inspired* style. Don't trace
  stills or extract assets.
- Keep the film stills out of the repo (`docs/reference/` is gitignored).
- Keep the project personal and private unless we revisit this.

## 3. Coordinates

- Units are **meters**.
- The origin `(0, 0, 0)` is the **center of the hill's base**, at river level.
- **+x points east, +y points north, z points up.**

## 4. Overall plan

```
                    ▲ Grinch's cave, Mount Crumpit (0, 1600, z=400)
                    ┊ trail
                    ● Crumpit Overlook (-80, 560, z=40)   ← aerial still viewpoint
                    ┊
          ~~~~~~~ North Bridge ~~~~~~~ river ~~~~
         ~   Oak St ╱  Bricklebaum              ~
        ~   ┌──── Base Ring  z=0 ────────┐       ~
 Holly Ln   │ ┌── 1st Terrace z=15 ──┐ ╱╲│ Zig-Zag ramp (north face)
   ╲        │ │ ┌ 2nd Terrace z=30 ┐ ╱╲ │        ~
 TOWN ──Main St─┤ │ ┌ 3rd z=45 ┐ ╱╲   │ │ │      ~  → Reindeer field
 SQUARE 🎄  │ │ │ │ 4th z=60 │      │ │ │     ~
   ╱        │ │ │ │ SUMMIT z=75 (clock tower) ~
 Fir Ln     │ │ └ ...                       ~
            └─ Cindy Lou's house (1st Terrace, south side)
```

### 4.1 The hill

- A rounded cone: base radius **about 250 m**, summit plaza **75 m** up, clock tower about
  **45 m** taller than that.
- **Five terraces** plus the summit, each **15 m** higher than the last. That's 4–5 storeys
  of Who-house per step, matching the stacked look in the still.
- Each terrace's downhill edge is a **retaining wall** (brick on the upper levels, stone at
  the base). Houses sit on both sides of the street: uphill houses back onto the wall
  above, and downhill houses stand on the wall below.

### 4.2 How you get around

| Link | Type | Notes |
|------|------|-------|
| **The Zig-Zag** | Main road | Five switchback legs across the north face, from the Base Ring to the summit. Grades run about 7% on the lower legs and about 20% on the top leg. The upper legs run on arched viaducts (F15). |
| **Terrace stairs** | Pedestrian | Stairs between every pair of terraces at north, east, south and west (F20). This is the Grinch's quickest way between levels. |
| **Main Street** | Shopping street | Runs from the Town Square to the Base Ring, climbing gently (F20). |
| **Cable car** | Gondola | From the Fourth Terrace, heading east over the river and forest (F21). The far end is unknown. |
| **North Bridge** | River crossing | The only road in from Crumpit's side (F17). |

### 4.3 Districts

| District | Area | Character |
|----------|------|-----------|
| Lower Town | West of the hill, flat | Town Square, tree, Main Street shops, Who Foods |
| Base Ring | z=0 | Riverside on the north and east. Bricklebaum and Oak Street are by the bridge. |
| Terraces 1–4 | z=15 to 60 | The dense, stacked Who homes |
| Summit | z=75 | Clock tower, colonnade, small plaza |

## 5. Streets and house counts

The total must be **exactly 223**. `tools/render_plan.py` and the generator check this.

| Street | Type | z (m) | Houses | Notes |
|--------|------|------:|------:|-------|
| Oak Street | Cul-de-sac off the Base Ring by the bridge | 0 | **6** | Canon tally (F3). The first street Max reaches coming from Crumpit. |
| Base Ring | Terrace, r≈240 | 0 | 40 | Waterfront on the north and east |
| First Terrace | Terrace, r≈200 | 15 | 44 | Cindy Lou's house is on its south side. |
| Second Terrace | Terrace, r≈160 | 30 | 36 | |
| Third Terrace | Terrace, r≈120 | 45 | 28 | |
| Fourth Terrace | Terrace, r≈80 | 60 | 18 | |
| Summit Plaza | Plaza, r≈40 | 75 | 6 | Around the clock tower |
| Main Street | Lower Town | 0–6 | 9 | Shops below, homes above (F20) |
| Holly Lane | Lower Town, north loop | 0 | 18 | |
| Fir Lane | Lower Town, south loop | 0 | 18 | |
| **Total** | | | **223** | |

The street names are ours, except Oak Street.

## 6. Landmarks

| ID | Landmark | Position (x, y, z) | Basis |
|----|----------|--------------------|-------|
| `clock_tower` | Clock tower (Town Hall?) | (0, 0, 75) | F16. Calling it Town Hall is a guess. |
| `square`, `tree` | Town Square and giant tree | (-420, 0, 0) | F5. The location is a guess. |
| `who_foods` | Who Foods Market | (-330, -14) on Main Street | F8. The location is a guess. |
| `cindy_lou` | Cindy Lou's house | (0, -200, 15) | F6. The location is a guess. |
| `bridge` | North Bridge, the city entrance | (0, 265, 0) | F17 and F10 |
| `bricklebaum` | Bricklebaum's house | (35, 236, 0) | F7 |
| `river` | River | Arc at r≈290, curving from ESE through N to NNW | F17 |
| `overlook` | Crumpit Overlook | (-80, 560, 40) | F19 |
| `crumpit_cave` | Grinch's cave | (0, 1600, 400) | F4 |
| `reindeer_field` | Reindeer field | (520, -120) | F9. The location is a guess. |

## 7. Look and feel (for our own art)

- **Houses:** tall, narrow, leaning, with round-topped roofs under thick snow caps. Use
  warm reds, pinks and oranges, with the odd green or yellow. No straight edges (F12).
  Build them from a kit of parts (roofs, chimneys, round windows, awnings, garlands)
  snapped onto a warped base shape.
- **Walls:** brick or stone retaining walls with arched openings. Use arched viaducts
  under the zig-zag.
- **Streets:** snowy cobbles, lamp posts with wreaths, and garlands strung across the
  street (F20).
- **Surroundings:** dense snow-laden pine forest, a partly frozen river, and jagged white
  peaks behind. Sky: pale daytime blue, deep blue at night.

## 8. Heist timing (gameplay)

- 223 houses in 7 hours is about **32 houses per hour**, or one every **113 s** of story
  time.
- Map the night to **about 21 real minutes**, which is about **5.6 real seconds per house**.
- The hill makes routing interesting. A natural route is down from Crumpit, over the
  bridge, then Oak Street, the Lower Town, and up the terraces. Cindy Lou's house on the
  First Terrace comes **last**, so the player has to plan a route that loops back down.

## 9. Open questions

1. Rewatch to confirm F1–F3, the direction of the aerial shot, and where the **square and
   tree** and **Cindy Lou's house** really are.
2. Is the walk down from Crumpit playable, or a cutscene?
3. View style: third-person 3D (three.js), which suits the hill, or top-down 2D?
4. Is a 250 m hill big enough to feel like a "bustling city"? We can scale up and keep the
   223 houses.
