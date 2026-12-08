// From the flow graph to bytes: how often what runs, registers by search, the order of the blocks, the frame.
import { type Block, type Data, dominates, type Func, type Loop, range, Val } from "./ir.ts";
import * as A from "./arm.ts";
import { select as selectArm } from "./isel-arm.ts";
import { ARGS, type Custom, isVector, mask, RECORD, reuse, select, type Target, VECTORS } from "./isel.ts";
import { decide } from "./decide.ts";
import { sooner } from "./sooner.ts";
import { route } from "./route.ts";
import { arrange, place } from "./place.ts";
import { allocate, type Edge, type Genes, homes, prepare } from "./regalloc.ts";
import { type Copied, PLAIN, type Policy, shape, twin } from "./shape.ts";
import { siteOf } from "./syntax.ts";
import { assemble, type Inst, type Label, negate, RBP, type Reloc, RSP } from "./x64.ts";

export type Profile = Record<string, [number, number] | number[]>;
/** A name for a branch that outlasts changes elsewhere in the program. */
export function branchNames(f: Func) {
  const seen = new Map<string, number>(),
    names = new Map<Block, string>();
  for (const b of f.blocks.toSorted((x, y) => x.id - y.id)) {
    const t = b.term,
      pos = t.t === "br" ? t.pos : t.t === "switch" ? t.v.pos : undefined;
    if (!pos) continue;
    const k = siteOf(f.base, pos);
    seen.set(k, (seen.get(k) ?? 0) + 1);
    names.set(b, `${k}#${seen.get(k)}`);
  }
  return names;
}
export function chances(f: Func, profile: Profile) {
  const names = branchNames(f),
    memo = new Map<Block, Map<Block, number>>();
  for (const b of f.blocks) {
    const s = b.succs,
      counts = profile[names.get(b)!],
      known = counts?.length === s.length && counts.some(n => n);
    const guess = (x: Block) => (x.cold && !b.cold ? 0.001 : b.loop && dominates(x, b) ? (x === b ? 0.3 : 4) : 1);
    const w = s.map((x, i) => (known ? counts[i] + 1e-4 * Math.max(...counts) : guess(x))),
      sum = w.reduce((x, y) => x + y, 0);
    memo.set(b, new Map(s.map((x, i) => [x, w[i] / sum])));
  }
  const chance = (from: Block, to: Block) => memo.get(from)!.get(to)!,
    freq = new Map<Block, number>(f.blocks.map(b => [b, 0]));
  for (let round = 0; round < 400; round++)
    for (const b of f.blocks)
      freq.set(b, b === f.entry ? 1 : b.preds.reduce((n, p) => n + freq.get(p)! * chance(p, b), 0));
  return { chance, freq };
}

/** For what has been given another shape: what has been counted there, or else what holds for the blocks that it comes from. */
const LAST = 4,
  shapedName = (g: Func, name: string, stage = LAST) => `${g.base} ~${stage} ${name}`;
function chancesOf(g: Func, profile: Profile, before: (from: Block, to: Block) => number) {
  const memo = new Map<Block, Map<Block, number>>();
  for (const b of g.blocks as Copied[]) {
    const s = b.succs as Copied[],
      counts = profile[shapedName(g, b.last ?? b.name!)] as any,
      mine = s.map(x => counts?.[x.tag!]),
      known = mine.every(n => n !== undefined) && mine.some(n => n);
    const w =
        b.odds ??
        s.map((x, i) => (s.length < 2 ? 1 : known ? mine[i] + 1e-4 * Math.max(...mine) : before(b.origin!, x.starts!))),
      sum = w.reduce((x, y) => x + y, 0);
    memo.set(b, new Map(s.map((x, i) => [x, w[i] / sum])));
  }
  const chance = (from: Block, to: Block) => memo.get(from)!.get(to)!,
    freq = new Map<Block, number>(g.blocks.map(b => [b, 0]));
  for (let round = 0; round < 600; round++)
    for (const b of g.blocks)
      freq.set(b, b === g.entry ? 1 : b.preds.reduce((n, p) => n + freq.get(p)! * chance(p, b), 0));
  return {
    chance,
    freq,
    missed: (b: Copied) => {
      const name = shapedName(g, b.last ?? b.name!),
        all = Object.values(profile[name] ?? {}).reduce((x, y) => x + y, 0);
      return all ? (profile[`${name} missed`]?.[0] ?? 0) / all : 0;
    },
  };
}
export const POLICY = {
  size: 6,
  turn: 8,
  tail: 4,
  lift: 2,
  taken: 4,
  test: 3,
  table: 7,
  other: 18,
  miss: 150,
  leave: 1.5,
  steady: 6,
  most: 16,
  share: 3e-5,
  ...JSON.parse(process.env.POLICY ?? "{}"),
};
/** It is counted four times: as it is written, with every version of a block that could pay, with those that do and every copy that could, and as it stays. */
function policyAt(f: Func, profile: Profile, stage: number): Policy {
  const kept = (k: number) => new Set((profile[`${f.base} kept ${k}`] ?? []) as any as string[]);
  return stage === 1 || POLICY.plain
    ? PLAIN
    : {
        ...POLICY,
        price: Math.max(POLICY.share / (profile[`${f.base} weighs`]?.[0] ?? 0.006), 0.004),
        whole: kept(1),
        versions: stage > 2 ? kept(2) : undefined,
        copies: stage === 2 ? new Set() : stage > 3 ? kept(3) : undefined,
        odds: stage > 2 ? name => profile[shapedName(f, name, 2)] as any : undefined,
      };
}
export function judged(f: Func, data: Map<string, Data>, profile: Profile, stage: number) {
  const first = chances(f, profile),
    kept: string[] = [];
  // Where two tests become one, what both lead to has to be one.
  if (stage === 1) {
    const g = shape(f, data, first.chance, first.freq, PLAIN);
    return f.arm
      ? []
      : sooner(g as any, new Map(), () => chancesOf(g, {}, first.chance), {
          ...POLICY,
          price: Math.min(policyAt(f, profile, 2).price, 1),
        }).map(b => `${b.id - f.entry.id}`);
  }
  shape(f, data, first.chance, first.freq, {
    ...policyAt(f, profile, stage),
    judge: { by: name => profile[shapedName(f, name, stage)] as any, kept },
  });
  return kept;
}

/** What the validator is told, and checks: where a block starts and where its values are then. `at` counts from the stack pointer at the entry. */
type Held = [number, Val | unknown[]][];
export type Hint = { label: Label; low: number; stage: number; regs: Held; cells: Held };
export type Compiled = {
  f: Func;
  code: Inst[];
  hints: Map<Block, Hint>;
  depth: number;
  top: number;
  objects: number[];
  tables: { name: string; targets: Label[]; anchor?: Label }[];
  labels: Label[];
  cost: number;
  start: Label;
  door?: Label[];
  keeps?: number[];
  soils?: boolean;
  byte?: number;
  early?: Label[][];
};
/** How everything is called, as far as that is settled. `records`: what has to leave a trace of its frame. */
export type World = {
  topCallFrame: number;
  customs: Map<string, Custom>;
  records: Set<string>;
  closed: Set<string>;
  price?: number;
};
export const USUAL: Custom = { args: ARGS, results: [0, 2], keeps: [3, 5, 12, 13, 14, 15], back: false };

