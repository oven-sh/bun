let seed = process.argv.length;
const random = n => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % n;
let digest = 0;
function note(value) {
  const text = String(value);
  for (let i = 0; i < text.length; i++) digest = (Math.imul(digest, 31) + text.charCodeAt(i)) | 0;
}
function section(name, count, body) {
  for (let i = 0; i < count; i++) body(i);
  console.log(name, digest);
}

const WORDS = ["0000000000000000", "ffffffffffffffff", "8000000000000000", "7fffffffffffffff", "0000000000000001"];
function big(most) {
  let text = "0x" + random(3);
  for (let n = random(most); n--;)
    text +=
      WORDS[random(8)] ??
      random(1 << 24)
        .toString(16)
        .padEnd(16, "9e37");
  return (random(2) ? BigInt(text) : -BigInt(text)) >> BigInt(random(2) * random(64));
}
section("BigInts", 6000, i => {
  const [a, b, by] = [big(i % 20 ? 5 : 300), big(i % 20 ? 4 : 300), BigInt(random(140) - 70)];
  for (const x of [
    a + b,
    a - b,
    a * b,
    a & b,
    a | b,
    a ^ b,
    a << by,
    a >> by,
    b && a / b,
    b && a % b,
    b && (a * b) / b,
  ])
    note(x.toString(16));
  note(a.toString(2 + random(35)) + (BigInt(`${b}`) === b));
});

const map = new Map();
section("a map", 20000, i => note(random(2) ? map.delete(random(300)) : map.set(random(300), i).get(random(300))));
section("the same key over and over", 3000, i => note(map.delete(7) + map.set(7, i).size));

let [text, kept] = ["", ""];
section("text that shares a buffer", 4000, i => {
  if (!random(9)) kept = text + i;
  note((text + "tried").length);
  text = (random(5) ? text : text.slice(0, -2)) + (i === 3000 ? "古" : i);
  note(kept.slice(-9) + text.slice(-9) + (kept < text) + (text + "b" < text + "古"));
});

const PATTERNS = [
  /abc/g,
  /ab?c\d/gi,
  /a{2}b|bca|^cab/gm,
  /(?:ab)+c$/gm,
  /\ba*(?=b)bc./g,
  /(?<=c)[ab]é1/gu,
  /(a)\1bc|cccc/g,
  /abc/gy,
];
section("patterns", 3000, () => {
  const s = Array.from({ length: random(70) }, () => "aaabbbccc1éA \n"[random(14)]).join("");
  for (const pattern of PATTERNS) note(s.replace(pattern, "<$&>"));
});

function kindOf(name) {
  // prettier-ignore
  switch (name) {
    case "k0": return 0; case "k1": return 1; case "k2": return 2; case "k3": return 3; case "k4": return 4; case "k5": return 5;
    case "k6": return 6; case "k7": return 7; case "": return 8; case "k古": return 9; case "k1": return 10; case "k10": return 11;
  }
}
section("a switch on text", 100, i => note(kindOf(i < 90 ? "k" + (i % 12 || "古") : i < 95 ? text.slice(i, i) : i)));

const pick = list => list[random(list.length)];
const several = (most, make) => Array.from({ length: 1 + random(most) }, make);
const ATOMS = ["a", "b", "c", "A", "1", " ", "古", ".", "[ab]", "[^a]", "\\w", "\\d"];
function term(depth) {
  const kind = random(14);
  if (kind === 0) return pick(["^", "$", "\\b"]);
  if (kind === 1 && depth) return pick(["(?=", "(?!", "(?<=", "(?<!"]) + either(0) + ")";
  if (kind < 4 && depth) return pick(["(", "(?:"]) + either(0) + pick([")", ")?", "){2}"]);
  return pick(ATOMS) + pick(["", "", "", "?", "{2}", depth ? "+" : "", depth ? "*" : "", "{1,3}?"]);
}
const either = depth => several(random(3) ? 1 : 3, () => several(4, () => term(depth)).join("")).join("|");
section("patterns that are made at run time, on long texts", 1500, i => {
  const words = () => several(40, () => several(4, () => pick(["a", "b", "A", "c", "1", "a", "."])).join(""));
  const pattern = new RegExp(i % 4 ? either(1) : "(" + words().join("|") + ")[ 1]", pick(["g", "gi", "gm", "gu"]));
  const letters = i % 5 ? "aabbcA1 \n" : "aabbcA1 \n古";
  const s = several(5, () => "-a-\n".repeat(random(150)) + several(20, () => letters[random(letters.length)]).join(""));
  note(s.join("").replace(pattern, "<$&$1>"));
});
section("long texts", 300, i => {
  const s = several(200, () => pick(["aa", "Bb", "b", i % 2 ? "古→" : "-", random(30) ? "" : i % 3 ? ";" : "É"])).join(
    "",
  );
  note([/^(.*);a/.exec(s)?.[1], s.toUpperCase(), s.toLowerCase(), s.lastIndexOf(";"), s.lastIndexOf(";a", i)]);
  note([s.split(/(B)/, i % 7), s.split("", i % 5), parseFloat(i + pick(["e2", ".5", "e", " 1"]) + s), +(i + s)]);
});

