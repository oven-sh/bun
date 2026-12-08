// What holds on one way through a function: for validate.ts, which follows the ways, and for whoever wants to know what it will accept.
import { M64, MAXI, MINI, signed } from "./ir.ts";
import { feasible } from "./simplex.ts";
import * as T from "./terms.ts";
type Term = T.Term;

/** Over the values of terms, read as signed numbers, and exact. As a fact it is at least 0. */
export type Sum = { c: bigint; t: Map<Term, bigint> };
export const K = (c: bigint): Sum => ({ c, t: new Map() }),
  plus = (a: Sum, c: bigint): Sum => ({ c: a.c + c, t: a.t });
export function mix(a: Sum, b: Sum, k: bigint): Sum {
  const t = new Map(a.t);
  for (const [x, n] of b.t) {
    const m = (t.get(x) ?? 0n) + n * k;
    if (m) t.set(x, m);
    else t.delete(x);
  }
  return { c: a.c + b.c * k, t };
}
const minus = (a: Sum, b: Sum) => mix(a, b, -1n),
  less = (a: Sum) => mix(K(0n), a, -1n),
  alone = (t: Term): Sum => ({ c: 0n, t: new Map([[t, 1n]]) }),
  FEW = 1024n;
const free = new Map<Term, Term[]>(),
  unknowns = (t: Term) =>
    free.get(t) ??
    free
      .set(
        t,
        [...T.atoms(t)].filter(x => x.name![0] !== "&"),
      )
      .get(t)!;

export class Known {
  private yes = new Map<Term, boolean>();
  private none = new Set<Term>();
  private among = new Map<Term, bigint[]>();
  private facts: Sum[] = [];
  private differ: Sum[] = [];
  private open: [Term, boolean][] = [];
  private later: ((k: Known) => void)[] = [];
  private depth = 0;
  private busy = false;
  private picking = false;
  constructor(private constant: (name: string) => Uint8Array | undefined) {}
  fork() {
    return Object.assign(new Known(this.constant), {
      yes: new Map(this.yes),
      none: new Set(this.none),
      among: new Map(this.among),
      facts: [...this.facts],
      differ: [...this.differ],
      open: [...this.open],
      later: [...this.later],
      depth: this.depth,
    });
  }
  blank() {
    return new Known(this.constant);
  }
  /** What has been proved of the program is only fetched when it is missed. */
  promise(tell: (k: Known) => void) {
    this.later.push(tell);
  }
  told(facts: Sum[], differ: Sum[], tests: [Term, boolean][]) {
    const n = this.open.length;
    this.facts.push(...facts);
    this.differ.push(...differ);
    for (const [c, yes] of tests) if (!this.add(c, yes)) this.facts.push(K(-1n));
    this.open.length = n;
  }

  /** A load from the constants of the object file, if it cannot leave them. */
  table(at: Term, w: number, deep = false): Term | undefined {
    const base = (at.op === "sum" ? at.a : [at]).find(p => p.name && this.constant(p.name)),
      bytes = base && this.constant(base.name!)!;
    if (!bytes) return;
    const index = T.sub(at, base),
      [lo, hi] = this.span(index),
      most = BigInt(bytes.length - w);
    if ((lo < 0n || hi > most) && !(deep && this.between(index, 0n, T.num(most)))) return;
    const part = bytes.subarray(Number(lo), Number(lo) + w);
    return lo !== hi
      ? Object.assign(T.opaque("table", [at], 0n, w), { zero: M64 ^ ((1n << BigInt(8 * Math.min(w, 8))) - 1n) })
      : w > 8
        ? T.vconst(Uint8Array.from(part))
        : T.num(part.reduceRight((n, x) => (n << 8n) | BigInt(x), 0n));
  }

  between(t: Term, lo: bigint, hi: Term): boolean {
    this.settle();
    const n = this.number(t);
    if (this.holds(plus(n, -lo)) && this.holds(minus(this.number(hi), n))) return true;
    const c = this.depth < 2 && T.parts(t).findLast(e => e.op === "select")?.a[0];
    return (
      !!c &&
      [true, false].every(yes => {
        const k = this.fork();
        k.depth++;
        return !k.add(c, yes) || k.between(k.simplest(t), lo, hi);
      })
    );
  }

