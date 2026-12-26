// The runtime's routines for text, on inputs around the sizes of their vectors. Each line is a digest of many results.

let seed = process.argv.length + 7 * +(process.argv[2] ?? 0);
const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % n;
const pick = list => list[below(list.length)];
const [ASCII, LATIN] = ['aAbZ09 ,,/.%$"\\\n\0~', "aZ ,éÀßÿµ\u0080"];
const ALPHABETS = [ASCII, ASCII, "abcdefghijklmnopqrstuvwxyz,", LATIN, "aZ,яЖΩİǅ日\u2c00", "abcdefgh,\ud83d\ude00Σ"];
function text() {
  const alphabet = pick(ALPHABETS);
  let out = "";
  for (let n = below(below(8) ? 40 : 600); n > 0; n--) out += alphabet.charAt(below(alphabet.length));
  // What is behind a view is not zero, and a wide one may have nothing but Latin-1.
  return below(4) ? out : (out + pick([",,,,", "\ude00,", '"1'])).slice(0, out.length);
}
function pieces(list, most) {
  let out = "";
  for (let n = below(most); n > 0; n--) out += pick(list);
  return out;
}
const number = () =>
  pick([1, -1]) *
  (below(9)
    ? (below(10 ** below(8)) * 10 ** below(10) + below(3) * below(1000)) / pick([1, 1, 2, 8, 3, 10, 100, 1e3, 1e6, 1e7])
    : pick([0, NaN, Infinity, 1e14, 1e14 - 1, 1e8 - 1e-6, 1e8 - 1e-7, 1e-6, 5e-324, 1.005, 0.5 - 2 ** -54, 2 ** 53]));
function digest(name, make) {
  let hash = 0;
  for (let round = 0; round < 3000; round++) {
    let result = "";
    try {
      result = make();
    } catch (error) {
      result = error.name;
    }
    if (process.argv[3] === name) console.log(JSON.stringify(result));
    for (let n = 0; n <= result.length; n++) hash = (Math.imul(hash, 31) + (result.charCodeAt(n) | 0)) | 0;
  }
  console.log(name, hash);
}

