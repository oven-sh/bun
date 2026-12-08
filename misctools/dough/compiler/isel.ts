// Chooses instructions. Their operands are still values. Nothing here is trusted: validate.ts checks what comes out.
import { bits, type Block, type FrameObject, type Func, M64, range, signed, termUses, unsigned, Val } from "./ir.ts";
import { changes } from "./meaning.ts";
import type { Plan } from "./plans.ts";
import { fits32, negate, R10, R8, R9, RAX, RBP, RCX, RDI, RDX, RSI, RSP } from "./x64.ts";

export type VMem = {
  base?: Val;
  index?: Val;
  scale: number;
  disp: number;
  sym?: string;
  frame?: FrameObject;
  phys?: number;
};
export type Src = Val | { imm: bigint } | { sym: string; off: number } | { m: VMem } | { r: number };
/** `two` overwrites its first source. `memory` is the source that may be read from where it is kept. */
export type MI = {
  op: string;
  w: number;
  d?: Val;
  s: Src[];
  two?: boolean;
  swaps?: boolean;
  lea?: boolean;
  memory?: number;
  aligned?: boolean;
  count?: boolean;
  cc?: string;
  keepFlags?: boolean;
  fixed?: number[];
  result?: number;
  clobbers?: number;
  target?: Src;
  from?: Val;
};
export type MB = { b: Block; ins: MI[]; cc?: string; freq: number; inherits?: boolean };
export const ARGS = [RDI, RSI, RDX, RCX, R8, R9],
  SYS = [RAX, RDI, RSI, RDX, R10, R8, R9];
export const mask = (...r: number[]) => r.reduce((m, x) => m | (1 << x), 0),
  VECTORS = 0xffff0000 | 0,
  CALL = mask(0, 1, 2, 6, 7, 8, 9, 10, 11) | VECTORS;
/** The allocator counts registers from 0 to 31, and vectors from `vectors` on. `real` is what the machine calls them. */
export type Target = {
  vectors: number;
  usable: number;
  saved: number[];
  args: number[];
  sys: number[];
  call: number;
  results: number[];
  real: (r: number) => number;
  callee: (symbol: string) => Custom;
  kept: Val[];
};
export type Custom = {
  args: number[];
  results: number[];
  keeps: number[];
  back: boolean;
  dirty?: boolean;
  soils?: boolean;
};
export const isVector = (v: Val) => v.ty === "v16" || v.ty === "v32",
  isFree = (v: Val) => /^(const|sym|frame|link|vconst|vzero)$/.test(v.op);
export const isVal = (s: Src): s is Val => s instanceof Val;
export const usesOf = (m: MI): Val[] =>
  [...m.s, ...(m.target ? [m.target] : [])].flatMap(s =>
    isVal(s) ? [s] : "m" in s ? ([s.m.base, s.m.index].filter(x => x) as Val[]) : [],
  );
/** Where the record of an entry into JavaScript is, from rbp, and the frame of the function that is called, from rsp. */
export const RECORD = -0x50;
export const magic = (d: bigint, max: bigint) => {
  for (let s = 0n; ; s++) {
    const c = ((1n << s) + d - 1n) / d;
    if ((c * d - (1n << s)) * max < 1n << s) return [c, s];
  }
};