section("copies and searches of numbers", 300, i => {
  const list = several(60, () => random(10 ** (1 + random(7))));
  const [bytes, wanted] = [new Uint8Array(list), random(2) ? pick(list) : random(600) - 300];
  note([list.slice(random(9)), [i, ...list, ...list], list.concat(list), list.toSorted()].join(";"));
  note([list.indexOf(wanted), list.includes(wanted), bytes.indexOf(wanted), new Int8Array(list).includes(wanted)]);
});
section("copies of tables", 300, i => {
  const [table, record] = [new Map(several(90, () => ["k" + random(99), i])), { id: i }];
  for (const [key, value] of table) record[random(4) ? key : random(9)] = value;
  if (i % 2) for (const key of Object.keys(record)) if (random(30)) (table.delete(key), delete record[key]);
  const [copy, keys, spread] = [new Map(table), new Set(new Set(table.keys())), { ...record, k1: -1 }];
  (copy.set("k2", -2), copy.delete("k3"), keys.add("k4"));
  note(JSON.stringify([[...table], [...copy], [...keys], Object.keys(record), record, spread]));
});
section("literals of constants", 40, i => {
  const [changed, read] = [[1, 2, 3, 4, 5], { a: 1, b: -2, c: "3", 4: null, e: true }["abc4ez"[i % 6]]];
  const counts = { a: 0, b: 0, c: 0, d: 0, e: 0 };
  const names = ["a", "b", "c", "d", "e"];
  const long = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, -0, 1, 2, 3, 4, "5", null];
  note([read, changed[i % 5]++, counts[names[i % 5]]++, names.indexOf(read), long.reverse()]);
});
section("patterns that would take for ever", 1, () => {
  const s = "a".repeat(60 + random(2)) + "!a";
  note([/^(a+)+$/.test(s), new RegExp("^(?:a|a" + "a".repeat(random(2)) + ")*$").test(s)]);
});

const signed = x => (Object.is(x, -0) ? "-0" : x);
section("quotients, remainders and squares", 4000, i => {
  const [a, b, c] = [random(1 << 24) >>> random(24), (random(9) & 15) + 1, (random(40) | 0) - 20];
  const large = (a & 0xffffff) * 536870909;
  note([(c / 3) | 0, ~~(a / 7), (c / 4) >>> 0, (large / 1000) & 0xffff, 2 ** (c * 54), 2 ** (c / 2) > 9]);
  note([parseInt(c / 3), parseInt(large / 7, 10), parseInt(a, 16), Math.min(c, -0, b), Math.max(c, -0, 0)].map(signed));
  note([Math.floor(a / 10), Math.floor(a / 1), Math.trunc(a / 8), Math.ceil(a / 3), Math.floor(large / 1000)]);
  note([Math.floor(c / 4), Math.ceil(c / b), Math.trunc(c / 7), Math.floor(a / c), Math.floor(c / b)].map(signed));
  note([(c / 8) % b, (a * 0.37) % 360, -large % b, (c / 3) ** 2, Math.pow(large, 2), Math.floor("9" / b)].map(signed));
});
section("literals that are taken apart", 200, i => {
  const list = several(5, () => "t" + random(999));
  let [first, second = [i]] = [list[0], list[7]];
  try {
    for (const item of [first + i, second]) [list[0], list[1], (i % 3 ? list : null)[2]] = [list[1], list[0], item];
  } catch {
    [first, ...second] = [second, first];
  }
  note([list, first, second]);
});
