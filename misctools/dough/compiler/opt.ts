// Makes the flow graph smaller. The proofs run on what comes out, but what memory holds is taken from here on trust.
import {
  analyze,
  bits,
  Block,
  dominates,
  dropEdge,
  effectOf,
  find,
  type Func,
  hasEffect,
  insides,
  type Loop,
  M64,
  overlap,
  type Place,
  range,
  type Range,
  resolve,
  retarget,
  same,
  signed,
  splitEdge,
  spreadCold,
  termUses,
  type Ty,
  unsigned,
  uses,
  Val,
} from "./ir.ts";

// ── Which buffer a view looks at ──
export function familyOf(v: Val, seen = new Set<Val>()): string {
  if (v.op === "vroot") return v.aux.family;
  if (v.op === "vslice") return familyOf(v.g[2], seen);
  if (v.op !== "phi" || seen.has(v)) return "";
  seen.add(v);
  const all = new Set(v.args.map(a => familyOf(a, seen)).filter(Boolean));
  return all.size > 1 ? "*" : ([...all][0] ?? "");
}
export const rootsOf = (v: Val, seen = new Set<Val>()): Val[] =>
  seen.has(v)
    ? []
    : (seen.add(v),
      v.op === "vroot" ? [v] : v.op === "vslice" ? rootsOf(v.g[2], seen) : v.args.flatMap(a => rootsOf(a, seen)));
export const isView = (v: Val) =>
  v.op === "vroot" || v.op === "vslice" || v.op === "vnone" || (v.op === "phi" && !!v.aux?.view);
export const bytesPlace = (v: Val): Place => ({
  family: v.aux.of ? v.aux.of.name : "bytes:" + familyOf(v),
  lo: 0,
  hi: Infinity,
});
/** Bytes that lie in an object are part of it. */
const liesIn = (a: Place, b: Place) => {
  if (!a.family.startsWith("bytes:")) return false;
  if (a.family.startsWith("bytes:*")) return insides.some(q => overlap(q, b));
  const [, l, lo, hi] = /^bytes:in (\w+) (\d+) (\d+)$/.exec(a.family) ?? [];
  return !!l && overlap({ family: l, lo: +lo, hi: +hi }, b);
};
export const mayAlias = (a: Place, b: Place) =>
  overlap(a, b) ||
  liesIn(a, b) ||
  liesIn(b, a) ||
  (a.family.startsWith("bytes:") &&
    b.family.startsWith("bytes:") &&
    (a.family.startsWith("bytes:*") || b.family.startsWith("bytes:*")));
export function writesTo(x: Val, p: Place): boolean {
  if (x.op === "store" || x.op === "vstore") return mayAlias(x.aux.place, p);
  const e = effectOf(x);
  return e === "js"
    ? !p.family.startsWith("stack ")
    : (e === "gc" && !!p.weak) || (!!e && x.aux.writes.some((w: Place) => mayAlias(w, p)));
}
function families(f: Func) {
  for (const b of f.blocks)
    for (const v of b.ins) {
      if (/^v?(load|store)$/.test(v.op) && isView(v.g[0])) v.aux = { ...v.aux, place: bytesPlace(v.g[0]) };
      // What is only looked at here stays as it is while the function runs, unless the function can get at it another way.
      if (/load/.test(v.op) && v.aux.fixed && (isView(v.g[0]) || v.aux.steady))
        v.aux = {
          ...v.aux,
          frozen: true,
          fixed: !rootsOf(isView(v.g[0]) ? v.g[0] : v.g[0].g[0]).some(
            r => r.aux.mut || r.aux.rests || r.aux.family === "*held",
          ),
        };
      if (v.op === "call" || v.op === "sys")
        v.aux = {
          ...v.aux,
          writes: [
            ...v.aux.writes,
            ...v.g.filter(g => isView(g) && g.aux.mut).map(g => ({ ...bytesPlace(g), through: g })),
          ],
        };
    }
}
/** The view from which on the bytes do not change. */
const frozen = (v: Val): Val => {
  while (v.op === "vslice" && !v.g[2].aux.mut) v = v.g[2];
  return v;
};

// ── Sums ──
export type Lin = { c: bigint; t: Map<Val, bigint> };
export function linear(v: Val, depth = 0): Lin {
  if (v.isConst) return { c: v.imm, t: new Map() };
  if (depth < 24) {
    if (v.op === "narrow") return linear(same(v), depth + 1);
    if (v.op === "cast" && !v.aux?.wraps) return linear(v.args[0], depth + 1);
    if (v.op === "add" || v.op === "sub")
      return combine(linear(v.args[0], depth + 1), linear(v.args[1], depth + 1), v.op === "add" ? 1n : -1n);
    if (v.op === "inner" || v.op === "row") {
      const l = v.args.map(a => linear(a, depth + 1)).reduce((a, b) => combine(a, b, 1n));
      return { c: l.c + v.imm, t: l.t };
    }
    if (v.op === "mul" && v.args[1].isConst)
      return combine({ c: 0n, t: new Map() }, linear(v.args[0], depth + 1), v.args[1].imm);
  }
  return { c: 0n, t: new Map([[v, 1n]]) };
}
export function combine(a: Lin, b: Lin, k: bigint): Lin {
  const t = new Map(a.t);
  for (const [v, n] of b.t) {
    const m = (t.get(v) ?? 0n) + n * k;
    if (m) t.set(v, m);
    else t.delete(v);
  }
  return { c: a.c + b.c * k, t };
}

