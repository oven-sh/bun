// What the generators about slices share: texts of chosen lengths in every form that the engine keeps one in, ways to
// change that form while the text is read, and tests for classes of code units.
import type { Random } from "./random";

/** Around each length at which the engine goes another way. */
const lengths = [
  0, 1, 2, 3, 4, 5, 7, 8, 9, 12, 15, 16, 17, 18, 24, 31, 32, 33, 34, 47, 48, 49, 50, 64, 127, 128, 129, 255, 256, 257,
  300,
];

/** An expression for one of the lengths, up to `most`. */
export const someLength = (most: number) => `lengths[draw(${lengths.filter(length => length <= most).length})]`;

const prelude = `import { edenGC } from "bun:jsc";
let hash = 0, collections = 0;
const lengths = ${JSON.stringify(lengths)};
function draw(limit«number»)«number» {
  state = (Math.imul(state, 1103515245) + 12345) | 0;
  return (state >>> 8) % limit;
}
function note(value«any») {
  if (Array.isArray(value)) value.forEach(note);
  const text = Array.isArray(value) ? "list" + value.length : Object.is(value, -0) ? "-0" : typeof value + String(value);
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.codePointAt(i)) | 0;
}
function report(name«string») {
  console.log(name, hash);
  hash = 0;
}
function filled(length«number», fill«string»)«string» { return Buffer.alloc(length, fill).toString(); }
const oddBytes = [0, 1, 127, 128, 254, 255];
const oddUnits = [...oddBytes, 256, 0x161, 0x6100, 0x7fff, 0x8000, 0x8061, 0xd83d, 0xff61, 0xffff];
function textOf(length«number», usual«number[]», others«number[]»)«string» {
  const units = [], rarity = [3, 10, 25, 60, 1000][draw(5)], odd = draw(3) ? oddBytes.length : oddUnits.length;
  while (units.length < length)
    units.push(draw(rarity) ? usual[draw(usual.length)] : draw(2) ? others[draw(others.length)] : oddUnits[draw(odd)]);
  return String.fromCharCode(...units);
}
function wide(text«string»)«string» { return Buffer.from(text, "utf16le").toString("utf16le"); }
function narrow(text«string»)«string» { return /[^\\0-\\xff]/.test(text) ? wide(text) : Buffer.from(text, "latin1").toString("latin1"); }
let names«any» = Object.create(null), bases«string[]» = [], keys = new Set();
// The second name adopts the characters of the first, which may have the other width.
function rename(text«string») {
  names[draw(2) ? wide(text) : narrow(text)] = 1;
  names[text] = 2;
}
function sliceOf(text«string», isWide«boolean»)«string» {
  const before = filled(draw(20), "e"), whole = before + text + filled(draw(3) ? draw(40) : 0, "e");
  const base = isWide ? wide(whole) : narrow(whole);
  bases[draw(3) % (bases.length + 1)] = base;
  const slice = base.slice(before.length, before.length + text.length);
  if (!draw(6)) rename(base);
  return slice;
}
function formOf(text«string»)«string» {
  const middle = draw(text.length + 1);
  switch (draw(12)) {
    case 0: return narrow(text);
    case 1: return wide(text);
    case 2: return sliceOf(text.slice(0, middle), false) + sliceOf(text.slice(middle), !draw(3));
    case 3: return sliceOf("ee" + text + "e", !draw(3)).substring(2, text.length + 2);
    case 4: return ("eeeeeeeeeeeeeeee" + narrow(text) + "eeeeeeeeeeeeeeeee").slice(16, -17);
    case 5: return /^-([^]*)-$/.exec(narrow("-" + text + "-"))[1];
    case 6: case 7: return sliceOf(text, true);
    default: return sliceOf(text, false);
  }
}
function disturb(text«any») {
  if (typeof text !== "string") return;
  const what = draw(16);
  if (what & 1) for (const base of bases) rename(base);
  if (what & 2) keys.add(text);
  if (what & 4) rename(text);
  if (what & 8 && !draw(1 + collections * collections)) {
    collections++;
    const sizes = bases.map(base => base.length);
    names = Object.create(null), bases = [], keys = new Set();
    Bun.gc(true);
    for (const size of sizes) for (let i = 0; i < 4; i++) bases.push(narrow(filled(size, "#")), wide(filled(size, "#")));
    bases.length = 0;
  }
}
const hidden«any» = JSON.parse("[0]");
function hide(value«any»)«any» {
  Reflect.set(hidden, "0", value);
  return hidden[0];
}
function likeText(text«string»)«any» {
  switch (draw(40)) {
    case 0: return hide(new String(text));
    case 1: return hide({ length: text.length, charCodeAt: (i«number») => text.charCodeAt(i) + 0.5, slice: () => "slice" });
    case 2: return hide([undefined, null, 7, 7n, [1, 2]][draw(5)]);
    default: return hide(text);
  }
}
`;

