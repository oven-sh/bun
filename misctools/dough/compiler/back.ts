// The back end, in a process of its own. Nothing here is believed: it gets a copy of what has been proved, and gives back an object file and claims about it.
import { deserialize, serialize } from "bun:jsc";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { toC } from "./cgen.ts";
import { elf } from "./elf.ts";
import {
  chances,
  type Counters,
  generate,
  guard,
  judged,
  link,
  POLICY,
  type Profile,
  USUAL,
  type World,
} from "./emit.ts";
import { analyze, Block, type Data, find, Func, insides, kin, numberFrom, print, Val } from "./ir.ts";
import { readable } from "./meaning.ts";
import { claimsAt } from "./shape.ts";
import { strip } from "./strip.ts";
import { type Pos, siteOf, sources } from "./syntax.ts";

const job = deserialize(readFileSync(isMainThread ? process.argv[2] : workerData)),
  o: Record<string, string> = job.o,
  data: Map<string, Data> = job.data,
  arm = o.cpu === "arm64";
job.kin.forEach((v: Set<string>, k: string) => kin.set(k, v));
insides.push(...job.insides);
job.sources.forEach((v: string[], k: string) => sources.set(k, v));
numberFrom(job.next);
const read = (x: any): Func => {
  const blocks = new Map<number, Block>(x.blocks.map((b: any) => [b.id, Object.assign(new Block(), b)])),
    vals = new Map<number, Val>(x.vals.map((v: any) => [v.id, Object.assign(new Val(v.op, v.ty, [], v.pos), v)])),
    val = (n: any) => vals.get(n)!,
    to = (n: any) => blocks.get(n)!;
  for (const v of vals.values()) {
    v.args = v.args.map(val);
    v.block = to(v.block);
  }
  for (const b of blocks.values()) {
    const t: any = (b.term = { ...b.term });
    b.phis = b.phis.map(val);
    b.ins = b.ins.map(val);
    b.preds = b.preds.map(to);
    for (const k of ["to", "a", "b", "def"]) if (k in t) t[k] = to(t[k]);
    for (const k of ["c", "v", "more"]) if (k in t) t[k] = val(t[k]);
    t.args &&= t.args.map(val);
    t.cases &&= t.cases.map((c: any) => [c[0], to(c[1])]);
  }
  const f = Object.assign(new Func(x.name, x.symbol, to(x.entry), x.base), {
      blocks: [...blocks.values()],
      params: x.params.map(val),
      frames: x.frames,
      reserve: x.reserve,
      old: x.old,
      arm: x.arm,
    }),
    given = new Set(f.blocks.flatMap(b => [...b.phis, ...b.ins]).map(v => v.id));
  analyze(f);
  strip(f);
  for (const v of vals.values()) v.args = v.args.map(find);
  for (const b of f.blocks)
    for (const v of b.ins)
      if (!given.has(v.id))
        (v as any).claim = [v.op, ...v.args.map(a => (a.isConst ? ["const", `${a.imm}`] : ((a as any).claim ?? a.id)))];
  const sums = (l: any[]) =>
      l
        .map(([c, t]) => ({ c, t: new Map(t.map(([v, k]: any) => [find(val(v)), k])) }))
        .filter((s, i) => s.t.size === l[i][1].length),
    news = ([facts, differ, conds]: any) => ({
      facts: sums(facts),
      differ: sums(differ),
      conds: conds.map(([c, yes]: any) => [find(val(c)), yes]),
    });
  f.told = new Map(x.told.map(([b, up, start, end]: any) => [b, { up, start: news(start), end: news(end) }]));
  const room = x.room.map((r: any) => ({
    ...r,
    home: to(r.home),
    start: find(val(r.start)),
    size: r.size && find(val(r.size)),
  }));
  f.gone = x.gone;
  (f as any).rooms = (b: Block) => readable(f, room, b);
  return f;
};
// Who calls whom. What reaches code that is not ours leaves a record of its frame.
const calls = new Map<string, { to: string; tail: boolean }[]>(
  job.funcs.map((x: any) => {
    const mine = new Set(x.blocks.flatMap((b: any) => b.ins));
    return [
      x.base,
      [
        ...x.vals
          .filter((v: any) => mine.has(v.id) && /^(call|jsenter)$/.test(v.op))
          .map((v: any) => ({ to: v.aux.symbol ?? "?", tail: false })),
        ...x.blocks.filter((b: any) => b.term.t === "tail").map((b: any) => ({ to: b.term.symbol, tail: true })),
      ],
    ];
  }),
);
const inside = new Map<string, boolean>(),
  closed = (s: string): boolean =>
    inside.get(s) ?? inside.set(s, s === "Dough_publish" || !!calls.get(s)?.every(c => closed(c.to))).get(s)!,
  records = new Set(
    [...calls]
      .filter(([, all]) => process.env.RECORDS !== "0" && all.some(c => !c.tail && !closed(c.to)))
      .map(x => x[0]),
  );
