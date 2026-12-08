// Expressions over 64-bit words in a normal form: two that are the same object have the same value.
import { M64, MAXI, MINI, signed, unsigned } from "./ir.ts";

export type Term = {
  id: number;
  op: string;
  a: Term[];
  k: bigint;
  by?: bigint[];
  name?: string;
  w?: number;
  bytes?: Uint8Array;
  range?: [bigint, bigint];
  zero?: bigint;
  low?: [bigint, number];
  parts?: Term[];
  spans?: [bigint, bigint];
  zeros?: bigint;
};
const table = new Map<string, Term>(),
  M32 = 0xffffffffn;
function make(op: string, a: Term[] = [], k = 0n, more: Partial<Term> = {}): Term {
  const key = `${op} ${a.map(x => x.id)} ${k} ${more.by ?? ""} ${more.name ?? ""} ${more.w ?? ""} ${more.bytes ?? ""}`;
  return table.get(key) ?? table.set(key, { id: table.size, op, a, k, ...more }).get(key)!;
}
export const num = (k: bigint) => make("num", [], unsigned(k)),
  atom = (name: string, more: Partial<Term> = {}) => Object.assign(make("atom", [], 0n, { name }), more);
export const opaque = (op: string, a: Term[], k = 0n, w?: number) =>
  op in MEANS ? folded(op, a) : make(op, a, k, { w });
export const isBool = (t: Term) => /^(eq|lt|ltu|not|bit)$/.test(t.op);
const isNum = (t: Term) => t.op === "num",
  sorted = (a: Term[]) => a.toSorted((x, y) => x.id - y.id);
const bitsOf = (x: bigint) => BigInt(x.toString(2).length),
  lowMask = (m: bigint) => !(m & (m + 1n));

/** The value, read as a signed number, is between these. */
export const span = (t: Term) => (t.spans ??= spanOf(t));
function spanOf(t: Term): [bigint, bigint] {
  if (isNum(t)) return [signed(t.k), signed(t.k)];
  let lo = MINI,
    hi = MAXI;
  if (t.range) [lo, hi] = t.range;
  else if (t.op === "sum") {
    let [x, y] = [signed(t.k), signed(t.k)];
    t.a.forEach((p, i) => {
      const [l, h] = span(p),
        c = signed(t.by![i]);
      x += c < 0n ? c * h : c * l;
      y += c < 0n ? c * l : c * h;
    });
    if (x >= MINI && y <= MAXI) [lo, hi] = [x, y];
  } else if (t.op === "sext32") [lo, hi] = [-(1n << 31n), (1n << 31n) - 1n];
  else if (t.op === "select") {
    const [x, y] = [span(t.a[1]), span(t.a[2])];
    [lo, hi] = [x[0] < y[0] ? x[0] : y[0], x[1] > y[1] ? x[1] : y[1]];
    const [c, p, q] = t.a,
      less = c.op === "lt" || (c.op === "ltu" && lo >= 0n);
    if (less && c.a[0] === p && c.a[1] === q) hi = x[1] < y[1] ? x[1] : y[1];
    else if (less && c.a[0] === q && c.a[1] === p) lo = x[0] > y[0] ? x[0] : y[0];
  } else if (t.op === "ctz32") [lo, hi] = [0n, 32n];
  else if (/^(ctz|clz|popcnt)$/.test(t.op)) [lo, hi] = [0n, 64n];
  else if (t.op === "shlv") {
    const [x, y] = t.a.map(span);
    if (x[0] >= 0n && y[0] >= 0n && y[1] < 64n && x[1] << y[1] <= MAXI) [lo, hi] = [x[0] << y[0], x[1] << y[1]];
  } else if (t.op === "shr") {
    const [l, h] = span(t.a[0]);
    [lo, hi] = l >= 0n ? [l >> t.k, h >> t.k] : [0n, M64 >> t.k];
  }
  if (/^(and|or|xor|bzhi|shrv|lanes|movemask|crc|atom|table)$/.test(t.op) || isBool(t)) {
    const most = M64 ^ zerosOf(t, false);
    if (most <= MAXI) {
      if (lo < 0n) lo = 0n;
      if (most < hi) hi = most;
    }
  }
  return [lo, hi];
}
/** The bits that are certainly 0. */
export const zeros = (t: Term) => (t.zeros ??= zerosOf(t));
function zerosOf(t: Term, ranges = true): bigint {
  if (isNum(t)) return M64 ^ t.k;
  if (isBool(t)) return M64 ^ 1n;
  let z = t.zero ?? 0n;
  if (t.op === "and") z |= t.a.reduce((m, x) => m | zeros(x), M64 ^ t.k);
  else if (t.op === "or" || t.op === "xor") z |= t.a.reduce((m, x) => m & zeros(x), M64 ^ t.k);
  else if (t.op === "shr") z |= (zeros(t.a[0]) >> t.k) | (M64 ^ (M64 >> t.k));
  else if (t.op === "select") z |= zeros(t.a[1]) & zeros(t.a[2]);
  else if (t.op === "bzhi") {
    const [lo, hi] = span(t.a[1]);
    z |= zeros(t.a[0]) | (lo >= 0n && hi < 64n ? M64 ^ ((1n << hi) - 1n) : 0n);
  } else if (t.op === "shrv") z |= M64 ^ ((1n << bitsOf(M64 ^ zeros(t.a[0]))) - 1n);
  else if (t.op === "lanes" || t.op === "movemask") z |= M64 ^ ((1n << BigInt(t.w!)) - 1n);
  else if (t.op === "crc") z |= M64 ^ M32;
  else if (t.op === "sum") {
    const [v, n] = lowBits(t);
    z |= ((1n << BigInt(n)) - 1n) & ~v;
    if (t.a.length === 1 && !t.k && !(t.by![0] & (t.by![0] - 1n))) z |= (zeros(t.a[0]) * t.by![0]) & M64;
    if (t.parts) z |= t.parts.reduce((m, x) => m & zeros(x), M64);
  }
  if (ranges) {
    const [lo, hi] = span(t);
    if (lo >= 0n) z |= M64 ^ ((1n << (hi ? bitsOf(hi) : 0n)) - 1n);
  }
  return z;
}
/** The lowest `n` bits are `v`. */
function lowBits(t: Term): [bigint, number] {
  if (t.low) return t.low;
  if (t.op !== "sum") {
    let n = 0;
    for (const z = zeros(t); n < 64 && (z >> BigInt(n)) & 1n;) n++;
    return [0n, n];
  }
  let v = t.k,
    n = 64;
  t.a.forEach((p, i) => {
    const [x, m] = lowBits(p),
      c = t.by![i];
    v += c * x;
    n = Math.min(n, m + Number(bitsOf(c & -c)) - 1);
  });
  return [v & ((1n << BigInt(n)) - 1n), n];
}

