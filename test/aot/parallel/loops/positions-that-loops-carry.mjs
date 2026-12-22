// A loop carries positions in typed arrays, the distance of shifts and elements that may lie outside, all of them out of fields that may hold anything.
const odd = [0, 3, -1, 0.5, 2147483646, 2147483648, 4294967295, "4", "x", undefined, null, true, NaN];
const bytes = new Uint8Array(64).map((_, i) => (i * 7) % 11);
const links = new Uint16Array(64).map((_, i) => (i * 5 + 3) % 64);
class Matcher {
  constructor(start, best) {
    this.window = bytes;
    this.start = start;
    this.best = best;
    this.sane = true;
  }
}
class Reader {
  constructor() {
    this.window = bytes;
    this.mode = 0;
    this.sane = false;
  }
}
function longest(s, at, turns) {
  let scan = s.start;
  let best = s.best;
  const end = s.start + 9;
  const win = s.window;
  let last = win[scan + best];
  let found = 0;
  do {
    let match = at;
    if (win[match + best] !== last || win[match] !== win[scan]) continue;
    scan += 1;
    match++;
    do {
      found++;
    } while (win[++scan] === win[++match] && scan < end);
    const length = 9 - (end - scan);
    scan = end - 9;
    if (length > best) {
      best = length;
      last = win[scan + best];
    }
  } while ((at = links[at & 63]) > 2 && --turns !== 0);
  return [scan, best, last, found].map(String).join();
}
function unpack(strm, state, hold, bits, limit) {
  let from = strm.from;
  let to = strm.to;
  const out = new Uint8Array(40);
  let turns = 0;
  do {
    if (bits < 15) {
      hold += bytes[from++] << bits;
      bits += 8;
    }
    let here = links[hold & 63];
    for (;;) {
      const size = here & 7;
      hold >>>= size;
      bits -= size;
      if (here & 8) {
        here = links[(here >>> 2) + (hold & 3)];
        if (state.sane && turns > 30) return "left " + from;
        continue;
      }
      out[to++] = here;
      break;
    }
    if (state.sane && here === 1) state.mode = turns;
  } while (from < limit && ++turns < 60);
  return [from, to, hold, bits, turns, out.join("")].map(String).join();
}
const told = [];
for (const start of odd) {
  for (const best of odd) {
    told.push(longest(new Matcher(start, best), 9, 50));
    told.push(unpack({ from: start, to: 0 }, new Reader(), 5, best, 50));
    told.push(unpack({ from: 0, to: start }, new Matcher(0, 0), 5, best, 50));
  }
}
for (let turn = 0; turn < 300; turn++) {
  told.push(longest(new Matcher(turn % 40, 2), turn % 50, 40));
  told.push(
    unpack({ from: turn % 30, to: turn % 5 }, turn & 1 ? new Reader() : new Matcher(1, 1), turn, turn % 20, 60),
  );
}
let sum = 0;
for (const text of told) for (let i = 0; i < text.length; i++) sum = (Math.imul(sum, 31) + text.charCodeAt(i)) | 0;
console.log(told.length, sum, told[0], told[1], told[2], told[400]);
for (let i = 0; i < told.length; i += 13) console.log(told[i]);