const ours = new Set([...calls.keys(), "Dough_publish"].filter(closed));
/** One function, as what can be handed to another thread. */
type Order = { k: number; profile: Profile; stage?: number; judge?: boolean; customs: World["customs"] };
function make(order: Order): ReturnType<typeof attempt> {
  // While working on some functions, the others are taken from an earlier run.
  const x = job.funcs[order.k],
    kept =
      process.env.KEPT &&
      !order.judge &&
      !process.env.FOCUS?.split(",").includes(x.name) &&
      !o.plainly &&
      `${process.env.KEPT}/${x.symbol}-${order.stage}-${Bun.hash(serialize([x.vals.length, x.entry, [...order.customs].filter(([s]) => s === x.base || calls.get(x.base)!.some(c => c.to === s))]))}`;
  if (kept && existsSync(kept)) return deserialize(readFileSync(kept));
  const made = afresh(order);
  if (kept) writeFileSync(kept, new Uint8Array(serialize(made)));
  return made;
}
function afresh(order: Order) {
  const { miss, test, steady } = POLICY;
  if (o.plainly?.split(" ").includes(job.funcs[order.k].base)) Object.assign(POLICY, { miss: 0, test: 0, plain: true });
  try {
    return attempt(order);
  } catch (e: any) {
    if (process.env.ONLY) throw e;
    console.error(`once more, with less: ${e.message}`);
    Object.assign(POLICY, { miss: 0, test: 0, steady: 0 });
    try {
      return attempt(order);
    } catch {
      POLICY.plain = true;
      return attempt(order);
    }
  } finally {
    Object.assign(POLICY, { miss, test, steady, plain: false });
  }
}
function attempt({ k, profile, stage, judge, customs }: Order) {
  if (judge)
    return {
      k,
      c: { f: { base: job.funcs[k].base } },
      kept: judged(read(job.funcs[k]), data, profile, stage!),
      more: [],
    } as never;
  const f = read(job.funcs[k]),
    t0 = performance.now(),
    counters = stage === undefined ? undefined : { stage, all: [] },
    had = new Set(data.keys()),
    c = generate(
      f,
      data,
      { topCallFrame: job.topCallFrame, customs, records, closed: ours },
      profile,
      counters ? 0 : +(o.tries ?? 0),
      counters,
    );
  const hints = counters
    ? []
    : [...c.hints].map(([b, h]) => {
        const { block, claim, same, facts, loads, reads } = claimsAt(b),
          held = (x: typeof h.regs) => x.map(([at, v]) => [at, Array.isArray(v) ? v : claim(v)]);
        return {
          block,
          label: h.label,
          low: h.low,
          stage: h.stage,
          regs: held(h.regs),
          cells: held(h.cells),
          same,
          facts,
          loads,
          reads,
        };
      });
  return {
    k,
    c: { ...c, f: { name: f.name, symbol: f.symbol, base: f.base, old: f.old, arm: f.arm } as Func, hints },
    counted: counters?.all,
    more: [...data].filter(([name]) => !had.has(name)),
    said: `${f.name}: cost ${c.cost.toFixed(1)}, ${c.code.length} instructions, ${Math.round(performance.now() - t0)} ms`,
  };
}
if (process.env.KEEP_JOB && isMainThread) writeFileSync(process.env.KEEP_JOB, readFileSync(process.argv[2]));
if (process.env.AGAIN && isMainThread && existsSync(process.env.AGAIN + ".tmp")) {
  for (const e of [".tmp", ".claims"]) writeFileSync(o.out + e, readFileSync(process.env.AGAIN + e));
  process.exit(0);
}
if (process.env.ONLY) {
  console.log(
    (x => x.said ?? (x as any).kept.join(" "))(
      make({
        k: job.funcs[process.env.LAST ? "findLastIndex" : "findIndex"]((x: any) => x.name === process.env.ONLY),
        profile: JSON.parse(readFileSync(process.env.PROFILE ?? o.profile, "utf8")),
        customs: new Map(),
        stage: process.env.STAGE ? +process.env.STAGE : undefined,
        judge: !!process.env.JUDGE,
      }),
    ),
  );
  process.exit(0);
}
if (!isMainThread) {
  parentPort!.on("message", (m: Order) => {
    try {
      parentPort!.postMessage(make(m));
    } catch (e: any) {
      parentPort!.postMessage({ error: `${job.funcs[m.k].name}: ${e.stack}` });
    }
  });
  await new Promise(() => {});
}
const hands =
  job.funcs.length < 24
    ? []
    : Array.from(
        { length: +(process.env.HANDS ?? Math.min(16, availableParallelism())) },
        () => new Worker(import.meta.path, { workerData: process.argv[2] }),
      );
