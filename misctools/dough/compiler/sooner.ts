// Tests in another order than the program has them. Nothing here is trusted.
// The processor looks at two jumps at a time, of those that it has ever seen taken, and every one of them can be guessed wrong.
import { Block, type Data, dominates, find, type Func, hasEffect, M64, resolve, termUses, Val } from "./ir.ts";
import { cut, holds, inside, junk, type meanings, type Room } from "./meaning.ts";
import { type Chosen, type Copied, HERE, survey } from "./shape.ts";
import * as T from "./terms.ts";

type Odds = { freq: Map<Block, number>; chance: (from: Block, to: Block) => number; missed: (b: Block) => number };
const EFFECT = /^(call|sys|jsenter|v?store|keep)$/,
  LOAD = /^v?load$/,
  FREE = /^(const|sym|frame|vconst|vzero|sp)$/;

export function sooner(
  g: Func & { meanings: ReturnType<typeof meanings>; rooms: (b: Block) => Room[] },
  data: Map<string, Data>,
  odds: () => Odds,
  P: { test: number; taken: number; miss: number; price: number },
) {
  let { freq, chance, missed } = odds();
  const met: Block[] = [];
  const m = g.meanings,
    calm = (b: Block) => b.preds.length === 1 && !b.ins.some(v => EFFECT.test(v.op)),
    forks = (b: Block) => b.term.t === "br" && b.term.a !== b.term.b,
    rare = (b: Block) => (forks(b) ? b.succs.find(s => chance(b, s) < 0.03) : undefined),
    other = (b: Block, s: Block) => b.succs.find(x => x !== s)!;
  const along = (b: Block) => {
      const all: [Copied[], Copied][] = [[[], b]];
      for (; calm(b) && rare(b) && all.length < 5;) {
        const was = b;
        b = other(b, rare(b)!);
        all.push([[...all.at(-1)![0], was], b]);
      }
      return all;
    },
    size = (all: Block[]) =>
      all.reduce(
        (n, b) => n + b.ins.filter(v => !FREE.test(v.op) && v.op !== "same" && v !== (b.term as any).c).length + 1,
        0,
      );
  const make = (op: string, ty: Val["ty"], args: Val[], block: Block, more: object = {}) => {
      const v = Object.assign(new Val(op, ty, args, block.pos ?? g.entry.pos!), { block }, more);
      if (op !== "const") block.ins.push(v);
      return v;
    },
    K = (n: bigint, ty: Val["ty"] = "int") => make("const", ty, [], g.entry, { imm: n });
  const fresh = (like: Copied, from: Block, name: string, cold: boolean): Copied =>
    Object.assign(new Block(), {
      name: `${like.name}!${name}`,
      tag: name,
      starts: like.origin,
      origin: like.origin,
      pos: like.pos,
      cold,
      preds: [from],
    });
  const aim = (b: Copied, from: Block, to: Block) => {
      const t: any = (b.term = { ...b.term });
      for (const k of ["to", "a", "b", "def"]) if (t[k] === from) t[k] = to;
      t.cases &&= t.cases.map((c: any) => [c[0], c[1] === from ? to : c[1]]);
    },
    comes = (b: Block, from: Block, to: Block) => {
      b.preds[b.preds.indexOf(from)] = to;
    },
    fix = (b: Copied) => (b.odds = b.succs.map(s => chance(b, s)));
  /** What can only be reached through `b`, unless ways meet in it. */
  const under = (b: Block) => {
    if (b.preds.length > 1) return [];
    const all = g.blocks.filter(x => dominates(b, x));
    return all.some(x => x.preds.length > 1) ? undefined : all;
  };
  const renamed = (b: Block, to: (v: Val) => Val) => {
    for (const v of b.ins) v.args = v.args.map(to);
    const t: any = (b.term = { ...b.term });
    for (const k of ["c", "v", "more"]) t[k] &&= to(t[k]);
    t.args &&= t.args.map(to);
    for (const s of b.succs)
      b.succs.includes(s) && s.preds.forEach((p, k) => p === b && s.phis.forEach(x => (x.args[k] = to(x.args[k]))));
  };
  const copied = (ins: Val[], into: Block, map: Map<Val, Val>) => {
    for (const v of ins as Chosen[])
      map.set(
        v,
        make(
          v.op,
          v.ty,
          v.args.map(a => map.get(a) ?? a),
          into,
          { imm: v.imm, aux: v.aux, of: v.of, pos: v.pos },
        ),
      );
  };
  const again = (b: Copied, was: Block, from: Block, map = new Map<Val, Val>()): Block => {
    if (b.stands && (b.preds.length > 1 || b.phis.length)) {
      const k = b.preds.indexOf(was);
      b.preds.push(from);
      b.phis.forEach(p => p.args.push(map.get(p.args[k]) ?? p.args[k]));
      return b;
    }
    const c: Copied = Object.assign(new Block(), b, {
      id: new Block().id,
      ins: [],
      preds: [from],
      stands: undefined,
      cold: true,
      odds: b.succs.map(s => chance(b, s)),
    });
    copied(b.ins, c, map);
    const t: any = (c.term = { ...b.term });
    for (const k of ["c", "v", "more"]) t[k] &&= map.get(t[k]) ?? t[k];
    t.args &&= t.args.map((a: Val) => map.get(a) ?? a);
    for (const s of b.succs) aim(c, s, again(s, b, c, map));
    return c;
  };
  const bare = (v: Val): Val => (v.op === "same" ? bare(v.args[0]) : v),
    joined = (b: Copied) => {
      const s: Copied = (b.term as any).to;
      for (const v of s.ins) v.block = b;
      b.ins.push(...s.ins);
      Object.assign(b, { term: s.term, odds: s.odds, early: b.early || s.early });
      for (const x of s.succs) comes(x, s, b);
    };

  /** Of two tests that lead to the same, the one that does so more often comes first. What it reads is kept inside of what there is. */
  const first = (r: Copied, either = false) => {
    if (!forks(r) || rare(r) || !r[HERE]) return;
    for (const yes of [true, false])
      for (const [ifs, end] of either
        ? r.succs[+!yes].succs.map((x): [Copied[], Copied] => [[], x])
        : along(r.succs[+!yes]))
        for (const [guards, last] of along(r.succs[+yes])) {
          const c = (r.term as any).c as Val,
            out: Copied = r.succs[+!yes],
            near = new Set<Block>([...ifs, end, ...guards, last]);
          if (either && !(calm(out) && forks(out) && !out.ins.some(v => LOAD.test(v.op)))) continue;
          if (
            !calm(last) ||
            !forks(last) ||
            !last[HERE] ||
            (guards.length && !either && size(under(out) ?? g.blocks) > 24)
          )
            continue;
          type Hops = [Block, Block][];
          const quiet = (b: Block) => !b.ins.some(v => EFFECT.test(v.op)),
            hops = (b: Block, from: Block) => {
              const all: Hops = [[b, from]];
              for (; b.term.t === "jmp" && quiet(b) && all.length < 3; b = b.term.to) all.push([b.term.to, b]);
              return all;
            },
            before = either ? out : (ifs.at(-1) ?? r),
            one = hops(end, before);
          let two: Hops = [];
          const given = (v: Val, all: Hops): [Val, Hops] => {
            const k = all.findIndex(h => h[0] === bare(v).block);
            return (v = bare(v)).op === "phi" && k >= 0
              ? given(v.args[all[k][0].preds.indexOf(all[k][1])], all.slice(0, k))
              : [v, all.slice(0, k + 1)];
          };
          const alike = (v: Val, w: Val, a = one, b = two): boolean =>
            (([v, a] = given(v, a)), ([w, b] = given(w, b)), v === w) ||
            (v.op === w.op &&
              v.imm === w.imm &&
              (v.isConst ||
                (!/^(phi|param|call|sys|jsenter|sym|frame|vconst|inset|within|stopmask|vop)$/.test(v.op) &&
                  (!LOAD.test(v.op) ||
                    (!v.aux.fleeting &&
                      !w.aux.fleeting &&
                      v.aux.w === w.aux.w &&
                      !v.aux.signed === !w.aux.signed &&
                      (v.aux.fixed || (near.has(v.block) && near.has(w.block))))) &&
                  v.args.every((x, i) => alike(x, w.args[i], a, b)))));
          const same = last.succs.find(x => {
            two = hops(x, last);
            [...one, ...two].forEach(h => near.add(h[0]));
            const join = one.find(h => two.some(o => o[0] === h[0]))?.[0],
              [t, u] = [one, two].map(all => all.at(-1)![0]),
              [a, b] = [t.term, u.term] as any[];
            return join
              ? join.phis.every(p => alike(p, p))
              : quiet(t) &&
                  quiet(u) &&
                  a.t === b.t &&
                  /^(ret|tail)$/.test(a.t) &&
                  a.symbol === b.symbol &&
                  termUses(a).every((v, i) => alike(v, termUses(b)[i]));
          });
          const why = (what: string) => {
            if (process.env.WHY === g.name)
              console.error(`${r.name} ${yes} ${ifs.length} ${guards.length} ${freq.get(r)!.toFixed(3)}: ${what}`);
          };
          if (!same) {
            why(`other ${end.name} ${end.term.t}, ${last.succs.map((x: Copied) => `${x.name} ${x.term.t}`)}`);
            continue;
          }
          const rest = other(last, same),
            [p, q] = [chance(r, out), chance(last, same)];
          // What is known on the way, and what is known where the program gets to the second test.
          const terms = (s: NonNullable<Copied[typeof HERE]>, own = new Map<Val, T.Term>()) => {
            const named = new Map([...s.made].reverse().map(([t, v]) => [find(v), t])),
              of = (v: Chosen): T.Term =>
                own.get(v) ??
                named.get(v) ??
                (v.op === "same"
                  ? of(v.args[0])
                  : v.isConst
                    ? T.num(v.imm & M64)
                    : FREE.test(v.op)
                      ? m.term(s, v.of!)
                      : /^(phi|param|v?load|call|sys|jsenter)$/.test(v.op)
                        ? own.set(v, junk(v.ty === "v16" ? 16 : v.ty === "v32" ? 32 : undefined)).get(v)!
                        : m.term(s, v.of ?? v, v.args.map(of)));
            return of;
          };
          const s = { ...r[HERE], phis: new Map(r[HERE].phis), known: r[HERE].known.fork() },
            read = new Map<Val, T.Term>(),
            now = terms(s, read),
            then = terms(last[HERE]),
            rooms = g.rooms(r.origin!),
            there = (at: T.Term, w: number) =>
              ![...T.atoms(at)].some(a => a.name!.startsWith("frame ")) &&
              rooms.some(x => inside(s.known, x, v => m.term(s, v), at, w));
          const held = (t: T.Term) => {
            const v = s.made.get(t),
              x = v && find(v);
            return x && (x.op === "param" || (dominates(x.block, r) && [...x.block.phis, ...x.block.ins].includes(x)))
              ? x
              : undefined;
          };
          const kept: [Val, Val, Val, Val | undefined, bigint, bigint][] = [],
            asked = holds(now(c));
          const runs = (b: Block, bend: boolean) =>
            b.ins.every(v => {
              if (v.op === "inset") return s.known.between(now(v.args[0]), 0n, T.num(BigInt(v.aux.set.length - 1)));
              if (!LOAD.test(v.op)) return true;
              const w = v.aux.w,
                at = T.sum([[now(v.args[0]), 1n]], v.imm),
                had =
                  s.loads.find(l => l.at === at && l.v.aux.w === w && !l.v.aux.fleeting)?.value ??
                  s.known.table(at, w, true),
                any = () => (read.set(v, had ?? (w > 8 ? junk(w) : cut(junk(), w))), true);
              if (v.aux.signed || v.aux.shared || v.aux.page) return false;
              if (had || there(at, w)) return any();
              const parts: Val[] = [];
              let more = v.imm;
              for (const work = [v.args[0]]; work.length;) {
                const x = work.pop()!;
                if (x.isConst) more += BigInt.asIntN(64, x.imm);
                else if (/^addw?$/.test(x.op) && parts.length + work.length + x.args.filter(a => !a.isConst).length < 3)
                  work.push(...x.args);
                else parts.push(x);
              }
              if (!bend || parts.length !== 2) return false;
              for (const [base, x] of [parts, parts.toReversed()])
                for (const room of rooms) {
                  const all = room.size && m.term(s, room.start) === now(base) && held(m.term(s, room.size)),
                    by = room.hi - BigInt(w) - more;
                  if (!all) continue;
                  const least = T.num((room.lo - more) & M64);
                  if (
                    there(
                      T.sum(
                        [
                          [now(base), 1n],
                          [T.select(T.lt(now(x), least), least, now(x)), 1n],
                        ],
                        more,
                      ),
                      w,
                    ) &&
                    last[HERE]!.known.decide(T.lt(then(x), least), true) === false
                  ) {
                    kept.push([v, base, x, undefined, room.lo - more, more]);
                    return any();
                  }
                  const most = T.sum([[now(all), 1n]], by);
                  if (
                    there(
                      T.sum(
                        [
                          [now(base), 1n],
                          [T.select(T.lt(most, now(x)), most, now(x)), 1n],
                        ],
                        more,
                      ),
                      w,
                    ) &&
                    last[HERE]!.known.decide(T.lt(T.sum([[then(all), 1n]], by), then(x)), true) === false
                  ) {
                    kept.push([v, base, x, all, by, more]);
                    return any();
                  }
                }
            });
          const passes = (b: Block) => s.known.add(holds(now((b.term as any).c)), rare(b) !== b.succs[0]);
          let k = 0;
          while (k < guards.length && runs(guards[k], false)) passes(guards[k++]);
          if (
            !ifs.every(b => {
              if (!runs(b, false)) return false;
              const o = s.known.fork();
              o.add(holds(now((b.term as any).c)), rare(b) === b.succs[0]);
              passes(b);
              return o.decide(asked, true) === yes;
            }) ||
            !guards.slice(k).every(b => runs(b, true) && passes(b)) ||
            !runs(last, true)
          ) {
            why("cannot run");
            continue;
          }
          const bent = new Set(kept.map(x => x[0])),
            rests = (v: Val): boolean => bent.has(v) || (near.has(v.block) && v.op !== "phi" && v.args.some(rests));
          if (
            two.some(([b, from]) =>
              [...b.phis.map(x => x.args[b.preds.indexOf(from)]), ...b.ins, ...termUses(b.term)].some(rests),
            )
          ) {
            why("rests");
            continue;
          }
          if (either) {
            // One test for both: what the first lets through asks once more, and that does not hold up what the second lets through.
            const o = s.known.fork(),
              [x, y] = c.args,
              witness =
                c.op === "inset"
                  ? 0
                  : /^(eq|ne)$/.test(c.op) && (c.op === "ne") === yes
                    ? y.isConst && !y.imm
                      ? 0
                      : 1
                    : undefined;
            if (
              witness === undefined ||
              !o.add(asked, !yes) ||
              o.decide(holds(now((out.term as any).c)), true) !== (end === out.succs[0])
            )
              continue;
            const seen = (b: Block) => +(forks(b) && b.succs.every(e => chance(b, e) > 2e-4)),
              hottest = (b: Block) => b.succs.reduce((e, h) => (chance(b, h) > chance(b, e) ? h : e)),
              row: Block[] = [r, ...guards, last];
            for (let b = r as Block; b.preds.length === 1 && hottest(b.preds[0]) === b;) row.unshift((b = b.preds[0]));
            for (let b = rest; row.push(b) < 12 && b.succs.length && hottest(b).preds.length === 1;) b = hottest(b);
            const some = [...guards.flatMap(b => (b.term as any).c.args), ...g.params].find(
              (v: Val) => !v.isConst && s.known.decide(holds(now(v)), true),
              undefined,
            ) as Val | undefined;
            const gain =
                (1 - p) *
                  (1 - q) *
                  (size(row) > 16 ? P.test : row.reduce((n, b) => n + seen(b), 0) & 1 ? 0 : 2 * P.test) -
                1 -
                witness -
                +!some -
                p * size([...guards, last]) -
                (1 - p) * q * size([out]) -
                3 * kept.length,
              costs = (P.price / freq.get(r)!) * (guards.length * 8 + 3);
            if (process.env.SOONER && p !== 0.5)
              console.error(
                `${g.name} ${r.name} either: freq ${freq.get(r)!.toFixed(3)} p ${p.toFixed(3)} q ${q.toFixed(3)} gain ${gain.toFixed(2)} costs ${costs.toFixed(2)}`,
              );
            if (gain <= costs || kept.length) continue;
            const chain = [...guards, last],
              [was, through] = [chance(out, end), p + (1 - p) * q];
            for (const b of guards) {
              const e = rare(b)!,
                stop = fresh(b, b, "stop", true);
              out.preds.push(stop);
              stop.term = { ...(r.term as any), a: yes ? out : e, b: yes ? e : out };
              stop.odds = yes ? [p, 1 - p] : [1 - p, p];
              fix(b);
              comes(e, b, stop);
              aim(b, e, stop);
            }
            out.odds = out.succs.map(e => (e === end ? through - p * (1 - was) : p * (1 - was)));
            const k = same.preds.indexOf(last);
            same.preds.splice(k, 1);
            same.phis.forEach(v => v.args.splice(k, 1));
            if (same.preds.length === 1) {
              same.phis.forEach(v => (v.to = v.args[0]));
              resolve(g);
              same.phis = [];
            }
            let one = x;
            if (c.op === "inset") {
              const set = Uint8Array.from(c.aux.set, (n: number) => +(!!n === yes)),
                name = `.Ls${Bun.hash(set).toString(36)}`;
              data.set(name, { name, align: 16, bytes: set });
              one = make(
                "load",
                "int",
                [make("add", "int", [make("sym", "int", [], g.entry, { aux: name }), x], last)],
                last,
                { aux: { w: 1, fixed: true, place: { family: "constant", lo: 0, hi: Infinity } } },
              );
            } else if (witness) one = make("xor", "word", [x, y], last);
            const second = (last.term as any).c,
              it = some ?? K(1n, "word"),
              both = make("select", "word", same === last.succs[0] ? [second, it, one] : [second, one, it], last);
            last.term = { ...(last.term as any), c: make("ne", "bool", [both, K(0n, "word")], last), a: out, b: rest };
            last.odds = [through, 1 - through];
            out.preds[0] = last;
            met.push((same as Copied).starts!);
            chain.forEach(b => (b.early = true));
            r.term = { t: "jmp", to: chain[0] };
            r[HERE] = undefined;
            joined(r);
            return true;
          }
          const gain =
              q * (P.test + P.miss * missed(r) + Math.min(p, 1 - p) * P.taken) -
              p * size([...guards, last]) -
              (1 - p) * size(ifs) -
              kept.reduce((n, x) => n + (x[3] && !x[4] ? 2 : 3), 0) -
              p * (1 - q) * P.taken,
            costs =
              (P.price / freq.get(r)!) * ((guards.length && guards.length * (size(under(out)!) + 1)) + 2 * kept.length);
          if (process.env.SOONER && p !== 0.5)
            console.error(
              `${g.name} ${r.name} first: freq ${freq.get(r)!.toFixed(3)} p ${p.toFixed(3)} q ${q.toFixed(3)} missed ${missed(r).toFixed(3)} gain ${gain.toFixed(2)} costs ${costs.toFixed(2)}`,
            );
          if (gain <= costs) continue;

          const chain = [...guards.slice(0, k), ...ifs, ...guards.slice(k), last],
            asks = (b: Copied, there: Block, onward: Block) => {
              b.term = { ...(r.term as any), a: yes ? there : onward, b: yes ? onward : there };
              b.odds = yes ? [p, 1 - p] : [1 - p, p];
            },
            seldom = new Map(chain.map(b => [b, rare(b)]));
          guards.forEach((b, i) => {
            const e = rare(b)!,
              stop = fresh(b, b, "stop", true);
            asks(stop, i < k ? again(out, r, stop) : again(end, before, stop), e);
            fix(b);
            comes(e, b, stop);
            aim(b, e, stop);
            seldom.set(b, stop);
          });
          for (const b of [...ifs, last]) fix(b);
          const late = fresh(last, last, "late", false);
          asks(late, end, rest);
          comes(end, before, late);
          comes(rest, last, late);
          aim(last, rest, late);
          chain.forEach((b, i) => {
            b.early = true;
            b.preds = [chain[i - 1] ?? r];
            if (b !== last) aim(b, other(b, seldom.get(b)!), chain[i + 1]);
          });
          for (const [v, base, x, all, by, more] of kept) {
            const b = v.block,
              behind = b.ins.splice(b.ins.indexOf(v)),
              map = new Map<Val, Val>();
            if (x.op === "load" && x.aux.fixed && !x.aux.fleeting) copied([x], b, map);
            const y = map.get(x) ?? x,
              most = !all ? K(by) : by ? make("add", "int", [all, K(by)], b) : all;
            v.args = [
              make(
                "add",
                "int",
                [
                  base,
                  make(
                    "add",
                    "int",
                    [
                      make("select", "int", [make("lt", "bool", all ? [most, y] : [y, most], b), most, y], b),
                      K(more - v.imm),
                    ],
                    b,
                  ),
                ],
                b,
              ),
            ];
            b.ins.push(...behind);
          }
          r.term = { t: "jmp", to: chain[0] };
          r[HERE] = undefined;
          joined(r);
          return true;
        }
  };

  /** Two numbers that are hardly ever 0 are asked about at once. */
  const both = (r: Copied) => {
    const zero = (b: Block) => {
      const e = rare(b),
        c = (b.term as any).c as Val;
      return e &&
        chance(b, e) > 2e-4 &&
        /^(eq|ne)$/.test(c.op) &&
        c.args[1].isConst &&
        !c.args[1].imm &&
        (c.op === "eq") === (e === b.succs[0])
        ? c.args[0]
        : undefined;
    };
    const x = zero(r),
      n: Copied | undefined = x && other(r, rare(r)!),
      y = n && calm(n) && zero(n);
    if (!x || !n || !y) return;
    const needs = new Set<Val>([y]),
      [e1, e2] = [rare(r)!, rare(n)!],
      on = other(n, e2),
      below = under(e2);
    for (const v of needs)
      if (v.block === n && !v.isConst) v.args.forEach(a => needs.add(a));
      else needs.delete(v);
    if (!below || on.preds.length > 1 || [...needs].some(v => LOAD.test(v.op) || v.op === "inset")) return;
    const left = n.ins.filter(v => !needs.has(v)),
      mine = new Set(left),
      fine = (b: Block) => b === n || below.includes(b) || dominates(on, b);
    if (
      g.blocks.some(
        b =>
          (!fine(b) && [...b.ins.flatMap(v => v.args), ...termUses(b.term)].some(v => mine.has(v))) ||
          b.phis.some(p => p.args.some((a, k) => mine.has(a) && !fine(b.preds[k]))),
      )
    )
      return;
    const gain = P.test - [x, y].reduce((n, v) => n + (v.op === "and" ? 2 : v === y ? 1 : 0), 0),
      costs = (P.price / freq.get(r)!) * (left.length + 4);
    if (process.env.SOONER)
      console.error(`${g.name} ${r.name} both: freq ${freq.get(r)!.toFixed(3)} gain ${gain} costs ${costs.toFixed(2)}`);
    if (gain <= costs) return;
    const [p, q] = [chance(r, e1), chance(n, e2)],
      which = fresh(r, r, "which", true),
      second = fresh(n, which, "second", true),
      map = new Map<Val, Val>();
    for (const v of n.ins)
      if (needs.has(v)) {
        v.block = r;
        r.ins.push(v);
      }
    n.ins = left;
    copied(left, second, map);
    which.term = { ...(r.term as any), c: make("eq", "bool", [x, K(0n, x.ty)], which), a: e1, b: second };
    which.odds = [p, q];
    comes(e1, r, which);
    second.term = { t: "jmp", to: e2 };
    comes(e2, n, second);
    for (const b of [second, ...below]) renamed(b, v => map.get(v) ?? v);
    r.term = {
      ...(r.term as any),
      c: make(
        "eq",
        "bool",
        [make("select", "word", [make("ne", "bool", [y, K(0n, y.ty)], r), x, y], r), K(0n, "word")],
        r,
      ),
      a: which,
      b: n,
    };
    r.odds = [p + q, 1 - p - q];
    fix(on);
    n.term = { t: "jmp", to: on };
    joined(n);
    return true;
  };

  /** A test that makes no difference is not made. */
  const moot = () => {
    let any = false;
    for (const r of g.blocks.toReversed() as Copied[]) {
      if (r.term.t !== "br") continue;
      const past = (b: Block, from: Block): [Block, Block] =>
          b.preds.length === 1 && b.term.t === "jmp" && !b.ins.some(v => EFFECT.test(v.op))
            ? past(b.term.to, b)
            : [b, from],
        { a, b } = r.term,
        [[x, p], [y, q]] = [past(a, r), past(b, r)],
        [i, k] = [x.preds.indexOf(p), x.preds.lastIndexOf(q)];
      if (
        x !== y ||
        !x.phis.every(
          v =>
            bare(v.args[i]) === bare(v.args[k]) ||
            (v.args[i].isConst && v.args[k].isConst && v.args[i].imm === v.args[k].imm),
        )
      )
        continue;
      x.preds.splice(k, 1);
      x.phis.forEach(v => v.args.splice(k, 1));
      r.term = { t: "jmp", to: a };
      r.odds = undefined;
      any = true;
      if (x.preds.length === 1) {
        x.phis.forEach(v => (v.to = v.args[0]));
        resolve(g);
        x.phis = [];
      }
    }
    return any;
  };
  while (moot()) survey(g);
  ({ freq, chance, missed } = odds());
  for (const how of [first, (b: Block) => first(b, true), both])
    for (let n = 0; n < 24 && g.blocks.some(b => how(b)); n++) {
      survey(g);
      ({ freq, chance, missed } = odds());
    }
  const live = new Set<Val>();
  for (const b of g.blocks) {
    for (const v of [...b.phis, ...b.ins]) if (hasEffect(v) || /^(param|call|phi)$/.test(v.op)) live.add(v);
    termUses(b.term).forEach(v => live.add(v));
  }
  for (const v of live) v.args.forEach(a => live.add(a));
  for (const b of g.blocks) b.ins = b.ins.filter(v => live.has(v));
  return met;
}
