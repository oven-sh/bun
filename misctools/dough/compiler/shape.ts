// The same function with other blocks: what is small is made again where that saves a jump or decides a test. Nothing here is trusted.
// It goes the ways that validate.ts will go and asks what that will know.
import {
  bits,
  Block,
  type Data,
  dominates,
  find,
  Func,
  hasEffect,
  type Loop,
  range,
  resolve,
  signed,
  termUses,
  Val,
} from "./ir.ts";
import { Known } from "./known.ts";
import { changes, holds, meanings, type Way } from "./meaning.ts";
import * as T from "./terms.ts";

/** What is known at the end of a block. */
export const HERE = Symbol();
/** Which value stands for which of the program, at the start of a block. */
export type Stands = {
  of: Block;
  state: Map<Val, Val>;
  says?: Map<Val, unknown>;
  facts?: [unknown, boolean][];
  spent?: Set<Val>;
};
export type Copied = Block & {
  stands?: Stands;
  name?: string;
  last?: string;
  starts?: Block;
  origin?: Block;
  loads?: Set<number>;
  owes?: boolean;
  like?: string;
  tag?: string;
  odds?: number[];
  early?: boolean;
  [HERE]?: Here;
  extra?: string;
  given?: Map<Val, bigint>;
};
export type Chosen = Val & { of?: Val; root?: Val; claim?: unknown };
type Load = { at: T.Term; v: Val; value: T.Term; unused?: boolean };
export type Here = Way & {
  env: Map<Val, Val>;
  made: Map<T.Term, Val>;
  loads: Load[];
  chain: Block[];
  freq: number;
  owes?: boolean;
  given?: Map<Val, bigint>;
};
/** `price` is what an instruction more has to save. What is not named in `versions` and `copies` is not made, and without them all that could pay is, to be counted. `odds` is what has been counted before. */
export type Policy = {
  size: number;
  turn: number;
  tail: number;
  lift: number;
  steady?: number;
  most?: number;
  price: number;
  taken: number;
  versions?: Set<string>;
  copies?: Set<string>;
  whole?: Set<string>;
  odds?: Odds;
  judge?: { by: Odds; kept: string[] };
};
export type Odds = (name: string) => Record<string, number> | undefined;
export const PLAIN: Policy = {
  size: -1,
  turn: -1,
  tail: -1,
  lift: 2,
  price: Infinity,
  taken: 2,
  versions: new Set(),
  copies: new Set(),
};
const LEAF = /^(phi|param|v?load|call|sys|jsenter)$/,
  FREE = /^(const|sym|frame|vconst|vzero|sp)$/,
  COMMUTES = /^(addw?|mulw?|and|or|xor|eq|ne)$/;