/** What is called comes before what calls it, which then knows what it leaves alone. */
async function makeAll(orders: Order[], settle: (base: string, made: Made[]) => void = () => {}) {
  const out: Made[] = [],
    base = (m: Order) => job.funcs[m.k].base,
    left = new Map([...Map.groupBy(orders, base)].map(([s, all]) => [s, all.length])),
    height = (s: string): number =>
      calls.has(s)
        ? (heights.get(s) ??
          heights
            .set(
              s,
              job.funcs.find((x: any) => x.base === s).vals.length +
                Math.max(0, ...[...calls].filter(([, all]) => all.some(c => c.to === s)).map(x => height(x[0]))),
            )
            .get(s)!)
        : 0,
    heights = new Map<string, number>();
  const todo = orders.toSorted((x, y) =>
      x.stage ? job.funcs[y.k].vals.length - job.funcs[x.k].vals.length : height(base(y)) - height(base(x)),
    ),
    idle = [...hands],
    done = (m: Order, r: Made) => {
      out.push(r);
      left.set(base(m), left.get(base(m))! - 1);
      if (!left.get(base(m)))
        settle(
          base(m),
          out.filter(x => x.c.f.base === base(m)),
        );
    };
  await new Promise<void>((finished, failed) => {
    const more = () => {
      for (
        let k;
        (!hands.length || idle.length) &&
        (k = todo.findIndex(m => m.stage !== undefined || calls.get(base(m))!.every(c => !left.get(c.to)))) >= 0;
      ) {
        const [m] = todo.splice(k, 1),
          h = idle.pop();
        if (!h) {
          done(m, make(m));
          continue;
        }
        const t0 = performance.now();
        h.once("message", r => {
          if (process.env.SLOW && performance.now() - t0 > 15000)
            console.error(`${base(m)} ${m.stage} ${m.judge}: ${Math.round(performance.now() - t0)} ms`);
          if (r.error) return failed(new Error(r.error.replaceAll("\n", " ")));
          idle.push(h);
          done(m, r);
          more();
        });
        h.postMessage(m);
      }
      if (out.length === orders.length) finished();
    };
    more();
  });
  for (const r of out.sort((x, y) => x.k - y.k)) for (const [name, d] of r.more) data.set(name, d);
  return out;
}
type Made = ReturnType<typeof attempt>;
const upTo = (to: number, from = 0) => Array.from({ length: to - from }, (_, i) => from + i),
  all = () => upTo(job.once).map(k => read(job.funcs[k]));
