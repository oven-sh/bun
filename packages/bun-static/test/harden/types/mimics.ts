// Cases for whatever walks memory: numbers and characters that are a copy of real cells, read from the heap of the process itself.
// They are held in any place and at any alignment, while those cells are revoked, unpacked, moved or freed. No bit may change.

import { choose, formsOf, type Random } from "./program";

/** As in layout.h. */
const [HEAP, REACH] = [0x4d000000, 256 << 20];
/** The cells of the build and those of a run each come after a gap, which is read-only. */
const GAPS = '...(text§("/proc/self/maps", "latin1").match(/-[4-7]....... r--/g) ?? []).map(s => -parseInt(s, 16))';
/** inspector.h may put them at one of the others. */
const STARTS = [GAPS, 0x74610000, 0x7ffe0000, 0xa0000000];
/** Each has the number "mark", by which it is found. */
const CELLS = formsOf(
  `new Real§(mark) ¦ new Real§(mark) ¦ new Real§(mark) ¦ new Heir§(mark) ¦ ({ k§: "s" + k, mark }) ¦ [[k], mark] ¦ new Map([[{}, mark]]) ¦ [Symbol(), new WeakRef(Real§), mark]`,
);
const EVENTS =
  formsOf(`Object.setPrototypeOf(Real§.prototype, {}) ¦ Object.setPrototypeOf(Real§.prototype, null), Bun.gc(true) ¦ Real§.prototype["m" + none] = () => 2
  Bun.gc(true) ¦ real§.length = 1, Bun.gc(true), Bun.gc(true) ¦ real§.forEach(o => «o.mark = "s"|delete o.mark|Object.freeze(o)»), Bun.gc(true)`);
/** How ALL are put into "h", and how number k is read. */
const PLACES =
  formsOf(`[ALL] ~ h[k] ¦ [ALL] ~ h[k] ¦ [ALL].slice() ~ h[k] ¦ far.hide([ALL]) ~ h[k] ¦ ((...r) => r)(ALL) ~ h[k] ¦ k => [ALL][k] ~ h(k) ¦ 0 ~ [ALL][k] ¦ { ALL } ~ h["x" + k] ¦ far.hide({ ALL }) ~ h["x" + k]
  new Map([ALL].entries()) ~ h.get(k) ¦ (function* (ALL) { yield* [ALL]; })(ALL) ~ h.next().value ¦ ((ALL, k) => [ALL][k]).bind(0, ALL) ~ h(k) ¦ «Float64Array|Array».of(ALL) ~ h[k]`);
const TEXTS = formsOf(
  `s ¦ s + s ¦ s + "!" ¦ far.hide(s + s) ¦ s.repeat(«3|40|3000») ¦ [s, s].join("") ¦ Object.keys({ [s]: 1 })[0]`,
);

export function mimic(random: Random): string {
  const { pick, below } = random;
  const names = Array.from({ length: 8 }, (_, n) => "x" + n);
  const places = Array.from({ length: 3 }, (_, n) =>
    pick(PLACES)
      .replaceAll("ALL", names.join(", "))
      .replace(/\bh\b/, "h" + n)
      .split(" ~ "),
  );
  // The copy that the others are compared with is inverted. A number is held with 1 added to its upper half, unless it is packed.
  return choose(
    random,
    `import { openSync as open§, readSync as read§, readFileSync as text§, closeSync as close§ } from "node:fs";
class Real§ { constructor(mark) { «|this.a = [1];» this.mark = mark; } m() { return 1; } } class Heir§ extends Real§ {}
let real§, copy§; const word§ = k => ~copy§[(k + ${below(2)}) % 16], pair§ = new Int32Array(2), double§ = new Float64Array(pair§.buffer);
function number§(k) { «pair§[0] = word§(2 * k), pair§[1] = word§(2 * k + 1) - 1|pair§[0] = word§(2 * k), pair§[1] = word§(2 * k + 1) - 1|pair§[0] = word§(2 * k), pair§[1] = word§(2 * k + 1)|return word§(k + 7)»; return double§[0]; }
const unit§ = k => «word§(k >> 2) >> 8 * k & 255|word§(k >> 1) >> 16 * k & 65535»;
function find§(mark) {
  const fd = open§("/proc/self/mem", "r"), words = new Int32Array(1 << 16), [low, high] = (double§[0] = mark, pair§);
  for (let from = 0, skip = 20, starts = [${STARTS}]; from < ${REACH}; from += words.byteLength) for (const start of starts) {
    read§(fd, words, 0, words.byteLength, start + from);
    for (let at = 14; (at = words.indexOf(low, at + 1)) > 0; ) if (words[at + 1] - high >>> 1 === 0 && !skip--) return close§(fd), words.slice(at - 13, at + 3).map(x => ~x);
  }
  throw out += "the fuzzer has found no cell";
}
function hold§(s, ${names}) {
  const text = ${pick(TEXTS)}, ${places.map(([made], n) => `h${n} = ${made}`)};
  if (late) ${pick(EVENTS)};
  let wrong = 0;
  for (let k = 0; k < 8; k++) wrong += ${places.map(([, read]) => `!same§(${read}, number§(k))`).join(" + ")};
  for (let k = 0; k < 64; k++) wrong += 100 * (text.charCodeAt(k) !== unit§(k));
  return wrong;
}
const same§ = (a, b) => a === b || a !== a && b !== b;
function run§(n) {
  const mark = Math.sqrt(${below(1e6)}.3 + n);
  real§ = far.hide(Array.from({ length: late ? 64 : 1 }, (_, k) => ${pick(CELLS)}));
  copy§ = late && n === 1 && process.argv[1].includes("$bunfs") ? find§(mark) : copy§ ?? Int32Array.from({ length: 16 }, (_, k) => ~(${HEAP} + 77 * k));
  see§(hold§(String.fromCharCode(...Array.from({ length: 64 }, (_, k) => unit§(k))), ${names.map((_, n) => `number§(${n})`)})), see§(real§[0].m?.());
}`,
  );
}
