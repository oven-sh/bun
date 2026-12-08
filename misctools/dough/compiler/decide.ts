// Where one small number decides among many ways, it is asked what is cheapest to ask. Nothing here is trusted.
// A jump through a table that has been seen to go to several places takes the processor four cycles more, unless it goes where it mostly goes.
import { bits, Block, type Data, type Func, range, unsigned, Val } from "./ir.ts";
import { type Copied, survey } from "./shape.ts";

export type Asking = { test: number; taken: number; table: number; other: number; price: number };
type Way = { to: Block; from: Block; values: number[]; w: number };
type Plan = { cost: number; make: (b: Copied) => void };
const TEST = /^(eq|ne|lt|le|ltu|leu|inset|within|bit)$/;

export function decide(
  g: Func,
  data: Map<string, Data>,
  { freq, chance }: { freq: Map<Block, number>; chance: (from: Block, to: Block) => number },
  P: Asking,
) {
  const uses = new Map<Val, number>(),
    gone = new Set<Block>(),
    use = (v: Val) => uses.set(v, (uses.get(v) ?? 0) + 1);
  for (const b of g.blocks) {
    for (const v of [...b.phis, ...b.ins]) v.args.forEach(use);
    if (b.term.t === "br") use(b.term.c);
    for (const v of (b as Copied).stands?.state.values() ?? []) use(v);
  }
  /** What a test asks about, and what it says of a number. */
  const about = (c: Val): [Val, (k: number) => boolean] | undefined => {
    const [x, y] = c.args,
      by = (
        {
          eq: (a, b) => a === b,
          ne: (a, b) => a !== b,
          lt: (a, b) => a < b,
          le: (a, b) => a <= b,
          ltu: (a, b) => unsigned(a) < unsigned(b),
          leu: (a, b) => unsigned(a) <= unsigned(b),
        } as Record<string, (a: bigint, b: bigint) => boolean>
      )[c.op];
    if (c.op === "inset") return [x, k => !!c.aux.set[k]];
    if (c.op === "within") return [x, k => k >= c.aux.lo && k <= c.aux.hi];
    if (c.op === "bit") return x.isConst ? [y, k => !!((unsigned(x.imm) >> BigInt(k & 31)) & 1n)] : undefined;
    return !by || x.isConst === y.isConst
      ? undefined
      : y.isConst
        ? [x, k => by(BigInt(k), y.imm)]
        : [y, k => by(x.imm, BigInt(k))];
  };
  for (const root of [...g.blocks] as Copied[]) {
    const t = root.term,
      x = gone.has(root)
        ? undefined
        : t.t === "switch"
          ? t.v
          : t.t === "br" && TEST.test(t.c.op)
            ? about(t.c)?.[0]
            : undefined,
      [lo, hi] = x ? range(x) : [-1n, 0n];
    if (!x || lo < 0n || hi > 255n || x.ty[0] === "v" || x.op === "and") continue;
    const ways: Way[] = [],
      inner: Block[] = [];
    let before = 0;
    const walk = (b: Block, values: number[], w: number) => {
      const t = b.term as any,
        test = t.t === "br" && about(t.c),
        next = b.succs.map(
          s =>
            [
              s,
              values.filter(
                k =>
                  (test ? (test[1](k) ? t.a : t.b) : (t.cases.find((c: any) => c[0] === BigInt(k))?.[1] ?? t.def)) ===
                  s,
              ),
              w * chance(b, s),
            ] as const,
        ),
        most = Math.max(...next.map(n => n[2]));
      before += test ? w * P.test + (w - most) * P.taken : w * P.table + (w - most) * P.other;
      for (const [s, some, share] of next) {
        const u = s.term,
          goesOn =
            s.preds.length === 1 &&
            !s.loop?.backs.includes(b) &&
            inner.length < 40 &&
            (u.t === "switch"
              ? u.v === x && !s.ins.length
              : u.t === "br" &&
                u.a !== u.b &&
                TEST.test(u.c.op) &&
                about(u.c)?.[0] === x &&
                s.ins.every(v => v === u.c) &&
                uses.get(u.c) === 1);
        if (goesOn) {
          inner.push(s);
          walk(s, some, share);
          continue;
        }
        const same = ways.find(
          o => o.to === s && s.phis.every(p => p.args[s.preds.indexOf(b)] === p.args[s.preds.indexOf(o.from)]),
        );
        if (same) {
          same.values.push(...some);
          same.w += share;
          (same as any).also = [...((same as any).also ?? []), b];
        } else ways.push({ to: s, from: b, values: some, w: share });
      }
    };
    const all = Array.from({ length: Number(hi - lo) + 1 }, (_, i) => Number(lo) + i).filter(
      k => !(BigInt(k) & bits(x)[0]),
    );
    walk(root, all, 1);
    if (
      (t.t === "br" && !inner.length) ||
      new Set(ways.map(w => w.to)).size < ways.length ||
      ways.some(w => !w.values.length)
    )
      continue;

    const K = (k: number) => Object.assign(new Val("const", "int", [], x.pos), { imm: BigInt(k), block: g.entry }),
      memo = new Map<string, Plan>(),
      size = P.price / (freq.get(root)! + 1e-12),
      made: Copied[] = [],
      arrived = new Map<Way, Block[]>(ways.map(w => [w, []]));
    const weight = (some: Way[]) => some.reduce((n, w) => n + w.w, 0),
      into = (some: Way[], from: Copied): Block => {
        if (some.length === 1) {
          arrived.get(some[0])!.push(from);
          return some[0].to;
        }
        const b: Copied = Object.assign(new Block(), {
          name: `${root.name}?${made.length}`,
          tag: `?${made.length}`,
          starts: root.origin,
          origin: root.origin,
          cold: root.cold,
          pos: root.pos,
          preds: [from],
        });
        made.push(b);
        best(some).make(b);
        return b;
      };
    /** What tells these from those, and what that takes more than a comparison. */
    const apart = (yes: Way[], no: Way[]): [number, () => Val] => {
      const a = yes.flatMap(w => w.values),
        b = no.flatMap(w => w.values),
        [low, high] = [Math.min(...a), Math.max(...a)],
        op = (name: string, args: Val[], aux?: object) => () =>
          Object.assign(new Val(name, "bool", args, x.pos), { aux });
      if (a.length === 1) return [0, op("eq", [x, K(low)])];
      if (b.length === 1) return [0, op("ne", [x, K(b[0])])];
      if (b.every(k => k > high)) return [0, op("leu", [x, K(high)])];
      if (b.every(k => k < low)) return [0, op("leu", [K(low), x])];
      if (b.every(k => k < low || k > high)) return [1, op("within", [x], { lo: BigInt(low), hi: BigInt(high) })];
      return [
        0.6 + 8 * size,
        () => {
          const set = new Uint8Array(Number(hi) + 1);
          a.forEach(k => (set[k] = 1));
          const table = `.Ls${Bun.hash(set).toString(36)}`;
          data.set(table, { name: table, align: 16, bytes: set });
          return op("inset", [x], { set, table })();
        },
      ];
    };
    const best = (some: Way[]): Plan => {
      const key = some.map(w => ways.indexOf(w)).join(),
        w = weight(some),
        hot = some.toSorted((p, q) => q.w - p.w);
      if (memo.has(key)) return memo.get(key)!;
      const cost = (s: Way[]) => (s.length > 1 ? best(s).cost : 0),
        parted = (yes: Way[]): Plan => {
          const no = some.filter(o => !yes.includes(o)),
            [more, test] = apart(yes, no),
            [p, q] = [weight(yes), weight(no)];
          return {
            cost:
              w * ((Math.min(p, q) < 1e-3 * w ? 1 : P.test) + more) +
              Math.min(p, q) * P.taken +
              2 * size +
              cost(yes) +
              cost(no),
            make(b) {
              const c = Object.assign(test(), { block: b });
              b.ins.push(c);
              b.odds = [p + 1e-9, q + 1e-9];
              b.term = { t: "br", c, a: into(yes, b), b: into(no, b), pos: x.pos };
            },
          };
        };
      const plans: Plan[] = [];
      if (some.length > 3) {
        const last = some.reduce((p, q) => (q.values.length > p.values.length ? q : p));
        plans.push({
          cost: w * P.table + (w - hot[0].w) * P.other + size * (2 + Number(hi) / 2),
          make(b) {
            b.odds = [...some.filter(o => o !== last), last].map(o => o.w + 1e-9);
            b.term = {
              t: "switch",
              v: x,
              cases: some
                .filter(o => o !== last)
                .flatMap(o => {
                  const to = into([o], b);
                  return o.values.map((k): [bigint, Block] => [BigInt(k), to]);
                }),
              def: into([last], b),
            };
          },
        });
      }
      if (some.length < 4 || (memo.size < 3000 && w * P.table > size)) {
        plans.push(...hot.slice(0, some.length > 2 ? 2 : 1).map(o => parted([o])));
        if (some.length > 3) {
          plans.push(parted(hot.slice(0, 2)));
          const by = some.toSorted((p, q) => p.values[0] - q.values[0]);
          let k = 1;
          for (let n = by[0].w; k < by.length - 1 && n + by[k].w / 2 < w / 2;) n += by[k++].w;
          plans.push(parted(some.filter(o => by.indexOf(o) < k)));
        }
      }
      return memo
        .set(
          key,
          plans.reduce((p, q) => (q.cost < p.cost ? q : p)),
        )
        .get(key)!;
    };
    if (
      ways.length < 2 ||
      best(ways).cost > before + size * (2 * inner.length + (t.t === "switch" ? 2 + Number(hi) / 2 : 2)) - 1e-6
    )
      continue;
    if (t.t === "br" && uses.get(t.c) === 1 && root.ins.includes(t.c)) root.ins.splice(root.ins.indexOf(t.c), 1);
    best(ways).make(root);
    for (const [w, [first, ...more]] of arrived) {
      const s = w.to;
      for (const b of (w as any).also ?? []) {
        const k = s.preds.indexOf(b) === s.preds.indexOf(w.from) ? s.preds.lastIndexOf(b) : s.preds.indexOf(b);
        s.preds.splice(k, 1);
        s.phis.forEach(p => p.args.splice(k, 1));
      }
      const k = s.preds.indexOf(w.from);
      s.preds[k] = first;
      for (const b of more) {
        s.preds.push(b);
        s.phis.forEach(p => p.args.push(p.args[k]));
      }
    }
    inner.forEach(b => gone.add(b));
  }
  survey(g);
}