if (o.bare) for (const f of all()) console.log(print(f));
let profile = o.profile && existsSync(o.profile) ? JSON.parse(readFileSync(o.profile, "utf8")) : {};
if (o.trainer) {
  // The same code, counting which way every branch goes: as it is written, and then in the shape that follows from that. The trainer gets the object and writes the counts.
  // With FOCUS, what is known of the other functions stays.
  const focus = process.env.FOCUS?.split(","),
    mine = (k: number) => !focus || focus.includes(job.funcs[k].name),
    named = (name: string) =>
      upTo(job.once).some(k => mine(k) && new RegExp(`^${job.funcs[k].base} (~|kept [23])`).test(name));
  profile = focus ? Object.fromEntries(Object.entries(profile).filter(([name]) => !named(name))) : {};
  for (const stage of focus ? [2, 3, 4] : [1, 2, 3, 4]) {
    const first = stage === 1,
      made = await makeAll(upTo(job.once).map(k => ({ k, profile, stage: mine(k) ? stage : 1, customs: new Map() }))),
      counted: Counters["all"] = [];
    for (const m of made) {
      for (const i of m.c.code) {
        const at = (i.a[0] as any)?.m;
        if (at?.sym === "Dough_counters") at.disp += 8 * counted.length;
        if (i.note === "count") (i.a[0] as any).imm += BigInt(counted.length * 0x8001);
      }
      counted.push(...m.counted!);
    }
    const l = link(made.map(m => m.c) as any, data, false);
    writeFileSync(o.out + ".train.o", elf(l, arm));
    if (
      Bun.spawnSync([o.trainer, o.out + ".train.o", o.out + ".counts"], { stdout: "inherit", stderr: "inherit" })
        .exitCode
    )
      throw new Error("the trainer has failed");
    const counts = new BigUint64Array(readFileSync(o.out + ".counts").buffer.slice(0));
    counted.forEach(([name, i], k) => {
      if (focus && !named(name)) return;
      const c = (profile[name] ??= first ? [] : {});
      c[i] = (c[i] ?? 0) + Number(counts[k]);
      if (counts[0x8000 + k]) profile[`${name} missed`] = [Number(counts[0x8000 + k])];
    });
    console.error(
      `counted: ${made.reduce((n, m) => n + m.c.code.length, 0)} instructions, ${counted.length} ways, ${Math.round(performance.now())} ms`,
    );
    if (counted.length > 0x8000) throw new Error("too much to count");
    if (stage === 2 || stage === 3)
      for (const m of await makeAll(
        upTo(job.once)
          .filter(mine)
          .map(k => ({ k, profile, stage, judge: true, customs: new Map() })),
      ))
        profile[`${m.c.f.base} kept ${stage}`] = (m as any).kept;
    if (!first) continue;
    for (const c of Object.values(profile) as number[][]) for (let i = 0; i < c.length; i++) c[i] ??= 0;
    // What an instruction of a function weighs: its share of the time of whatever is called from outside and spends the most of it there.
    const own = new Map(
      all().map(f => {
        const { freq } = chances(f, profile),
          to = new Map<string, number>(),
          add = (s: string, n: number) => to.set(s, (to.get(s) ?? 0) + n);
        for (const b of f.blocks) {
          for (const v of b.ins) if (v.op === "call") add(v.aux.symbol, freq.get(b)!);
          if (b.term.t === "tail") add(b.term.symbol, freq.get(b)!);
        }
        return [
          f.base,
          {
            to,
            takes: f.blocks.reduce(
              (n, b) =>
                n +
                freq.get(b)! *
                  (b.ins.length +
                    40 * b.ins.filter(v => v.op === "sys" || (v.op === "call" && !calls.has(v.aux.symbol))).length),
              0,
            ),
          },
        ];
      }),
    );
    for (const door of own.keys())
      if (job.open.has(door) && profile[`${door} entered`]?.[0]) {
        const times = new Map<string, number>(),
          order: string[] = [],
          visit = (s: string) => {
            if (!own.has(s) || times.has(s)) return;
            times.set(s, 0);
            [...own.get(s)!.to.keys()].forEach(visit);
            order.unshift(s);
          };
        visit(door);
        times.set(door, 1);
        for (const s of order)
          for (const [x, n] of own.get(s)!.to) if (times.has(x)) times.set(x, times.get(x)! + n * times.get(s)!);
        const total = order.reduce((n, s) => n + times.get(s)! * own.get(s)!.takes, 15);
        for (const s of order)
          if (profile[`${s} entered`]?.[0])
            profile[`${s} weighs`] = [Math.max(profile[`${s} weighs`]?.[0] ?? 0, times.get(s)! / total)];
      }
    for (const s of own.keys()) profile[`${s} weighs`] ??= [1e-9];
    for (const m of await makeAll(upTo(job.once).map(k => ({ k, profile, stage, judge: true, customs: new Map() }))))
      profile[`${m.c.f.base} kept 1`] = (m as any).kept;
    if (!o.inline || existsSync(o.inline)) continue;
    // What it saves to write a function out where it is called, against what it takes up.
    const funcs = new Map(
        all().map(f => [
          f.base,
          { f, freq: chances(f, profile).freq, size: f.blocks.reduce((n, b) => n + b.ins.length + 1, 0) },
        ]),
      ),
      opened: string[] = [],
      sites = (s: string) => [...calls.values()].flat().filter(c => c.to === s).length;
    for (const [root] of funcs) {
      const look = (s: string, times: number, from: Pos[], tail: boolean) => {
        const { f, freq } = funcs.get(s)!;
        for (const b of f.blocks)
          for (const c of [
            ...b.ins.filter(v => v.op === "call").map(v => ({ to: v.aux.symbol, pos: v.pos, tail: false })),
            ...(b.term.t === "tail" ? [{ to: b.term.symbol, pos: b.term.pos, tail }] : []),
          ]) {
            const h = funcs.get(c.to),
              n = times * freq.get(b)!,
              only = s === root && sites(c.to) === 1 && !job.open.has(c.to);
            if (
              !h ||
              h.f.frames.length ||
              job.backs.has(c.to) ||
              n * (c.tail ? POLICY.taken + 4 : 2 * POLICY.taken + 8) <
                (POLICY.share / profile[`${root} weighs`][0]) * h.size * (only ? 0.05 : 1)
            )
              continue;
            opened.push(siteOf(root, c.pos, ...from));
            console.error(`${root}: ${c.to} is written out`);
            look(c.to, n, [c.pos, ...from], c.tail);
          }
      };
      look(root, 1, [], true);
    }
    writeFileSync(o.inline, JSON.stringify(opened));
    process.exit(0);
  }
  writeFileSync(o.profile, JSON.stringify(profile));
}
if (o.c) {
  writeFileSync(o.c, toC(all(), data, profile, job.open, o.train));
  writeFileSync(o.c.replace(/\.c$/, "-told.c"), toC(all(), data, profile, job.open, undefined, true));
}
if (!o.out) process.exit(0);
// What nobody else can call is called as it suits.
const customs: World["customs"] = new Map(),
  twice = new Set<string>();
