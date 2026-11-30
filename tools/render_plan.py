#!/usr/bin/env python3
"""Draw a top-down plan of layout/town.json as SVG (docs/plan.svg)."""
import json, math, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
town = json.loads((ROOT / "layout/town.json").read_text())

W, H, S = 1000, 1000, 1.25          # canvas px, px per meter
CX, CY = 600, 560                  # canvas position of the origin
def P(x, y): return CX + x * S, CY - y * S
out = []
def el(s): out.append(s)

def wobbly_ring(r, amp, freq, n=180):
    pts = []
    for i in range(n + 1):
        a = 2 * math.pi * i / n
        rr = r + amp * math.sin(freq * a)
        pts.append(P(rr * math.cos(a), rr * math.sin(a)))
    return "M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in pts) + "Z"

def poly(path):
    return "M" + " L".join("%.1f,%.1f" % P(p[0], p[1]) for p in path)

el(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" '
   'font-family="Helvetica, Arial, sans-serif">')
el(f'<rect width="{W}" height="{H}" fill="#eef4fb"/>')

lm = {l["id"]: l for l in town["landmarks"]}
# river
rv = lm["river"]
a0, a1 = math.radians(rv["from_deg"]), math.radians(rv["to_deg"])
pts = [P(rv["radius"] * math.cos(a0 + (a1 - a0) * i / 60), rv["radius"] * math.sin(a0 + (a1 - a0) * i / 60)) for i in range(61)]
el('<path d="M' + " L".join(f"{x:.1f},{y:.1f}" for x, y in pts) +
   f'" fill="none" stroke="#9cc7e8" stroke-width="{rv["width"] * S}" stroke-linecap="round"/>')

# hill elevation bands
hill = lm["hill"]
el(f'<circle cx="{CX}" cy="{CY}" r="{hill["radius"] * S}" fill="#f6e6e0"/>')
streets = {s["id"]: s for s in town["streets"]}
half = town.get("terraces", {}).get("band_half_width", 20)
shades = ["#f3d9d0", "#efcbbf", "#eabdae", "#e5ae9d", "#e0a08c"]
for i, s in enumerate([s for s in town["streets"] if s["type"] == "terrace"]):
    el(f'<path d="{wobbly_ring(s["radius"] + half, 0, 1)}" fill="{shades[i]}"/>')
el(f'<circle cx="{CX}" cy="{CY}" r="{streets["summit"]["radius"] * S}" fill="#d98f7a"/>')

# terraces
for s in town["streets"]:
    if s["type"] == "terrace":
        el(f'<path d="{wobbly_ring(s["radius"], s["wobble"]["amp"], s["wobble"]["freq"])}" '
           'fill="none" stroke="#7a3b2e" stroke-width="5"/>')
# ramp
for leg in streets["ramp"]["legs"]:
    r = streets[leg["from"]]["radius"] - half + 3
    a0, a1 = math.radians(leg["from_deg"]), math.radians(leg["to_deg"])
    pts = [[r * math.cos(a0 + (a1 - a0) * i / 30), r * math.sin(a0 + (a1 - a0) * i / 30)] for i in range(31)]
    el(f'<path d="{poly(pts)}" stroke="#c0392b" stroke-width="6" fill="none" stroke-linecap="round"/>')
# stairs
for s in town["streets"]:
    if s["type"] == "terrace" and s["id"] != "t4":
        for b in streets["stairs"].get("bearings_deg", []):
            a = math.radians(b)
            p1 = P((s["radius"]) * math.cos(a), s["radius"] * math.sin(a))
            p2 = P((s["radius"] - 2 * half) * math.cos(a), (s["radius"] - 2 * half) * math.sin(a))
            el(f'<line x1="{p1[0]:.1f}" y1="{p1[1]:.1f}" x2="{p2[0]:.1f}" y2="{p2[1]:.1f}" '
               'stroke="#555" stroke-width="2" stroke-dasharray="2 2"/>')