export function sum(parts: [Term, bigint][], k = 0n): Term {
  const by = new Map<Term, bigint>();
  for (const [t, c] of parts) {
    if (isNum(t)) k += c * t.k;
    else if (t.op === "sum") {
      k += c * t.k;
      t.a.forEach((p, i) => by.set(p, (by.get(p) ?? 0n) + c * t.by![i]));
    } else by.set(t, (by.get(t) ?? 0n) + c);
  }
  const a = sorted([...by.keys()].filter(p => unsigned(by.get(p)!)));
  if (
    a.length === 1 &&
    a[0].op === "or" &&
    unsigned(by.get(a[0])!) === 1n &&
    unsigned(k) &&
    !(unsigned(k) & ~zeros(a[0]))
  )
    return or(a[0], num(k));
  return !a.length
    ? num(k)
    : a.length === 1 && unsigned(by.get(a[0])!) === 1n && !unsigned(k)
      ? a[0]
      : make("sum", a, unsigned(k), { by: a.map(p => unsigned(by.get(p)!)) });
}
export const add = (x: Term, y: Term) =>
    sum([
      [x, 1n],
      [y, 1n],
    ]),
  sub = (x: Term, y: Term) =>
    sum([
      [x, 1n],
      [y, -1n],
    ]);
export const mul = (x: Term, y: Term) =>
  isNum(x) ? sum([[y, x.k]]) : isNum(y) ? sum([[x, y.k]]) : make("mul", sorted([x, y]));
