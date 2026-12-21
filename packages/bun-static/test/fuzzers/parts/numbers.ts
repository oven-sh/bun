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
/** With few calls, so that src/parts/numbers.ts has hunches, and with values that refute them. */
const DENSE: typeof FORMS = {
  N: [...FORMS.N, ...split(`0x3fff ¦ 0x3ffffff ¦ 0x7ffffffffe ¦ -0x7fffffffff ¦ 14 ¦ 16`)],
  E: split(`
    E + E ¦ E - E ¦ E * E ¦ E * N ¦ E / N ¦ E % N ¦ E * N % E ¦ (E | 0) / 8 | 0 ¦ Math.floor((E >> 1) / 4) ¦ E ** 2 ¦ Math.max(E, E, E) ¦ -E ¦ ~E ¦ E | 0 ¦ E >>> 0 ¦ E & E ¦ E & N ¦ E ^ E ¦ E << E ¦ E >> N ¦ E >>> N ¦ E + E | 0 ¦ (E >> N) * (E >> N) ¦ (E & N) * (E | 0) + E
    Math.imul(E, E) ¦ Math.floor(E) ¦ Math.round(E) ¦ Math.trunc(E) ¦ Math.abs(E) ¦ Math.min(E, E) ¦ Math.fround(E) ¦ V++ ¦ --V ¦ V = E ¦ V += E ¦ C ? E : E ¦ E || E
    view[E & 3] ¦ view[+V] ¦ view[V++] ¦ view[V - 1] ¦ list[E & 3] ¦ list[V * 2 + 1] ¦ other[E & 3] ¦ other[round] ¦ odd[E & 7] ¦ text.charCodeAt(E) ¦ view.length ¦ box.n`),
  C: split(`E < E ¦ E <= N ¦ E >= 0 ¦ E === E ¦ E !== N ¦ !E ¦ E & N ¦ C && C ¦ C || C ¦ round === 1`),
  S: split(`
    V = E; ¦ V = E; ¦ V += E; ¦ V -= E; ¦ V *= E; ¦ V ^= E; ¦ V++; ¦ V = V; ¦ view[E & 3] = E; ¦ other[E & 7] = E; ¦ other[+V] += E; ¦ list[E & 7] = E; ¦ if (C) PAUSE(V); ¦ S S ¦ S S S
    if (C) { S } ¦ if (C) { S } else { S } ¦ if (C) continue; ¦ if (C && C) break; ¦ if (C && C) continue rounds; ¦ try { S if (C) throw 0; S } catch { S } ¦ try { S V ^= odd[C ? 8 : 0]; } catch {}
    switch (C ? E : E & 7) { case 0: S case 1: break; case 2: case 7: case 4: S break; case -1: continue; default: S case 5: case N: S }
    for (let I = 0; I < 3; I++) { V += I; S } ¦ for (let I = E, left = 4; left--; I++) { V ^= I; S } ¦ { let I = 3; do { S S } while (--I); } ¦ for (let I = 0; I < 45; I++) V ^= V -= -V;`),
};
/** Loops whose loads and stores may be of the same place under different names. */
const ALIASED: typeof FORMS = {
  ...DENSE,
  E: split(`
    E + E ¦ E - E ¦ E * E ¦ E & N ¦ E | 0 ¦ E % N ¦ (E | 0) * (E | 0) ¦ (E >>> 0) * N % 1000000007 ¦ E ** 3 ¦ V++ ¦ C ? E : E
    box.n ¦ box.m ¦ same.n ¦ same.m ¦ heir.n ¦ shared ¦ outer_$ ¦ box.n++ ¦ list.length ¦ rows.length ¦ box.list.length ¦ box.list[E & 3] ¦ list[1] ¦ list[E & 3] ¦ list[V * V]
    rows[1][1] ¦ rows[E & 3][E & 3] ¦ other[1] ¦ other[E & 3] ¦ bytes[1] ¦ bytes[E & 3] >> 1 ¦ odd[E & 7] & E ¦ data.getUint8(1) ¦ data.getInt16(E & 1) ¦ data.getUint32(0, C) ¦ bytes.readInt32BE(0) ¦ bytes.readUInt16LE(E & 1)
    (list[1] | 0) - list[1] ¦ (odd[round] >>> 0) + odd[round] / 2 ¦ (other[2] ^ E) * other[2] ¦ (box.n & N) - box.n
    Math.min(E, E) ¦ Math.max(E | 0, E & N, N) ¦ Math.abs(E | 0) ¦ Math.sign(E) ¦ Math.clz32(E) ¦ Math.pow(E, 2) ¦ Number(E) ¦ +Number.isInteger(E) ¦ +isNaN(E) ¦ +isFinite(E)`),
  S: split(`
    V += E; ¦ V = E; ¦ V ^= E; ¦ S S ¦ S S S ¦ box.n = E; ¦ same.n += E; ¦ box.m = E; ¦ heir.n = E; ¦ shared = E; ¦ outer_$ += E; ¦ change(E); ¦ list[E & 3] = E; ¦ box.list[1] = E;
    rows[E & 3][E & 3] = E; ¦ other[E & 1] = E; ¦ bytes[E & 1]++; ¦ data.setInt16(0, E, C); ¦ bytes.writeUInt8(E & 255, 1); ¦ box.list = rows[E & 3]; ¦ rows[1] = rows[E & 3];
    if (list.length < 9) list.push(E); ¦ if (list.length < 9) list[list.length] = E; ¦ if (C) list.length = 2; ¦ if (C) delete box.n; ¦ [V, list[E & 3]] = [E, V]; ¦ [box.n, V] = [V, E];
    if (C) { S } ¦ if (C) { S } else { S } ¦ if (C) continue; ¦ if (C && C) break; ¦ for (const x of rows[E & 3]) { V += x * 2; S } ¦ for (const x of bytes) { V ^= x; S } ¦ for (let I = 0; I < 5; I++) { V += E; S }`),
};
const ALIASES = `const same = v0 & 1 ? box : { n: 2 }, heir = Object.create(box), rows = [list, [5, 6, 7], other, list];
  const data = new DataView(other.buffer), bytes = Buffer.from(other.buffer); let shared = 1; const change = x => { shared = x; }; box.list = list; outer_$ = 0;`;