  // ── Numbers that have few values are tried one by one ──
  value(t: Term, x: Term, k: bigint) {
    return T.evaluate(t, x, k, (name, at, w) => {
      const b = this.constant(name);
      return b && at + BigInt(w) <= b.length
        ? b.subarray(Number(at), Number(at) + w).reduceRight((n, c) => (n << 8n) | BigInt(c), 0n)
        : undefined;
    });
  }
  values(x: Term): bigint[] | undefined {
    const [lo, hi] = T.span(x);
    return (
      this.among.get(x) ??
      (x.w === undefined || x.w <= 8
        ? lo >= 0n && hi < FEW
          ? Array.from({ length: Number(hi - lo) + 1 }, (_, i) => lo + BigInt(i)).filter(k => !(k & T.zeros(x)))
          : undefined
        : undefined)
    );
  }
  /** The one number with few values that `t` depends on. */
  subject(t: Term): Term | undefined {
    const all = unknowns(t),
      whole = (u: Term) => this.among.has(u) || u.op === "atom" || (u.op === "and" && this.values(u));
    if (all.length === 1 && this.values(all[0])) return all[0];
    const parts = T.parts(t, whole).filter(u => whole(u) && unknowns(u).length);
    return parts.length === 1 && this.values(parts[0]) ? parts[0] : undefined;
  }
  /** False if none is left. */
  only(x: Term, values: bigint[]) {
    const first = !this.among.has(x);
    this.among.set(x, values);
    if (first)
      for (const [c, yes] of this.yes)
        if (this.subject(c) === x)
          this.among.set(x, (values = values.filter(k => this.value(c, x, k) !== BigInt(!yes))));
    return values.length > 0;
  }
  private span(t: Term): [bigint, bigint] {
    const x = this.among.size ? this.subject(t) : undefined,
      all = x && this.among.get(x)?.map(k => this.value(t, x, k));
    return all?.length && !all.includes(undefined)
      ? all.map(k => signed(k!)).reduce(([lo, hi], k) => [k < lo ? k : lo, k > hi ? k : hi], [MAXI, MINI])
      : T.span(t);
  }