export function and(...all: Term[]): Term {
  let m = M64;
  const a = new Set<Term>();
  for (const t of all)
    if (isNum(t)) m &= t.k;
    else if (t.op === "and") {
      m &= t.k;
      t.a.forEach(x => a.add(x));
    } else a.add(t);
  const none = [...a].reduce((z, x) => z | zeros(x), 0n);
  if (!(m & ~none)) return num(a.size ? 0n : m);
  if ((m | none) === M64) m = M64;
  if (a.size !== 1) return a.size ? make("and", sorted([...a]), m) : num(m);
  const [x] = a;
  if (m === M64) return x;
  if (x.op === "or" || x.op === "xor") return (x.op === "or" ? or : xor)(...x.a.map(p => and(p, num(m))), num(x.k & m));
  if (x.op === "ror" && m >> (64n - x.k) === 0n) return and(shr(x.a[0], x.k), num(m));
  if (x.op === "sext32" && m <= M32) return and(x.a[0], num(m));
  if (x.op === "sum") {
    // Only the bits below the highest of the mask matter.
    const all = (1n << bitsOf(m)) - 1n,
      y = sum(
        x.a.map((p, i): [Term, bigint] => [
          p.op === "and" && p.a.length === 1 && (p.k & all) === all
            ? p.a[0]
            : p.op === "sext32" && all <= M32
              ? p.a[0]
              : (zeros(p) & all) === all
                ? num(0n)
                : p,
          x.by![i] & all,
        ]),
        x.k & all,
      );
    if (y !== x) return and(y, num(m));
  }
  // Bits that are 0 anyway are left out of the mask.
  return make("and", [x], m & ~none);
}
export function or(...all: Term[]): Term {
  let m = 0n;
  const a = new Set<Term>(),
    take = (t: Term) => {
      if (isNum(t)) m |= t.k;
      else if (t.op === "or") {
        m |= t.k;
        t.a.forEach(take);
      } else if (t.parts) t.parts.forEach(take);
      else a.add(t);
    };
  all.forEach(take);
  const parts = [...sorted([...a]), ...(m ? [num(m)] : [])];
  if (parts.length < 2) return parts[0] ?? num(0n);
  let seen = 0n;
  if (
    parts.every(p => {
      const may = M64 ^ zeros(p),
        apart = !(may & seen);
      seen |= may;
      return apart;
    })
  ) {
    const s = sum(parts.map(p => [p, 1n]));
    if (s.op === "sum" && !s.parts) {
      s.parts = parts;
      s.zeros = undefined;
    }
    return s;
  }
  return make("or", sorted([...a]), m);
}
export function xor(...all: Term[]): Term {
  let m = 0n;
  const a = new Set<Term>(),
    flip = (t: Term) => (a.has(t) ? a.delete(t) : a.add(t));
  for (const t of all)
    if (isNum(t)) m ^= t.k;
    else if (t.op === "xor") {
      m ^= t.k;
      t.a.forEach(flip);
    } else flip(t);
  if (a.size !== 1) return a.size ? make("xor", sorted([...a]), m) : num(m);
  const [x] = a;
  if (x.op === "lanes" && m === (1n << BigInt(x.w!)) - 1n)
    return make("lanes", x.a, 0n, { w: x.w, bytes: x.bytes!.map(b => b ^ 1) });
  return m ? make("xor", [x], m) : x;
}
export const shr = (x: Term, k: bigint): Term =>
  !k
    ? x
    : isNum(x)
      ? num(x.k >> k)
      : x.op === "shr" && x.k + k < 64n
        ? shr(x.a[0], x.k + k)
        : x.op === "and" && x.a.length === 1
          ? and(shr(x.a[0], k), num(x.k >> k))
          : make("shr", [x], k);
export const bit = (x: Term, k: Term) => folded("bit", [x, and(k, num(31n))]);
export const ror = (x: Term, k: bigint) =>
  isNum(x) ? num(unsigned((x.k >> k) | (x.k << (64n - k)))) : make("ror", [x], k);
const fits32 = (t: Term) => {
  const [lo, hi] = span(t);
  return lo >= -(1n << 31n) && hi < 1n << 31n;
};
export const sext32 = (x: Term): Term =>
  isNum(x)
    ? num(BigInt.asIntN(32, x.k))
    : fits32(x)
      ? x
      : x.op === "and" && x.a.length === 1 && x.k === M32
        ? fits32(x.a[0])
          ? x.a[0]
          : make("sext32", [x])
        : make("sext32", [and(x, num(M32))]);
export const ctz32 = (x: Term) => folded("ctz32", [and(x, num(M32))]);
const lowest = (x: bigint, w: bigint) => (x ? bitsOf(x & -x) - 1n : w),
  yes = (c: boolean) => BigInt(c);