if (!arm) {
  const wide = upTo(job.funcs.length, job.once)
      .concat(o.cpu ? [] : upTo(job.once))
      .map(k => read(job.funcs[k])),
    taken = new Set(job.funcs.flatMap((x: any) => x.vals.filter((v: any) => v.op === "sym").map((v: any) => v.aux))),
    hidden = (s: string) => !!o.seal && !job.open.has(s) && !taken.has(s);
  // The upper halves of the vector registers are cleared on the way out. Within, that is left to whoever is last.
  const clean = new Set([...calls.keys()].filter(s => !hidden(s))),
    soiled = new Map<string, number>(),
    from = new Map<string, number[]>([...calls.keys()].map(s => [s, [0, 0]])),
    soils = new Set<string>();
  for (const s of clean) for (const c of calls.get(s) ?? []) if (c.tail) clean.add(c.to);
  const takes = (s: string) =>
      hidden(s) &&
      (clean.has(s) || !closed(s)
        ? from.get(s)![0] < (from.get(s)![0] + from.get(s)![1]) * (soiled.get(s) ?? 0)
        : true),
    taking = new Set<string>();
  for (let round = 0; round < 12; round++)
    for (const f of wide) {
      if (f === wide[0] && round > 5)
        for (const s of from.keys()) {
          if (clean.has(s) && takes(s)) taking.add(s);
          from.set(s, [0, 0]);
        }
      const { freq } = chances(f, profile),
        n = (profile[`${f.base} entered`]?.[0] ?? 0) + 1e-3,
        dirty = new Set<Block>(taking.has(f.base) ? [f.entry] : []),
        exits = [0, 0];
      const through = (b: Block, see = (to: string, d: boolean) => {}) => {
        let d = dirty.has(b);
        for (const v of b.ins) {
          if (v.op === "call") {
            see(v.aux.symbol, d);
            d = soils.has(v.aux.symbol) || (d && closed(v.aux.symbol) && !clean.has(v.aux.symbol));
          }
          d ||= v.ty === "v32";
        }
        return d;
      };
      for (let size = -1; size !== dirty.size;) {
        size = dirty.size;
        for (const b of f.blocks) if (through(b)) b.succs.forEach(s => dirty.add(s));
      }
      for (const b of f.blocks) {
        const see = (to: string, d: boolean) => {
            if (round >= 5 && from.has(to)) from.get(to)![+d] += n * freq.get(b)!;
          },
          d = through(b, see);
        if (b.term.t === "tail") {
          see(b.term.symbol, d);
          exits[+(d || (soiled.get(b.term.symbol) ?? 0) > 0.5)] += freq.get(b)!;
        } else if (b.term.t === "ret") exits[+d] += freq.get(b)!;
      }
      if (round < 6) soiled.set(f.base, exits[1] / (exits[0] + exits[1] + 1e-9));
      if (exits[1] && !clean.has(f.base)) soils.add(f.base);
    }
  for (const s of calls.keys())
    customs.set(s, { ...USUAL, back: job.backs.has(s), soils: soils.has(s), dirty: taking.has(s) || takes(s) });
}
// Twice is what gains enough. Each of the two calls its own kind directly.
const made = await makeAll(
    upTo(job.funcs.length).map(k => ({ k, profile, customs })),
    (s, [x, y]) => {
      const [old, newer] = x.c.f.old ? [x, y] : [y ?? x, y && x],
        both = !!newer && newer.c.cost + 1 < 0.9 * old.c.cost,
        c = customs.get(s);
      if (both) twice.add(s);
      if (!c) return;
      c.keeps = (old.c.keeps ?? c.keeps).filter(r => !both || (r && (newer.c.keeps ?? c.keeps).includes(r)));
      if (old.c.f.old && !both) {
        c.soils = false;
        c.dirty =
          !old.c.code.some(i => i.a.some((a: any) => a.r >= 16)) && calls.get(s)!.every(x => customs.get(x.to)?.dirty);
      }
    },
  ),
  compiled = [...made.slice(job.once).filter(m => twice.has(m.c.f.base)), ...made.slice(0, job.once)];
