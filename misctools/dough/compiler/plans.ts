// A choice that is made by trying: the shortest vector test for a set of characters.
export type Step = {
  op: "shuf" | "hi" | "and" | "or" | "eq" | "minu" | "maxu" | "add" | "gt" | "subus" | "addus";
  a: string;
  b: string;
};
/** Step k leaves its result in `rk`. `x` is the input and `tk` a table. The top bit of the last result says "outside", or with `invert` "inside". */
export type Plan = { steps: Step[]; tables: number[][]; invert: boolean; set: Uint8Array };

const s8 = (v: number) => (v << 24) >> 24;
export function runPlan(p: Plan, x: number): boolean {
  const r: number[] = [],
    get = (n: string) => (n === "x" ? x : n[0] === "r" ? r[+n.slice(1)] : p.tables[+n.slice(1)][0]);
  for (const { op, a, b } of p.steps) {
    const v = get(b),
      u = op === "shuf" ? 0 : get(a);
    r.push(
      op === "shuf"
        ? v & 128
          ? 0
          : p.tables[+a.slice(1)][v & 15]
        : op === "hi"
          ? (u >> 4) & v
          : op === "and"
            ? u & v
            : op === "or"
              ? u | v
              : op === "eq"
                ? u === v
                  ? 255
                  : 0
                : op === "minu"
                  ? Math.min(u, v)
                  : op === "maxu"
                    ? Math.max(u, v)
                    : op === "add"
                      ? (u + v) & 255
                      : op === "subus"
                        ? Math.max(u - v, 0)
                        : op === "addus"
                          ? Math.min(u + v, 255)
                          : s8(u) > s8(v)
                            ? 255
                            : 0,
    );
  }
  return !!((r.at(-1) ?? x) & 128) !== p.invert;
}
export const planCost = (p: Plan) => p.steps.length + p.steps.filter(s => s.op === "hi").length + +p.invert;

const cache = new Map<string, Plan>();
export function scanPlan(set: Uint8Array): Plan {
  const key = set.join(""),
    found: Plan[] = [];
  if (cache.has(key)) return cache.get(key)!;
  for (const invert of [false, true]) {
    const marked = [...set.keys()].filter(c => !!set[c] === invert),
      splat = (c: number) => Array(16).fill(c & 255);
    // Parts that each mark some bytes, to be joined by `or`.
    const build = (
      parts: ((t: (b: number[]) => string, s: (op: Step["op"], a: string, b: string) => string) => string)[],
    ) => {
      const p: Plan = { steps: [], tables: [], invert, set },
        t = (b: number[]) => `t${p.tables.push(b) - 1}`,
        s = (op: Step["op"], a: string, b: string) => `r${p.steps.push({ op, a, b }) - 1}`;
      parts.map(f => f(t, s)).reduce((a, b) => s("or", a, b));
      found.push(p);
    };
    let low = -1,
      high = 256;
    while (marked.includes(low + 1)) low++;
    while (marked.includes(high - 1)) high--;
    for (const useLow of low >= 0 ? [true, false] : [false])
      for (const useHigh of high < 256 ? [true, false] : [false]) {
        const rest = marked.filter(c => !(useLow && c <= low) && !(useHigh && c >= high)),
          ends: Parameters<typeof build>[0] = [];
        if (useLow)
          ends.push(
            low < 128
              ? (t, s) => s("subus", t(splat(128 + low)), "x")
              : (t, s) => s("eq", s("minu", "x", t(splat(low))), "x"),
          );
        if (useHigh)
          ends.push(
            high === 128
              ? () => "x"
              : high < 128
                ? (t, s) => s("addus", "x", t(splat(128 - high)))
                : (t, s) => s("eq", s("maxu", "x", t(splat(high))), "x"),
          );
        if (!rest.length) {
          if (ends.length) build(ends);
          if (marked.length === low + 257 - high && useLow && useHigh && high - low < 130)
            build([(t, s) => s("gt", t(splat(low + 1 + 128 - high)), s("add", "x", t(splat(128 - high))))]);
          continue;
        }
        if (rest.length <= 3) build([...ends, ...rest.map(c => (t: any, s: any) => s("eq", "x", t(splat(c))))]);
        const bit = rest[0] ^ rest[1];
        if (rest.length === 2 && !(bit & (bit - 1)))
          build([...ends, (t, s) => s("eq", s("or", "x", t(splat(bit))), t(splat(rest[1])))]);
        // With a sign, the bytes from 128 on are below all others.
        if (useLow && useHigh && high === 128 && low < 127 && rest.length <= 3)
          build([
            (t, s) => s("gt", t(splat(low + 1)), "x"),
            ...rest.map(c => (t: any, s: any) => s("eq", "x", t(splat(c)))),
          ]);
        if (rest.at(-1)! - rest[0] + 1 === rest.length)
          build([...ends, (t, s) => s("gt", s("add", "x", t(splat(127 - rest.at(-1)!))), t(splat(127 - rest.length)))]);
        if (rest.every(c => c < 128) && new Set(rest.map(c => c & 15)).size === rest.length)
          build([
            ...ends,
            (t, s) =>
              s(
                "eq",
                s("shuf", t(Array.from({ length: 16 }, (_, k) => rest.find(c => (c & 15) === k) ?? 255 - k)), "x"),
                "x",
              ),
          ]);
      }
    // Two tables, by the low and the high half of the byte, find what is not marked.
    const others = [...set.keys()].filter(c => !!set[c] !== invert);
    if (others.every(c => c < 128) && others.length)
      build([
        (t, s) => {
          const lo = Array(16).fill(0),
            hi = Array.from({ length: 16 }, (_, k) => (k < 8 ? 1 << k : 0));
          for (const c of others) lo[c & 15] |= 1 << (c >> 4);
          return s("eq", s("and", s("shuf", t(lo), "x"), s("shuf", t(hi), s("hi", "x", t(splat(15))))), t(splat(0)));
        },
      ]);
  }
  const best = found
    .filter(p => [...set.keys()].every(c => runPlan(p, c) === !set[c]))
    .sort((a, b) => planCost(a) - planCost(b))[0];
  cache.set(key, best);
  return best;
}