export function shape(
  f: Func,
  data: Map<string, Data>,
  usually: (from: Block, to: Block) => number,
  freq: Map<Block, number>,
  policy: Policy,
): Func {
  const m = meanings(f, data, f.told, v =>
    v.op === "frame"
      ? T.sum(
          [
            [
              T.atom(`frame ${f.symbol} ${f.frames.indexOf(v.aux)}`, {
                range: [4096n, (1n << 56n) - 1n],
                low: [0n, 4],
              }),
              1n,
            ],
          ],
          v.imm,
        )
      : T.atom(`${v.op} ${f.symbol}`),
  );
  // What is wanted behind the start of a block, and what that is made of.
  const liveIn = new Map<Block, Set<Val>>(f.blocks.map(b => [b, new Set()]));
  for (let changed = true; changed;) {
    changed = false;
    for (const b of f.blocks.toReversed()) {
      const live = new Set<Val>(termUses(b.term));
      for (const s of b.succs) {
        const k = s.preds.indexOf(b);
        for (const v of liveIn.get(s)!) live.add(s.phis.includes(v) ? v.args[k] : v);
      }
      for (const v of b.ins.toReversed()) {
        live.delete(v);
        v.args.forEach(a => live.add(a));
      }
      for (const v of live) if (FREE.test(v.op)) live.delete(v);
      if (live.size !== liveIn.get(b)!.size) {
        liveIn.set(b, live);
        changed = true;
      }
    }
  }
  const place = new Map(f.blocks.flatMap(b => [...b.phis, ...b.ins]).map((v, i) => [v, i])),
    wanted = new Map<Block, Val[]>();
  for (const b of f.blocks) {
    const all = new Set(liveIn.get(b));
    for (const v of all)
      if (!/^(phi|call|sys|jsenter)$/.test(v.op)) for (const a of v.args) if (!FREE.test(a.op)) all.add(a);
    wanted.set(
      b,
      [...all].sort((x, y) => (place.get(x) ?? -1) - (place.get(y) ?? -1)),
    );
  }
  const size = (b: Block) =>
    b.ins.reduce(
      (n, v) =>
        n +
        (FREE.test(v.op) || v.op === "keep"
          ? 0
          : /^(call|sys|jsenter)$/.test(v.op)
            ? 20
            : v.op === "stopmask"
              ? 5
              : v.op === "select"
                ? 2
                : 1),
      0,
    );
  const about = new Map<Val, object>(),
    copies = new Set<string>(),
    id = (b: Block) => b.id - f.entry.id,
    asked = new Map<string, boolean | undefined>(),
    named = (n: Copied, to: Block) => {
      const key = `${n.name}>${id(to)}`;
      return key.length > 40 ? `h${Bun.hash(key).toString(36)}` : key;
    };
  const inFrame = (v: Val): boolean => (v = m.plain(v)).op === "frame" || (!LEAF.test(v.op) && v.args.some(inFrame));
  const counted = (odds: Odds | undefined, n: Copied, b: Block, to: Block) => {
      const c = odds?.(n.name!) ?? odds?.(n.like!),
        all = c ? b.succs.reduce((k, x) => k + (c[id(x)] ?? 0), 0) : 0;
      return all ? ((c![id(to)] ?? 0) + 1e-4 * all) / all : usually(b, to);
    },
    chance = usually,
    hard = new Set<string>(),
    always = new Map<string, Map<Val, bigint>>(),
    doubted = new Set<string>();
  // What a number can decide or make simpler.
  const matters = new Set<Val>();
  for (const b of f.blocks) {
    if (b.term.t === "br" || b.term.t === "switch") termUses(b.term).forEach(v => matters.add(v));
    for (const v of b.ins)
      if (!/^(v?store|call|sys|jsenter|keep|addw?|subw?)$/.test(v.op))
        (v.op === "select" ? v.args.slice(0, 1) : v.args).forEach(a => matters.add(a));
  }
  const tested = new Set(f.blocks.flatMap(b => (b.term.t === "br" || b.term.t === "switch" ? termUses(b.term) : [])));
  for (const v of matters) if (/^(phi|addw?|subw?|select)$/.test(v.op)) v.args.forEach(a => matters.add(a));
  // What is the same in every turn of a loop, as long as memory is.
  const steady = new Map<Block, Val[]>(),
    long = new Set<Block>(),
    weight = new Map<Val, number>(),
    carried = new Map<string, Map<Val, bigint | undefined>>(),
    READ = /^v?load$/,
    again = (v: Val) => v.op === "load" && !v.aux.fleeting,
    above = (v: Val, b: Block) => v.block !== b && dominates(v.block, b);
  if (policy.steady)
    for (const l of f.loops) {
      const turns =
        freq.get(l.head)! /
        l.head.preds.reduce((n, p) => n + (l.blocks.has(p) ? 0 : freq.get(p)! * chance(p, l.head)), 1e-9);
      if (l.head.cold || turns < policy.steady) continue;
      if (turns > 16) long.add(l.head);
      const all = new Set<Val>();
      for (const b of f.blocks)
        if (l.blocks.has(b) && !b.cold)
          for (const v of b.ins)
            if (
              !FREE.test(v.op) &&
              (READ.test(v.op)
                ? (!v.aux.shared || v.aux.once) && !v.aux.signed
                : !LEAF.test(v.op) && !hasEffect(v) && v.ty !== "none") &&
              v.args.every(a => FREE.test(a.op) || !l.blocks.has(a.block) || all.has(a))
            ) {
              all.add(v);
              weight.set(
                v,
                Math.max(
                  weight.get(v) ?? 0,
                  v.args.reduce((n, a) => n + (all.has(a) ? weight.get(a)! : 0), 1),
                ),
              );
            }
      for (const b of l.blocks)
        steady.set(
          b,
          [...new Set([...(steady.get(b) ?? []), ...all])].sort((x, y) => place.get(x)! - place.get(y)!),
        );
    }
  let arrivals = new Map<Block, Set<string>>(),
    g!: Func,
    wary = false,
    passes = 0,
    single = new Set<string>();
  const came_ = new Map<string, number>();

  const pass = () => {
    const came = new Map<Block, Set<string>>(),
      shared = new Map<string, Copied>(),
      kinds = new Map<Block, Copied[]>(),
      blocks: Copied[] = [],
      work: [Here, Copied, Block][] = [],
      consts = new Map<string, Val>(),
      once = new Map<Val, Val>();
    let more = !!steady.size && !policy.versions && ++passes < 5,
      less = wary;
    const comes = new Map<string, number>();
    const instead = new Map<Block, [Val, boolean]>();
    const entry: Copied = Object.assign(new Block(), { name: "in", starts: f.entry, origin: f.entry }),
      konst = (n: bigint, like: Val) => {
        const imm = like.ty === "int" ? signed(n) : n,
          k = `${like.ty} ${imm}`;
        return (
          consts.get(k) ??
          consts.set(k, Object.assign(new Val("const", like.ty, [], like.pos), { imm, block: entry })).get(k)!
        );
      };
    const blank = (freq: number): Here => ({
      phis: new Map(),
      known: new Known(name => data.get(name.slice(1))?.bytes),
      env: new Map(),
      made: new Map(),
      loads: [],
      chain: [],
      freq,
    });
    const fork = (s: Here, by = 1): Here => ({
      phis: new Map(s.phis),
      known: s.known.fork(),
      env: new Map(s.env),
      made: new Map(s.made),
      loads: [...s.loads],
      chain: [...s.chain],
      freq: s.freq * by,
      owes: s.owes,
      given: s.given,
    });
    const get = (s: Here, v: Val) =>
        v.isConst
          ? konst(BigInt.asUintN(64, v.imm), v)
          : FREE.test(v.op)
            ? (once.get(v) ?? once.set(v, clone(v, [], entry)).get(v)!)
            : (s.env.get(v) ?? lost(v)),
      lost = (v: Val): never => {
        throw new Error(`${f.name}: %${v.id} is lost`);
      };
    const clone = (v: Val, args: Val[], block: Block) =>
      Object.assign(new Val(v.op, v.ty, COMMUTES.test(v.op) && args[0].isConst ? args.toReversed() : args, v.pos), {
        imm: v.imm,
        aux: v.aux,
        block,
        of: v,
      });
    /** The instructions of `b`, into `out`. */
    const run = (s: Here, b: Block, out: Copied) => {
      for (const v of b.ins) {
        if (v.op === "frame" && b.loop) s.loads = [];
        if (FREE.test(v.op)) continue;
        const put = (t?: T.Term) => {
            const c = clone(
              v,
              v.args.map(a => get(s, a)),
              out,
            );
            out.ins.push(c);
            s.env.set(v, c);
            if (t && !s.made.has(t)) s.made.set(t, c);
          },
          as = (t: T.Term) => {
            const o = t.op === "num" ? konst(t.k, v) : s.made.get(t);
            if (o) s.env.set(v, o);
            return o;
          };
        if (v.op === "param") {
          s.env.set(v, g.params[f.params.indexOf(v)]);
          out.ins.push(s.env.get(v)!);
          s.made.set(m.term(s, v), s.env.get(v)!);
        } else if (v.op === "load" || v.op === "vload") {
          const at = T.sum([[m.term(s, v.args[0]), 1n]], v.imm),
            alike = (l: Load) => l.at === at && l.v.aux.w === v.aux.w && !l.v.aux.signed === !v.aux.signed,
            constant = v.aux.signed ? undefined : s.known.table(at, v.aux.w);
          if (v.aux.shared && !s.loads.some(l => l.unused && l.v === v && l.at === at))
            s.loads = s.loads.filter(l => !l.v.aux.fleeting && l.v.aux.fixed && l.v.aux.frozen);
          const again =
            s.loads.find(l => !v.aux.fleeting && !l.v.aux.fleeting && alike(l)) ??
            s.loads.find(l => l.unused && l.v === v && alike(l));
          if (again?.unused) s.loads = s.loads.map(l => (l === again ? { ...l, unused: false } : l));
          if (again || constant) s.phis.set(v, constant ?? again!.value);
          else m.anew(s, v);
          if (!constant && !(again && v.aux.fleeting)) s.loads.push({ at, v, value: s.phis.get(v)! });
          if (!as(s.phis.get(v)!)) put(s.phis.get(v));
        } else if (/store/.test(v.op)) {
          put();
          s.loads = s.loads.filter(l => !changes(v, l.v) && !l.v.aux.fleeting && !v.aux.shared);
        } else if (LEAF.test(v.op)) {
          s.loads = [];
          put(v.ty === "none" ? undefined : m.anew(s, v));
        } else if (v.op === "keep") put();
        else {
          const t = m.define(s, v),
            x = t.w ? undefined : s.known.subject(t),
            all = x && s.known.values(x)!.length < 40 && new Set(s.known.values(x)!.map(k => s.known.value(t, x, k))),
            told =
              v.op === "select"
                ? s.known.decide(holds(m.term(s, v.args[0])))
                : T.isBool(t)
                  ? s.known.decide(t)
                  : undefined;
          if (told !== undefined)
            s.env.set(v, v.op === "select" ? get(s, v.args[told ? 1 : 2]) : konst(BigInt(told), v));
          else if (all && all.size === 1 && !all.has(undefined)) as(T.num([...all][0]!));
          else if (as(t)) {
          } else if (
            /^(and|select|bzhi|sext32)$/.test(v.op) &&
            policy.size >= 0 &&
            s.freq > policy.price / 8 &&
            !hard.has(`${out.name} ${v.id}`) &&
            as(s.known.simplest(t))
          ) {
          } else {
            hard.add(`${out.name} ${v.id}`);
            put(t);
          }
        }
      }
      m.atEnd(s, b);
    };
    /** Where it can go on from the end of `b`. */
    const ways = (s: Here, b: Block, n: Copied): [Block, Here][] => {
      const t = b.term,
        name = n.name!,
        chance = (b: Block, to: Block) => counted(policy.odds, n, b, to);
      if (t.t === "br" && t.a !== t.b) {
        const c = holds(m.term(s, t.c)),
          d =
            s.known.decide(c) ??
            (policy.size < 0
              ? undefined
              : asked.has(name)
                ? asked.get(name)
                : asked.set(name, s.known.decide(c, true)).get(name));
        if (d !== undefined) return [[d ? t.a : t.b, s]];
        // What is asked about one of two is what has chosen between them, if that tells.
        const one = policy.size < 0 ? undefined : get(s, t.c).args.find(a => a.op === "select"),
          p = one && T.parts(c).find(x => x.op === "select" && s.made.get(x) === one)?.a[0],
          [x, y] = p
            ? [true, false].map(yes => {
                const k = s.known.fork();
                return k.add(p, yes) ? k.decide(c, true) : undefined;
              })
            : [];
        const told = x !== undefined && y === !x,
          by = told && holds(m.term(s, (one!.args[0] as Chosen).of ?? t.c)),
          straight = by === p;
        if (told && (straight || by === T.not(p!))) instead.set(n, [one!.args[0], straight === x]);
        else instead.delete(n);
        return [t.a, t.b].flatMap((to, i): [Block, Here][] => {
          const o = fork(s, chance(b, to));
          if (instead.has(n)) {
            o.known.add(p!, x === !i);
            for (const [v, w] of o.env) if (w === one) o.env.set(v, one.args[instead.get(n)![1] === !i ? 1 : 2]);
            for (const [e, w] of o.made) if (w === one) o.made.set(e, one.args[instead.get(n)![1] === !i ? 1 : 2]);
          }
          return o.known.add(c, !i) ? [[to, o]] : [];
        });
      }
      if (t.t !== "switch") return b.succs.map(to => [to, s]);
      if (get(s, t.v).isConst)
        return [[t.cases.find(c => c[0] === BigInt.asUintN(64, get(s, t.v).imm))?.[1] ?? t.def, s]];
      const v = m.term(s, t.v),
        x = s.known.subject(v) ?? v,
        all = s.known.values(x),
        by =
          all &&
          Map.groupBy(all, k => {
            const n = s.known.value(v, x, k);
            return n === undefined ? undefined : (t.cases.find(c => c[0] === n)?.[1] ?? t.def);
          });
      if (!by || by.has(undefined)) return b.succs.map(to => [to, fork(s, chance(b, to))]);
      const sum = [...by.keys()].reduce((n, to) => n + chance(b, to!), 0);
      return b.succs
        .filter(to => by.has(to))
        .map(to => {
          const o = fork(s, chance(b, to) / sum);
          o.known.only(x, by.get(to)!);
          return [to, o];
        });
    };
    const enter = (s: Here, from: Block, to: Block) => {
      const k = to.preds.indexOf(from),
        values = to.phis
          .filter(p => liveIn.get(to)!.has(p))
          .map(p => [p, m.term(s, p.args[k]), get(s, p.args[k])] as const);
      s.owes ||= to.phis.some(p => inFrame(p.args[k]));
      for (const [p, t, v] of values) {
        s.phis.set(p, t);
        s.env.set(p, v);
      }
      m.atStart(s, to);
    };
    const worthCopying = (s: Here, n: Copied, from: Block, to: Block) => {
      const t = to.term,
        loop = to.loop?.head === to,
        warm = s.freq >= policy.price * Math.max(size(to), 1) * 0.3;
      if (to.cold || !warm || policy.whole?.has(`${id(to)}`)) return false;
      if ((t.t === "br" || t.t === "switch") && size(to) <= policy.size) {
        const o = fork(s),
          scrap = Object.assign(new Block(), { name: named(n, to) });
        enter(o, from, to);
        run(o, to, scrap);
        if (ways(o, to, scrap).length === 1) return true;
      }
      if (loop) return size(to) <= policy.turn && t.t === "br";
      // The table that a loop jumps through goes with its test.
      if (to.preds.length === 1) return t.t === "switch" && size(to) <= policy.turn && from.loop?.head === from;
      const best = to.preds.reduce((x, y) => (freq.get(y)! * chance(y, to) > freq.get(x)! * chance(x, to) ? y : x));
      return size(to) <= policy.tail && t.t !== "switch" && best !== from;
    };
    const go = (s: Here, n: Copied, from: Block, to: Block): Copied => {
      const key = `${n.name}>${id(to)}`,
        others = arrivals.get(to),
        around = s.chain.includes(to);
      (came.get(to) ?? came.set(to, new Set()).get(to)!).add(key);
      let own =
        !around &&
        (copies.has(key) ||
          (others
            ? [...others].filter(k => !copies.has(k)).every(k => k === key)
            : to.preds.length === 1 && came.get(to)!.size === 1));
      if (!own && !around && s.chain.length < 40 && worthCopying(s, n, from, to)) {
        copies.add(key);
        own = more = true;
      }
      const tried =
        !own &&
        !around &&
        s.chain.length < 40 &&
        !policy.whole?.has(`${id(to)}`) &&
        (policy.copies
          ? policy.copies.has(named(n, to))
          : !to.cold && s.freq >= policy.price * (size(to) + 2) * 2 && blocks.length < 4 * f.blocks.length + 60);
      enter(s, from, to);
      // What is known to be a number here. Around a loop that is what stays the same.
      const sure = new Map<Val, bigint>();
      if (policy.size >= 0)
        for (const v of wanted.get(to)!)
          if (v.ty[0] !== "v" && !(v as Chosen).claim) {
            const x = s.env.get(v),
              t = x && !x.isConst && m.term(s, v),
              k = !x ? undefined : t ? (t.op === "num" ? t.k : undefined) : BigInt.asUintN(64, x.imm);
            if (k === undefined) continue;
            sure.set(v, k);
            if (own || tried || v.ty === "bool") s.env.set(v, konst(k, v));
          }
      // What need not be asked or computed again in the next turn.
      const still = new Map<Val, bigint | undefined>(),
        some = new Set(steady.get(to)),
        asIs = new Map<Val, boolean>();
      const anew = (v: Val): T.Term =>
        some.has(v) && !READ.test(v.op) ? m.term(s, v, v.args.map(anew)) : m.term(s, v);
      const there = (v: Val): boolean =>
          FREE.test(v.op) || !some.has(v) || (READ.test(v.op) ? stays(v) : v.args.every(there)),
        stays = (v: Val): boolean =>
          asIs.get(v) ??
          asIs
            .set(
              v,
              (s.env.has(v) || again(v)) &&
                s.phis.has(m.plain(v)) &&
                v.args.every(there) &&
                (READ.test(v.op)
                  ? (at =>
                      s.known.table(at, v.aux.w) === s.phis.get(v) ||
                      s.loads.some(
                        l =>
                          l.v === v &&
                          l.value === s.phis.get(v) &&
                          l.at === at &&
                          (!v.aux.shared || s.known.decide(holds(l.value)) === true),
                      ))(T.sum([[anew(v.args[0]), 1n]], v.imm))
                  : s.known.same(m.term(s, v), m.term(s, v, v.args.map(anew)))),
            )
            .get(v)!;
      if (!own && !tried)
        for (const v of some)
          if (stays(v)) {
            const t = m.term(s, v),
              x = t.w || t.op === "num" ? undefined : s.known.subject(t),
              all = x && s.known.values(x),
              told = t.w
                ? undefined
                : t.op === "num"
                  ? t.k
                  : T.isBool(t)
                    ? s.known.decide(t)
                    : all?.length === 1
                      ? s.known.value(t, x!, all[0])
                      : undefined;
            if (told !== undefined) still.set(v, BigInt(told));
            else if (v.ty !== "bool" && (READ.test(v.op) || weight.get(v)! > 1)) still.set(v, undefined);
          }
      let given = new Map(
        [
          ...sure,
          ...([...still].filter(([v, k]) => k !== undefined && !sure.has(v) && tested.has(v)) as [Val, bigint][]),
        ]
          .filter(([v]) => matters.has(v) && !policy.whole?.has(`${id(to)}`))
          .sort(([x], [y]) => (place.get(x) ?? -1) - (place.get(y) ?? -1)),
      );
      if (some.size) given = new Map([...given].filter(([v]) => !long.has(v.block) || still.has(v)));
      if (to.loop?.head === to && to.loop.blocks.has(from))
        given = new Map([...given].filter(([v, k]) => v.block !== to || still.has(v) || s.given?.get(v) === k));
      const weak = new Set<Val>(),
        says = (x: Map<Val, bigint>) =>
          [...x].map(([v, k]) => `${place.get(v)}${still.get(v) === k && !weak.has(v) ? "~" : "="}${k}`),
        called = (x: Map<Val, bigint>) => (x.size ? `b${id(to)}@${says(x)}` : `b${id(to)}`),
        others_ = kinds.get(to) ?? kinds.set(to, []).get(to)!;
      if (
        given.size &&
        !shared.has(called(given)) &&
        !(policy.versions
          ? policy.versions.has(called(given))
          : !to.cold &&
            (called(given).includes("~")
              ? others_.filter(c => c.name!.includes("~")).length < policy.most! && s.freq >= 0.03 * freq.get(to)!
              : others_.filter(c => !c.name!.includes("~")).length < 5) &&
            s.freq >= policy.price * (size(to) + 2) * 0.3)
      ) {
        const firm = says(given),
          mine = [...firm, ...[...given].filter(([v]) => sure.has(v)).map(([v, k]) => `${place.get(v)}=${k}`)],
          best =
            [...(policy.versions ?? others_.map(c => c.name!))]
              .filter(x => x.startsWith(`b${id(to)}@`))
              .map(x => x.split("@")[1].split(","))
              .filter(x => x.every(y => mine.includes(y)))
              .sort((x, y) => y.length - x.length)[0] ?? [];
        given = new Map(
          [...given].filter(
            ([v, n], k) => best.includes(firm[k]) || (best.includes(`${place.get(v)}=${n}`) && weak.add(v)),
          ),
        );
      }
      const name = called(given);
      if (own || tried) {
        const c: Copied = Object.assign(new Block(), {
          name: named(n, to),
          like: to.preds.length > 1 ? name : named({ name: n.like ?? n.name } as Copied, to),
          extra: tried ? "copy" : undefined,
          starts: to,
          origin: to,
          cold: to.cold,
          weight: to.weight,
          pos: to.pos,
          preds: [n],
          owes: s.owes,
        });
        s.chain.push(to);
        work.push([s, c, to]);
        return c;
      }
      let c = shared.get(name);
      comes.set(name, (comes.get(name) ?? 0) + s.freq);
      if (!c) {
        const o = blank(
            !given.size
              ? freq.get(to)!
              : name.includes("~")
                ? Math.min(freq.get(to)!, Math.max(s.freq, came_.get(name) ?? 0))
                : s.freq,
          ),
          made: Copied = (c = Object.assign(new Block(), {
            name,
            like: `b${id(to)}`,
            given,
            extra: given.size ? "version" : undefined,
            starts: to,
            origin: to,
            cold: to.cold,
            weight: to.weight,
            pos: to.pos,
          })),
          fixed = new Map([...given, ...(always.get(name) ?? [])]);
        const mine = new Set(wanted.get(to)),
          kept = carried.get(name) ?? carried.set(name, new Map(still)).get(name)!,
          told = new Map<Val, unknown>(),
          facts: [unknown, boolean][] = [];
        if (wary) {
          const under = new Set([...given.keys()].filter(v => some.has(v)));
          for (const v of under) for (const a of v.args) if (some.has(a)) under.add(a);
          for (const v of kept.keys())
            if (!given.has(v) && !(under.has(v) && READ.test(v.op) && still.has(v))) kept.delete(v);
            else if (!given.has(v)) kept.set(v, undefined);
        }
        for (const [v, k] of fixed)
          if (mine.has(v) && !kept.has(v)) {
            o.phis.set(m.plain(v), T.num(k));
            o.env.set(v, konst(k, v));
          }
        const say = (v: Chosen): unknown =>
          told.has(v)
            ? told.get(v)
            : v.isConst
              ? ["const", `${v.imm}`]
              : v.op === "sym"
                ? ["sym", v.aux]
                : v.op === "vconst"
                  ? ["vconst", Buffer.from(v.aux.bytes).toString("hex")]
                  : v.op === "vzero"
                    ? ["vconst", "00".repeat(v.ty === "v16" ? 16 : 32)]
                    : !some.has(v) || (above(v, to) && READ.test(v.op))
                      ? (v.claim ?? v.id)
                      : v.claim
                        ? [v.op, ...v.args.map(say)]
                        : ["like", v.id, ...v.args.map(say)];
        const join = (v: Val, t: T.Term) => {
          const p = Object.assign(new Val("phi", v.ty, [], v.pos), {
            block: made,
            of: v,
            aux:
              about.get(v) ?? about.set(v, v.ty[0] === "v" ? {} : { range: range(v), bits: [bits(v)[0], 0n] }).get(v),
          });
          made.phis.push(p);
          o.env.set(v, p);
          if (!o.made.has(t)) o.made.set(t, p);
        };
        for (const [v, k] of kept) {
          const reads = READ.test(v.op),
            at = reads && T.sum([[m.term(o, v.args[0]), 1n]], v.imm),
            constant = at && o.known.table(at, v.aux.w),
            t =
              constant ||
              (reads
                ? (o.loads.find(l => !v.aux.fleeting && !l.v.aux.fleeting && l.at === at && l.v.aux.w === v.aux.w)
                    ?.value ?? m.anew(o, v))
                : m.define(o, v));
          o.phis.set(m.plain(v), t);
          told.set(v, reads ? ["read", v.id, ["add", say(v.args[0]), ["const", `${v.imm}`]]] : say(v));
          if (at && !constant)
            o.loads.push({
              at,
              v,
              value: t,
              unused: v.aux.fleeting && !wary && (!single.has(name) || s.loads.some(l => l.v === v && l.unused)),
            });
          if (k === undefined) {
            if (mine.has(v) || !again(v)) join(v, t);
            continue;
          }
          o.env.set(v, konst(k, v));
          o.made.set(t, konst(k, v));
          if (t.op !== "num") {
            o.known.add(T.isBool(t) ? holds(t) : T.eq(t, T.num(k)), !T.isBool(t) || !!k);
            facts.push(T.isBool(t) ? [told.get(v), !!k] : [["sub", told.get(v), ["const", `${k}`]], false]);
          }
        }
        m.upTo(o, to);
        if (policy.size >= 0) o.known.settle();
        for (const v of wanted.get(to)!)
          if (!fixed.has(v) && !told.has(v)) {
            const t = m.term(o, v),
              told = T.isBool(t) && policy.size >= 0 && !(v as Chosen).claim ? o.known.decide(t) : undefined;
            if (t.op === "num" || told !== undefined) {
              o.env.set(v, konst(told === undefined ? t.k : BigInt(told), v));
              continue;
            }
            join(v, t);
          }
        made.stands = {
          of: to,
          state: new Map(o.env),
          says: told,
          facts,
          spent: new Set(o.loads.filter(l => l.v.aux.fleeting && !l.unused).map(l => l.v)),
        };
        shared.set(name, made);
        if (given.size) others_.push(made);
        o.given = given;
        o.chain.push(to);
        work.push([o, made, to]);
      }
      for (const [v, k] of always.get(name) ?? []) {
        if (sure.get(v) !== k) {
          always.get(name)!.delete(v);
          doubted.add(`${name} ${v.id}`);
          more = true;
        }
      }
      for (const [v, k] of carried.get(name)!)
        if (!still.has(v) || (k !== undefined && still.get(v) !== k)) {
          if (process.env.LOST)
            console.log(
              `${name} loses ${place.get(v)} from ${n.name}: ${s.env.has(v)} ${s.phis.has(m.plain(v))} ${v.args.map(there)} ${T.text(m.term(s, v))} / ${READ.test(v.op) ? "" : T.text(m.term(s, v, v.args.map(anew)))}`,
            );
          if (still.has(v) && v.ty !== "bool") carried.get(name)!.set(v, undefined);
          else carried.get(name)!.delete(v);
          more = less = true;
        }
      c.preds.push(n);
      c.owes ||= s.owes;
      for (const p of c.phis as Chosen[]) p.args.push(s.env.has(p.of!) || !some.has(p.of!) ? get(s, p.of!) : p);
      return c;
    };
    g = Object.assign(new Func(f.name, f.symbol, entry, f.base), {
      frames: f.frames,
      reserve: f.reserve,
      old: f.old,
      arm: f.arm,
      params: f.params.map(p => clone(p, [], entry)),
    });
    const first = blank(1);
    f.params.forEach((p, i) => first.env.set(p, g.params[i]));
    m.atStart(first, f.entry);
    entry.pos = f.entry.pos;
    work.push([first, entry, f.entry]);
    while (work.length) {
      // In the order of the program, so that what is decided does not depend on luck.
      const [s, n, b] = work.splice(
          work.reduce((k, w, i) => (w[2].order < work[k][2].order ? i : k), 0),
          1,
        )[0],
        t = b.term;
      blocks.push(n);
      run(s, b, n);
      n[HERE] = s;
      const uses = termUses(t).map(v => get(s, v)),
        next = ways(s, b, n),
        to = new Map(next.map(([x, o]) => [x, go(o, n, b, x)]));
      n.term =
        t.t === "ret"
          ? { ...t, v: uses[0], more: uses[1] }
          : t.t === "tail"
            ? { ...t, args: uses }
            : t.t === "trap" || !next.length
              ? { t: "trap", pos: b.pos! }
              : next.length === 1
                ? { t: "jmp", to: to.get(next[0][0])! }
                : t.t === "br"
                  ? {
                      ...t,
                      c: instead.get(n)?.[0] ?? uses[0],
                      a: to.get(instead.get(n)?.[1] === false ? t.b : t.a)!,
                      b: to.get(instead.get(n)?.[1] === false ? t.a : t.b)!,
                    }
                  : {
                      t: "switch",
                      v: uses[0],
                      cases: (t as any).cases.filter((c: any) => to.has(c[1])).map((c: any) => [c[0], to.get(c[1])!]),
                      def: to.get((t as any).def) ?? to.get(next[0][0])!,
                    };
    }
    g.blocks = blocks;
    entry.ins.unshift(...once.values());
    // What is the same number on every way in is that number the next time.
    const number = new Map<Val, Val | null | undefined>(
      [...shared.values()].flatMap(c => c.phis.map(p => [p, undefined])),
    );
    for (let changed = true; changed;) {
      changed = false;
      for (const [p, was] of number) {
        if (was === null) continue;
        const all = new Set(
            p.args.map(a => (a.isConst ? a : number.has(a) ? number.get(a) : null)).filter(a => a !== undefined),
          ),
          now = all.size > 1 ? null : [...all][0];
        if (now !== was) {
          number.set(p, now);
          changed = true;
        }
      }
    }
    if (policy.size >= 0)
      for (const [name, c] of shared)
        for (const p of c.phis as Chosen[]) {
          const x = number.get(p);
          if (
            x &&
            !(p.of as Chosen).claim &&
            !c.stands!.says!.has(p.of!) &&
            !long.has(p.of!.block) &&
            !doubted.has(`${name} ${p.of!.id}`)
          ) {
            (always.get(name) ?? always.set(name, new Map()).get(name)!).set(p.of!, BigInt.asUintN(64, x.imm));
            more = true;
          }
        }
    // Where only one way comes in, validate.ts goes on with what it has.
    const alone = new Set(
        [...shared]
          .filter(([, c]) => c.preds.length === 1 && [...c.stands!.says!.keys()].some(v => v.aux?.fleeting))
          .map(x => x[0]),
      ),
      settled =
        !more &&
        !alone.symmetricDifference(single).size &&
        [...came].every(([b, keys]) => `${[...keys]}` === `${[...(arrivals.get(b) ?? [])]}`);
    single = alone;
    arrivals = came;
    for (const [name, n] of comes) came_.set(name, Math.max(n, came_.get(name) ?? 0));
    if (less) for (const [k, yes] of asked) if (yes !== undefined) asked.delete(k);
    return settled;
  };
  for (let n = 0; !pass(); n++)
    if (n > 14) {
      wary = true;
      asked.clear();
      always.clear();
      for (const b of f.blocks)
        for (const v of wanted.get(b)!)
          for (const c of g.blocks as Copied[]) if (c.starts === b) doubted.add(`${c.name} ${v.id}`);
      pass();
      break;
    }
  for (const c of g.blocks as Copied[]) c.tag = `${id(c.starts!)}`;
  if (policy.judge) judge();
  tidy(g);
  seal(g);
  if (process.env.NAMES)
    for (const b of g.blocks as Copied[])
      console.log(
        wary ? "wary" : "",
        b.order,
        b.name,
        "..",
        b.last ?? "",
        b.phis.map(p => `${(p as Chosen).of!.op}${place.get((p as Chosen).of!)}`).join(),
        "|",
        b.ins.map(v => v.op).join(" "),
        "->",
        b.succs.map(x => x.order).join(),
        "|",
        [...(b.stands?.says?.keys() ?? [])].map(v => place.get(v)).join(),
      );
  return Object.assign(g, { meanings: m, rooms: (f as any).rooms });

  /** What a block saves, with all that can only be reached through it, against what it takes up. */
  function judge() {
    const live = new Set<Val>(),
      all = g.blocks as Copied[],
      { price, taken } = policy,
      through = (v: Val) => {
        const o = new Set(v.args.filter(a => a !== v));
        return o;
      };
    for (const b of all) {
      for (const v of b.ins) if (hasEffect(v) || v.op === "call") live.add(v);
      termUses(b.term).forEach(v => live.add(v));
    }
    for (const v of live) through(v).forEach(a => live.add(a));
    survey(g);
    const odds = new Map(
        all.map(b => {
          const w = (b.succs as Copied[]).map(x => counted(policy.judge!.by, b, b.origin!, x.starts!)),
            sum = w.reduce((x, y) => x + y, 0);
          return [b, new Map(b.succs.map((x, i) => [x, w[i] / sum]))];
        }),
      ),
      often = new Map<Block, number>(all.map(b => [b, 0])),
      flow = (p: Block, x: Block) => often.get(p)! * odds.get(p as Copied)!.get(x)!;
    for (let round = 0; round < 600; round++)
      for (const b of g.blocks) often.set(b, b === g.entry ? 1 : b.preds.reduce((n, p) => n + flow(p, b), 0));
    const tests = (b: Block) => (b.term.t === "br" ? 1 : b.term.t === "switch" ? 2 : 0),
      takes = (b: Block) => size({ ins: b.ins.filter(v => live.has(v)) } as Block) + tests(b),
      hottest = (b: Block) => b.succs.reduce((x, y) => (flow(b, y) > flow(b, x) ? y : x), b.succs[0]),
      jump = (p: Block, x: Block) => flow(p, x) * (taken + +(p.succs.length === 1));
    const kin = Map.groupBy(all, b => b.starts!),
      kids = Map.groupBy(
        all.filter(b => b.idom),
        b => b.idom!,
      ),
      worth = new Map<Block, number>(),
      alone_ = new Map<Block, number>(),
      kind = policy.versions ? "copy" : "version";
    for (const b of g.blocks.toReversed() as Copied[]) {
      const same = kin.get(b.starts!)!,
        first = same.reduce((x, y) => (often.get(y)! > often.get(x)! ? y : x)),
        alone = b === first && (same.length === 1 || !same.some(x => x.name === `b${id(b.starts!)}`)),
        next = hottest(b);
      let w = often.get(b)! * (size(b.starts!) + tests(b.starts!) - takes(b)) - (alone ? 0 : price * (takes(b) + 1));
      // Numbers are put into registers where ways meet.
      for (const x of b.succs)
        for (const p of x.phis) if (live.has(p) && p.args[x.preds.indexOf(b)].isConst) w -= flow(b, x);
      for (const x of b.starts!.succs)
        for (const p of x.phis)
          if (liveIn.get(x)!.has(p) && p.args[x.preds.indexOf(b.starts!)].isConst)
            w +=
              often.get(b)! *
              odds
                .get(b)!
                .values()
                .reduce((n, o, i) => n + ((b.succs[i] as Copied).starts === x || b.succs.length < 2 ? o : 0), 0) *
              +b.succs.some(y => (y as Copied).starts === x);
      if (next && next.preds.length > 1 && next.preds.some(p => p !== b && flow(p, next) > flow(b, next)))
        w -= jump(b, next);
      if (
        b.starts!.succs.length &&
        b.starts!.succs.every(
          x =>
            x.preds.length > 1 &&
            x.preds.some(p => freq.get(p)! * chance(p, x) > freq.get(b.starts!)! * chance(b.starts!, x)),
        )
      )
        w += often.get(b)! * (taken + +(b.starts!.succs.length === 1));
      alone_.set(b, w + (kids.get(b) ?? []).reduce((n, k) => n + (k.stands ? 0 : alone_.get(k)!), 0));
      for (const k of kids.get(b) ?? [])
        w +=
          k.extra === kind
            ? Math.max(
                worth.get(k)!,
                k === next && k !== kin.get(k.starts!)!.reduce((x, y) => (often.get(y)! > often.get(x)! ? y : x))
                  ? -jump(b, k)
                  : 0,
              )
            : worth.get(k)!;
      worth.set(b, w);
    }
    const keep = (b: Copied) => {
      for (const k of kids.get(b) ?? []) {
        const lost =
          k === hottest(b) && k !== kin.get(k.starts!)!.reduce((x, y) => (often.get(y)! > often.get(x)! ? y : x))
            ? -jump(b, k)
            : 0;
        if (k.extra === kind) {
          if (worth.get(k)! <= lost) continue;
          policy.judge!.kept.push(k.name!);
        }
        keep(k);
      }
    };
    keep(g.entry);
    // What lasts from turn to turn has to be handed on by all that is on the way.
    if (kind !== "version") return;
    const kept = new Set(policy.judge!.kept),
      lasts = (b: Copied) => !!b.stands && b.name!.includes("~"),
      dropped = new Set<Copied>(),
      under = (b: Copied): Copied[] => [b, ...(kids.get(b) ?? []).flatMap(under)];
    for (const x of all.filter(b => lasts(b) && kept.has(b.name!)).sort((x, y) => worth.get(y)! - worth.get(x)!)) {
      if (dropped.has(x)) continue;
      const way = new Set([x]);
      for (const b of way)
        for (const p of b.preds as Copied[])
          if (flow(p, b) > 0.02 * often.get(b)! && (!p.stands || lasts(p))) way.add(p);
      const more = [...way].filter(b => b.stands && !kept.has(b.name!));
      if (
        worth.get(x)! + more.reduce((n, b) => n + Math.min(0, alone_.get(b)!), 0) >
        price * 2 * under(x).reduce((n, b) => n + takes(b), 0)
      )
        more.forEach(b => kept.add(b.name!));
      else
        for (const b of under(x))
          if (lasts(b)) {
            dropped.add(b);
            kept.delete(b.name!);
          }
    }
    policy.judge!.kept.splice(0, Infinity, ...kept);
  }
}
/** What the program only knows as a whole from some place on is not to be taken apart behind it. */
function seal(g: Func) {
  const whole = new Map<Val, Val>();
  for (const b of g.blocks as Copied[])
    if (b.stands && b.preds.length > 1) {
      const { claim } = claimsAt(b, false);
      for (const [v, w] of b.stands.state) {
        const x = find(w);
        if (x.op !== "phi" && !whole.has(x) && g.blocks.includes(x.block) && x.block.ins.includes(x))
          try {
            const all = (y: Val): unknown => (LEAF.test(y.op) ? claim(y, true) : y.args.forEach(all));
            all(x);
          } catch {
            whole.set(
              x,
              Object.assign(new Val("same", x.ty, [x], x.pos), {
                block: x.block,
                aux: x.ty[0] === "v" ? undefined : { range: range(v), bits: [bits(v)[0], 0n] },
              }),
            );
          }
      }
    }
  const far = (v: Val, b: Block) => (whole.has(v) && v.block !== b ? whole.get(v)! : v);
  for (const [x, y] of whole) x.block.ins.splice(x.block.ins.indexOf(x) + 1, 0, y);
  for (const b of g.blocks as Copied[]) {
    for (const v of b.ins) v.args = v.args.map(a => far(a, b));
    for (const p of b.phis) p.args = p.args.map(a => whole.get(a) ?? a);
    const t: any = b.term;
    for (const k of ["c", "v", "more"]) t[k] &&= far(t[k], b);
    t.args &&= t.args.map((a: Val) => far(a, b));
    if (b.stands) for (const [v, w] of b.stands.state) b.stands.state.set(v, whole.get(find(w)) ?? w);
  }
}

