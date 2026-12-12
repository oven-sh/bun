// Slices are looked up in a Map or a Set and become its keys. They are cut in the loop, where only some turns need them, or
// come from a list again and again. Keys and values of other kinds join them in a table that has survived collections.
import type { Random } from "./random";
import { programOf } from "./text-forms";

function scene(random: Random): string {
  const value = () =>
    random.pick([
      "i",
      "i",
      "i + 0.5",
      "true",
      "null",
      "key",
      "[i]",
      '"v" + i',
      "BigInt(i) << 70n",
      "(i & 3 ? i : [key])",
    ]);
  const work = (): string =>
    random.weighted<() => string>([
      [4, () => "counts.set(key, (counts.get(key) ?? 0) + 1);"],
      [4, () => `{ const found = map.get(key); if (found === undefined) map.set(key, ${value()}); else note(found); }`],
      [3, () => `if (map.has(key)) note(map.get(key)); else map.set(key, ${value()});`],
      [2, () => `{ const n = counts.get(key); ${work()} counts.set(key, n === undefined ? 1 : n + 1); }`],
      [
        2,
        () =>
          "{ let record = records.get(key); if (!record) records.set(key, (record = { key, n: 0 })); sum += ++record.n; }",
      ],
      [2, () => "if (!set.has(key)) set.add(key); else sum++;"],
      [1, () => `if (i % 7 === 3) ${random.pick(["map", "counts", "set"])}.delete(key);`],
      [
        2,
        () => `map.set(${random.pick(["key", "i & 15", "i / 2", "i & 1 ? i : key", "[i]", "undefined"])}, ${value()});`,
      ],
      [1, () => `set.add(${random.pick(["i", "i & 1 ? i : [i]", "key + i"])});`],
      [1, () => "note(written$.has(key) ? written$.get(key) : -1);"],
      [1, () => "note(names[key]);"],
      [
        2,
        () =>
          `if (i % 5 === 1) kept.push(${random.pick(["key", "[key, key]", "key.slice(1)", "key.toUpperCase()", "key + i", "{ toString: () => String(key) }"])});`,
      ],
      [2, () => `if (i % 9 === 2) disturb(${random.pick(["key", "text"])});`],
      [1, () => `if (i % 11 === 10) ${random.pick(["last = key;", "continue;", "text = formOf(text);"])}`],
      [1, () => `if (i === 45) ${random.pick(["return key", "throw key", "{ last = key; break; }"])};`],
      [1, () => "for (let k = 0; k < key.length; k++) sum = (sum * 3 + key.charCodeAt(k)) | 0;"],
      [1, () => "for (let k = 0; k < cuts.length; k++) sum = (sum + cuts[k]) | 0;"],
      [1, () => `for (let k = 0; k < (i & 3); k++) { ${work()} }`],
      [
        2,
        () =>
          `if (${random.pick(["i & 1", "key.length > 8", 'key === "ab"', "sum & 1"])}) { ${work()} } else { ${work()} }`,
      ],
      [1, () => `try { ${work()} if (i % 6 === 0) throw i; } catch { ${work()} }`],
    ])();
  const key = random.weighted([
    [4, "text.slice(cuts[i], cuts[i + 1])"],
    [2, "text.substring(cuts[i] | 0, cuts[i + 1] | 0)"],
    [2, "text.slice(at, (at += words[i].length))"],
    [1, "rest.slice(0, words[i].length); rest = rest.slice(key.length)"],
    [1, "text.slice(i, i + 60).slice(1, words[i].length)"],
    [5, "words[i]"],
    [1, "hide(i % 13 ? words[i] : [i])"],
  ]);
  const tables =
    "const map = new Map(), counts«Map<string, number>» = new Map(), records = new Map(), set = new Set();";
  const areLocal = random.chance(0.4);
  const passed = areLocal ? "" : ", map, counts, records, set";
  const list = "note([...map, ...counts, ...set, ...records.keys()]);";
  return `const written$ = new Map([["a", 1], ["ab", 2], ["aba", 3], ["bbab", 4], ["aabab", 5]]);
function run$(text«string», cuts«number[]», words«string[]», kept«any[]»${passed}) {
  ${areLocal ? tables : ""}
  let sum = 0, at = 0, last = "", rest = text;
  for (let i = 0; i < words.length; i++) {
    const key = ${key};
    ${Array.from({ length: random.between(1, 3) }, work).join("\n    ")}
  }
  ${areLocal ? list : ""}
  return sum + last;
}
function scene$() {
  for (let turn = 0; turn < 5; turn++) {
    ${areLocal ? "" : tables}
    const vocabulary«string[]» = [], words«string[]» = [], cuts = [0], kept«any[]» = [];
    for (let i = draw(30); i >= 0; i--) {
      const word = textOf(lengths[draw(lengths.length)], [97, 98], [65]);
      vocabulary.push(turn & 1 ? word : word.replace(/[^\\0-\\xff]/g, "c"));
    }
    let text = "";
    for (let i = 0; i < 50; i++) {
      const word = vocabulary[draw(vocabulary.length)];
      words.push(formOf(word));
      cuts.push((text += word).length);
    }
    for (let again = 0; again < 4; again++) {
      try { note(run$(formOf(text), cuts, turn === 2 ? words.slice(0, 2 + again * 16) : words, kept${passed})); } catch (error) { note(error.name ?? error); }
      if (turn === 2) edenGC();
    }
    ${areLocal ? "" : list}
    note([words, kept]);
  }
}`;
}

export function generate(random: Random, typed: boolean): string {
  return programOf(random, typed, random.between(2, 6), () => scene(random));
}