digest("sums", () => {
  const [a, b, c] = [text(), text(), text()];
  return [a + b, a + b + c, a.slice(0, below(20)) + b.slice(0, below(20)) + below(99) + c.slice(0, 3)].join();
});
digest("appends", () => {
  const [s, kept] = [text(), []];
  let out = "";
  for (let n = 0; n < s.length; n++) {
    out += s.charAt(n);
    if (!below(20)) out += "<" + s.slice(n, n + below(30)) + ">";
    if (!below(40) && out.length < 300) out += out;
    if (!below(40) && out.length < 300) out += "-" + out;
    if (!below(60)) kept.push(out);
  }
  return kept.join() + out;
});
digest("slices", () => text().slice(below(20), below(50)) + text().substr(below(60) - 30, below(40) - 5));
digest("split", () =>
  text()
    .split(pick([",", ",", "a", "\0", "é", "я", ",,", ""]))
    .join("|"),
);
digest("order", () => {
  const start = text();
  const [a, b] = [start + text().slice(0, below(3)), start + text().slice(0, below(3))];
  return "" + (a < b) + (a > b);
});
digest("padding", () => {
  const [s, filler] = [text(), text().slice(0, below(4))];
  return (
    s.padStart(below(300), filler) + s.padEnd(below(40) - 2.5) + s.at(below(60) - 30.5) + filler.repeat(below(9) - 1.5)
  );
});
digest(
  "numerals",
  () => number() + " " + number().toFixed(below(16)) + " " + number().toString(pick([2, 10, 16, 16, 36.5])),
);
digest(
  "integers",
  () => "" + parseInt(pieces(["0", "1", "9", "f", "x", "-", " "], 14), pick([0, 2, 10, 16, 37, -1, NaN])),
);
digest("decimals", () => {
  const s = pieces(["0", "1", "375", "99999", ".", "-", "e", "px", " "], 7);
  return [Number(s), parseFloat(s), 1 / parseFloat(s)].join();
});
digest("keys", () => {
  const key = () =>
    '"' + pick(["", "a", "ab", 'a\\"', "a\\\\", "\\u0061", "abcdefghijklmnop", "abcdefghijklmnopq", "aя"]) + '":1';
  return JSON.stringify(JSON.parse(("{" + key() + "," + key() + "}").slice(0, below(3) ? 99 : below(30))));
});
digest("case", () => text().toUpperCase() + text().toLowerCase() + String.fromCharCode(below(0x800)).toUpperCase());
digest("utf8", () => {
  const s = text();
  return s.isWellFormed() + " " + Buffer.byteLength(s.toWellFormed()) + Buffer.from(s).toString("hex");
});
digest("base64", () => {
  const s = Buffer.from(text()).toString(pick(["base64", "base64url"]));
  const at = below(s.length + 1);
  return Buffer.from(s.slice(0, at) + pick(["", "", " ", "@", "[", "{", ":"]) + s.slice(at), "base64").toString("hex");
});
digest("atob", () => atob(Buffer.from(text()).toString(pick(["base64", "base64url"]))));
digest("encodeURI", () => (below(2) ? encodeURI(text()) : encodeURIComponent(text())));
const ESCAPES = "%41 %2f %25 %00 %c3%a9 %E6%97%A5 %F0%9F%98%80 abcdefghijklmnopq é я".split(" ");
const BAD_ESCAPES = "% %4 %4g %80 %c0%80 %c3 %c3xa9 %e0%80%80 %ed%a0%80 %f4%90%80%80 %ff %\u0134\u0131".split(" ");
digest("decodeURI", () => {
  const s = pieces(ESCAPES, 9) + (below(4) ? "" : pick(BAD_ESCAPES)) + pieces(ESCAPES, 3);
  return below(2) ? decodeURI(s) : decodeURIComponent(s);
});
digest("long URIs", () => {
  if (below(20)) return "";
  const long = () => pieces(ESCAPES, 4).repeat(pick([1, 40, 2000]));
  return decodeURI(long() + long() + (below(9) ? "" : pick(BAD_ESCAPES)) + long());
});
digest("long templates", () =>
  text()
    .replace(/(.)([^]*)(.)/, text() + pick(["$2", "$&", "$$$3"]))
    .replace(/,/, "$'$\x60"),
);
const PATTERNS = [
  /,/g,
  /(a)|(Z)/g,
  /(.)(,)?(.)/,
  /^.|.$/g,
  /b*/g,
  /\w/gy,
  /[^]*/,
  /(?<x>a)/g,
  /(a)()()()()()()()()(.)/g,
];
const template = () => pieces(["$", "$", "&", "\x60", "'", "0", "1", "2", "<x>", "я", "-"], 6);
digest("templates", () => text().slice(0, 300).replace(pick(PATTERNS), template()));
digest("replaceAll", () =>
  text()
    .slice(0, 99)
    .replaceAll(pick([",", "", "a,"]), template())
    .replace("Z", text()),
);
digest("replacers", () =>
  text().replace(pick(PATTERNS), (match, a) => {
    if (!below(200)) throw new RangeError();
    return below(4) ? "[" + a + "]" : JSON.stringify([match, text().replace(/[a,]/g, c => c + c)]);
  }),
);
digest("long results", () => {
  if (below(50)) return "";
  const long = () => text().repeat(pick([1, 1, 100, 2000]));
  const s = [long(), long(), long()].join("#");
  return s.replaceAll("#", () => long().replace(/,/g, ";;")) + s.replace(/a/g, "<$&>");
});
digest("long JSON strings", () => {
  const plain = () => pick(["a", " ", "!", "#", "ÿ", "\u0122", "\u805c"]).repeat(below(200));
  return JSON.parse(
    `["${plain()}${pick(["", '","', "\\n", "\0", "\x1f", "\x1d", "\\"])}${plain()}${below(9) ? '"]' : ""}`,
  ).join();
});
const LEAVES = 'true false null -0 0.10 1E+2 1e-400 123456789012345 9007199254740993 "\\u00e9\\/" "\\ud83d"'.split(" ");
function json(depth) {
  const kind = below(depth < 3 ? 5 : 3);
  const space = pick(["", "", " ", "\r\n\t"]);
  if (kind < 3) return space + (kind ? JSON.stringify(kind < 2 ? text() : number()) : pick(LEAVES)) + space;
  const members = [];
  for (let n = below(4); n > 0; n--)
    members.push((kind < 4 ? "" : JSON.stringify("k" + text().slice(0, 17)) + space + ":") + json(depth + 1));
  return (kind < 4 ? "[" : "{") + space + members.join("," + space) + (kind < 4 ? "]" : "}") + space;
}
digest("json", () => JSON.stringify(JSON.parse(json(0)), null, pick(["", " ", "       ", "я"])));
digest("bad json", () => {
  const s = json(1);
  const at = below(s.length + 1);
  return JSON.stringify(
    JSON.parse(s.slice(0, at) + (below(4) ? '"\\,:[]{}0-.eu\0'.charAt(below(16)) + s.slice(at + below(2)) : "")),
  );
});
const path = require("node:path");
const somePath = () =>
  pieces(["/", "/", ".", "..", "a", "a-rather-long-name", below(9) ? "é" : "я"], below(50) ? 9 : 500);
digest("paths", () => {
  const [a, b] = [somePath(), somePath()];
  return [path.normalize(a), path.join(a, b), path.resolve("/", a, b), path.relative("/" + a, "/" + b)].join();
});
digest("dates", () => {
  const date = new Date(number());
  return [
    date.setUTCMonth(below(40) - 9),
    date.setDate(below(70) - 9.5),
    date.setUTCFullYear(below(3000)),
    date.setHours(below(99)),
    date.getDate(),
    date.getUTCMonth(),
    date.getFullYear(),
  ].join();
});