export function select(
  f: Func,
  pool: (v: bigint) => string,
  vm: { topCallFrame: number },
  callee: Target["callee"],
): Map<Block, MB> {
  const count = new Map<Val, number>(),
    asAddress = new Map<Val, number>(),
    asCondition = new Map<Val, number>(),
    at = new Map<Val, number>(),
    bump = (m: Map<Val, number>, v: Val) => m.set(v, (m.get(v) ?? 0) + 1);
  const consts = new Map<string, Val>(),
    one = (v: Val) => {
      if (!isFree(v)) return v;
      const k = `${v.op} ${unsigned(v.imm)} ${v.op === "sym" ? v.aux : v.op === "frame" ? f.frames.indexOf(v.aux) : v.op === "vconst" ? v.aux.name : v.op === "vzero" ? v.ty : ""}`;
      if (!consts.has(k)) consts.set(k, v);
      return consts.get(k)!;
    };
  const make = (op: string, ty: Val["ty"], args: Val[], more: object = {}) =>
      Object.assign(new Val(op, ty, args, f.entry.pos!), more),
    K = (imm: bigint) => one(make("const", "word", [], { imm }));
  for (const b of f.blocks) {
    b.ins = b.ins.filter(v => !isFree(v));
    for (const v of [...b.phis, ...b.ins]) v.args = v.args.map(one);
    const t = b.term;
    if (t.t === "ret" && t.v) {
      t.v = one(t.v);
      t.more &&= one(t.more);
    } else if (t.t === "tail") t.args = t.args.map(one);
    b.ins.forEach((v, i) => at.set(v, i));
    for (const v of [...b.phis, ...b.ins])
      v.args.forEach((a, i) => {
        bump(count, a);
        if (!i && /^v?(load|store)$/.test(v.op)) bump(asAddress, a);
        if (!i && v.op === "select") bump(asCondition, a);
      });
    termUses(t).forEach(a => bump(count, a));
    if (t.t === "br") bump(asCondition, t.c);
  }
  // A comparison is made again wherever it decides something, so its operands are used once for each.
  const isCompare = (v: Val) => /^(eq|ne|lt|le|ltu|leu|inset|within|bit)$/.test(v.op),
    needed = new Set<Val>();
  const again = new Set<Val>();
  for (const b of f.blocks)
    for (const v of b.ins)
      if (isCompare(v) && count.get(v)! > 1) {
        const [x, y] = v.args,
          test = /eq|ne/.test(v.op) && x.op === "and" && count.get(x) === 1 && x.args[1].isConst && y.isConst && !y.imm;
        if (test) again.add(x);
        for (let k = 1; k < count.get(v)!; k++) (test ? x.args : v.args).forEach(a => bump(count, a));
      }
  const single = (v: Val) => count.get(v) === 1,
    u32 = (v: Val) => {
      const [lo, hi] = range(v);
      return (lo >= 0n && hi < 1n << 32n) || bits(v)[0] >> 32n === 0xffffffffn;
    };
  const within = (v: Val, w: number) => {
      const [lo, hi] = range(v);
      return lo >= 0n && hi < 1n << BigInt(8 * w);
    },
    isAdd = (v: Val) =>
      v.op === "add" || v.op === "addw" || (v.op === "or" && (bits(v.args[0])[0] | bits(v.args[1])[0]) === M64);
  const factor = (v: Val): [Val, bigint] | undefined =>
    /^mulw?$/.test(v.op) && v.args[1].isConst
      ? [v.args[0], v.args[1].imm]
      : v.op === "shl" && v.args[1].isConst
        ? [v.args[0], 1n << v.args[1].imm]
        : undefined;
  /** The next turn of a loop cannot have it before this one has. */
  const waits = (v: Val) => {
    const seen = new Set<Val>(v.block.loop ? v.args : []);
    for (const x of seen) if (x.block?.loop && seen.size < 200) x.args.forEach(a => seen.add(a));
    return seen.has(v);
  };
  const out = new Map<Block, MB>(),
    made = new Set<Val>();

  for (const b of f.blocks.toReversed()) {
    let seq: MI[] = [],
      here = b.ins.length;
    const all: MI[][] = [],
      emit = (m: MI) => {
        seq.push(m);
        if (m.d) made.add(m.d);
        for (const u of usesOf(m)) needed.add(u);
        return m;
      };
    const sinks = (v: Val) =>
      v.block === b &&
      b.ins
        .slice(at.get(v)! + 1, here)
        .every(
          x =>
            !/^(call|sys|jsenter)$/.test(x.op) &&
            (!/store/.test(x.op) || !changes(x, v)) &&
            !((v.aux.shared || x.aux?.shared) && /load/.test(x.op)),
        );
    const folds = (v: Val, w?: number) =>
      v.op === "load" && single(v) && !v.aux.signed && (w === undefined || v.aux.w === w) && sinks(v);
    const near = (v: Val) => single(v) && v.block === b;

    const address = (root: Val, disp: bigint, whole = false, urgent = false): VMem => {
      const m: VMem = { scale: 1, disp: Number(disp) },
        parts: Val[] = [];
      const take = (v: Val, top: boolean, depth: number) => {
        if (v.isConst && fits32(signed(v.imm) + BigInt(m.disp))) m.disp += Number(signed(v.imm));
        else if (v.op === "sym" && !m.sym && !m.frame) m.sym = v.aux;
        else if (v.op === "frame" && !m.frame && !m.sym) {
          m.frame = v.aux;
          m.disp += Number(v.imm);
        } else if (
          isAdd(v) &&
          depth < 4 &&
          ((top && (whole || (urgent && v.block === b && !v.args.some(a => a.isConst)))) ||
            single(v) ||
            (v.args[1].isConst && fits32(signed(v.args[1].imm)) && (needed.has(v.args[0]) || isFree(v.args[0]))) ||
            (top && asAddress.get(v) === count.get(v) && (count.get(v)! <= 3 || v.args[1].isConst)))
        )
          v.args.forEach(a => take(a, false, depth + 1));
        else parts.push(v);
      };
      take(root, true, 0);
      if (!parts.length && !m.sym && !m.frame) return { base: K(BigInt(m.disp)), scale: 1, disp: 0 };
      if (parts.length + +!!m.frame > 2)
        return whole
          ? { base: root.args[0], index: root.args[1], scale: 1, disp: Number(disp) }
          : { base: root, scale: 1, disp: Number(disp) };
      const k = parts.findIndex(
        p => single(p) && factor(p) && [2n, 4n, 8n, 6n, 10n, 12n, 18n, 20n, 24n, 36n, 40n, 72n].includes(factor(p)![1]),
      );
      if (k >= 0) {
        let [x, n] = factor(parts.splice(k, 1)[0])!;
        const odd = [9n, 5n, 3n].find(o => n % o === 0n);
        if (odd) {
          const t = ((root as any).scaled ??= make("mulw", "word", [x, K(odd)], { block: root.block }));
          x = t;
          n /= odd;
        } else if (isAdd(x) && single(x) && x.args[1].isConst && fits32(signed(x.args[1].imm) * n)) {
          m.disp += Number(signed(x.args[1].imm) * n);
          x = x.args[0];
        }
        m.index = x;
        m.scale = Number(n);
        m.base = parts[0];
      } else if (m.frame) m.index = parts[0];
      else [m.base, m.index] = parts;
      return m;
    };
    const mem = (v: Val, skip = 0): Src => ({
      m: address(v.args[0], v.imm + BigInt(skip), false, v.op === "load" && waits(v)),
    });
    const imm = (v: Val, w = 8): Src | undefined =>
      v.isConst && (w < 8 || fits32(signed(v.imm)))
        ? { imm: w < 8 ? BigInt.asUintN(8 * w, v.imm) : signed(v.imm) }
        : v.op === "sym" && w === 8
          ? { sym: v.aux, off: 0 }
          : undefined;
    const inPool = (v: Val): Src => ({ m: { scale: 1, disp: 0, sym: pool(unsigned(v.imm)) } });
    const temp = (op: string, args: Val[], ty: Val["ty"] = "word", more = {}) =>
      make(op, ty, args, { block: b, ...more });

    /** `a op c`, with the result in `d`. */
    const alu = (op: string, d: Val, a: Val, c: Val, narrow = false) => {
      const swaps = op !== "sub";
      if (swaps && (a.isConst || (folds(a, 8) && !folds(c, 8) && !imm(c)))) [a, c] = [c, a];
      if (c.isConst) {
        const small = unsigned(c.imm) < 1n << 32n && (op === "and" || (/x?or/.test(op) && u32(a)));
        if (small || narrow) return emit({ op, w: 4, d, s: [a, imm(c, 4)!], two: true });
        if (imm(c)) return emit({ op, w: 8, d, s: [a, imm(c)!], two: true });
        return emit({ op, w: 8, d, s: [a, inPool(c)], two: true });
      }
      if (folds(c, 8)) return emit({ op, w: 8, d, s: [a, mem(c)], two: true });
      if (/x?or/.test(op) && u32(a) && folds(c, 4)) return emit({ op, w: 4, d, s: [a, mem(c)], two: true });
      return emit({ op, w: 8, d, s: [a, c], two: true, swaps, memory: 1 });
    };
    /** Joins everything that is or-ed together. Says whether the flags tell if the result is 0. */
    const ors = (v: Val): boolean => {
      const leaves: Val[] = [],
        walk = (x: Val) => {
          if (x === v || (x.op === "or" && near(x))) x.args.forEach(walk);
          else leaves.push(x);
        };
      walk(v);
      const rank = (x: Val) =>
        x.isConst ? (u32(x) ? 3.5 : 6) : folds(x) ? { 1: 1, 2: 2, 4: 3, 8: 5 }[x.aux.w as number]! : u32(x) ? 0 : 4;
      leaves.sort((x, y) => rank(x) - rank(y));
      // A wide constant takes an instruction of its own, and then a load takes none.
      if (rank(leaves.at(-1)!) === 6 && !imm(leaves.at(-1)!) && leaves.every(x => rank(x) >= 5))
        leaves.unshift(leaves.pop()!);
      let [acc] = leaves,
        width = (x: Val) => (within(x, 1) ? 1 : within(x, 2) ? 2 : u32(x) ? 4 : 8),
        wide = width(acc),
        last = 8;
      for (const [i, x] of leaves.slice(1).entries()) {
        const d = i === leaves.length - 2 ? v : temp("or", [acc, x]);
        last = folds(x) ? x.aux.w : wide <= 4 && u32(x) ? 4 : 8;
        emit({
          op: "or",
          w: last,
          d,
          s: [acc, folds(x) ? mem(x) : x.isConst ? (imm(x, last) ?? inPool(x)) : x],
          two: true,
          swaps: !folds(x) && !x.isConst,
          memory: last === 8 ? 1 : undefined,
        });
        acc = d;
        wide = Math.max(wide, width(x));
      }
      return last >= wide;
    };
    /** The same is done to two words with what lies side by side in memory: it is done to both at once. */
    const paired = (v: Val) => {
      type Part = { first: Val; then: [string, Val][] };
      const apart = (x: Val): Part | undefined => {
        if (folds(x, 8)) return { first: x, then: [] };
        if (/^(x?or|and)$/.test(x.op) && near(x))
          for (const [p, q] of [x.args, x.args.toReversed()]) {
            const r = folds(q, 8) && q.aux.name !== "bytes" && apart(p);
            if (r) return { first: r.first, then: [...r.then, [x.op, q]] };
          }
      };
      let [p, q] = v.args.map(apart);
      if (!p || !q || p.then.length < 2 || p.then.length !== q.then.length || p.then.at(-1)![0] !== "and") return false;
      if (p.then[0][1].imm > q.then[0][1].imm) [p, q] = [q, p];
      if (
        !p.then.every(([op, x], i) => {
          const [other, y] = q!.then[i];
          return op === other && x.args[0] === y.args[0] && x.imm + 8n === y.imm;
        })
      )
        return false;
      const low = temp("plan", [], "v16");
      let both = temp("plan", [], "v16");
      emit({ op: "vmovq", w: 16, d: low, s: [mem(p.first)] });
      emit({ op: "vmovhps", w: 16, d: both, s: [low, mem(q.first)] });
      for (const [op, x] of p.then.slice(0, -1)) {
        const d = temp("plan", [], "v16");
        emit({ op: `vp${op}`, w: 16, d, s: [both, mem(x)] });
        both = d;
      }
      emit({ op: "vptest", w: 16, s: [both, mem(p.then.at(-1)![1])] });
      return true;
    };
    /** Sets the flags, and says which of them tell that `c` holds. */
    const flags = (c: Val): string => {
      if (!isCompare(c)) {
        emit({ op: "test", w: 1, s: [c, c] });
        return "ne";
      }
      if (c.op === "inset") {
        emit({ op: "cmp", w: 1, s: [{ m: { scale: 1, disp: 0, sym: c.aux.table, base: c.args[0] } }, { imm: 0n }] });
        return "ne";
      }
      if (c.op === "bit") {
        emit({ op: "bt", w: 4, s: c.args });
        return "b";
      }
      if (c.op === "within") {
        const t = temp("addw", [c.args[0], K(-c.aux.lo)]);
        emit({ op: "add", w: 8, d: t, s: [c.args[0], { imm: -c.aux.lo }], two: true, lea: true });
        emit({ op: "cmp", w: 8, s: [t, { imm: c.aux.hi - c.aux.lo }] });
        return "be";
      }
      let [x, y] = c.args,
        cc = { eq: "e", ne: "ne", lt: "l", le: "le", ltu: "b", leu: "be" }[c.op]!;
      const flip = () => {
          [x, y] = [y, x];
          cc = ({ l: "g", le: "ge", g: "l", ge: "le", b: "a", be: "ae", a: "b", ae: "be" } as any)[cc] ?? cc;
        },
        plain = () => (cc = ({ l: "b", le: "be", g: "a", ge: "ae" } as any)[cc] ?? cc);
      if (x.isConst || x.op === "sym" || x.op === "sp") flip();
      const equality = cc === "e" || cc === "ne";
      if (equality && y.isConst && x.op === "and" && near(x) && x.args[1].isConst && y.imm) {
        const m = unsigned(x.args[1].imm);
        if (!(m & (m + 1n)) && m < 1n << 31n && y.imm <= m && !folds(x.args[0])) {
          const t = temp("addw", [x.args[0], K(-y.imm)]);
          emit({ op: "add", w: 4, d: t, s: [x.args[0], { imm: BigInt.asUintN(32, -y.imm) }], two: true, lea: true });
          emit({ op: "test", w: m < 256n ? 1 : 4, s: [t, { imm: m }] });
          return cc;
        }
      }
      if (equality && y.isConst && !y.imm) {
        if (x.op === "and" && (near(x) || again.has(x))) {
          let [p, q] = x.args;
          if (q.isConst && q.imm === 1n && p.op === "shr" && near(p) && !p.args[1].isConst) {
            emit({ op: "bt", w: 8, s: p.args });
            return cc === "e" ? "ae" : "b";
          }
          if (
            !f.old &&
            near(x) &&
            [
              [p, q],
              [q, p],
            ].some(
              ([r, s]) =>
                near(s) &&
                s.args[1]?.isConst &&
                unsigned(s.args[1].imm) === M64 &&
                (s.op === "addw" ? s.args[0] === r : s.op === "xor" && !r.isConst),
            )
          ) {
            value(x);
            return cc;
          }
          if (q.isConst) {
            const m = unsigned(q.imm),
              lane = [0, 1, 2, 3, 4, 5, 6, 7].find(k => (m & ~(255n << BigInt(8 * k))) === 0n);
            if (folds(p) && lane !== undefined && lane < p.aux.w)
              emit({ op: "test", w: 1, s: [mem(p, lane), { imm: m >> BigInt(8 * lane) }] });
            else if (m < 1n << 32n && (!folds(p) || p.aux.w >= 4))
              emit({ op: "test", w: m < 256n ? 1 : 4, s: [folds(p) ? mem(p) : p, { imm: m }], memory: 0 });
            else if (imm(q)) emit({ op: "test", w: 8, s: [p, imm(q)!], memory: 0 });
            else emit({ op: "test", w: 8, s: folds(p, 8) ? [q, mem(p)] : [p, inPool(q)] });
          } else {
            if (folds(p, 8)) [p, q] = [q, p];
            emit({ op: "test", w: 8, s: [p, folds(q, 8) ? mem(q) : q] });
          }
          return cc;
        }
        if (x.op === "or" && near(x) && !f.old && paired(x)) return cc;
        if (x.op === "or" && near(x)) {
          if (!ors(x)) emit({ op: "test", w: 8, s: [x, x] });
          return cc;
        }
        if (x.op === "bzhi" && near(x)) {
          value(x);
          return cc;
        }
        if (/^(xor|subw?)$/.test(x.op) && near(x)) [x, y] = x.args;
      }
      if (y.op === "sp") {
        emit({ op: "cmp", w: 8, s: [folds(x, 8) ? mem(x) : x, { r: RSP }] });
        return cc;
      }
      const i32 = (v: Val) => {
          const [lo, hi] = range(v);
          return lo >= -(1n << 31n) && hi < 1n << 31n;
        },
        loaded = (p: Val, q: Val) =>
          p.op === "load" &&
          single(p) &&
          sinks(p) &&
          (p.aux.w === 8 || (p.aux.signed ? i32(q) && !/^[ab]/.test(cc) : within(q, p.aux.w)));
      if (!loaded(x, y) && loaded(y, x)) flip();
      if (loaded(x, y)) {
        if (x.aux.w < 8 && !x.aux.signed) plain();
        emit({ op: "cmp", w: x.aux.w, s: [mem(x), imm(y, x.aux.w) ?? y] });
        return cc;
      }
      if (y.isConst && !y.imm && /^(e|ne|l|ge|g|le)$/.test(cc)) {
        emit({ op: "test", w: u32(x) && equality ? 4 : 8, s: [x, x], memory: 0 });
        return cc;
      }
      if (u32(x) && u32(y)) {
        plain();
        emit({ op: "cmp", w: 4, s: [x, imm(y, 4) ?? y], memory: y.isConst ? 0 : 1 });
        return cc;
      }
      emit({
        op: "cmp",
        w: 8,
        s: [x, imm(y) ?? (y.isConst ? inPool(y) : y)],
        memory: y.isConst ? (imm(y) ? 0 : undefined) : 1,
      });
      return cc;
    };
    const vector = (op: string, d: Val, x: Val, y: Val, swaps: boolean) => {
      if (f.old)
        return emit({
          op,
          w: 16,
          d,
          s: swaps && isFree(x) ? [y, x] : [x, y],
          two: true,
          swaps: swaps && !isFree(x) && !isFree(y),
          memory: 1,
          aligned: true,
        });
      const loads = (v: Val) => v.op === "vload" && single(v) && sinks(v);
      if (swaps && (loads(x) || (isFree(x) && !loads(y)))) [x, y] = [y, x];
      emit({ op, w: d.ty === "v16" ? 16 : 32, d, s: [x, loads(y) ? mem(y) : y], memory: 1 });
    };
    const plan = (p: Plan, v: Val) => {
      const ty = v.aux.w === 16 ? "v16" : "v32",
        r: Val[] = [],
        get = (n: string) => (n === "x" ? v.args[0] : n[0] === "t" ? v.args[+n.slice(1) + 1] : r[+n.slice(1)]);
      const times = p.steps.flatMap(s => [s.a, s.b]).filter(n => n === "x").length;
      count.set(v.args[0], count.get(v.args[0])! + Math.max(times, 1) - 1);
      for (const s of p.steps) {
        const d = temp("plan", [], ty);
        if (s.op === "hi") {
          const t = temp("plan", [], ty);
          emit({ op: "vpsrlw", w: v.aux.w, d: t, s: [get(s.a), { imm: 4n }], two: f.old });
          vector("vpand", d, t, get(s.b), true);
        } else
          vector(
            {
              shuf: "vpshufb",
              and: "vpand",
              or: "vpor",
              eq: "vpcmpeqb",
              minu: "vpminub",
              maxu: "vpmaxub",
              add: "vpaddb",
              gt: "vpcmpgtb",
              subus: "vpsubusb",
              addus: "vpaddusb",
            }[s.op],
            d,
            get(s.a),
            get(s.b),
            !/shuf|gt|subus/.test(s.op),
          );
        r.push(d);
      }
      movemask(v, r.at(-1) ?? v.args[0], p.invert);
    };
    const movemask = (v: Val, x: Val, invert: boolean) => {
      const d = invert ? temp("plan", []) : v;
      emit({ op: "vpmovmskb", w: v.aux.w, d, s: [x] });
      if (invert)
        emit(
          v.aux.w === 32
            ? { op: "not", w: 4, d: v, s: [d], two: true }
            : { op: "xor", w: 4, d: v, s: [d, { imm: 0xffffn }], two: true },
        );
    };
    const value = (v: Val): unknown => {
      const [x, y, z] = v.args,
        op = v.op;
      if (isCompare(v)) return emit({ op: "set", w: 1, d: v, s: [], cc: flags(v), keepFlags: true });
      if (isAdd(v)) {
        if (folds(x, 8) || folds(y, 8)) return alu("add", v, x, y);
        const whole = address(v, 0n, true),
          m =
            whole.index && whole.disp && whole.scale === 1 && !isFree(x) && !isFree(y) && waits(v)
              ? ({ base: x, index: y, scale: 1, disp: 0 } as VMem)
              : whole;
        if (m.base && !m.sym && !m.frame && m.scale === 1 && !(m.index && m.disp))
          return emit({
            op: "add",
            w: 8,
            d: v,
            s: [m.base, m.index ?? { imm: BigInt(m.disp) }],
            two: true,
            swaps: !!m.index,
            lea: true,
            memory: 1,
          });
        return emit({ op: "lea", w: 8, d: v, s: [{ m }] });
      }
      switch (op) {
        case "param":
          return;
        case "same":
          return emit({ op, w: 8, d: v, s: [x], two: true });
        case "reserve":
          return emit({ op: "lea", w: 8, d: v, s: [{ m: { phys: RBP, scale: 1, disp: RECORD } }] });
        case "keep":
          return isFree(x) || emit({ op: "keep", w: 8, s: [x] });
        case "sub":
        case "subw":
          return x.isConst && !x.imm
            ? emit({ op: "neg", w: 8, d: v, s: [y], two: true })
            : y.isConst && fits32(-signed(y.imm))
              ? emit({ op: "add", w: 8, d: v, s: [x, { imm: -signed(y.imm) }], two: true, lea: true })
              : alu("sub", v, x, y);
        case "or": {
          for (const [p, q] of [
            [x, y],
            [y, x],
          ])
            if (q.op === "shl" && near(q) && q.args[0].isConst && q.args[0].imm === 1n && !q.args[1].isConst)
              return emit({ op: "bts", w: 8, d: v, s: [p, q.args[1]], two: true });
          return ors(v);
        }
        case "xor":
          return y.isConst && unsigned(y.imm) === M64
            ? emit({ op: "not", w: 8, d: v, s: [x], two: true })
            : alu(op, v, x, y);
        case "and": {
          if (!f.old)
            for (const [p, q] of [
              [x, y],
              [y, x],
            ]) {
              if (q.op === "addw" && near(q) && q.args[0] === p && q.args[1].isConst && unsigned(q.args[1].imm) === M64)
                return emit({ op: "blsr", w: 8, d: v, s: [p] });
              if (q.op === "xor" && near(q) && q.args[1].isConst && unsigned(q.args[1].imm) === M64 && !p.isConst)
                return emit({ op: "andn", w: 8, d: v, s: [q.args[0], folds(p, 8) ? mem(p) : p], memory: 1 });
            }
          const m = y.isConst ? unsigned(y.imm) : -1n,
            w = { 255: 1, 65535: 2, 4294967295: 4 }[String(m)];
          if (w)
            return emit({
              op: w === 4 ? "mov" : "movzx",
              w,
              d: v,
              s: [folds(x) && x.aux.w >= w ? mem(x) : x],
              memory: 0,
            });
          if (
            !f.old &&
            x.op === "shr" &&
            near(x) &&
            x.args[1].isConst &&
            y.isConst &&
            m < 1n << 32n &&
            m >> (64n - x.args[1].imm) === 0n
          ) {
            const t = temp("ror", x.args);
            emit({
              op: "rorx",
              w: 8,
              d: t,
              s: [folds(x.args[0], 8) ? mem(x.args[0]) : x.args[0], { imm: x.args[1].imm }],
              memory: 0,
            });
            return emit({ op: "and", w: 4, d: v, s: [t, { imm: m }], two: true });
          }
          if (y.isConst && !imm(y) && m >= 1n << 32n && folds(x, 8))
            return emit({ op, w: 8, d: v, s: [y, mem(x)], two: true });
          return alu(op, v, x, y);
        }
        case "mul":
        case "mulw":
        case "shl": {
          if (!y.isConst && op === "shl" && f.old)
            return x.isConst && x.imm === 1n
              ? emit({ op: "bts", w: 8, d: v, s: [K(0n), y], two: true })
              : emit({ op, w: 8, d: v, s: [x, y], two: true, count: true });
          if (!y.isConst)
            return op === "shl"
              ? emit({ op: "shlx", w: 8, d: v, s: [folds(x, 8) ? mem(x) : x, y], memory: 0 })
              : alu("imul", v, x, y);
          const n = op === "shl" ? 1n << y.imm : unsigned(y.imm);
          if (n === 3n || n === 5n || n === 9n)
            return emit({ op: "lea", w: 8, d: v, s: [{ m: { base: x, index: x, scale: Number(n) - 1, disp: 0 } }] });
          if (!(n & (n - 1n)))
            return emit({
              op: "shl",
              w: 8,
              d: v,
              s: [x, { imm: BigInt(n.toString(2).length - 1) }],
              two: true,
              lea: n <= 8n,
            });
          return imm(y)
            ? emit({ op: "imul", w: 8, d: v, s: [folds(x, 8) ? mem(x) : x, imm(y)!], memory: 0 })
            : single(x)
              ? alu("imul", v, x, y)
              : emit({ op: "imul", w: 8, d: v, s: [y, x], two: true, memory: 1 });
        }
        case "div": {
          const [c, s] = magic(y.imm, range(x)[1] < 0xffffffffn ? range(x)[1] : 0xffffffffn),
            t = temp("mulw", [x, K(c)]);
          value(t);
          return emit({ op: "shr", w: 8, d: v, s: [t, { imm: s }], two: true });
        }
        case "shr":
          return y.isConst
            ? emit({ op, w: u32(x) && y.imm < 32n ? 4 : 8, d: v, s: [x, { imm: y.imm }], two: true })
            : f.old
              ? emit({ op, w: 8, d: v, s: [x, y], two: true, count: true })
              : emit({ op: "shrx", w: 8, d: v, s: [folds(x, 8) ? mem(x) : x, y], memory: 0 });
        case "bzhi":
          return emit({ op, w: 8, d: v, s: [folds(x, 8) ? mem(x) : x, y], memory: 0 });
        case "crc":
          return emit({ op: "crc32", w: 8, d: v, s: [x, folds(y, 8) ? mem(y) : y], two: true, memory: 1 });
        case "ctz":
        case "clz":
        case "popcnt":
          if (
            v.op === "ctz" &&
            !f.old &&
            x.op === "or" &&
            near(x) &&
            x.args[1].isConst &&
            x.args[1].imm === 1n << 32n &&
            u32(x.args[0])
          )
            return emit({ op: "tzcnt", w: 4, d: v, s: [x.args[0]] });
          if (f.old && op === "ctz") return emit({ op: "bsf", w: 8, d: v, s: [K(64n), x], two: true });
          if (f.old && op === "clz") {
            const t = temp("bsr", [x]);
            emit({ op: "bsr", w: 8, d: t, s: [K(127n), x], two: true });
            return emit({ op: "xor", w: 4, d: v, s: [t, { imm: 63n }], two: true });
          }
          return emit({ op: { ctz: "tzcnt", clz: "lzcnt", popcnt: "popcnt" }[op], w: 8, d: v, s: [x] });
        case "vcross": {
          const t = temp("vturn", [x], "v16");
          emit({ op: "vpshufd", w: 16, d: t, s: [x, { imm: 0xb1n }] });
          return vector("vpmuludq", v, x, t, true);
        }
        case "vturn":
          return emit({ op: "vpshufd", w: 16, d: v, s: [x, { imm: v.imm }] });
        case "ctzw": {
          if (f.old) return emit({ op: "bsf", w: 8, d: v, s: [K(BigInt(v.aux.w)), x], two: true });
          if (v.aux.w === 32) return emit({ op: "tzcnt", w: 4, d: v, s: [x] });
          const t = temp("or", [x, K(0x10000n)]);
          emit({ op: "or", w: 4, d: t, s: [x, { imm: 0x10000n }], two: true });
          return emit({ op: "tzcnt", w: 4, d: v, s: [t] });
        }
        case "bswap":
          return folds(x, 8) && !f.old
            ? emit({ op: "movbe", w: 8, d: v, s: [mem(x)] })
            : emit({ op, w: 8, d: v, s: [x], two: true });
        case "sext32":
          return emit({ op: "movsxd", w: 8, d: v, s: [x], memory: 0 });
        case "select": {
          const keep = y.isConst && !z.isConst,
            cc = flags(x);
          return emit({
            op: "cmov",
            w: 8,
            d: v,
            s: keep ? [y, z] : [z, y],
            cc: keep ? negate(cc) : cc,
            two: true,
            keepFlags: true,
            memory: 1,
          });
        }
        case "load":
          return emit({ op: v.aux.signed ? "movsxd" : v.aux.w < 4 ? "movzx" : "mov", w: v.aux.w, d: v, s: [mem(v)] });
        case "vload":
          return emit({ op: "vmovdqu", w: v.aux.w, d: v, s: [mem(v)] });
        case "vstore":
          return emit({ op: "vmovdqu", w: v.aux.w, s: [mem(v), y] });
        case "vor":
          return vector("vpor", v, x, y, true);
        case "vop":
          return vector(v.aux.name, v, x, y, !/vpshufb|vpackuswb|vpunpck/.test(v.aux.name));
        case "vfirst":
          return emit({ op: "vmovq", w: 16, d: v, s: [x] });
        case "vquad": {
          if (folds(x, 8))
            return emit({ op: f.old ? "vmovddup" : "vpbroadcastq", w: f.old ? 16 : 32, d: v, s: [mem(x)] });
          const t = temp("plan", [], "v16");
          emit({ op: "vmovq", w: 16, d: t, s: [x] });
          return emit({ op: f.old ? "vmovddup" : "vpbroadcastq", w: f.old ? 16 : 32, d: v, s: [t] });
        }
        case "vsame": {
          const t = temp("plan", [], x.ty);
          vector("vpcmpeqb", t, x, y, true);
          return movemask(v, t, false);
        }
        case "vshift":
          return emit({ op: "vpsrlw", w: v.ty === "v16" ? 16 : 32, d: v, s: [x, { imm: v.imm }], two: f.old });
        case "vswap":
          return emit({
            op: "vpermq",
            w: 32,
            d: v,
            s: [x.op === "vload" && single(x) && sinks(x) ? mem(x) : x, { imm: v.imm }],
          });
        case "vtwice":
          return x.op === "vload" && single(x) && sinks(x)
            ? emit({ op: "vbroadcasti128", w: 32, d: v, s: [mem(x)] })
            : emit({ op: "vinserti128", w: 32, d: v, s: [x, x] });
        case "vsplat": {
          const w = v.ty === "v16" ? 16 : 32;
          if (folds(x, 1) && !f.old) return emit({ op: "vpbroadcastb", w, d: v, s: [mem(x)] });
          const t = temp("plan", [], "v16");
          emit({ op: "vmovd", w: 16, d: t, s: [x] });
          return f.old
            ? vector("vpshufb", v, t, one(make("vzero", "v16", [])), false)
            : emit({ op: "vpbroadcastb", w, d: v, s: [t] });
        }
        case "vmask":
          return movemask(v, x, false);
        case "vdiffer": {
          const t = temp("plan", [], x.ty);
          vector("vpcmpeqb", t, x, y, true);
          return movemask(v, t, true);
        }
        case "stopmask":
          return plan(v.aux.plan, v);
        case "store": {
          const w = v.aux.w,
            o = ({ add: "add", addw: "add", sub: "sub", subw: "sub", and: "and", or: "or", xor: "xor" } as any)[y.op];
          if (o && near(y))
            for (const [p, q] of o === "sub" ? [y.args] : [y.args, y.args.toReversed()])
              if (p.op === "load" && single(p) && p.aux.w === w && p.args[0] === x && p.imm === v.imm && sinks(p)) {
                return q.isConst && o === "add" && (signed(q.imm) === 1n || signed(q.imm) === -1n)
                  ? emit({ op: signed(q.imm) === 1n ? "inc" : "dec", w, s: [mem(v)] })
                  : emit({ op: o, w, s: [mem(v), imm(q, w) ?? q] });
              }
          return emit({ op: "mov", w, s: [mem(v), imm(y, w) ?? y] });
        }
        case "call":
          return emit({
            op: "call",
            w: 8,
            d: v.ty === "none" ? undefined : v,
            s: v.args,
            fixed: callee(v.aux.symbol).args,
            result: callee(v.aux.symbol).results[0],
            clobbers: ~mask(RSP, RBP, ...callee(v.aux.symbol).keeps) | mask(callee(v.aux.symbol).results[0]),
            target: { sym: v.aux.symbol, off: 0 },
            from: v,
          });
        case "sys":
          return emit({ op: "syscall", w: 8, d: v, s: v.args, fixed: SYS, clobbers: mask(RAX, RCX, 11), from: v });
        case "jsenter": {
          const [entry, machine, ...header] = v.args,
            tops = { m: { base: machine, scale: 1, disp: vm.topCallFrame } },
            saved = { m: { phys: RBP, scale: 1, disp: RECORD + 16 } },
            before = temp("plan", [], "v16"),
            after = temp("plan", [], "v16"),
            top = temp("plan", []);
          emit({ op: "vmovdqu", w: 16, d: before, s: [tops] });
          emit({ op: "vmovdqu", w: 16, s: [saved, before] });
          emit({ op: "mov", w: 8, s: [{ m: { phys: RBP, scale: 1, disp: RECORD } }, machine] });
          [
            ...header.slice(0, 2),
            K(BigInt(header.length - 2)),
            ...header.slice(2),
            ...Array(v.aux.padding).fill(K(10n)),
          ].forEach((a, i) => emit({ op: "mov", w: 8, s: [{ m: { phys: RSP, scale: 1, disp: 8 * i } }, imm(a) ?? a] }));
          emit({ op: "lea", w: 8, d: top, s: [{ m: { phys: RSP, scale: 1, disp: -16 } }] });
          emit({ op: "mov", w: 8, s: [tops, top] });
          emit({ op: "mov", w: 8, s: [{ m: { ...tops.m, disp: vm.topCallFrame + 8 } }, { r: RBP }] });
          emit({
            op: "jsenter",
            w: 8,
            d: v,
            s: [],
            fixed: [],
            clobbers: CALL,
            target:
              entry.op === "load" &&
              single(entry) &&
              entry.block === b &&
              b.ins.slice(at.get(entry)! + 1, here).every(x => !/store|call|sys/.test(x.op))
                ? mem(entry)
                : entry,
            from: v,
          });
          emit({ op: "vmovdqu", w: 16, d: after, s: [saved] });
          return emit({ op: "vmovdqu", w: 16, s: [tops, after] });
        }
      }
      throw new Error(`no instruction for ${op}`);
    };

    const t = b.term,
      mb: MB = { b, ins: [], freq: 0 };
    let carry: Val | undefined;
    for (const s of b.succs) for (const p of s.phis) needed.add(p.args[s.preds.indexOf(b)]);
    if (t.t === "br") {
      const [x, y] = t.c.args;
      // tzcnt leaves in the carry whether it found nothing.
      if (
        !f.old &&
        t.c.op === "lt" &&
        x.op === "ctzw" &&
        x.aux.w === 32 &&
        y.isConst &&
        y.imm === 32n &&
        x.block === b &&
        b.ins.slice(at.get(x)! + 1).every(v => v === t.c || v.op === "add" || v.op === "load")
      ) {
        carry = x;
        mb.cc = "ae";
        needed.add(x);
      } else mb.cc = flags(t.c);
    } else termUses(t).forEach(v => needed.add(v));
    all.push(seq);
    for (here = b.ins.length - 1; here >= 0; here--) {
      const v = b.ins[here];
      seq = [];
      if ((needed.has(v) && !made.has(v)) || /^(v?store|call|sys|jsenter|keep)$/.test(v.op)) value(v);
      const scaled: Val | undefined = (v as any).scaled;
      if (scaled && needed.has(scaled)) {
        const rest = seq;
        seq = [];
        value(scaled);
        seq.push(...rest);
      }
      if (carry && here > at.get(carry)!) for (const m of seq) m.keepFlags = true;
      all.push(seq);
    }
    mb.ins = all.reverse().flat();
    out.set(b, mb);
  }
  return out;
}

