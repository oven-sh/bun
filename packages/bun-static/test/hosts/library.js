// The fast paths of the standard library, around the lengths at which they change.
import assert from "node:assert";
import { timingSafeEqual } from "node:crypto";
import net from "node:net";
import { below, pick, report, text } from "./random.js";

const length = () => pick(0, 1, 7, 15, 16, 24, 31, 95, 128, 255, 600) + below(3);
const some = (wide = !below(4)) =>
  Array.from({ length: length() }, () =>
    pick("a", "a", "B", " ", "0", "-", pick("a", "é", '"', "\n", wide ? pick("š", "古", "😀") : "z")),
  ).join("");
const digest = s => [s.length, [...s].reduce((sum, c) => (Math.imul(sum, 31) + c.codePointAt(0)) | 0, 0)];
const attempt = f => {
  try {
    return f();
  } catch (error) {
    return error.name;
  }
};

function grow() {
  const kept = [],
    holder = { s: "" };
  let s = some(false);
  for (let n = pick(5, 60, 400); n--;) {
    const part = below(200) ? text(pick(3, 30), "x", "yz") : "古";
    const how = below(9);
    if (how < 2) s += part;
    else if (how === 2) s = part + s;
    else if (how === 3) s = `(${s}${part})`;
    else if (how === 4) s += part + n + ",";
    else if (how === 5) holder.s += part + below(2000) + !n;
    else if (how === 6) kept.push(pick(s, holder.s, s.slice(below(3), s.length - below(3))));
    else if (how === 7 && !below(8)) s = kept[below(kept.length + 1)] ?? s;
    else if (s.length < 500) s = s + "|" + s;
  }
  return [s, holder.s, kept.join()].map(digest);
}

function edit(list) {
  const out = [];
  for (let n = pick(5, 400); n--;) {
    const items = Array.from({ length: below(30) ? below(3) : 200 }, () => `${below(5000)}`);
    const how = below(7);
    if (how < 3) Array.prototype.unshift.call(list, ...items);
    else if (how === 3) out.push(Array.prototype.shift.call(list), Array.prototype.pop.call(list));
    else if (how === 4)
      out.push(Array.prototype.splice.call(list, below(40) - 9, below(40) ? below(3) : 150, ...items).join());
    else Array.prototype.push.call(list, ...items);
  }
  return digest(`${out} ${Array.prototype.map.call(list, x => x)} ${Array.prototype.indexOf.call(list, list[9], -20)}`);
}

// prettier-ignore
function choose(x) {
  switch (x) { case 9: return "a"; case 0: return "b"; case 1: case 2: return "c"; case 2.5: return "d"; case -1: return "e"; case 2 ** 32: return "f"; case 7: return "g"; case 8: return "h"; case 1e300: return "i"; }
  switch (x) { case "z": return 0; case "a": return 1; case "": return 2; case "ab": return 3; case "š": return 4; case "古": return 5; case "\0": return 6; case "b": return 7; case "aš": return 8; case "1": return 9; }
}