  /** False if that cannot be. */
  add(c: Term, yes: boolean): boolean {
    if (c.op === "not") return this.add(c.a[0], !yes);
    if (c.op === "num") return !!c.k === yes;
    if (this.yes.has(c)) return this.yes.get(c) === yes;
    this.yes.set(c, yes);
    this.open.push([c, yes]);
    if (yes && c.op === "eq")
      for (const x of [c.a[0], ...(c.a[0].op === "or" ? c.a[0].a : (c.a[0].parts ?? []))]) this.none.add(x);
    // One of two is not 0 if it is not the one that is, and 0 if it is not the one that is not.
    if (!yes && c.op === "eq") {
      const [p, a, b] = c.a[0].a,
        nothing = T.num(0n);
      if (
        c.a[0].op === "select" &&
        T.eq(a, nothing) === p &&
        !(this.add(p, false) && this.add(T.eq(b, nothing), false))
      )
        return false;
      for (const n of this.none)
        if (n.op === "select" && T.eq(n.a[2], nothing) === c && !this.add(n.a[0], true)) return false;
    }
    const x = this.subject(c);
    if (x)
      return this.only(
        x,
        this.values(x)!.filter(k => this.value(c, x, k) !== BigInt(!yes)),
      );
    return (
      !(yes && c.op === "ltu" && c.a[1].op === "num" && c.a[1].k <= FEW) ||
      this.only(
        c.a[0],
        Array.from({ length: Number(c.a[1].k) }, (_, i) => BigInt(i)),
      )
    );
  }
  decide(c: Term, deep = false): boolean | undefined {
    if (c.op === "not") {
      const d = this.decide(c.a[0], deep);
      return d === undefined ? d : !d;
    }
    if (c.op === "num") return !!c.k;
    if (this.yes.has(c)) return this.yes.get(c);
    const x = this.subject(c),
      all = x && new Set(this.values(x)!.map(k => this.value(c, x, k)));
    if (all?.size === 1 && !all.has(undefined)) return all.has(1n);
    if (!deep) return;
    if (!this.busy && (this.later.length || this.open.length)) {
      this.settle();
      const d = this.decide(c);
      if (d !== undefined) return d;
    }
    const p = T.again(
      c,
      c.a.map(a => this.plain(a)),
    );
    if (p !== c) {
      const d = this.decide(p, true);
      if (d !== undefined) return d;
    }
    // Whether one of two is 0 tells which it is, and then whether that is.
    if (!this.picking) {
      this.picking = true;
      let d =
        p === c
          ? undefined
          : [...this.yes].slice(-8).find(
              ([o]) =>
                o.op === p.op &&
                T.again(
                  o,
                  o.a.map(a => this.plain(a)),
                ) === p,
            )?.[1];
      for (const [o, yes] of this.yes)
        if (d === undefined && o.op === "eq" && o.a[0].op === "select") {
          const [which, x, y] = o.a[0].a,
            [m, n] = [x, y].map(e => T.eq(e, T.num(0n)));
          if (c !== which && c !== m && c !== n) continue;
          const first =
            this.decide(which) ??
            (c !== m && this.decide(m, true) === !yes
              ? false
              : c !== n && this.decide(n, true) === !yes
                ? true
                : undefined);
          d = c === which ? first : first === (c === m) ? yes : undefined;
        }
      this.picking = false;
      if (d !== undefined) return d;
    }
    // It is not the number with which something that holds would not.
    if (c.op === "eq") {
      const [d] = c.a,
        y = d.op === "sum" ? T.sum([[d, 1n]], -d.k) : d,
        k = d.op === "sum" ? BigInt.asUintN(64, -d.k) : 0n;
      for (const [o, yes] of this.yes) if (this.value(o, y, k) === BigInt(!yes)) return false;
    }
    if (!/^(lt|ltu|eq)$/.test(c.op)) return;
    const [m, n] = c.a.map(a => this.number(a));
    if (c.op === "eq")
      return this.differ.some(d => [minus(d, m), mix(d, m, 1n)].some(e => !e.c && !e.t.size)) ||
        this.holds(plus(m, -1n)) ||
        this.holds(plus(less(m), -1n))
        ? false
        : this.within(m, 0n, 0n) || undefined;
    if (c.op === "ltu" && !this.holds(n)) return;
    if (c.op === "ltu" && !this.holds(m))
      return this.holds(plus(less(m), -1n)) || this.holds(minus(m, n)) ? false : undefined;
    return this.holds(plus(minus(n, m), -1n)) || (this.holds(minus(m, n)) ? false : undefined);
  }
  settle() {
    if (this.busy) return;
    this.busy = true;
    for (const tell of this.later.splice(0)) tell(this);
    for (let before = Infinity; this.open.length && this.open.length < before;) {
      before = this.open.length;
      const all = this.open;
      this.open = [];
      this.open.push(...all.filter(([c, yes]) => !this.learn(c, yes)));
    }
    this.busy = false;
  }
  /** False if it cannot be said as a sum yet. */
  private learn(c: Term, yes: boolean): boolean {
    // That it is 0 is what is to be learnt, so it is not used on itself.
    const itself = c.op === "eq" && this.none.delete(c.a[0]),
      x = this.subject(c),
      some = x && this.among.get(x);
    if (some) this.among.delete(x);
    const p = T.again(
      c,
      c.a.map(a => this.plain(a)),
    );
    if (itself) this.none.add(c.a[0]);
    if (some) this.among.set(x, some);
    if (p !== c) {
      if (!this.add(p, yes)) this.facts.push(K(-1n));
      return true;
    }
    if (!/^(lt|ltu|eq)$/.test(c.op)) return true;
    const [m, n] = c.a.map(a => this.number(a));
    if (c.op === "eq") {
      if (yes) this.facts.push(m, less(m));
      else this.differ.push(m);
      return true;
    }
    if (c.op === "ltu") {
      if (!this.holds(yes ? n : m)) return false;
      this.facts.push(yes ? m : n);
    }
    this.facts.push(yes ? plus(minus(n, m), -1n) : minus(m, n));
    return true;
  }

