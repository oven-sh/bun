// Every access is inside its object, no number overflows, every state is the one that was tested, every loop ends.
import {
  bits,
  type Block,
  dominates,
  effectOf,
  type Func,
  GHOST_STATEMENTS,
  hasEffect,
  M64,
  MAXI,
  MAXPTR,
  MINI,
  range,
  type Range,
  same,
  termUses,
  unsigned,
  type Val,
} from "./ir.ts";
import {
  combine,
  INVERSE,
  isView,
  learn,
  learnFromDifference,
  type Lin,
  linear,
  cannotOverflow,
  PARTIAL,
  rootsOf,
} from "./opt.ts";
import { runPlan } from "./plans.ts";
import type { Program } from "./program.ts";
import { feasible } from "./simplex.ts";
import { CompileError, type Pos } from "./syntax.ts";

/** `facts` are at least 0. A rule adds its conclusion once its premise follows. */
type Context = {
  facts: Lin[];
  differ: Lin[];
  rules: [Lin, Lin][];
  conds: Map<Val, boolean>;
  learned: Map<Val, Range>;
  closed: Set<Val>;
  models?: Map<Val, [bigint, bigint]>[];
  about?: Map<Val, Lin[]>;
  filed?: number;
};
const K = (c: bigint): Lin => ({ c, t: new Map() }),
  minus = (a: Lin, b: Lin) => combine(a, b, -1n),
  plus = (a: Lin, c: bigint): Lin => ({ c: a.c + c, t: a.t }),
  negate = (a: Lin) => minus(K(0n), a);
const startOf = (v: Val) => linear(v.g[0]),
  endOf = (v: Val) => combine(linear(v.g[0]), linear(v.g[1]), BigInt(v.aux.scale ?? 1)),
  addressOf = (v: Val) => plus(linear(v.aux.was ? v.g.at(-1)! : v.args[0]), v.imm),
  access = (v: Val) => /^v?(load|store)$/.test(v.aux?.was ?? v.op);
const keyOf = (l: Lin) => `${l.c} ${[...l.t].map(([v, k]) => `${v.id}:${k}`).sort()}`;

