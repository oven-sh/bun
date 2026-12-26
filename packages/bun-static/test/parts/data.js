// Built-ins on random data, with lengths around those where the runtime changes its method.
// The arguments are a seed, the number of rounds, and a name whose results are then printed in full.
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";

const [, , given, rounds = 600, shown] = process.argv;
let seed = +given || process.argv.length;
const below = n => (seed = (seed * 48271) % 2147483647) % n;
const pick = list => list[below(list.length)];
const some = (most, make) => Array.from({ length: below(most + 1) }, make);
const mix = (most, parts) => some(most, () => pick(parts)).join("");
const spell = x =>
  Array.isArray(x)
    ? "[" + x.map(spell) + "]"
    : x && typeof x === "object"
      ? "{" + spell(Object.entries(x)) + "}"
      : (typeof x)[0] + (Object.is(x, -0) ? "-0" : String(x));
function check(name, make, f) {
  let hash = 0;
  for (let n = 0, result; n < rounds; n++) {
    const args = make();
    try {
      result = spell(f(...args));
    } catch (error) {
      result = error.name;
    }
    if (name === shown) console.log(escape(spell(args).slice(0, 400)), escape(result));
    for (let at = 0; at < result.length; at++) hash = (Math.imul(hash, 31) + result.charCodeAt(at)) | 0;
  }
  console.log(name, hash);
}

const ODD = [
  ...'"\\\n\t\0\v\x7f\xff\xe9\xa0\u0100\u0122\u015c\u2014\u2026\u3042\u0301\uffffZ@1',
  "\ud83d",
  "\ude00",
  "\u{1f600}",
  "key",
];
function text() {
  const [odd, rarity] = [[pick(ODD), ...some(3, () => pick(ODD))], pick([1, 3, 20, 200])];
  const s = some(below(150) ? pick([3, 18, 40, 110, 700]) : 40000, () =>
    below(rarity) ? pick("abc ") : pick(odd),
  ).join("");
  return below(5) ? s : ("\u3042" + s + '"').slice(1, -1);
}
const partOf = s => s.substr(below(s.length + 1), pick([0, 1, 1, 2, 3, 9, 17, 70])) + (below(4) ? "" : pick(ODD));
const withPart = (s = text()) => [s, partOf(s), pick([undefined, below(s.length + 2)])];
const KEYS = [
  "a",
  "axb",
  "ayb",
  "0",
  "7",
  "-1",
  "4294967294",
  "__proto__",
  "",
  "\u3042",
  'q"',
  "a key of more than twenty-four letters",
];
const simple = () =>
  pick([0, -0, 7, -12, 0.5, 1e21, 2 ** 53, 999999999999999, -1e-7, NaN, null, undefined, true, false]);
const tree = (depth = 3) =>
  pick(
    [
      simple,
      text,
      () => some(4, () => tree(depth - 1)),
      () => Object.fromEntries(some(5, () => [below(9) ? pick(KEYS) : text(), tree(depth - 1)])),
    ].slice(0, depth ? 4 : 2),
  )();

