// What independent random choices hardly ever bring together.

import { below, flatText, length, pick, times } from "./data.js";
import { collect, see } from "./world.js";

/** These take the most room when they are written. */
const UNITS = ["\0", "\0", "\x1f", '"', "\xff", "\ud800", "漢", "a"];
const NUMBERS = [-1.2345678901234567e-6, -1.2345678901234567e-300, -(2 ** 53 - 1), -123456789012345680000, NaN];
const GAPS = [undefined, 1, 2, 4, 9, 10, 10, 11, "\t", " ".repeat(10), "漢".repeat(11)];
// prettier-ignore
const WRITERS = [
  ...times(6, () => (x, gap) => JSON.stringify(x, null, gap)), (x, gap) => JSON.stringify(x, (_, y) => y, gap), (x, gap) => Buffer.from(JSON.stringify(x, null, gap) + "\n"), (x, gap) => JSON.stringify([JSON.stringify(x, null, gap)]),
  (x, gap) => JSON.stringify(JSON.parse(JSON.stringify(x, null, gap))), x => JSON.stringify(JSON.parse(JSON.stringify(x), (_, y) => y)), (x, gap) => [x, x].join(gap), x => [x].flat(Infinity).length,
];

/** Room is reserved for a worst case. So the depth, the indentation, the keys and the values are all at theirs at once. */
export function writeWorst() {
  const [unit, size] = [pick(UNITS), pick([0, 16, 96, 96, length(130), length(1100)])];
  const text = () => unit.repeat(below(4) ? size : length(130));
  const leaf = pick([text, text, () => pick(NUMBERS), () => pick([[], {}, false, undefined, text()])]);
  const [list, record] = [
    items => items,
    items => Object.fromEntries(items.map((x, n) => [text().slice(1) + String.fromCharCode(n & 31), x])),
  ];
  const [wrap, company] = [pick([list, record, items => pick([list, record])(items)]), pick([1, 9, 999])];
  let x = wrap(times(length(70), leaf));
  for (let depth = pick([length(9), length(70), length(300), length(700), 497 + below(7)]); depth--;)
    x = wrap(below(company) ? [x] : below(2) ? [x, leaf()] : [leaf(), x]);
  // What comes first decides where the rest meets the end of a buffer.
  see(pick(WRITERS)(below(2) ? x : [Array(length(20000)).fill(0), x], pick(GAPS)));
}

// prettier-ignore
const SUMS = [
  (a, b) => a + b, (a, b) => a + b, (a, b) => b + a, (a, b, c) => a + b + c, (a, b, c) => a + (b + c), (a, b, c) => `${a}${b}${c}`, (a, b, c) => `${a}${c}${b}`, (a, b, c) => `${b}${a}${c}`, (a, b, c) => `${b}${c}${a}`, (a, b, c, d) => `${a}${b}${c}${d}`,
  (a, b, c, d) => `${b}${a}${c}${d}`, (a, b, c) => a.concat(b, c), (a, b, c) => [a, b].join(c), (a, b, c, d) => [b, a, c, d].join(""), (a, b, c) => ((a += b), (a += c), a), (a, b, c) => ((a += `${b}${c}`), a),
  (a, b, c) => a.padEnd(a.length + c.length, b), (a, b, c) => a.padStart(a.length + c.length, b), (a, b, c) => a.replace(b, () => a + c), (a, b, c) => `${a}${{ toString: () => c + b }}${b}`, (a, b, c) => JSON.stringify([a, b]) + c,
];
const flattened = s => (/^\n\n/.test(s), s);

/** All operands are parts of one buffer, with room at either end, so that working on one of them may change it under the others. */
export function addRelatives() {
  const bits = times(2, () => flatText(1 + length(pick([1, 12, 300]))));
  let whole = flatText(100 + length(pick([600, 3000, 3000, 9000, 40000])));
  const all = [];
  for (let rounds = 1 + below(4); rounds--;) {
    for (let n = below(7), side = below(3), isRead = below(4); n--; isRead && flattened(whole))
      whole = (side < 2 ? side : below(2)) ? pick(bits) + whole : whole + pick(bits);
    const size = () => 1 + length(whole.length >> pick([0, 2, 2, 3]));
    const cuts = [() => whole.slice(0, size()), () => whole.slice(-size()), () => whole.substr(size(), size())];
    const parts = times(1 + below(2), () => cuts[below(5) >> 1]());
    const part = () => pick(below(2) ? parts : bits);
    all.push(whole, ...parts);
    for (let n = 2 + below(4); n--;) {
      const sum = pick(SUMS)(below(5) ? whole : pick(all), part(), part(), part());
      all.push(below(3) ? sum : flattened(sum));
      if (!below(6)) parts.push(sum.slice(whole.length - below(2) * size()));
    }
    if (!below(3) && all.at(-1).length < 5e4) whole = all.at(-1);
    if (!below(200)) collect();
  }
  see(below(2) ? all : all.reverse());
}
