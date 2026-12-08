// Where a value is computed: where that happens least often, and in several places if that is less than in one. Nothing here is trusted.
import { Block, dominates, find, type Func, termUses, Val } from "./ir.ts";
import { changes } from "./meaning.ts";
import { type Chosen, claimsAt, type Copied, survey } from "./shape.ts";

const STAYS = /^(phi|param|call|sys|jsenter|v?store|keep|same|const|sym|frame|vconst|vzero|sp|reserve)$/,
  TEST = /^(eq|ne|lt|le|ltu|leu|inset|within|bit)$/;
export function place(
  g: Func,
  { freq, chance }: { freq: Map<Block, number>; chance: (from: Block, to: Block) => number },
  lift: number,
  plain = false,
) {
  // What is only wanted on one way out of a block can be made on that way.
  const between: Block[] = [];
  for (const b of g.blocks)
    if (b.succs.length > 1)
      for (const s of b.succs)
        if (s.phis.length) {
          const e = Object.assign(new Block(), s as Copied, {
            id: new Block().id,
            name: `${(b as Copied).name}|${(s as Copied).name}`,
            last: undefined,
            stands: undefined,
            loads: undefined,
            owes: undefined,
            phis: [],
            ins: [],
            preds: [b],
            term: { t: "jmp", to: s },
          });
          freq.set(e, freq.get(b)! * chance(b, s));
          redirect(b, s, e);
          s.preds[s.preds.indexOf(b)] = e;
          between.push(e);
        }
  survey(g);
  type Use = { at: Block; by?: Val; set: (v: Val) => void };
  const uses = new Map<Val, Use[]>(),
    note = (v: Val, u: Use) => (uses.get(v) ?? uses.set(v, []).get(v)!).push(u),
    kids = new Map<Block, Block[]>(g.blocks.map(b => [b, []]));
  const noteArgs = (v: Val) => v.args.forEach((a, i) => note(a, { at: v.block, by: v, set: x => (v.args[i] = x) }));
  for (const b of g.blocks) {
    if (b.idom) kids.get(b.idom)!.push(b);
    for (const p of b.phis) p.args.forEach((a, i) => note(a, { at: b.preds[i], set: x => (p.args[i] = x) }));
    const t: any = b.term;
    for (const k of ["c", "v", "more"]) if (t[k]) note(t[k], { at: b, set: x => (t[k] = x) });
    t.args?.forEach((a: Val, i: number) => note(a, { at: b, set: x => (t.args[i] = x) }));
  }
  const names = new Map<Block, ReturnType<typeof claimsAt>>(),
    nameable = (b: Copied, v: Val) => {
      try {
        (names.get(b) ?? names.set(b, claimsAt(b, false)).get(b)!).claim(v);
        return true;
      } catch {
        return false;
      }
    };
  /** How far what `v` has read stays in memory: up to which instruction of which block. */
  const stays = (v: Chosen) => {
    const kills = (x: Val) =>
        /^(call|sys|jsenter)$/.test(x.op) ||
        (/store/.test(x.op) && changes(x, v)) ||
        (x !== v && x.aux?.shared && !(v.aux.fixed && v.aux.frozen)),
      upTo = (b: Block, from: number) => {
        const k = b.ins.findIndex((x, i) => i >= from && kills(x));
        return k < 0 ? Infinity : k;
      };
    const out = new Map<Block, number>(
      g.blocks.filter(b => b !== v.block && dominates(v.block, b)).map(b => [b, upTo(b, 0)]),
    );
    for (const b of out.keys() as Iterable<Copied>)
      if (
        b.preds.length > 1 &&
        b.stands &&
        (plain || v.aux.fleeting || find(b.stands!.state.get(v.of!) ?? v.args[0]) !== v || !nameable(b, v.args[0]))
      )
        out.delete(b);
    out.set(v.block, upTo(v.block, v.block.ins.indexOf(v)));
    for (let changed = true; changed;) {
      changed = false;
      for (const b of out.keys())
        if (b !== v.block && !b.preds.every(p => out.get(p) === Infinity)) {
          out.delete(b);
          changed = true;
        }
    }
    return out;
  };
  for (const b of g.blocks.toReversed())
    for (const v of b.ins.toReversed() as Chosen[]) {
      const mine = uses.get(v) ?? [];
      if (STAYS.test(v.op) || !mine.length || v.aux?.shared) {
        noteArgs(v);
        continue;
      }
      const reads = /load/.test(v.op),
        valid = reads ? stays(v) : undefined,
        where = new Set(mine.map(u => u.at)),
        below = new Map<Block, boolean>();
      const first = (x: Block) =>
        Math.min(x.ins.length, ...mine.filter(u => u.at === x && u.by).map(u => x.ins.indexOf(u.by!)));
      const has = (x: Block): boolean => below.get(x) ?? below.set(x, where.has(x) || kids.get(x)!.some(has)).get(x)!;
      const addressOnly =
          /^addw?$/.test(v.op) &&
          mine.every(u => /load|store/.test(u.by?.op!) && u.by!.args[0] === v && u.by!.args[1] !== v),
        free = TEST.test(v.op) || addressOnly;
      // The cheapest way to have it for all that is below `x`.
      const best = (x: Block): [number, Block[]] => {
        const can = !valid || (valid.get(x) ?? -1) >= first(x),
          here: [number, Block[]] = [can ? freq.get(x)! : Infinity, [x]];
        if (where.has(x) && !free) return here;
        const parts = kids.get(x)!.filter(has).map(best),
          sum = parts.reduce((n, p) => n + p[0], 0),
          all = parts.flatMap(p => p[1]);
        if (free) return [0, where.has(x) ? [x, ...all] : all];
        // What may have changed is read once on a way.
        return sum <= here[0] * (all.length > 1 ? 0.8 : 1.0001) &&
          all.length <= 4 &&
          !(all.length > 1 && v.aux?.fleeting)
          ? [sum, all]
          : here;
      };
      let [cost, homes] = best(b);
      if (cost === Infinity) homes = [b];
      // Out of a loop that goes round.
      if (!reads && !free)
        for (
          let x = b.idom;
          x && v.args.every(a => a.isConst || dominates(a.block, x!)) && !(v.op === "inset");
          x = x.idom
        )
          if (x.depth < b.depth && freq.get(x)! * lift < cost) {
            cost = freq.get(x)! * lift;
            homes = [x];
          }
      if (homes.length === 1 && homes[0] === b) {
        noteArgs(v);
        continue;
      }
      b.ins.splice(b.ins.indexOf(v), 1);
      for (const h of homes) {
        const c: Chosen = Object.assign(new Val(v.op, v.ty, [...v.args], v.pos), {
            imm: v.imm,
            aux: v.aux,
            block: h,
            of: v.of,
            root: v.root ?? v,
          }),
          at = Math.min(first(h), valid?.get(h) ?? Infinity);
        h.ins.splice(at, 0, c);
        noteArgs(c);
        for (const u of mine) if (free ? u.at === h : dominates(h, u.at)) u.set(c);
        // What is read behind a join has to be said to be still there.
        if (reads) {
          const seen = new Set<Block>([h]);
          for (const x of seen as Set<Copied>)
            if (x !== b) {
              if (x.preds.length > 1 && x.stands) (x.loads ??= new Set()).add(v.of!.id);
              x.preds.forEach(p => seen.add(p));
            }
        }
      }
    }
  for (const e of between)
    if (!e.ins.length) {
      const [s] = e.succs,
        [b] = e.preds;
      redirect(b, e, s);
      s.preds[s.preds.indexOf(e)] = b;
    }
  survey(g);
}
function redirect(b: Block, from: Block, to: Block) {
  const t: any = (b.term = { ...b.term });
  for (const k of ["a", "b", "def"]) if (t[k] === from) t[k] = to;
  t.cases &&= t.cases.map((c: any) => [c[0], c[1] === from ? to : c[1]]);
}

