// Endless rhythm-reading material: random but musical bars, built from one- and two-beat rhythm cells.
// Durations are in sixteenths; a negative duration is a rest. Each bar comes from its own seeded random
// stream, so a saved take can rebuild exactly the music that was played.

export const LEVELS = {
  1: 'Quarters and halves',
  2: 'Add eighths',
  3: 'Add rests and dotted notes',
  4: 'Add sixteenths',
  5: 'Syncopation',
};

// [cells, weight, level]
const ONE = [
  [[4], 6, 1], [[-4], 1.2, 1],
  [[2, 2], 5, 2],
  [[-2, 2], 2, 3], [[2, -2], 1, 3],
  [[1, 1, 1, 1], 3, 4], [[2, 1, 1], 2.5, 4], [[1, 1, 2], 2.5, 4],
  [[1, 2, 1], 2, 5], [[3, 1], 2.5, 5], [[1, 3], 1, 5], [[-1, 1, 1, 1], 1, 5], [[-2, 1, 1], 1, 5], [[-1, 3], 1, 5],
];
const TWO = [
  [[8], 1.5, 1],
  [[6, 2], 1.5, 3],
  [[2, 4, 2], 2, 5], [[-2, 4, 2], 1, 5],
];

export function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(list, level, rnd) {
  const opts = list.filter(c => c[2] <= level).map(c => [c[0], c[1] * (c[2] === level && level > 1 ? 1.8 : 1)]);
  let r = rnd() * opts.reduce((s, c) => s + c[1], 0);
  for (const c of opts) { r -= c[1]; if (r <= 0) return c[0]; }
  return opts[opts.length - 1][0];
}

// Events for one bar: [{s: start in sixteenths from the bar line, d: length, rest}]
export function makeBar(beats, level, seed, bar) {
  const rnd = rng((seed ^ Math.imul(bar + 1, 0x9E3779B1)) >>> 0);
  for (let attempt = 0; attempt < 20; attempt++) {
    const ev = [];
    let b = 0;
    while (b < beats) {
      const two = b % 2 === 0 && beats - b >= 2 && rnd() < 0.22;
      const cell = two ? pick(TWO, level, rnd) : null;
      const cells = cell || pick(ONE, level, rnd);
      let s = b * 4;
      for (const d of cells) { ev.push({ s, d: Math.abs(d), rest: d < 0 }); s += Math.abs(d); }
      b += cell ? 2 : 1;
    }
    const notes = ev.filter(e => !e.rest).length;
    if (notes >= Math.min(beats, 2) && !(ev[0].rest && ev.every(e => e.rest || e.s >= 8))) return ev;
  }
  return Array.from({ length: beats }, (_, i) => ({ s: i * 4, d: 4, rest: false }));
}