export const INVERSE: Record<string, [string, boolean]> = {
  eq: ["ne", false],
  ne: ["eq", false],
  lt: ["le", true],
  le: ["lt", true],
  ltu: ["leu", true],
  leu: ["ltu", true],
};
/** What follows for the bits of the operands from `v & mask == value`. */
export function learn(v: Val, value: bigint, mask: bigint, into: Map<Val, Range>, depth = 0) {
  v = same(v);
  if (v.isConst || !mask || depth > 6) return;
  const old = into.get(v) ?? [0n, 0n],
    [a, b] = v.args;
  into.set(v, [old[0] | (~value & mask), old[1] | (value & mask)]);
  if (v.op === "and" && b.isConst) learn(a, value, mask & unsigned(b.imm), into, depth + 1);
  else if (v.op === "or" && b.isConst) learn(a, value, mask & ~unsigned(b.imm), into, depth + 1);
  else if (v.op === "xor" && b.isConst) learn(a, value ^ unsigned(b.imm), mask, into, depth + 1);
  else if (v.op === "or") for (const x of v.args) learn(x, 0n, mask & ~value, into, depth + 1);
  else if (v.op === "and") for (const x of v.args) learn(x, value, mask & value, into, depth + 1);
  else if (v.op === "shr" && b.isConst && unsigned(b.imm) < 64n)
    learn(a, (value << b.imm) & M64, (mask << b.imm) & M64, into, depth + 1);
}
/** If one bit is open and the others are those of `value`, it is the one that differs. */
export function learnFromDifference(v: Val, value: bigint, into: Map<Val, Range>) {
  const [zero, one] = bits(v, into),
    open = M64 ^ (zero | one);
  if (open && !(open & (open - 1n)) && (value & ~open) === one) learn(v, value ^ open, M64, into);
}
class Known {
  conds: Map<string, boolean>;
  bounds: Map<Val, Range>;
  bits: Map<Val, Range>;
  constructor(up?: Known) {
    this.conds = new Map(up?.conds);
    this.bounds = new Map(up?.bounds);
    this.bits = new Map(up?.bits);
  }
  range(v: Val): Range {
    const r = range(v),
      k = this.bounds.get(same(v));
    return k && (v.ty === same(v).ty || (r[0] >= 0n && range(same(v))[0] >= 0n && k[0] >= 0n))
      ? [r[0] > k[0] ? r[0] : k[0], r[1] < k[1] ? r[1] : k[1]]
      : r;
  }
  bound(v: Val, lo: bigint, hi: bigint) {
    if (v.isConst || (v.ty !== same(v).ty && range(same(v))[0] < 0n)) return;
    const r = this.range(v);
    this.bounds.set(same(v), [r[0] > lo ? r[0] : lo, r[1] < hi ? r[1] : hi]);
  }
  add(c: Val, yes: boolean) {
    this.conds.set(`${c.id}`, yes);
    if (c.op === "within" && yes) this.bound(c.args[0], c.aux.lo, c.aux.hi);
    if (!INVERSE[c.op]) return;
    let op = c.op,
      [a, b] = c.args;
    if (!yes) {
      const [o, swap] = INVERSE[op];
      op = o;
      if (swap) [a, b] = [b, a];
    }
    const set = (o: string, x: Val, y: Val) => {
      this.conds.set(`${o} ${same(x).id} ${same(y).id}`, true);
      const [i, swap] = INVERSE[o];
      this.conds.set(swap ? `${i} ${same(y).id} ${same(x).id}` : `${i} ${same(x).id} ${same(y).id}`, false);
    };
    set(op, a, b);
    const ra = this.range(a),
      rb = this.range(b);
    if (op === "eq") {
      this.bound(a, ...rb);
      this.bound(b, ...ra);
      if (b.isConst) learn(a, unsigned(b.imm), M64, this.bits);
    } else if (op === "ne") {
      if (b.isConst && ra[0] === b.imm) this.bound(a, b.imm + 1n, ra[1]);
      else if (b.isConst && ra[1] === b.imm) this.bound(a, ra[0], b.imm - 1n);
      if (b.isConst) learnFromDifference(a, unsigned(b.imm), this.bits);
    } else {
      const k = op[1] === "t" ? 1n : 0n;
      this.bound(a, ra[0], rb[1] - k);
      this.bound(b, ra[0] + k, rb[1]);
      if (op === "ltu" && b.isConst && !(b.imm & (b.imm - 1n))) learn(a, 0n, M64 ^ (b.imm - 1n), this.bits);
      if (k) {
        set(op.replace("t", "e"), a, b);
        set("ne", a, b);
        set("ne", b, a);
      }
    }
  }
}

const COMMUTES = new Set(["add", "mul", "and", "or", "xor", "addw", "mulw", "eq", "ne", "vor"]);
const PURE = new Set([
  "add",
  "sub",
  "mul",
  "div",
  "and",
  "or",
  "xor",
  "shl",
  "shr",
  "addw",
  "subw",
  "mulw",
  "eq",
  "ne",
  "lt",
  "le",
  "ltu",
  "leu",
  "select",
  "ctz",
  "ctzw",
  "clz",
  "popcnt",
  "bswap",
  "bzhi",
  "sext32",
  "cast",
  "sym",
  "vconst",
  "vzero",
  "vor",
  "vmask",
  "vdiffer",
  "stopmask",
  "inset",
  "inner",
  "sp",
  "reserve",
  "within",
  "bit",
  "crc",
  "row",
  "vop",
  "vsame",
  "vsplat",
  "vswap",
  "vtwice",
  "vshift",
  "vquad",
  "vfirst",
  "vcross",
  "vturn",
]);
/** What only has a meaning if one of its operands is from 0 to so much. */
export const PARTIAL: Record<string, [number, bigint]> = {
  div: [0, 0xffffffffn],
  shl: [1, 63n],
  shr: [1, 63n],
  bzhi: [1, 255n],
  inset: [0, 255n],
};
export const cannotOverflow = (op: string, r: Range, s: Range) =>
  r.every(m =>
    s.every(n => {
      const c = op === "add" ? m + n : op === "sub" ? m - n : m * n;
      return signed(c) === c;
    }),
  );
export const isPure = (v: Val) => PURE.has(v.op);