/** With a frame or without, whichever is cheaper. */
export function generate(
  f: Func,
  data: Map<string, Data>,
  vm: World,
  profile: Profile,
  tries: number,
  counters?: Counters,
): Compiled {
  const first = chances(f, profile),
    g = shape(f, data, first.chance, first.freq, policyAt(f, profile, counters?.stage ?? LAST));
  if (counters) {
    const names = branchNames(f);
    return shaped(
      g,
      data,
      vm,
      chancesOf(g, {}, first.chance),
      tries,
      false,
      (b, s) =>
        counters.all.push(
          !b || !s
            ? [`${f.base} entered`, 0]
            : counters.stage === 1
              ? [names.get(b.origin!)!, b.origin!.succs.indexOf(s.starts!)]
              : [shapedName(g, b.last ?? b.name!, counters.stage), s.tag!],
        ) - 1,
    )!;
  }
  vm.price = Math.min(policyAt(f, profile, LAST).price, 1);
  if (POLICY.miss && !f.arm)
    sooner(g as any, data, () => chancesOf(g, profile, first.chance), { ...POLICY, price: vm.price });
  place(g, chancesOf(g, profile, first.chance), POLICY.lift, POLICY.plain);
  if (POLICY.test) decide(g, data, chancesOf(g, profile, first.chance), { ...POLICY, price: vm.price });
  if (!f.arm) arrange(g, chancesOf(g, profile, first.chance).freq);
  const one = (leaf: boolean) => {
      const h = twin(g);
      return shaped(h, data, vm, chancesOf(h, profile, first.chance), tries, leaf);
    },
    framed = one(false)!;
  if (!f.arm) return framed;
  let bare;
  try {
    bare = one(true);
  } catch {}
  return bare && bare.cost <= framed.cost ? bare : framed;
}
export type Counters = { stage: number; all: [string, number | string][] };
function shaped(
  f: Func,
  data: Map<string, Data>,
  vm: World,
  { chance, freq }: ReturnType<typeof chances>,
  tries: number,
  leaf: boolean,
  counters?: (from?: Copied, to?: Copied) => number,
): Compiled | undefined {
  const pool = (v: bigint) => {
    const name = `.Lq${v.toString(16)}`;
    if (!data.has(name)) data.set(name, { name, align: 8, bytes: new Uint8Array(new BigUint64Array([v]).buffer) });
    return name;
  };
  // On arm64 x16, x17, v30 and v31 are for instructions that take several, x18 is the system's and v8 to v15 are left alone.
  const split = leaf ? 16 : 20,
    upTo = (n: number, from = 0) => Array.from({ length: n - from }, (_, i) => from + i),
    arm = f.arm;
  // With the engine below, the frame is made at once. Else what belongs to the caller is a value like others, and the frame is there where it is needed.
  const js = !!f.reserve || f.blocks.some(b => b.ins.some(v => v.op === "jsenter" || v.op === "sp")),
    callee = (s: string) => vm.customs.get(s) ?? (arm ? { ...USUAL, args: upTo(8), results: [0, 1] } : USUAL),
    mine = callee(f.base);
  const routed = !arm && !js && !counters && process.env.ROUTED !== "0",
    lent = routed && process.env.FRAMES !== "1";
  const T: Target = arm
    ? {
        vectors: split,
        usable: -1,
        saved: leaf ? [] : upTo(20, 10),
        args: upTo(8),
        sys: [8, ...upTo(6)],
        call: mask(...upTo(leaf ? 16 : 10), ...upTo(32, split)),
        results: [0, 1],
        callee,
        kept: [],
        real: r =>
          r >= A.FIXED
            ? r - A.FIXED
            : r >= split
              ? A.V0 + r - split + (r - split >= 8 ? 8 : 0)
              : !leaf && r >= 10
                ? r + 9
                : r,
      }
    : {
        vectors: 16,
        usable: VECTORS | (0xffff & ~mask(RSP, lent ? RSP : RBP)),
        saved: js ? [3, 12, 13, 14, 15] : [],
        args: mine.args,
        sys: [],
        call: 0,
        results: mine.results,
        callee,
        kept: js
          ? []
          : mine.keeps
              .filter(r => lent || r !== RBP)
              .map(r => Object.assign(new Val("was", "word", [], f.entry.pos!), { imm: BigInt(r), block: f.entry })),
        real: r => r,
      };
  const mbs = arm
    ? selectArm(
        f,
        bytes => {
          const name = `.Lo${Bun.hash(bytes).toString(36)}_16`;
          data.set(name, { name, align: 16, bytes });
          return name;
        },
        T,
      )
    : select(f, pool, vm, callee);
  for (const [b, mb] of mbs) mb.freq = freq.get(b)!;
  if (routed) reuse(f, mbs);
  const all = [...mbs.values()];
  if (leaf && (js || f.frames.length || all.some(b => b.freq >= 0.05 && b.ins.some(m => m.op === "call")))) return;
  const SAVED = T.saved,
    info = routed ? undefined! : prepare(f, mbs, chance, T),
    price = (i: Inst) =>
      i.note === "spill" || i.note === "reload"
        ? 1.05
        : !arm
          ? 1
          : i.op === "xchg"
            ? 3
            : (i.a[1] as any)?.sym || (i.a[1] as any)?.m?.sym
              ? 2
              : i.op === "mov" && "imm" in i.a[1]
                ? A.constant(0, i.a[1].imm).length
                : 1;

  let far = new Set<string>(),
    chosen: ReturnType<typeof route> | undefined;
  const again = () => ({
      ...chosen!,
      code: new Map([...chosen!.code].map(([b, c]) => [b, c.map(anew)])),
      edges: chosen!.edges.map(e => ({ ...e, code: e.code.map(anew) })),
    }),
    anew = (i: Inst): Inst => ({ ...i, a: i.a.map(o => ({ ...o })) });
  const build = (genes: Genes, final: boolean) => {
    const a = chosen
        ? again()
        : routed
          ? route(f, mbs, chance, T, pool, m => vm.records.has(f.base) && !vm.closed.has(m.from!.aux.symbol))
          : {
              ...allocate(f, mbs, chance, T, info, genes),
              home: info.root,
              outer: undefined,
              clash: (r: Val, v: Val) =>
                r.op === "spare" ||
                v.op === "spare" ||
                family(r).some(x => family(v).some(y => info.rivals.get(x)?.has(y))),
            },
      family = (v: Val) => info.members.get(v) ?? [v],
      edge = new Map<Block, Map<Block, Edge>>(f.blocks.map(b => [b, new Map()]));
    for (const e of a.edges) edge.get(e.from)!.set(e.to, e);
    // Nodes are blocks, and the edges that need code and cannot leave it in the block before.
    type Node = { code: Inst[]; freq: number; label: Label; b?: Block; cc?: string; to: Node[]; p: number[] };
    const nodes = new Map<Block, Node>(
        f.blocks.map(b => [
          b,
          {
            code: a.code.get(b)!,
            freq: freq.get(b)!,
            label: {
              at: 0,
              name: `b${(b as Copied).starts!.id}_${b.order}`,
              from: [
                ...new Set(
                  b.ins
                    .filter(v => v.pos && !/^(param|const|vconst|sym)$/.test(v.op))
                    .map(v => `${v.pos.file}:${v.pos.line}`),
                ),
              ],
            },
            b,
            cc: mbs.get(b)!.cc,
            to: [],
            p: [],
          },
        ]),
      ),
      extra: Node[] = [];
    for (const [b, n] of nodes)
      for (const s of b.succs) {
        const e = edge.get(b)!.get(s)!;
        let to = nodes.get(s)!;
        if (counters && final && b.succs.length > 1) {
          const way = counters(b, s),
            by = (disp: number): Inst => ({ op: "lea", w: 8, a: [{ r: RSP }, { m: { base: RSP, scale: 1, disp } }] });
          e.code.unshift(
            by(-128),
            { op: "push", w: 8, a: [{ imm: BigInt(way | ((way - b.succs.indexOf(s)) << 15)) }], note: "count" },
            { op: "note", w: 8, a: [{ sym: "Dough_note", off: 0 }] },
            by(136),
          );
        }
        if (b.term.t === "jmp") n.code.push(...e.code);
        else if (e.code.length)
          extra.push(
            (to = { code: e.code, freq: e.freq, label: { at: 0, name: `e${b.order}_${s.order}` }, to: [to], p: [1] }),
          );
        n.to.push(to);
        n.p.push(chance(b, s));
      }
    if (counters && final)
      nodes
        .get(f.entry)!
        .code.unshift({ op: "inc", w: 8, a: [{ m: { scale: 1, disp: 8 * counters(), sym: "Dough_counters" } }] });
    const through = (n: Node): Node => {
      for (let k = 0; !n.code.length && n.b?.term.t === "jmp" && n.b !== f.entry && k < 99; k++) n = n.to[0];
      return n;
    };
    const live = [...nodes.values(), ...extra].filter(n => through(n) === n);
    for (const n of live) n.to = n.to.map(through);
    const after = new Map<Node, Node>(),
      head = new Map<Node, Node>(live.map(n => [n, n])),
      first = (n: Node): Node => {
        while (head.get(n) !== n) n = head.get(n)!;
        return n;
      };
    const arcs = live
      .flatMap(n =>
        n.b?.term.t === "switch"
          ? []
          : n.to.map((to, i) => ({
              n,
              to,
              w: n.freq * n.p[i] * (n.to.length > 1 && !to.to.length && to.code.length < 7 ? POLICY.leave : 1),
            })),
      )
      .sort((x, y) => y.w - x.w);
    for (const { n, to } of arcs)
      if (!after.has(n) && head.get(to) === to && first(n) !== to && to.b !== f.entry) {
        after.set(n, to);
        head.set(to, n);
      }
    let cost = 0;
    for (const n of live)
      cost +=
        n.freq * (n.code.reduce((c, i) => c + price(i), 0) + +(!!n.cc && !/^[ct]b$/.test(n.code.at(-1)?.op!))) +
        (n.b?.term.t === "switch" || n.to.includes(after.get(n)!) || !n.to.length ? 0 : n.freq * Math.min(...n.p));
    if (!final) return { cost };

    const chains = live
      .filter(n => head.get(n) === n)
      .map(n => {
        const c = [n];
        for (let x; (x = after.get(c.at(-1)!));) c.push(x);
        return c;
      });
    chains.sort(
      (x, y) =>
        +(y[0].b === f.entry) - +(x[0].b === f.entry) ||
        Math.max(...y.map(n => n.freq)) - Math.max(...x.map(n => n.freq)),
    );
    const order = chains.flat();
    // The frame. With JavaScript below, whatever has to outlast an exception is above rbp, which the unwinder leaves by.
    const size = (v: Val) => (v.ty === "v32" ? 32 : v.ty === "v16" ? 16 : 8),
      places: { at: number; size: number; roots: Val[] }[] = [],
      slotAt = new Map<Val, number>();
    const objects = f.frames.map(o => ({ o, size: (o.size + 15) & ~15 })),
      objectAt = new Map<object, number>();
    let top = 0;
    const put = (x: (typeof objects)[0]) => {
      top = (top + 15) & ~15;
      objectAt.set(x.o, top);
      top += x.size;
    };
    if (arm || js) objects.filter(x => x.size <= 16).forEach(put);
    for (const [v] of [...a.slots].sort((x, y) => +(y[0] === a.outer) - +(x[0] === a.outer) || y[1] - x[1])) {
      let p = places.find(p => p.size === size(v) && !p.roots.some(r => a.clash(r, v)));
      if (!p) {
        places.push((p = { at: top, size: size(v), roots: [] }));
        top += p.size;
      }
      p.roots.push(v);
      slotAt.set(v, p.at);
    }
    objects
      .filter(x => !objectAt.has(x.o))
      .sort((x, y) => x.size - y.size)
      .forEach(put);
    const used = SAVED.filter(r => order.some(n => n.code.some(i => i.a.some(o => "r" in o && o.r === r)))),
      header = Math.max(
        0,
        ...all.flatMap(b =>
          b.ins.filter(m => m.op === "jsenter").map(m => m.from!.args.length - 1 + m.from!.aux.padding),
        ),
      );
    const hintsAt = (origin: number, low: number, regs: Held, cells: Held) => {
        const hints = new Map<Block, Hint>();
        for (const n of order)
          if (n.b && n.b.preds.length > 1 && (n.b as Copied).stands) {
            const s = a.entry.get(n.b)!;
            hints.set(n.b, {
              label: n.label,
              low,
              stage: +!!f.frames.length,
              regs: [...regs, ...(s.reg.flatMap((v, r) => (v ? [[T.real(r), v]] : [])) as any)],
              cells: [
                ...cells,
                ...[...s.mem]
                  .filter(v => slotAt.has(a.home(v)))
                  .map((v): Held[0] => [origin + slotAt.get(a.home(v))!, v]),
              ],
            });
          }
        return hints;
      },
      was = (r: number): Held[0] => [r, ["was", r]];
    const casesOf = (n: Node) => {
      const t = n.b!.term as any,
        [lo, hi] = range(t.v),
        succs = n.b!.succs,
        last = t.cases.reduce((m: bigint, c: any) => (c[0] > m ? c[0] : m), 0n),
        end = lo >= 0n && hi < 256n ? hi : last;
      return {
        name: `.Lj${f.symbol}${n.b!.order}`,
        end,
        beyond: end !== hi || lo < 0n ? n.to[succs.indexOf(t.def)].label : undefined,
        targets: Array.from(
          { length: Number(end) + 1 },
          (_, v) => n.to[succs.indexOf(t.cases.find((c: any) => c[0] === BigInt(v))?.[1] ?? t.def)].label,
        ),
      };
    };
    const heads = (n: Node, k: number) =>
      n.b?.loop?.head === n.b && n.freq > 0.2 * Math.max(...order.map(x => x.freq)) && !order[k - 1].to.includes(n);
    if (arm) {
      const { I, R, N, M, SP, FP, LR, T0, T1 } = A,
        kept = used.map(T.real),
        total = ((top + 15) & ~15) + ((8 * kept.length + 15) & ~15),
        start: Label = { at: 0, name: f.symbol },
        code: Inst[] = [{ ...I("label", 0), here: start, align: 64 }],
        tables: Compiled["tables"] = [];
      const enter = [I("push", 8, R(FP), R(LR), M(SP, -16)), I("add", 8, R(FP), R(SP), N(0))],
        leave = I("pop", 8, R(FP), R(LR), M(SP, 16)),
        keep = (op: string) =>
          kept.flatMap((r, k) =>
            k & 1
              ? []
              : [
                  k + 1 < kept.length
                    ? I(`${op}p`, 8, R(r), R(kept[k + 1]), M(FP, -16 - 8 * k))
                    : I(`${op}r`, 8, R(r), M(FP, -16 - 8 * k)),
                ],
          );
      let left = total;
      code.push(...(leaf ? [] : enter));
      for (let k; left > 768; left -= k)
        code.push(...A.offset(SP, SP, -(k = Math.min(left, 3584))), I("ldr", 8, R(A.ZR), M(SP, 0)));
      code.push(...(left ? A.offset(SP, SP, -left) : []), ...keep("st"));
      order.forEach((n, k) => {
        const mine: Inst[] = [];
        let test: Inst | undefined;
        for (const i of n.code) {
          i.a = i.a.map((o: any) =>
            "r" in o
              ? R(T.real(o.r))
              : !o.m
                ? o
                : {
                    m: {
                      ...o.m,
                      index: o.m.index === undefined ? undefined : T.real(o.m.index),
                      ...(o.m.slot || o.m.frame
                        ? { base: SP, disp: o.m.disp + (o.m.slot ? slotAt.get(o.m.slot)! : objectAt.get(o.m.frame)!) }
                        : { base: o.m.base === undefined ? undefined : T.real(o.m.base) }),
                    },
                  },
          );
          if (i.op === "leave")
            mine.push(
              ...keep("ld"),
              ...(leaf
                ? total
                  ? A.offset(SP, SP, total)
                  : []
                : [...(total ? [I("add", 8, R(SP), R(FP), N(0))] : []), leave]),
            );
          else if (i.op === "call" && leaf) mine.push(...enter, i, leave);
          else if (i.op === "cb" || i.op === "tb") test = i;
          else if (i.op === "switch") {
            const c = casesOf(n),
              anchor: Label = { at: 0 };
            if (c.beyond)
              mine.push(I("subs", 8, R(A.ZR), i.a[0], N(c.end)), { ...I("j", 0, { label: c.beyond }), cc: "a" });
            tables.push({ ...c, anchor });
            mine.push(
              I("adrp", 8, R(T0), { sym: c.name, off: 0 }),
              I("add", 8, R(T0), R(T0), { sym: c.name, off: 0 }),
              I("ldrsw", 4, R(T0), { m: { base: T0, index: (i.a[0] as any).r, scale: 4, disp: 0 } }),
              { ...I("adr", 8, R(T1), { label: anchor }), here: anchor },
              I("add", 8, R(T0), R(T0), R(T1)),
              I("br", 8, R(T0)),
            );
          } else mine.push(...A.expand(i, data));
        }
        code.push({ ...I("label", 0), here: n.label, align: heads(n, k) ? 16 : undefined }, ...A.pairs(mine));
        const following = order[k + 1],
          jump = (to: Node) => {
            if (to !== following) code.push(I("jmp", 8, { label: to.label }));
          };
        if (n.b?.term.t === "switch" || !n.to.length) return;
        if (!n.cc || n.to.length === 1) return jump(n.to[0]);
        const i = n.to[0] === following || (n.to[1] !== following && n.p[1] > n.p[0]) ? 1 : 0;
        code.push({
          ...I(test?.op ?? "j", 8, ...(test?.a ?? []), { label: n.to[i].label }),
          cc: i ? negate(n.cc) : n.cc,
        });
        jump(n.to[1 - i]);
      });
      const origin = (leaf ? 0 : -16) - total;
      cost += leaf ? 2 * +!!total : 5 + kept.length;
      return {
        cost,
        out: {
          f,
          code,
          hints: hintsAt(
            origin,
            leaf && left === total ? 1024 : origin + left,
            [
              [31, ["sp", origin]],
              ...(leaf ? [was(29), was(30)] : [[29, ["sp", -16]] as Held[0]]),
              ...[18, ...upTo(29, 19)].filter(r => !kept.includes(r)).map(was),
            ],
            [
              ...(leaf
                ? []
                : ([
                    [-16, ["was", 29]],
                    [-8, ["was", 30]],
                  ] as Held)),
              ...kept.map((r, k): Held[0] => [-32 - 8 * (k & ~1) + 8 * (k & 1), ["was", r]]),
            ],
          ),
          depth: origin,
          top: 0,
          objects: f.frames.map(o => origin + objectAt.get(o)!),
          tables,
          labels: order.map(n => n.label),
          cost,
          start,
        },
      };
    }
    const R = (r: number) => ({ r }),
      M = (base: number, disp: number) => ({ m: { base, scale: 1, disp } }),
      code: Inst[] = [],
      start: Label = { at: 0, name: f.symbol },
      cold: Inst[] = [],
      labels: Label[] = [],
      tables: Compiled["tables"] = [];
    if (!js) return { cost, out: free() };
    /** The slots are right below where it returns to, the most used first, and the objects below them. Up to 128 bytes take nothing. */
    function free(): Compiled {
      const record = !lent && vm.records.has(f.base),
        link = record ? 8 : 0,
        head = record || order.some(n => n.code.some(i => i.op === "push")) ? 8 : 0,
        depth = (((objects.length ? 8 : head) + top + 7) & ~15) + 8,
        slot = (v: Val) => -head - slotAt.get(v)! - size(v),
        object = (o: object) => -8 - objectAt.get(o)! - objects.find(x => x.o === o)!.size;
      const mems = (n: Node) => n.code.flatMap(i => i.a.flatMap((o: any) => (o.m ? [o.m] : []))),
        behind = new Set(order.filter(n => (n.b as Copied)?.owes && n.b!.preds.length > 1)),
        furnished = new Set(order.filter(n => mems(n).some(m => m.frame) || (n.b as Copied)?.owes));
      for (const n of furnished)
        for (const s of n.to) {
          furnished.add(s);
          behind.add(s);
        }
      // What is kept further down has to be under the frame for as long as it is kept.
      const far = (n?: Node) =>
          !!n?.b && [...a.entry.get(n.b)!.mem].some(v => slotAt.has(a.home(v)) && slot(a.home(v)) < -128),
        must = new Set(
          order.filter(
            n =>
              (furnished.has(n) && top > 120) ||
              mems(n).some(m => m.slot && slot(m.slot) < -128) ||
              far(n.b ? n : n.to[0]),
          ),
        );
      const turn = record ? 2.5 : 1,
        deep = cheapest(
          order,
          must,
          n =>
            n.to.map((s, i) => [
              s,
              (n.b?.term.t === "switch" || mbs.get(s.b!)?.inherits ? 1e6 : n.to.length > 1 ? turn + 2 : turn) *
                (n.freq * n.p[i] + 1e-7),
            ]),
          n => 2 * turn * (n.freq + 1e-6) * n.code.filter(i => i.op === "call").length,
          n => turn * ((n === order[0] ? 1 : 0) + (n.code.some(i => i.op === "leave") ? n.freq : 0)),
        );
      let low = 0;
      const down = () => {
        const out: Inst[] = record
          ? [
              { op: "push", w: 8, a: [R(RBP)] },
              { op: "mov", w: 8, a: [R(RBP), R(RSP)] },
            ]
          : [];
        let left = depth - link;
        for (low = -link; left > 3328; left -= 3328, low -= 3328)
          out.push({ op: "sub", w: 8, a: [R(RSP), { imm: 3328n }] }, { op: "test", w: 4, a: [R(RSP), M(RSP, 0)] });
        return left ? [...out, { op: "sub", w: 8, a: [R(RSP), { imm: BigInt(left) }] }] : out;
      };
      const up = (): Inst[] => [
        ...(depth > link ? [{ op: "add", w: 8, a: [R(RSP), { imm: BigInt(depth - link) }] }] : []),
        ...(record ? [{ op: "pop", w: 8, a: [R(RBP)] }] : []),
      ];
      for (const n of [...order])
        n.to.forEach((s, i) => {
          if (deep.has(n) === deep.has(s)) return;
          const how = { op: deep.has(s) ? "down" : "up", w: 0, a: [] };
          if (n.to.length === 1) return void n.code.push(how);
          const e: Node = {
              code: [how],
              freq: n.freq * n.p[i],
              label: { at: 0, name: `f${order.length}` },
              to: [s],
              p: [1],
            },
            k = order.indexOf(s);
          if (deep.has(n)) deep.add(e);
          n.to[i] = e;
          order.splice(order[k - 1] === n ? k : order.length, 0, e);
        });
      // The upper halves of the vector registers are cleared before other code runs.
      const dirty = new Map<Node, boolean>([[order[0], !!mine.dirty]]),
        aim = (i: Inst) => callee((i.a[0] as any)?.sym),
        cleans = (i: Inst, next?: Inst) =>
          i.op === "call" ? !aim(i).dirty : i.op === "leave" && (next!.op === "ret" ? !mine.soils : !aim(next!).dirty),
        soils = (i: Inst) =>
          (i.w === 32 && "r" in i.a[0] && i.op !== "vpmovmskb" && i.op !== "vptest") ||
          (i.op === "call" && !!aim(i).soils);
      for (let changed = true; changed;) {
        changed = false;
        for (const n of order) {
          let d = !!dirty.get(n);
          n.code.forEach((i, k) => (d = soils(i) || (d && !cleans(i, n.code[k + 1]))));
          if (d)
            for (const s of n.to)
              if (!dirty.get(s)) {
                dirty.set(s, true);
                changed = true;
              }
        }
      }
      // What only jumps on to another function is not jumped to.
      const away = (n: Node) =>
          !deep.has(n) &&
          !counters &&
          n.code.length === 2 &&
          n.code[0].op === "leave" &&
          (n.code[1].a[0] as any)?.sym &&
          !(dirty.get(n) && cleans(n.code[0], n.code[1])) &&
          !order.some(p => p.b?.term.t === "switch" && p.to.includes(n))
            ? { ...(n.code[1].a[0] as any) }
            : undefined,
        to = (n: Node) => away(n) ?? { label: n.label },
        left = order.filter((n, k) => !k || !away(n));
      let written = mask(RSP),
        from = 0;
      const early: Label[][] = [];
      /** A jump that is hardly ever taken and has far to go makes a stop behind the code that it leaves, which is the shorter for it. */
      const islands = (next: Inst) => {
        const out: Inst[] = [];
        let size = 0,
          often = 0;
        for (let k = code.length; k-- > from && size < 26; size++) {
          const i = code[k],
            to = i.a[0] as any;
          if (i.op === "j" && i.note === "far") {
            const stop: Label = { at: 0 };
            out.push({ op: "label", w: 0, a: [], here: stop, freq: i.freq, falls: 0 }, { op: "jmp", w: 8, a: [to] });
            i.a = [{ label: stop }];
          }
          if (i.op === "j") delete i.freq;
        }
        from = code.length;
        return [...out, next];
      };
      code.push(
        { op: "label", w: 0, a: [], here: start, align: 64, freq: 1, falls: 0 },
        ...(deep.has(order[0]) ? down() : []),
      );
      left.forEach((n, k) => {
        const above = left[k - 1],
          falls = !k
            ? 1
            : above.b?.term.t !== "switch" && above.to.includes(n)
              ? above.freq * (above.p[above.to.indexOf(n)] ?? 1) + 1e-9
              : 0;
        code.push({ op: "label", w: 0, a: [], here: n.label, freq: n.freq, falls });
        labels.push(n.label);
        if (!falls && k) code.push(...islands(code.pop()!));
        let d = !!dirty.get(n),
          sp = deep.has(n) ? -depth : 0;
        n.code.forEach((i, at) => {
          for (const o of i.a as any[])
            if (o.m?.slot || o.m?.frame)
              o.m = {
                base: RSP,
                index: o.m.index,
                scale: o.m.scale,
                disp: o.m.disp + (o.m.slot ? slot(o.m.slot) : object(o.m.frame)) - sp,
              };
          if (d && !f.old && cleans(i, n.code[at + 1])) {
            code.push({ op: "vzeroupper", w: 0, a: [] });
            written |= VECTORS;
          }
          d = soils(i) || (d && !cleans(i, n.code[at + 1]));
          written |=
            i.writes ??
            (i.op === "jmp"
              ? ~mask(...aim(i).keeps)
              : /^(cmp|test|bt|push|vptest|switch)$/.test(i.op)
                ? 0
                : mask(...i.a.slice(0, i.op === "xchg" ? 2 : 1).flatMap((o: any) => o.r ?? [])));
          if (i.op === "down" || i.op === "up") code.push(...(i.op === "down" ? down() : up()));
          else if (i.op === "leave") code.push(...(sp ? up() : []));
          else if (i.op === "ret" && mine.back) code.push({ op: "jmp", w: 8, a: [M(RSP, 0)] });
          else if (i.op === "call") {
            const back: Label = { at: 0 };
            code.push(
              ...(sp ? [] : down()),
              ...(aim(i).back
                ? [
                    { op: "pushback", w: 8, a: [{ sym: f.symbol, off: 0 }, { label: back }, { label: start }] },
                    { ...i, op: "jmp" },
                    { op: "label", w: 0, a: [], here: back },
                    { op: "add", w: 8, a: [R(RSP), { imm: 8n }] },
                  ]
                : [i]),
              ...(sp ? [] : up()),
            );
          } else if (i.op === "switch") jumpBy(n, i);
          else code.push(i);
        });
        if ((n.b as Copied)?.early) {
          const end: Label = { at: 0 };
          code.push({ op: "label", w: 0, a: [], here: end });
          early.push([n.label, end]);
        }
        ends(n, left[k + 1], to);
      });
      for (const n of order) if (away(n)) written |= ~mask(...aim(n.code[1]).keeps);
      if (f.old)
        for (const i of code)
          if (i.op[0] === "v") {
            i.op = i.op.slice(1);
            if (i.op === "pxor") i.a.length = 2;
          }
      down();
      const spared = upTo(32).filter(r => !((written >> r) & 1) && r !== RBP),
        hints = hintsAt(0, 0, [], []);
      for (const n of order) {
        const h = n.b && hints.get(n.b);
        if (!h) continue;
        if (away(n)) {
          hints.delete(n.b!);
          continue;
        }
        const under = deep.has(n),
          framed = under && record;
        Object.assign(h, {
          low: under ? low : 0,
          stage: +behind.has(n),
          regs: [
            [RSP, ["sp", under ? -depth : 0]],
            ...(lent ? [] : [framed ? [RBP, ["sp", -8]] : was(RBP)]),
            ...spared.filter(r => !h.regs.some(x => x[0] === r)).map(was),
            ...h.regs,
          ],
          cells: [...(framed ? [[-8, ["was", RBP]]] : []), ...h.cells.map(([, v]) => [slot(a.home(v as Val)), v])],
        });
      }
      cost += order.reduce(
        (c, n) =>
          c +
          n.freq *
            turn *
            n.code.filter(
              i =>
                i.op === "down" ||
                i.op === "up" ||
                (i.op === "leave" && deep.has(n)) ||
                (i.op === "call" && !deep.has(n)),
            ).length,
        deep.has(order[0]) ? turn : 0,
      );
      return {
        f,
        code,
        hints,
        depth: 0,
        top: 0,
        objects: f.frames.map(object),
        tables,
        labels,
        cost,
        start,
        early,
        keeps: [...new Set([...mine.keeps, ...spared])],
      };
    }
    function jumpBy(n: Node, i: Inst) {
      const c = casesOf(n);
      if (c.beyond)
        code.push(
          { op: "cmp", w: 8, a: [i.a[0], { imm: c.end }] },
          { op: "j", w: 0, cc: "a", a: [{ label: c.beyond }] },
        );
      tables.push(c);
      code.push({ op: "jmp", w: 8, a: [{ m: { index: (i.a[0] as any).r, scale: 8, disp: 0, sym: c.name } }] });
    }
    function ends(n: Node, following: Node | undefined, aim: (n: Node) => any) {
      const jump = (to: Node) => {
        if (to !== following) code.push({ op: "jmp", w: 8, a: [aim(to)] });
      };
      if (n.b?.term.t === "switch" || !n.to.length) return;
      if (!n.cc || n.to.length === 1) return jump(n.to[0]);
      const i = n.to[0] === following || (n.to[1] !== following && n.p[1] > n.p[0]) ? 1 : 0;
      code.push({
        op: "j",
        w: 0,
        cc: i ? negate(n.cc) : n.cc,
        a: [aim(n.to[i])],
        ...(far.has(`${n.label.name}`) ? { note: "far", freq: n.freq * n.p[i] } : {}),
        from: n.label.name,
        often: n.freq,
        share: n.p[i],
      } as Inst);
      jump(n.to[1 - i]);
    }
    const area = ((top + 8 * used.length + 15) & ~15) - 8 * used.length,
      below = -RECORD + f.reserve + ((8 * header + 15) & ~15),
      enters = header > 0 || all.some(b => b.ins.some(m => m.op === "jsenter"));
    // An offset in the area, as an address and as a distance from the stack pointer at the entry.
    const base = enters ? RBP : RSP,
      shift = enters ? 16 : 0,
      origin = -8 - 8 * used.length - area;
    const sites = all.flatMap(b => b.ins.filter(m => m.op === "jsenter")).length,
      landing = (k: number) => `${f.symbol}.landing${k}`;
    code.push({ op: "label", w: 0, a: [], here: start, align: 64 });
    let sp = -8 - 8 * used.length,
      low = sp;
    const record = enters ? sp - area - 16 : -8;
    code.push(
      { op: "push", w: 8, a: [R(RBP)] },
      { op: "mov", w: 8, a: [R(RBP), R(RSP)] },
      ...used.map(r => ({ op: "push", w: 8, a: [R(r)] })),
    );
    const down = (left: number) => {
      for (; left > 3328; left -= 3328) {
        code.push({ op: "sub", w: 8, a: [R(RSP), { imm: 3328n }] }, { op: "test", w: 4, a: [R(RSP), M(RSP, 0)] });
        low = sp -= 3328;
      }
      if (left) code.push({ op: "sub", w: 8, a: [R(RSP), { imm: BigInt(left) }] });
      sp -= left;
    };
    down(area);
    if (enters)
      (code.push(
        { op: "push", w: 8, a: [{ sym: landing(0), off: 0 }] },
        { op: "push", w: 8, a: [R(RBP)] },
        { op: "mov", w: 8, a: [R(RBP), R(RSP)] },
      ),
        (low = sp -= 16),
        down(below),
        code.push({ op: "mov", w: 8, a: [M(RBP, RECORD + 8), { imm: 0n }] }));
    const dirty = new Map<Node, boolean>(),
      leaves = (i: Inst) => /^(call|jsenter|leave)$/.test(i.op),
      soils = (i: Inst) =>
        (i.w === 32 && "r" in i.a[0] && i.op !== "vpmovmskb" && i.op !== "vptest") ||
        (i.op === "call" && !!callee((i.a[0] as any).sym).soils);
    for (let changed = true; changed;) {
      changed = false;
      for (const n of order) {
        let d = !!dirty.get(n);
        for (const i of n.code) d = soils(i) || (d && !leaves(i));
        if (d)
          for (const s of n.to)
            if (!dirty.get(s)) {
              dirty.set(s, true);
              changed = true;
            }
      }
    }
    let site = 0;
    const hints = hintsAt(
      origin,
      low,
      [[RSP, ["sp", sp]], [RBP, ["sp", record]], ...SAVED.filter(r => !used.includes(r)).map(was)],
      [
        [-8, ["was", RBP]],
        ...used.map((r, k): Held[0] => [-16 - 8 * k, ["was", r]]),
        ...((enters
          ? [
              [record, ["sp", -8]],
              [record + RECORD + 8, ["const", "0"]],
              ...(sites > 1 ? [] : [[record + 8, ["sym", landing(0)]]]),
            ]
          : []) as Held),
      ],
    );
    order.forEach((n, k) => {
      code.push({ op: "label", w: 0, a: [], here: n.label, align: heads(n, k) ? 16 : undefined });
      labels.push(n.label);
      let d = !!dirty.get(n);
      for (const i of n.code) {
        for (const o of i.a as any[])
          if (o.m?.slot || o.m?.frame)
            o.m = {
              base,
              index: o.m.index,
              scale: o.m.scale,
              disp: o.m.disp + (o.m.slot ? slotAt.get(o.m.slot)! : objectAt.get(o.m.frame)!) + shift,
            };
        if (leaves(i) && d) code.push({ op: "vzeroupper", w: 0, a: [] });
        d = soils(i) || (d && !leaves(i));
        if (i.op === "leave")
          code.push(
            { op: "lea", w: 8, a: [R(RSP), enters ? M(RBP, 16 + area) : M(RBP, -8 * used.length)] },
            ...used.toReversed().map(r => ({ op: "pop", w: 8, a: [R(r)] })),
            { op: "pop", w: 8, a: [R(RBP)] },
          );
        else if (i.op === "jsenter") {
          const back: Label = { at: 0 },
            pad: Label = { at: 0, name: landing(site) };
          if (sites > 1) code.push({ op: "mov", w: 8, a: [M(RBP, 8), { sym: pad.name!, off: 0 }] });
          code.push(
            { ...i, op: "call" },
            { op: "label", w: 0, a: [], here: back },
            { op: "lea", w: 8, a: [R(RSP), M(RBP, -below)] },
          );
          cold.push(
            { op: "label", w: 0, a: [], here: pad },
            { op: "lea", w: 8, a: [R(RBP), M(RSP, -16)] },
            { op: "jmp", w: 8, a: [{ label: back }] },
          );
          labels.push(pad);
          site++;
        } else if (i.op === "switch") jumpBy(n, i);
        else code.push(i);
      }
      ends(n, order[k + 1], n => ({ label: n.label }));
    });
    code.push(...cold);
    if (f.old)
      for (const i of code)
        if (i.op[0] === "v") {
          i.op = i.op.slice(1);
          if (i.op === "pxor") i.a.length = 2;
        }
    cost += 5 + 2 * used.length;
    return {
      cost,
      out: {
        f,
        code,
        hints,
        depth: sp,
        top: record,
        objects: f.frames.map(o => origin + objectAt.get(o)!),
        tables,
        labels,
        cost,
        start,
      },
    };
  };

  if (routed) {
    chosen = route(f, mbs, chance, T, pool, m => vm.records.has(f.base) && !vm.closed.has(m.from!.aux.symbol));
    const byte = vm.price! / 20,
      made = () => {
        const c = build(undefined!, true).out!;
        for (const i of c.code) if (i.op === "j") delete i.freq;
        return { c: Object.assign(c, { byte }), ...assemble(c.code, 0, byte) };
      };
    let best = made();
    for (const i of (best.c.code as any[])
      .filter(i => i.op === "j" && (best.near.has(i) || i.a[0].sym) && i.share < 0.03 && i.often > 30 * byte)
      .sort((x, y) => y.often - x.often)
      .slice(0, 12)) {
      far.add(i.from);
      const other = made();
      if (other.crossing + i.often * i.share * 2 < best.crossing - 1e-9) best = other;
      else far.delete(i.from);
    }
    return best.c;
  }
  // Hill climbing over which values stay out of which registers.
  let best: Genes = { avoid: new Map(), seed: 0, early: 0, eager: 0, homes: new Map() },
    cost = build(best, false).cost,
    s = 12345;
  const consider = (genes: Genes) => {
    let c = Infinity;
    try {
      c = build(genes, false).cost;
    } catch {}
    if (c < cost - 1e-6) {
      best = genes;
      cost = c;
    }
  };
  const first = () => {
    if (!T.kept.length || counters) return;
    const from = best;
    if (all.some(b => b.ins.some(m => m.op === "call")))
      for (const eager of [0, 350, 1000, 1e5]) for (const early of [0, 5]) consider({ ...from, early, eager });
    for (const early of [0, 1, 2, 3, 4, 5]) consider({ ...best, early });
  };
  first();
  // The outermost loops that do go round.
  const turns = (l: Loop) =>
    freq.get(l.head)! > 0.02 &&
    l.backs.reduce((n, b) => n + freq.get(b)! * chance(b, l.head), 0) > 0.3 * freq.get(l.head)!;
  if (!counters)
    for (const l of f.loops.filter(l => {
      for (let o = l.outer; o; o = o.outer) if (turns(o)) return false;
      return turns(l);
    })) {
      const before = best.homes,
        seen = new Set<string>();
      for (const hot of [0.01, 0.05, 0.15, 0.4, 0.9])
        for (const slack of [0, 1, 2, 3]) {
          const home = homes(
              l.blocks,
              l.head,
              mbs,
              T,
              info,
              hot,
              slack,
              [...l.blocks].reduce(
                (n, b) => n + b.preds.reduce((k, p) => k + (l.blocks.has(p) ? 0 : freq.get(p)! * chance(p, b)), 0),
                0,
              ),
            ),
            key = [...home].map(([v, r]) => `${v.id} ${r}`).join();
          if (seen.has(key)) continue;
          seen.add(key);
          consider({ ...best, homes: new Map([...before, ...[...l.blocks].map(b => [b, home] as const)]) });
        }
    }
  if (best.homes.size) first();
  const random = (n: number) => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 8) % n;
  const long = [
    ...new Set(
      all
        .filter(b => b.freq > 0.02)
        .flatMap(b => [...info.liveIn.get(b.b)!.keys()])
        .filter(v => !isVector(v))
        .map(info.root),
    ),
  ];
  for (let k = 0; k < tries && long.length; k++) {
    const genes: Genes = { ...best, avoid: new Map(best.avoid), seed: random(4) ? best.seed : random(1 << 20) };
    for (let n = 1 + random(2); n--;) {
      const v = long[random(long.length)].id,
        how = random(4);
      genes.avoid.set(
        v,
        how === 0
          ? 0
          : how === 1
            ? mask(...SAVED)
            : how === 2
              ? ~(1 << random(T.vectors))
              : (genes.avoid.get(v) ?? 0) ^ (1 << random(T.vectors)),
      );
    }
    let c = Infinity;
    try {
      c = build(genes, false).cost;
    } catch {}
    if (c <= cost) {
      best = genes;
      cost = c;
    }
  }
  return build(best, true).out!;
}