for (const m of made) console.error(m.said);
for (const { c } of compiled) {
  if (!twice.has(c.f.base)) continue;
  const to = (s: string) => (twice.has(s) ? s + (c.f.old ? ".old" : ".new") : s);
  c.f.symbol = to(c.f.base);
  for (const x of c.code) if (/^(call|jmp|j|pushback)$/.test(x.op)) for (const a of x.a as any[]) a.sym &&= to(a.sym);
  if (!c.f.old) guard(c as any);
}
if (o.bare && o.labels)
  for (const { c } of compiled)
    for (const x of c.labels) if (x.from) console.log(`@ ${c.f.symbol}.${x.name} ${x.from.join(" ")}`);
const l = link(compiled.map(x => x.c) as any, data, !!o.labels, s => job.open.has(s) || !o.seal);
writeFileSync(o.out + ".tmp", elf(l, arm));
writeFileSync(
  o.out + ".claims",
  JSON.stringify({
    linked: o.mutate && l,
    customs: [...customs].map(([s, c]) => [s, c.args, c.results, c.keeps, c.back]),
    of: compiled.map(({ c, k }) => ({
      k,
      start: c.start.at,
      depth: c.depth,
      top: c.top,
      objects: c.objects,
      door: c.door?.map(x => x.at),
      early: (c.early ?? []).map(x => x.map(l => l.at)),
      hints: c.hints.map(h => ({ ...h, at: h.label.at })),
    })),
  }),
);
if (process.env.AGAIN)
  for (const e of [".tmp", ".claims"]) writeFileSync(process.env.AGAIN + e, readFileSync(o.out + e));
process.exit(0);
