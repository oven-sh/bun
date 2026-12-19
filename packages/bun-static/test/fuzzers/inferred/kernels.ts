// Small functions of primitives, each run on every pair from two lists. The lists decide the ranges that inference sees,
// and which of them make a guess fail.
//
//   #x a variable   #e an expression   #t a test   #c a constant   #l a list   #i a position   #s statements

import { list } from "./forms";
import { EDGES, Random, withHelpers } from "./programs";

const ODD = list(
  `undefined ¦ undefined ¦ NaN ¦ -0 ¦ -0 ¦ null ¦ true ¦ false ¦ 0.5 ¦ -1.5 ¦ Infinity ¦ -Infinity ¦ 1e19 ¦ -9223372036854775808 ¦ 2147483647.5 ¦ 5e-324`,
);
const TEXTS = list(
  `"" ¦ "a" ¦ "b" ¦ "ab" ¦ "abc" ¦ "abcd" ¦ "abcde" ¦ "abcdefgh" ¦ "abcdefghi" ¦ "a0" ¦ "0" ¦ "1" ¦ "-1" ¦ " 2" ¦ "1e3" ¦ "\\0" ¦ "\\xe9" ¦ "\\u0161" ¦ "a\\u0161" ¦ "\\ud83d" ¦ "${"abcdefghij".repeat(7)}"`,
);
const OBJECTS = list(`{ valueOf() { return ++fuel & 7; } } ¦ { valueOf() { throw 1; } } ¦ [3]  ¦ "4" + Z`);
const FORMS: Record<string, string[]> = {
  e: list(`
    #e + #e ¦ #e - #e ¦ #e * #e ¦ #e / #e ¦ #e % #e ¦ #e + #c ¦ #e - #c ¦ #c - #e ¦ #e * #c ¦ #e / #c ¦ #e % #c ¦ #e ** 2 ¦ 2 ** (#e & 63) ¦ #e & #e ¦ #e & #c ¦ #e | #e ¦ #e | 0 ¦ #e ^ #e ¦ #e << #e ¦ #e >> #e ¦ #e >>> #e ¦ #e << #c ¦ #e >> #c ¦ #e >>> #c ¦ #e >>> 0 ¦ ~#e ¦ ~~#e ¦ - #e ¦ + #e ¦ #e / #c | 0 ¦ #e * #e + #e | 0 ¦ (#e * #c + #e) % #c ¦ a << 7 | a >>> 25 ¦ #e << 24 >> 24
    Math.floor(#e / #c) ¦ Math.ceil(#e / #c) ¦ Math.trunc(#e / #c) ¦ Math.floor(#e / #e) ¦ Math.ceil(#e / #e) ¦ Math.floor(#e) ¦ Math.ceil(#e) ¦ Math.round(#e) ¦ Math.trunc(#e) ¦ Math.abs(#e) ¦ Math.sign(#e) ¦ Math.min(#e, #e) ¦ Math.max(#e, #e) ¦ Math.max(#c, Math.min(#e, #c)) ¦ Math.imul(#e, #e) ¦ Math.clz32(#e) ¦ Math.fround(#e) ¦ Number(#e)
    #t ? #e : #e ¦ #t ? #x : #c ¦ #t ¦ #e || #e ¦ #e && #e ¦ #e ?? #e ¦ #x++ ¦ --#x ¦ #x += #e ¦ #l[#e] ¦ #l[#i] ¦ #l[#i] ¦ #l[#i] + #l[#i] ¦ #l[#i] * #e ¦ #l[#i] ^ #e ¦ #l[#i]++ ¦ #l.length ¦ #l.indexOf(#e) ¦ #l.at(#e) ¦ "az\\u0161".charCodeAt(#e) ¦ [1, -2, 3, 400, 5, 6][#e] ¦ ({ 0: 1, 1: 2, a: 3, undefined: 4, NaN: 5, true: 6 })[#e] ¦ [${Array.from({ length: 26 }, () => "#c")}].slice()[#e & 31]
  `),
  text: list(
    `#e + #e ¦ #x + #e + #x ¦ #x += #e ¦ #x += #x ¦ #x + (#x += #e) ¦ \`\${#x}\${#e}\` ¦ "" + #e ¦ ("" + #e)[#i] ¦ ("" + #e).slice(#i) ¦ ("" + #e).slice(0, -1) ¦ ("" + #e).length ¦ typeof #e ¦ #t ? #e : #e ¦ #e || #e`,
  ),
  t: list(
    `#x < #e ¦ #x <= #c ¦ #x > #c ¦ #x >= #x ¦ #c < #x ¦ #e > #e ¦ #x === #c ¦ #x !== #c ¦ #x === #x ¦ #e === #e ¦ #x == #e ¦ #x != #c ¦ #x ¦ !#e ¦ !#t ¦ #t && #t ¦ #t || #t ¦ typeof #x === "number" ¦ #x === undefined ¦ #x == null ¦ #x >>> 0 < #c ¦ #x % 2 === 0 ¦ (#x & #c) !== 0 ¦ #x < #l.length ¦ #e in #l ¦ Object.is(#e, #e) ¦ Number.isInteger(#e) ¦ Number.isSafeInteger(#e) ¦ isNaN(#e) ¦ #l.includes(#e)`,
  ),
  other: list(
    `#x.length ¦ #x?.[#i] ¦ #x[0] = #e ¦ #x.valueOf() ¦ #x.toString() ¦ #x.charCodeAt?.(#i) ¦ #x.push?.(#e) ¦ #x?.() ¦ #t && new #x() ¦ #x instanceof Object ¦ #t && "a" in #x ¦ #x === "a" ¦ #x < "b" ¦ Array.isArray(#x) ¦ [#x][Z] ¦ ({ v: #x }).v ¦ ({ [#x]: 1 })[#e] ¦ ({ ...#x })[0] ¦ #t && [...#x].length ¦ typeof #x === "string" ? #x.length : #x ¦ typeof #x === "object" ? 1 : #x ¦ new Map([[#x, 1]]).get(#e) ¦ delete #x.f ¦ String(#x) ¦ same(#x)`,
  ),
  i: list(`i ¦ i ¦ i + 1 ¦ i - 1 ¦ 2 * i ¦ #e & 3 ¦ #e % 5 ¦ 0 ¦ i * -0 ¦ i / 2`),
  simple: list(
    `#x = #e; ¦ #x = #e; ¦ #x += #e; ¦ #x -= #c; ¦ #x *= #e; ¦ #x ^= #e; ¦ #x >>>= 1; ¦ #x++; ¦ #x--; ¦ [#x, #x] = [#e, #e]; ¦ #l[#i] = #e; ¦ #l[#i] += #e; ¦ #l[#i] |= #e; ¦ buffer[#e] = #e; ¦ c = #x % #x; d = c | 0; ¦ c = #x * #x; d = #l[c]; ¦ c = #e; d = c & 1; ¦ c = #e; d = #l[c]; ¦ array.length = #e % 9; ¦ if (c < 50) array.length = c; ¦ array.length--; ¦ #l.fill(#e, #e); ¦ array.splice(#e, #e); ¦ if (#t) return #e; ¦ out += text(#e);`,
  ),
  s: list(`
    if (#t) { #s } else { #s } ¦ if (#t) { #s } ¦ for (let i = 0; i < 4; i++) { #s } ¦ for (let i = 0; i < #l.length && i < 6; i++) { #s } ¦ for (let i = 3; i >= -1; i--) { #s if (#t) continue; #s } ¦ for (let i = 0; #t && i < 5; i++) { #s } ¦ for (let i = 0, j = #x; j < #x && i < 4; i++, j++) { c = j; #s } ¦ for (let i = 0; i < 3; i++, #x++) { #s if (#t) break; }
    try { #s if (#t) throw #e; #s } catch (e) { if (!(e instanceof Error)) #x = e; } ¦ try { #s } finally { #s } ¦ switch (#e) { #cases } ¦ for (let i = 0; i < 3; i++) switch (#x) { #cases }
  `),
};

