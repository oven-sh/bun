// Finds the loops that look at one byte after the other and have nothing to do for most. lower.ts then has them pass over those bytes 32 at a time.
// What comes of it is proved like what has been written by hand. That it does the same is taken from here on trust.
import { type Block, type Data, find, type Func, GHOST_STATEMENTS, same, type Val } from "./ir.ts";
import { Known } from "./known.ts";
import { holds, meanings, type Way } from "./meaning.ts";
import { writesTo } from "./opt.ts";
import { scanPlan } from "./plans.ts";
import * as T from "./terms.ts";

/** What lower.ts has seen where a loop starts. `end` is what `index` is compared with first. */
export type Seen = { serial: number; index: string; up: boolean; texts: Val[]; numbers: [string, Val | string][] };
/** The byte is at `index + off` in the text. The loop has something to do for `set`, for the byte in `like`, and where the index is a number in `stops` and so much more. */
export type Idle = {
  text: number;
  off: number;
  set: Uint8Array;
  like?: string;
  stops: [string, bigint][];
  goesOn: boolean;
};

export function idle(f: Func, data: Map<string, Data>) {
  const out = new Map<number, Idle>(),
    m = meanings(f, data, new Map(), v => T.atom(`${v.op} ${v.id} ${v.imm}`));
  for (const l of f.loops) {
    const seen: Seen | undefined = (l.head as any).seen,
      head = l.head,
      i = seen && head.phis.find(p => (p as any).key === seen.index);
    if (!seen || !i || head.cold || (seen as any).phis.some((p: Val) => p !== i && find(p) === i)) continue;
    type Path = Way & { byte?: T.Term; last?: T.Term };
    const start: Path = { phis: new Map(), known: new Known(name => data.get(name.slice(1))?.bytes) },
      I = m.term(start, i),
      set = new Uint8Array(256),
      stops = new Map<string, [string, bigint]>(),
      named = new Map<T.Term, string>();
    for (const [name, v] of seen.numbers) {
      const x = typeof v === "string" ? head.phis.find(p => (p as any).key === v) : find(v);
      if (x && !x.isConst && x !== i && (x.block === head ? x.op === "phi" : !l.blocks.has(same(x).block)))
        try {
          named.set(m.term(start, x), name);
        } catch {}
    }
    const texts = seen.texts.map(v => {
      try {
        return T.add(m.term(start, find(v)), I);
      } catch {}
    });
    let found: { text: number; off: number; fixed: boolean } | undefined,
      like: string | undefined,
      paths = 0,
      possible = true,
      goesOn = false,
      some = false;
    /** This way is not idle. */
    const busy = (s: Path, leaves: boolean) => {
      goesOn ||= !leaves;
      // It is taken where a number is another.
      const d = s.last?.op === "eq" ? s.last.a[0] : undefined,
        other = (x: T.Term) => [T.sub(x, d!), T.add(x, d!)];
      if (d && s.byte && T.atoms(d).has(s.byte)) {
        const name = other(s.byte)
          .map(x => named.get(x))
          .find(x => x);
        if (name && (like ??= name) === name) return;
      }
      if (s.byte) return s.known.values(s.byte)!.forEach(k => (set[Number(k)] = 1));
      if (d && seen.up)
        for (const x of other(I))
          for (const [t, name] of named) {
            const k = T.sub(x, t);
            if (k.op === "num") return void stops.set(`${name} ${k.k}`, [name, BigInt.asIntN(64, k.k)]);
          }
      possible = false;
    };
    const go = (s: Path, from: Block, to: Block) => {
      if (!l.blocks.has(to)) return busy(s, true);
      const k = to.preds.indexOf(from),
        real = to.phis.filter(p => p.ty !== "ghost"),
        values = real.map(p => m.term(s, p.args[k]));
      if (to === head)
        return to.phis.every(p =>
          p.ty === "ghost"
            ? find(p.args[k]) === p
            : values[real.indexOf(p)] === (p === i ? T.sum([[I, 1n]], seen.up ? 1n : -1n) : m.term(start, p)),
        )
          ? void (some = true)
          : busy(s, false);
      if (to.loop?.head === to || to.phis.length > real.length) return busy(s, false);
      real.forEach((p, n) => s.phis.set(p, values[n]));
      walk(s, to);
    };
    const walk = (s: Path, b: Block) => {
      if (++paths > 3000) return void (possible = false);
      for (const v of b.ins) {
        if (
          /^(lin|pin|unpin|changed|escape|lend|end|hold)/.test(v.op) ||
          /^(v?store|call|sys|jsenter|barrier|keep)$/.test(v.op)
        )
          return busy(s, false);
        if (v.ty === "ghost" || GHOST_STATEMENTS.has(v.op) || !/load/.test(v.op)) continue;
        const at = T.sum([[m.term(s, v.args[0]), 1n]], v.imm),
          k = texts.findIndex(t => t && T.sub(at, t).op === "num"),
          off = k < 0 ? NaN : Number(BigInt.asIntN(64, T.sub(at, texts[k]!).k));
        if (v.aux.shared) return busy(s, false);
        if (
          v.op === "load" &&
          v.aux.w === 1 &&
          k >= 0 &&
          (found ??= { text: k, off, fixed: true }).text === k &&
          found.off === off
        ) {
          found.fixed &&= v.aux.fixed || ![...l.blocks].some(x => x.ins.some(o => writesTo(o, v.aux.place)));
          if (s.byte) s.phis.set(v, s.byte);
          else s.byte = m.anew(s, v);
        } else m.anew(s, v);
      }
      const t = b.term,
        fork = (c: T.Term, yes: boolean, to: Block) => {
          const o = {
            ...s,
            phis: new Map(s.phis),
            known: s.known.fork(),
            last: (c.op === "not") !== yes ? (c.op === "not" ? c.a[0] : c) : undefined,
          };
          if (o.known.add(c, yes)) go(o, b, to);
        };
      if (t.t === "jmp") go(s, b, t.to);
      else if (t.t === "br") {
        const c = holds(m.term(s, t.c));
        if (b !== head || l.blocks.has(t.a)) fork(c, true, t.a);
        if (b !== head || l.blocks.has(t.b)) fork(c, false, t.b);
      } else if (t.t === "switch") {
        const v = m.term(s, t.v);
        for (const [k, to] of t.cases) {
          fork(T.eq(v, T.num(k)), true, to);
          if (!s.known.add(T.eq(v, T.num(k)), false)) return;
        }
        go(s, b, t.def);
      } else busy(s, true);
    };
    // The test at the start is the one that lower.ts knows.
    if (head.term.t !== "br" || head.succs.every(s => l.blocks.has(s))) continue;
    try {
      walk(start, head);
    } catch {
      continue;
    }
    if (process.env.WHY)
      console.error(
        f.name,
        seen.serial,
        head.pos?.line,
        JSON.stringify({ possible, some, found, goesOn, paths }),
        set.join("").slice(0, 130),
      );
    // To stop at more bytes than needed does no harm.
    if (set.includes(1) && !scanPlan(set.map(x => +!x))) set.fill(1, 128);
    const usual = [...set.keys()].filter(c => /[a-z0-9]/i.test(String.fromCharCode(c)));
    if (
      possible &&
      some &&
      found &&
      usual.every(c => !set[c]) &&
      (seen.up ? !found.off : found.off > -2 && found.off < 1 && !goesOn) &&
      (found.fixed || !goesOn) &&
      !(goesOn && like && seen.numbers.some(([n, v]) => n === like && typeof v === "string")) &&
      (!set.includes(1) ? like : scanPlan(set.map(x => +!x)))
    )
      out.set(seen.serial, { ...found, set, like, stops: [...stops.values()], goesOn });
  }
  return out;
}
