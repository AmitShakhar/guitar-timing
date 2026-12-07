// "My own rhythm": music the player writes in a step editor, turned into the same bar events the
// rhythm-reading generator makes ({s: start in sixteenths, d: length, rest}), so the sheet, the grid,
// the scoring and saved takes all work on it unchanged.
//
// A pattern is one string per bar, one character per sixteenth:
//   'x' a note starts here   '.' silence starts here   '-' whatever came before keeps going
// The first sixteenth of a bar is never '-' (no ties across bar lines).

export const STEPS = 4; // sixteenths per beat

export const blankBar = beats => '.' + '-'.repeat(beats * STEPS - 1);
export const quarters = beats => 'x---'.repeat(beats);

// Make every bar exactly beats*4 long, padding with silence; always at least one bar.
export function fitPattern(p, beats) {
  const n = beats * STEPS;
  const bars = (Array.isArray(p) && p.length ? p : [quarters(beats)]).map(s => {
    s = String(s).replace(/[^x.\-]/g, '.').slice(0, n);
    if (s.length < n) s += '.' + '-'.repeat(n - s.length - 1);
    return s[0] === '-' ? '.' + s.slice(1) : s;
  });
  return bars;
}

// Note lengths the sheet can draw without ties (sixteenths): half, dotted quarter, quarter, dotted eighth, eighth, sixteenth.
const NICE = [8, 6, 4, 3, 2, 1];

function rests(out, s, e) { // silence from s to e, in rests that start and end on beat divisions
  while (s < e) {
    let d;
    if (s % STEPS === 0 && e - s >= STEPS) d = s % (2 * STEPS) === 0 && e - s >= 2 * STEPS ? 2 * STEPS : STEPS;
    else { const nb = Math.min(e, (Math.floor(s / STEPS) + 1) * STEPS); d = s % 2 === 0 && nb - s >= 2 ? 2 : 1; }
    out.push({ s, d, rest: true }); s += d;
  }
}

export function barEvents(str) {
  const n = str.length, out = [];
  let i = 0;
  while (i < n) {
    let j = i + 1;
    if (str[i] === 'x') while (j < n && str[j] === '-') j++;
    else while (j < n && str[j] !== 'x') j++; // back-to-back silences make one silence
    if (str[i] === 'x') {
      let room = j - i;
      if (room < STEPS) room = Math.min(room, STEPS - (i % STEPS)); // short notes stay inside their beat, so they beam
      const d = NICE.find(v => v <= room) || 1;
      out.push({ s: i, d, rest: false });
      rests(out, i + d, j);
    } else rests(out, i, j);
    i = j;
  }
  return out;
}

export const patternEvents = p => p.map(barEvents);
export const hasNotes = p => p.some(s => s.includes('x'));

// What each cell shows: a note start, a held note, a silence start, or nothing (held silence).
export function cellKinds(str) {
  const k = []; let cur = '.';
  for (let i = 0; i < str.length; i++) {
    const c = i === 0 && str[i] === '-' ? '.' : str[i];
    if (c === 'x') { cur = 'x'; k.push('note'); }
    else if (c === '.') { cur = '.'; k.push('rest'); }
    else k.push(cur === 'x' ? 'hold' : 'gap');
  }
  return k;
}

// Click cycle for one cell: empty -> note -> silence -> empty (the first cell of a bar is note <-> silence).
export function cycle(str, i) {
  const c = str[i];
  const next = i === 0 ? (c === 'x' ? '.' : 'x') : c === '-' ? 'x' : c === 'x' ? '.' : '-';
  return str.slice(0, i) + next + str.slice(i + 1);
}