/** Parts the nodes in two, with `must` among those that are returned. To part two that are joined costs, and so may to be out or in. The cheapest cut is as much as flows. */
function cheapest<N>(
  nodes: N[],
  must: Set<N>,
  joined: (n: N) => [N, number][],
  out: (n: N) => number,
  within: (n: N) => number,
) {
  const at = new Map(nodes.map((n, i) => [n, i + 2])),
    room: Map<number, number>[] = Array.from({ length: nodes.length + 2 }, () => new Map()),
    link = (x: number, y: number, c: number) => {
      room[x].set(y, (room[x].get(y) ?? 0) + c);
      room[y].set(x, room[y].get(x) ?? 0);
    };
  for (const n of nodes) {
    const i = at.get(n)!;
    link(0, i, within(n));
    link(i, 1, must.has(n) ? 1e12 : out(n));
    for (const [s, c] of joined(n)) {
      link(i, at.get(s)!, c);
      link(at.get(s)!, i, c);
    }
  }
  for (;;) {
    const from = new Map([[0, 0]]);
    for (const x of from.keys()) for (const [y, c] of room[x]) if (c > 1e-12 && !from.has(y)) from.set(y, x);
    if (!from.has(1)) return new Set(nodes.filter(n => !from.has(at.get(n)!)));
    let most = Infinity;
    for (let y = 1; y; y = from.get(y)!) most = Math.min(most, room[from.get(y)!].get(y)!);
    for (let y = 1; y; y = from.get(y)!) {
      const x = from.get(y)!;
      room[x].set(y, room[x].get(y)! - most);
      room[y].set(x, room[y].get(x)! + most);
    }
  }
}

