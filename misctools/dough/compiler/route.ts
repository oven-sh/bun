// Gives every value its places by bargaining. Each family of values takes the cheapest way through registers and memory at the prices of the moment.
// What several want gets dearer until one is left. Nothing here is trusted.
import { type Block, dominates, type Func, signed, termUses, unsigned, Val } from "./ir.ts";
import { isFree, isVal, isVector, mask, type MB, type MI, type Src, type Target, type VMem } from "./isel.ts";
import type { Edge, State } from "./regalloc.ts";
import { fits32, type Inst, type Mem, type Opd, RAX, RBP, RCX } from "./x64.ts";

// A place is a register (below 16), a register and memory (below 32) or memory.
const M = 32,
  L = 33,
  BIG = 1e8,
  SEQ = 0,
  TWO = 1,
  DROP = 2;
export type Prices = {
  move: number;
  load: number;
  store: number;
  operand: number;
  soon: number;
  inPlace: number;
  jump: number;
  size: number;
  rounds: number;
  tries: number;
  seed: number;
  start: number;
  grow: number;
  history: number;
  step: number;
};
export const PRICES: Prices = {
  move: 1,
  load: 1.05,
  store: 1.1,
  operand: 0.3,
  soon: 1.5,
  inPlace: 1,
  jump: 5,
  size: 2e-4,
  rounds: 36,
  tries: 150,
  seed: 1,
  start: 0.01,
  grow: 1.35,
  history: 0.05,
  step: 0.05,
  ...JSON.parse(process.env.PRICES ?? "{}"),
};
type Step = MI & {
  at: number;
  weight: number;
  reads: Val[];
  far?: Val;
  a?: Val;
  b?: Val;
  dies: Set<Val>;
  node: Map<Val, number>;
  made: number;
  taken: number;
  holds: [Val, number][];
};
const reg = (x: number) => (x < 0 || x === M ? -1 : x & 15),
  kept = (x: number) => x >= 16;

