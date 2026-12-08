// After the proofs: drops what only the proofs needed.
import {
  analyze,
  Block,
  dominates,
  effectOf,
  Func,
  GHOST_STATEMENTS,
  hasEffect,
  resolve,
  same,
  termUses,
  Val,
} from "./ir.ts";

/** A cell whose inside is looked at after the collector may have run stays where the collector finds it. */
export function keep(f: Func) {
  const after = new Map<Val, Set<Block>>();
  for (const b of f.blocks)
    b.ins = b.ins.flatMap((v, i) => {
      if (!/^(use|v?load|v?store|call|sys)$/.test(v.op)) return [v];
      const collects = (x: Val) => effectOf(x) === "gc" || effectOf(x) === "js";
      const since = (c: Val) => {
        // The blocks that can be entered with a collection between the birth of `c` and there.
        if (!after.has(c)) {
          const out = new Set<Block>(),
            work = f.blocks
              .filter(
                x => dominates(c.block, x) && x.ins.slice(x === c.block ? x.ins.indexOf(c) + 1 : 0).some(collects),
              )
              .flatMap(x => x.succs);
          for (let x; (x = work.pop());)
            if (x !== c.block && !out.has(x)) {
              out.add(x);
              work.push(...x.succs);
            }
          after.set(c, out);
        }
        return after.get(c)!.has(b) || b.ins.slice(b === c.block ? b.ins.indexOf(c) + 1 : 0, i + 1).some(collects);
      };
      const wanted = [
        ...new Set(
          [...v.g, ...v.args.slice(0, 1)].flatMap(g =>
            g.aux?.ref?.layout.lives === "gc" ? [same(g)] : [...(f.owners.get(g) ?? [])],
          ),
        ),
      ].filter(c => !c.isConst && since(c));
      return [v, ...wanted.map(c => Object.assign(new Val("keep", "none", [c], v.pos), { block: b }))];
    });
  // Behind a join nobody knows whose inside it is.
  for (const b of f.blocks)
    for (const s of b.succs)
      for (const phi of s.phis)
        for (const c of f.owners.get(phi.args[s.preds.indexOf(b)]) ?? [])
          if (!c.isConst && !f.owners.get(phi)?.has(c))
            b.ins.push(Object.assign(new Val("keep", "none", [c], phi.pos), { block: b }));
}

export function strip(f: Func) {
  for (const b of f.blocks) {
    b.phis = b.phis.filter(v => v.ty !== "ghost");
    b.ins = b.ins
      .filter(v => v.ty !== "ghost" && !GHOST_STATEMENTS.has(v.op))
      .flatMap(v => {
        if (v.op === "narrow" || v.op === "cast") v.to = v.args[0];
        if (v.op !== "inner" && v.op !== "row") return [v];
        const make = (op: string, args: Val[], imm = 0n) =>
            Object.assign(new Val(op, "int", args, v.pos), { block: b, imm }),
          out = v.args[1] ? [make("add", v.args)] : [];
        if (v.imm) out.push(make("add", [out[0] ?? v.args[0], make("const", [], v.imm)]));
        v.to = out.at(-1) ?? v.args[0];
        return out;
      });
    for (const v of [...b.phis, ...b.ins]) v.g = [];
  }
  for (let changed = true; changed;) {
    changed = false;
    resolve(f);
    for (const b of f.blocks)
      for (const phi of b.phis) {
        const others = new Set(phi.args.filter(a => a !== phi));
        if (others.size === 1) {
          phi.to = [...others][0];
          changed = true;
        }
      }
  }
  const live = new Set<Val>(),
    work: Val[] = [],
    mark = (v: Val) => {
      if (!live.has(v)) {
        live.add(v);
        work.push(v);
      }
    };
  for (const b of f.blocks) {
    for (const v of b.ins) if (hasEffect(v) || v.op === "param") mark(v);
    termUses(b.term).forEach(mark);
  }
  while (work.length) work.pop()!.args.forEach(mark);
  for (const b of f.blocks) {
    b.phis = b.phis.filter(v => live.has(v));
    b.ins = b.ins.filter(v => live.has(v));
  }
  analyze(f);
}

/** The back end takes a copy apart. What was proved stays as it is, to compare the result with. */
export function copy(f: Func): Func {
  const vals = new Map<Val, Val>(),
    blocks = new Map(
      f.blocks.map(b => [b, Object.assign(new Block(), { id: b.id, cold: b.cold, weight: b.weight, pos: b.pos })]),
    );
  const val = (v: Val): Val => {
      let c = vals.get(v);
      if (!c) {
        vals.set(
          v,
          (c = Object.assign(new Val(v.op, v.ty, [], v.pos), {
            id: v.id,
            imm: v.imm,
            aux: v.aux,
            block: blocks.get(v.block),
          })),
        );
        later.push(v);
      }
      return c;
    },
    later: Val[] = [];
  for (const [b, c] of blocks) {
    c.phis = b.phis.map(val);
    c.ins = b.ins.map(val);
    c.preds = b.preds.map(p => blocks.get(p)!);
    const t = b.term,
      to = (x: Block) => blocks.get(x)!;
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
  for (let v; (v = later.pop());) {
    vals.get(v)!.args = v.args.map(val);
    vals.get(v)!.g = v.g.map(val);
  }
  const out = Object.assign(new Func(f.name, f.symbol, blocks.get(f.entry)!, f.base), {
    blocks: [...blocks.values()],
    params: f.params.map(val),
    frames: [...f.frames],
    reserve: f.reserve,
    old: f.old,
    arm: f.arm,
    told: f.told,
    gone: f.gone,
    borrows: f.borrows,
  });
  analyze(out);
  return out;
}