check(
  "stringify",
  () => [tree(), pick([0, 0, 2])],
  (x, gap) => [JSON.stringify(x, null, gap), JSON.stringify(x, (_, v) => v)],
);
check(
  "parse",
  (s = JSON.stringify([tree()], null, below(2)), at = below(s.length)) => [
    pick([
      s,
      s.replaceAll("ayb", pick(["axb", "\\u0061"])),
      s.slice(0, at),
      s.slice(0, at) + pick([...'0e."\\,\n', "\\u3042"]) + s.slice(at),
    ]),
  ],
  s => JSON.parse(s),
);
check("find", withPart, (s, part, at) => [
  s.indexOf(part, at),
  s.includes(part),
  s.lastIndexOf(part, at),
  s.startsWith(part, at),
  s.endsWith(part),
]);
check("find bytes", withPart, (s, part, at, bytes = Buffer.from(s)) => [
  bytes.indexOf(part, at),
  bytes.lastIndexOf(Buffer.from(part), at),
  bytes.includes(10),
]);
const template = () => mix(3, ["x", "\u3042", "$", "$$", "$&", "$1", "$2", "0", "1"]);
check("split", withPart, (s, part, at) => [
  s.split(part, at),
  s.split(part).join(pick(["", "-", "0123456789abcdef"])),
  s.replace(part, template()),
  s.replaceAll(part, template()),
]);
check(
  "letters",
  () => [text()],
  s => [s.toLowerCase(), s.toUpperCase(), s.normalize(pick([undefined, "NFD", "NFKC", "NFKD", "nfc"])), [...s]],
);
const PATTERNS = [
  /key/g,
  /(^|\s)@(\S+)/g,
  /[^"]+"/g,
  /\xff|\u0100a/g,
  /a[\u0100-\u3042]b/g,
  /[^\xff]*\xff/,
  /.Z/gu,
  /(Z)?/g,
  /^c.*$/gm,
  /[\n\t]+|(1)/,
  /[^abc ]{2}/g,
  /\u{1f600}ab|KEY/giu,
  /a/gy,
  /(?<=a)Z\b/g,
  /(?:)/gu,
  /[\0-\xff]+/g,
];
check(
  "patterns",
  (re = pick(PATTERNS)) => [text().slice(0, 4000), below(2) ? re : new RegExp(re.source + "|~~~", re.flags)],
  (s, re) => [s.match(re), s.split(re), s.replace(re, template()), s.search(re), re.lastIndex],
);
check(
  "encodings",
  () => [text(), pick(["hex", "base64", "base64url", "utf16le", "utf8"])],
  (s, encoding) => {
    const coded = Buffer.from(s).toString(encoding);
    const [at, stray] = [below(coded.length + 1), pick(["", "", "    ", "=", "G", "Af", "-"])];
    return [
      coded,
      Buffer.from(coded.slice(0, at) + stray + coded.slice(at), encoding).toString("latin1"),
      createHash("sha1").update(s).digest("hex"),
    ];
  },
);

const somePath = () =>
  pick(["", "/"]) + mix(pick([2, 9]), ["/", "/", ".", "..", "a", "b.c", "\xe9", "a-long-name-of-it"]);
check(
  "join",
  () => some(6, somePath),
  (...paths) => [path.join(...paths), path.resolve("/", ...paths)],
);
check(
  "paths",
  (p = somePath()) => [p, pick(["", p]) + somePath()],
  (p, q) => [
    path.normalize(p),
    path.parse(p),
    path.basename(p),
    path.dirname(p),
    path.isAbsolute(p),
    path.relative("/" + p, "/" + q),
  ],
);
const someHost = () =>
  below(3)
    ? mix(4, ["a", "b", "c.d", ".", "-", "1", "0x", "xn--", "A", "@"])
    : some(5, () => pick([0, 1, 1, 255, 256, "01"])).join(".");
check(
  "URL",
  () => [
    pick(["http://", "https://"]) +
      someHost() +
      pick(["", "", "", ":", ":0", ":80", ":443", ":080", ":65535", ":65536"]) +
      pick(["", "/", "/"]) +
      mix(4, [..."//..aB?#%", "%2e", String.fromCharCode(below(130))]),
  ],
  (s, url = new URL(s)) => [
    url.href,
    url.host,
    url.port,
    url.pathname,
    url.search,
    url.hash,
    url.origin,
    ((url.hash = "x"), url.href),
  ],
);
check(
  "dates",
  () => [(below(2.6e8) - 1e6) * 1e6 + below(1e6)],
  time => new Date(time).toISOString(),
);
check("UUID", Array, () => /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/.test(randomUUID()));

const someKey = () =>
  pick([simple, () => pick(KEYS), () => [...pick(KEYS)].join(""), () => BigInt(below(3)), () => 1n, () => KEYS])();
check(
  "tables",
  () => [some(pick([4, 9, 30]), someKey)],
  keys => {
    const [map, set] = [new Map(keys.map((key, n) => [key, n])), new Set(keys)];
    const begun = pick([map.keys(), map.values(), map.entries(), set.values(), keys.entries()]);
    const steps = some(20, (key = someKey()) => [
      map.get(key),
      set.has(key),
      keys.indexOf(key),
      keys.includes(key),
      below(2) ? map.delete(key) + set.delete(key) : map.set(key, 1).size + set.add(key).size,
      below(9) || begun.next(),
    ]);
    return [
      steps,
      [...new Map(map)],
      Array.from(new Set(set)),
      new Set(map).size,
      [...(below(2) ? begun : new Set(begun))],
      (map.set(2, 2), begun.next()),
    ];
  },
);
check(
  "lists",
  () => [some(8, () => pick([simple(), [1, , [2]], {}, []]))],
  list => [
    delete list[below(9)],
    list.flat(),
    list.splice(...some(2, () => pick([undefined, below(12) - 4]))),
    list,
    Math.max(...some(5, simple)),
    String.fromCharCode(simple() * 9e3),
    Object(null),
  ],
);
