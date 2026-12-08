// Gives every value its registers, in one pass along the hot paths. What differs where paths meet is put right on the colder edge.
import { type Block, type Func, signed, termUses, unsigned, Val } from "./ir.ts";
import { isFree, isVal, isVector, mask, type MB, type MI, type Src, type Target, usesOf, type VMem } from "./isel.ts";
import { fits32, type Inst, type Mem, type Opd, RAX, RCX } from "./x64.ts";

export type State = { reg: (Val | undefined)[]; mem: Set<Val> };
export type Edge = { from: Block; to: Block; freq: number; code: Inst[] };
/** What the search turns: registers that a value stays away from, and a little noise. */
export type Genes = {
  avoid: Map<number, number>;
  seed: number;
  early: number;
  eager: number;
  homes: Map<Block, Map<Val, number>>;
};
const FAR = 1e9,
  N = 32;

/** What does not depend on the choices. */
export function prepare(
  f: Func,
  mbs: Map<Block, MB>,
  chance: (from: Block, to: Block) => number,
  { usable, vectors: X0, results, callee, kept }: Target,
) {
  const liveIn = new Map<Block, Map<Val, number>>(f.blocks.map(b => [b, new Map()])),
    liveOut = new Map<Block, Map<Val, number>>();
  const step = (m: MI) => (m.op === "keep" ? 0 : m.clobbers && m.op !== "syscall" ? 300 : 1);
  for (let changed = true; changed;) {
    changed = false;
    for (const b of f.blocks.toReversed()) {
      const out = new Map<Val, number>(),
        put = (v: Val, d: number) => {
          if (d < (out.get(v) ?? Infinity)) out.set(v, d);
        },
        { ins, cc } = mbs.get(b)!;
      for (const s of b.succs) {
        const far = Math.min(1e6, 10 * (1 / Math.max(chance(b, s), 1e-9) - 1)),
          k = s.preds.indexOf(b);
        for (const [v, d] of liveIn.get(s)!) put(s.phis.includes(v) ? v.args[k] : v, d + far);
      }
      if (!cc) termUses(b.term).forEach(v => put(v, 0));
      if (b.term.t === "ret" || b.term.t === "tail") kept.forEach(v => put(v, 2e4));
      liveOut.set(b, out);
      const len = ins.reduce((n, m) => n + step(m), 0),
        now = new Map([...out].map(([v, d]) => [v, d + len]));
      let pos = len;
      for (const m of ins.toReversed()) {
        pos -= step(m);
        if (m.d) now.delete(m.d);
        for (const u of usesOf(m)) now.set(u, m.op === "keep" ? (now.get(u) ?? 1e7) : pos);
      }
      if (b === f.entry) [...f.params, ...kept].forEach(p => now.delete(p));
      const old = liveIn.get(b)!;
      if (now.size !== old.size || [...now].some(([v, d]) => d < old.get(v)! - 0.5)) {
        liveIn.set(b, now);
        changed = true;
      }
    }
  }
  // Who is alive where whom is defined, and for every instruction how far the next use of a value is.
  const rivals = new Map<Val, Set<Val>>(),
    next = new Map<MI, Map<Val, number>>(),
    pressure = new Map<Block, number>();
  const meet = (d: Val, live: Iterable<Val>) => {
    for (const v of live)
      if (v !== d && !isFree(v)) {
        (rivals.get(d) ?? rivals.set(d, new Set()).get(d)!).add(v);
        (rivals.get(v) ?? rivals.set(v, new Set()).get(v)!).add(d);
      }
  };
  for (const b of f.blocks) {
    let now = new Map(liveOut.get(b)!),
      most = 0;
    for (const m of mbs.get(b)!.ins.toReversed()) {
      next.set(m, now);
      if (m.d) meet(m.d, now.keys());
      now = new Map([...now].map(([v, d]) => [v, d + step(m)]));
      if (m.d) now.delete(m.d);
      for (const u of usesOf(m)) now.set(u, m.op === "keep" ? (now.get(u) ?? 1e7) : 0);
    }
    for (const p of b === f.entry ? [...f.params, ...kept] : b.phis) meet(p, now.keys());
    pressure.set(b, most);
  }
  // Values that flow into each other want the same register, and share a slot.
  const parent = new Map<Val, Val>(),
    members = new Map<Val, Val[]>(),
    root = (v: Val): Val => {
      for (let p; (p = parent.get(v));) v = p;
      return v;
    };
  const pairs: [Val, Val, number][] = [];
  for (const b of f.blocks)
    for (const p of b.phis)
      p.args.forEach((a, i) => {
        if (!isFree(a)) pairs.push([p, a, mbs.get(b.preds[i])!.freq * chance(b.preds[i], b)]);
      });
  for (const { ins, freq } of mbs.values())
    for (const m of ins) if (m.two && isVal(m.s[0]) && !isFree(m.s[0])) pairs.push([m.d!, m.s[0], freq / 2]);
  for (const [a, b] of pairs.sort((x, y) => y[2] - x[2])) {
    const [x, y] = [root(a), root(b)],
      mx = members.get(x) ?? [x],
      my = members.get(y) ?? [y];
    if (x !== y && !mx.some(p => my.some(q => rivals.get(p)?.has(q)))) {
      parent.set(y, x);
      members.set(x, [...mx, ...my]);
    }
  }
  // For every register, what it is expected to cost from here on to have the value there.
  type Score = Float64Array;
  const scoreIn = new Map<Block, Map<Val, Score>>(f.blocks.map(b => [b, new Map()])),
    before = new Map<MI, Map<Val, Score>>(),
    after = new Map<MI, Map<Val, Score>>();
  for (let round = 0; round < 4; round++)
    for (const b of f.blocks.toReversed()) {
      const now = new Map<Val, Score>(),
        of = (v: Val) => now.get(v) ?? now.set(v, new Float64Array(N)).get(v)!,
        t = b.term;
      for (const s of b.succs) {
        const k = s.preds.indexOf(b),
          p = chance(b, s);
        for (const [v, sc] of scoreIn.get(s)!) {
          const mine = of(s.phis.includes(v) ? v.args[k] : v);
          for (let r = 0; r < N; r++) mine[r] += p * sc[r];
        }
      }
      const wants = (v: Val, r: number) => {
        const sc = of(v);
        for (let k = 0; k < N; k++) if (k !== r) sc[k] += 1;
      };
      if (t.t === "ret" && t.v) {
        wants(t.v, results[0]);
        if (t.more) wants(t.more, results[1]);
      } else if (t.t === "tail") t.args.forEach((a, i) => wants(a, callee(t.symbol).args[i]));
      if (t.t === "ret" || t.t === "tail") kept.forEach(v => wants(v, Number(v.imm)));
      for (const m of mbs.get(b)!.ins.toReversed()) {
        const live = next.get(m)!,
          copy = (vs: Iterable<Val>) => new Map([...vs].map(v => [v, Float64Array.from(of(v))]));
        after.set(m, copy(m.fixed || m.count ? live.keys() : m.d ? [m.d] : []));
        const result = m.d && of(m.d);
        if (m.d) now.delete(m.d);
        if (m.two && isVal(m.s[0]) && !live.has(m.s[0])) of(m.s[0]).set(result!);
        if (m.fixed) {
          const taken = m.clobbers! | mask(...m.fixed.slice(0, m.s.length));
          for (const v of live.keys())
            if (v !== m.d) {
              const sc = of(v),
                all = [...sc.keys()].filter(r => (usable >> r) & 1 && r >= X0 === isVector(v)),
                best = Math.min(...all.map(r => sc[r])),
                spare = all.some(r => !((taken >> r) & 1));
              for (const r of all)
                if ((taken >> r) & 1 && !(m.s[m.fixed.indexOf(r)] === v && !((m.clobbers! >> r) & 1)))
                  sc[r] = best + (isFree(v) ? 1 : m.op === "syscall" && spare ? 1 : 2);
            }
          m.s.forEach((a, i) => wants(a as Val, m.fixed![i]));
        }
        if (m.count) {
          for (const v of [...live.keys(), m.s[0] as Val]) if (v !== m.s[1] && v !== m.d) of(v)[RCX] += 1;
          wants(m.s[1] as Val, RCX);
        }
        before.set(m, copy(usesOf(m)));
      }
      for (const v of now.keys()) if (!liveIn.get(b)!.has(v)) now.delete(v);
      scoreIn.set(b, now);
    }
  // On the way into a join the one is written while the other has still to be read.
  for (const b of f.blocks)
    for (const p of b.phis) for (const q of b.phis) for (const a of q.args) if (root(a) !== root(p)) meet(p, [a]);
  return { liveIn, liveOut, next, rivals, root, members, scoreIn, before, after };
}