// Going on where another piece of the stack has been left. A context is rsp, rip, rbx, rbp and r12 to r15.
const reg = (r: number) => ({ r }),
  word = (base: number, k: number) => ({ m: { base, scale: 1, disp: 8 * k } }),
  KEPT = [3, 5, 12, 13, 14, 15],
  mov = (a: any, b: any): Inst => ({ op: "mov", w: 8, a: [a, b] });
const resume = [
  mov(reg(4), word(6, 0)),
  ...KEPT.map((r, i) => mov(reg(r), word(6, 2 + i))),
  { op: "jmp", w: 8, a: [word(6, 1)] },
] as Inst[];
export const INTRINSICS: Record<string, Inst[]> = {
  Dough_swap: [
    { op: "pop", w: 8, a: [reg(0)] },
    mov(word(7, 0), reg(4)),
    mov(word(7, 1), reg(0)),
    ...KEPT.map((r, i) => mov(word(7, 2 + i), reg(r))),
    mov(reg(0), reg(2)),
    ...resume,
  ],
  Dough_begin: [
    mov(reg(7), reg(3)),
    mov(reg(6), reg(12)),
    { op: "call", w: 8, a: [reg(13)] },
    mov(reg(6), reg(14)),
    ...resume,
  ],
  Dough_trap: [{ op: "ud2", w: 0, a: [] }],
  Dough_publish: [
    { op: "xor", w: 4, a: [reg(0), reg(0)] },
    { op: "cmpxchg", w: 8, a: [word(7, 0), reg(6)] },
    { op: "ret", w: 8, a: [] },
  ],
};