  // ── Sums ──
  /** A sum that does not wrap around is the sum of its parts. */
  number(t: Term): Sum {
    if (t.op === "num") return K(signed(t.k));
    const l = t.op === "sum" && { c: signed(t.k), t: new Map(t.a.map((p, i) => [p, signed(t.by![i])])) };
    return l && this.within(l, MINI, MAXI) ? l : alone(t);
  }
  /** The same, as far as it shows at a glance. */
  flat(x: Term): Sum {
    const [l, h] = T.span(x);
    return x.op === "sum" && (l > MINI || h < MAXI)
      ? { c: signed(x.k), t: new Map(x.a.map((p, i) => [p, signed(x.by![i])])) }
      : x.op === "num"
        ? K(signed(x.k))
        : alone(x);
  }
  private within(l: Sum, lo: bigint, hi: bigint) {
    return this.holds(plus(l, -lo)) && this.holds(plus(less(l), hi));
  }
  /** What follows from how a number is made. */
  private made(t: Term): Sum[] {
    const [lo, hi] = this.span(t),
      me = alone(t),
      out = [plus(me, -lo), plus(less(me), hi)],
      [a, b, c] = t.a,
      flat = (x: Term) => this.flat(x);
    if (t.op === "select") {
      const d = this.decide(a),
        ordered = a.op === "lt" || (a.op === "ltu" && a.a.every(x => T.span(x)[0] >= 0n)),
        upTo = (x: Term) =>
          a.a[1] === x || (x.op === "num" && a.a[1].op === "num" && signed(a.a[1].k) === signed(x.k) + 1n);
      if (d !== undefined) out.push(minus(me, flat(d ? b : c)), minus(flat(d ? b : c), me));
      else if (ordered && a.a[0] === b && upTo(c)) out.push(minus(flat(b), me), minus(flat(c), me));
      else if (ordered && a.a[0] === c && upTo(b)) out.push(minus(me, flat(b)), minus(me, flat(c)));
    } else if (t.op === "shr" && T.span(a)[0] >= 0n) {
      const d = mix(flat(a), me, -(1n << t.k));
      out.push(d, plus(less(d), (1n << t.k) - 1n));
    } else if (t.op === "and") for (const x of t.a) if (T.span(x)[0] >= 0n) out.push(minus(flat(x), me));
    return out;
  }
  static patience = Infinity;
  private solve(goal: Sum, depth: number) {
    if (--Known.patience < 0) throw new Error("this takes too long to see through");
    const index = new Map<Term, number>(),
      taken: Sum[] = [plus(less(goal), -1n)],
      note = (l: Sum) => {
        for (const x of l.t.keys())
          if (!index.has(x)) {
            index.set(x, index.size);
            fresh.push(x);
          }
      };
    let rest = this.facts,
      fresh: Term[] = [];
    note(goal);
    for (let d = 0; fresh.length; d++) {
      const now = new Set(fresh),
        near = (l: Sum) => !l.t.size || ([...l.t.keys()].some(x => now.has(x)) && (d < depth || l.t.size === 1)),
        more = [...fresh.flatMap(x => this.made(x)).filter(near), ...rest.filter(near)];
      fresh = [];
      rest = rest.filter(l => !near(l));
      taken.push(...more);
      more.forEach(note);
    }
    return !feasible(
      taken.map(l => ({
        c: l.c,
        t: [...l.t].flatMap(([x, k]): [number, bigint][] => (k ? [[index.get(x)!, k]] : [])),
      })),
      index.size,
    );
  }
  private holds(goal: Sum): boolean {
    let least = goal.c;
    for (const [x, k] of goal.t) least += k * this.span(x)[k > 0n ? 0 : 1];
    if (least >= 0n) return true;
    if (!goal.t.size && !this.facts.some(l => !l.t.size && l.c < 0n)) return false;
    if (this.solve(goal, 1) || this.solve(goal, 3)) return true;
    // What is not 0 and not below is above.
    this.differ = this.differ.filter(
      d =>
        ![...d.t.keys()].some(x => goal.t.has(x)) ||
        ![d, less(d)].some(e => this.solve(e, 3) && this.facts.push(plus(e, -1n))),
    );
    return this.solve(goal, 99);
  }

