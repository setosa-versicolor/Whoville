// The wall materials' variants for the WebGPU renderer (drawn by gpuwalls.js), and which one
// each surface uses in town. Pure data, so the studio pages can list them too.
//
// Try others in town with ?walls=timber:cross,brick:clinker (any surface:variant pairs), or
// compare them all side by side on the material board (materials.html).

export const WALL_VARIANTS = {
  timber: {
    label: 'Half-timbering',
    variants: {
      storybook: { label: 'Storybook oak', note: 'warm oak posts with curved braces, lime plaster that has fallen away in places to show brick' },
      close: { label: 'Close-studded', note: 'dark, tightly spaced studs and a mid-rail; tidy plaster' },
      cross: { label: 'Silvered cross-brace', note: 'weathered grey timbers with X braces, rougher plaster' },
    },
  },
  stucco: {
    label: 'Plaster',
    variants: {
      chipped: { label: 'Chipped lime', note: 'patches knocked off to show brick, with crisp broken edges' },
      rough: { label: 'Hand-troweled', note: 'heavy trowel swirls and lumps, soft and matte' },
      cracked: { label: 'Old and cracked', note: 'smooth plaster with hairline cracks and rain streaks' },
    },
  },
  brick: {
    label: 'Brick',
    variants: {
      oldred: { label: 'Old red', note: 'rounded, chipped bricks, deep mortar, snow caught in the joints' },
      clinker: { label: 'Clinker mix', note: 'a jumble of dark and burnt bricks, some glazed and shiny' },
      whitewash: { label: 'Worn whitewash', note: 'brick under thin paint, worn through on the high spots' },
    },
  },
  stone: {
    label: 'Stone (and every wall\'s foot)',
    variants: {
      fieldstone: { label: 'Fieldstone', note: 'rounded stones in thick mortar, like an old foundation' },
      ashlar: { label: 'Coursed blocks', note: 'cut blocks in even courses, chisel-marked' },
      mossy: { label: 'Frosty fieldstone', note: 'fieldstone with frost and a little moss low down' },
    },
  },
  clapboard: {
    label: 'Clapboard',
    variants: {
      worn: { label: 'Worn paint', note: 'deep laps, paint rubbed through to the wood at the board edges' },
      fresh: { label: 'Fresh paint', note: 'crisp, glossier boards' },
      peeling: { label: 'Peeling', note: 'flakes of paint lifting off weathered grey wood' },
    },
  },
  wood: {
    label: 'Wood planks',
    variants: {
      honey: { label: 'Honey planks', note: 'warm grain, knots, dark seams' },
      aged: { label: 'Aged planks', note: 'silvered, checked and split' },
    },
  },
  shingles: {
    label: 'Fish-scale shingles',
    variants: {
      plain: { label: 'Painted scales', note: 'rounded scales with deep shadowed edges' },
      mossy: { label: 'Old scales', note: 'curled, uneven scales, darker and rougher' },
    },
  },
  trim: {
    label: 'Window frames and trim',
    variants: {
      painted: { label: 'Glossy paint', note: 'thick enamel with brush marks and the grain showing through' },
      weathered: { label: 'Weathered paint', note: 'crazed, flaking paint worn back to grey wood' },
    },
  },
  door: {
    label: 'Doors',
    variants: {
      planked: { label: 'Planked with iron', note: 'V-jointed planks on two ledges, iron straps and nail heads, worn by the handle' },
      panelled: { label: 'Raised panels', note: 'six bevelled panels in a painted frame' },
    },
  },
  shutter: {
    label: 'Shutters',
    variants: {
      louvred: { label: 'Louvred', note: 'angled slats with deep shadows between' },
      boarded: { label: 'Boarded', note: 'vertical boards held by a Z-brace' },
    },
  },
  garland: {
    label: 'Garlands and wreaths',
    variants: {
      fir: { label: 'Fresh fir', note: 'layers of criss-crossed needles, dark between, light at the tips' },
      frosted: { label: 'Frosted fir', note: 'the same boughs with frost and snow caught on the tips' },
    },
  },
  ice: {
    label: 'Icicles',
    variants: { clear: { label: 'Clear ice', note: 'meltwater ridges and trapped bubbles; glossy, glowing where light reaches it' } },
  },
};

// What the town uses.
export const WALL_PICKS = {
  timber: 'storybook', stucco: 'chipped', brick: 'oldred', stone: 'fieldstone', clapboard: 'worn', wood: 'honey', shingles: 'plain',
  trim: 'painted', door: 'planked', shutter: 'louvred', garland: 'frosted', ice: 'clear',
};

// Picks with any URL overrides (?walls=surface:variant,...) applied.
export function wallPicks(search = typeof location !== 'undefined' ? location.search : '') {
  const picks = { ...WALL_PICKS };
  const q = new URLSearchParams(search).get('walls');
  for (const pair of (q ?? '').split(',')) {
    const [s, v] = pair.split(':');
    if (WALL_VARIANTS[s]?.variants[v]) picks[s] = v;
  }
  return picks;
}
