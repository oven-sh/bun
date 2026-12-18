// Programs that throw through many frames, while those hold values in registers. A run takes a seed and a mask of the ways that it may take.

import { times, type Dice } from "./dice";

const START = `// @bun
let state = 0, ways = 0, fuel = 0, trace = 0, caught = 0;
const roll = n => ((state = (Math.imul(state, 1103515245) + 12345) | 0) >>> 16) % n;
const may = (way, n) => (ways >> way) & 1 && roll(n) === 0;
const SAID = !!process.argv[4], waiting = [];
function see(x) {
  const text = typeof x === "object" ? JSON.stringify(x) : String(x);
  if (SAID) console.log(text);
  for (let n = 0; n < text.length; n++) trace = (Math.imul(trace, 31) + text.charCodeAt(n)) | 0;
}
class Own extends Error {}
function sorry(e) {
  caught++;
  if (e instanceof Own) see(e.message + e.stack.match(/(?<=at )f\\d+/)?.[0]);
  else see(e instanceof Error ? e.name : e);
}
const odd = [null, undefined, Symbol("odd"), 1n, Object.freeze({ x: 1 }), { valueOf() { throw "valueOf"; }, toString() { throw "toString"; } }];
class Secret { #x = 1; static of(o) { return o.#x; } }
const endless = n => endless(n + 1) + 1;
const closing = (id, fails) => ({ [Symbol.iterator]: (n = 0) => ({ next: () => ({ done: n > 1, value: n++ }), return() { see(id); if (fails) throw id; return {}; } }) });
`;
const END = `
ways = +process.argv[3];
for (let round = 0; round < 6 * all.length; round++) {
  const f = all[round % all.length];
  if (!((ways >> (round % all.length) % 8) & 1)) continue;
  ((state = +process.argv[2] * 7919 + round), (fuel = 25), (trace = 0));
  try { see(f(round, round + 0.5, "r", 4, 5, 6, 7)); } catch (e) { sorry(e); }
  while (waiting.length) await waiting.pop()().catch(sorry);
  console.log(f.name, trace);
}
console.log("caught", caught);
`;
/** "@" is a call. */
const ROUTES = [
  ...times(8, () => "@"),
  ...["[1, 2].map(() => @ + 0)[1]", "[1].reduce(sum => sum + @, 1)", "[2, 1].sort((a, b) => (@, a - b))[0]"],
  ...["({ get x() { return @ + 0; } }).x", "+{ valueOf: () => @ + 0 }", "new Proxy({}, { get: () => @ + 0 }).x"],
  ...["[...(function* () { try { yield @; } finally { see(1); } })()][0]", "new (class { x = @; })().x"],
  ...['+"a".replace(/a/, () => @ + 0)', "+JSON.stringify({ toJSON: () => @ + 0 })", 'JSON.parse("1", () => @ + 0)'],
  ...[
    "((x = @) => x)()",
    "(() => @ + 0).bind(0, 1)()",
    "Reflect.apply(() => @ + 0, 0, [])",
    "Array.from([1], () => @ + 0)[0]",
  ],
  ...["(new Map([[1, 2]]).forEach(() => see(@)), 1)", "({ ...{ get x() { return @ + 0; } } }).x"],
];
/** "@" is one of "odd". */
const FAULTS = [
  ...[
    "@.x",
    "@.x = 2",
    "@[roll(2)]",
    "@.length",
    "@.m()",
    "(0, @)()",
    "new (@)",
    "@ + 1",
    "@ * 2",
    "@ | 0",
    "@ < 1",
    "-@",
    "@ == 1",
  ],
  ...[
    "`${@}`",
    '"a" + @',
    "[...@]",
    "(({ x }) => x)(@)",
    "(([x]) => x)(@)",
    '"x" in @',
    "odd instanceof @",
    "delete @.x",
    "odd[@]",
  ],
  ...[
    "Secret.of(@)",
    "Object.keys(@)",
    "Math.max(@, 1)",
    '"abc".slice(@)',
    "[1, 2].join(@)",
    "[1].map(@)",
    "new Map(@).size",
  ],
  ...[
    "JSON.parse(@)",
    "JSON.stringify(@)",
    "new Array(-roll(2)).length",
    '"a".repeat(-roll(2))',
    "1n / BigInt(roll(2))",
  ],
  "(() => { const early = () => late; if (roll(2)) see(early()); let late = 1; return late; })()",
];