export function route(
  f: Func,
  mbs: Map<Block, MB>,
  chance: (from: Block, to: Block) => number,
  T: Target,
  pool: (v: bigint) => string,
  records: (m: MI) => boolean,
  P = PRICES,
) {
  const link = Object.assign(new Val("link", "word", [], f.entry.pos!), { block: f.entry }),
    outer = T.kept.find(v => Number(v.imm) === RBP),
    { move: MV, load: LD, store: ST } = P;
  const inside = (s: Src) => (isVal(s) ? [s] : "m" in s ? ([s.m.base, s.m.index].filter(x => x) as Val[]) : []);
  // ── What every instruction reads, and how ──
  const steps = new Map<Block, Step[]>(),
    start = new Map<Block, number>(),
    last = new Map<Block, number>();
  let positions = 0;
  for (const b of f.blocks) {
    const { ins, freq } = mbs.get(b)!,
      t = b.term,
      given = t.t === "ret" || t.t === "tail" ? termUses(t) : [],
      mine = T.kept.map(v => Number(v.imm));
    const end: MI[] =
      t.t === "switch"
        ? [{ op: "switch", w: 8, s: [t.v] }]
        : t.t === "ret" || t.t === "tail"
          ? [
              {
                op: t.t,
                w: 8,
                s: [...given, ...T.kept],
                fixed: [...(t.t === "ret" ? T.results : T.callee(t.symbol).args).slice(0, given.length), ...mine],
                clobbers: -1,
              },
            ]
          : t.t === "trap" && outer
            ? [{ op: "trap", w: 8, s: [outer], fixed: [RBP], clobbers: -1 }]
            : [];
    start.set(b, positions++);
    steps.set(
      b,
      [...ins, ...end].map(m => {
        const x = {
          ...m,
          s: [...m.s],
          at: positions++,
          weight: freq + P.size,
          reads: [],
          dies: new Set(),
          node: new Map(),
          made: -1,
          taken: 0,
          holds: [],
        } as Step;
        if (m.fixed) {
          x.holds = (m.s as Val[]).map((v, i) => [v, m.fixed![i]]);
          if (m.op === "call" && outer) x.holds.push([records(m) ? link : outer, RBP]);
          x.taken = m.clobbers! | mask(...x.holds.map(h => h[1]));
          x.reads = [
            ...x.holds.filter(([v, r]) => !isFree(v) || !((m.clobbers! >> r) & 1)).map(h => h[0]),
            ...(m.op === "call" && outer ? [outer] : []),
          ];
          return x;
        }
        if (m.swaps && isFree(m.s[0] as Val)) x.s.reverse();
        if (m.count) {
          x.holds = [[m.s[1] as Val, RCX]];
          x.taken = 1 << RCX;
        }
        x.reads = x.s
          .flatMap((s, i) => (m.two && !i && isFree(s as Val) ? [] : inside(s)))
          .filter(v => m.op !== "keep" || !isFree(v));
        return x;
      }),
    );
    last.set(b, positions - 1);
  }
  const flows = (p: Block, s: Block, v: Val) => (v.block === s && v.op === "phi" ? v.args[s.preds.indexOf(p)] : v);
  const liveIn = new Map<Block, Set<Val>>(f.blocks.map(b => [b, new Set()])),
    liveOut = new Map<Block, Set<Val>>(),
    given = [...f.params, ...T.kept];
  for (let changed = true; changed;) {
    changed = false;
    for (const b of f.blocks.toReversed()) {
      const now = new Set<Val>();
      for (const s of b.succs)
        for (const v of liveIn.get(s)!) {
          const a = flows(b, s, v);
          if (a === v || !isFree(a)) now.add(a);
        }
      liveOut.set(b, new Set(now));
      for (const m of steps.get(b)!.toReversed()) {
        if (m.d) now.delete(m.d);
        m.reads.forEach(v => now.add(v));
      }
      if (now.size !== liveIn.get(b)!.size) {
        liveIn.set(b, now);
        changed = true;
      }
    }
  }
  const rivals = new Map<Val, Set<Val>>(),
    meet = (d: Val, live: Iterable<Val>) => {
      for (const v of live)
        if (v !== d && !isFree(v) && isVector(v) === isVector(d)) {
          (rivals.get(d) ?? rivals.set(d, new Set()).get(d)!).add(v);
          (rivals.get(v) ?? rivals.set(v, new Set()).get(v)!).add(d);
        }
    };
  for (const b of f.blocks) {
    const now = new Set(liveOut.get(b));
    for (const m of steps.get(b)!.toReversed()) {
      if (m.d) {
        now.delete(m.d);
        meet(m.d, now);
        if (m.two)
          meet(
            m.d,
            m.reads.filter(v => v !== m.s[0] && !(m.swaps && v === m.s[1])),
          );
      }
      for (const v of m.reads) if (!now.has(v)) m.dies.add(v);
      m.dies.forEach(v => now.add(v));
    }
    for (const p of b === f.entry ? given : b.phis) meet(p, now);
  }
  // Values that flow into each other are a family.
  const parent = new Map<Val, Val>(),
    members = new Map<Val, Val[]>(),
    root = (v: Val): Val => {
      for (let p; (p = parent.get(v));) v = p;
      return v;
    },
    pairs: [Val, Val, number][] = [],
    freq = (b: Block) => mbs.get(b)!.freq;
  for (const b of f.blocks) {
    for (const p of b.phis)
      if (liveIn.get(b)!.has(p))
        p.args.forEach((a, i) => {
          if (!isFree(a)) pairs.push([p, a, freq(b.preds[i]) * chance(b.preds[i], b)]);
        });
    for (const m of steps.get(b)!)
      if (m.two)
        for (const s of m.s.slice(0, m.swaps ? 2 : 1))
          if (isVal(s) && !isFree(s) && m.dies.has(s)) pairs.push([m.d!, s, freq(b) * (m.lea ? 0.1 : 0.5)]);
  }
  for (const [a, b] of pairs.sort((x, y) => y[2] - x[2])) {
    const [x, y] = [root(a), root(b)],
      mx = members.get(x) ?? [x],
      my = members.get(y) ?? [y];
    if (x !== y && !mx.some(p => my.some(q => rivals.get(p)?.has(q)))) {
      parent.set(y, x);
      members.set(x, [...mx, ...my]);
    }
  }
  for (const m of [...steps.values()].flat()) {
    if (m.two) {
      if (m.swaps && root(m.s[1] as Val) === root(m.d!) && m.s[0] !== m.s[1]) m.s.reverse();
      m.a = m.s[0] as Val;
      if (m.s[1] && isVal(m.s[1]) && m.s[1] !== m.a && !m.count) m.b = m.s[1];
    }
    const far = m.memory === undefined || m.fixed ? undefined : m.s[m.memory];
    if (
      far &&
      isVal(far) &&
      !m.s.some(s => "m" in s) &&
      (m.s[0] !== m.s[1] || (m.op === "test" && !isFree(far))) &&
      (far.op === "vconst" || (far.op === "const" && m.w === 8) || (!isFree(far) && !m.aligned))
    )
      m.far = far;
  }

  // ── What it costs to have code between two blocks ──
  const arcs = f.blocks.flatMap(p =>
      p.succs.map(s => ({ from: p, to: s, w: freq(p) * chance(p, s), jump: 0, busy: 0, same: undefined as any })),
    ),
    arc = new Map(f.blocks.map(b => [b, new Map(arcs.filter(e => e.from === b).map(e => [e.to, e]))]));
  {
    const hollow = (b: Block) =>
        !steps.get(b)!.length && b.term.t === "jmp" && b.preds.length === 1 && b.preds[0].succs.length > 1,
      head = new Map(f.blocks.map(b => [b, b])),
      first = (b: Block): Block => {
        while (head.get(b) !== b) b = head.get(b)!;
        return b;
      },
      after = new Set<Block>(),
      falls = new Map<Block, (typeof arcs)[0]>();
    for (const e of arcs.toSorted((x, y) => y.w - x.w))
      if (
        e.from.term.t !== "switch" &&
        !after.has(e.from) &&
        head.get(e.to) === e.to &&
        first(e.from) !== e.to &&
        e.to !== f.entry
      ) {
        after.add(e.from);
        head.set(e.to, e.from);
        falls.set(e.to, e);
      }
    for (const s of f.blocks)
      if (s.preds.length > 1) {
        const narrow = s.preds
            .map(p => arc.get(p)!.get(s)!)
            .filter(
              e =>
                (e.from.succs.length > 1 || hollow(e.from)) &&
                (falls.get(s) !== e || (hollow(e.from) && !falls.has(e.from))),
            )
            .sort((x, y) => y.w - x.w),
          before = falls.get(s);
        narrow.forEach((e, i) => {
          e.jump = P.jump * ((i ? e.w : Math.min(e.w, before && before !== e ? before.w : 0)) + P.size);
          if (hollow(e.from)) arc.get(e.from.preds[0])!.get(e.from)!.same = e;
        });
      }
    for (const e of arcs) e.same ??= e;
  }

  // ── Every value, cut where something happens to it ──
  type Link = {
    from: number;
    to: number;
    kind: number;
    w: number;
    arc?: (typeof arcs)[0];
    m?: Step;
    want: number;
    used: boolean;
  };
  type Across = { from: number; to: number; w: number; arc: (typeof arcs)[0]; used: boolean; konst?: Val };
  type Node = {
    v: Val;
    b: Block;
    lo: number;
    hi: number;
    reads: boolean;
    writes: boolean;
    m?: Step;
    only: number;
    wants: [number, number][];
    across: Across[];
    links: number[];
  };
  const nodes: Node[] = [],
    links: Link[] = [],
    first = new Map<Block, Map<Val, number>>(),
    final = new Map<Block, Map<Val, number>>(),
    crossing: Across[] = [];
  const join = (from: number, to: number, kind: number, w: number, more = {}) => {
    if (from === to) return;
    nodes[from].links.push(links.length);
    nodes[to].links.push(links.length);
    links.push({ from, to, kind, w, want: -1, used: false, ...more });
  };
  for (const b of f.blocks) {
    const now = new Map<Val, number>(),
      w = freq(b) + P.size,
      make = (v: Val, at: number, reads: boolean, writes: boolean, m?: Step) =>
        nodes.push({ v, b, lo: at, hi: at, reads, writes, m, only: -1, wants: [], across: [], links: [] }) - 1,
      open = new Set<Val>();
    for (const v of liveIn.get(b)!) {
      now.set(v, make(v, start.get(b)!, false, true));
      if (b.preds.length === 1 && v.block !== b) open.add(v);
    }
    if (b === f.entry)
      for (const [v, n] of now)
        nodes[n].only = isFree(v) ? M : v.op === "was" ? Number(v.imm) & 15 : T.args[f.params.indexOf(v)];
    first.set(b, new Map(now));
    for (const m of steps.get(b)!) {
      for (const [v, n] of now) {
        const wanted = m.holds.filter(h => h[0] === v).map(h => h[1]),
          dies = m.dies.has(v);
        if (m.fixed && dies) {
          for (const r of wanted) nodes[n].wants.push([r, m.weight]);
          m.node.set(v, n);
          now.delete(v);
          continue;
        }
        if (!m.fixed && !m.count && !m.reads.includes(v) && open.has(v)) {
          nodes[n].hi = m.at;
          continue;
        }
        const touched = m.fixed || m.count || m.reads.includes(v),
          yields = touched && !dies && !m.fixed && !!m.d && isVector(m.d) === isVector(v) && m.reads.includes(v),
          next = make(v, m.at, true, !dies && !yields, touched ? m : undefined),
          stays = wanted.find(r => !(((m.clobbers ?? 0) >> r) & 1));
        for (const r of wanted) if (r !== stays) nodes[n].wants.push([r, m.weight]);
        join(n, next, SEQ, w, { want: stays ?? -1 });
        if (touched) {
          m.node.set(v, next);
          open.delete(v);
        } else open.add(v);
        // What is in memory as well can leave its register to the result.
        if (dies) now.delete(v);
        else if (yields) {
          now.set(v, make(v, m.at, false, true));
          join(next, now.get(v)!, DROP, w);
        } else now.set(v, next);
      }
      if (!m.d) continue;
      m.made = make(m.d, m.at, false, true, m);
      open.delete(m.d);
      if (m.fixed) nodes[m.made].only = m.result ?? RAX;
      if (m.a && !isFree(m.a) && root(m.a) === root(m.d))
        join(m.node.get(m.a)!, m.made, m.op === "same" ? SEQ : TWO, w, { m });
      if (liveOut.get(b)!.has(m.d) || steps.get(b)!.some(x => x.at > m.at && x.reads.includes(m.d!)))
        now.set(m.d, m.made);
    }
    final.set(b, now);
  }
  for (const e of arcs)
    for (const [v, to] of first.get(e.to)!) {
      const a = flows(e.from, e.to, v),
        w = e.w + P.size;
      if (a !== v && (isFree(a) || root(a) !== root(v))) {
        const x: Across = {
          from: isFree(a) ? -1 : final.get(e.from)!.get(a)!,
          to,
          w,
          arc: e,
          used: false,
          konst: isFree(a) ? a : undefined,
        };
        crossing.push(x);
        nodes[to].across.push(x);
        if (x.from >= 0) nodes[x.from].across.push(x);
      } else join(final.get(e.from)!.get(a)!, to, SEQ, w, { arc: e });
    }
  const families = [...Map.groupBy(nodes.keys(), n => root(nodes[n].v))].map(([v, all]) => ({
    v,
    all,
    links: [...new Set(all.flatMap(n => nodes[n].links))],
    bank: isVector(v) ? 16 : 0,
    free: isFree(v),
    tree: all.every(n => nodes[n].links.filter(l => Math.min(links[l].from, links[l].to) < n).length < 2),
    heat: all.reduce((h, n) => h + (nodes[n].m ? nodes[n].m!.weight : 0), 0),
    size: all.reduce((h, n) => h + nodes[n].hi - nodes[n].lo + 1, 0),
  }));
  type Family = (typeof families)[0];
  const familyOf = new Int32Array(nodes.length),
    weight = new Float64Array(positions);
  families.forEach((x, k) => x.all.forEach(n => (familyOf[n] = k)));
  for (const b of f.blocks) weight.fill(freq(b) + P.size, start.get(b)!, last.get(b)! + 1);

  // ── Prices ──
  // Before and behind an instruction are two places in time: 2 * at and 2 * at + 1.
  const place = new Int8Array(nodes.length).fill(-1),
    held = new Uint8Array(positions * 64),
    past = new Float32Array(positions * 64),
    crowd = new Float32Array(positions * 4),
    own = new Float64Array(nodes.length * L),
    ahead = new Float64Array(links.length * L),
    back = new Float64Array(links.length * L);
  // What is wanted right after it has been made would have to be waited for on its way through memory.
  const waited = new Float64Array(nodes.length),
    calls = new Int32Array(positions + 1);
  for (const m of [...steps.values()].flat()) if (m.fixed) calls[m.at] = 1;
  for (let i = 1; i <= positions; i++) calls[i] += calls[i - 1];
  if (P.soon)
    for (const [v, all] of Map.groupBy(nodes.keys(), n => nodes[n].v)) {
      const made = all.find(n => nodes[n].m?.made === n),
        from = made === undefined ? undefined : nodes[made];
      if (from)
        for (const n of all) {
          const x = nodes[n];
          if (
            x.m &&
            n !== made &&
            x.m.reads.includes(v) &&
            x.lo > from.lo &&
            x.lo - from.lo < 16 &&
            dominates(from.b, x.b) &&
            calls[x.lo - 1] === calls[from.lo]
          ) {
            const on = all.filter(y => nodes[y].lo >= from.lo && nodes[y].lo <= x.lo && dominates(nodes[y].b, x.b));
            for (const y of on) waited[y] = Math.max(waited[y], x.m.weight / (y === n ? 1 : on.length));
          }
        }
    }
  let present = P.start,
    strict = false;
  const span = (n: Node) => [2 * n.lo + +!n.reads, 2 * n.hi + +n.writes],
    at = (m: Step, v?: Val) => (v && m.node.has(v) ? place[m.node.get(v)!] : -1);
  const step = (x: number, y: number, w: number, free: boolean, more: number) => {
    const moved = reg(y) >= 0 && reg(y) !== reg(x),
      stored = !free && kept(y) && !kept(x);
    return (moved ? (x === M ? LD : MV) * w + more : 0) + (stored ? ST * w + more : 0);
  };
  const extra = (e?: (typeof arcs)[0]) => (e ? e.same.jump / (1 + e.same.busy) : 0);
  const changes = (m: Step) =>
    /^(add|sub|and|or|xor|not|neg|shl|shr)$/.test(m.op) &&
    m.w === 8 &&
    !m.count &&
    !m.s.some(s => "m" in s) &&
    m.s[0] !== m.s[1];
  /** An instruction that overwrites its first operand. */
  const two = (m: Step, a: number, b: number, d: number) => {
    const far = b === M ? (m.far === m.b ? P.operand : BIG) : 0;
    if (m.lea && m.keepFlags && (a === M || b === M || d === M)) return BIG;
    if (d < 0) return far;
    if (d === M) return a === M && b !== M && root(m.a!) === root(m.d!) && changes(m) ? P.inPlace : BIG;
    if (d >= 16) return BIG;
    if (isFree(m.a!)) return reg(b) === d ? BIG : MV + far;
    if (reg(b) === d) return !m.swaps ? BIG : a !== M ? 0 : m.far === m.b ? P.operand : BIG;
    return far + (a < 0 || reg(a) === d ? 0 : a === M ? LD : m.lea && b !== M ? 0 : MV);
  };
  const over = (c: Across, x: number, y: number) => {
    if (y < 0 || (x < 0 && !c.konst)) return 0;
    const more = extra(c.arc);
    if (c.konst)
      return (
        more +
        c.w * (y === M ? ST + (c.konst.isConst && fits32(signed(c.konst.imm)) ? 0 : MV) : MV + (kept(y) ? ST : 0))
      );
    return (
      (y === M ? (x === M ? LD * c.w : 0) : reg(x) === reg(y) ? 0 : (x === M ? LD : MV) * c.w + more) +
      (kept(y) ? ST * c.w + more : 0)
    );
  };
  const cost = (l: Link, x: number, y: number, free: boolean) =>
    l.kind === DROP
      ? x === y || (x === y + 16 && x < M) || (y === M && kept(x))
        ? 0
        : BIG
      : l.kind === TWO
        ? l.w * two(l.m!, x, at(l.m!, l.m!.b), y)
        : step(x, y, l.w, free, extra(l.arc)) +
          (l.want < 0 || reg(x) === l.want || reg(y) === l.want ? 0 : (x === M ? LD : MV) * l.w);
  /** What every place costs for this piece alone, with the others where they are. */
  const price = (k: number, { bank, free }: Family, bare = false) => {
    const n = nodes[k],
      o = k * L,
      m = n.m,
      [lo, hi] = span(n);
    let shut = ~(T.usable >>> bank) & 0xffff;
    own.fill(0, o, o + L);
    if (!bare)
      for (let t = lo; t <= hi; t++) {
        const w = strict ? BIG : present * weight[t >> 1],
          c = strict ? 0 : crowd[2 * t + (bank >> 4)],
          h = t * 32 + bank;
        for (let r = 0; r < 16; r++) own[o + r] += held[h + r] * w + (strict ? 0 : c + past[h + r]);
      }
    if (m && k !== m.made) {
      if (m.taken) {
        let taken = m.taken;
        for (const [v, r] of m.holds) if (v === n.v && !(((m.clobbers ?? 0) >> r) & 1)) taken &= ~(1 << r);
        shut |= (taken >>> bank) & 0xffff;
      }
      if (m.two && !bank && n.v !== m.a && n.v !== m.b && reg(place[m.made]) >= 0) shut |= 1 << place[m.made];
    } else if (m?.two && !bank) {
      shut |= m.taken;
      for (const [v, j] of m.node)
        if (v !== m.a && v !== m.b && !isVector(v) && reg(place[j]) >= 0) shut |= 1 << reg(place[j]);
    }
    for (let r = 0; r < 16; r++) {
      if ((shut >> r) & 1) own[o + r] = BIG;
      own[o + 16 + r] = own[o + r];
      if (free) own[o + r] = BIG;
    }
    if (n.only >= 0) for (let x = 0; x < L; x++) if (x !== n.only) own[o + x] = BIG;
    for (const [r, w] of n.wants)
      for (let x = 0; x < L; x++) if (reg(x) !== r - bank) own[o + x] += (x === M ? LD : MV) * w;
    for (const c of n.across)
      for (let x = 0; x < L; x++)
        own[o + x] += c.to === k ? over(c, c.from < 0 ? -1 : place[c.from], x) : over(c, x, place[c.to]);
    if (waited[k]) own[o + M] += P.soon * waited[k];
    if (!m || m.op === "keep") return;
    if (m.fixed) {
      if (n.v === outer && m.holds.some(h => h[0] === link)) own.fill(BIG, o, o + 16);
      return;
    }
    const related = m.two && !isFree(m.a!) && root(m.a!) === root(m.d!);
    if (k === m.made) {
      if (!m.two) own.fill(BIG, o + 16, o + L);
      else if (!related) for (let x = 0; x < L; x++) own[o + x] += m.weight * two(m, at(m, m.a), at(m, m.b), x);
      return;
    }
    if (!m.reads.includes(n.v) || (m.count && n.v === m.s[1] && n.v !== m.a)) return;
    if (m.s.some((s, i) => (isVal(s) ? s === n.v && (m.two ? i && s === m.a : s !== m.far) : inside(s).includes(n.v))))
      own[o + M] = BIG;
    if (!m.two) own[o + M] += P.operand * m.weight;
    else if (bare) return;
    else if (n.v === m.b) {
      if (!(related && m.op === "same"))
        for (let x = 0; x < L; x++) own[o + x] += m.weight * two(m, at(m, m.a), x, place[m.made]);
    } else if (n.v === m.a && !related)
      for (let x = 0; x < L; x++) own[o + x] += m.weight * two(m, x, at(m, m.b), place[m.made]);
  };
  const hold = (x: Family, by: number) => {
    for (const k of x.all) {
      const r = reg(place[k]),
        [lo, hi] = span(nodes[k]);
      if (r >= 0) for (let t = lo; t <= hi; t++) held[t * 32 + x.bank + r] += by;
      for (const c of nodes[k].across) {
        const used =
          by > 0 &&
          place[c.to] >= 0 &&
          (!!c.konst || (place[c.from] >= 0 && (reg(place[c.to]) !== reg(place[c.from]) || kept(place[c.to]))));
        c.arc.same.busy += +used - +c.used;
        c.used = used;
      }
    }
    for (const k of x.links) {
      const l = links[k];
      if (l.arc) {
        const used = by > 0 && step(place[l.from], place[l.to], 1, x.free, 0) > 0;
        l.arc.same.busy += +used - +l.used;
        l.used = used;
      }
    }
  };

  // ── The cheapest way of one family ──
  const h = new Float64Array(L),
    sum = new Float64Array(L),
    g = new Float64Array(L);
  const least = (v: Float64Array, from: number) => {
    let m = v[from];
    for (let r = from + 1; r < from + 16; r++) if (v[r] < m) m = v[r];
    return m;
  };
  /** From what the places cost at one end of `l` to what they cost at the other. */
  const send = (l: Link, along: boolean, free: boolean, out: Float64Array, o: number) => {
    if (l.kind === DROP) {
      for (let r = 0; r < 16; r++) {
        out[o + r] = along ? Math.min(h[r], h[16 + r]) : h[r];
        out[o + 16 + r] = along ? h[16 + r] : Math.min(h[r], h[16 + r], h[M]);
      }
      out[o + M] = along ? Math.min(h[M], least(h, 16)) : h[M];
    } else if (l.kind === TWO) {
      const m = l.m!,
        b = at(m, m.b),
        low = Math.min(least(h, 0), least(h, 16)),
        other = (r: number) => (r + 1) & 15;
      if (along) {
        for (let r = 0; r < 16; r++) {
          out[o + r] = Math.min(
            Math.min(h[r], h[16 + r]) + l.w * two(m, r, b, r),
            low + l.w * two(m, other(r), b, r),
            h[M] + l.w * two(m, M, b, r),
          );
          out[o + 16 + r] = BIG;
        }
        out[o + M] = h[M] + l.w * two(m, M, b, M);
      } else {
        let away = BIG,
          stored = h[M] + l.w * two(m, M, b, M);
        for (let r = 0; r < 16; r++) {
          away = Math.min(away, h[r] + l.w * two(m, other(r), b, r));
          stored = Math.min(stored, h[r] + l.w * two(m, M, b, r));
        }
        for (let r = 0; r < 16; r++) out[o + r] = out[o + 16 + r] = Math.min(away, h[r] + l.w * two(m, r, b, r));
        out[o + M] = stored;
      }
    } else {
      const more = extra(l.arc),
        mv = MV * l.w + more,
        ld = LD * l.w + more,
        st = free ? 0 : ST * l.w + more,
        want = l.want;
      let v = h;
      if (want >= 0 && along) {
        v = g;
        for (let x = 0; x < L; x++) g[x] = h[x] + (reg(x) === want ? 0 : x === M ? ld : mv);
      }
      const R = least(v, 0),
        K = least(v, 16),
        S = v[M];
      if (along) {
        const plain = Math.min(R + mv, K + mv, S + ld),
          both = Math.min(K + mv, R + mv + st, S + ld);
        for (let r = 0; r < 16; r++) {
          out[o + r] = Math.min(v[r], v[16 + r], plain);
          out[o + 16 + r] = Math.min(v[16 + r], v[r] + st, both);
        }
        out[o + M] = Math.min(S, K, R + st);
        if (want >= 0) {
          const r = least(h, 0),
            k = least(h, 16);
          out[o + want] = Math.min(out[o + want], r + mv, k + mv, h[M] + ld);
          out[o + 16 + want] = Math.min(out[o + 16 + want], k + mv, r + mv + st, h[M] + ld);
        }
      } else {
        const plain = Math.min(R + mv, K + mv + st, S + st),
          both = Math.min(R + mv, K + mv, S);
        for (let r = 0; r < 16; r++) {
          out[o + r] = Math.min(v[r], v[16 + r] + st, plain);
          out[o + 16 + r] = Math.min(v[r], v[16 + r], both);
        }
        out[o + M] = Math.min(S, R + ld, K + ld);
        if (want >= 0)
          for (let x = 0; x < L; x++)
            if (reg(x) !== want) {
              const c = x === M ? ld : mv;
              out[o + x] = Math.min(out[o + x] + c, v[want] + c, v[16 + want] + c + (kept(x) ? 0 : st));
            }
      }
    }
    let low = BIG;
    for (let x = 0; x < L; x++) if (out[o + x] < low) low = out[o + x];
    for (let x = 0; x < L; x++) out[o + x] = Math.min(out[o + x] - low, BIG);
  };
  /** Every piece hands what it knows on to those behind it, or before it, in shares. */
  const sweep = (x: Family, forward: boolean) => {
    for (let i = 0; i < x.all.length; i++) {
      const k = x.all[forward ? i : x.all.length - 1 - i],
        mine = nodes[k].links;
      let total = 0;
      for (const j of mine) {
        const l = links[j];
        if (l.from + l.to - k > k === forward) total += l.w;
      }
      if (!total) continue;
      for (let y = 0; y < L; y++) sum[y] = own[k * L + y];
      for (const j of mine) {
        const from = links[j].to === k ? ahead : back;
        for (let y = 0; y < L; y++) sum[y] += from[j * L + y];
      }
      for (const j of mine) {
        const l = links[j];
        if (l.from + l.to - k > k !== forward) continue;
        const along = l.from === k,
          from = along ? back : ahead,
          share = l.w / total;
        for (let y = 0; y < L; y++) h[y] = sum[y] >= BIG ? BIG : share * sum[y] - from[j * L + y];
        send(l, along, x.free, along ? ahead : back, j * L);
      }
    }
  };
  const worth = (x: Family) => {
    let c = 0;
    for (const k of x.all) c += own[k * L + place[k]];
    for (const j of x.links) c += cost(links[j], place[links[j].from], place[links[j].to], x.free);
    return c;
  };
  const again = (x: Family, sweeps: number) => {
    const before = place[x.all[0]] < 0 ? undefined : x.all.map(k => place[k]);
    if (before) hold(x, -1);
    // What a family asks of itself depends on where it was.
    for (const k of x.all) price(k, x);
    const was = before ? worth(x) : Infinity;
    if (x.tree) sweeps = 0;
    sweep(x, false);
    for (let n = 0; n < sweeps; n++) {
      sweep(x, true);
      sweep(x, false);
    }
    for (const k of x.all) {
      for (let y = 0; y < L; y++) sum[y] = own[k * L + y];
      for (const j of nodes[k].links) {
        const l = links[j],
          other = l.from + l.to - k;
        if (other > k) {
          const from = l.to === k ? ahead : back;
          for (let y = 0; y < L; y++) sum[y] += from[j * L + y];
        } else
          for (let y = 0; y < L; y++)
            if (sum[y] < BIG)
              sum[y] += l.to === k ? cost(l, place[other], y, x.free) : cost(l, y, place[other], x.free);
      }
      let best = before?.length && !strict ? place[k] : M;
      for (let y = 0; y < L; y++) if (sum[y] < sum[best] - 1e-12) best = y;
      place[k] = best;
    }
    if (before && worth(x) > was - 1e-12) x.all.forEach((k, i) => (place[k] = before[i]));
    hold(x, 1);
  };
  /** What the choices cost in truth. */
  const total = (some = families) => {
    let c = 0;
    for (const x of some) {
      for (const k of x.all) {
        price(k, x, true);
        c += own[k * L + place[k]];
        for (const a of nodes[k].across) if (a.from >= 0) c -= over(a, place[a.from], place[a.to]) / 2;
      }
      for (const j of x.links) c += cost(links[j], place[links[j].from], place[links[j].to], x.free);
    }
    return c;
  };
  const quarrels = () => {
      const out = new Set<Family>();
      for (const x of families)
        for (const k of x.all) {
          const r = reg(place[k]),
            [lo, hi] = span(nodes[k]);
          if (r >= 0) for (let t = lo; t <= hi; t++) if (held[t * 32 + x.bank + r] > 1) out.add(x);
          price(k, x, true);
          if (own[k * L + place[k]] >= BIG * P.size) out.add(x);
        }
      for (const l of links)
        if (l.kind === DROP && cost(l, place[l.from], place[l.to], false)) out.add(families[familyOf[l.to]]);
      for (const m of twos)
        if (two(m, at(m, m.a), at(m, m.b), place[m.made]) >= BIG)
          for (const k of [m.made, ...m.node.values()]) out.add(families[familyOf[k]]);
      return out;
    },
    twos = [...steps.values()].flat().filter(m => m.two && !(m.op === "same" && root(m.a!) === root(m.d!)));

  let seed = P.seed;
  const random = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n,
    order = families.toSorted((x, y) => y.heat / y.size - x.heat / x.size),
    room = [0, 16].map(bank => {
      let n = 0;
      for (let r = 0; r < 16; r++) n += (T.usable >>> (bank + r)) & 1;
      return n;
    });
  for (let round = 0, todo = order; todo.length; round++) {
    if (round > P.rounds + 60) throw new Error("they do not agree");
    for (const x of todo) again(x, round ? 1 : 3);
    for (let t = 0; t < 2 * positions; t++)
      for (let bank = 0; bank < 2; bank++) {
        let n = 0;
        for (let r = t * 32 + 16 * bank, end = r + 16; r < end; r++) {
          n += held[r];
          if (held[r] > 1) past[r] += P.history * weight[t >> 1] * (held[r] - 1) * Math.min(1, 10 * present);
        }
        if (round < P.rounds / 2)
          crowd[2 * t + bank] = Math.max(0, crowd[2 * t + bank] + P.step * weight[t >> 1] * (n - room[bank]));
      }
    present = Math.min(present * P.grow, 1e4);
    if (round >= P.rounds) {
      const q = quarrels();
      todo = order.filter(x => q.has(x));
    }
    if (process.env.ROUTE) console.error(f.name, round, present.toFixed(3), total().toFixed(2), quarrels().size);
  }
  // From here on nobody takes what is taken.
  strict = true;
  past.fill(0);
  crowd.fill(0);
  const polish = () => {
    for (let n = 0; n < 2; n++) for (const x of order) again(x, 2);
  };
  polish();
  if (process.env.ROUTE)
    console.error(f.name, "polished", total().toFixed(2), nodes.length, links.length, families.length);
  // Where it is dear, some give up what they have and choose again in another order.
  const alive: number[][] = Array.from({ length: positions }, () => []);
  nodes.forEach((n, k) => {
    for (let t = n.lo; t <= n.hi; t++) alive[t].push(k);
  });
  for (let n = 0, dear: [number, number][] = [], all = 0; n < P.tries; n++) {
    if (n % 100 === 0) {
      dear = [];
      all = 0;
      for (const l of links) {
        const c = cost(l, place[l.from], place[l.to], families[familyOf[l.to]].free);
        if (c > 20 * P.size) dear.push([l.to, (all += c)]);
      }
      nodes.forEach((x, k) => {
        if (!x.m && !x.wants.length && !x.across.length) return;
        price(k, families[familyOf[k]], true);
        const c = own[k * L + place[k]];
        if (c > 20 * P.size) dear.push([k, (all += c)]);
      });
      if (!dear.length) break;
    }
    const pick = (random(1 << 20) / (1 << 20)) * all,
      k = dear.find(d => d[1] >= pick)![0],
      mine = families[familyOf[k]],
      near = alive[nodes[k].lo].map(j => families[familyOf[j]]).filter(x => x.bank === mine.bank && x !== mine),
      some = new Set([mine]);
    for (let i = 1 + random(3); i-- && near.length;) some.add(near[random(near.length)]);
    // What only lives within a block makes room.
    const small = new Set<Family>();
    for (const x of some)
      for (const j of x.all)
        if (weight[nodes[j].lo] > 0.2 * weight[nodes[k].lo])
          for (let t = nodes[j].lo; t <= nodes[j].hi; t++)
            for (const o of alive[t]) {
              const y = families[familyOf[o]];
              if (y.size < 7 && y.bank === mine.bank && !some.has(y)) small.add(y);
            }
    const list = [...some, ...(small.size < 80 && random(2) ? small : [])],
      before = list.map(x => x.all.map(j => place[j])),
      around = new Set(list);
    for (const x of list)
      for (const j of x.all) {
        const m = nodes[j].m;
        if (m?.two) for (const o of [m.made, ...m.node.values()]) around.add(families[familyOf[o]]);
        for (const c of nodes[j].across) for (const o of [c.from, c.to]) if (o >= 0) around.add(families[familyOf[o]]);
      }
    const jumps = () => arcs.reduce((c, e) => c + (e.busy ? e.jump : 0), 0),
      plain = () => {
        const saved = arcs.map(e => e.jump);
        const j = jumps();
        arcs.forEach(e => (e.jump = 0));
        const c = total([...around]);
        arcs.forEach((e, i) => (e.jump = saved[i]));
        return c + j;
      },
      was = plain();
    for (const x of list) {
      hold(x, -1);
      for (const j of x.all) place[j] = -1;
    }
    // What has to be in a register is not crowded out: for now, taking costs much and not all.
    strict = false;
    const p = present;
    present = 3;
    for (const x of list) again(x, 1);
    present = 1e3;
    for (const x of list.toReversed()) again(x, 1);
    present = p;
    strict = true;
    const clash = list.some(x =>
      x.all.some(j => {
        const r = reg(place[j]),
          [lo, hi] = span(nodes[j]);
        if (r >= 0) for (let t = lo; t <= hi; t++) if (held[t * 32 + x.bank + r] > 1) return true;
      }),
    );
    if (clash || plain() > was + 1e-9) {
      for (const x of list) hold(x, -1);
      list.forEach((x, i) => x.all.forEach((j, o) => (place[j] = before[i][o])));
      for (const x of list) hold(x, 1);
    }
  }
  polish();
  if (process.env.ROUTE) console.error(f.name, "searched", total().toFixed(2));
  if (quarrels().size) throw new Error("they do not agree");

  // ── Memory is shared by those who are not in it at the same time ──
  const homes = new Map<Val, Val>(),
    rooms: { v: Val; full: Uint8Array }[] = [],
    size = (v: Val) => (v.ty === "v32" ? 32 : v.ty === "v16" ? 16 : 8);
  for (const x of families
    .filter(x => !x.free && x.all.some(k => kept(place[k])))
    .sort((x, y) => +(y.v === outer) - +(x.v === outer) || y.heat - x.heat)) {
    const fits = (r: (typeof rooms)[0]) =>
        size(r.v) === size(x.v) &&
        r.v !== outer &&
        x.all.every(k => {
          if (kept(place[k])) for (let t = nodes[k].lo; t <= nodes[k].hi; t++) if (r.full[t]) return false;
          return true;
        }),
      friends = new Set(
        x.all.flatMap(k => nodes[k].across.map(c => homes.get(root(nodes[c.from + c.to - k]?.v ?? x.v)))),
      );
    const r =
      rooms.find(r => friends.has(r.v) && fits(r)) ??
      rooms.find(fits) ??
      rooms[rooms.push({ v: x.v, full: new Uint8Array(positions) }) - 1];
    homes.set(x.v, r.v);
    for (const k of x.all) if (kept(place[k])) r.full.fill(1, nodes[k].lo, nodes[k].hi + 1);
  }

  // ── The code ──
  const slots = new Map<Val, number>(),
    home = (v: Val) => homes.get(root(v)) ?? v,
    slot = (v: Val, w: number): Opd => {
      slots.set(v, (slots.get(v) ?? 0) + w);
      return { m: { scale: 1, disp: 0, slot: v } as Mem };
    },
    real = (k: number) => reg(place[k]) + families[familyOf[k]].bank;
  const spare = [new Val("spare", "word", [], f.entry.pos!), new Val("spare", f.old ? "v16" : "v32", [], f.entry.pos!)],
    how = (v: Val) => (isVector(v) ? "vmovdqu" : "mov");
  const bring = (out: Inst[], v: Val, r: number, w: number, keepFlags = false) => {
    const u = unsigned(v.imm);
    if (v.op === "const")
      out.push(
        !u && !keepFlags
          ? { op: "xor", w: 4, a: [{ r }, { r }] }
          : { op: "mov", w: u < 1n << 32n ? 4 : 8, a: [{ r }, { imm: u }] },
      );
    else if (v.op === "sym") out.push({ op: "mov", w: 4, a: [{ r }, { sym: v.aux, off: 0 }] });
    else if (v.op === "frame")
      out.push({ op: "lea", w: 8, a: [{ r }, { m: { scale: 1, disp: Number(v.imm), frame: v.aux } as Mem }] });
    else if (v.op === "link") out.push({ op: "lea", w: 8, a: [{ r }, slot(outer!, w)] });
    else if (v.op === "vzero") out.push({ op: "vpxor", w: 16, a: [{ r }, { r }, { r }] });
    else out.push({ op: "vmovdqa", w: size(v), a: [{ r }, { m: { scale: 1, disp: 0, sym: v.aux.name } }] });
  };
  type Move = { to: number | Val; from?: number | Val; v: Val };
  /** All at once. `busy` says which registers hold something behind it. */
  const shuffle = (out: Inst[], all: Move[], busy: number, w: number, keepFlags = false) => {
    let moves = all.filter((m, i) => m.to !== m.from && !all.slice(0, i).some(o => o.to === m.to));
    const put = (v: Val, to: number | Val, from: number | Val) =>
      out.push(
        typeof to !== "number"
          ? { op: how(v), w: size(v), a: [slot(to, w), { r: from as number }], note: "spill" }
          : typeof from === "number"
            ? { op: isVector(v) ? "vmovdqa" : "mov", w: size(v), a: [{ r: to }, { r: from }], note: "move" }
            : { op: how(v), w: size(v), a: [{ r: to }, slot(from, w)], note: "reload" },
      );
    const written = new Set<number>(),
      idle = (v: Val) => {
        for (let r = isVector(v) ? 16 : 0, end = r + 16; r < end; r++)
          if (
            (T.usable >> r) & 1 &&
            !written.has(r) &&
            !moves.some(o => o.from === r) &&
            (!((busy >> r) & 1) || moves.some(o => o.to === r))
          )
            return r;
      };
    while (moves.length) {
      const ready = moves.filter(m => !moves.some(o => o !== m && o.from === m.to)),
        m = ready.find(m => typeof m.to !== "number") ?? ready[0];
      if (!m) {
        const c = moves.find(m => typeof m.to === "number" && typeof m.from === "number" && !isVector(m.v));
        if (c) {
          out.push({ op: "xchg", w: 8, a: [{ r: c.from as number }, { r: c.to as number }], note: "move" });
          moves = moves
            .filter(o => o !== c)
            .map(o => ({ ...o, from: o.from === c.to ? c.from : o.from === c.from ? c.to : o.from }))
            .filter(o => o.to !== o.from);
          written.add(c.to as number);
          continue;
        }
        // One steps aside.
        const o = moves.find(m => typeof m.from === "number") ?? moves[0],
          r = idle(o.v),
          aside =
            r !== undefined && !moves.some(x => x.to === r)
              ? r
              : typeof o.from === "number"
                ? new Val("spare", o.v.ty, [], o.v.pos)
                : undefined,
          from = o.from;
        if (aside === undefined) throw new Error("a cycle of moves in memory");
        put(o.v, aside, from!);
        moves = moves.map(x => (x.from === from ? { ...x, from: aside } : x));
        continue;
      }
      moves = moves.filter(o => o !== m);
      if (typeof m.to === "number") {
        if (m.from === undefined) bring(out, m.v, m.to, w, keepFlags);
        else put(m.v, m.to, m.from);
        written.add(m.to);
      } else if (typeof m.from === "number") put(m.v, m.to, m.from);
      else if (m.v.isConst && fits32(signed(m.v.imm)))
        out.push({ op: "mov", w: 8, a: [slot(m.to, w), { imm: signed(m.v.imm) }], note: "spill" });
      else {
        const r = idle(m.v),
          t = r ?? (isVector(m.v) ? 16 : RAX),
          aside = spare[+isVector(m.v)];
        if (r === undefined) put(aside, aside, t);
        if (m.from === undefined) bring(out, m.v, t, w, keepFlags);
        else put(m.v, t, m.from);
        put(m.v, m.to, t);
        if (r === undefined) put(aside, t, aside);
      }
    }
  };
  const where = (k: number) => (place[k] !== M ? real(k) : isFree(nodes[k].v) ? undefined : home(nodes[k].v)),
    busyAt = (t: number) => {
      let b = 0;
      for (let r = 0; r < 32; r++) if (held[t * 32 + r]) b |= 1 << r;
      return b;
    };
  const between = (from: number, to: number): Move[] => {
    const v = nodes[from].v,
      to_ = nodes[to].v;
    return [
      ...(place[to] !== M ? [{ to: real(to), from: where(from), v }] : []),
      ...(kept(place[to]) && !isFree(to_) && !(kept(place[from]) && home(v) === home(to_))
        ? [{ to: home(to_), from: where(from), v }]
        : []),
    ];
  };
  const gaps = new Map<number, Move[]>(),
    before = new Map<number, number>(),
    state = (all: Map<Val, number>): State => {
      const s: State = { reg: Array(32), mem: new Set() };
      for (const [v, k] of all) {
        if (place[k] !== M) s.reg[real(k)] = v;
        if (kept(place[k]) && !isFree(v)) s.mem.add(v);
      }
      return s;
    };
  for (const l of links)
    if (!l.arc && !l.m && l.kind !== DROP) {
      before.set(l.to, l.from);
      (gaps.get(nodes[l.to].lo) ?? gaps.set(nodes[l.to].lo, []).get(nodes[l.to].lo)!).push(...between(l.from, l.to));
    }
  const entry = new Map<Block, State>(),
    exit = new Map<Block, State>(),
    code = new Map<Block, Inst[]>(),
    edges: Edge[] = [];
  for (const b of f.blocks) {
    const out: Inst[] = [],
      w = freq(b),
      t = b.term;
    entry.set(b, state(first.get(b)!));
    exit.set(b, state(final.get(b)!));
    code.set(b, out);
    for (const m of steps.get(b)!) {
      const handed = m.holds.map(([v, r]): Move => {
        const k = m.node.get(v);
        return {
          to: r,
          v,
          from: k === undefined ? undefined : where(nodes[k].m === m && nodes[k].lo === m.at ? before.get(k)! : k),
        };
      });
      shuffle(
        out,
        [...(gaps.get(m.at) ?? []), ...handed],
        busyAt(2 * m.at) | mask(...m.holds.map(x => x[1])),
        w,
        m.keepFlags,
      );
      const R = (v: Val) => ({ r: real(m.node.get(v)!) }),
        memory = (x: VMem): Opd => ({
          m: {
            base: x.phys ?? (x.base && R(x.base).r),
            index: x.index && R(x.index).r,
            scale: x.scale,
            disp: x.disp,
            sym: x.sym,
            frame: x.frame,
          } as Mem,
        });
      const operand = (x: Src): Opd =>
        !isVal(x)
          ? "m" in x
            ? memory(x.m)
            : x
          : m.count && x === m.s[1]
            ? { r: RCX }
            : at(m, x) !== M
              ? R(x)
              : x.op === "vconst"
                ? { m: { scale: 1, disp: 0, sym: x.aux.name } }
                : x.op === "const"
                  ? { m: { scale: 1, disp: 0, sym: pool(unsigned(x.imm)) } }
                  : slot(home(x), w);
      if (m.op === "keep") continue;
      if (m.op === "ret") out.push({ op: "leave", w: 8, a: [] }, { op: "ret", w: 8, a: [] });
      else if (m.op === "tail")
        out.push({ op: "leave", w: 8, a: [] }, { op: "jmp", w: 8, a: [{ sym: (t as any).symbol, off: 0 }] });
      else if (m.op === "trap") continue;
      else if (m.fixed) out.push({ op: m.op, w: 8, a: m.target ? [m.target as Opd] : [], writes: m.clobbers });
      else if (!m.d)
        out.push(
          m.s[0] === m.s[1] && at(m, m.s[0] as Val) === M
            ? { op: "cmp", w: m.w, a: [operand(m.s[0]), { imm: 0n }] }
            : { op: m.op, w: m.w, a: m.s.map(operand), cc: m.cc },
        );
      else if (!m.two) {
        const r = real(m.made);
        out.push({ op: m.op, w: m.w, a: [{ r }, ...m.s.map(operand)], cc: m.cc });
        if (m.op === "set") out.push({ op: "movzx", w: 1, a: [{ r }, { r }] });
      } else {
        const a = m.a!,
          d = place[m.made],
          r = real(m.made),
          from = isFree(a) ? -1 : m.node.get(a)!;
        if (m.op === "same") {
          shuffle(out, between(from, m.made), busyAt(2 * m.at + 1), w, m.keepFlags);
          continue;
        }
        if (d === M) {
          out.push({ op: m.op, w: m.w, a: [slot(home(a), w), ...m.s.slice(1).map(operand)] });
          continue;
        }
        if (from >= 0 && m.b && at(m, m.b) !== M && R(m.b).r === r && !(m.lea && m.keepFlags)) {
          out.push({ op: m.op, w: m.w, a: [{ r }, operand(a)], cc: m.cc });
          continue;
        }
        const others = m.s.slice(1).map(operand),
          o = others[0] as any;
        if (from >= 0 && place[from] !== M && m.lea && !o.m && (real(from) !== r || m.keepFlags)) {
          const base = real(from);
          out.push({
            op: "lea",
            w: m.w,
            a: [
              { r },
              {
                m:
                  m.op === "shl"
                    ? o.imm === 1n
                      ? { base, index: base, scale: 1, disp: 0 }
                      : { index: base, scale: 1 << Number(o.imm), disp: 0 }
                    : "r" in o
                      ? { base, index: o.r, scale: 1, disp: 0 }
                      : { base, scale: 1, disp: Number(BigInt.asIntN(32, o.imm)) },
              },
            ],
          });
          continue;
        }
        shuffle(out, [{ to: r, from: from < 0 ? undefined : where(from), v: a }], -1, w, m.keepFlags);
        out.push({ op: m.op, w: m.w, a: [{ r }, ...others], cc: m.cc });
      }
    }
    if (t.t === "trap") out.push({ op: "ud2", w: 0, a: [] });
  }
  for (const e of arcs) {
    const moves = [...first.get(e.to)!].flatMap(([v, to]): Move[] => {
        const a = flows(e.from, e.to, v);
        return a !== v && isFree(a)
          ? [...(place[to] !== M ? [{ to: real(to), v: a }] : []), ...(kept(place[to]) ? [{ to: home(v), v: a }] : [])]
          : between(final.get(e.from)!.get(a)!, to);
      }),
      out: Inst[] = [];
    shuffle(out, moves, busyAt(2 * start.get(e.to)! + 1), e.w, mbs.get(e.to)!.inherits);
    edges.push({ from: e.from, to: e.to, freq: e.w, code: out });
  }
  return { entry, exit, code, edges, slots, home, clash: () => true, outer: homes.has(outer!) ? outer : undefined };
}
