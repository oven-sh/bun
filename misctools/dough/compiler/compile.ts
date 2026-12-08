// The passes, in their order.
import { serialize } from "bun:jsc";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import {
  analyze,
  Block,
  type Data,
  dropEdge,
  effectOf,
  find,
  type Func,
  GHOST_STATEMENTS,
  insides,
  kin,
  MAXPTR,
  numberFrom,
  type Place,
  print,
  same,
  splitEdge,
  spreadCold,
  termUses,
  Val,
} from "./ir.ts";
import { type Idle, idle } from "./idle.ts";
import { life } from "./life.ts";
import { lower, type Summary } from "./lower.ts";
import { rooms } from "./meaning.ts";
import { older } from "./older.ts";
import { type Lin, optimize, rootsOf } from "./opt.ts";
import type { Program } from "./program.ts";
import { type News, prover } from "./prove.ts";
import { copy, keep } from "./strip.ts";
import { CompileError, type Fn, type Pos, show, siteOf, sources } from "./syntax.ts";
import { text } from "./terms.ts";
import { type Custom, read, usual, validate } from "./validate.ts";

/** A cell that the collector has been through is handed to it again. */
function expandBarriers(p: Program, f: Func) {
  for (const b of [...f.blocks])
    for (let cur = b, i; (i = cur.ins.findIndex(v => v.op === "barrier")) >= 0;) {
      const v = cur.ins[i],
        pos = v.pos,
        out: Val[] = [],
        remember = p.get("foreign", "remember", pos);
      const load = (layout: string, name: string, base: Val, owner: Val, more: object) => {
        const [l, fl] = p.field(p.get("layout", layout, pos), name)!,
          lo = p.offsetOf(l, fl),
          w = p.sizeOf(fl);
        const x = Object.assign(new Val("load", "int", [base], pos), {
          imm: BigInt(lo),
          g: [owner],
          block: cur,
          aux: { w, place: { family: l.name, lo, hi: lo + w }, fixed: fl.fixed, name: `${l.name}.${name}`, ...more },
        });
        out.push(x);
        return x;
      };
      const vm = load("Global", "vm", v.args[2], v.args[2], {
        ref: { k: "ref", layout: p.get("layout", "Machine", pos), optional: false },
        life: "thread",
        range: [4096n, MAXPTR],
      });
      const c = Object.assign(
          new Val(
            "le",
            "bool",
            [load("Cell", "color", v.args[0], v.g[0], {}), load("Machine", "black", vm, vm, {})],
            pos,
          ),
          { block: cur },
        ),
        slow = new Block(),
        rest = new Block();
      rest.ins = cur.ins.slice(i + 1);
      rest.term = cur.term;
      rest.preds = [cur, slow];
      rest.pos = slow.pos = pos;
      for (const x of rest.ins) x.block = rest;
      for (const s of rest.succs) s.preds[s.preds.indexOf(cur)] = rest;
      slow.ins = [
        Object.assign(new Val("call", "none", [vm, v.args[0]], pos), {
          block: slow,
          g: [vm, v.g[0]],
          aux: {
            symbol: remember.symbol,
            effect: remember.effect,
            writes: [out[1].aux.place],
            name: remember.name,
            checked: true,
            dirty: false,
          },
        }),
      ];
      slow.cold = true;
      slow.preds = [cur];
      slow.term = { t: "jmp", to: rest };
      cur.ins = [...cur.ins.slice(0, i), ...out, c];
      cur.term = { t: "br", c, a: slow, b: rest, pos };
      f.blocks.push(slow, rest);
      cur = rest;
    }
  analyze(f);
}