/** As `analyze`, for loops that can have several ways in. */
export function survey(g: Func) {
  const seen = new Set<Block>(),
    post: Block[] = [],
    stack: [Block, Block[]][] = [],
    open = (b: Block) => {
      seen.add(b);
      stack.push([b, b.succs.toSorted((x, y) => +x.cold - +y.cold || y.weight - x.weight)]);
    };
  open(g.entry);
  while (stack.length) {
    const [b, rest] = stack.at(-1)!,
      s = rest.pop();
    if (!s) {
      post.push(b);
      stack.pop();
    } else if (!seen.has(s)) open(s);
  }
  g.blocks = post.reverse();
  g.blocks.forEach((b, i) => {
    b.order = i;
    b.idom = undefined;
    b.loop = undefined;
  });
  g.entry.idom = g.entry;
  for (let changed = true; changed;) {
    changed = false;
    for (const b of g.blocks.slice(1)) {
      let d: Block | undefined;
      for (let p of b.preds) {
        if (!p.idom) continue;
        if (!d) {
          d = p;
          continue;
        }
        while (p !== d) {
          while (p.order > d.order) p = p.idom!;
          while (d.order > p.order) d = d.idom!;
        }
      }
      if (d !== b.idom) {
        b.idom = d;
        changed = true;
      }
    }
  }
  g.entry.idom = undefined;
  g.loops = [];
  const nest = (blocks: Block[], heads: Set<Block>, outer?: Loop) => {
    const inside = new Set(blocks),
      index = new Map<Block, number>(),
      low = new Map<Block, number>(),
      pile: Block[] = [],
      found: Block[][] = [],
      next = (b: Block) => b.succs.filter(s => inside.has(s) && !heads.has(s));
    const visit = (b: Block) => {
      index.set(b, index.size);
      low.set(b, index.get(b)!);
      pile.push(b);
      for (const s of next(b)) {
        if (!index.has(s)) {
          visit(s);
          low.set(b, Math.min(low.get(b)!, low.get(s)!));
        } else if (pile.includes(s)) low.set(b, Math.min(low.get(b)!, index.get(s)!));
      }
      if (low.get(b) === index.get(b)) {
        const all = pile.splice(pile.indexOf(b));
        if (all.length > 1 || next(b).includes(b)) found.push(all);
      }
    };
    for (const b of blocks) if (!index.has(b)) visit(b);
    for (const all of found.reverse()) {
      all.sort((x, y) => x.order - y.order);
      const set = new Set(all),
        ways = new Set(all.filter(b => b.preds.some(p => !set.has(p)))),
        l: Loop = { head: all[0], blocks: set, outer, backs: all[0].preds.filter(p => set.has(p)) };
      for (const b of all) b.loop = l;
      g.loops.push(l);
      nest(all, ways, l);
    }
  };
  nest(g.blocks, new Set());
}
/** Another one to take apart. */
export function twin(g: Func): Func {
  const vals = new Map<Val, Val>(),
    blocks = new Map(g.blocks.map(b => [b, Object.assign(new Block(), b as Copied)])),
    later: Val[] = [],
    to = (b: Block) => blocks.get(b)!;
  const val = (v: Val): Val => {
    v = find(v);
    let c = vals.get(v);
    if (!c) {
      vals.set(v, (c = Object.assign(new Val(v.op, v.ty, [], v.pos), v, { block: to(v.block) })));
      later.push(v);
    }
    return c;
  };
  for (const [b, c] of blocks) {
    const t = b.term;
    c.phis = b.phis.map(val);
    c.ins = b.ins.map(val);
    c.preds = b.preds.map(to);
    c.stands &&= { ...c.stands, state: new Map([...c.stands.state].map(([v, w]) => [v, val(w)])) };
    c.term =
      t.t === "jmp"
        ? { ...t, to: to(t.to) }
        : t.t === "br"
          ? { ...t, c: val(t.c), a: to(t.a), b: to(t.b) }
          : t.t === "switch"
            ? { ...t, v: val(t.v), cases: t.cases.map(k => [k[0], to(k[1])]), def: to(t.def) }
            : t.t === "ret"
              ? { ...t, v: t.v && val(t.v), more: t.more && val(t.more) }
              : t.t === "tail"
                ? { ...t, args: t.args.map(val) }
                : t;
  }
  const out = Object.assign(new Func(g.name, g.symbol, to(g.entry), g.base), {
    blocks: [...blocks.values()],
    params: g.params.map(val),
    frames: g.frames,
    reserve: g.reserve,
    old: g.old,
    arm: g.arm,
  });
  for (let v: Chosen | undefined; (v = later.pop());) {
    const c: Chosen = vals.get(v)!;
    c.args = v.args.map(val);
    c.root &&= val(c.root);
  }
  survey(out);
  return out;
}