// What the processor can do is asked when it has been worth asking: 0 is not yet, 1 is little, 2 is all that the newer code takes. The byte behind counts the calls until then.
const CPU = (disp: number) => ({ m: { scale: 1, disp, sym: "Dough_cpu" } }),
  I = (op: string, w: number, ...a: any[]): Inst => ({ op, w, a }),
  N = (n: number) => ({ imm: BigInt(n) }),
  little: Label = { at: 0 };
const ask = (leaf: number, r: number, wanted: number, op = "cpuid") => [
  I("mov", 4, reg(0), N(leaf)),
  I("xor", 4, reg(1), reg(1)),
  I(op, 0),
  I("not", 4, reg(r)),
  I("test", 4, reg(r), N(wanted)),
  { ...I("j", 0, { label: little }), cc: "ne" },
];
INTRINSICS.Dough_choose = [
  ...[3, 1, 2, 6].map(r => I("push", 8, reg(r))),
  I("mov", 4, reg(6), N(1)),
  I("xor", 4, reg(0), reg(0)),
  I("cpuid", 0),
  I("cmp", 4, reg(0), N(7)),
  { ...I("j", 0, { label: little }), cc: "b" },
  ...ask(1, 1, 0x18400000 /* AVX, OSXSAVE, MOVBE */),
  ...ask(0, 0, 6 /* the system keeps the wide registers */, "xgetbv"),
  ...ask(7, 3, 0x128 /* BMI2, AVX2, BMI1 */),
  ...ask(0x80000001, 1, 0x20 /* LZCNT */),
  I("mov", 4, reg(6), N(2)),
  { ...I("label", 0), here: little },
  I("mov", 1, CPU(0), reg(6)),
  ...[6, 2, 1, 3].map(r => I("pop", 8, reg(r))),
  I("ret", 8),
];
/** The way in for whoever does not know which of the two to take. It leads straight into the newer. */
export function guard(c: Compiled) {
  const other: Label = { at: 0 },
    old = { sym: `${c.f.base}.old`, off: 0 },
    j = (cc: string, to: object) => ({ ...I("j", 0, to), cc });
  c.door = [{ at: 0 }, other];
  c.code[0].align = undefined;
  const { freq } = c.code[0];
  delete c.code[0].freq;
  c.code.unshift(
    { ...I("label", 0), here: c.door[0], align: 64, freq, falls: 0 },
    I("cmp", 1, CPU(0), N(2)),
    j("ne", { label: other }),
  );
  c.code.push(
    { ...I("label", 0), here: other, align: 64 },
    I("cmp", 1, CPU(0), N(1)),
    j("e", old),
    I("inc", 1, CPU(1)),
    j("ne", old),
    I("call", 8, { sym: "Dough_choose", off: 0 }),
    I("jmp", 8, old),
  );
}