function kernel(random: Random, id: number, hasObjects: boolean, objects: string[]) {
  const some = (all: string[], least: number, most: number) => random.times(least, most, () => random.pick(all));
  const isText = random.chance(0.2);
  const integers = () => {
    const [edges, isSigned] = [EDGES.slice(0, 3 + random.below(EDGES.length)), random.chance(0.5)];
    return [...some(EDGES.slice(0, 5), 0, 3), ...some(edges.slice(-4), 1, 3)].map(
      n => `${(isSigned && random.chance(0.5) ? -n : +n) + random.pick([0, 0, 0, 1])}`,
    );
  };
  const values = () => [
    ...(isText
      ? some(TEXTS, 2, 6).map(t => (random.chance(0.4) ? `(${t} + "\\u0161z"[Z]).slice(0, -1)` : t))
      : integers()),
    ...some(ODD, 0, random.pick([0, 1, 1, 3])),
  ];
  const inputs = [values(), values()];
  const constants = [...inputs.flat().filter(t => !t.includes("Z")), ...integers(), "1", "3", "10"];
  const lists: Record<string, string[]> = {
    ...Object.fromEntries(Object.entries(FORMS).map(([name, all]) => [name, some(all, 2, name === "e" ? 7 : 4)])),
    x: ["a", "b", "c", "c", ...some(["d", "o.f%", "g%"], 0, 2)],
    l: some(["buffer", "array"], 1, 2),
    c: constants,
  };
  if (isText)
    Object.assign(lists, {
      e: some(FORMS.text, 2, 5),
      x: [...lists.x.slice(2), "o.f%", "g%"],
      simple: [
        "#x = #e;",
        "#x += #e;",
        "c = c + #e + c;",
        "#x += a + b; #x = #x + b;",
        "#x += a; #x += b; #x = #x + a;",
      ],
    });
  // A value that is guessed to be a number may still be used as something else.
  if (hasObjects && random.chance(0.4)) lists.e.push(...some(FORMS.text, 0, 1), ...some(FORMS.other, 1, 2));
  const labels = () =>
    isText || random.chance(0.1)
      ? TEXTS
      : random.chance(0.15)
        ? ODD
        : [...constants, ..."0 1 2 3 4 5 6 7 8 -1 -2".split(" ")].filter(t => /^-?\d+$/.test(t));
  function expand(form: string, depth: number): string {
    return form.replace(/#(\w+)/g, (_, word) => {
      if (word === "cases")
        return random
          .shuffled([...some(labels(), 2, 20).map(c => `case ${c}:`), "default:"])
          .map((head, n) => head + random.pick(["", ` c = ${n}; break;`, expand(" #x = #e;", 1)]))
          .join(" ");
      if (word === "s")
        return random
          .times(1, 2, () =>
            depth > 2 && random.chance(0.6)
              ? expand(random.pick(lists.s), depth - 1)
              : expand(random.pick(lists.simple), 1 + random.below(3)),
          )
          .join("\n");
      if (word === "x" || word === "l") return random.pick(lists[word]);
      if ((depth <= 0 || random.chance(0.2)) && (word === "e" || word === "t")) return random.pick([...lists.x, "i"]);
      return `(${expand(random.pick(lists[word]), Math.min(depth, 3) - 1)})`;
    });
  }
  // Guesses are only made in loops.
  const body = random.chance(0.35)
    ? expand("for (let i = 0; i < 2; i++) { #s }\nreturn #e;", isText ? 2 : 3)
    : expand("#s\nreturn #e;", isText ? 3 : 4);
  const type = random.pick("Int8 Uint8 Uint8Clamped Int16 Uint16 Int32 Uint32 Float32 Float64".split(" "));
  const state = { buffer: `new ${type}Array([${integers()}, 1, 2])`, array: `[${values()}]`, o: "{ f%: 1 }" };
  const used = Object.entries(state).filter(([name]) => new RegExp(`\\b${name}\\b`).test(body));
  // In an open program, that leaves inference with no idea of them.
  const hidden = (text: string) =>
    hasObjects && random.chance(0.6) ? `Object.setPrototypeOf({ v: ${text} }, null).v` : text;
  const [first, second] = inputs.map(all =>
    hidden(`[${[...all, ...some(objects, 0, +random.chance(hasObjects ? 0.5 : 0.05))]}]`),
  );
  const names = used.map(([name]) => name);
  const after = names.map(name => (name === "o" ? "log(text(o.f%));" : `for (const v of ${name}) out += text(v);`));
  return [
    `let g% = 0;\nfunction f%(a, b, ${names}) {\nlet c = ${random.pick(["0", "a", "1"])}, d = b, i = 0;\n${body}\n}`,
    `function run%() { for (const a of ${first}) for (const b of ${second}) {\ng% = a; ${used.map(([name, text]) => `const ${name} = ${hidden(text)};`).join(" ")}
try { log(text(f%(a, b, ${names}))); ${after.join(" ")} log(text(g%)); } catch (e) { caught(e); }\n} }`,
  ]
    .join("\n")
    .replace(/(?<=\w)%/g, `${id}`);
}

export function kernels(seed: number, isOpen: boolean) {
  const random = new Random(seed);
  // BigInts start the engine, which takes a second build.
  const objects = random.chance(0.15) ? [...OBJECTS, "2n", "0n"] : OBJECTS;
  const cases = Array.from({ length: isOpen ? 60 : 25 }, (_, n) => kernel(random, n, isOpen, objects));
  return withHelpers(
    [
      ...cases,
      "Z = process.argv.length - 2;",
      ...cases.map((_, n) => `for (fuel = 0; fuel < 1; fuel++) run${n}();`),
      "console.log(out);",
    ].join("\n"),
  );
}