export function programOf({ below, pick, oneIn, size, favor }: Dice, count: number) {
  let ids = 0;
  function functionOf(own: number) {
    const [routes, most] = [favor(ROUTES), pick([2, 5, 14])];
    const [ints, doubles, texts] = ["i", "d", "s"].map(kind => times(1 + size(most), n => kind + n));
    const any = () => pick(pick([ints, doubles, texts]));
    const test = () => (oneIn(5) ? `${pick(ints)} & ${1 << below(31)}` : `may(${below(8)}, ${1 + size(6)})`);
    const call = () =>
      `f${oneIn(8) ? below(count) : (own + 1 + size(9)) % count}(${[pick(ints), pick(doubles), pick(texts), ...times(size(6), any)]})`;
    const simple = favor([
      () => `${pick(ints)} = (${pick(ints)} * ${size(999)} ${pick("+-^")} ${pick(ints)}) | 0;`,
      () => `${pick(doubles)} = ${pick(doubles)} * 0.${size(999)} + ${pick(ints)};`,
      () => `${pick(texts)} = (${pick(texts)} + ${any()}).slice(-6);`,
      () => `see(${pick([any(), `[${times(size(7), any)}]`, `{ a: ${any()}, b${size(9)}: ${any()} }`])});`,
      ...times(2, () => () => `${pick(ints)} ^= ${pick(routes).replace("@", call)};`),
      () => `if (${test()}) throw ${pick([any(), `new Own("${ids++}")`])};`,
      () => `if (${test()}) see(${pick(FAULTS).replace("@", "odd[roll(6)]")});`,
      () => `if (${test()}) return ${pick(ints)};`,
    ]);
    const block = (depth: number, label?: string): string =>
      `{ ${times(size(6), () => statement(depth - 1, label)).join(" ")} }`;
    function statement(depth: number, label?: string): string {
      if (oneIn(3000)) return "if (may(7, 9)) see(endless(0));";
      if (label && oneIn(8)) return `if (${test()}) ${pick(["break", "continue"])} ${label};`;
      if (depth <= 0 || oneIn(2)) return pick(simple)();
      const [id, inner] = [ids++, () => block(depth, label)];
      const guarded = () => `try { ${statement(depth - 1, label)} ${inner()} }`;
      const handler = () =>
        oneIn(3)
          ? `catch ${oneIn(2) ? "{}" : inner()}`
          : `catch (e) { sorry(e); ${inner()} ${oneIn(4) ? "throw e;" : ""} }`;
      return pick([
        ...times(3, () => () => `${guarded()} ${handler()}`),
        () => `${guarded()} ${oneIn(2) ? handler() : ""} finally ${inner()}`,
        ...times(2, () => () => `if (${test()}) ${inner()} else ${inner()}`),
        () => `l${id}: for (let n = roll(4); n--;) ${block(depth, "l" + id)}`,
        () => `l${id}: for (const x of ${pick(["[1, 2]", `closing(${id}, ${test()})`])}) ${block(depth, "l" + id)}`,
        () =>
          `switch (roll(8)) { ${times(2 + size(7), n => `case ${n}: ${block(1, label)} ${pick(["", "break;"])}`).join(" ")} }`,
      ])();
    }
    const locals = [
      ints.map((v, n) => `${v} = (a + ${n}) | 0`),
      doubles.map((v, n) => `${v} = b / ${n + 2}`),
      texts.map((v, n) => `${v} = c + ${n}`),
    ];
    // A few are too long for the short jumps.
    const body = times(1 + size(oneIn(60) ? 150 : 6), () => statement(1 + below(3)));
    return `function f${own}(${["a", "b", "c", ...times(size(5), n => "p" + n)]}) {
  if (fuel-- < 0) return 1;
  let ${locals.flat().join(", ")};
  ${body.join("\n  ")}
  see(${doubles.join(" + ")} + ${texts.join(" + ")});
  return ${ints.join(" ^ ")};
}\n`;
  }
  return withAll(times(count, functionOf).join(""), count);
}
export const withAll = (functions: string, count: number) =>
  START + functions + `const all = [${times(count, n => "f" + n)}];` + END;