  // ── Two ways to write the same ──
  private plain(t: Term, memo = new Map<Term, Term>()): Term {
    let r = memo.get(t);
    if (r) return r;
    if ((Known.patience -= 1e-3) < 0) throw new Error("this takes too long to see through");
    const one = (x: Term) =>
        this.among.get(x)?.length === 1 ? T.num(this.among.get(x)![0]) : this.none.has(x) ? T.num(0n) : undefined,
      a = one(t) ? [] : t.a.map(x => this.plain(x, memo));
    r = one(t) ?? (t.op === "table" ? (a[0] === t.a[0] ? t : (this.table(a[0], t.w!, true) ?? t)) : T.again(t, a));
    const [x, y, z] = r.a,
      told = T.isBool(r) ? this.decide(r) : r.op === "select" ? this.decide(x, true) : undefined;
    if (told !== undefined && r.op === "select" && t.op === "select" && x === a[0]) this.yes.set(t.a[0], told);
    if (told !== undefined) r = r.op === "select" ? (told ? y : z) : T.num(BigInt(told));
    else if (r.op === "bzhi" && this.within(this.number(y), 64n, 255n)) r = x;
    else if (
      r.op === "sext32" &&
      x.op === "and" &&
      x.a.length === 1 &&
      x.k === 0xffffffffn &&
      this.within(this.number(x.a[0]), -(1n << 31n), (1n << 31n) - 1n)
    )
      r = x.a[0];
    else if (r.op === "and" && r.a.length === 1) {
      // What fits under the mask is not changed by it.
      const n = r.k.toString(2).length,
        all = (1n << BigInt(n)) - 1n,
        whole =
          x.op === "sum"
            ? T.sum(
                x.a.map((p, i) => [p, BigInt.asIntN(n, x.by![i])]),
                BigInt.asIntN(n, x.k),
              )
            : x;
      if (((r.k | T.zeros(x)) & all) === all && this.within(this.number(whole), 0n, all)) r = whole;
    }
    memo.set(t, r);
    return r;
  }
  /** The number that it is, as far as it shows at a glance. */
  now(t: Term): Term {
    const some = this.among.get(t);
    return t.op === "not"
      ? T.not(this.now(t.a[0]))
      : this.yes.has(t)
        ? T.num(BigInt(this.yes.get(t)!))
        : this.none.has(t)
          ? T.num(0n)
          : some?.length === 1
            ? T.num(some[0])
            : t;
  }
  show(v: Term) {
    const one = (t: Term): string =>
      t.a.length
        ? `${t.op}#${t.id}(${t.a.map((x, i) => (t.by ? `${signed(t.by[i])}*` : "") + (x.a.length ? `${x.op}#${x.id}` : T.text(x)))}${t.k ? `,${signed(t.k)}` : ""})`
        : T.text(t);
    console.error(
      [
        one(v),
        ...T.parts(v).map(one),
        "SIMPLE",
        ...T.parts(this.simplest(v)).map(one),
        "YES",
        ...[...this.yes].slice(-12).flatMap(([c, y]) => [`${y} ${one(c)}`, ...c.a.map(x => `    ${one(x)}`)]),
        "AMONG",
        ...[...this.among].map(([x, k]) => `${one(x)} ${k.slice(0, 5)}`),
        "FACTS",
        ...this.facts.slice(-12).map(l => `${l.c} ${[...l.t].map(([x, k]) => `${k}*${one(x)}`)}`),
      ].join("\n"),
    );
    process.exit(1);
  }
  /** No way gets here. */
  absurd() {
    this.settle();
    return this.solve({ c: -1n, t: new Map(this.facts.flatMap(l => [...l.t.keys()].map(x => [x, 0n]))) }, 99);
  }
  simplest(t: Term) {
    this.settle();
    return this.plain(t);
  }
  same(x: Term, y: Term): boolean {
    if (x === y) return true;
    this.settle();
    const [p, q] = [this.plain(x), this.plain(y)],
      wide = (p.w ?? 8) > 8 || (q.w ?? 8) > 8,
      others = (m: Term, n: Term) => m.a.filter(e => !n.a.includes(e));
    if (
      p === q ||
      this.facts.some(l => !l.t.size && l.c < 0n) ||
      (!wide && this.decide(T.eq(x, y))) ||
      (!wide && this.within(this.number(T.sub(p, q)), 0n, 0n))
    )
      return true;
    if (
      p.op === q.op &&
      p.op !== "atom" &&
      p.a.length === q.a.length &&
      T.again(p, q.a) === q &&
      (/^(and|or|xor)$/.test(p.op) && others(p, q).length === 1
        ? this.same(others(p, q)[0], others(q, p)[0])
        : p.a.every((e, i) => this.same(e, q.a[i])))
    )
      return true;
    for (const [c, n] of [
      [p, q],
      [q, p],
    ])
      if (T.isBool(c) && n.op === "num" && n.k < 2n && this.decide(c, true) === !!n.k) return true;
    // One way and the other.
    const choice = (t: Term) => T.parts(t).findLast(e => e.op === "select")?.a[0],
      c = this.depth < 3 && (choice(p) ?? choice(q));
    return (
      !!c &&
      this.decide(c) === undefined &&
      [true, false].every(yes => {
        const k = this.fork();
        k.depth++;
        return !k.add(c, yes) || k.same(p, q);
      })
    );
  }
}