/** What an operation makes of numbers. */
const MEANS: Record<string, (a: bigint[], t: Term) => bigint> = {
  sum: (a, t) => unsigned(a.reduce((m, x, i) => m + x * t.by![i], t.k)),
  mul: a => unsigned(a[0] * a[1]),
  and: (a, t) => a.reduce((m, x) => m & x, t.k),
  or: (a, t) => a.reduce((m, x) => m | x, t.k),
  xor: (a, t) => a.reduce((m, x) => m ^ x, t.k),
  shr: (a, t) => a[0] >> t.k,
  ror: (a, t) => unsigned((a[0] >> t.k) | (a[0] << (64n - t.k))),
  bit: a => (a[0] >> a[1]) & 1n,
  sext32: a => unsigned(BigInt.asIntN(32, a[0])),
  not: a => a[0] ^ 1n,
  eq: a => yes(!a[0]),
  ltu: a => yes(a[0] < a[1]),
  lt: a => yes(signed(a[0]) < signed(a[1])),
  select: a => (a[0] ? a[1] : a[2]),
  shlv: a => unsigned(a[0] << (a[1] & 63n)),
  shrv: a => a[0] >> (a[1] & 63n),
  bzhi: a => ((a[1] & 255n) > 63n ? a[0] : a[0] & ((1n << (a[1] & 255n)) - 1n)),
  ctz32: a => lowest(a[0], 32n),
  ctz: a => lowest(a[0], 64n),
  clz: a => (a[0] ? 64n - bitsOf(a[0]) : 64n),
  popcnt: a => BigInt(a[0].toString(2).replaceAll("0", "").length),
  bswap: a => [0n, 1n, 2n, 3n, 4n, 5n, 6n, 7n].reduce((m, k) => (m << 8n) | ((a[0] >> (8n * k)) & 255n), 0n),
};
function folded(op: string, a: Term[]): Term {
  const [x, y] = a;
  if (a.every(isNum) && MEANS[op])
    return num(
      MEANS[op](
        a.map(p => p.k),
        x,
      ),
    );
  if (/^(sh[lr]v|bzhi)$/.test(op) && isNum(x) && !x.k) return x;
  if (op === "ctz" && span(x)[0] >= 1n << 32n && span(x)[1] < 1n << 33n) return ctz32(sum([[x, 1n]], -(1n << 32n)));
  if (y && isNum(y)) {
    if (op === "shlv") return mul(x, num(1n << (y.k & 63n)));
    if (op === "shrv") return shr(x, y.k & 63n);
    if (op === "bzhi") return and(x, num(MEANS.bzhi([M64, y.k], x)));
  }
  return make(op, a);
}
/** The number that `t` is if `x` is `k`, unless it depends on something else. `read` looks into the constants. */
export function evaluate(
  t: Term,
  x: Term,
  k: bigint,
  read: (name: string, at: bigint, w: number) => bigint | undefined,
  seen = new Map<Term, bigint | undefined>(),
): bigint | undefined {
  if (t === x) return k;
  if (isNum(t)) return t.k;
  if (seen.has(t)) return seen.get(t);
  if (t.op === "table") {
    const [at] = t.a,
      base = (at.op === "sum" ? at.a : [at]).find(p => p.name?.[0] === "&")!,
      i = evaluate(sub(at, base), x, k, read, seen);
    return i === undefined || t.w! > 8 ? undefined : read(base.name!, i, t.w!);
  }
  const a = MEANS[t.op] && t.a.map(p => evaluate(p, x, k, read, seen));
  return seen.set(t, a && !a.includes(undefined) ? MEANS[t.op](a as bigint[], t) : undefined).get(t);
}
/** The same operation on other operands. */
export function again(t: Term, a: Term[]): Term {
  const [x, y, z] = a;
  if (a.every((p, i) => p === t.a[i])) return t;
  switch (t.op) {
    case "sum":
      return sum(
        a.map((p, i) => [p, t.by![i]]),
        t.k,
      );
    case "mul":
      return mul(x, y);
    case "and":
      return and(...a, num(t.k));
    case "or":
      return or(...a, num(t.k));
    case "xor":
      return xor(...a, num(t.k));
    case "shr":
      return shr(x, t.k);
    case "ror":
      return ror(x, t.k);
    case "bit":
      return bit(x, y);
    case "sext32":
      return sext32(x);
    case "ctz32":
      return ctz32(x);
    case "not":
      return not(x);
    case "eq":
      return eq(x, num(0n));
    case "ltu":
      return ltu(x, y);
    case "lt":
      return lt(x, y);
    case "select":
      return select(x, y, z);
    case "lanes":
      return lanes(x, t.bytes!);
    case "resize":
      return resize(x, t.w!);
  }
  return MEANS[t.op]
    ? folded(t.op, a)
    : /^(vp(?!shufd|srlw|ermq)|cmtst)/.test(t.op)
      ? vop(t.op, x, y)
      : make(t.op, a, t.k, { w: t.w });
}
export const not = (c: Term): Term => (isNum(c) ? num(c.k ^ 1n) : c.op === "not" ? c.a[0] : make("not", [c]));
export function eq(x: Term, y: Term): Term {
  if (isNum(x)) [x, y] = [y, x];
  if (x.op === "sext32" && fits32(y)) return eq(x.a[0], and(y, num(M32)));
  if (y.op === "sext32" && fits32(x)) return eq(y.a[0], and(x, num(M32)));
  if (isNum(y)) {
    if (isBool(x)) return y.k === 1n ? x : y.k ? num(0n) : not(x);
    if (x.op === "lanes" && y.k === (1n << BigInt(x.w!)) - 1n) return eq(xor(x, y), num(0n));
    if (!y.k && x.op === "xor")
      return x.a.length === 2 && !x.k ? eq(x.a[0], x.a[1]) : x.a.length === 1 ? eq(x.a[0], num(x.k)) : make("eq", [x]);
    if (x.op === "and" && x.a.length === 1) {
      const [p] = x.a;
      if (y.k && lowMask(x.k) && y.k <= x.k) return eq(and(sum([[p, 1n]], -y.k), num(x.k)), num(0n));
      if (!y.k && p.op === "shr") return eq(and(p.a[0], num(x.k << p.k)), y);
    }
  }
  let d = sub(x, y);
  if (isNum(d)) return num(BigInt(!d.k));
  if (isBool(d)) return not(d);
  if (d.op === "sum" && d.by![0] > MAXI) d = sum([[d, -1n]]);
  return make("eq", [d]);
}
export function ltu(x: Term, y: Term): Term {
  if (isNum(x) && isNum(y)) return num(BigInt(x.k < y.k));
  if (isNum(x)) return x.k === M64 ? num(0n) : not(ltu(y, num(x.k + 1n)));
  if (isNum(y) && y.k < 2n) return y.k ? eq(x, num(0n)) : num(0n);
  if (x.op === "ctz32" && isNum(y) && y.k === 32n) return not(eq(x.a[0], num(0n)));
  return make("ltu", [x, y]);
}
export function lt(x: Term, y: Term): Term {
  if (span(x)[0] >= 0n && span(y)[0] >= 0n) return ltu(x, y);
  if (isNum(x) && isNum(y)) return num(BigInt(signed(x.k) < signed(y.k)));
  if (isNum(x)) return x.k === MAXI ? num(0n) : not(lt(y, num(x.k + 1n)));
  return make("lt", [x, y]);
}
export const select = (c: Term, x: Term, y: Term): Term =>
  isNum(c)
    ? c.k
      ? x
      : y
    : x === y
      ? x
      : c.op === "not"
        ? select(c.a[0], y, x)
        : make("select", [c, x, y], 0n, x.w ? { w: x.w } : {});

