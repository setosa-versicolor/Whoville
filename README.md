# Whoville

A walkable, Seuss-inspired Whoville that you explore as the Grinch. It's based on the town
layout in the 2018 animated film: 223 houses on a terraced hill, with Mount Crumpit to the
north. All art is original.

- `docs/layout-spec.md`: the layout spec, with source facts, terraces, streets, landmarks, and heist timing
- `layout/town.json`: the same layout as data, for the game to read
- `tools/render_plan.py`: draws `docs/plan.svg` from `town.json` (also rendered as `docs/plan.png`)