/** Drops the joins of one value and what nobody uses. A block that only has one way in goes on the block before. */
export function tidy(g: Func) {
  for (let changed = true; changed;) {
    changed = false;
    for (const b of g.blocks)
      for (const p of b.phis)
        if (!p.to) {
          const others = new Set(p.args.map(find).filter(a => a !== p));
          if (others.size === 1) {
            p.to = [...others][0];
            changed = true;
          }
        }
    if (changed) continue;
    // Joins that only hand one value around among themselves.
    for (const b of g.blocks)
      for (const p of b.phis)
        if (!p.to) {
          const seen = new Set<Val>([p]),
            leaves = new Set<Val>();
          for (const q of seen) {
            for (const a of q.args.map(find))
              if (a.op === "phi" && (a as Chosen).of === (p as Chosen).of) seen.add(a);
              else leaves.add(a);
            if (leaves.size > 1) break;
          }
          if (leaves.size === 1) {
            p.to = [...leaves][0];
            changed = true;
          }
        }
    for (const b of g.blocks) {
      const by = new Map<string, Val>();
      for (const p of b.phis)
        if (!p.to) {
          const k = `${p.ty[0] === "v"} ${p.args.map(a => (find(a) === p ? "" : find(a).isConst ? `#${BigInt.asUintN(64, find(a).imm)}` : find(a).id))}`;
          if (by.has(k)) {
            p.to = by.get(k);
            changed = true;
          } else by.set(k, p);
        }
    }
  }
  resolve(g);
  const live = new Set<Val>(),
    gone = new Set<Block>();
  for (const b of g.blocks) {
    for (const v of b.ins) if (hasEffect(v) || /^(param|call)$/.test(v.op)) live.add(v);
    termUses(b.term).forEach(v => live.add(v));
  }
  for (const v of live) v.args.forEach(a => live.add(a));
  for (const b of g.blocks) {
    b.phis = b.phis.filter(v => live.has(v));
    b.ins = b.ins.filter(v => live.has(v));
  }
  for (const b of g.blocks as Copied[])
    while (!gone.has(b) && b.term.t === "jmp" && b.term.to.preds.length === 1 && b.term.to !== b) {
      const s: Copied = b.term.to;
      for (const v of s.ins) v.block = b;
      b.ins.push(...s.ins);
      b.term = s.term;
      b.origin = s.origin;
      b[HERE] = s[HERE];
      b.owes ||= s.owes;
      b.last = s.last ?? s.name;
      gone.add(s);
      for (const x of s.succs) x.preds[x.preds.indexOf(s)] = b;
    }
  g.blocks = g.blocks.filter(b => !gone.has(b));
  survey(g);
}

