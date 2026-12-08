// What the values of a function are, as terms, on one way through it.
import { bits, type Block, type Data, dominates, type Func, M64, MAXPTR, range, same, type Val } from "./ir.ts";
import { K, type Known, mix, type Sum } from "./known.ts";
import { isView, type Lin, mayAlias, rootsOf } from "./opt.ts";
import type { News, Told } from "./prove.ts";
import * as T from "./terms.ts";
type Term = T.Term;

export const symbol = (name: string) => T.atom(`&${name}`, { range: [1n, MAXPTR] }),
  ones = (w: number) => T.num((1n << BigInt(8 * w)) - 1n),
  cut = (t: Term, w: number) => (w >= 8 ? t : T.and(t, ones(w))),
  holds = (c: Term) => T.not(T.eq(c, T.num(0n)));
let fresh = 0;
export const junk = (w?: number) => T.atom(`junk${fresh++}`, w ? { w } : {});
/** `phis` has what has got its value on this way. What has not is as it was when the way started. */
export type Way = { phis: Map<Val, Term>; known: Known };

/** From `start + lo` up to `start + size + hi`, from `home` on for as long as `of` lasts. */
export type Room = {
  of: number;
  home: Block;
  start: Val;
  size?: Val;
  lo: bigint;
  hi: bigint;
  lent: boolean;
  lapsed?: Set<Block>;
};
/** What the caller keeps as long as the function runs. */
export const lent = (f: Func, g?: Val) =>
  !!g && f.borrows && (isView(g) ? rootsOf(g).every(r => r.g[0].op === "param") : g.op === "param");
/** A field that never changes is written where its object is made, and that can be where another has been. */
export const changes = (store: Val, load: Val) =>
  !(load.aux.fixed && load.aux.frozen) && mayAlias(load.aux.place, store.aux.place);
export const remakes = (v: Val, b: Block) =>
  (v.op === "frame" && !!b.loop) ||
  (v.op === "vroot" && /^(fresh|scratch)/.test(v.aux.family)) ||
  (v.op === "narrow" && v.aux.fresh);
export function rooms(f: Func) {
  const all = new Map<string, Room>();
  for (const b of f.blocks)
    for (const v of b.ins) {
      const g = v.g[0];
      if (/^v(root|slice)$/.test(v.op) && !v.aux.optional && !v.aux.of)
        all.set(`${v.id}`, {
          of: v.id,
          home: b,
          start: v.g[0],
          size: v.g[1],
          lo: -BigInt(v.aux.lead ?? 0),
          hi: BigInt(v.aux.slack),
          lent: lent(f, v),
        });
      else if (/^v?load$/.test(v.op) && g && !isView(g) && /^(param|narrow|load)$/.test(g.op)) {
        const { lo, hi } = v.aux.place,
          home = f.blocks.find(x => x.ins.includes(g));
        if (home && hi - lo === v.aux.w)
          all.set(`${g.id} ${lo} ${hi}`, {
            of: g.id,
            home,
            start: g,
            lo: BigInt(lo),
            hi: BigInt(hi),
            lent: lent(f, g),
          });
      }
    }
  return [...all.values()];
}
/** A primitive gives memory back without a word to the lifetimes. It takes a call, or a word to another thread. */
const lapsed = (f: Func, r: Room) => {
  if (!r.lapsed) {
    r.lapsed = new Set(
      f.blocks.filter(b => b.ins.some(v => /^(call|sys|jsenter)$/.test(v.op) || (/store/.test(v.op) && v.aux.shared))),
    );
    for (const b of r.lapsed) for (const n of b.succs) if (n !== r.home) r.lapsed.add(n);
  }
  return r.lapsed;
};
/** What the program could read at the end of `b`, whichever way it goes on. */
export const readable = (f: Func, all: Room[], b?: Block) => {
  const gone = b && f.gone.get(b.id);
  return gone ? all.filter(r => dominates(r.home, b) && !gone.includes(r.of) && (r.lent || !lapsed(f, r).has(b))) : [];
};
/** If there is a first byte, so is the page that it is in. */
export const inside = (known: Known, r: Room, term: (v: Val) => Term, at: Term, w: number, around = true) => {
  if (!around && r.size) r = { ...r, lo: 0n, hi: 0n };
  const start = term(r.start),
    size = r.size ? term(r.size) : T.num(0n),
    from = known.simplest(T.sub(at, start)),
    lead = r.size && around && [64n, 32n, 16n, 8n].find(k => known.decide(holds(T.and(start, T.num(4096n - k)))));
  return (
    T.atoms(from).isDisjointFrom(T.atoms(start)) &&
    known.between(
      from,
      lead && -lead < r.lo && known.decide(T.lt(size, T.num(1n)), true) === false ? -lead : r.lo,
      T.sum([[size, 1n]], r.hi - BigInt(w)),
    )
  );
};

