// Checks on samples that the operations of src/types.ts cover every result. It builds nothing.
//
// bun test/fuzzers/inferred/ranges.ts <first seed> <count>

import * as T from "../../../src/types";
import { EDGES, Random } from "./programs";

const OTHERS = [undefined, null, true, false, NaN, -0, -0, 0.5, -Infinity, 2 ** 53, 1e19, "", "1", "a"];
const operator = (op: string) => (Math as any)[op] ?? new Function("a", "b", `return a ${op} b`);
const OPERATORS = "+ - * / % ** & | ^ << >> >>> min max".split(" ").map(op => [op, operator(op)]);
const ORDERS = Object.entries({ lt: "<", le: "<=", gt: ">", ge: ">=" }).map(([name, op]) => [name, operator(op)]);

function has(t: T.Type, v: unknown) {
  if (typeof v === "string") return !!(t.bits & T.STR) || (!!(t.bits & T.ATOM) && (t.atoms?.includes(v) ?? true));
  if (typeof v === "number" && t.bits & T.DOUBLE) return true;
  if (Number.isInteger(v) && !Object.is(v, -0)) return !!(t.bits & T.INT) && t.lo <= +v! && +v! <= t.hi;
  return !!(t.bits & T.primitive(v).bits);
}
function sample(random: Random): [T.Type, any[]] {
  const edges = EDGES.slice(0, 2 + random.below(EDGES.length));
  const values: unknown[] = random.times(
    0,
    3,
    () => +random.pick(edges) * random.pick([1, 1, -1]) + random.below(3) - 1,
  );
  values.push(...random.times(+!values.length, random.pick([1, 1, 2]), () => random.pick(OTHERS)));
  const type = values.map(T.primitive).reduce(T.join);
  const inside = [
    0,
    1,
    -1,
    type.lo + 1,
    type.hi - 1,
    Math.floor((type.lo + type.hi) / 2),
    ...random.times(3, 3, () => +random.pick(EDGES)),
  ];
  return [type, [...values, ...inside.filter(v => has(type, v))]];
}

const [first, count] = process.argv.slice(2).map(Number);
const reported = new Set<string>();
for (let seed = first; seed < first + count; seed++) {
  const random = new Random(seed);
  const [[s, left], [t, right]] = [sample(random), sample(random)];
  for (const a of left)
    for (const b of right) {
      const check = (name: string, type: T.Type, value: unknown) => {
        if (has(type, value) || reported.has(name)) return;
        console.log(seed, name, [a, b], "of", [s, t].map(T.show), "gives", [value], "which is no", T.show(type));
        reported.add(name);
        process.exitCode = 1;
      };
      for (const [op, f] of OPERATORS)
        if (op !== "+" || !((s.bits | t.bits) & T.STRING)) check(op, T.arithmetic(op, s, t), f(a, b));
      for (const [name, f] of ORDERS) check(name, T.orderedPart(s, name, t, f(a, b)), a);
      for (const how of ["floor", "ceil", "trunc"] as const) check(how, T.quotient(how, s, t), Math[how](a / b));
      check("===", a === b ? T.equalPart(s, t) : T.unequalPart(s, t), a);
      check("truthy", T.truthy(s, !!a), a);
      check("toNumber", T.toNumber(s), +a);
    }
}