const VIEWS = "Int8 Uint8 Uint8Clamped Int16 Uint16 Int32 Uint32 Float32 Float64".split(" ");
const HELPERS = `const add_$ = (a, b) => a + b, pair_$ = (x, y) => ({ x, y });
function six_$(a, b, c, d, e, f) { return a - b + c * e - f; }
function refuse_$(x) { if (x) throw 0; }
let outer_$;
`;

export const arithmetic = (seed: number) => caseOf(seed, FORMS);
export const computing = (seed: number) => caseOf(seed, DENSE);
export const aliasing = (seed: number) => caseOf(seed, ALIASED);
function caseOf(seed: number, grammar: typeof FORMS): Case {
  const random = randomFrom(seed);
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  const some = (forms: string[], share = pick([0.15, 0.4, 1])) => forms.filter((_, n) => !n || random() < share);
  const forms = Object.fromEntries(Object.entries(grammar).map(([key, all]) => [key, some(all)]));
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
    // The bits of a NaN may be any.
    grammar !== FORMS
      ? `const other = new ${pick(grammar === DENSE ? VIEWS : VIEWS.slice(0, -2))}Array([-1, 0, 2.5, 4e9]), odd = [1, 2, -0, 0.5, null, true, undefined, 2 ** 40, 1n]; ${grammar === DENSE ? "" : ALIASES.replace("\n", "")} rounds:`
      : "",
    `for (let round = 0; round < ${grammar === ALIASED ? 6 : 3}; round++) { ${"S ".repeat(pick([1, 2, 4, 9]))} }`,
    ...["v0", "v1", "v2", "box.n", "list", ...names].map(name => `log(${name});`),
  ];
  const pauses = random() < 0.25;
  let body = expand(lines.join(" "), 0).replaceAll("PAUSE", pauses ? "yield " : "log");
  body = body.replace(/\b(add|pair|six|refuse)\b/g, name => name + "_$");
  if (pauses) body = `for (const x of (function* (v0, v1, v2) { ${body} })(v0, v1, v2)) log(x);`;
  const text = HELPERS + "function run_$(v0, v1, v2, v3, v4) { " + body + " }";
  return { seed, text, rounds: pick([3, 40, 400, 1100]), kinds: ["int", "int", "num", "typed", "str"], isAsync: false };
}