/** What the flags tell already is not asked again. */
export function reuse(f: Func, mbs: Map<Block, MB>) {
  const quiet = (m: MI) => /^(mov|lea|not|bswap|s[ah][lr]x|rorx|v(?!ptest)|same|keep|cmov|set)/.test(m.op) && !m.fixed,
    alike = (x: Src, y: Src) => x === y || (!isVal(x) && !isVal(y) && "imm" in x && "imm" in y && x.imm === y.imm),
    u32 = (v: Val) => bits(v)[0] >> 32n === 0xffffffffn,
    setter = new Map<Block, MI | undefined>();
  const SWAP: Record<string, string> = { l: "g", le: "ge", g: "l", ge: "le", b: "a", be: "ae", a: "b", ae: "be" };
  for (const b of f.blocks) {
    const mb = mbs.get(b)!,
      { ins } = mb,
      [p] = b.preds;
    for (let j = 0; j < ins.length; j++) {
      const t = ins[j],
        [x, y] = t.s,
        zero = t.op === "test" && x === y;
      if (!(zero || t.op === "cmp") || !isVal(x) || "m" in y) continue;
      const readers: { cc?: string }[] = [];
      let end = j + 1;
      for (; end < ins.length && (quiet(ins[end]) || (ins[end].lea && ins[end].keepFlags)); end++)
        if (ins[end].cc) readers.push(ins[end]);
      if (end === ins.length && mb.cc) readers.push(mb);
      // An addition in between can be done without touching the flags.
      for (let k = j - 1; ; k--) {
        const m = k >= 0 ? ins[k] : b.preds.length === 1 && p.term.t === "br" ? setter.get(p) : undefined;
        if (!m) break;
        const whole = m.w === 8,
          to = (cc: string): string | undefined => {
            if (m.op === t.op && m.w === t.w && !m.d && !m.s.some(s => "m" in s))
              return alike(m.s[0], x) && alike(m.s[1], y)
                ? cc
                : alike(m.s[0], y) && alike(m.s[1], x)
                  ? (SWAP[cc] ?? cc)
                  : undefined;
            if (m.keepFlags && m.lea) return;
            if (!zero)
              return m.op === "sub" && m.w === t.w && isVal(y)
                ? m.s[0] === x && m.s[1] === y
                  ? cc
                  : m.s[0] === y && m.s[1] === x
                    ? (SWAP[cc] ?? cc)
                    : undefined
                : undefined;
            if (range(x)[0] >= 0n) cc = ({ g: "ne", le: "e" } as any)[cc] ?? cc;
            if (m.d !== x)
              return /^([tl]zcnt|blsr)$/.test(m.op) && m.s[0] === x && (whole || u32(x))
                ? ({ e: "b", ne: "ae" } as any)[cc]
                : undefined;
            if (m.count || m.w < 4 || !/^(add|sub|and|or|xor|neg|sh[lr]|andn|blsr|bzhi|[tl]zcnt|popcnt)$/.test(m.op))
              return;
            return /^n?e$/.test(cc)
              ? cc
              : whole && /^(and|x?or)$/.test(m.op)
                ? cc
                : whole && /^(add|sub|neg)$/.test(m.op)
                  ? ({ l: "s", ge: "ns" } as any)[cc]
                  : undefined;
          },
          all = readers.map(r => to(r.cc!));
        if (readers.length && !all.includes(undefined)) {
          readers.forEach((r, i) => (r.cc = all[i]));
          m.lea = false;
          ins.splice(j--, 1);
          for (let i = k + 1; i < end - 1; i++) ins[i].keepFlags = true;
          mb.inherits ||= k < 0;
          break;
        }
        if (k < 0 || !(quiet(m) || m.lea)) break;
      }
    }
    setter.set(
      b,
      ins.findLast(m => !(quiet(m) || (m.lea && m.keepFlags))) ?? (mb.inherits ? setter.get(p) : undefined),
    );
  }
}