const PATTERNS = [
  /[^"\n]+\n/g,
  /\w+-\w+/,
  /(?:a|aa|B|Ba| |0|00|-|é|š|古)+?"/,
  /(a)?.{3}$/s,
  /\b[a-z ]*0\b/gi,
  /^ *a|B *$/gm,
  /[É-Š]+/gi,
  /\W\p{Lu}/giu,
  /[\p{L}--[a-f]]+/gv,
  /[\cJ\40-\42]{2}/g,
  /(.*)-(.*)0/y,
  /(\S+) \1/,
];
const TABLE = { a: 1, 古: 2, aa: 3, "aaaaaaaa š": 4 };

for (let round = 0; round < 150; round++) {
  const [s, part, n] = [some(), text(4, "a", "a", " ", "B", "š"), below(40) - 3];
  const x = pick(
    0,
    -0,
    1,
    2.5,
    -1,
    7,
    2 ** 32,
    1e300,
    NaN,
    0.49999999999999994,
    -2.5,
    1023,
    1024,
    2 ** 31,
    n / 7,
    1e21,
    5e-7,
  );
  [
    () => [s.indexOf(part, n), s.lastIndexOf(part), s.lastIndexOf(part, n), s.startsWith(part, n), s.endsWith(part)],
    () => [s.split(part).join("/"), s.split(part, n).length, s.slice(n, n + length())],
    () => [s.toLowerCase(), s.toUpperCase(), part.repeat(length()), part.padStart(n, s)],
    () => [attempt(() => decodeURI(encodeURIComponent(s.slice(n)))), encodeURI(s + "/?#")],
    () =>
      ["hex", "base64", "base64url"].map(how => [
        Buffer.from(s).toString(how),
        `${Buffer.from(Buffer.from(s).toString(how), how)}` === s,
      ]),
    () => [
      TABLE[s[1]],
      TABLE[part],
      TABLE[`${"a".repeat(8)}${part}`],
      TABLE[`古${part}`.slice(1)],
      s[0] === s[2],
      s[0] < s[1],
    ],
    () => [
      x.toString(2 + below(35)),
      x.toExponential(),
      attempt(() => x.toPrecision(n)),
      Math.round(x),
      x % n,
      n % x,
      Math.hypot(x, n, 3),
      Math.asinh(x),
    ],
    () => [
      parseInt(text(13, "1", "0", "9", "f", "x", "0", "7"), pick(undefined, 2, 16, 36, 1)),
      +text(4, "I", "1", "e", " "),
    ],
    () =>
      [x, n, n * 0x7fffffff, below(1e6) * 2 ** 42 + n].map(y => [
        y % 1,
        y % 2,
        y % 3,
        y % 10,
        y % 2147483647,
        y % (2 ** 53 - 1),
        (y | 0) % 7,
        (y >>> 0) % 641,
        (y | 0) % n,
      ]),
    () => [choose(x), choose(part), choose(s[0]), choose(pick(null, true, "1", "\0"))],
    () =>
      PATTERNS.map(re =>
        [
          s.replace(re, "<$1>"),
          s.replace(new RegExp(re.source + (re.flags.includes("v") ? "" : "|[]"), re.flags), "<$1>"),
        ].map(digest),
      ),
    () => [...s.matchAll(/a*/g)].map(m => m.index),
    () =>
      [...s]
        .map((c, at) => ({ c, at }))
        .sort((a, b) => (a.c < b.c ? -1 : +(a.c > b.c)))
        .map(e => e.at),
    () =>
      Uint16Array.from({ length: length() }, (_, i) => i)
        .fill(n, n, length())
        .copyWithin(below(9), n, length())
        .slice(n)
        .join(),
    () => JSON.stringify({ [part]: s, b: { 1: n, b: x, c: 2 } }, [1, "b", part, "b"]),
    () => Object.assign({ n }, { ...TABLE, [part]: x }, pick({ s, n: part }, { n: 1 }, null)),
    () => Date.parse(pick(`March ${n}, 2020 2:30`, `2021-11-07T0${n}:30`, `2020-02-${n}`, `${n} Jan 1960 GMT+3`, part)),
    () =>
      Array.from({ length: 30 }, () =>
        net.isIP(
          text(9, "1:", "fF0:", "1:", ":", "0:2:3:") +
            pick("", ":", "a", "1.2.3.4", "1.02.3.4", "12345", "255.0.0.256"),
        ),
      ),
    () => [
      attempt(() => assert.deepStrictEqual({ a: [x, part] }, { a: [pick(x, 0), part] })),
      attempt(() => timingSafeEqual(Buffer.from(part), Buffer.from("aa"))),
    ],
    () => [...new Intl.Segmenter().segment(s.slice(0, 9) + pick("", "\r\n", "e\u0301"))].map(g => g.segment),
    grow,
    () => edit([]),
    () => round < 10 && edit({ length: 0 }),
  ].forEach((f, at) => report([round, at], f));
}

const queue = new Map();
for (let n = 0; n < 3000; n++)
  below(3)
    ? queue.set(below(500), n)
    : below(300)
      ? queue.delete(below(2) ? queue.keys().next().value : below(500))
      : queue.clear();
report("queue", () => [...queue]);