export function allocate(
  f: Func,
  mbs: Map<Block, MB>,
  chance: (from: Block, to: Block) => number,
  { usable, vectors: X0, args: ARGS, results, saved, callee, kept }: Target,
  info: ReturnType<typeof prepare>,
  genes: Genes,
) {
  const { liveIn, liveOut, next, root, scoreIn, before, after } = info,
    SAVED = mask(...saved),
    aside = [0, 1, 2, 3].map(
      k => new Val("spare", !(k & 1) ? "word" : f.old || f.arm ? "v16" : "v32", [], f.entry.pos!),
    );
  const run = (atDef: Set<Val>) => {
    let seed = genes.seed;
    const noise = () => (seed ? (((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) / 2 ** 24) * 0.02 : 0);
    const entry = new Map<Block, State>(),
      exit = new Map<Block, State>(),
      code = new Map<Block, Inst[]>(),
      chosen = new Map<Val, number>(),
      stores = new Map<Val, number>(),
      slots = new Map<Val, number>(),
      edges: Edge[] = [];
    const size = (v: Val) => (v.ty === "v32" ? 32 : v.ty === "v16" ? 16 : 8),
      slot = (v: Val, freq: number): Opd => {
        slots.set(root(v), (slots.get(root(v)) ?? 0) + freq);
        return { m: { scale: 1, disp: 0, slot: root(v) } as Mem };
      };
    const spill = (out: Inst[], v: Val, r: number, freq: number, lazy = true) => {
      out.push({ op: isVector(v) ? "vmovdqu" : "mov", w: size(v), a: [slot(v, freq), { r }], note: "spill" });
      if (lazy) stores.set(v, (stores.get(v) ?? 0) + freq);
    };
    /** Brings a value that is in no register into `r`. */
    const bring = (out: Inst[], v: Val, r: number, freq: number, keepFlags = false) => {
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
      else if (v.op === "vzero") out.push({ op: "vpxor", w: 16, a: [{ r }, { r }, { r }] });
      else if (v.op === "vconst")
        out.push({ op: "vmovdqa", w: size(v), a: [{ r }, { m: { scale: 1, disp: 0, sym: v.aux.name } }] });
      else out.push({ op: isVector(v) ? "vmovdqu" : "mov", w: size(v), a: [{ r }, slot(v, freq)], note: "reload" });
    };
    const move = (out: Inst[], v: Val, to: number, from: number) =>
      out.push({ op: isVector(v) ? "vmovdqa" : "mov", w: size(v), a: [{ r: to }, { r: from }], note: "move" });
    let homeNow: Map<Val, number> | undefined,
      wantedNow = 0;
    const candidates = (v: Val) => {
      const all: number[] = [];
      for (let r = isVector(v) ? X0 : 0, end = r ? N : X0; r < end; r++) if ((usable >> r) & 1) all.push(r);
      return all;
    };
    const cheapest = (v: Val, among: number[], score?: Float64Array) => {
      let best = -1,
        cost = Infinity;
      if (homeNow?.has(root(v)) && among.includes(homeNow.get(root(v))!)) return homeNow.get(root(v))!;
      for (const r of among) {
        const c =
          (score?.[r] ?? 0) +
          ((wantedNow >> r) & 1 ? 0.6 : 0) +
          (chosen.get(root(v)) === r ? -0.4 : 0) +
          (((genes.avoid.get(root(v).id) ?? 0) >> r) & 1 ? 50 : 0) +
          ((SAVED >> r) & 1 ? 0.05 : 0) +
          r * 1e-4 +
          noise();
        if (c < cost) {
          cost = c;
          best = r;
        }
      }
      return best;
    };

    /** All at once: `to` is a register, or the slot of a value. */
    const shuffle = (out: Inst[], from: State, wants: { to: number | Val; v: Val }[], busy: number, freq: number) => {
      type Move = { to: number | Val; from?: number | Val; v: Val };
      let moves: Move[] = wants
        .map(w => {
          const r = typeof w.to === "number" && from.reg[w.to] === w.v ? w.to : from.reg.indexOf(w.v);
          return { ...w, from: r >= 0 ? r : isFree(w.v) ? undefined : root(w.v) };
        })
        .filter(m => m.to !== m.from);
      const written = new Set<number>(),
        fetch = (m: Move, r: number) => {
          if (aside.includes(m.from as Val))
            out.push({
              op: isVector(m.v) ? "vmovdqu" : "mov",
              w: size(m.v),
              a: [{ r }, slot(m.from as Val, freq)],
              note: "reload",
            });
          else bring(out, m.v, r, freq);
        };
      while (moves.length) {
        const ready = moves.filter(
            m =>
              aside.includes(m.to as Val) ||
              (!moves.some(o => o !== m && o.from === m.to) &&
                !moves.some(o => o.to === m.from && aside.includes(o.to as Val))),
          ),
          m = ready.find(m => aside.includes(m.to as Val)) ?? ready.find(m => typeof m.to !== "number") ?? ready[0];
        if (!m) {
          const c =
            moves.find(m => typeof m.to === "number" && typeof m.from === "number" && !isVector(m.v)) ??
            moves.find(m => !isVector(m.v) && (typeof m.to === "number") !== (typeof m.from === "number"));
          // One of them waits in a slot of its own.
          if (!c) {
            const o = moves.find(m => moves.some(x => x.to === m.from))!,
              was = o.from,
              wait = aside[2 + +isVector(o.v)];
            moves.unshift({ ...o, to: wait });
            for (const x of moves.slice(1)) if (x.from === was) x.from = wait;
            continue;
          }
          const place = (x: number | Val): Opd => (typeof x === "number" ? { r: x } : slot(x, freq));
          out.push({
            op: "xchg",
            w: 8,
            a: typeof c.to === "number" ? [place(c.from!), place(c.to)] : [place(c.to), place(c.from!)],
            note: "move",
          });
          moves = moves
            .filter(o => o !== c)
            .map(o => ({ ...o, from: o.from === c.to ? c.from : o.from === c.from ? c.to : o.from }))
            .filter(o => o.to !== o.from);
          if (typeof c.to === "number") written.add(c.to);
          continue;
        }
        moves = moves.filter(o => o !== m);
        if (typeof m.to === "number") {
          if (typeof m.from === "number") move(out, m.v, m.to, m.from);
          else fetch(m, m.to);
          written.add(m.to);
        } else if (typeof m.from === "number")
          out.push({
            op: isVector(m.v) ? "vmovdqu" : "mov",
            w: size(m.v),
            a: [slot(m.to, freq), { r: m.from }],
            note: "spill",
          });
        else if (m.v.isConst && fits32(signed(m.v.imm)))
          out.push({ op: "mov", w: 8, a: [slot(m.to, freq), { imm: signed(m.v.imm) }], note: "spill" });
        else {
          const spare = candidates(m.v).find(
            r =>
              !written.has(r) && !moves.some(o => o.from === r) && (!((busy >> r) & 1) || moves.some(o => o.to === r)),
          );
          if (spare === undefined) {
            const r = candidates(m.v)[0],
              how = isVector(m.v) ? "vmovdqu" : "mov",
              kept = aside[+isVector(m.v)];
            out.push({ op: how, w: size(kept), a: [slot(kept, freq), { r }], note: "spill" });
            fetch(m, r);
            out.push(
              { op: how, w: size(m.v), a: [slot(m.to, freq), { r }], note: "spill" },
              { op: how, w: size(kept), a: [{ r }, slot(kept, freq)], note: "reload" },
            );
          } else {
            fetch(m, spare);
            out.push({
              op: isVector(m.v) ? "vmovdqu" : "mov",
              w: size(m.v),
              a: [slot(m.to, freq), { r: spare }],
              note: "spill",
            });
          }
        }
      }
    };

    const enter = (b: Block): State => {
      const live = liveIn.get(b)!,
        s: State = { reg: Array(N), mem: new Set() },
        done = b.preds.filter(p => exit.has(p));
      if (b === f.entry) {
        f.params.forEach((p, i) => (s.reg[ARGS[i]] = p));
        kept.forEach(v => (s.reg[Number(v.imm)] = v));
        return s;
      }
      if (b.preds.length === 1) {
        const p = exit.get(done[0])!;
        p.reg.forEach((v, r) => {
          if (v && live.has(v)) s.reg[r] = v;
        });
        for (const v of p.mem) if (live.has(v)) s.mem.add(v);
        return s;
      }
      const weight = (p: Block) => mbs.get(p)!.freq * chance(p, b) + 1e-9,
        total = done.reduce((n, p) => n + weight(p), 0),
        source = (v: Val, p: Block) => (b.phis.includes(v) ? v.args[b.preds.indexOf(p)] : v);
      const head = b.loop?.head === b ? b.loop : undefined,
        inside = new Map<Val, number>(),
        needsRegister = new Set<Val>();
      let calls = false,
        most = 0;
      if (head)
        for (const x of head.blocks) {
          const { ins, freq } = mbs.get(x)!;
          if (freq < mbs.get(b)!.freq / 50) continue;
          for (const m of ins) {
            if (m.op !== "keep")
              for (const u of usesOf(m)) {
                inside.set(u, (inside.get(u) ?? 0) + freq);
                if (m.memory === undefined || m.s[m.memory] !== u) needsRegister.add(u);
              }
            calls ||= !!m.clobbers;
          }
          for (const p of x.phis) {
            inside.set(p, inside.get(p) ?? 0);
          }
        }
      if (head)
        for (const x of head.blocks)
          if (mbs.get(x)!.freq >= mbs.get(b)!.freq / 50)
            for (const m of mbs.get(x)!.ins)
              most = Math.max(
                most,
                [...next.get(m)!.keys()].filter(v => inside.has(v) && !isVector(v) && !isFree(v)).length + 1,
              );
      const votes = [...live.keys()]
        .map(v => {
          const by = new Map<number, number>();
          for (const p of done) {
            const a = source(v, p);
            exit.get(p)!.reg.forEach((x, r) => {
              if (x === a && (a === v || !live.has(a))) by.set(r, (by.get(r) ?? 0) + weight(p));
            });
          }
          const held =
            done.reduce(
              (n, p) =>
                n +
                (exit.get(p)!.reg.includes(source(v, p)) || (v.op === "phi" && isFree(source(v, p))) ? weight(p) : 0),
              0,
            ) / total;
          return { v, by: [...by].sort((x, y) => y[1] - x[1]), held, distance: live.get(v)! };
        })
        .sort((x, y) => x.distance - y.distance);
      const home = genes.homes.get(b);
      if (home) for (const { v } of votes) if (home.has(root(v))) s.reg[home.get(root(v))!] = v;
      // What is in the same spare register on every way in stays there.
      if (home && done.length === b.preds.length)
        for (const { v, by } of votes)
          if (!isVector(v) && !home.has(root(v)) && by.length && !s.reg[by[0][0]] && by[0][1] > 0.97 * total)
            s.reg[by[0][0]] = v;
      let room = head && !calls ? Math.max(0, candidates(f.params[0]).length - most) : N;
      const worth = ({ v, held, distance }: (typeof votes)[0]) => {
        if (home && !isVector(v)) return false;
        // What belongs to the caller is not fetched before it is given back.
        if (v.op === "was" && held < 0.9) return false;
        if (head && !calls && !isVector(v) && !inside.has(v)) return held >= 0.5 && room-- > 0;
        if (head && !calls && inside.has(v) && (!isFree(v) || (needsRegister.has(v) && inside.get(v)! > total)))
          return true;
        return held >= 0.5 && (distance < 1e4 || v.op !== "phi");
      };
      const keep = votes.filter(worth),
        late: typeof votes = [];
      for (const k of keep.toSorted((x, y) => (y.by[0]?.[1] ?? 0) - (x.by[0]?.[1] ?? 0))) {
        const sc = scoreIn.get(b)!.get(k.v),
          r = k.by.find(([r]) => !s.reg[r])?.[0],
          free = candidates(k.v).filter(r => !s.reg[r]);
        // Around a loop it pays to move first.
        if (
          r !== undefined &&
          !(head && sc && sc[r] - Math.min(...free.map(x => sc[x])) > 0.5 && mbs.get(b)!.freq > 2 * total)
        ) {
          s.reg[r] = k.v;
          if (isFree(k.v)) for (const [x, w] of k.by) if (!s.reg[x] && w >= total / 2) s.reg[x] = k.v;
        } else late.push(k);
      }
      for (const k of late.sort((x, y) => x.distance - y.distance)) {
        let r = cheapest(
          k.v,
          candidates(k.v).filter(r => !s.reg[r]),
          scoreIn.get(b)!.get(k.v),
        );
        if (r < 0) {
          const far = candidates(k.v).sort((x, y) => live.get(s.reg[y]!)! - live.get(s.reg[x]!)!)[0];
          if (live.get(s.reg[far]!)! > k.distance) r = far;
        }
        if (r >= 0) s.reg[r] = k.v;
      }
      for (const v of live.keys())
        if (!isFree(v)) {
          const kept = done.every(p => {
            const a = source(v, p);
            return exit.get(p)!.mem.has(a) && root(a) === root(v);
          });
          if (!s.reg.includes(v) || (kept && !(head && b.phis.includes(v))) || (atDef.has(v) && !b.phis.includes(v)))
            s.mem.add(v);
        }
      s.reg.forEach((v, r) => {
        if (v && !chosen.has(root(v))) chosen.set(root(v), r);
      });
      return s;
    };

    for (const b of f.blocks) {
      const start = enter(b),
        s: State = { reg: [...start.reg], mem: new Set(start.mem) },
        out: Inst[] = [],
        { ins, freq, cc } = mbs.get(b)!;
      entry.set(b, start);
      code.set(b, out);
      homeNow = genes.homes.get(b);
      wantedNow = 0;
      if (homeNow)
        for (const v of liveOut.get(b)!.keys()) if (homeNow.has(root(v))) wantedNow |= 1 << homeNow.get(root(v))!;
      const where = (v: Val) => s.reg.indexOf(v),
        save = (v: Val, r: number) => {
          if (!isFree(v) && !s.mem.has(v)) {
            spill(out, v, r, freq, !atDef.has(v));
            s.mem.add(v);
          }
        };
      for (const v of b === f.entry ? [...f.params, ...kept] : b.phis)
        if (atDef.has(v) && where(v) >= 0) save(v, where(v));
      if (b === f.entry)
        for (const v of kept.slice(0, genes.early)) {
          save(v, where(v));
          s.reg[where(v)] = undefined;
        }
      /** A register for `v`, at the cost of the value that is missed the least. */
      const obtain = (v: Val, locked: number, live: Map<Val, number>, score?: Float64Array) => {
        const all = candidates(v).filter(r => !((locked >> r) & 1)),
          free = all.filter(r => !s.reg[r] || s.reg.indexOf(s.reg[r]) !== r);
        if (free.length) return cheapest(v, free, score);
        const missed = (r: number) => {
            const x = s.reg[r]!;
            return (
              ((live.get(x) ?? FAR) + 1) *
              (isFree(x) || s.mem.has(x) ? 2 : 1) *
              (homeNow?.get(root(x)) === r ? 0.02 : 1) *
              (1 + noise())
            );
          },
          r = all.reduce((x, y) => (missed(y) > missed(x) ? y : x));
        if (live.has(s.reg[r]!)) save(s.reg[r]!, r);
        s.reg[r] = undefined;
        return r;
      };
      const fixedCall = (
        args: Val[],
        fixed: number[],
        clobbers: number,
        live: Map<Val, number>,
        score: Map<Val, Float64Array> | undefined,
        target?: Val,
      ) => {
        const taken = clobbers | mask(...fixed.slice(0, args.length)),
          wants = args.map((v, i) => ({ to: fixed[i] as number | Val, v })),
          from: State = { reg: [...s.reg], mem: s.mem };
        const stays = (v: Val) =>
          s.reg.some((x, r) => x === v && !((taken >> r) & 1)) ||
          args.some((a, i) => a === v && !((clobbers >> fixed[i]) & 1));
        const moving = [...new Set(s.reg)]
          .filter(v => v && live.has(v) && !stays(v))
          .sort((x, y) => live.get(x!)! - live.get(y!)!) as Val[];
        for (const v of moving) {
          const free = candidates(v).filter(
            r =>
              !((taken >> r) & 1) &&
              (!s.reg[r] || (!live.has(s.reg[r]!) && s.reg[r] !== target) || isFree(s.reg[r]!)) &&
              !(((genes.avoid.get(root(v).id) ?? 0) >> r) & 1),
          );
          if (
            !free.length &&
            v.op !== "was" &&
            !isFree(v) &&
            !isVector(v) &&
            !s.mem.has(v) &&
            live.get(v)! < genes.eager
          ) {
            const r = s.reg.findIndex((x, r) => x?.op === "was" && !((taken >> r) & 1));
            if (r >= 0) {
              save(s.reg[r]!, r);
              free.push(r);
            }
          }
          if (free.length && !isFree(v) && live.get(v)! < 1e5 && !s.mem.has(v) && v.op !== "was") {
            const r = cheapest(v, free, score?.get(v));
            wants.push({ to: r, v });
            s.reg[r] = v;
          } else save(v, from.reg.indexOf(v));
        }
        shuffle(out, from, wants, -1, freq);
        for (let r = 0; r < N; r++) if ((taken >> r) & 1) s.reg[r] = undefined;
        args.forEach((a, i) => {
          if (!((clobbers >> fixed[i]) & 1)) s.reg[fixed[i]] = a;
        });
      };
      for (const m of ins) {
        const live = next.get(m)!,
          uses = usesOf(m),
          score = before.get(m)!;
        let locked = 0;
        for (const u of uses) if (where(u) >= 0) locked |= 1 << where(u);
        const soon = new Map(live);
        for (const u of uses) soon.set(u, 0);
        const inRegister = (v: Val) => {
          let r = where(v);
          if (r < 0) {
            r = obtain(v, locked, soon, score.get(v));
            bring(out, v, r, freq, m.keepFlags);
            s.reg[r] = v;
          }
          locked |= 1 << r;
          return r;
        };
        const memory = (x: VMem): Opd => ({
          m: {
            base: x.phys ?? (x.base && inRegister(x.base)),
            index: x.index && inRegister(x.index),
            scale: x.scale,
            disp: x.disp,
            sym: x.sym,
            frame: x.frame,
          } as Mem,
        });
        const operand = (x: Src): Opd => (isVal(x) ? { r: inRegister(x) } : "m" in x ? memory(x.m) : x);
        const release = () =>
          s.reg.forEach((v, r) => {
            if (v && !live.has(v)) s.reg[r] = undefined;
          });
        const define = (r: number) => {
          s.reg[r] = live.has(m.d!) ? m.d : undefined;
          if (!chosen.has(root(m.d!))) chosen.set(root(m.d!), r);
          if (atDef.has(m.d!) && live.has(m.d!)) save(m.d!, r);
        };
        if (m.op === "keep") {
          release();
          continue;
        }
        if (m.fixed) {
          const target = m.target && operand(m.target),
            holds = m.target && usesOf({ ...m, s: [] })[0];
          fixedCall(m.s as Val[], m.fixed, m.clobbers!, live, after.get(m), holds);
          out.push({ op: m.op, w: 8, a: target ? [target] : [], writes: m.clobbers });
          release();
          if (m.d) define(m.result ?? RAX);
          continue;
        }
        let src = [...m.s];
        if (m.count) {
          fixedCall([src[1] as Val], [RCX], 0, soon, after.get(m));
          locked = 1 << RCX;
          for (const u of uses) if (where(u) >= 0) locked |= 1 << where(u);
          src[1] = { r: RCX };
        }
        const dies = (x: Src) => isVal(x) && !live.has(x),
          held = (x: Src) => isVal(x) && where(x) >= 0;
        if (
          m.swaps &&
          ((!dies(src[0]) && dies(src[1]) && held(src[1])) ||
            (dies(src[0]) &&
              dies(src[1]) &&
              (!held(src[0])
                ? held(src[1])
                : held(src[1]) &&
                  after.get(m)!.get(m.d!)![where(src[1] as Val)] < after.get(m)!.get(m.d!)![where(src[0] as Val)])))
        )
          src.reverse();
        // What is not wanted again soon is read from where it is kept.
        const far = m.memory !== undefined ? src[m.memory] : undefined,
          same = src[0] === src[1];
        let op = m.op,
          kept: Opd | undefined;
        if (
          far &&
          isVal(far) &&
          !held(far) &&
          !src.some(x => "m" in x) &&
          (!same || op === "test") &&
          (far.op === "vconst" || (!isFree(far) && !m.aligned && (live.get(far) ?? FAR) > 12))
        ) {
          kept = far.op === "vconst" ? { m: { scale: 1, disp: 0, sym: far.aux.name } } : slot(far, freq);
          if (same) {
            op = "cmp";
            src = [far, { imm: 0n }];
          }
        }
        const rest = (from: number) =>
          src.slice(from).map((x, i) => (kept && i + from === m.memory ? kept : operand(x)));
        if (!m.d) {
          out.push({ op, w: m.w, a: rest(0), cc: m.cc });
          release();
          continue;
        }
        if (!m.two) {
          const a = rest(0);
          release();
          const r = obtain(m.d, 0, new Map([...live].map(([v, d]) => [v, d])), after.get(m)!.get(m.d));
          out.push({ op, w: m.w, a: [{ r }, ...a], cc: m.cc });
          if (op === "set") out.push({ op: "movzx", w: 1, a: [{ r }, { r }] });
          define(r);
          continue;
        }
        const first = src[0] as Val,
          others = rest(1),
          sc = after.get(m)!.get(m.d)!;
        const asLea = (base: number): Mem | undefined => {
          const o = others[0] as any;
          if (!m.lea || o.m) return;
          return op === "shl"
            ? o.imm === 1n
              ? { base, index: base, scale: 1, disp: 0 }
              : { index: base, scale: 1 << Number(o.imm), disp: 0 }
            : "r" in o
              ? { base, index: o.r, scale: 1, disp: 0 }
              : { base, scale: 1, disp: Number(BigInt.asIntN(32, o.imm)) };
        };
        if (held(first) || (m.keepFlags && m.lea)) {
          const r0 = inRegister(first),
            lea = asLea(r0),
            overwrite = dies(first) || s.reg.lastIndexOf(first) !== r0;
          if (
            lea &&
            (m.keepFlags ||
              !overwrite ||
              Math.min(
                ...candidates(m.d)
                  .filter(r => !s.reg[r])
                  .map(r => sc[r]),
              ) <
                sc[r0] - 0.3)
          ) {
            release();
            const r = obtain(m.d, 0, live, sc);
            out.push({ op: "lea", w: m.w, a: [{ r }, { m: lea }] });
            define(r);
            continue;
          }
          let r = r0;
          const own = homeNow?.get(root(m.d));
          if (overwrite && own !== undefined && own !== r0 && !s.reg[own] && !((locked >> own) & 1)) {
            r = own;
            move(out, first, r, r0);
          }
          if (!overwrite) {
            r = obtain(m.d, locked, soon, sc);
            move(out, first, r, r0);
          }
          if (op !== "same") out.push({ op, w: m.w, a: [{ r }, ...others], cc: m.cc });
          release();
          define(r);
        } else {
          const r = obtain(m.d, locked, soon, sc);
          bring(out, first, r, freq, m.keepFlags);
          if (op !== "same") out.push({ op, w: m.w, a: [{ r }, ...others], cc: m.cc });
          release();
          define(r);
        }
      }
      const t = b.term,
        none = new Map<Val, number>();
      const mine = kept.map(v => Number(v.imm)),
        given = termUses(t);
      if (t.t === "ret") {
        fixedCall([...given, ...kept], [...results.slice(0, given.length), ...mine], 0, none, undefined);
        out.push({ op: "leave", w: 8, a: [] }, { op: "ret", w: 8, a: [] });
      } else if (t.t === "tail") {
        fixedCall([...given, ...kept], [...callee(t.symbol).args.slice(0, given.length), ...mine], 0, none, undefined);
        out.push({ op: "leave", w: 8, a: [] }, { op: "jmp", w: 8, a: [{ sym: t.symbol, off: 0 }] });
      } else if (t.t === "trap") out.push({ op: "ud2", w: 0, a: [] });
      else if (t.t === "switch") {
        let r = where(t.v);
        if (r < 0) {
          r = obtain(t.v, 0, liveOut.get(b)!);
          bring(out, t.v, r, freq);
          s.reg[r] = t.v;
        }
        out.push({ op: "switch", w: 8, a: [{ r }] });
      }
      exit.set(b, s);
    }
    for (const b of f.blocks)
      for (const [k, p] of b.preds.entries()) {
        const from = exit.get(p)!,
          to = entry.get(b)!,
          e: Edge = { from: p, to: b, freq: mbs.get(p)!.freq * chance(p, b), code: [] },
          source = (v: Val) => (b.phis.includes(v) ? v.args[k] : v),
          wants: { to: number | Val; v: Val }[] = [];
        let busy = 0;
        to.reg.forEach((v, r) => {
          if (v) {
            wants.push({ to: r, v: source(v) });
            busy |= 1 << r;
          }
        });
        for (const v of to.mem) {
          const a = source(v);
          if (!(from.mem.has(a) && root(a) === root(v))) {
            wants.push({ to: root(v), v: a });
            if (a === v) stores.set(v, (stores.get(v) ?? 0) + e.freq);
          }
        }
        shuffle(e.code, from, wants, busy, e.freq);
        edges.push(e);
      }
    return { entry, exit, code, edges, stores, slots };
  };
  // A value that is stored more often than it is made is stored when it is made.
  const first = run(new Set()),
    home = new Map<Val, number>();
  for (const { b, ins, freq } of mbs.values())
    for (const v of [...(b === f.entry ? [...f.params, ...kept] : b.phis), ...ins.map(m => m.d)])
      if (v) home.set(v, freq);
  return run(new Set([...first.stores].filter(([v, n]) => n > home.get(v)! * 1.001).map(([v]) => v)));
}

/** For one loop: the register that a value has wherever it is alive. What has none is in memory where paths meet. */
export function homes(
  blocks: Set<Block>,
  head: Block,
  mbs: Map<Block, MB>,
  { usable, vectors, kept }: Target,
  info: ReturnType<typeof prepare>,
  hot: number,
  slack: number,
  entered: number,
) {
  const { liveIn, next, root, rivals, members, scoreIn } = info,
    gain = new Map<Val, number>(),
    calls = new Map<Val, Float64Array>(),
    points: { n: number; live: Set<Val> }[] = [],
    base = mbs.get(head)!.freq,
    lost = new Float64Array(32);
  for (const b of blocks)
    if (b.preds.length > 1)
      for (const v of liveIn.get(b)!.keys()) if (!isVector(v) && v.op !== "was") gain.set(root(v), 0);
  for (const b of blocks) {
    const { ins, freq } = mbs.get(b)!;
    for (const m of ins) {
      if (m.op === "keep") continue;
      for (const v of [...usesOf(m), ...(m.d ? [m.d] : [])])
        if (gain.has(root(v)))
          gain.set(
            root(v),
            gain.get(root(v))! + freq * (m.memory !== undefined && m.s[m.memory] === v ? 0.35 : isFree(v) ? 0.7 : 1),
          );
      const live = [...next.get(m)!.keys(), ...usesOf(m)].filter(v => !isVector(v));
      if (m.clobbers)
        for (const v of next.get(m)!.keys()) {
          const c = calls.get(root(v)) ?? calls.set(root(v), new Float64Array(32)).get(root(v))!;
          for (let r = 0; r < vectors; r++) if ((m.clobbers >> r) & 1) c[r] += 2 * freq;
        }
      if (freq >= hot * base)
        points.push({
          n: new Set(live.filter(v => !gain.has(root(v)) && !isFree(v) && v.op !== "was")).size + slack,
          live: new Set(live.map(root).filter(v => gain.has(v))),
        });
    }
    for (const p of b.phis)
      p.args.forEach((a, i) => {
        if (blocks.has(b.preds[i]) && root(a) !== root(p))
          for (const v of [a, p])
            if (gain.has(root(v)) && !isFree(v))
              gain.set(root(v), gain.get(root(v))! + 0.5 * Math.min(freq, mbs.get(b.preds[i])!.freq));
      });
  }
  const all = Array.from({ length: vectors }, (_, r) => r).filter(r => (usable >> r) & 1),
    out = new Map<Val, number>(),
    family = (v: Val) => members.get(v) ?? [v];
  // Constants have no rivals on record. They get a register for the whole loop.
  const clash = (x: Val, y: Val) =>
    isFree(x) || isFree(y) || family(x).some(p => family(y).some(q => rivals.get(p)?.has(q)));
  for (const [v, g] of [...gain].sort((x, y) => y[1] - x[1])) {
    const mine = points.filter(p => p.live.has(v)),
      across = calls.get(v) ?? lost,
      taken = (r: number) => (kept.some(k => Number(k.imm) === r) && ![...out.values()].includes(r) ? 2 * entered : 0);
    if (g < 0.02 * base || mine.some(p => p.n >= all.length)) continue;
    const score = (r: number) =>
      family(v).reduce((n, x) => n + (scoreIn.get(head)!.get(x)?.[r] ?? 0), 0) + across[r] + taken(r);
    const r = all
      .filter(r => ![...out].some(([o, k]) => k === r && clash(o, v)))
      .sort((x, y) => score(x) - score(y))[0];
    if (r === undefined || across[r] + taken(r) > g) continue;
    out.set(v, r);
    for (const p of mine) p.n++;
  }
  // What the loop leaves alone stays where it is.
  for (const v of kept)
    if (![...out.values()].includes(Number(v.imm)) && points.every(p => p.n < all.length)) {
      out.set(root(v), Number(v.imm));
      for (const p of points) p.n++;
    }
  return out;
}