/** A scene writes `«type»` where a typed program has an annotation, and `$` at the end of each name of its own. */
export function programOf(random: Random, typed: boolean, count: number, scene: () => string): string {
  const scenes = Array.from({ length: count }, (_, index) =>
    `${scene()}\nscene$();\nreport("scene$");`.replace(/(?<=\w)\$/g, String(index)),
  );
  const text = `// @ts-nocheck\nlet state = ${random.below(1 << 30)};\n${prelude}${scenes.join("\n")}\n`;
  return text.replace(/«(.*?)»/g, typed ? ": $1" : "");
}

export type UnitClass = { test(unit: string): string; members: number[]; edges: number[] };

const usualRanges = [
  [65, 90],
  [48, 57],
  [95, 95],
  [36, 36],
  [9, 13],
  [32, 32],
  [0, 31],
  [127, 128],
  [192, 255],
];
const rangesBeyondByte = [
  [254, 256],
  [128, 65535],
  [-3, 2],
];

export function classOfUnits(random: Random): UnitClass {
  const isNegated = random.chance(0.25);
  const ranges = Array.from({ length: random.pick([1, 2, 2, 3, 3, 4, 5, 9, 11]) }, () => {
    if (random.chance(0.6)) return random.pick(random.chance(0.95) ? usualRanges : rangesBeyondByte);
    const low = random.below(random.pick([96, 250]));
    return [low, low + random.pick([0, 0, 1, 2, 5])];
  });
  if (!isNegated && random.chance(0.9)) ranges.splice(random.below(ranges.length + 1), 0, [97, 122]);
  const isPlain = random.chance(0.6);
  const tests = ranges.map(([low, high]) => {
    if (low === high) return random.pick([`# === ${low}`, `${low} == #`]);
    const plain = [`# >= ${low} && # <= ${high}`, `${low} <= # && # < ${high + 1}`, `!(# < ${low} || # > ${high})`];
    const computed = [
      `(# - ${low}) >>> 0 <= ${high - low}`,
      `(# | 32) >= ${low} && (# | 32) <= ${high}`,
      `(# & 255) >= ${low} && (# & 255) <= ${high}`,
      `# + 1 > ${low} && # + 1 <= ${high + 1}`,
      `((# >= ${low}) & (# <= ${high})) !== 0`,
    ];
    return random.pick(isPlain || random.chance(0.5) ? plain : computed);
  });
  const any = tests.map(test => `(${test})`).join(" || ");
  const text = !isNegated ? any : random.chance(0.5) ? `!(${any})` : tests.map(test => `!(${test})`).join(" && ");
  const edges = [...new Set(ranges.flatMap(([low, high]) => [low - 1, low, high, high + 1]))];
  const isMember = (unit: number) => ranges.some(([low, high]) => unit >= low && unit <= high) !== isNegated;
  return {
    test: unit => `(${text.replaceAll("#", unit)})`,
    members: [101, ...edges.filter(unit => unit > 0 && unit < 255 && isMember(unit))],
    edges,
  };
}