/** What only leads to a return returns itself. A call that is the last thing a function does, and gets nothing of its frame, becomes a jump. */
export function tails(f: Func, alike = (symbol: string) => true) {
  const real = (v: Val) => v.ty !== "ghost" && !GHOST_STATEMENTS.has(v.op) && v.op !== "narrow" && v.op !== "cast";
  const local = (v: Val, seen = new Set<Val>()): boolean =>
    !seen.has(v) &&
    (seen.add(v), v.op === "frame" || (!/load|call|sys/.test(v.op) && v.args.some(a => local(a, seen))));
  const isTail = (b: Block, out?: Val) => {
    const v = b.ins.findLast(real);
    return (
      v?.op === "call" &&
      v.aux.checked &&
      !v.aux.framed &&
      alike(v.aux.symbol) &&
      !v.args.some(a => local(a)) &&
      (out ? same(out) === v : v.ty === "none")
    );
  };
  const small = !f.frames.length;
  for (let changed = true; changed;) {
    changed = false;
    for (const to of [...f.blocks]) {
      const t = to.term;
      if (t.t !== "ret" || t.more || to.ins.some(real) || to === f.entry) continue;
      for (const b of [...to.preds]) {
        const out = t.v && (to.phis.includes(same(t.v)) ? same(t.v).args[to.preds.indexOf(b)] : same(t.v));
        if (
          !(small || (b.term.t === "jmp" && (isTail(b, out) || !b.ins.some(real)))) ||
          (b.term.t !== "jmp" && to.preds.length === 1)
        )
          continue;
        const from = b.term.t === "jmp" ? b : splitEdge(b, to);
        if (from !== b) f.blocks.push(from);
        dropEdge(from, to);
        from.term = { ...t, v: out };
        changed = true;
      }
    }
    analyze(f);
  }
  for (const b of f.blocks)
    if (b.term.t === "ret" && !b.term.more && isTail(b, b.term.v)) {
      const k = b.ins.findLastIndex(real),
        v = b.ins[k];
      b.ins.length = k;
      b.term = { t: "tail", symbol: v.aux.symbol, args: v.args, pos: v.pos, own: true };
    }
  analyze(f);
}