/** `wary`: no sum is made or moved that could be too large. */
export function optimize(f: Func, asWritten: () => void, fresh: (f: Func) => Set<Val>, wary = false) {
  analyze(f);
  families(f);
  const consts = new Map<string, Val>();
  const konst = (n: bigint, ty: Ty, like: Val) => {
    n = ty === "word" ? unsigned(n) : n;
    let c = consts.get(`${ty}${n}`);
    if (!c) {
      c = new Val("const", ty, [], like.pos);
      c.imm = n;
      c.block = f.entry;
      consts.set(`${ty}${n}`, c);
    }
    return c;
  };
  let changed = false;
  const made = new Set<Val>();
  /** A sum that the program does not have, or not in this place, has to show for itself that it fits. */
  const fits = (v: Val, block: Block) =>
    Object.assign(new Val("fits", "none", [], v.pos), { block, g: [...v.args], aux: { fits: v.op, unasked: true } });

  function simplify() {
    const table = new Map<string, Val[]>(),
      known = new Map<Block, Known>();
    for (const b of f.blocks) {
      const k = new Known(b.idom && known.get(b.idom)),
        only = b.preds.length === 1 ? b.preds[0].term : undefined,
        out: Val[] = [];
      known.set(b, k);
      if (only?.t === "br" && only.a !== only.b) k.add(find(only.c), only.a === b);
      if (only?.t === "switch" && only.def !== b) {
        const mine = only.cases.filter(c => c[1] === b).map(c => c[0]);
        k.bound(
          find(only.v),
          mine.reduce((x, y) => (x < y ? x : y)),
          mine.reduce((x, y) => (x > y ? x : y)),
        );
      }
      const number = (v: Val): Val => {
        if (!isPure(v)) return v;
        const key = `${v.op} ${v.ty} ${v.imm} ${v.args.map(a => a.id)} ${v.op === "sym" ? v.aux : v.op === "vconst" ? v.aux.name : v.op === "inset" ? v.aux.table : v.op === "within" ? `${v.aux.lo} ${v.aux.hi}` : v.op === "stopmask" ? v.aux.plan.set : v.op === "row" ? v.g.map(g => g.id) : v.op === "vop" ? v.aux.name : v.op === "inner" ? v.aux.ref.layout.name : v.op === "cast" ? !!v.aux?.wraps : ""}`,
          list = table.get(key) ?? table.set(key, []).get(key)!;
        const hit = list.find(x => dominates(x.block, b));
        if (!hit) list.push(v);
        return hit ?? v;
      };
      const make = (op: string, ty: Ty, args: Val[], like: Val, aux?: any): Val => {
        const v = new Val(op, ty, args, like.pos);
        v.block = b;
        v.aux = aux;
        const r = rule(v);
        if (r !== v) return r;
        const n = number(v);
        if (n === v) out.push(v);
        return n;
      };
      const unasked = (x: Val) => {
        if (out.at(-1) === x && /^(add|sub)$/.test(x.op)) out.splice(-1, 0, fits(x, b));
        return x;
      };
      function sum(l: Lin, v: Val): Val | undefined {
        const t = [...l.t].sort((x, y) => Number(y[1] - x[1]) || x[0].id - y[0].id),
          int = (x: Val) => (x.ty === "int" ? x : make("cast", "int", [x], v));
        const plus = (x: Val) => (l.c ? make("add", "int", [x, konst(l.c, "int", v)], v) : x);
        if (!t.length) return konst(l.c, "int", v);
        if (t.length === 1 && t[0][1] === 1n) return plus(int(t[0][0]));
        if (
          t.length === 2 &&
          t[0][1] === 1n &&
          (t[1][1] === 1n || t[1][1] === -1n) &&
          !(wary && l.c && !cannotOverflow(t[1][1] > 0n ? "add" : "sub", k.range(t[0][0]), k.range(t[1][0])))
        ) {
          const both = make(t[1][1] > 0n ? "add" : "sub", "int", [int(t[0][0]), int(t[1][0])], v);
          return l.c ? plus(unasked(both)) : both;
        }
      }
      const size = (v: Val): number => (/^(add|sub)$/.test(v.op) ? 1 + size(v.args[0]) + size(v.args[1]) : 0);
      function rule(v: Val): Val {
        if (v.isConst) return konst(v.imm, v.ty, v);
        if (COMMUTES.has(v.op) && (v.args[0].isConst || (!v.args[1].isConst && v.args[0].id > v.args[1].id)))
          v.args = [v.args[1], v.args[0]];
        const [a, c] = v.args,
          K = (n: bigint) => konst(n, v.ty, v),
          both = a?.isConst && c?.isConst,
          inner = c?.isConst && a.op === v.op && a.args[1]?.isConst;
        switch (v.op) {
          case "add":
          case "sub": {
            const l = linear(v),
              terms = l.t.size + (l.c ? 1 : 0) - 1;
            if (terms < size(v)) return sum(l, v) ?? v;
            return v.op === "sub" && c.isConst ? make("add", "int", [a, K(-c.imm)], v) : v;
          }
          case "mul":
            return both ? K(a.imm * c.imm) : c.isConst && c.imm === 1n ? a : c.isConst && !c.imm ? c : v;
          case "div":
            return both ? K(a.imm / c.imm) : v;
          case "addw":
            return both
              ? K(a.imm + c.imm)
              : c.isConst && !c.imm
                ? a
                : inner
                  ? make("addw", "word", [a.args[0], K(a.args[1].imm + c.imm)], v)
                  : v;
          case "subw":
            return c.isConst ? make("addw", "word", [a, K(-c.imm)], v) : a === c ? K(0n) : v;
          case "mulw":
            return both ? K(a.imm * c.imm) : c.isConst && c.imm < 2n ? (c.imm ? a : c) : v;
          case "and":
          case "or":
          case "xor":
          case "shl":
          case "shr": {
            const [zero, one] = bits(v, k.bits);
            if ((zero | one) === M64) return K(v.ty === "int" ? signed(one) : one);
            if (v.op === "xor" && v.ty === "bool" && c.isConst && INVERSE[a.op]) {
              const [op, swap] = INVERSE[a.op];
              return make(op, "bool", swap ? [a.args[1], a.args[0]] : [...a.args], v);
            }
            if (a === c && v.op !== "shl" && v.op !== "shr") return v.op === "xor" ? K(0n) : a;
            if (!c.isConst) {
              if (v.op === "or")
                for (const [x, y] of [
                  [a, c],
                  [c, a],
                ])
                  if (bits(x, k.bits)[0] === M64) return y;
              return v;
            }
            const m = unsigned(c.imm),
              ba = bits(a, k.bits);
            if ((v.op === "and" && !(~ba[0] & ~m & M64)) || (v.op === "or" && !(m & ~ba[1])) || (v.op !== "and" && !m))
              return a;
            if (inner && v.op !== "shl" && v.op !== "shr")
              return make(
                v.op,
                v.ty,
                [
                  a.args[0],
                  K(
                    v.op === "and"
                      ? a.args[1].imm & c.imm
                      : v.op === "or"
                        ? a.args[1].imm | c.imm
                        : a.args[1].imm ^ c.imm,
                  ),
                ],
                v,
              );
            // To clear bits that are known is to flip those that are set, which may have been done already.
            if (v.op === "and" && (ba[0] | ba[1] | m) === M64) {
              const done = table.get(`xor ${v.ty} 0 ${[a.id, K(ba[1] & ~m).id]} `)?.find(x => dominates(x.block, b));
              if (done) return done;
            }
            if (v.op === "and" && a.op === "or" && a.args[1].isConst && !(unsigned(a.args[1].imm) & m))
              return make("and", v.ty, [a.args[0], c], v);
            return v;
          }
          case "cast":
            return a.isConst
              ? K(v.ty === "int" ? signed(a.imm) : a.imm)
              : a.ty === v.ty && !v.aux?.cell
                ? a
                : a.op === "cast" && a.args[0].ty === v.ty && !a.aux?.wraps && !v.aux?.wraps
                  ? a.args[0]
                  : v;
          case "sext32":
            return a.isConst ? K(BigInt.asIntN(32, a.imm)) : v;
          case "bzhi":
            return a.op === "xor" &&
              a.args[1].isConst &&
              a.args[1].imm === M64 &&
              a.args[0].op === "bzhi" &&
              a.args[0].args[1] === c &&
              a.args[0].args[0].isConst &&
              a.args[0].args[0].imm === M64
              ? K(0n)
              : c.isConst
                ? c.imm < 64n
                  ? make("and", "word", [a, K((1n << c.imm) - 1n)], v)
                  : a
                : v;
          case "inset": {
            const r = k.range(a);
            return r[0] === r[1] && !(r[0] >> 8n) ? K(BigInt(v.aux.set[Number(r[0])])) : v;
          }
          case "within": {
            const r = k.range(a);
            return r[0] >= v.aux.lo && r[1] <= v.aux.hi
              ? K(1n)
              : r[1] < v.aux.lo || r[0] > v.aux.hi
                ? K(0n)
                : r[0] >= v.aux.lo
                  ? make(a.ty === "word" ? "leu" : "le", "bool", [a, konst(v.aux.hi, a.ty, v)], v)
                  : v;
          }
          case "select": {
            const t = a.isConst ? !!a.imm : k.conds.get(`${a.id}`);
            return t !== undefined ? v.args[t ? 1 : 2] : v.args[1] === v.args[2] ? c : v;
          }
          case "eq":
          case "ne":
          case "lt":
          case "le":
          case "ltu":
          case "leu": {
            const T = (yes: boolean) => K(yes ? 1n : 0n),
              seen = k.conds.get(`${v.op} ${same(a).id} ${same(c).id}`),
              equality = v.op === "eq" || v.op === "ne";
            if (seen !== undefined) return T(seen);
            if (same(a) === same(c)) return T(v.op === "eq" || (v.op[1] === "e" && v.op !== "ne"));
            const ra = k.range(a),
              rc = k.range(c);
            if (equality) {
              const ba = bits(a, k.bits),
                bc = bits(c, k.bits);
              if ((a.ty === c.ty && (ra[1] < rc[0] || rc[1] < ra[0])) || ba[0] & bc[1] || ba[1] & bc[0])
                return T(v.op === "ne");
              if ((ba[0] | ba[1]) === M64 && (bc[0] | bc[1]) === M64) return T(v.op === "eq");
              if (a.ty === "bool" && c.isConst)
                return (v.op === "ne") === !c.imm ? a : make("xor", "bool", [a, K(1n)], v);
              if (c.isConst && a.op === "cast" && !a.aux?.wraps)
                return make(v.op, "bool", [a.args[0], konst(c.imm, a.args[0].ty, v)], v);
            } else {
              const strict = v.op[1] === "t";
              if (strict ? ra[1] < rc[0] : ra[1] <= rc[0]) return T(true);
              if (strict ? ra[0] >= rc[1] : ra[0] > rc[1]) return T(false);
            }
            if (a.ty === "int" && c.ty === "int") {
              const d = combine(linear(a), linear(c), -1n);
              if (!d.t.size)
                return T(v.op === "eq" ? !d.c : v.op === "ne" ? !!d.c : v.op === "lt" ? d.c < 0n : d.c <= 0n);
              // What is on both sides goes.
              if (d.t.size + (d.c ? 1 : 0) < size(a) + size(c) + 2 - +a.isConst * 0 && (size(a) || size(c))) {
                const left: Lin = { c: 0n, t: new Map([...d.t].filter(x => x[1] > 0n)) },
                  right: Lin = { c: -d.c, t: new Map([...d.t].filter(x => x[1] < 0n).map(([x, n]) => [x, -n])) };
                if (left.t.size <= 1 && right.t.size <= 1 && [...d.t.values()].every(n => n === 1n || n === -1n))
                  if (
                    +(right.t.size && right.c ? 1 : 0) < size(a) + size(c) &&
                    !(
                      wary &&
                      right.t.size &&
                      !cannotOverflow("add", k.range([...right.t.keys()][0]), [right.c, right.c])
                    )
                  )
                    return make(v.op, "bool", [sum(left, v)!, unasked(sum(right, v)!)], v);
              }
            }
            return v;
          }
          case "load":
          case "store":
          case "vload":
          case "vstore":
            if (a.op === "add" && a.args[1].isConst && a.args[1].imm === BigInt.asIntN(31, a.args[1].imm)) {
              v.imm += a.args[1].imm;
              v.args = [a.args[0], ...v.args.slice(1)];
              changed = true;
            } else if (a.op === "narrow" || a.op === "cast") {
              v.args = [same(a), ...v.args.slice(1)];
              changed = true;
            }
            return v;
        }
        return v;
      }
      for (const phi of b.phis) {
        phi.args = phi.args.map(find);
        phi.g = phi.g.map(find);
        const others = new Set(phi.args.filter(a => a !== phi));
        if (others.size === 1) {
          phi.to = [...others][0];
          changed = true;
          continue;
        }
        if (phi.ty === "ghost") continue;
        const leaves = new Set<Val>(),
          seen = new Set<Val>(),
          walk = (v: Val) => {
            v = find(v);
            if (v.op !== "phi") leaves.add(v);
            else if (!seen.has(v) && leaves.size < 2) {
              seen.add(v);
              v.args.forEach(walk);
            }
          };
        walk(phi);
        if (leaves.size === 1) {
          phi.to = [...leaves][0];
          changed = true;
          continue;
        }
        const twin = b.phis.find(
          q =>
            q !== phi &&
            !q.to &&
            q.id < phi.id &&
            q.ty === phi.ty &&
            q.aux?.ref === phi.aux?.ref &&
            q.args.every((a, i) => find(a) === phi.args[i]),
        );
        if (twin) {
          phi.to = twin;
          changed = true;
        }
      }
      const readLately = new Set<string>(),
        from = (v: Val) => same(v.aux.was ? v.g.at(-1)! : v.args[0]);
      const inField = (v: Val) =>
        !!v.g[0].aux?.ref &&
        !isView(v.g[0]) &&
        from(v) === same(v.g[0]) &&
        !v.g[0].aux.ref.optional &&
        v.imm >= v.aux.place.lo &&
        Number(v.imm) + v.aux.w <= v.aux.place.hi;
      const reach = (v: Val) =>
        inField(v)
          ? `${v.g[0].id}`
          : `${v.g[0].id} ${from(v).id} ${v.imm} ${v.aux.w} ${/store/.test(v.aux.was ?? "")} ${!v.aux.page} ${!v.aux.sentinel}`;
      for (const v of b.ins) {
        if (v.to) continue;
        v.args = v.args.map(find);
        v.g = v.g.map(find);
        if ((v.op === "assert" || v.op === "assume") && v.g[0].isConst && v.g[0].imm) {
          changed = true;
          continue;
        }
        if (
          v.op === "use" &&
          !(v.aux?.there && !v.g.at(-2)!.isConst) &&
          (!v.aux?.was
            ? v.g[0].isConst
            : (inField(v) &&
                /^(param|frame)$/.test(v.g[0].op) &&
                /^(scope|owner|row|thread|gc)$/.test(v.g[0].aux.life)) ||
              readLately.has(reach(v)))
        )
          continue;
        if (v.aux?.was || (/load/.test(v.op) && !made.has(v))) readLately.add(reach(v));
        else if (hasEffect(v) && !/^(assert|assume|fits|use|cold)$/.test(v.op)) readLately.clear();
        if (
          v.op === "fits" &&
          (v.g[1]
            ? cannotOverflow(v.aux.fits, k.range(v.g[0]), k.range(v.g[1]))
            : k.range(v.g[0])[0] >= 0n && !(k.range(v.g[0])[1] >> 63n))
        ) {
          changed = true;
          continue;
        }
        if (v.op === "assume") k.add(v.g[0], true);
        let r = rule(v);
        if (r === v) r = number(v);
        if (r === v) out.push(v);
        else {
          v.to = r;
          changed ||= !v.isConst;
        }
      }
      b.ins = out;
      const t = b.term;
      if (t.t === "br") {
        t.c = find(t.c);
        if (t.c.op === "xor" && t.c.args[1].isConst) {
          t.c = t.c.args[0];
          [t.a, t.b] = [t.b, t.a];
        }
        const yes = t.a === t.b ? true : t.c.isConst ? !!t.c.imm : k.conds.get(`${t.c.id}`);
        if (yes !== undefined) {
          if (t.a !== t.b) dropEdge(b, yes ? t.b : t.a);
          b.term = { t: "jmp", to: yes ? t.a : t.b };
          changed = true;
        }
      } else if (t.t === "switch") {
        const r = k.range((t.v = find(t.v))),
          live = t.cases.filter(c => c[0] >= r[0] && c[0] <= r[1]),
          before = b.succs;
        if (r[0] === r[1] || !live.length) b.term = { t: "jmp", to: live[0]?.[1] ?? t.def };
        else t.cases = live;
        for (const s of before)
          if (!b.succs.includes(s)) {
            dropEdge(b, s);
            changed = true;
          }
      }
    }
    resolve(f);
  }

  function tidy() {
    const n = uses(f, true);
    for (const b of f.blocks) {
      // A join of yes and no that is only branched on.
      const t = b.term;
      if (t.t === "br" && !b.ins.length && b.phis.length === 1 && t.c === b.phis[0] && n.get(t.c) === 1)
        for (const p of [...b.preds]) {
          const a = t.c.args[b.preds.indexOf(p)],
            to = a.isConst && (a.imm ? t.a : t.b);
          if (!to || to.preds.includes(p) || b.loop?.head === b) continue;
          for (const phi of to.phis) phi.args.push(phi.args[to.preds.indexOf(b)]);
          dropEdge(p, b);
          retarget(p, b, to);
          to.preds.push(p);
          changed = true;
        }
    }
    analyze(f);
    thread();
    const gone = new Set<Block>();
    for (const b of f.blocks) {
      if (gone.has(b)) continue;
      while (b.term.t === "jmp" && b.term.to.preds.length === 1 && b.term.to !== b) {
        const s = b.term.to;
        for (const phi of s.phis) phi.to = phi.args[0];
        for (const v of s.ins) v.block = b;
        b.ins.push(...s.ins);
        b.term = s.term;
        gone.add(s);
        changed = true;
        for (const x of s.succs) x.preds[x.preds.indexOf(s)] = b;
      }
    }
    f.blocks = f.blocks.filter(b => !gone.has(b));
    resolve(f);
    for (const b of f.blocks) {
      if (
        b === f.entry ||
        b.ins.length ||
        b.phis.length ||
        b.term.t !== "jmp" ||
        b.term.to === b ||
        b.preds.length !== 1
      )
        continue;
      const s = b.term.to,
        p = b.preds[0];
      if (s.preds.includes(p)) continue;
      retarget(p, b, s);
      s.preds[s.preds.indexOf(b)] = p;
      b.preds = [];
      b.term = { t: "none" };
      changed = true;
    }
    analyze(f);
  }

  /** A way into a block that decides its branch goes straight to where the branch leads. */
  function thread() {
    const users = new Map<Val, Block[]>(),
      note = (v: Val, b: Block) => (users.get(v) ?? users.set(v, []).get(v)!).push(b);
    for (const b of f.blocks) {
      for (const phi of b.phis) {
        phi.args.forEach((a, i) => note(a, b.preds[i]));
        phi.g.forEach(g => note(g, b));
      }
      for (const v of b.ins) [...v.args, ...v.g].forEach(a => note(a, b));
      termUses(b.term).forEach(a => note(a, b));
    }
    for (const b of f.blocks) {
      const t = b.term;
      if (
        t.t !== "br" ||
        !b.phis.length ||
        b.loop?.head === b ||
        b.ins.length > 4 ||
        !b.ins.every(v => isPure(v) && v.op !== "row")
      )
        continue;
      for (const p of [...b.preds]) {
        const i = b.preds.indexOf(p),
          value = (v: Val): bigint | undefined => {
            if (v.block === b && v.op === "phi") v = v.args[i];
            if (v.isConst) return unsigned(v.imm);
            if (v.block !== b || v.args.length !== 2) return;
            const [x, y] = v.args.map(value);
            if (x === undefined || y === undefined) return;
            switch (v.op) {
              case "and":
                return x & y;
              case "or":
                return x | y;
              case "xor":
                return x ^ y;
              case "eq":
                return x === y ? 1n : 0n;
              case "ne":
                return x !== y ? 1n : 0n;
              case "ltu":
                return x < y ? 1n : 0n;
              case "leu":
                return x <= y ? 1n : 0n;
              case "lt":
                return signed(x) < signed(y) ? 1n : 0n;
              case "le":
                return signed(x) <= signed(y) ? 1n : 0n;
            }
          },
          yes = value(t.c);
        if (yes === undefined) continue;
        const to = yes ? t.a : t.b,
          other = yes ? t.b : t.a,
          k = to.preds.indexOf(b);
        if (
          to.preds.includes(p) ||
          to.loop?.head === to ||
          to.phis.some(phi => phi.args[k].block === b && !phi.args[k].isConst && phi.args[k].op !== "phi")
        )
          continue;
        if (
          ![...b.phis, ...b.ins].every(
            v => users.get(v)?.every(u => u === b || (other.preds.length === 1 && dominates(other, u))) ?? true,
          )
        )
          continue;
        for (const phi of to.phis)
          phi.args.push(phi.args[k].block === b && phi.args[k].op === "phi" ? phi.args[k].args[i] : phi.args[k]);
        dropEdge(p, b);
        retarget(p, b, to);
        to.preds.push(p);
        changed = true;
        analyze(f);
        return;
      }
    }
  }

  /** What has something to prove stays until it has been proved, for what follows believes it. */
  function dead(proved = false) {
    const live = new Set<Val>(),
      work: Val[] = [],
      mark = (v: Val) => {
        if (!live.has(v)) {
          live.add(v);
          work.push(v);
        }
      };
    for (const b of f.blocks) {
      for (const v of b.ins)
        if (
          (hasEffect(v) && !(proved && v.aux?.was)) ||
          v.op === "param" ||
          (!proved && (/^(vslice|row|inner|narrow)$/.test(v.op) || (/load/.test(v.op) && !made.has(v))))
        )
          mark(v);
      termUses(b.term).forEach(mark);
    }
    while (work.length) {
      const v = work.pop()!;
      v.args.forEach(mark);
      v.g.forEach(mark);
    }
    for (const b of f.blocks) {
      b.phis = b.phis.filter(v => live.has(v));
      b.ins = b.ins.filter(v => live.has(v) && !(proved && v.aux?.was));
    }
  }
  /** Where the program reads or writes, the place has to be there and inside, whether or not the access is left. */
  const was = (v: Val) =>
    Object.assign(new Val("use", "none", [], v.pos), {
      block: v.block,
      imm: v.imm,
      g: [...v.g, v.args[0]],
      aux: { ...v.aux, was: v.op },
    });

  // ── What memory is known to hold ──
  const keyOf = (v: Val) => `${same(v.args[0]).id} ${v.imm} ${v.aux.w}`;
  const era = (v: Val) =>
    !v.aux.frozen
      ? undefined
      : v.aux.steady
        ? frozen(v.g[0].g[0])
        : !(familyOf(v.g[0]) === "constant" && same(v.args[0]).op === "sym")
          ? frozen(v.g[0])
          : undefined;
  function memory() {
    spreadCold(f);
    for (const b of [...f.blocks])
      for (const v of [...b.ins]) {
        const isStore = v.op === "store";
        if (v.to || !(isStore || v.op === "load" || v.op === "vload") || v.aux.shared || v.aux.rests) continue;
        // What lasts until the collector runs is read again afterwards, which keeps its holder until then.
        const ends = (o: Val) =>
          !v.aux.fixed &&
          (writesTo(o, v.aux.place) ||
            (/load/.test(o.op) && o.aux.shared) ||
            o.aux?.hears ||
            ((v.aux.life === "alloc" || (v.ty === "word" && v.g[0].aux?.ref?.layout.lives === "gc")) &&
              effectOf(o) === "gc"));
        const key = keyOf(v),
          w = v.aux.w,
          loopKills = (l: Loop) => [...l.blocks].some(x => x.ins.some(ends));
        const scan = (x: Block, from: number): Val | null | undefined => {
          for (let i = from - 1; i >= 0; i--) {
            const o = x.ins[i];
            if (o.to) continue;
            if (
              (o.op === v.op || o.op === "load") &&
              o.op !== "store" &&
              keyOf(o) === key &&
              !!o.aux.signed === !!v.aux.signed &&
              era(o) === era(v) &&
              mayAlias(o.aux.place, v.aux.place)
            )
              return o;
            if (o.op === "store" && keyOf(o) === key && !era(v) && mayAlias(o.aux.place, v.aux.place)) {
              const r = range(o.args[1]);
              return w === 8 || (v.aux.signed ? o.args[1].ty === "int" : r[0] >= 0n && r[1] < 1n << BigInt(8 * w))
                ? o.args[1]
                : isStore
                  ? null
                  : narrowStored(o);
            }
            if (ends(o)) return null;
          }
        };
        const narrowStored = (o: Val) => {
          const m = new Val(
            "and",
            o.args[1].ty,
            [o.args[1], konst((1n << BigInt(8 * w)) - 1n, o.args[1].ty, v)],
            v.pos,
          );
          m.block = o.block;
          o.block.ins.splice(o.block.ins.indexOf(o) + 1, 0, m);
          return m;
        };
        const entering = (x: Block) => (x.loop?.head === x ? x.preds.filter(p => !x.loop!.backs.includes(p)) : x.preds);
        const blocked = (x: Block) =>
          x === f.entry ||
          (x.loop?.head === x && loopKills(x.loop)) ||
          (same(v.args[0]).block === x && same(v.args[0]).op !== "sym" && !same(v.args[0]).isConst);
        // 0: it is there on every way in. 1: it is missing on cold ways only. 2: it is missing.
        const memo = new Map<Block, number>();
        const atEnd = (x: Block): number => {
          const s = scan(x, x.ins.length);
          return s ? 0 : s === null ? (x.cold ? 1 : 2) : atStart(x);
        };
        const atStart = (x: Block): number => {
          if (memo.has(x)) return memo.get(x)!;
          const r = blocked(x)
            ? x.cold
              ? 1
              : 2
            : entering(x).reduce((m, p) => (m === 2 ? m : Math.max(m, atEnd(p))), 0);
          memo.set(x, r);
          return r;
        };
        const built = new Map<Block, Val>();
        const as = (x: Val, where: Block, at: number): Val => {
          if (x.ty === v.ty || isStore) return x;
          if (x.isConst) return konst(v.ty === "int" ? signed(x.imm) : x.imm, v.ty, v);
          const c = new Val("cast", v.ty, [x], v.pos);
          c.aux = { wraps: true };
          c.block = where;
          where.ins.splice(at, 0, c);
          return c;
        };
        const valueAtEnd = (x: Block, to: Block): Val => {
          const s = scan(x, x.ins.length);
          if (s) return s;
          if (s === undefined && !blocked(x) && entering(x).some(p => atEnd(p) === 0 || !p.cold))
            return valueAtStart(x);
          const again = Object.assign(new Val(v.op, v.ty, [...v.args], v.pos), {
            imm: v.imm,
            g: [...v.g],
            aux: v.aux,
            block: x,
          });
          x.ins.push(again);
          made.add(again);
          return again;
        };
        const valueAtStart = (x: Block): Val => {
          if (built.has(x)) return built.get(x)!;
          const ps = entering(x),
            raw = ps.map(p => valueAtEnd(p, x)),
            vals = raw.every(a => a.ty === raw[0].ty) ? raw : raw.map((a, i) => as(a, ps[i], ps[i].ins.length));
          let r = vals[0];
          if (vals.some(a => a !== r)) {
            if (ps.length !== x.preds.length) throw new Error("a loop with two ways in");
            const old = r.ty === v.ty || isStore ? undefined : x.phis.find(p => p.args.every((a, i) => a === vals[i]));
            r =
              old ??
              Object.assign(new Val("phi", r.ty, vals, v.pos), {
                block: x,
                aux: r.ty !== v.ty && !isStore ? {} : v.aux.ref ? { ref: v.aux.ref } : { range: v.aux.range },
              });
            if (!old) x.phis.push(r);
          }
          built.set(x, r);
          return r;
        };
        const local = scan(b, b.ins.indexOf(v));
        if (isStore) {
          // What is there already need not be written, and what is written again unseen need not have been.
          const held =
            local ??
            (local === undefined && atStart(b) === 0 && !b.phis.length && b.preds.length === 1
              ? valueAtStart(b)
              : undefined);
          if (held && same(held) === same(v.args[1]) && !v.aux.init) {
            const left = was(v);
            left.g.splice(-1, 0, v.args[1]);
            left.aux.there = true;
            b.ins.splice(b.ins.indexOf(v), 1, left);
            changed = true;
            continue;
          }
          for (let i = b.ins.indexOf(v) - 1; i >= 0; i--) {
            const o = b.ins[i];
            if (o.op === "store" && keyOf(o) === key && mayAlias(o.aux.place, v.aux.place)) {
              b.ins.splice(i, 1, was(o));
              changed = true;
              break;
            }
            if (
              (effectOf(o) && effectOf(o) !== "pure") ||
              o.aux?.shared ||
              (/load/.test(o.op) && mayAlias(o.aux.place, v.aux.place))
            )
              break;
          }
          continue;
        }
        let got = local ? as(local, b, b.ins.indexOf(v)) : undefined;
        if (local === undefined) {
          const state = atStart(b),
            outside = (g: Val) =>
              g.isConst ||
              (g.block !== b &&
                dominates(g.block, b) &&
                [...memo.keys()].every(x => x !== g.block && dominates(g.block, x)));
          if (state === 0 || (state === 1 && !b.cold && [...v.g, ...v.args].every(outside)))
            got = as(valueAtStart(b), b, b.ins.indexOf(v));
        }
        if (!got) continue;
        if (v.aux.ref && !got.isConst) {
          v.aux = {
            ref: v.aux.ref,
            life: v.aux.life,
            range: v.aux.range,
            deps: [],
            again: { base: v.args[0], offset: v.imm, fixed: v.aux.fixed, place: v.aux.place },
            name: "again",
          };
          v.op = "narrow";
          v.g = [...v.g, v.args[0]];
          v.args = [got];
          v.imm = 0n;
        } else {
          v.to = got;
          if (!made.has(v)) b.ins.splice(b.ins.indexOf(v), 0, was(v));
        }
        changed = true;
      }
    resolve(f);
  }

  function preheaders() {
    for (const l of f.loops) {
      const outside = l.head.preds.filter(p => !l.backs.includes(p));
      if (outside.length === 1 && outside[0].succs.length === 1) continue;
      if (outside.length === 1) {
        f.blocks.push(splitEdge(outside[0], l.head));
        continue;
      }
      const pre = new Block(),
        at = outside.map(p => l.head.preds.indexOf(p));
      pre.preds = outside;
      pre.term = { t: "jmp", to: l.head };
      for (const phi of l.head.phis) {
        const q = Object.assign(
          new Val(
            "phi",
            phi.ty,
            at.map(i => phi.args[i]),
            phi.pos,
          ),
          { block: pre, aux: phi.aux, g: phi.g },
        );
        pre.phis.push(q);
        (phi as any).pre = q;
      }
      for (const q of pre.phis) q.g = q.g.map(g => (g as any).pre ?? g);
      for (const phi of l.head.phis) phi.args = [(phi as any).pre, ...phi.args.filter((_, i) => !at.includes(i))];
      for (const p of outside) retarget(p, l.head, pre);
      l.head.preds = [pre, ...l.head.preds.filter(p => !outside.includes(p))];
      f.blocks.push(pre);
    }
    analyze(f);
  }
  /** Constants leave the loops that can keep them in a register. */
  function hoist() {
    for (const l of f.loops.toReversed()) {
      if ([...l.blocks].some(b => !b.cold && b.ins.some(v => v.op === "call" || v.op === "jsenter"))) continue;
      const pre = l.head.preds.find(p => !l.backs.includes(p))!;
      for (const b of f.blocks)
        if (l.blocks.has(b) && !b.cold)
          b.ins = b.ins.flatMap(v => {
            const movable =
              v.op === "vconst" ||
              v.op === "vzero" ||
              (v.op === "load" && v.aux.fixed && !isView(v.g[0])) ||
              (isPure(v) &&
                v.ty !== "bool" &&
                v.op !== "cast" &&
                !(PARTIAL[v.op] && !v.args[PARTIAL[v.op][0]].isConst) &&
                l.backs.every(x => dominates(b, x)));
            if (
              !movable ||
              ![...v.args, ...v.g].every(a => a.isConst || !l.blocks.has(a.block)) ||
              (wary &&
                (v.op === "row" ||
                  (/^(add|sub|mul)$/.test(v.op) && !cannotOverflow(v.op, range(v.args[0]), range(v.args[1])))))
            )
              return [v];
            if (/^(add|sub|mul)$/.test(v.op)) pre.ins.push(fits(v, pre));
            const left = v.op === "load" ? [was(v)] : [];
            v.block = pre;
            pre.ins.push(v);
            return left;
          });
    }
  }
  /** The zeros of a new object are written 16 or 32 bytes at a time. */
  function widen() {
    for (const b of f.blocks)
      for (let i = 0; i < b.ins.length; i++) {
        const v = b.ins[i],
          zero = (x: Val) =>
            x.op === "store" &&
            x.aux.init &&
            x.args[1].isConst &&
            !x.args[1].imm &&
            x.args[0] === v.args[0] &&
            x.g[0] === v.g[0];
        if (!zero(v)) continue;
        const run = [v];
        let end = Number(v.imm) + v.aux.w;
        for (let j = i + 1; j < b.ins.length && !effectOf(b.ins[j]) && !/load/.test(b.ins[j].op); j++)
          if (zero(b.ins[j]) && Number(b.ins[j].imm) === end) {
            run.push(b.ins[j]);
            end += b.ins[j].aux.w;
          } else if (/store/.test(b.ins[j].op)) break;
        const total = end - Number(v.imm);
        if (total < 16) continue;
        const w = total >= 48 || (total >= 32 && b.ins.some(x => x.ty === "v32")) ? 32 : 16,
          z = Object.assign(new Val("vzero", w === 16 ? "v16" : "v32", [], v.pos), { block: b }),
          out = [z];
        for (let o = 0; o < total; o += w)
          out.push(
            Object.assign(new Val("vstore", "none", [v.args[0], z], v.pos), {
              block: b,
              imm: v.imm + BigInt(Math.min(o, total - w)),
              g: v.g,
              aux: {
                w,
                init: true,
                benign: v.aux.benign,
                place: {
                  family: v.aux.place.family,
                  lo: Math.min(...run.map(x => x.aux.place.lo)),
                  hi: Math.max(...run.map(x => x.aux.place.hi)),
                },
                parts: run.map(x => x.aux.place),
                name: "zeros",
              },
            }),
          );
        b.ins = [...b.ins.slice(0, i), ...out, ...b.ins.slice(i).filter(x => !run.includes(x))];
      }
  }

  const rounds = () => {
    for (let n = 0; n < 40; n++) {
      changed = false;
      simplify();
      tidy();
      dead();
      preheaders();
      const c = changed;
      changed = false;
      memory();
      if (!c && !changed) break;
    }
  };
  // What lasts how long is looked at before anything that has been read or written is moved or left out.
  for (let n = 0; n < 40; n++) {
    changed = false;
    simplify();
    tidy();
    dead();
    preheaders();
    if (!changed) break;
  }
  asWritten();
  rounds();
  const young = fresh(f);
  for (const b of f.blocks)
    b.ins = b.ins.filter(
      v =>
        v.op !== "barrier" ||
        !(young.has(v) || bits(v.args[1])[1] & 0xfffe000000000002n || (v.args[1].isConst && !v.args[1].imm)),
    );
  spreadCold(f);
  hoist();
  rounds();
  widen();
  simplify();
  dead();
  spreadCold(f);
  analyze(f);
  return { konst, rounds, dead };
}