// ── Vectors of bytes ──
export const vconst = (bytes: Uint8Array) => make("vconst", [], 0n, { w: bytes.length, bytes });
export const resize = (v: Term, w: number) =>
  v.w === w
    ? v
    : v.op === "vconst"
      ? vconst(Uint8Array.from({ length: w }, (_, i) => v.bytes![i] ?? 0))
      : make("resize", [v], 0n, { w });
const s8 = (v: number) => (v << 24) >> 24,
  LANE: Record<string, (x: number, y: number) => number> = {
    vpor: (x, y) => x | y,
    vpand: (x, y) => x & y,
    vpandn: (x, y) => ~x & y & 255,
    vpxor: (x, y) => x ^ y,
    vpcmpeqb: (x, y) => (x === y ? 255 : 0),
    vpcmpgtb: (x, y) => (s8(x) > s8(y) ? 255 : 0),
    vpminub: Math.min,
    vpmaxub: Math.max,
    cmtst: (x, y) => (x & y ? 255 : 0),
    vpaddb: (x, y) => (x + y) & 255,
    vpsubb: (x, y) => (x - y) & 255,
    vpsubusb: (x, y) => Math.max(x - y, 0),
    vpaddusb: (x, y) => Math.min(x + y, 255),
  };
/** Two words side by side. */
export const pair = (low: Term, high: Term) => make("pair", [low, high], 0n, { w: 16 });
export function vop(op: string, x: Term, y: Term): Term {
  if (x.op === "pair" && y.op === "pair" && /^vp(x?or|and)$/.test(op)) {
    const by = op === "vpor" ? or : op === "vpand" ? and : xor;
    return pair(by(x.a[0], y.a[0]), by(x.a[1], y.a[1]));
  }
  if (/^vp(or|and|minub|maxub)$/.test(op) && x === y) return x;
  if (op === "vpxor" && x === y) return vconst(new Uint8Array(x.w!));
  if (op === "vpcmpeqb" && x === y) return vconst(new Uint8Array(x.w!).fill(255));
  if (x.op === "vconst" && y.op === "vconst" && x.w === y.w && (op in LANE || op === "vpshufb"))
    return vconst(
      y.bytes!.map((b, i) => (op in LANE ? LANE[op](x.bytes![i], b) : b & 128 ? 0 : x.bytes![(i & 16) | (b & 15)])),
    );
  if (op === "vpand")
    for (const [p, q] of [
      [x, y],
      [y, x],
    ])
      if (
        p.op === "vpsrlw" &&
        p.k === 4n &&
        p.a[0].op === "vconst" &&
        q.op === "vconst" &&
        q.bytes!.every(b => b === 15)
      )
        return vconst(p.a[0].bytes!.map(b => b >> 4));
  if (op === "vpshufb" && x.op === "moved" && y.op === "vconst" && y.bytes!.every(b => !b))
    return opaque("splat", [and(x.a[0], num(255n))], 0n, 16);
  if (op === "vpand")
    for (const [p, q] of [
      [x, y],
      [y, x],
    ])
      if (p.op === "vpsrlw" && p.k === 4n && q.op === "vconst" && q.bytes!.every(b => b === 15))
        return make("high", p.a, 0n, { w: x.w });
  return make(op, /vpor|vpand$|vpxor|eq[bq]|minu[bw]|maxub|vpadd|vpmul/.test(op) ? sorted([x, y]) : [x, y], 0n, {
    w: x.w,
  });
}
/** One bit for every byte. If every byte of `v` is the same function of the byte of one vector below it, the function is tried on all 256. */
export function lanes(v: Term, set: Uint8Array): Term {
  if (v.op === "vconst") return num(v.bytes!.reduce((n, b, i) => n | (BigInt(set[b]) << BigInt(i)), 0n));
  const seen = new Map<Term, Term | undefined>(),
    base = (t: Term): Term | undefined => {
      if (t.op === "vconst") return t.bytes!.every(b => b === t.bytes![0]) ? undefined : t;
      if (!seen.has(t)) {
        const parts =
            t.op in LANE || t.op === "high"
              ? t.a
              : t.op === "vpshufb" && t.a[0].op === "vconst" && t.a[0].bytes!.every((b, i, all) => b === all[i & 15])
                ? [t.a[1]]
                : [],
          all = new Set(parts.map(base).filter(x => x));
        seen.set(t, all.size === 1 ? [...all][0] : t);
      }
      return seen.get(t);
    },
    leaf = base(v)!;
  const run = (t: Term, x: number): number => {
    if (t === leaf) return x;
    if (t.op === "vconst") return t.bytes![0];
    if (t.op === "high") return run(t.a[0], x) >> 4;
    const y = run(t.a[1], x);
    return t.op === "vpshufb" ? (y & 128 ? 0 : t.a[0].bytes![y & 15]) : LANE[t.op](run(t.a[0], x), y);
  };
  return make("lanes", [leaf], 0n, { w: leaf.w, bytes: Uint8Array.from({ length: 256 }, (_, x) => set[run(v, x)]) });
}
export const movemask = (v: Term) =>
  lanes(
    v,
    Uint8Array.from({ length: 256 }, (_, x) => x >> 7),
  );
export const parts = (t: Term, whole = (_: Term): unknown => false) => {
  const all = new Set([t]);
  for (const x of all) if (!whole(x)) x.a.forEach(y => all.add(y));
  return [...all];
};
export const atoms = (t: Term) => new Set(parts(t).filter(x => x.op === "atom"));
export const text = (t: Term, depth = 0): string =>
  isNum(t)
    ? `0x${t.k.toString(16)}`
    : t.op === "atom"
      ? t.name!
      : depth > 6
        ? "…"
        : `${t.op}(${[...t.a.map((x, i) => (t.by ? `${signed(t.by[i])}*` : "") + text(x, depth + 1)), ...(t.k ? ["0x" + t.k.toString(16)] : []), ...(t.bytes ? [Bun.hash(t.bytes).toString(36)] : [])].join(", ")})`;