export function front(p: Program, data: Map<string, Data>, o: Record<string, string> = {}) {
  const done = new Map<Fn, { f: Func; stats: any; summary: Summary }>(),
    under = new Set<Fn>();
  // While working on some files, what is known of the others comes from the last whole run.
  // With --touch, only what has that line in it, and who calls it if that shows from outside.
  const names = (x: any, out = new Set<string>()): Set<string> => {
    if (typeof x === "string") out.add(x);
    else if (x && typeof x === "object" && !(x instanceof Uint8Array))
      for (const k in x) if (k !== "pos") names(x[k], out);
    return out;
  };
  const fns = o.touch
      ? ([...p.decls.values()].filter(d => d.k === "fn") as Fn[]).map(
          d => [d, names([d.body, d.requires, d.ensures])] as const,
        )
      : [],
    reached = new Set<Fn>(),
    [where, line] = o.touch?.split(":") ?? [];
  const touch = (d: Fn, shows: boolean) => {
      if (d.entry) reached.add(d);
      if (shows || !d.entry)
        for (const [u, uses] of fns)
          if (uses.has(d.name) && !seen.has(u)) {
            seen.add(u);
            touch(u, false);
          }
    },
    seen = new Set<Fn>();
  const hit = [...p.decls.values()].findLast(d => d.pos.file === where && d.pos.line <= +line);
  if (hit?.k === "fn") touch(hit, hit.pos.line === +line);
  const some = o.files?.split(","),
    wanted = (e: Fn) => (hit?.k === "fn" ? reached.has(e) : !some || some.some(x => e.pos.file.startsWith(x))),
    known = some && JSON.parse(readFileSync(o.known, "utf8"), (k, v) => (k === "hi" && v === null ? Infinity : v));
  const asWritten = (entry: Fn, from?: Pos, idles?: Map<number, Idle>) => {
    try {
      return first(entry, from, false, idles);
    } catch (e: any) {
      if (e.rule !== "unasked" || e.of) throw e;
      try {
        under.delete(entry);
        return first(entry, from, true, idles);
      } catch (e: any) {
        throw Object.assign(e, { of: entry });
      }
    }
  };
  // Loops pass over what they have nothing to do for, as far as that can be proved as well.
  // What is called often is written out where it is called, as far as that can be proved.
  const opened = new Set<string>(
      o.inline && !o.plain && existsSync(o.inline) ? JSON.parse(readFileSync(o.inline, "utf8")) : [],
    ),
    shut = new Set<Fn>();
  const one = (entry: Fn, from?: Pos) => {
    if (under.has(entry) && !done.has(entry)) throw new CompileError(from!, `"${entry.name}" calls itself`, "progress");
    for (;;)
      try {
        return skipping(entry, from);
      } catch (e: any) {
        under.delete(entry);
        if (
          !(e instanceof CompileError) ||
          shut.has(entry) ||
          ![...opened].some(s => s.startsWith(`${entry.entry!.symbol} `))
        )
          throw e;
        if (o.idle) console.error(`${entry.name}: ${show(e.pos)}: ${e.message}`);
        let at: Pos | undefined = e.pos;
        while (at && !opened.delete(siteOf(entry.entry!.symbol, at))) at = at.via;
        if (!at) shut.add(entry);
        under.delete(entry);
      }
  };
  const skipping = (entry: Fn, from?: Pos) => {
    try {
      return asWritten(entry, from);
    } catch (e: any) {
      if (e.idles?.of !== entry) throw e;
      const all: Map<number, Idle> = e.idles.all,
        tried = (some: Map<number, Idle>) => {
          under.delete(entry);
          done.delete(entry);
          try {
            return asWritten(entry, from, some);
          } catch (e: any) {
            if (!(e instanceof CompileError) || !some.size) throw e;
            if (o.idle) console.error(`${entry.name}: ${e.pos && show(e.pos)}: ${e.message}`);
          }
        };
      let best = tried(all);
      if (best) return best;
      const some = new Map<number, Idle>();
      best = tried(some)!;
      if (all.size > 1)
        for (const [k, x] of all) {
          const r = tried(some.set(k, x));
          if (r) best = r;
          else some.delete(k);
        }
      under.add(entry);
      done.set(entry, best);
      return best;
    }
  };
  const first = (entry: Fn, from?: Pos, wary = false, idles?: Map<number, Idle>) => {
    if (done.has(entry)) return done.get(entry)!;
    if (under.has(entry)) throw new CompileError(from!, `"${entry.name}" calls itself`, "progress");
    under.add(entry);
    const f = lower(
        p,
        entry,
        data,
        (fn, pos) =>
          o.alone && !under.has(fn)
            ? { effect: "quiet", writes: [], families: [], dirty: true, asks: true }
            : !wanted(fn)
              ? known[fn.name]
              : one(fn, pos).summary,
        idles,
        shut.has(entry) ? undefined : opened,
      ),
      t0 = performance.now(),
      shown = !o.only || entry.name.includes(o.only.replace("=", "")),
      opt = optimize(
        f,
        () => {
          life(f, true);
          keep(f);
        },
        f => life(f, false),
        wary,
      );
    if (o.ir && shown) console.log(print(f));
    const found = idles || o.plain ? new Map<number, Idle>() : idle(f, data);
    if (o.idle)
      for (const [k, x] of found)
        console.error(
          `${entry.name}: loop ${k} ${x.goesOn ? "goes on" : "ends"} at ${JSON.stringify(String.fromCharCode(...[...x.set.keys()].filter(c => x.set[c] && c < 128)))}${x.set[200] ? " and above" : ""} ${x.like ?? ""} ${x.stops}`,
        );
    if (found.size) throw { idles: { of: entry, all: found } };
    life(f, true);
    expandBarriers(p, f);
    opt.rounds();
    if (f.blocks.length < 300)
      for (const [b, yes] of prover(p, f).decide()) {
        const t = b.term as any;
        dropEdge(b, yes ? t.b : t.a);
        b.term = { t: "jmp", to: yes ? t.a : t.b };
      }
    analyze(f);
    opt.rounds();
    spreadCold(f);
    analyze(f);
    f.dirty = false;
    life(f, true, false);
    const t1 = performance.now(),
      final = prover(p, f),
      t2 = performance.now();
    if (o.final && shown) console.log(print(f, o.final !== "bare"));
    final.check();
    f.told = final.told();
    opt.dead(true);
    keep(f);
    // The caller knows what it has given to be written, and sees nothing of what is gone on return.
    const unseen = (view: Val) => rootsOf(view).every(r => r.aux.family === "*given" || r.aux.life === "block");
    const all = f.blocks.flatMap(b => b.ins),
      places = new Map(
        all
          .flatMap(
            v =>
              (/store$/.test(v.op)
                ? v.g[0].op === "row" && unseen(v.g[0].g[0])
                  ? []
                  : (v.aux.parts ?? [v.aux.place])
                : (v.aux?.writes ?? []).filter((q: any) => !q.through || !unseen(find(q.through)))) as Place[],
          )
          .filter(q => !/^(stack \d+|out \d+|bytes:(\*given|fresh|fresh bytes|scratch \d+))$/.test(q.family))
          .map(({ family, lo, hi, weak }) => ({ family, lo, hi, weak }))
          .map(q => [`${q.family} ${q.lo} ${q.hi}`, q]),
      );
    // If every way through waits for an answer from outside.
    const silent = new Set<Block>(),
      walk = (b: Block): boolean =>
        !silent.has(b) &&
        (silent.add(b),
        !b.ins.some(v => v.aux?.asks) && (b.term.t === "ret" || b.term.t === "tail" || b.succs.some(walk)));
    const summary: Summary = {
      hears: all.some(v => (/load/.test(v.op) && v.aux.shared) || v.aux?.hears),
      throws: f.throws,
      asks: !walk(f.entry),
      leadsInto: f.leadsInto,
      effect: (["js", "gc"] as const).find(e => all.some(v => effectOf(v) === e)) ?? "quiet",
      writes: [...places.values()],
      families: [...new Set(all.filter(v => v.op === "changed").map(v => v.aux.family as string))],
      dirty: f.dirty,
    };
    return done
      .set(entry, {
        f,
        stats: {
          ...final.stats,
          ms: Math.round(performance.now() - t0),
          before: Math.round(t1 - t0),
          infer: Math.round(t2 - t1),
        },
        summary,
      })
      .get(entry)!;
  };
  const said = new Set<string>();
  for (const e of p.entries)
    if (wanted(e))
      if (!o.only || (o.only[0] === "=" ? e.name === o.only.slice(1) : e.name.includes(o.only)))
        try {
          one(e);
        } catch (x: any) {
          if (!o.each) throw x;
          under.clear();
          let text =
            x instanceof CompileError
              ? `${show(x.pos)}: ${x.message} [${x.rule}]`
              : String(x.stack).split("\n").slice(0, 5).join("\n");
          for (let v = x.pos?.via; v; v = v.via) text += ` < ${show(v)}`;
          if (!said.has(text)) console.error(`${e.name}: ${text}`);
          said.add(text);
        }
  if (said.size) process.exit(1);
  if (hit?.k === "fn")
    for (const e of reached) if (JSON.stringify(one(e).summary) !== JSON.stringify(known[e.name])) touch(e, true);
  if (o.known && !some)
    writeFileSync(o.known, JSON.stringify(Object.fromEntries([...done].map(([e, x]) => [e.name, x.summary]))));
  return [...done.values()];
}

