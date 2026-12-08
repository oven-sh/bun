// Whether a set of sums can all be at least 0. Exact, over fractions (Dutertre and de Moura).
type Q = [bigint, bigint];
const gcd = (a: bigint, b: bigint) => {
  a = a < 0n ? -a : a;
  while (b) [a, b] = [b, a % b];
  return a;
};
const q = (n: bigint, d: bigint): Q => {
  if (d === 1n) return [n, d];
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  return [n / g, d / g];
};
const add = (a: Q, b: Q) =>
  a[1] === 1n && b[1] === 1n ? ([a[0] + b[0], 1n] as Q) : q(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
const mul = (a: Q, b: Q) => q(a[0] * b[0], a[1] * b[1]),
  div = (a: Q, b: Q) => q(a[0] * b[1], a[1] * b[0]),
  neg = (a: Q): Q => [-a[0], a[1]];
const less = (a: Q, b: bigint) => a[0] < b * a[1],
  more = (a: Q, b: bigint) => a[0] > b * a[1];
const floorDiv = (a: bigint, b: bigint) => (a >= 0n ? a / b : -((-a + b - 1n) / b));

export type Sum = { c: bigint; t: [number, bigint][] };
/** The values that make them so, if there are any. */
export function feasible(sums: Sum[], variables: number): false | Q[] {
  const lo: (bigint | undefined)[] = [],
    hi: (bigint | undefined)[] = [],
    rows = new Map<number, Map<number, Q>>(),
    shapes = new Map<string, number>();
  const atLeast = (x: number, v: bigint) => {
      if (lo[x] === undefined || lo[x]! < v) lo[x] = v;
    },
    atMost = (x: number, v: bigint) => {
      if (hi[x] === undefined || hi[x]! > v) hi[x] = v;
    };
  let n = variables;
  for (const s of sums) {
    if (!s.t.length) {
      if (s.c < 0n) return false;
      continue;
    }
    // The variables are whole numbers, so the constant can be rounded.
    const t = s.t.toSorted((a, b) => a[0] - b[0]),
      g = t.reduce((a, x) => gcd(a, x[1] < 0n ? -x[1] : x[1]), 0n),
      sign = t[0][1] < 0n ? -1n : 1n,
      c = floorDiv(s.c, g);
    let x = t[0][0];
    if (t.length > 1) {
      const key = t.map(([v, k]) => `${v}:${(k * sign) / g}`).join();
      if (!shapes.has(key)) {
        shapes.set(key, n);
        rows.set(n++, new Map(t.map(([v, k]) => [v, [(k * sign) / g, 1n] as Q])));
      }
      x = shapes.get(key)!;
    }
    if (sign > 0n) atLeast(x, -c);
    else atMost(x, c);
  }
  const value: Q[] = [];
  for (let x = 0; x < n; x++) {
    if (lo[x] !== undefined && hi[x] !== undefined && lo[x]! > hi[x]!) return false;
    value[x] = [lo[x] ?? hi[x] ?? 0n, 1n];
  }
  for (const [x, r] of rows) {
    let v: Q = [0n, 1n];
    for (const [y, k] of r) v = add(v, mul(k, value[y]));
    value[x] = v;
  }
  for (let turns = 0; ; turns++) {
    // To give up is to have proved nothing.
    if (turns > 2000) return value;
    let x = -1,
      up = false;
    for (const b of rows.keys())
      if (x < 0 || b < x) {
        if (lo[b] !== undefined && less(value[b], lo[b]!)) {
          x = b;
          up = true;
        } else if (hi[b] !== undefined && more(value[b], hi[b]!)) {
          x = b;
          up = false;
        }
      }
    if (x < 0) return value;
    const row = rows.get(x)!;
    let y = -1;
    for (const [v, k] of row)
      if (
        (y < 0 || v < y) &&
        (k[0] > 0n === up
          ? hi[v] === undefined || less(value[v], hi[v]!)
          : lo[v] === undefined || more(value[v], lo[v]!))
      )
        y = v;
    if (y < 0) return false;
    const k = row.get(y)!,
      theta = div(add([up ? lo[x]! : hi[x]!, 1n], neg(value[x])), k),
      solved = new Map<number, Q>([[x, div([1n, 1n], k)]]);
    for (const [v, m] of row) if (v !== y) solved.set(v, neg(div(m, k)));
    value[x] = [up ? lo[x]! : hi[x]!, 1n];
    value[y] = add(value[y], theta);
    rows.delete(x);
    for (const [b, r] of rows) {
      const m = r.get(y);
      if (!m) continue;
      value[b] = add(value[b], mul(m, theta));
      r.delete(y);
      for (const [v, s] of solved) {
        const z = add(r.get(v) ?? [0n, 1n], mul(m, s));
        if (z[0]) r.set(v, z);
        else r.delete(v);
      }
    }
    rows.set(y, solved);
  }
}