export function meanings(f: Func, data: Map<string, Data>, told: Told, stack: (v: Val) => Term) {
  const owner = new Map<Term, Val>(),
    home = new Map<Val, Block>(),
    byId = new Map<number, Val>(f.params.map(p => [p.id, p]));
  for (const b of f.blocks)
    for (const v of [...b.phis, ...b.ins]) {
      home.set(v, b);
      byId.set(v.id, v);
    }
  // A join of the same bits is these bits.
  const trivial = new Map<Val, Val>(),
    plain = (v: Val): Val => {
      for (;;) {
        v = same(byId.get(v.id) ?? v);
        const x = trivial.get((v = byId.get(v.id) ?? v));
        if (!x) return v;
        v = x;
      }
    };
  for (let changed = true; changed;) {
    changed = false;
    for (const b of f.blocks)
      for (const p of b.phis)
        if (!trivial.has(p) && p.ty !== "ghost") {
          const o = new Set(p.args.map(plain).filter(a => a !== p));
          if (o.size === 1) {
            trivial.set(p, [...o][0]);
            changed = true;
          }
        }
  }
  const fixed = new Map<Val, Partial<Term>>(),
    always = (v: Val) =>
      fixed.get(v) ??
      fixed.set(v, { zero: bits(v)[0], ...(range(v)[1] < 1n << 63n ? { range: range(v) } : {}) }).get(v)!;
  const unknown = (v: Val, time = ""): Term => {
    const name = `${f.symbol}%${v.id}${time}`,
      t =
        v.ty === "v16" || v.ty === "v32"
          ? T.atom(name, { w: v.ty === "v16" ? 16 : 32 })
          : v.op === "load" && v.aux.signed
            ? T.atom(name, { range: [0n, 0xffffffffn] })
            : v.op === "call" && v.aux.bool && !v.aux.checked
              ? T.atom(name)
              : T.atom(name, always(v));
    owner.set(t, v);
    return v.op === "load" && v.aux.signed
      ? Object.assign(T.sext32(t), v.aux.range ? { range: v.aux.range } : {})
      : v.op === "call" && v.aux.bool && !v.aux.checked
        ? cut(t, 1)
        : t;
  };
  /** What is read or returned now need not be what it was the last time. */
  const anew = (s: Way, v: Val) => {
    const t = unknown(v, `'${fresh++}`);
    s.phis.set(v, t);
    return t;
  };
  /** With `of`, what `v0` does is done to something else. */
  const term = (s: Way, v: Val, of?: Term[]) => s.known.now(made(s, v, of));
  /** It is computed now, and stays as it is. */
  const define = (s: Way, v: Val) => {
    s.phis.delete(v);
    const t = term(
      s,
      v,
      v.args.map(a => term(s, a)),
    );
    s.phis.set(v, t);
    return t;
  };
  const made = (s: Way, v0: Val, of?: Term[]): Term => {
    const v = plain(v0),
      a = (i: number) => (of ? of[i] : made(s, v.args[i])),
      shift = (name: string) => T.opaque(name, [a(0), a(1)]);
    if (!of && s.phis.has(v)) return s.phis.get(v)!;
    switch (v.op) {
      case "const":
        return T.num(v.imm);
      case "sym":
        return symbol(v.aux);
      case "frame":
      case "sp":
      case "reserve":
        return stack(v);
      case "phi":
      case "load":
      case "vload":
      case "param":
      case "call":
      case "sys":
      case "jsenter":
        if (of) break;
        return home.has(v) || v.op === "param" ? unknown(v) : anew(s, v);
      case "inner":
      case "row":
        return T.sum(
          v.args.map((_, i) => [a(i), 1n]),
          v.imm,
        );
      case "add":
      case "addw":
        return T.add(a(0), a(1));
      case "sub":
      case "subw":
        return T.sub(a(0), a(1));
      case "mul":
      case "mulw":
        return T.mul(a(0), a(1));
      // That the dividend has 32 bits is among what has been proved.
      case "div": {
        const d = v.args[1].imm,
          r = range(v.args[0])[1],
          hi = r < 0xffffffffn ? r : 0xffffffffn;
        for (let k = 0n; k < 64n; k++) {
          const c = ((1n << k) + d - 1n) / d;
          if ((c * d - (1n << k)) * hi < 1n << k && c * hi <= M64) return T.shr(T.mul(a(0), T.num(c)), k);
        }
        return T.opaque("div", [a(0), a(1)]);
      }
      case "and":
        return T.and(a(0), a(1));
      case "or":
        return T.or(a(0), a(1));
      case "xor":
        return T.xor(a(0), a(1));
      case "shl":
        return shift("shlv");
      case "shr":
        return shift("shrv");
      case "eq":
        return T.eq(a(0), a(1));
      case "ne":
        return T.not(T.eq(a(0), a(1)));
      case "lt":
        return T.lt(a(0), a(1));
      case "le":
        return T.not(T.lt(a(1), a(0)));
      case "ltu":
        return T.ltu(a(0), a(1));
      case "leu":
        return T.not(T.ltu(a(1), a(0)));
      case "select":
        return T.select(holds(a(0)), a(1), a(2));
      case "sext32":
        return T.sext32(a(0));
      case "ctzw":
        return T.ctz32(v.aux.w === 32 ? a(0) : T.or(a(0), T.num(0x10000n)));
      case "vturn":
        return T.opaque("vpshufd", [a(0)], v.imm, 16);
      case "ctz":
      case "clz":
      case "popcnt":
      case "bswap":
        return T.opaque(v.op, [a(0)]);
      case "bzhi":
      case "crc":
        return T.opaque(v.op, [a(0), a(1)]);
      case "inset":
        if (!v.aux.set.every((x: number, i: number) => !x === !data.get(v.aux.table)!.bytes[i]))
          throw new Error("table of a set");
        return T.not(T.eq(s.known.table(T.add(symbol(v.aux.table), a(0)), 1, true) ?? junk(), T.num(0n)));
      case "within":
        return T.not(T.ltu(T.num(v.aux.hi - v.aux.lo), T.sum([[a(0), 1n]], -v.aux.lo)));
      case "bit":
        return T.bit(cut(a(0), 4), a(1));
      case "vconst":
        return T.vconst(v.aux.bytes);
      case "vzero":
        return T.vconst(new Uint8Array(v.ty === "v16" ? 16 : 32));
      case "vor":
        return T.vop("vpor", a(0), a(1));
      case "vop":
        return T.vop(v.aux.name, a(0), a(1));
      case "vsame":
        return T.movemask(T.vop("vpcmpeqb", a(0), a(1)));
      case "vshift":
        return T.opaque("vpsrlw", [a(0)], v.imm, a(0).w);
      case "vswap":
        return T.opaque("vpermq", [a(0)], v.imm, 32);
      case "vtwice":
        return T.opaque("twice", [a(0)], 0n, 32);
      case "vsplat":
        return T.opaque("splat", [cut(a(0), 1)], 0n, v.ty === "v16" ? 16 : 32);
      case "vfirst":
        return T.opaque("first8", [a(0)]);
      case "vquad":
        return T.opaque("quad", [a(0)], 0n, v.ty === "v16" ? 16 : 32);
      case "vany":
        return T.opaque("any", [a(0)]);
      case "vcross":
        return f.arm
          ? T.opaque("cross", [a(0)], 0n, 16)
          : T.vop("vpmuludq", a(0), T.opaque("vpshufd", [a(0)], 0xb1n, 16));
      case "vmask":
        return T.movemask(a(0));
      case "vdiffer":
        return T.xor(T.movemask(T.vop("vpcmpeqb", a(0), a(1))), T.num((1n << BigInt(v.aux.w)) - 1n));
      case "stopmask":
        return T.lanes(
          a(0),
          v.aux.plan.set.map((x: number) => +!x),
        );
    }
    throw new Error(`no meaning for ${v.op}`);
  };
  /** What the prover has shown to hold here. What it mentions and the program no longer has is something, the same in all of it. */
  const tell = (s: Way, ...all: News[]) => {
    if (!all.some(n => n.facts.length + n.differ.length + n.conds.length)) return;
    const phis = new Map(s.phis),
      some = <X,>(x: (X | undefined)[]) => x.filter(y => y) as X[];
    let said: [Sum[], Sum[], [Term, boolean][]] | undefined;
    s.known.promise(known => {
      // It is said once for all the ways that part from here, so nothing goes into it that only holds on one.
      const then = { phis, known: known.blank() },
        tried = (v: Val) => {
          try {
            return term(then, v);
          } catch {}
        };
      const sum = (l: Lin) => {
        let r = K(l.c);
        for (const [v, k] of l.t) {
          const t = tried(v);
          if (!t || (v.ty !== "int" && T.span(t)[0] < 0n)) return;
          r = mix(r, known.flat(t), k);
        }
        return r;
      };
      known.told(
        ...(said ??= [
          some(all.flatMap(n => n.facts.map(sum))),
          some(all.flatMap(n => n.differ.map(sum))),
          some(
            all.flatMap(n =>
              n.conds.map(([c, yes]) => {
                const t = tried(c);
                return t && [holds(t), yes];
              }),
            ),
          ),
        ]),
      );
    });
  };
  const atStart = (s: Way, b: Block) => told.has(b.id) && tell(s, told.get(b.id)!.start),
    atEnd = (s: Way, b: Block) => told.has(b.id) && tell(s, told.get(b.id)!.end);
  /** All of it, for a way that starts at `b`. */
  const upTo = (s: Way, b: Block) => {
    let d: Block | undefined = b;
    while (d && !told.has(d.id)) d = d.idom;
    const all: News[] = [];
    for (let id = d?.id; id !== undefined; id = told.get(id)!.up)
      all.unshift(told.get(id)!.start, ...(id === b.id ? [] : [told.get(id)!.end]));
    tell(s, ...all);
  };
  return { owner, home, byId, trivial, plain, unknown, anew, term, define, atStart, atEnd, upTo };
}