/** What the machine holds of a function, without anything that leads back into it. */
function flat(f: Func) {
  const vals = new Map<number, object>(),
    real = (v: Val) => v.ty !== "ghost" && !GHOST_STATEMENTS.has(v.op),
    later: Val[] = [],
    id = (v: any): any => (
      v instanceof Val && !vals.has(v.id) && (vals.set(v.id, {}), later.push(v)),
      v instanceof Val || v instanceof Block ? v.id : Array.isArray(v) ? v.map(id) : v
    );
  const blocks = f.blocks.map(b => ({
      id: b.id,
      cold: b.cold,
      weight: b.weight,
      pos: b.pos,
      phis: id(b.phis.filter(real)),
      ins: id(b.ins.filter(real)),
      preds: id(b.preds),
      term: Object.fromEntries(Object.entries(b.term).map(([k, x]) => [k, id(x)])),
    })),
    params = id(f.params);
  const some = (aux: any) => ({
    ...Object.fromEntries(
      "w name lo hi signed place table set plan symbol fixed padding bytes checked bool effect range aligned wraps shared once page frozen"
        .split(" ")
        .filter(k => k in aux)
        .map(k => [k, aux[k]]),
    ),
    ref: aux.ref && { layout: { lives: aux.ref.layout.lives } },
  });
  const describe = () => {
    for (let v; (v = later.pop());)
      Object.assign(vals.get(v.id)!, {
        id: v.id,
        op: v.op,
        ty: v.ty,
        imm: v.imm,
        pos: v.pos,
        block: v.block?.id,
        args: id(v.args),
        aux:
          v.aux instanceof Object && v.op !== "frame"
            ? { ...some(v.aux), fleeting: !!(v.aux.shared || v.aux.page || v.g[0]?.aux?.slack || v.g[0]?.aux?.lead) }
            : v.aux,
      });
  };
  describe();
  const sums = (l: Lin[]) => l.map(x => [x.c, [...x.t].map(([v, k]) => [id(v), k])]),
    news = (n: News) => [sums(n.facts), sums(n.differ), n.conds.map(([c, yes]) => [id(c), yes])],
    told = [...f.told].map(([b, t]) => [b, t.up, news(t.start), news(t.end)]);
  const room = rooms(f).map(r => ({ ...r, home: r.home.id, start: id(r.start), size: id(r.size) }));
  describe();
  return {
    room,
    gone: f.gone,
    name: f.name,
    symbol: f.symbol,
    base: f.base,
    entry: f.entry.id,
    frames: f.frames,
    reserve: f.reserve,
    old: f.old,
    arm: f.arm,
    blocks,
    params,
    told,
    vals: [...vals.values()],
  };
}

