// Loops of arithmetic on many variables, for the ranges of integers, their representations, spills and the frames of generators.

import { randomFrom, type Case } from "./programs";

const split = (text: string) => text.trim().split(/\s*[¦\n]\s*/);
/** E is an expression, V a variable, N a number, C a condition, S statements and I a new counter. */
const FORMS: Record<string, string[]> = {
  N: split(`
    0 ¦ 1 ¦ 2 ¦ 3 ¦ -1 ¦ 5 ¦ 8 ¦ 31 ¦ 32 ¦ 255 ¦ -4 ¦ 4095 ¦ 4097 ¦ 65535 ¦ 1000003 ¦ 0x55555555 ¦ 0x7fffffff ¦ -0x80000000 ¦ 0x80000000 ¦ 0xffffffff
    0x100000000 ¦ 9007199254740991 ¦ -0 ¦ 0.5 ¦ -1.5 ¦ 1e21 ¦ NaN ¦ Infinity`),
  E: split(`
    E + E ¦ E + E ¦ E - E ¦ E * E ¦ E * N ¦ E / N ¦ E / E ¦ E % N ¦ E % E ¦ -E ¦ +E ¦ ~E ¦ E | 0 ¦ E >>> 0 ¦ E & E ¦ E & N ¦ E | E ¦ E ^ E ¦ E << E ¦ E >> E ¦ E >>> E ¦ E << N ¦ E >>> N ¦ E + E | 0 ¦ E * E | 0 ¦ E / E | 0
    Math.imul(E, E) ¦ Math.floor(E) ¦ Math.ceil(E) ¦ Math.round(E) ¦ Math.trunc(E) ¦ Math.abs(E) ¦ Math.min(E, E) ¦ Math.max(E, E) ¦ Math.clz32(E) ¦ Math.sqrt(E) ¦ Math.sign(E) ¦ Math.fround(E)
    V++ ¦ --V ¦ V = E ¦ V += E ¦ C ? E : E ¦ E || E ¦ E && E ¦ +C ¦ view[E] ?? N ¦ view[E & 3] ¦ list[E] ?? N ¦ text.charCodeAt(E) ¦ text.length ¦ list.length ¦ view.length ¦ text.indexOf("b", E) ¦ box.n
    add(E, E) ¦ six(E, V, N, V, E, V) ¦ pair(E, E).y ¦ [E, E][1] ¦ (x => x * E)(E) ¦ ("" + E).length`),
  C: split(
    `E < E ¦ E <= E ¦ E > N ¦ E >= 0 ¦ E === E ¦ E !== N ¦ E == E ¦ !E ¦ E & N ¦ !C ¦ C && C ¦ C || C ¦ Number.isInteger(E) ¦ Object.is(E, N)`,
  ),
  S: split(`
    V = E; ¦ V = E; ¦ V = E; ¦ V += E; ¦ V -= E; ¦ V *= E; ¦ V ^= E; ¦ V >>>= E; ¦ V++; ¦ V = V; ¦ [V, V, V] = [V, V, E]; ¦ view[E & 3] = E; ¦ view[E] += E; ¦ list[E & 3] = E; ¦ box.n += E; ¦ PAUSE(E); ¦ S S ¦ S S S
    if (C) { S } ¦ if (C) { S } else { S } ¦ if (C) continue; ¦ if (C && C) break; ¦ switch (E) { case 0: S case 1: S break; case 2: case 3: case N: S break; case -1: S default: S }
    for (let I = 0; I < 3; I++) { V += I; S } ¦ for (let I = E, left = 3; I <= E && left--; I += N) { V = I; S } ¦ for (let I = (E & 3); I--; ) { V = I * E; S } ¦ for (const I of [E, E]) { V -= I; S }
    for (let I = 0; I < 70; I++) V += V; ¦ try { S refuse(C); S } catch { S } ¦ try { S } finally { V = E; } ¦ list.forEach((x, n) => { V += x * n; });`),
};
const HELPERS = `const add_$ = (a, b) => a + b, pair_$ = (x, y) => ({ x, y });
function six_$(a, b, c, d, e, f) { return a - b + c * e - f; }
function refuse_$(x) { if (x) throw 0; }
`;

export function arithmetic(seed: number): Case {
  const random = randomFrom(seed);
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  const some = (forms: string[], share = pick([0.15, 0.4, 1])) => forms.filter((_, n) => !n || random() < share);
  const forms = Object.fromEntries(Object.entries(FORMS).map(([key, all]) => [key, some(all)]));
  const count = random() < 0.01 ? 400 : pick([1, 2, 3, 5, 8, 14, 35]);
  const names = Array.from({ length: count }, (_, n) => "v" + (n + 5));
  let counters = 0;
  function expand(text: string, depth: number): string {
    return text.replace(/\bI\b/g, "i" + counters++).replace(/\b[EVNCS]\b/g, kind => {
      if (kind === "V" || (kind === "E" && random() < depth / 4))
        return pick([pick(names), pick(names), pick(["v0", "v1", "v2"])]);
      if (kind === "E" && random() < 0.1) kind = "N";
      const form = depth > 2 && /[CS]/.test(kind) ? forms[kind][0] : pick(forms[kind]);
      return kind === "S" ? expand(form, depth + 0.8) : "(" + expand(form, depth + 1) + ")";
    });
  }
  const starts = ["v0", "v1 | 0", "v2", "v0 >>> 0", "v1 & 255", "+v2", "text.length", "N", "N"];
  const lines = [
    "const view = v3, text = v4, list = [1, 2, 3, 4], box = { n: 1 };",
    ...names.map(name => `let ${name} = ${pick(starts)};`),
    `for (let round = 0; round < 3; round++) { ${"S ".repeat(pick([1, 2, 4, 9]))} }`,
    ...["v0", "v1", "v2", "box.n", "list", ...names].map(name => `log(${name});`),
  ];
  const pauses = random() < 0.25;
  let body = expand(lines.join(" "), 0).replaceAll("PAUSE", pauses ? "yield " : "log");
  body = body.replace(/\b(add|pair|six|refuse)\b/g, name => name + "_$");
  if (pauses) body = `for (const x of (function* (v0, v1, v2) { ${body} })(v0, v1, v2)) log(x);`;
  const text = HELPERS + "function run_$(v0, v1, v2, v3, v4) { " + body + " }";
  return { seed, text, rounds: pick([3, 40, 400, 1100]), kinds: ["int", "int", "num", "typed", "str"], isAsync: false };
}