export type News = { facts: Lin[]; differ: Lin[]; conds: [Val, boolean][] };
export type Told = Map<number, { up?: number; start: News; end: News }>;
export function prover(p: Program, f: Func) {
  const invariants = new Map<Block, Lin[]>(),
    atEntry = new Map<Block, Context>();
  const stats = { obligations: 0, queries: 0, invariants: 0, byRule: {} as Record<string, number> };
  const copy = (c: Context): Context => ({
    facts: [...c.facts],
    differ: [...c.differ],
    rules: [...c.rules],
    conds: new Map(c.conds),
    learned: new Map(c.learned),
    closed: new Set(c.closed),
  });

  function assume(x: Context, c: Val, yes: boolean) {
    x.conds.set(c, yes);
    if (c.op === "xor" && c.args[1].isConst) return assume(x, c.args[0], !yes);
    if (c.op === "within") {
      if (yes) x.facts.push(plus(linear(c.args[0]), -c.aux.lo), plus(negate(linear(c.args[0])), c.aux.hi));
      else {
        const l = linear(c.args[0]);
        x.rules.push(
          [plus(l, -c.aux.lo), plus(l, -c.aux.hi - 1n)],
          [plus(negate(l), c.aux.hi), plus(negate(l), c.aux.lo - 1n)],
        );
      }
      return;
    }
    if (c.op === "bit") return;
    if (c.op === "inset") {
      const all = [...c.aux.set.keys()].filter(k => !!c.aux.set[k] === yes),
        l = linear(c.args[0]);
      if (!all.length) return void x.facts.push(K(-1n));
      x.facts.push(plus(l, -BigInt(all[0])), plus(negate(l), BigInt(all.at(-1))));
      return sentinel(x, c.args[0], yes && !c.aux.set[0] ? 1 : 0);
    }
    if (!INVERSE[c.op]) {
      if (c.ty === "bool") x.facts.push(yes ? plus(linear(c), -1n) : negate(linear(c)));
      return;
    }
    let op = c.op,
      [a, b] = c.args;
    if (!yes) {
      const [o, swap] = INVERSE[op];
      op = o;
      if (swap) [a, b] = [b, a];
    }
    const d = minus(linear(b), linear(a));
    if (op === "ne") {
      x.differ.push(d);
      if (b.isConst) learnFromDifference(a, unsigned(b.imm), x.learned);
    } else if (op !== "eq") x.facts.push(op[1] === "t" ? plus(d, -1n) : d);
    else {
      x.facts.push(d, negate(d));
      if (!b.isConst) return;
      const got = new Map<Val, Range>();
      learn(a, unsigned(b.imm), M64, got);
      learn(a, unsigned(b.imm), M64, x.learned);
      for (const [v, [zero, one]] of got) {
        let n = 0;
        while (n < 8 && (one >> BigInt(8 * n)) & 255n) n++;
        sentinel(x, v, n);
        if (v.ty === "word" || range(v)[0] >= 0n)
          x.facts.push(plus(negate(linear(v)), M64 ^ zero), plus(linear(v), -one));
      }
    }
  }
  /** The byte behind a text is 0. Bytes that start inside it and are not 0 end inside it. */
  function sentinel(x: Context, v: Val, n: number) {
    if (n && v.op === "load" && isView(v.g[0]) && v.g[0].aux.text) {
      const left = minus(endOf(v.g[0]), addressOf(v));
      x.rules.push([left, plus(left, -BigInt(Math.min(n, v.aux.w)))]);
    }
  }
  function passed(x: Context, v: Val) {
    if (v.op === "assume" || v.op === "assert") assume(x, v.g[0], true);
    else if (v.op === "narrow" && v.aux.range)
      x.facts.push(plus(linear(v), -v.aux.range[0]), plus(negate(linear(v)), v.aux.range[1]));
    else if (v.op === "vslice")
      x.facts.push(minus(startOf(v), startOf(v.g[2])), linear(v.g[1]), minus(endOf(v.g[2]), endOf(v)));
    else if (v.op === "vroot") x.facts.push(linear(v.g[1]), plus(negate(endOf(v)), MAXPTR));
  }
  function edge(x: Context, from: Block, to: Block) {
    const t = from.term;
    if (t.t === "br" && t.a !== t.b) assume(x, t.c, t.a === to);
    if (t.t !== "switch") return;
    const l = linear(t.v),
      mine = t.cases
        .filter(c => c[1] === to)
        .map(c => c[0])
        .sort((a, b) => (a < b ? -1 : 1));
    if (t.def !== to) x.facts.push(plus(l, -mine[0]), plus(negate(l), mine.at(-1)!));
    else for (const c of t.cases) if (c[1] !== to) x.differ.push(plus(l, -c[0]));
  }
  function entry(b: Block): Context {
    let x = atEntry.get(b);
    if (x) return x;
    x = b.idom
      ? at(b.idom, b.idom.ins.length)
      : { facts: [], differ: [], rules: [], conds: new Map(), learned: new Map(), closed: new Set() };
    if (b.preds.length === 1) edge(x, b.preds[0], b);
    for (const phi of b.phis)
      if (isView(phi)) x.facts.push(linear(phi.g[0]), linear(phi.g[1]), plus(negate(endOf(phi)), MAXPTR));
    x.facts.push(...(invariants.get(b) ?? []));
    atEntry.set(b, x);
    return x;
  }
  function at(b: Block, i: number): Context {
    const x = copy(entry(b));
    for (let k = 0; k < i; k++) passed(x, b.ins[k]);
    return x;
  }

  /** Numbers that the place of every bit of `v` is below. Around a loop, what holds on the way in is tried. */
  const counts = Map.groupBy(
    f.blocks.flatMap(b => b.ins).filter(v => v.op === "ctz" || v.op === "clz"),
    v => same(v.args[0]),
  );
  function below(v: Val, tried = new Map<Val, Lin[]>(), depth = 0): Lin[] {
    v = same(v);
    const [lo, hi] = range(v),
      [a, b] = v.args,
      of = (y: Val) => below(y, tried, depth + 1),
      out = [K(lo < 0n ? 64n : hi ? BigInt(hi.toString(2).length) : 0n)];
    const both = (p: Lin[], q: Lin[]) =>
      p.flatMap(m =>
        q.flatMap(n => {
          const d = minus(m, n);
          return d.t.size ? [] : [d.c > 0n ? m : n];
        }),
      );
    if (tried.has(v)) return tried.get(v)!;
    if (depth > 10) return out;
    if (v.op === "and") out.push(...of(a), ...of(b));
    else if (v.op === "bzhi") out.push(linear(b), ...of(a));
    else if (v.op === "shr" || v.op === "shl")
      out.push(...of(a).map(w => combine(w, linear(b), v.op === "shr" ? -1n : 1n)));
    else if (v.op === "or" || v.op === "xor") out.push(...both(of(a), of(b)));
    else if (v.op === "select") out.push(...both(of(b), of(v.args[2])));
    else if (v.op === "phi") {
      const back = (i: number) => dominates(v.block, v.block.preds[i]),
        before = (w: Lin) => [...w.t.keys()].every(y => y.block !== v.block && dominates(y.block, v.block));
      for (const w of v.args
        .filter((_, i) => !back(i))
        .map(of)
        .reduce(both)
        .filter(before))
        if (
          v.args.every(
            (y, i) =>
              !back(i) ||
              below(y, new Map([...tried, [v, [w]]]), depth + 1).some(u => {
                const d = minus(w, u);
                return !d.t.size && d.c >= 0n;
              }),
          )
        )
          out.push(w);
    }
    return [...new Map(out.map(w => [keyOf(w), w])).values()].slice(0, 6);
  }
  /** The places of bits that are set whatever else is. */
  const surely = (v: Val): Lin[] => {
    v = same(v);
    const n = unsigned(v.imm);
    return v.isConst
      ? n
        ? [K(BigInt((n & -n).toString(2).length - 1))]
        : []
      : v.op === "or"
        ? v.args.flatMap(surely)
        : v.op === "shl" && v.args[0].isConst && v.args[0].imm === 1n
          ? [linear(v.args[1])]
          : [];
  };
  /** What follows from how a value is computed. */
  function define(x: Context, v: Val) {
    if (x.closed.has(v)) return;
    x.closed.add(v);
    const l: Lin = { c: 0n, t: new Map([[v, 1n]]) },
      [lo, hi] = range(v),
      [a, b] = v.args;
    x.facts.push(plus(l, -lo), plus(negate(l), hi));
    if (v.op === "div" || (v.op === "shr" && b.isConst && unsigned(b.imm) < 64n && range(a)[0] >= 0n)) {
      const n = v.op === "div" ? b.imm : 1n << b.imm,
        d = combine(linear(a), l, -n);
      x.facts.push(d, plus(negate(d), n - 1n));
    } else if (v.op === "shr" && b.isConst && unsigned(b.imm) < 64n && v.ty === "int") {
      const n = 1n << b.imm,
        d = combine(linear(a), l, -n);
      x.rules.push([linear(a), d], [linear(a), plus(negate(d), n - 1n)]);
    } else if (v.op === "and" || v.op === "bzhi") {
      for (const y of v.op === "and" ? v.args : [a]) if (range(y)[0] >= 0n) x.facts.push(minus(linear(y), l));
    } else if (v.op === "cast" && range(a)[0] >= 0n && range(a)[1] <= MAXI)
      x.facts.push(minus(linear(a), l), minus(l, linear(a)));
    else if (v.op === "cast" && a.ty !== v.ty && /^(int|word)$/.test(a.ty)) {
      const fits = a.ty === "int" ? linear(a) : plus(negate(linear(a)), MAXI);
      x.rules.push([fits, minus(linear(a), l)], [fits, minus(l, linear(a))]);
    } else if (v.op === "select" && a.op === "lt") {
      const [m, n] = a.args,
        isMin = m === b && n === v.args[2],
        isMax = n === b && m === v.args[2];
      if (isMin || isMax) for (const y of a.args) x.facts.push(isMin ? minus(linear(y), l) : minus(l, linear(y)));
    } else if (v.op === "ctz" || v.op === "clz") {
      if (v.op === "ctz") x.facts.push(...surely(a).map(n => minus(n, l)));
      const highest = v.op === "ctz" ? l : minus(K(63n), l),
        so = [plus(negate(l), 63n), ...below(a).map(w => plus(minus(w, highest), -1n))];
      for (const o of counts.get(same(a)) ?? [])
        if (o.op !== v.op && (o.block === v.block || dominates(o.block, v.block)))
          so.push(plus(negate(combine(l, linear(o), 1n)), 63n));
      if (x.differ.some(d => !d.c && d.t.size === 1 && d.t.has(same(a)))) x.facts.push(...so);
      else if (range(a)[0] >= 0n) x.rules.push(...so.map((y): [Lin, Lin] => [plus(linear(a), -1n), y]));
    } else if (
      v.op === "ctzw" &&
      a.op === "stopmask" &&
      a.args[0].op === "vload" &&
      a.args[0].g[0].aux.text &&
      !a.aux.plan.set[0]
    ) {
      const left = minus(endOf(a.args[0].g[0]), addressOf(a.args[0]));
      x.rules.push([left, minus(left, l)]);
    }
  }
  /** The facts, by the values that they mention. */
  function filed(x: Context) {
    const about = (x.about ??= new Map());
    for (let i = x.filed ?? 0; i < x.facts.length; i++) {
      const l = x.facts[i];
      if (!l.t.size && l.c < 0n) (about.get(f as any) ?? about.set(f as any, []).get(f as any)!).push(l);
      for (const v of l.t.keys()) (about.get(v) ?? about.set(v, []).get(v)!).push(l);
    }
    x.filed = x.facts.length;
    return about;
  }
  function solve(x: Context, goal: Lin, depth: number, last = false): boolean {
    const about = filed(x),
      index = new Map<Val, number>(),
      order: Val[] = [],
      taken = new Set<Lin>(about.get(f as any)),
      note = (l: Lin) => {
        for (const v of l.t.keys())
          if (!index.has(v)) {
            index.set(v, index.size);
            order.push(v);
          }
      };
    note(goal);
    let from = 0;
    for (let d = 0; d < depth && from < order.length; d++)
      for (const to = order.length; from < to; from++)
        for (const l of about.get(order[from]) ?? [])
          if (!taken.has(l)) {
            taken.add(l);
            note(l);
          }
    for (; from < order.length; from++) for (const l of about.get(order[from]) ?? []) if (l.t.size === 1) taken.add(l);
    if (++stats.queries > 200000)
      throw new CompileError(f.entry.ins[0].pos, `${f.name} takes too long to prove`, "slow");
    const model = feasible(
      [...taken, plus(negate(goal), -1n)].map(l => ({
        c: l.c,
        t: [...l.t].map(([v, k]) => [index.get(v)!, k] as [number, bigint]),
      })),
      index.size,
    );
    if (model && last) x.models?.push(new Map(order.map((v, i) => [v, model[i]])));
    return !model;
  }
  /** What has refuted one guess may refute the next. */
  const refuted = (x: Context, goal: Lin) =>
    x.models?.some(m => {
      let n = goal.c + 1n,
        d = 1n;
      for (const [v, k] of goal.t) {
        const q = m.get(v);
        if (!q) return false;
        n = n * q[1] + k * q[0] * d;
        d *= q[1];
      }
      return n <= 0n;
    });
  function entails(x: Context, goal: Lin): boolean {
    if (!goal.t.size && goal.c >= 0n) return true;
    let least = goal.c;
    for (const [v, k] of goal.t) least += k * range(v)[k > 0n ? 0 : 1];
    if (least >= 0n) return true;
    if (refuted(x, goal)) return false;
    const near = new Set(goal.t.keys()),
      touches = (l: Lin) => {
        for (const v of l.t.keys()) if (near.has(v)) return true;
        return false;
      };
    for (let before = -1; before < near.size;) {
      before = near.size;
      for (const v of near) {
        define(x, v);
        for (const l of filed(x).get(v) ?? []) for (const o of l.t.keys()) near.add(o);
      }
      for (const l of [...x.rules.map(r => r[1]), ...x.differ])
        if (l.t.size > 1 && touches(l)) for (const v of l.t.keys()) near.add(v);
    }
    if (solve(x, goal, 2)) return true;
    for (let again = true; again;) {
      again = false;
      x.rules = x.rules.filter(
        ([when, then]) =>
          !(touches(then) && (solve(x, when, 2) || solve(x, when, 99)) && x.facts.push(then) && (again = true)),
      );
      x.differ = x.differ.filter(d => {
        if (!touches(d)) return true;
        for (const s of [d, negate(d)])
          if (solve(x, s, 3)) {
            x.facts.push(plus(s, -1n));
            again = true;
            return false;
          }
        return true;
      });
    }
    return solve(x, goal, 3) || solve(x, goal, 99, true);
  }
  const substitute = (l: Lin, m: Block, i: number): Lin => {
    let r = K(l.c);
    for (const [v, k] of l.t)
      r = combine(r, v.op === "phi" && v.block === m ? linear(v.args[i]) : { c: 0n, t: new Map([[v, 1n]]) }, k);
    return r;
  };
  /** Tries the goal as it is, then once for every way into the nearest join. `excused` says that a way needs no proof. */
  function follows(
    x: Context,
    goal: Lin,
    b: Block,
    depth: number,
    excused?: (b: Block) => boolean,
    nearest = false,
  ): boolean {
    if (excused?.(b) || entails(x, goal)) return true;
    if (!depth) return false;
    const pick = [...goal.t.keys(), ...x.closed].find(v => v.op === "select" && !x.conds.has(v.args[0]));
    if (
      pick &&
      [true, false].every(yes => {
        const y = copy(x),
          d = minus(linear(pick), linear(pick.args[yes ? 1 : 2]));
        assume(y, pick.args[0], yes);
        y.facts.push(d, negate(d));
        return follows(y, goal, b, depth - 1, excused);
      })
    )
      return true;
    const about = (m: Block) => m.phis.some(phi => x.closed.has(phi));
    const joins: Block[] = [];
    for (let m: Block | undefined = b; m && m.loop?.head !== m; m = m.idom) if (m.preds.length > 1) joins.push(m);
    const m =
      (nearest ? joins[0] : joins.find(m => m.phis.some(phi => goal.t.has(phi)))) ??
      (excused ? joins[0] : (joins.find(about) ?? joins[0]));
    return (
      !!m &&
      m.preds.every((q, i) => {
        const y = at(q, q.ins.length),
          mentions = (l: Lin) => [...l.t.keys()].some(v => dominates(m, v.block));
        edge(y, q, m);
        y.facts.push(...x.facts.slice(entry(m.idom!).facts.length).map(l => substitute(l, m, i)));
        y.rules.push(
          ...x.rules
            .filter(r => mentions(r[1]))
            .map(r => [substitute(r[0], m, i), substitute(r[1], m, i)] as [Lin, Lin]),
        );
        y.differ.push(...x.differ.filter(mentions).map(l => substitute(l, m, i)));
        for (const v of x.closed) if (dominates(m, v.block)) y.closed.add(v);
        return follows(y, substitute(goal, m, i), q, depth - 1, excused);
      })
    );
  }
  function holds(x: Context, c: Val, b: Block, depth = 4): boolean {
    if (c.isConst) return !!c.imm || entails(x, K(-1n));
    if (x.conds.get(c)) return true;
    if (c.op === "xor" && c.args[1].isConst && x.conds.get(c.args[0]) === false) return true;
    if (!INVERSE[c.op]) return false;
    const [l, r] = c.args,
      d = minus(linear(r), linear(l)),
      bl = bits(l, x.learned),
      br = bits(r, x.learned);
    if (c.op === "ne")
      return (
        !!(bl[0] & br[1] || bl[1] & br[0]) ||
        x.differ.some(e => keyOf(e) === keyOf(d) || keyOf(negate(e)) === keyOf(d)) ||
        follows(copy(x), plus(d, -1n), b, depth) ||
        follows(copy(x), plus(negate(d), -1n), b, depth)
      );
    if (c.op === "eq")
      return (
        ((bl[0] | bl[1]) === M64 && (br[0] | br[1]) === M64 && bl[1] === br[1]) ||
        (follows(copy(x), d, b, depth) && follows(copy(x), negate(d), b, depth))
      );
    return follows(x, c.op[1] === "t" ? plus(d, -1n) : d, b, depth);
  }

  /** Guesses what holds at every join, and drops the guesses that do not hold on every way in, until all do. */
  function infer() {
    const views = f.blocks.flatMap(b => [...b.phis, ...b.ins]).filter(v => isView(v) && v.op !== "vnone"),
      wanted = new Set<Val>();
    const want = (v: Val) => {
      for (const a of linear(v).t.keys())
        if (!wanted.has(a)) {
          wanted.add(a);
          if (a.op === "phi" || !/load|call|sys|param/.test(a.op)) a.args.forEach(want);
        }
    };
    for (const b of f.blocks)
      for (const v of [...b.phis, ...b.ins]) {
        if (isView(v)) v.g.slice(0, 2).forEach(want);
        if (v.op === "assert") v.g[0].args.forEach(want);
        if (/^(add|sub|mul|cast|inner|row)$/.test(v.op) || /load|store/.test(v.op)) want(v.args[0]);
        if (/^(add|sub|inner|row)$/.test(v.op) && v.args[1]) want(v.args[1]);
      }
    for (const m of f.blocks) {
      const phis = m.phis.filter(v => v.ty === "int" && !v.aux?.ref && wanted.has(v)),
        guesses = new Map<string, Lin>(),
        loop = m.loop?.head === m ? m.loop : undefined;
      if (!phis.length) continue;
      const visible = (l: Lin) => [...l.t.keys()].every(v => (v.block === m ? v.op === "phi" : dominates(v.block, m))),
        guess = (l: Lin) => {
          if (visible(l) && phis.some(v => l.t.has(v))) guesses.set(keyOf(l), l);
        };
      const around = (v: Val, t: Lin) => {
        guess(minus(linear(v), t));
        guess(minus(t, linear(v)));
      };
      for (const v of phis) {
        const args = v.args.map(a => linear(a)),
          pointer = args.some(
            a =>
              [...a.t].reduce(
                (n, [x, k]) => (range(x)[1] === MAXPTR || x.op === "sym" || (x as any).pointer ? n + k : n),
                0n,
              ) === 1n,
          );
        (v as any).pointer = pointer;
        for (const a of args) around(v, a);
        for (const a of args) {
          const shape = { c: 0n, t: a.t },
            all = args
              .filter(o => keyOf({ c: 0n, t: o.t }) === keyOf(shape))
              .map(o => o.c)
              .sort((x, y) => (x < y ? -1 : 1));
          around(v, plus(shape, all[0]));
          around(v, plus(shape, all.at(-1)!));
        }
        if (pointer)
          for (let l = m.loop; l; l = l.outer)
            if (l.head !== m)
              for (const h of l.head.phis)
                if ((h as any).pointer) for (const k of [0n, -1n]) guess(plus(minus(linear(v), linear(h)), k));
        if (pointer)
          for (const w of views) {
            if (w.op !== "vslice" || w.aux.text || w.aux.mut) {
              guess(minus(linear(v), startOf(w)));
              guess(minus(endOf(w), linear(v)));
            }
          }
        else {
          guess(linear(v));
          const r = v.args.filter(a => !loop || !loop.blocks.has(a.block) || a.isConst).map(a => range(a));
          guess(
            plus(
              negate(linear(v)),
              r.reduce((x, y) => (x > y[1] ? x : y[1]), r[0][1]),
            ),
          );
          for (const s of [8, 16, 20, 32, 48]) guess(plus(negate(linear(v)), 1n << BigInt(s)));
        }
        for (const o of phis)
          if (o !== v)
            for (const k of o.id < v.id ? [1n, -1n, -8n] : [-8n]) {
              const d = combine(linear(v), linear(o), k),
                i = m.preds.findIndex(q => !loop?.backs.includes(q)),
                first = substitute(d, m, i);
              guess(minus(d, first));
              guess(minus(first, d));
            }
      }
      for (const w of m.phis)
        if (isView(w))
          for (const o of views)
            if (o !== w && (o.op !== "vslice" || o.aux.text || o.aux.mut)) {
              guess(minus(endOf(o), endOf(w)));
              guess(minus(startOf(w), startOf(o)));
            }
      for (const b of loop ? loop.blocks : [...m.preds, ...m.preds.flatMap(q => (q.idom ? [q.idom] : []))])
        for (const c of [...b.ins, ...(b.term.t === "br" ? [b.term.c] : [])])
          if (INVERSE[c.op]) {
            const d = minus(linear(c.args[1]), linear(c.args[0]));
            for (const s of [d, negate(d)]) {
              for (const k of [-1n, 0n, 1n]) guess(plus(s, k));
              // What is compared is the next value of the variable.
              for (const v of phis)
                for (const a of v.args) {
                  const n = linear(a);
                  if (n.t.size)
                    for (const sign of [1n, -1n]) {
                      const rest = combine(s, n, -sign);
                      if ([...n.t.keys()].every(y => !rest.t.has(y)))
                        for (const k of [-1n, 0n]) guess(plus(combine(rest, linear(v), sign), k));
                    }
                }
            }
          }
      invariants.set(m, [...guesses.values()]);
    }
    // What has to be proved somewhere is guessed at the joins above it, and on the ways into them.
    const have = new Map([...invariants].map(([m, l]) => [m, new Set(l.map(keyOf))])),
      tried = new Map<string, number>();
    const queue: [Lin, number][] = [],
      gcd = (a: bigint, b: bigint): bigint => (b ? gcd(b, a % b) : a < 0n ? -a : a);
    const propose = (g: Lin, depth = 0) => {
      const d = [...g.t.values()].reduce(gcd, 0n);
      if (d)
        queue.push([
          { c: g.c >= 0n ? g.c / d : -((-g.c + d - 1n) / d), t: new Map([...g.t].map(([v, k]) => [v, k / d])) },
          depth,
        ]);
    };
    const consider = (g: Lin, depth: number) => {
      const atoms = [...g.t.keys()],
        pick = atoms.find(v => v.op === "select" && v.ty === "int"),
        m = atoms
          .filter(v => v.op === "phi")
          .map(v => v.block)
          .sort((x, y) => y.order - x.order)[0];
      if (pick && depth < 40)
        for (const k of [1, 2])
          propose(combine(combine(g, linear(pick), -g.t.get(pick)!), linear(pick.args[k]), g.t.get(pick)!), depth + 1);
      if (
        !m ||
        atoms.length > 4 ||
        depth > 40 ||
        !atoms.every(v => (v.block === m ? v.op === "phi" : dominates(v.block, m)))
      )
        return;
      const shape = `${m.id} ${keyOf({ c: 0n, t: g.t })}`,
        seen = `${m.id} ${keyOf(g)}`;
      if (tried.has(seen) || ((tried.get(shape) ?? 0) >= 3 && g.c !== 0n)) return;
      tried.set(seen, 1);
      tried.set(shape, (tried.get(shape) ?? 0) + 1);
      if (!have.get(m)?.has(keyOf(g))) (invariants.get(m) ?? invariants.set(m, []).get(m)!).push(g);
      m.preds.forEach((_, i) => propose(substitute(g, m, i), depth + 1));
    };
    for (const b of f.blocks)
      for (const v of b.ins) {
        if (v.op === "assert" && /^l[te]$/.test(v.g[0].op))
          propose(plus(minus(linear(v.g[0].args[1]), linear(v.g[0].args[0])), v.g[0].op === "lt" ? -1n : 0n));
        else if (v.op === "row") {
          propose(linear(v.g[1]));
          propose(plus(minus(linear(v.g[0].g[1]), linear(v.g[1])), -1n));
        } else if (v.op === "vslice") {
          propose(minus(endOf(v.g[2]), endOf(v)));
          propose(minus(startOf(v), startOf(v.g[2])));
          propose(linear(v.g[1]));
        } else if (access(v) && isView(v.g[0])) {
          propose(minus(addressOf(v), startOf(v.g[0])));
          propose(minus(endOf(v.g[0]), addressOf(v)));
        }
      }
    for (let k = 0; k < queue.length; k++) consider(...queue[k]);
    const ways = new Set<string>(),
      all = [...invariants.keys()].sort((x, y) => x.order - y.order);
    // What is left at the end is shown once more from nothing.
    for (let changed = true, anew = true; changed || !anew;) {
      if ((anew = !changed || !ways.size)) {
        ways.clear();
        atEntry.clear();
      }
      changed = false;
      for (const m of all) {
        const list = invariants.get(m)!;
        let kept = list;
        m.preds.forEach((q, i) => {
          if (ways.has(`${q.id} ${m.id}`)) return;
          ways.add(`${q.id} ${m.id}`);
          const x = at(q, q.ins.length);
          edge(x, q, m);
          x.models = [];
          kept = kept.filter(g => {
            const goal = substitute(g, m, i);
            return (
              entails(x, goal) || ([...goal.t.keys()].some(v => v.op === "select") && follows(copy(x), goal, q, 1))
            );
          });
        });
        if (kept.length < list.length) {
          invariants.set(m, kept);
          changed = true;
          for (const b of [...atEntry.keys()])
            if (dominates(m, b)) {
              atEntry.delete(b);
              for (const s of b.succs) ways.delete(`${b.id} ${s.id}`);
            }
        }
      }
    }
    for (const l of invariants.values()) stats.invariants += l.length;
    if (process.env.INV)
      for (const [m, l] of invariants)
        console.log(
          `inv b${m.id}: ${l.map(g => `${[...g.t].map(([v, k]) => `${k}*%${v.id}`).join(" ")} ${g.c}`).join("; ")}`,
        );
  }

  function check() {
    const demand = (ok: boolean, pos: Pos, what: string, rule: string) => {
      stats.obligations++;
      stats.byRule[rule] = (stats.byRule[rule] ?? 0) + 1;
      if (!ok) throw new CompileError(pos, `Cannot prove that ${what}`, rule);
    };
    const fits = (from: any, to: any) =>
      !!from &&
      p.chain(from.layout).includes(to.layout) &&
      (!from.optional || to.optional) &&
      (!to.state || to.state === from.state);
    for (const b of f.blocks) {
      const before = new Set(b.phis),
        there = (v: Val, at = b) => v.isConst || (v.block === b && at === b ? before.has(v) : dominates(v.block, at));
      for (const phi of b.phis)
        demand(
          phi.g.every(g => there(g)) && phi.args.every((a, i) => a.isConst || dominates(a.block, b.preds[i])),
          phi.pos,
          "this has a value on every way here",
          "total",
        );
      for (const v of b.ins) {
        demand(
          [...v.args, ...v.g].every(a => there(a)),
          v.pos,
          "this has a value on every way here",
          "total",
        );
        before.add(v);
      }
      for (const phi of b.phis)
        b.preds.forEach((q, i) => {
          const a = phi.args[i];
          if (phi.aux?.ref)
            demand(
              a.isConst ? !a.imm && phi.aux.ref.optional : fits(a.aux?.ref, phi.aux.ref),
              phi.pos,
              "this is the same kind of object on every way here",
              "state",
            );
          if (phi.aux?.range && !phi.aux.ref) {
            const [lo, hi] = phi.aux.range,
              y = at(q, q.ins.length);
            edge(y, q, b);
            demand(
              follows(y, plus(linear(a), -lo), q, 4) && follows(y, plus(negate(linear(a)), hi), q, 4),
              phi.pos,
              "this is in its range on every way here",
              "range",
            );
          }
          if (!isView(phi)) return;
          const x = at(q, q.ins.length),
            t = phi.aux,
            s = a.aux,
            sameAs = (k: number) => {
              const d = minus(substitute(linear(phi.g[k]), b, i), linear(a.g[k]));
              return entails(x, d) && entails(x, negate(d));
            };
          edge(x, q, b);
          demand(
            isView(a) &&
              sameAs(0) &&
              sameAs(1) &&
              (a.op === "vnone"
                ? t.optional && a.g[0].isConst && !a.g[0].imm
                : t.slack <= s.slack &&
                  t.spill <= s.spill &&
                  (t.lead ?? 0) <= (s.lead ?? 0) &&
                  t.of === s.of &&
                  (t.blank || !s.blank) &&
                  (!t.mut || s.mut) &&
                  (!t.text || s.text) &&
                  (t.optional || !s.optional)),
            phi.pos,
            "this view is valid on every way here",
            "bounds",
          );
        });
      const x = at(b, 0);
      for (const v of b.ins) {
        const ok = (goal: Lin) => follows(x, goal, b, 4),
          between = (l: Lin, lo: bigint, hi: bigint) => ok(plus(l, -lo)) && ok(plus(negate(l), hi));
        if (v.op === "assert")
          demand(
            holds(x, v.g[0], b) ||
              (v.g[0].op === "le" &&
                follows(x, minus(linear(v.g[0].args[1]), linear(v.g[0].args[0])), b, 4, undefined, true)),
            v.pos,
            v.aux.what,
            v.aux.rule,
          );
        else if (/^(add|sub|mul)$/.test(v.aux?.fits ?? v.op)) {
          const op = v.aux?.fits ?? v.op,
            [m, n] = v.op === "fits" ? v.g : v.args,
            [l, k] = m.isConst ? [n, m] : [m, n];
          demand(
            cannotOverflow(op, range(m), range(n)) ||
              (op !== "mul"
                ? between(combine(linear(m), linear(n), op === "add" ? 1n : -1n), MINI, MAXI)
                : k.isConst && between(combine(K(0n), linear(l), k.imm), MINI, MAXI)),
            v.pos,
            "this does not overflow",
            v.aux?.unasked ? "unasked" : "range",
          );
        } else if (v.op === "fits" || (v.op === "cast" && !v.aux?.wraps))
          demand(
            v.aux?.cell || between(linear(v.args[0] ?? v.g[0]), 0n, MAXI),
            v.pos,
            "it is a number that is not negative",
            "range",
          );
        else if (PARTIAL[v.op]) {
          const [k, most] = PARTIAL[v.op];
          demand(between(linear(v.args[k]), 0n, most), v.pos, `it is from 0 to ${most}`, "range");
        } else if (v.op === "inner")
          demand(
            !v.args[0].aux?.ref.optional && (v.args.length === 1 || between(linear(v.args[1]), 0n, BigInt(v.aux.room))),
            v.pos,
            "the element is inside the array",
            "bounds",
          );
        else if (v.op === "row") {
          const [of, i] = v.g,
            nought = (l: Lin) => ok(l) && ok(negate(l));
          demand(
            of.aux.of === v.aux.ref.layout &&
              !of.aux.blank &&
              (of.aux.mut || v.aux.ref.frozen) &&
              nought(minus(linear(v.args[0]), startOf(of))) &&
              nought(combine(linear(v.args[1]), linear(i), -BigInt(of.aux.scale))),
            v.pos,
            "this is a row of these rows",
            "bounds",
          );
          demand(ok(linear(i)), v.pos, "the index is not negative", "bounds");
          demand(ok(plus(minus(linear(of.g[1]), linear(i)), -1n)), v.pos, "the index is below the count", "bounds");
        } else if (v.op === "narrow" && v.aux.again) {
          const at = keyOf(plus(linear(v.g.at(-1)!), v.aux.again.offset)),
            seen = new Set<Val>(),
            holdsIt = (a: Val): boolean => {
              const l = same(a);
              return (
                fits(a.aux?.ref, v.aux.ref) ||
                (l.op === "load"
                  ? l.aux.w === 8 && keyOf(addressOf(l)) === at
                  : l.op === "phi"
                    ? seen.has(l) || (seen.add(l), l.args.every(holdsIt))
                    : l.isConst && !l.imm && v.aux.ref.optional)
              );
            };
          demand(holdsIt(v.args[0]), v.pos, "this is what the field holds", "state");
        } else if (v.op === "narrow" && !v.aux.on)
          for (const c of v.g) demand(holds(x, c, b), v.pos, `this is ${v.aux.name}`, "state");
        else if (v.op === "stopmask")
          demand(
            v.aux.plan.tables.every((t: number[], k: number) =>
              v.args[k + 1].aux.bytes.every((c: number, j: number) => c === t[j & 15]),
            ) && v.aux.plan.set.every((on: number, c: number) => runPlan(v.aux.plan, c) === !on),
            v.pos,
            "the vector test finds these characters",
            "plan",
          );
        else if (v.op === "vroot" && v.aux.offset !== undefined) {
          const d = minus(startOf(v), linear(v.g[2]));
          demand(
            !d.t.size && d.c === BigInt(v.aux.offset) && v.g[1].isConst,
            v.pos,
            "the bytes are those of the field",
            "bounds",
          );
        } else if (v.op === "vslice") {
          const o = v.g[2],
            t = v.aux,
            s = o.aux;
          if (t.some)
            demand(
              v.g[0] === o.g[0] && v.g[1] === o.g[1] && holds(x, v.g[3], b) && v.g[3].args?.[0] === v.g[0],
              v.pos,
              "there are bytes",
              "total",
            );
          else {
            demand(
              !s.optional && ok(minus(startOf(v), startOf(o))),
              v.pos,
              "the part does not start before the whole",
              "bounds",
            );
            demand(ok(linear(v.g[1])), v.pos, "the part does not end before it starts", "bounds");
            demand(ok(minus(endOf(o), endOf(v))), v.pos, "the part does not end behind the whole", "bounds");
          }
          // Rows count from their start. There are no more of them than have been written.
          if (s.of)
            demand(
              t.of === s.of &&
                ok(minus(startOf(o), startOf(v))) &&
                (!s.blank ||
                  t.blank ||
                  (t.grown
                    ? !v.g[3].aux.blank &&
                      v.g[3].aux.of === t.of &&
                      [
                        minus(startOf(v.g[3]), startOf(v)),
                        minus(startOf(v), startOf(v.g[3])),
                        plus(minus(linear(v.g[3].g[1]), linear(v.g[1])), 1n),
                      ].every(ok)
                    : ok(negate(linear(v.g[1]))))),
              v.pos,
              "these rows have been written",
              "init",
            );
          // A pile that holds something has room around it.
          if (t.padded) {
            demand(
              o.op === "vroot" &&
                s.pile &&
                !s.of &&
                ok(plus(linear(o.g[1]), -1n)) &&
                v.g[0] === o.g[0] &&
                v.g[1] === o.g[1] &&
                t.lead <= 64 &&
                t.slack <= 32 &&
                t.spill <= (s.outside ? 0 : 32) &&
                (!t.mut || s.mut) &&
                !t.text,
              v.pos,
              "the pile holds something",
              "bounds",
            );
            passed(x, v);
            continue;
          }
          const low = v.g[3],
            before = t.paged
              ? low.op === "and" &&
                low.args[1].isConst &&
                !(t.lead & (t.lead - 1)) &&
                t.lead <= 2048 &&
                low.args[1].imm === BigInt(4096 - t.lead) &&
                keyOf(linear(low.args[0])) === keyOf(startOf(v)) &&
                ok(plus(linear(low), -1n)) &&
                ok(plus(linear(v.g[1]), -1n))
              : (t.lead ?? 0) <= (s.lead ?? 0) ||
                ok(plus(minus(startOf(v), startOf(o)), BigInt((s.lead ?? 0) - t.lead)));
          demand(before, v.pos, "what is in front of the bytes can be read", "bounds");
          const ended = t.sealed
            ? b.ins.slice(0, b.ins.indexOf(v)).findLast(w => /store/.test(w.op) || effectOf(w))
            : undefined;
          demand(
            t.slack <= s.slack &&
              t.spill <= s.spill &&
              (!t.mut || s.mut) &&
              (!t.text ||
                (ended
                  ? ended.aux.sentinel &&
                    isView(ended.g[0]) &&
                    !rootsOf(ended.g[0]).some(r => !rootsOf(v).includes(r)) &&
                    keyOf(addressOf(ended)) === keyOf(endOf(v))
                  : s.text && ok(minus(endOf(v), endOf(o))))),
            v.pos,
            "the part promises no more than the whole",
            "bounds",
          );
        } else if (access(v)) {
          const g = v.g[0],
            a = addressOf(v),
            w = BigInt(v.aux.w),
            writes = (v.aux.was ?? v.op).endsWith("store");
          if (!isView(g)) {
            const r = g.aux?.ref,
              off = minus(a, linear(g)),
              families = (v.aux.parts ?? [v.aux.place]).map((q: any) => q.family);
            demand(
              !!r &&
                !r.optional &&
                families.every((n: string) => p.chain(r.layout).some(l => l.name === n)) &&
                between(off, BigInt(v.aux.place.lo), BigInt(v.aux.place.hi) - w),
              v.pos,
              `this is inside ${v.aux.name}`,
              "bounds",
            );
          } else if (v.aux.page) {
            const low = v.g[1];
            demand(
              !g.aux.optional &&
                low.op === "and" &&
                low.args[1].imm === 4064n &&
                w === 32n &&
                keyOf(linear(low.args[0])) === keyOf(plus(a, 32n)) &&
                keyOf(startOf(g)) === keyOf(a) &&
                ok(plus(linear(low), -1n)),
              v.pos,
              "no page ends among these bytes",
              "bounds",
            );
            demand(ok(plus(linear(g.g[1]), -1n)), v.pos, "there is a first byte", "bounds");
          } else {
            let root = g;
            while (root.op === "vslice") root = root.g[2];
            const extra = !writes ? g.aux.slack : v.aux.sentinel ? Math.min(g.aux.slack, root.aux.spill) : g.aux.spill;
            demand(
              !g.aux.optional &&
                !g.aux.of &&
                (!writes || g.aux.mut) &&
                ok(plus(minus(a, startOf(g)), writes ? 0n : BigInt(g.aux.lead ?? 0))),
              v.pos,
              "this does not start before the bytes",
              "bounds",
            );
            demand(
              ok(plus(minus(endOf(g), a), BigInt(extra) - w)),
              v.pos,
              `these ${w} bytes do not end behind the ${writes ? "room" : "bytes"}`,
              "bounds",
            );
          }
        }
        passed(x, v);
      }
    }
    for (const l of f.loops) {
      // How long JavaScript or the world outside keeps a loop going is not known. Everything else has to get on.
      const excused = (b: Block) => {
        for (let d: Block | undefined = b; d && l.blocks.has(d); d = d.idom)
          if (d.ins.some(v => (effectOf(v) === "js" && !v.aux?.checked) || v.aux?.asks)) return true;
        return false;
      };
      const gets = (v: Val | undefined, sign: bigint) =>
        l.backs.every(q => {
          if (!v) return follows(at(q, q.ins.length), K(-1n), q, 8, excused);
          const x = at(q, q.ins.length),
            next = linear(v.args[l.head.preds.indexOf(q)]);
          edge(x, q, l.head);
          return (
            follows(copy(x), plus(combine(K(0n), minus(next, linear(v)), sign), -1n), q, 8, excused) &&
            follows(x, plus(combine(K(0n), linear(v), -sign), 2n * MAXPTR), q, 8, excused)
          );
        });
      const sheds = (v: Val) =>
        l.backs.every(q => {
          const next = v.args[l.head.preds.indexOf(q)],
            less = next.args.find(a => a !== v);
          return (
            next.op === "and" &&
            next.args.includes(v) &&
            less?.op === "addw" &&
            less.args[0] === v &&
            less.args[1].isConst &&
            unsigned(less.args[1].imm) === M64 &&
            at(q, q.ins.length).differ.some(d => !d.c && d.t.size === 1 && d.t.has(v))
          );
        });
      // One number goes up, or it stays and another goes up.
      const inTurn = (u: Val, v: Val) =>
        l.backs.every(q => {
          const x = at(q, q.ins.length),
            k = l.head.preds.indexOf(q),
            W = 1n << 42n;
          edge(x, q, l.head);
          return [
            plus(combine(minus(linear(v.args[k]), linear(v)), minus(linear(u.args[k]), linear(u)), W), -1n),
            plus(negate(linear(u)), 1n << 48n),
            plus(negate(linear(v)), W / 2n),
            linear(v.args[k]),
            minus(linear(u.args[k]), linear(u)),
          ].every(g => follows(copy(x), g, q, 8, excused));
        });
      const ints = l.head.phis.filter(v => v.ty === "int");
      demand(
        l.head.phis.some(sheds) ||
          l.head.phis.some(v => v.ty === "int" && (gets(v, 1n) || gets(v, -1n))) ||
          gets(undefined, 0n) ||
          ints.some(u => ints.some(v => u !== v && inTurn(u, v))),
        l.head.pos ?? l.head.ins[0].pos,
        "this loop ends",
        "progress",
      );
    }
    if (!p.flags.get("LOOSE")) unmoved(demand);
  }

  /** What lies around the bytes can be read, and makes no difference: no branch, address, result or byte that is kept depends on it. */
  function unmoved(demand: (ok: boolean, pos: Pos, what: string, rule: string) => void) {
    // The places that matter, bits of a number or bytes of a vector, are from all of `lo` on and below all of `hi`.
    type Span = { lo: Lin[]; hi: Lin[] };
    const touched = new Set<Val>(),
      ALL = { lo: [K(0n)], hi: [K(64n)] },
      scaled = (l: Lin, k: bigint) => combine(K(0n), l, k),
      moved = (s: Lin[], by: Lin) => s.map(l => combine(l, by, 1n));
    const whole = (g: Val, reads: boolean) => {
      let r = g;
      while (r.op === "vslice") r = r.g[2];
      return r.aux.unfilled && (reads || g.aux.spill) ? g : r;
    };
    const isAll = (v: Val) => v.isConst && unsigned(v.imm) === M64,
      not = (v: Val) => (v.op === "xor" && isAll(v.args[1]) ? same(v.args[0]) : undefined),
      run = (n: bigint, bit: bigint) => {
        let k = 0n;
        while (k < 64n && ((n >> k) & 1n) === bit) k++;
        return k;
      };
    const window = (v: Val) => {
      const r = /load/.test(v.op) && !touched.has(v) && isView(v.g[0]) && whole(v.g[0], true);
      return r && r.aux.bytes
        ? { at: minus(addressOf(v), startOf(r)), bytes: r.aux.bytes as Uint8Array, k: v.op === "load" ? 8n : 1n }
        : undefined;
    };
    /** Where the bits that can be other than `bit` are. What says so does not itself depend on what lies around. */
    const firm = (l: Lin) => ![...l.t.keys()].some(a => touched.has(same(a)));
    const apart = (x: Context, v: Val, bit: bigint, depth = 0): Span => {
      const s = anyApart(x, v, bit, depth);
      return { lo: s.lo.filter(firm), hi: s.hi.filter(firm) };
    };
    const anyApart = (x: Context, v: Val, bit: bigint, depth = 0): Span => {
      v = same(v);
      const [a, b] = v.args,
        w = window(v),
        of = (y: Val, k = bit) => apart(x, y, k, depth + 1),
        join = (...all: Span[]) => ({ lo: all.flatMap(s => s.lo), hi: all.flatMap(s => s.hi) });
      if (depth > 6) return { lo: [], hi: [] };
      if (w)
        return bit
          ? { lo: [], hi: [] }
          : {
              lo: [scaled(minus(K(BigInt(w.bytes.findIndex(c => c))), w.at), w.k)],
              hi: [scaled(minus(K(BigInt(w.bytes.findLastIndex(c => c) + 1)), w.at), w.k)],
            };
      if (v.ty[0] === "v") return { lo: [], hi: [] };
      if (v.isConst)
        return {
          lo: [K(run(unsigned(v.imm), bit))],
          hi: [K(64n - run(BigInt(`0b${[...unsigned(v.imm).toString(2).padStart(64, "0")].reverse().join("")}`), bit))],
        };
      if (not(v)) return of(a, 1n - bit);
      const told = bit
        ? []
        : [...x.conds].flatMap(([c, yes]) =>
            yes &&
            c.op === "eq" &&
            c.args[0].op === "bzhi" &&
            same(c.args[0].args[0]) === v &&
            c.args[1].isConst &&
            !c.args[1].imm
              ? [linear(c.args[0].args[1])]
              : [],
          );
      if (bit)
        return v.op === "or"
          ? join(of(a), of(b))
          : v.op === "bzhi" && isAll(a)
            ? { lo: [linear(b)], hi: [] }
            : v.op === "shl" && isAll(a)
              ? { lo: [], hi: [linear(b)] }
              : { lo: [], hi: [] };
      return join(
        { lo: told, hi: touched.has(v) && v.op === "phi" ? [] : below(v) },
        v.op === "and"
          ? { lo: join(of(a), of(b)).lo, hi: join(of(a), of(b)).hi }
          : v.op === "shl"
            ? { lo: [linear(b), ...moved(of(a).lo, linear(b))], hi: [] }
            : { lo: [], hi: [] },
      );
    };
    const ended = (x: Context, b: Block, v: Val) =>
      isView(v.g[0]) &&
      v.g[0].aux.text &&
      follows(x, minus(addressOf(v), startOf(whole(v.g[0], true))), b, 2) &&
      follows(x, minus(endOf(v.g[0]), addressOf(v)), b, 2);
    const best = (all: Lin[], sign: bigint) => {
      const by = new Map<string, Lin>();
      for (const l of all) {
        const k = keyOf({ c: 0n, t: l.t }),
          o = by.get(k);
        if (!o || sign * (l.c - o.c) > 0n) by.set(k, l);
      }
      return [...by.values()];
    };
    let budget = 0,
      contexts = 0,
      shown = new Set<string>();
    function free(x: Context, b: Block, v: Val, wanted: Span, depth = 0): boolean {
      v = same(v);
      if (!touched.has(v)) return true;
      if (!depth) {
        budget = 300;
        shown = new Set();
      }
      const s = { lo: best(wanted.lo, 1n), hi: best(wanted.hi, -1n) },
        key = `${((x as any).n ??= ++contexts)} ${v.id} ${s.lo.map(keyOf)} ${s.hi.map(keyOf)}`;
      if (shown.has(key)) return true;
      const yes = --budget > 0 && look(x, b, v, s, depth);
      if (yes) shown.add(key);
      return yes;
    }
    function look(x: Context, b: Block, v: Val, s: Span, depth: number): boolean {
      const ok = (goal: Lin) => follows(x, goal, b, 1),
        [a, c] = v.args,
        of = (y: Val, t = s) => free(x, b, y, t, depth + 1),
        all = (...ys: Val[]) => ys.every(y => of(y, ALL)),
        upTo = (n: Lin | bigint, t = s) => ({ lo: t.lo, hi: [...t.hi, typeof n === "bigint" ? K(n) : n] });
      if (
        s.lo.some(lo =>
          s.hi.some(hi => {
            const d = minus(lo, hi);
            return !d.t.size && d.c >= 0n;
          }),
        )
      )
        return true;
      if (/load/.test(v.op)) {
        const r = whole(v.g[0], true),
          k = v.op === "load" ? 8n : 1n,
          from = scaled(minus(startOf(r), addressOf(v)), k),
          to = scaled(
            plus(
              minus(endOf(r.aux.text ? r : v.g[0].aux.text ? v.g[0] : r), addressOf(v)),
              r.aux.bytes ? 32n : r.aux.text || v.g[0].aux.text ? 1n : 0n,
            ),
            k,
          ),
          t = upTo(k * BigInt(v.aux.w));
        return (
          ([K(0n), ...t.lo].some(lo => ok(minus(lo, from))) && t.hi.some(hi => ok(minus(to, hi)))) ||
          t.lo.some(lo => t.hi.some(hi => ok(minus(lo, hi))))
        );
      }
      const name = v.op === "vop" ? v.aux.name : v.op;
      if (name === "vpand" && a.op === "vquad" && c.op === "vquad") {
        const m = apart(x, a.args[0], 0n),
          n = apart(x, c.args[0], 0n),
          t = { lo: [...ALL.lo, ...m.lo, ...n.lo], hi: [...ALL.hi, ...m.hi, ...n.hi] };
        return of(a.args[0], t) && of(c.args[0], t);
      }
      if (/^(and|or|vpand)$/.test(name)) {
        const own = (p: Val, q: Val) =>
            p.op === "vshift" && p.imm <= 4n && q.op === "vconst" && q.aux.bytes.every((k: number) => k < 16)
              ? p.args[0]
              : p,
          m = apart(x, a, name === "or" ? 1n : 0n),
          n = apart(x, c, name === "or" ? 1n : 0n),
          t = { lo: [...s.lo, ...m.lo, ...n.lo], hi: [...s.hi, ...m.hi, ...n.hi] };
        return of(own(a, c), t) && of(own(c, a), t);
      }
      if (/^(xor|vor|vp(or|xor|andn|cmpeqb|cmpgtb|minub|maxub|addb|subb|subusb|addusb))$/.test(name))
        return of(a) && of(c);
      if (/^(vmask|vsame|vdiffer|stopmask)$/.test(name)) return v.args.every(y => of(y, upTo(BigInt(v.aux.w))));
      if (name === "shl" || name === "shr") {
        const by = scaled(linear(c), name === "shl" ? -1n : 1n);
        return all(c) && of(a, { lo: [K(0n), ...moved(s.lo, by)], hi: [K(64n), ...moved(s.hi, by)] });
      }
      if (name === "bzhi") return all(c) && of(a, upTo(linear(c)));
      if (/^(addw|subw|mulw)$/.test(name)) return v.args.every(y => of(y, { lo: [K(0n)], hi: s.hi }));
      if (name === "vshift") return of(a, { lo: s.lo, hi: moved(s.hi, K(1n)) });
      if (name === "vsplat") return of(a, upTo(8n, ALL));
      if (name === "vpshufb" && !touched.has(a)) return of(c);
      if (
        name === "vswap" &&
        v.imm === 0x4en &&
        a.aux?.name === "vpshufb" &&
        a.args[1].op === "vconst" &&
        a.args[1].aux.bytes.every((k: number, i: number) => k === 15 - (i & 15))
      )
        return of(a.args[0], {
          lo: [K(0n), ...s.hi.map(l => minus(K(32n), l))],
          hi: [K(32n), ...s.lo.map(l => minus(K(32n), l))],
        });
      // The search for the first bit ends at one that is surely there, or at the 0 behind a text, or it is not believed from some place on.
      if (
        name === "ctzw" &&
        a.op === "stopmask" &&
        !a.aux.plan.set[0] &&
        a.args[0].op === "vload" &&
        ended(x, b, a.args[0])
      )
        return true;
      if (name === "ctz" || name === "ctzw") return [...surely(a), K(64n)].some(n => of(a, upTo(n, ALL)));
      if (name === "select" && a.op === "lt" && a.args.includes(c) && a.args.includes(v.args[2]) && a.args[0] === c)
        for (const [y, n] of [
          [same(c), v.args[2]],
          [same(v.args[2]), c],
        ])
          if (/^ctzw?$/.test(y.op) && all(n) && of(y.args[0], upTo(linear(n), ALL))) return true;
      if (name === "select")
        return (
          all(a) &&
          [true, false].every(yes => {
            const y = copy(x);
            assume(y, a, yes);
            return free(y, b, v.args[yes ? 1 : 2], s, depth + 1);
          })
        );
      if (name === "eq" && c.isConst) {
        const l = same(a).op === "or" && same(a).args[1].isConst ? same(same(a).args[0]) : same(a),
          fold = l === same(a) ? 0n : unsigned(same(a).args[1].imm);
        if (
          l.op === "load" &&
          Array.from({ length: l.aux.w }, (_, i) => BigInt(8 * i)).every(k => ((unsigned(c.imm) ^ fold) >> k) & 255n) &&
          ended(x, b, l)
        )
          return true;
      }
      if (name === "phi")
        return v.block.preds.every((q, i) => {
          const y = at(q, q.ins.length),
            m = v.block,
            there = (l: Lin) => substitute(l, m, i);
          edge(y, q, m);
          y.facts.push(...x.facts.slice(entry(m.idom!).facts.length).map(there));
          for (const o of x.closed) if (dominates(m, o.block)) y.closed.add(o);
          return free(y, q, v.args[i], { lo: s.lo.map(there), hi: s.hi.map(there) }, depth + 1);
        });
      return all(...v.args);
    }
    const what = "what lies around the bytes makes no difference";
    for (const b of f.blocks) {
      for (const phi of b.phis)
        if (b.loop?.head !== b && phi.args.some(a => touched.has(same(a)))) {
          touched.add(phi);
          if (free(at(b, 0), b, phi, ALL)) touched.delete(phi);
        }
      const x = at(b, 0);
      for (const v of b.ins) {
        const g = v.g[0],
          need = (y: Val, s = ALL) => demand(free(x, b, y, s), v.pos, what, "around");
        if (v.op === "use" && v.aux?.there)
          need(v.g.at(-2)!, {
            lo: ALL.lo,
            hi: [
              K(8n * BigInt(v.aux.w)),
              ...(isView(g) ? [scaled(minus(endOf(whole(g, false)), addressOf(v)), 8n)] : []),
            ],
          });
        else if (v.ty === "ghost" || GHOST_STATEMENTS.has(v.op) || same(v) !== v) {
        } else if (/load/.test(v.op)) {
          need(v.args[0]);
          if (isView(g) && (g.aux.lead || g.aux.slack || v.aux.page)) {
            touched.add(v);
            if (free(x, b, v, ALL)) touched.delete(v);
          }
        } else if (/store/.test(v.op)) {
          need(v.args[0]);
          const k = v.op === "store" ? 8n : 1n;
          need(v.args[1], {
            lo: ALL.lo,
            hi: [
              K(k * BigInt(v.aux.w)),
              ...(isView(g) ? [scaled(minus(endOf(whole(g, false)), addressOf(v)), k)] : []),
            ],
          });
        } else if (hasEffect(v) || v.op === "call") v.args.forEach(y => need(y));
        else if (v.args.some(a => touched.has(same(a)))) {
          touched.add(v);
          if (/^(and|or|shr|shl|bzhi|ctzw?|select|eq)$/.test(v.op) && free(x, b, v, ALL)) touched.delete(v);
          else if (v.aux?.name === "vpand" && free(x, b, v, { lo: ALL.lo, hi: [K(v.ty === "v16" ? 16n : 32n)] }))
            touched.delete(v);
        }
        passed(x, v);
      }
      for (const y of termUses(b.term)) demand(free(x, b, y, ALL), y.pos, what, "around");
      for (const n of b.succs)
        if (n.loop?.head === n)
          for (const phi of n.phis)
            if (phi.ty !== "ghost") {
              const y = copy(x);
              edge(y, b, n);
              demand(free(y, b, phi.args[n.preds.indexOf(b)], ALL), phi.args[n.preds.indexOf(b)].pos, what, "around");
            }
    }
  }

  /** A test whose outcome is proved costs nothing. */
  function decide(): [Block, boolean][] {
    const out: [Block, boolean][] = [];
    for (const b of f.blocks) {
      const t = b.term;
      if (t.t !== "br" || !/^l[te]$/.test(t.c.op)) continue;
      const d = minus(linear(t.c.args[1]), linear(t.c.args[0])),
        yes = t.c.op === "lt" ? plus(d, -1n) : d;
      if (entails(at(b, b.ins.length), yes)) out.push([b, true]);
      else if (entails(at(b, b.ins.length), plus(negate(yes), -1n))) out.push([b, false]);
    }
    return out;
  }
  /** What is new at the start and at the end of every block, once all has been checked. */
  function told(): Told {
    const since = (x: Context, y?: Context) => ({
      facts: x.facts.slice(y?.facts.length),
      differ: x.differ.slice(y?.differ.length),
      conds: [...x.conds].filter(([c]) => !y?.conds.has(c)),
    });
    return new Map(
      f.blocks.map(b => [
        b.id,
        {
          up: b.idom?.id,
          start: since(entry(b), b.idom && at(b.idom, b.idom.ins.length)),
          end: since(at(b, b.ins.length), entry(b)),
        },
      ]),
    );
  }
  infer();
  return { check, decide, told, stats };
}