export function compile(p: Program, o: Record<string, string>) {
  const x = prepare(p, o);
  if (x) finish(x, o);
}
export function prepare(p: Program, o: Record<string, string>) {
  if (o.out) rmSync(o.out, { force: true });
  const data = new Map<string, Data>(),
    all = front(p, data, o);
  for (const { f, stats } of all) console.error(`${f.name}: ${f.blocks.length} blocks, ${JSON.stringify(stats)}`);
  console.error(`lines: ${JSON.stringify(p.lines)}`);
  let proved = all.map(x => x.f);
  // The processor forgets where to return to while the system runs. What asks the system, and only we call, is jumped to and jumps back.
  const open = new Set([
      ...(p.exported ?? []),
      ...proved
        .map(f => f.symbol)
        .concat("Dough_swap", "Dough_begin", "Dough_trap")
        .filter(s => !/^Dough_(p_|release_)/.test(s)),
    ]),
    values = proved.flatMap(f => f.blocks.flatMap(b => b.ins));
  if (o.seal && p.exported) {
    const used = new Set([...open, ...values.filter(v => v.op === "sym").map(v => v.aux)]);
    for (const s of used)
      for (const b of proved.find(f => f.symbol === s)?.blocks ?? []) {
        for (const v of b.ins) if (v.op === "call") used.add(v.aux.symbol);
        if (b.term.t === "tail") used.add(b.term.symbol);
      }
    proved = proved.filter(f => used.has(f.symbol));
  }
  const asking = new Set<string>(),
    asks = (s: string) => asking.has(s);
  for (const f of proved)
    if (f.blocks.some(b => b.ins.some(v => v.op === "sys" || (v.op === "call" && asks(v.aux.symbol)))))
      asking.add(f.symbol);
  const plain = (f: Func) =>
    !f.reserve && !f.blocks.some(b => b.term.t === "tail" || b.ins.some(v => /^(sp|jsenter)$/.test(v.op)));
  const backs = new Set(
    o.seal && o.cpu !== "arm64" && !o.c
      ? proved
          .filter(
            f =>
              !open.has(f.symbol) &&
              !values.some(v => v.op === "sym" && v.aux === f.symbol) &&
              plain(f) &&
              asks(f.symbol),
          )
          .map(f => f.symbol)
      : [],
  );
  proved.forEach(f => tails(f, s => backs.has(s) === backs.has(f.symbol)));
  const newer = o.cpu !== "both" ? [] : proved.map(f => Object.assign(copy(f), { symbol: `${f.base}.new` }));
  const arm = o.cpu === "arm64";
  if (o.cpu)
    for (const f of proved) {
      f.arm = arm;
      f.old = !arm;
      older(f, data);
    }
  if (!o.out && !o.c && !o.bare) return;
  const named = (name: string) => p.constant({ k: "name", name, pos: all[0].f.entry.pos! } as any);
  const topCallFrame = p.decls.has("TOP_CALL_FRAME") ? Number(named("TOP_CALL_FRAME")) : 0;
  if (p.decls.has("ENTRY_AS_EXPECTED") && !named("ENTRY_AS_EXPECTED"))
    throw new Error("the engine is entered differently");
  return { data, topCallFrame, once: proved.length, given: [...proved, ...newer], open, backs };
}
export function finish(all: NonNullable<ReturnType<typeof prepare>>, o: Record<string, string>): void {
  const { data, topCallFrame, once, given, open, backs } = all;
  // The back end shares nothing with what has been proved. All that it says is read once, into numbers.
  const job = `${o.out ?? o.c ?? `/tmp/dough-${process.pid}`}.job`,
    newer = given.slice(once),
    arm = o.cpu === "arm64";
  let proved = given.slice(0, once);
  writeFileSync(
    job,
    new Uint8Array(
      serialize({
        o,
        data,
        kin,
        insides,
        sources,
        next: numberFrom(),
        topCallFrame,
        open,
        backs,
        once,
        funcs: given.map(flat),
      }),
    ),
  );
  const back = Bun.spawnSync([process.execPath, `${import.meta.dir}/back.ts`, job], {
    stdout: o.bare ? "inherit" : "ignore",
  });
  rmSync(job);
  if (back.exitCode !== 0)
    throw new Error(
      `the back end has failed: ${/^\w*[eE]rror: (.*)/m.exec(back.stderr.toString())?.[1].slice(0, 900)}`,
    );
  console.error(
    back.stderr
      .toString()
      .trimEnd()
      .replace(/[^\n -~]/g, "?")
      .replace(/^/gm, "| "),
  );
  if (!o.out) return;
  const said = JSON.parse(readFileSync(o.out + ".claims", "utf8")),
    made = readFileSync(o.out + ".tmp"),
    whole = (x: unknown) => {
      if (!Number.isSafeInteger(x) || Math.abs(x as number) >= 1 << 28)
        throw new Error(`the back end says ${x} for a number`);
      return (x as number) + 0;
    },
    list = (x: unknown): any[] => {
      if (!Array.isArray(x)) throw new Error("the back end gives no list");
      return x;
    };
  rmSync(o.out + ".claims");
  rmSync(o.out + ".tmp");
  const pairs = <R,>(x: unknown, of: (y: unknown) => R) => list(x).map(([n, v]): [number, R] => [whole(n), of(v)]),
    asIs = (x: unknown) => x,
    wholes = (x: unknown) => list(x).map(whole);
  const compiled = list(said.of).map(c => ({
    k: whole(c.k),
    start: whole(c.start),
    depth: whole(c.depth),
    top: whole(c.top),
    objects: wholes(c.objects),
    door: c.door && [whole(c.door[0]), whole(c.door[1])],
    early: list(c.early).map(wholes),
    hints: list(c.hints).map(h => ({
      block: whole(h.block),
      at: whole(h.at),
      low: whole(h.low),
      stage: whole(h.stage),
      regs: pairs(h.regs, asIs),
      cells: pairs(h.cells, asIs),
      same: pairs(h.same, asIs),
      facts: list(h.facts).map(([c, y]): [unknown, boolean] => [c, y === true]),
      loads: wholes(h.loads),
      reads: list(h.reads ?? []),
    })),
  }));
  if (new Set(compiled.map(c => c.k)).size !== compiled.length || proved.some((_, k) => !compiled.some(c => c.k === k)))
    throw new Error("the back end has not made everything once");
  proved = compiled.map(c => given[c.k]);
  const twice = new Set(proved.filter(f => newer.includes(f)).map(f => f.base));
  for (const f of proved)
    if (twice.has(f.base)) {
      const to = (s: string) => (twice.has(s) ? s + (f.old ? ".old" : ".new") : s);
      f.symbol = to(f.base);
      for (const b of f.blocks) {
        for (const v of b.ins) if (v.op === "call") v.aux = { ...v.aux, symbol: to(v.aux.symbol) };
        if (b.term.t === "tail") b.term = { ...b.term, symbol: to(b.term.symbol) };
      }
    }
  if (twice.size)
    console.error(
      `twice: ${proved
        .filter(f => newer.includes(f))
        .map(f => f.name)
        .join(" ")}`,
    );
  const refused: string[] = [];
  const tried = <R,>(f: Func, run: () => R) => {
    try {
      return run();
    } catch (e: any) {
      if (!o.each) throw e;
      refused.push(f.base);
      console.error(e.message);
    }
  };
  const begins = compiled.map(c => c.door?.[0] ?? c.start),
    owner = (at: number) => begins.findLastIndex(x => x <= at),
    l = said.linked;
  const outside = new Set(
    proved.flatMap(f =>
      f.blocks.flatMap(b =>
        [...[...b.phis, ...b.ins].flatMap(v => [v, ...v.args]), ...termUses(b.term)]
          .map(v => (v.op === "call" ? v.aux.symbol : same(v).op === "sym" ? same(v).aux : ""))
          .concat(b.term.t === "tail" ? b.term.symbol : ""),
      ),
    ),
  );
  // What nobody else can call is called as it suits. The door to one of two takes rax.
  const customs = new Map<string, Custom>(
      list(said.customs).map(([name, args, results, keeps, back]) => [
        `${name}`,
        { args: wholes(args), results: wholes(results), keeps: wholes(keeps), back: back === true },
      ]),
    ),
    taken = new Set(
      proved.flatMap(f =>
        f.blocks.flatMap(b =>
          [...[...b.phis, ...b.ins].flatMap(v => v.args), ...termUses(b.term)].map(v =>
            same(v).op === "sym" ? same(v).aux : "",
          ),
        ),
      ),
    );
  for (const [name, c] of customs) {
    const seen = !o.seal || open.has(name) || taken.has(name),
      n = usual(arm),
      apart = (x: number[], end: number) => new Set(x).size === x.length && x.every(r => r >= 0 && r < end && r !== 4);
    if (
      arm ||
      !proved.some(f => f.base === name) ||
      !apart(c.args, 16) ||
      !apart(c.results, 16) ||
      c.results.length !== 2 ||
      !apart(c.keeps, 32) ||
      (twice.has(name) && [...c.args, ...c.keeps].includes(0)) ||
      (seen &&
        (c.back || `${c.args} ${c.results}` !== `${n.args} ${n.results}` || n.keeps.some(r => !c.keeps.includes(r))))
    )
      throw new Error(`${name} cannot be called like that`);
  }
  const custom = (symbol: string) => customs.get(proved.find(f => f.symbol === symbol)?.base ?? symbol) ?? usual(arm);
  const check = (bytes: Uint8Array, only?: number) => {
    // Only what has been given a name for the outside can be called from there.
    const object = read(
        Buffer.from(bytes),
        arm,
        data,
        new Set([...proved.map(f => f.symbol), ...twice]),
        outside,
        s => !o.seal || open.has(s),
        only === undefined ? undefined : [begins[only], begins[only + 1] ?? l.end],
      ),
      seen = new Set<number>();
    const stats = compiled.map(
      (c, i) =>
        (only ?? i) === i &&
        tried(
          proved[i],
          () =>
            (process.env.SLOW && console.error(proved[i].name, Math.round(performance.now())), 0) ||
            validate(proved[i], object, data, c, proved[i].told, custom, topCallFrame, seen),
        ),
    );
    if (refused.length) throw refused;
    for (const [i, c] of compiled.entries())
      if (twice.has(proved[i].base) && !proved[i].old && (only ?? i) === i) {
        const from = (at: number, n: number) =>
            Array.from({ length: n }, () => {
              const i = object.code.get(at)!;
              seen.add(at);
              at = i.next;
              return i;
            }),
          [door, other] = c.door,
          is = [...from(door, 2), ...from(other, 6)],
          old = `${proved[i].base}.old`;
        const says = is.map(i =>
          [
            i.section === object.code.get(c.start)!.section ? i.op : "elsewhere",
            ...i.a.map(a => (a.mem ? `${a.w} ${text(a.mem([]))}` : a.imm ? text(a.imm) : (a.far ?? a.to))),
          ].join(" "),
        );
        const wanted = [
          "cmp 1 &Dough_cpu 0x2",
          `jne ${other}`,
          "cmp 1 &Dough_cpu 0x1",
          `je ${old}`,
          "inc 1 sum(1*&Dough_cpu, 0x1)",
          `jne ${old}`,
          "call Dough_choose",
          `jmp ${old}`,
        ];
        if (
          object.address.get(`&${proved[i].base}`) !== door ||
          is[1].next !== c.start ||
          wanted.some((w, i) => says[i] !== w)
        )
          throw new Error(`the door of ${proved[i].name}: ${says}`);
      }
    const unseen = [...object.code.values()].find(
      i => !seen.has(i.at) && i.op !== "nop" && !(/^(jmp|b)$/.test(i.op) && i.a[0].to === i.at),
    );
    if (unseen) throw new Error(`nothing leads to ${unseen.text}`);
    return { object, stats };
  };
  const t0 = performance.now();
  let good: ReturnType<typeof check>;
  try {
    good = check(made);
  } catch (e) {
    if (e !== refused) throw e;
    if (o.plainly || process.env.AGAIN) process.exit(1);
    // What cannot be seen through is made once more, as it is written.
    const plain = (s: string) => s.replace(/\.(old|new)$/, "");
    for (const f of given) {
      f.symbol = newer.includes(f) ? `${f.base}.new` : f.base;
      for (const b of f.blocks) {
        for (const v of b.ins) if (v.op === "call") v.aux = { ...v.aux, symbol: plain(v.aux.symbol) };
        if (b.term.t === "tail") b.term = { ...b.term, symbol: plain(b.term.symbol) };
      }
    }
    return finish(all, { ...o, trainer: "", plainly: refused.join(" ") });
  }
  console.error(
    `valid: ${JSON.stringify(good.stats)}, ${good.object.code.size} instructions, ${Math.round(performance.now() - t0)} ms`,
  );
  // Nothing calls itself, so the stack that is needed is known. What is written by hand takes 48 bytes at most.
  const deep = new Map<string, number>(),
    depth = (s: string): number => {
      const i = proved.findIndex(f => f.symbol === s);
      if (i < 0) return twice.has(s) ? Math.max(48, depth(`${s}.old`), depth(`${s}.new`)) : 48;
      if (!deep.has(s)) {
        const { frame, alone } = good.stats[i] as any;
        deep.set(
          s,
          Math.max(
            alone,
            ...proved[i].blocks.flatMap(b => [
              ...b.ins.filter(v => v.op === "call").map(v => frame + depth(v.aux.symbol)),
              b.term.t === "tail" ? depth(b.term.symbol) : 0,
            ]),
          ),
        );
      }
      return deep.get(s)!;
    };
  console.error(`stack: at most ${Math.max(...proved.map(f => depth(f.symbol)))} bytes`);
  if (o.mutate) {
    // Does the validator notice when the back end is wrong? One bit at a time.
    const { elf } = require("./elf.ts"),
      [n, seed] = o.mutate.split(",").map(Number),
      filled = new Set(arm ? [] : l.relocs.flatMap(r => [0, 1, 2, 3].map(k => r.at + k))),
      starts = [...good.object.code.values()],
      own = l.relocs.filter(r => r.at < l.end);
    let s = seed,
      missed = 0;
    const random = (k: number) => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 6) % k,
      user = (sym: string) => owner(own.find(r => r.sym === sym)!.at);
    for (let k = 0; k < n;) {
      const code = [...l.text],
        rodata = [...l.rodata],
        relocs = l.relocs.map(r => ({ ...r })),
        jumps = l.dataRelocs.map(r => ({ ...r })),
        kind = +(process.env.KIND ?? random(20)),
        pick = () => relocs[l.relocs.indexOf(own[random(own.length)])];
      let what: string, whose: number;
      if (kind === 0) {
        const r = pick();
        r.addend += 1 << random(4);
        what = `addend at ${r.at.toString(16)}`;
        whose = owner(r.at);
      } else if (kind === 1) {
        const r = pick(),
          to = pick().sym;
        if (to === r.sym) continue;
        r.sym = to;
        what = `symbol at ${r.at.toString(16)}`;
        whose = owner(r.at);
      } else if (kind === 2) {
        const at = random(rodata.length),
          in_ = l.syms.find(x => x.section === 2 && x.at <= at && at < x.at + x.size);
        if (!in_ || (in_.name.startsWith(".Lj") && !arm)) continue;
        rodata[at] ^= 1 << random(8);
        what = `constant ${in_.name}`;
        whose = user(in_.name);
      } else if (kind === 3) {
        if (arm || !jumps.length) continue;
        const r = jumps[random(jumps.length)],
          to = jumps[random(jumps.length)].addend;
        if (to === r.addend) continue;
        whose = owner(r.addend);
        r.addend = to;
        const in_ = l.syms.find(x => x.section === 2 && x.at <= r.at && r.at < x.at + x.size);
        what = `jump table ${in_.name}, entry ${(r.at - in_.at) / 8}`;
      } else {
        const at = random(l.end),
          i = starts.find(i => i.at <= at && at < i.next);
        if (!i || filled.has(at) || i.op === "nop") continue;
        code[at] ^= 1 << random(8);
        what = i.text;
        whose = owner(at);
      }
      k++;
      try {
        const r = check(elf({ ...l, text: code, rodata, relocs, dataRelocs: jumps }, arm), whose),
          now = r.object.code.get(parseInt(what, 16))?.text;
        missed++;
        console.log(now === what ? `accepted: the same instruction ${now}` : `accepted: ${what}  =>  ${now}`);
      } catch {}
    }
    console.log(`${n - missed} of ${n} refused`);
    return;
  }
  writeFileSync(o.out, made);
}