/** What the values in the registers are called in the program, at the start of `b`. */
export function claimsAt(b: Copied, all = true) {
  const { of, state, says, facts, spent } = b.stands!,
    named = new Map<Val, Val>(),
    same: [number, unknown][] = [];
  for (const far of [false, true])
    for (const [v, w] of state) {
      const x = find(w);
      if (
        !FREE.test(x.op) &&
        far === !!says?.has(v) &&
        (!named.has(x) || ((x as Chosen).of === v && far === !!says?.has(named.get(x)!)))
      )
        named.set(x, v);
    }
  const id = (v: Chosen): unknown => says?.get(v) ?? v.claim ?? v.id;
  /** What has the name of a join is better said by what it is made of. */
  const claim = (w: Chosen, own = false): unknown => {
    const name = named.get(w.root ?? w);
    if (name && (name === w.of || /^(phi|same)$/.test(w.op) || (LEAF.test(w.op) && !own))) return id(name);
    if (w.op === "was") return ["was", Number(w.imm)];
    if (w.op === "link") return ["sp", -8];
    if (w.op === "same") return claim(w.args[0]);
    if (w.op === "const") return ["const", `${w.imm}`];
    if (w.op === "sym") return ["sym", w.aux];
    if (w.op === "vconst") return ["vconst", Buffer.from(w.aux.bytes).toString("hex")];
    if (w.op === "vzero") return ["vconst", "00".repeat(w.ty === "v16" ? 16 : 32)];
    if (/^(frame|param|sp)$/.test(w.op)) return w.of!.id;
    if (/^(addw?|subw?|mulw?|and|or|xor)$/.test(w.op)) return [w.op, ...w.args.map(a => claim(a))];
    if (LEAF.test(w.op) || !w.of) throw new Error(`%${w.of?.id} ${w.op} has no name at b${of.id}`);
    return ["like", w.of.id, ...w.args.map(a => claim(a))];
  };
  if (all)
    for (const [v, w] of state) {
      const x = find(w);
      if (!FREE.test(v.op) && !(v as Chosen).claim && !says?.has(v) && claim(x) !== v.id) same.push([v.id, claim(x)]);
    }
  const reads = [...(says ?? [])].filter(([v]) => /load/.test(v.op)),
    ids = new Set(reads.map(([v]) => v.id));
  same.unshift(
    ...reads.filter(([v]) => v.block !== of && dominates(v.block, of)).map(([v, c]): [number, unknown] => [v.id, c]),
  );
  return {
    block: of.id,
    claim,
    same,
    facts: facts ?? [],
    loads: [...(b.loads ?? [])].filter(n => !ids.has(n)),
    reads: reads.filter(([v]) => !spent?.has(v)).map(x => x[1]),
  };
}
