// JSON that is read from bytes, the strings that its records share, and searches and views of a Buffer.
import { readFileSync } from "node:fs";

let seed = +(process.env.SEED ?? 1);
const random = n => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) * n);
const pick = list => list[random(list.length)];
const times = (count, make) => Array.from({ length: count }, (_, n) => make(n));
const digest = x => Bun.hash(JSON.stringify(x)).toString(36);
function attempt(f) {
  try {
    return f();
  } catch (error) {
    return error.name;
  }
}

const SHORT = [...'\\\\\\"/bfnrt'].map(letter => "\\" + letter);
const LONG = [
  "\\u0041",
  "\\u00e9",
  "\\u20ac",
  "\\ud83d",
  "\\ud83d\\ude00",
  "\\u0000",
  "é",
  "€",
  "😀",
  "\x7f",
  "\ufeff",
];
const WRONG = ["\\x", "\\u12", "\\é", "\\î", "\\", '"', "\t", "\0", "\x1f", "\n"];
function literal() {
  const [gap, pieces] = [pick([1, 3, 40, 200]), pick([SHORT, SHORT, ["\\\\"], [""], [...SHORT, pick(LONG)], LONG])];
  const all = times(pick([0, 1, 2, 9, 90]), () => pick(["n", "u", " "]).repeat(random(gap)) + pick(pieces));
  if (!random(40)) all[random(all.length)] = pick(WRONG);
  return '"' + all.join("") + '"';
}
function value(depth) {
  const kind = random(depth ? 7 : 4);
  if (kind < 4)
    return kind ? literal() : pick(["0", "-0", "1.5e3", "123456789012345678901234567890.5", "null", "true"]);
  const key = () => pick(['"a"', '"é"', '"7"', '"__proto__"', '"a key that is longer than the others are"', literal()]);
  return kind === 4
    ? "[" + times(random(4), () => value(depth - 1)) + "]"
    : "{" + times(random(4), () => key() + ":" + value(depth - 1)) + "}";
}
for (let round = 0; round < 60; round++) {
  const results = times(50, () => {
    const lines = times(1 + random(3), () => value(2));
    const bytes = Buffer.from(lines.join(pick(["\n", "\r\n", " \n\n"])) + pick(["", "\n"]));
    let end = random(6) ? bytes.length : random(bytes.length);
    // What is not UTF-8 is left to the engine.
    if (process.env.ENGINE_AT && !random(4)) bytes[random(bytes.length)] = pick([0x80, 0xc0, 0xe9, 0xed, 0xff]);
    else while (bytes[end] >> 6 === 2) end++;
    const { values, done, error } = Bun.JSONL.parseChunk(bytes, 0, end);
    // Nothing is a view of them.
    bytes.fill(0);
    return [values, done, !error, lines.map(line => attempt(() => JSON.parse(line)))];
  });
  Bun.gc(!random(3));
  console.log(round, digest(results));
}

// They differ in one place only, and some of them die in between.
for (const letter of ["a", "é", "€", "\n"])
  for (const length of [2, 3, 7, 8, 24, 25, 70, 1500, 9000]) {
    const texts = times(
      30,
      (_, at = random(length)) => letter.repeat(at) + pick(["b", "\u0162"]) + letter.repeat(length - at - 1),
    );
    const read = text => (random(2) ? JSON.parse(text) : Bun.JSONL.parse(Buffer.from(text))[0]);
    const kept = [0, 1, 2].flatMap(
      () => (Bun.gc(true), texts.map(text => [text, read(JSON.stringify(text))]).filter(() => !random(4))),
    );
    times(100, n => JSON.parse('"' + String(n % 10).repeat(length) + '"'));
    console.log(
      length,
      kept.every(([a, b]) => a === b && new Set([a]).has(b)),
    );
  }
// Having been read does not keep them.
const peak = () => /VmHWM:\s+(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] >> 10;
const before = peak();
for (let n = 0; n < 1000; n++) if (JSON.parse('"' + n + "x".repeat(2 ** 18) + '"') && n % 20 === 0) Bun.gc(true);
console.log(peak() - before < 100);

const POSITIONS = [undefined, 0, -0, 1, 2.9, 0.5, 7, 39, 40, 41, -1, -5, -99, 2 ** 31, 2 ** 53, Infinity, NaN];
for (let round = 0; round < 40; round++) {
  const whole = Buffer.alloc(60).map(() => pick([97, 97, 98, 0, 0xc3, 0xa9]));
  const bytes = whole.subarray(10).subarray(0, 40);
  const needles = [97, 98 + 256, -61, 0, 98.5, NaN, "a", "ab", "aab", "é", "\0a", "", bytes.slice(3, 6), bytes, whole];
  const found = needles.map(needle =>
    POSITIONS.filter(
      at => at === undefined || (at >= 0 && needle !== "" && needle !== "é") || Number.isInteger(at),
    ).map(at => [bytes.indexOf(needle, at), bytes.lastIndexOf(needle, at), bytes.includes(needle, at)]),
  );
  const views = POSITIONS.map(from => (random(2) ? bytes.subarray(from, pick(POSITIONS)) : bytes.slice(from)));
  views.forEach((view, n) => Object.assign(view, { a: n, b: [n], c: { n } }));
  whole.reverse();
  Bun.gc(true);
  console.log(digest(found), digest(views.map(v => [v, v.byteOffset, v.buffer === whole.buffer, v.b, v.c])));
  whole.buffer.transfer();
  console.log(
    views.some(v => v.length || v[0] !== undefined),
    attempt(() => bytes.subarray(1).length),
  );
}
