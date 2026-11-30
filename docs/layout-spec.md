# Whoville Layout Spec (v0.2)

This spec describes a walkable Whoville for a browser game where you play the Grinch.
It is based on the 2018 animated film *The Grinch*. The machine-readable version is
[`layout/town.json`](../layout/town.json). The prototype should read that file and keep
no layout data of its own.

## 1. Source facts

Everything below is either taken from the film or designed by us. The **Confidence**
column says how sure we are of each fact.

| # | Fact | Source | Confidence |
|---|------|--------|------------|
| F1 | Whoville has **223 houses**. | Grinch's planning scene, per a fan transcript (seen only in a search snippet) | Medium. Check against the film. |
| F2 | The heist has **about 7 hours of darkness** to work with. | Same line as F1 | Medium |
| F3 | Max's first scouting tally is **6 houses on Oak Street**. | Same scene | Medium |
| F4 | Mount Crumpit (the Grinch's cave) is **just north** of Whoville. | Plot summaries, Seuss wiki | High |
| F5 | The giant Christmas tree stands in the **town square**, where the Mayor lights it. | Plot summaries | High |
| F6 | **Cindy Lou's house is the last house** the Grinch hits. | Plot summaries | High |
| F7 | **Bricklebaum** is the Grinch's cheerful neighbor. The sleigh is taken from the roof of his house. | Plot summary | Medium |
| F8 | There is a **grocery store** in town. The Grinch goes there on a food run. | Plot summaries | High |
| F9 | Reindeer live in a **field** outside town, where the Grinch finds Fred. | Plot summary | Medium (location not given) |
| F10 | There is a **hill above town**. | Plot summary | Low |
| F11 | The grocery store is the **Who Foods Market**. | CGW article, 2018 [C1] | High |
| F12 | The town has a fixed internal layout: "where Cindy-Lou's house is compared to the town square, compared to the **entrance to the city** and the Who Foods Market". | CGW [C1], quoting the filmmakers | High |
| F13 | The layout "followed **real-world logic**": "you could actually build a real-life Whoville and it would make sense as a town." | CGW [C1] | High |
| F14 | Whoville is a **"bustling city" with shops, restaurants and a town square**. It was made "so big that it seemed impossible to steal Christmas there in just one night." | CGW [C1], quoting the co-director | High |
| F15 | **Bricklebaum lives at the bottom of the mountain.** | CGW [C1] | High |
| F16 | The buildings are "teetering, swerving". "Each house and store has a specific shape, which was **never straight**." The palette is "warm, saturated, bright, happy". | CGW [C1] | High |
| F17 | Heist shots were composed for what is being stolen, "rather than be beholden to where things were in town". The heist sequence is **not** a reliable map. | CGW [C1] | High |

[C1]: Computer Graphics World, "Spoiler Alert!" (2018) — https://www.cgw.com/Publications/CGW/2018/Volume-41-Issue-4-Edition-4-2018-/Spoiler-Alert-.aspx

**To verify by rewatching:** where the **city entrance** is (F12), 
 F1–F3 (the exact wording, and whether "28 houses an hour" is
part of the line), how Oak Street is placed relative to Mount Crumpit, and any overhead
shots of the town that show its street pattern.

Everything not in the table is **our own design** (street names except Oak Street, the
ring-and-spoke plan, distances, and districts). Change it freely.

## 2. IP guardrails

- Use the film for **layout facts only**: counts, which landmark sits near which, and
  how the story flows from place to place.
- Make all art, models, and audio ourselves, in a Seuss-*inspired* style: curvy walls,
  leaning chimneys, snow drifts, and saturated colors. Don't trace stills or extract
  assets from the film.
- Keep the project private or personal unless we revisit this.

## 3. Coordinates

- Units are **meters**.
- The origin `(0, 0)` is the base of the **giant tree** in the town square.
- **+x points east and +y points north.** `z` is elevation, with the town square at 0.
- The town is a bowl about **900 m across**. Mount Crumpit rises to the north.

## 4. Overall plan

Whoville is a **ring-and-spoke** town. Three wobbly ring roads circle the square, and
eight lanes run out from it like spokes. Like the film, the plan should still make sense as a real town (F13).
The roads curve on purpose: every street
should bend, and straight segments longer than about 40 m look wrong for the style.

```
                         ▲ Mount Crumpit summit (0, 1400, z=320)
                         │  switchback trail
               Lookout ◢ │
                Hill     │  Crumpit Trailhead (0, 470)
              NW Holly   N North Road   NE Oak St (6 houses)
                    \    │    /
                  ┌──Outer Loop (r≈400)──┐
                  │ ┌─Middle Loop (r≈280)┐│
       W Elm ─────┤ │ ┌Inner Loop(r≈150)┐││───── E Maple
                  │ │ │  TOWN SQUARE    │││
                  │ │ │   🎄 tree (0,0)  │││
                  │ │ └─────────────────┘││
                  │ └────────────────────┘│
                  └───────────────────────┘
              SW Fir     S Pine     SE Birch
                                         \  → Reindeer Field (520, -380)
```

### 4.1 Districts

| District | Area | Character |
|----------|------|-----------|
| Town Square | r < 90 m | Tree, shops, restaurants, Town Hall. No houses (F14). |
| Square Side | Inner Loop | Dense, tall, narrow houses |
| Middle Who | Middle Loop + spoke stretches | Typical Who family homes |
| Hillside | Outer Loop | Larger lots that climb the bowl's edge |
| North Edge | North Road, Oak Street | Closest to Crumpit. Bricklebaum lives here. |

## 5. Streets and house counts

Houses sit on both sides of a street unless noted. The total must be **exactly 223**.

| Street | Type | Approx. length | Houses | Notes |
|--------|------|---------------:|------:|-------|
| Oak Street | Cul-de-sac off North Road, heading NE | 120 m | **6** | Canon tally (F3). The first street Max scouts, so it's the one closest to the trail. |
| North Road | Spoke, square → trailhead | 470 m | 5 | Bricklebaum's house is the last one before the trailhead. |
| Maple Lane | Spoke (E) | 400 m | 7 | |
| Birch Lane | Spoke (SE) | 400 m | 8 | Leads on to Reindeer Field. |
| Pine Lane | Spoke (S) | 400 m | 7 | |
| Fir Lane | Spoke (SW) | 400 m | 8 | |
| Elm Lane | Spoke (W) | 400 m | 7 | |
| Holly Lane | Spoke (NW) | 400 m | 7 | Leads on to Lookout Hill. |
| Spruce Lane | Spoke (NE) | 400 m | 8 | Oak Street turns off nearby. |
| Inner Loop | Ring, r≈150 | 940 m | 32 | Cindy Lou's house is here, near the S spoke. |
| Middle Loop | Ring, r≈280 | 1 760 m | 56 | |
| Outer Loop | Ring, r≈400 | 2 510 m | 72 | One side only (the outer side). |
| **Total** | | | **223** | |

Houses on spokes sit only on the stretches *between* rings, never right at a junction.

## 6. Landmarks

| ID | Landmark | Position (x, y) | Notes |
|----|----------|-----------------|-------|
| `tree` | Giant Christmas tree | (0, 0) | About 30 m tall, visible from anywhere in town |
| `square` | Town Square | r < 90 | Open plaza ringed by shops |
| `grocery` | Who Foods Market | (-55, 60) | NW corner of the square (F8, F11) |
| `town_hall` | Town Hall / Mayor's office | (0, -70) | S side of the square, facing the tree |
| `post_office` | Post office | (60, 55) | NE corner. Not confirmed from the film. |
| `cindy_lou` | Cindy Lou's house | (25, -150) | On the Inner Loop. The final heist house (F6). |
| `bricklebaum` | Bricklebaum's house | (0, 440) | North Road, the last house before the trail (F7) |
| `trailhead` | Crumpit Trailhead | (0, 470) | Where the town ends and the mountain begins. Bricklebaum is next door (F15). |
| `city_entrance` | City entrance (gate) | (0, -470) | Main road in from the south, opposite Crumpit (F12). The position is our guess. |
| `crumpit_cave` | Grinch's cave | (0, 1400) z=320 | Reached by a switchback trail about 1.2 km long |
| `lookout_hill` | Lookout Hill | (-450, 450) z=60 | Overlooks the town (F10) |
| `reindeer_field` | Reindeer field | (520, -380) | Past the end of Birch Lane (F9) |

## 7. Heist timing (gameplay budget)

- 223 houses in 7 hours is about **32 houses per hour**, or **one house every 113 s**
  of in-story time.
- For the game, map the 7-hour night to **about 21 real minutes**: 1 real second is
  20 in-story seconds. That gives the player about **5.6 real seconds per house** on
  average. Walking between houses has to eat into that budget, which is why the town
  is compact.
- The suggested route is to work from the outside in: Outer Loop, then the spokes, then
  Middle Loop, then Inner Loop, with **Cindy Lou's house last** (F6).

## 8. Who houses (per lot)

Each lot in `town.json` will eventually carry the following fields. The prototype
generates them from the street definitions.

```json
{ "id": "oak-01", "street": "oak", "side": "L", "t": 0.12,
  "style": "tall-lean", "chimney": true, "stolen": false }
```

- `t` is the position along the street's centerline, from 0 to 1.
- `side` is the side of the street, L or R, relative to the street's direction.
- No wall or roofline is ever straight (F16). Following the film's approach, build each house
  from a small kit of parts (roofs, chimneys, windows, garlands) that snap onto a warped base shape.
- `style` comes from a small set of procedural Seuss-inspired house shapes: `tall-lean`,
  `round-dome`, `stacked`, `wide-cottage`, `twisty-tower`.

## 9. Open questions

1. Rewatch the planning scene to confirm F1–F3, find where the city entrance is, and look for any overhead shots of the
   street pattern.
2. Should the Grinch's walk down from Crumpit be playable, or should it be a cutscene?
3. View style: top-down 2D, or third-person 3D (three.js)?
4. Do we need named streets for every house, or are districts enough for navigation?