export function link(all: Compiled[], data: Map<string, Data>, named: boolean, open = (_: string) => true) {
  const text: number[] = [],
    relocs: Reloc[] = [],
    syms: import("./elf.ts").Sym[] = [],
    rodata: number[] = [],
    dataRelocs: Reloc[] = [];
  const arm = all[0].f.arm,
    assembled = arm ? A.assemble : assemble;
  const pieces: import("./elf.ts").Piece[] = [];
  for (const c of all) {
    const r = assembled(c.code, text.length, c.byte);
    for (const x of r.bytes) text.push(x);
    relocs.push(...r.relocs);
    syms.push({
      name: c.f.symbol,
      section: 1,
      at: c.start.at,
      size: text.length - c.start.at,
      global: open(c.f.symbol),
    });
    pieces.push({ name: c.f.symbol, from: c.door?.[0].at ?? c.start.at, to: text.length });
    if (c.door)
      syms.push({
        name: c.f.base,
        section: 1,
        at: c.door[0].at,
        size: c.start.at - c.door[0].at,
        global: open(c.f.base),
      });
    for (const l of c.labels)
      if (l.name!.includes(".landing") || named)
        syms.push({
          name: l.name!.includes(".") ? l.name! : `${c.f.symbol}.${l.name}`,
          section: 1,
          at: l.at,
          size: 0,
          global: false,
        });
  }
  const end = text.length;
  for (const [name, code] of Object.entries(arm ? A.INTRINSICS : INTRINSICS))
    if (relocs.some(r => r.sym === (/publish|choose/.test(name) ? name : "Dough_swap"))) {
      while (!arm && text.length % 16) text.push(0x90);
      const r = assembled(code, text.length);
      syms.push({ name, section: 1, at: text.length, size: r.bytes.length, global: open(name) });
      pieces.push({ name, from: text.length, to: text.length + r.bytes.length });
      text.push(...r.bytes);
      relocs.push(...r.relocs);
    }
  syms.push({ name: "Dough_cpu", section: 8, at: 0, size: 2, global: true });
  const used = new Set(relocs.map(r => r.sym)),
    place = (name: string, bytes: ArrayLike<number>, align: number) => {
      while (rodata.length % align) rodata.push(0);
      syms.push({ name, section: 2, at: rodata.length, size: bytes.length, global: false });
      for (let i = 0; i < bytes.length; i++) rodata.push(bytes[i]);
    };
  for (const d of [...data.values()]
    .filter(d => used.has(d.name))
    .sort((x, y) => x.bytes.length - y.bytes.length || (x.name < y.name ? -1 : 1)))
    place(d.name, d.bytes, d.align);
  for (const c of all)
    for (const t of c.tables)
      if (t.anchor) place(t.name, new Uint8Array(Int32Array.from(t.targets, l => l.at - t.anchor!.at).buffer), 4);
      else {
        place(t.name, new Uint8Array(8 * t.targets.length), 8);
        t.targets.forEach((l, i) =>
          dataRelocs.push({ at: syms.at(-1)!.at + 8 * i, type: 1, sym: ".Ltext", addend: l.at }),
        );
      }
  return { text, rodata, syms, relocs, dataRelocs, end, pieces };
}