/** The order within a block: what is wanted next, when it is wanted, and before that whatever sets a register free. */
export function arrange(g: Func, freq: Map<Block, number>) {
  const effect = (v: Val) => /^(call|sys|jsenter|v?store|keep)$/.test(v.op) || !!v.aux?.shared,
    tested = (b: Block) => (b.term.t === "br" && b.term.c.block === b && TEST.test(b.term.c.op) ? b.term.c : undefined);
  // What is computed behind a test and would have answered it is computed in its place.
  for (const b of g.blocks) {
    const c = tested(b),
      [x, y] = c?.args ?? [];
    if (!c || g.old || !/^(eq|ne|lt|le|ltu|leu)$/.test(c.op)) continue;
    const answers = (v: Val) =>
      y.isConst
        ? !y.imm && /eq|ne/.test(c.op) && /^c[tl]z$/.test(v.op) && v.args[0] === x
        : /^subw?$/.test(v.op) && v.args.includes(x) && v.args.includes(y) && !x.isConst;
    for (const s of b.succs) {
      const v = s.preds.length === 1 && freq.get(s)! > 0.6 * freq.get(b)! && s.ins.find(answers);
      if (v) {
        s.ins.splice(s.ins.indexOf(v), 1);
        v.block = b;
        b.ins.splice(b.ins.indexOf(c), 0, v);
        (c as any).by = v;
        break;
      }
    }
  }
  const liveIn = new Map<Block, Set<Val>>(g.blocks.map(b => [b, new Set()])),
    liveOut = new Map<Block, Set<Val>>();
  for (let changed = true; changed;) {
    changed = false;
    for (const b of g.blocks.toReversed()) {
      const now = new Set<Val>();
      for (const s of b.succs) {
        const k = s.preds.indexOf(b);
        for (const v of liveIn.get(s)!) now.add(s.phis.includes(v) ? v.args[k] : v);
      }
      liveOut.set(b, new Set(now));
      termUses(b.term).forEach(v => now.add(v));
      for (const v of b.ins.toReversed()) {
        now.delete(v);
        v.args.forEach(a => now.add(a));
      }
      if (now.size !== liveIn.get(b)!.size) {
        liveIn.set(b, now);
        changed = true;
      }
    }
  }
  for (const b of g.blocks) {
    const left = new Set(b.ins),
      out: Val[] = [],
      users = new Map<Val, Val[]>(),
      needs = new Map<Val, number>(),
      later = new Set([...liveOut.get(b)!, ...termUses(b.term)]),
      at = new Map(b.ins.map((v, i) => [v, i])),
      c = tested(b);
    for (const v of b.ins) {
      for (const a of new Set(v.args)) (users.get(a) ?? users.set(a, []).get(a)!).push(v);
      const n = v.args.map(a => needs.get(a) ?? 0).sort((x, y) => y - x);
      needs.set(v, Math.max(1, ...n.map((k, i) => k + i)));
    }
    const last: Val | undefined =
        (c as any)?.by ??
        (c &&
        c.args[1]?.isConst &&
        !c.args[1].imm &&
        left.has(c.args[0]) &&
        users.get(c.args[0])!.every(u => u === c || u.op === "same")
          ? c.args[0]
          : undefined),
      folds = (v: Val) => !later.has(v) && users.get(v)?.length === 1 && (/load/.test(v.op) || TEST.test(v.op));
    let done = -1;
    const frees = (v: Val): boolean =>
        v.args.some(
          a =>
            !a.isConst && (left.has(a) ? frees(a) : !later.has(a) && users.get(a)!.every(u => u === v || !left.has(u))),
        ),
      ready = (v: Val): boolean =>
        v.args.every(a => !left.has(a) || (folds(a) && ready(a))) &&
        (!/load/.test(v.op) || !b.ins.some((e, i) => i > done && i < at.get(v)! && effect(e)));
    const put = (v: Val, eager = true) => {
      if (!left.has(v)) return;
      for (const a of v.op === "select"
        ? [...v.args.slice(1), v.args[0]]
        : v.args.toSorted((x, y) => (needs.get(y) ?? 0) - (needs.get(x) ?? 0)))
        put(a, false);
      left.delete(v);
      out.push(v);
      if (eager)
        for (
          let o;
          (o = [...left].find(
            o =>
              !effect(o) &&
              !TEST.test(o.op) &&
              !folds(o) &&
              o !== last &&
              ready(o) &&
              frees(o) &&
              (later.has(o) || users.get(o)?.some(u => !effect(u))),
          ));
        )
          put(o, false);
    };
    for (const v of b.ins) if (/^(param|const|sym|frame|vconst|vzero|sp|reserve)$/.test(v.op)) put(v, false);
    for (const [i, e] of b.ins.entries())
      if (effect(e)) {
        for (const l of b.ins.slice(0, i))
          if (/load/.test(l.op) && (/store/.test(e.op) ? changes(e, l) : e.op !== "keep")) put(l, false);
        done = i;
        put(e);
      }
    const under = new Set<Val>(c ? [c] : []);
    for (const v of under) for (const a of v.args) if (left.has(a) && !later.has(a)) under.add(a);
    for (const v of b.ins)
      if (v !== last && v.op !== "same" && !under.has(v) && (later.has(v) || !users.has(v))) put(v);
    if (c) {
      c.args = c.args.map(a => (a !== last && users.get(a)?.find(u => u.op === "same")) || a);
      for (const a of c.args) if (a !== last) put(a, false);
    }
    if (last) put(last, false);
    for (const v of b.ins) if (v !== c) put(v, false);
    if (c) put(c, false);
    b.ins = out;
  }
}