# flat streets
for s in town["streets"]:
    if s["type"] in ("street", "cul-de-sac"):
        el(f'<path d="{poly(s["path"])}" stroke="#7a3b2e" stroke-width="5" fill="none" stroke-linecap="round"/>')
        x, y = P(*s["path"][s.get("label_at", len(s["path"]) // 2)][:2])
        el(f'<text x="{x:.0f}" y="{y + s.get("label_dy", -8):.0f}" font-size="11" fill="#5a2a20" text-anchor="middle">'
           f'{s["name"]} · {s["houses"]}</text>')
# lower-town square
sq = lm["square"]
x, y = P(*sq["pos"][:2])
el(f'<circle cx="{x}" cy="{y}" r="{sq["radius"] * S}" fill="#fff" stroke="#7a3b2e" stroke-width="2"/>')
# Crumpit trail (clipped to canvas)
el(f'<path d="{poly(lm["crumpit_cave"]["trail"])}" stroke="#4d7c3a" stroke-width="3" '
   'stroke-dasharray="8 5" fill="none"/>')
# bridge
b = lm["bridge"]["span"]
el(f'<path d="{poly(b)}" stroke="#ffffff" stroke-width="12"/>'
   f'<path d="{poly(b)}" stroke="#888" stroke-width="2" fill="none"/>')

def marker(id, label, color, dx=8, dy=4, anchor="start"):
    x, y = P(*lm[id]["pos"][:2])
    el(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="6" fill="{color}" stroke="#fff" stroke-width="2"/>')
    el(f'<text x="{x + dx:.0f}" y="{y + dy:.0f}" font-size="12" font-weight="bold" fill="#222" '
       f'text-anchor="{anchor}" paint-order="stroke" stroke="#fff" stroke-width="3">{label}</text>')
marker("clock_tower", f"Clock tower (z={lm['clock_tower']['pos'][2]})", "#8e44ad", dx=0, dy=-12, anchor="middle")
marker("tree", "Town Square + tree", "#27ae60", dx=0, dy=-62, anchor="middle")
marker("who_foods", "Who Foods", "#e67e22", dy=20, anchor="middle")
marker("cindy_lou", "Cindy Lou (last)", "#e84393")
marker("bricklebaum", "Bricklebaum", "#2980b9")
marker("bridge", "North Bridge", "#555", dx=-10, anchor="end")
marker("overlook", "Crumpit Overlook", "#4d7c3a")
marker("reindeer_field", "Reindeer field", "#a0522d", dx=-8, dy=18, anchor="middle")

# north arrow, title, legend
el('<text x="40" y="44" font-size="22" font-weight="bold" fill="#222">Whoville plan v' + town["version"] + '</text>')
el(f'<text x="40" y="66" font-size="13" fill="#444">{town["total_houses"]} houses · '
   'red = the Zig-Zag ramp · dashed grey = stairs · dashed green = trail to Mount Crumpit (↑ 1.6 km)</text>')
el('<g transform="translate(940,110)"><path d="M0,-30 L10,0 L0,-8 L-10,0Z" fill="#222"/>'
   '<text y="18" font-size="14" text-anchor="middle" font-weight="bold">N</text></g>')
# scale bar
x0, _ = P(-440, 0); x1, _ = P(-340, 0)
el(f'<path d="M{x0:.0f},{H - 30} H{x1:.0f}" stroke="#222" stroke-width="3"/>'
   f'<text x="{(x0 + x1) / 2:.0f}" y="{H - 38}" font-size="12" text-anchor="middle">100 m</text>')
# terrace legend (outermost first)
ly = H - 200
el(f'<text x="{W - 250}" y="{ly}" font-size="13" font-weight="bold">Terraces (elevation · houses)</text>')
for i, t in enumerate([t for t in town["streets"] if t["type"] in ("terrace", "plaza")]):
    el(f'<rect x="{W - 250}" y="{ly + 10 + i * 20}" width="14" height="14" fill="{(shades + ["#d98f7a"])[i]}" stroke="#7a3b2e"/>'
       f'<text x="{W - 228}" y="{ly + 22 + i * 20}" font-size="12">{t["name"]} · z={t["z"]} m · {t["houses"]}</text>')
el('</svg>')
(ROOT / "docs/plan.svg").write_text("\n".join(out))
print("wrote docs/plan.svg")
