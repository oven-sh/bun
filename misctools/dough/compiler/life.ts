// For how long a reference, a view or a fact about a state holds, and that every obligation is settled once.
import { bits, type Block, dominates, effectOf, find, type Func, overlap, type Place, same, type Val } from "./ir.ts";
import { bytesPlace, isPure, isView, mayAlias, rootsOf, writesTo } from "./opt.ts";
import { CompileError, type Pos, show } from "./syntax.ts";

type Killers = {
  roots: Set<Val>;
  js: boolean;
  alloc: boolean;
  places: Place[];
  families: Set<string>;
  local: boolean;
  frames?: Set<Val>;
  blocks?: Set<Val>;
  rests?: Place[];
  tokens?: Set<Val>;
  borrowed?: boolean;
  alone?: Val;
};
type State = {
  dead: Map<Val, Pos>;
  pinned: Set<Val>;
  owed: Set<Val>;
  dirty?: Pos;
  written: Set<string>;
  held: Set<Val>;
  thrown: Set<Val>;
};

const isRef = (v: Val) => (!!v.aux?.ref && v.op !== "call") || (v.op === "call" && !!v.aux.ref);
const parents = (v: Val): Val[] =>
  v.op === "phi"
    ? v.args
    : v.op === "load"
      ? v.g.slice(1)
      : v.op === "inner"
        ? [v.args[0]]
        : v.op === "row"
          ? [v.g[0]]
          : v.op === "narrow"
            ? v.aux.on
              ? v.g
              : !v.aux.life && isRef(v.args[0])
                ? [v.args[0]]
                : []
            : v.op === "vroot"
              ? v.g.slice(2)
              : v.op === "vslice"
                ? [v.g[2]]
                : [];
const isToken = (v: Val): boolean => v.op === "linnew" || (v.op === "phi" && v.ty === "ghost" && !v.aux?.view);
const newborn = (v: Val): Val | undefined => {
  for (; v.op === "narrow"; v = v.args[0]) if (v.aux.fresh) return v;
};

/** Whose field this has been read from, and which. */
const readFrom = (v: Val): [Val, Place] | undefined =>
  v.op === "load" && v.aux.ref
    ? [v.g[0], v.aux.place]
    : v.op === "narrow" && v.aux.again
      ? [v.g[0], v.aux.again.place]
      : v.op === "vroot" && v.aux.from
        ? [v.g[2], v.aux.from]
        : undefined;

/** Returns the write barriers of objects that the collector cannot have seen yet. With `report`, throws at the first violation. */
export function life(f: Func, report: boolean, barriers = true): Set<Val> {
  const killers = new Map<Val, Killers>(),
    evidence = new Map<Val, Val[]>(),
    young = new Set<Val>(),
    youth = new Map<Val, Val>();
  // The objects of the frame that a value can be or lie in, and what has been put into them.
  const values = f.blocks.flatMap(b => [...b.phis, ...b.ins]),
    frames = new Map<Val, Set<Val>>(),
    nothing = new Set<Val>(),
    framesOf = (v: Val) => frames.get(v) ?? nothing;
  const holds = values.filter(v => v.op === "hold"),
    heldBy = (v: Val) => holds.filter(h => !framesOf(h.g[0]).isDisjointFrom(framesOf(v)));
  const heldIn = (v: Val) => {
    const from = readFrom(v);
    return from ? heldBy(from[0]).filter(h => overlap(h.aux.place, from[1])) : [];
  };
  const inReach = (of: Val[], now?: Set<Val>) => {
    const out = new Set<Val>(),
      work = [...of];
    for (let x; (x = work.pop());)
      for (const h of heldBy(x))
        if (!out.has(h) && (!now || now.has(h))) {
          out.add(h);
          work.push(h.g[1]);
        }
    return [...out];
  };
  for (let changed = f.frames.length > 0; changed;) {
    changed = false;
    for (const v of values) {
      const from = readFrom(v)
        ? heldIn(v).map(h => h.g[1])
        : v.op === "call"
          ? isRef(v)
            ? [...v.g, ...inReach(v.g).map(h => h.g[1])]
            : []
          : /^(phi|narrow|cast|inner)$/.test(v.op)
            ? [...v.args, ...(v.aux?.on ? v.g : [])]
            : parents(v);
      const all = from.reduce((s, x) => s.union(framesOf(x)), v.op === "frame" ? new Set([v]) : nothing);
      if (all.size > framesOf(v).size) {
        frames.set(v, all);
        changed = true;
      }
    }
  }
  // The cells that have to stay for a value to stay. One that cannot be named where the value is used is lost: the value lasts until the collector runs.
  const isCell = (v: Val) => v.aux?.ref?.layout.lives === "gc",
    lost = new Set<Val>(),
    ownersOf = (v: Val) => (v.isConst ? nothing : isCell(v) ? new Set([same(v)]) : (f.owners.get(v) ?? nothing));
  f.owners = new Map();
  for (let changed = values.some(isCell); changed;) {
    changed = false;
    for (const v of values)
      if ((isRef(v) || isView(v)) && !isCell(v) && !(v.op === "call" && v.aux.life === "thread")) {
        const direct = v.op === "call" ? v.g : v.op === "narrow" ? [v.args[0], ...(v.aux.on ? v.g : [])] : parents(v),
          kept = (v.op === "call" ? inReach(v.g) : heldIn(v)).map(h => h.g[1]);
        const all = direct.reduce((s, x) => s.union(ownersOf(x)), nothing),
          named = new Set(
            [...all].filter(c => v.op !== "phi" || c.isConst || (c.block !== v.block && dominates(c.block, v.block))),
          );
        if (named.size > ownersOf(v).size) {
          f.owners.set(v, named);
          changed = true;
        }
        if (
          !lost.has(v) &&
          (named.size < all.size || direct.some(x => lost.has(x)) || kept.some(x => lost.has(x) || ownersOf(x).size))
        ) {
          lost.add(v);
          changed = true;
        }
      }
  }
  function killersOf(v: Val): Killers {
    const k: Killers = { roots: new Set(), js: false, alloc: false, places: [], families: new Set(), local: false },
      seen = new Set<Val>(),
      work = [v];
    while (work.length) {
      const x = work.pop()!;
      if (seen.has(x) || x.isConst) continue;
      seen.add(x);
      work.push(...parents(x), ...heldIn(x).map(h => h.g[1]));
      if (x.op === "frame") (k.frames ??= new Set()).add(x);
      const l = x.op === "phi" ? undefined : x.aux?.life;
      if (l === "js") k.roots.add(x);
      else if (l === "alloc") k.alloc = true;
      else if (l === "tick" || l === "scope") k.local = true;
      else if (l === "block") {
        k.local = true;
        (k.blocks ??= new Set()).add(x);
      }
      if (x.op === "narrow" && x.aux.deps.length) {
        k.js = true;
        k.places.push(...x.aux.deps);
        k.families.add(x.aux.family);
      }
      if (x.op === "vslice" && !x.aux.mut && x.g[2].aux.mut) k.places.push(bytesPlace(x));
      if (l === "owner" || l === "row" || l === "lent") k.borrowed = true;
      if (x.op === "call")
        for (const q of x.aux.leadsInto ?? []) {
          k.places.push(q);
          (k.rests ??= []).push(q);
        }
      if (x.op === "narrow" && x.aux.lent) (k.tokens ??= new Set()).add(x.g[0]);
      // Behind what a pile holds anything can be written. Nothing else is written to it while more is being added.
      if (x.op === "vroot" && x.aux.counted) {
        k.places.push(x.aux.counted);
        (k.rests ??= []).push(x.aux.counted);
      }
      if (x.op === "vroot" && x.aux.alone) k.alone = x;
      // What a field leads to is gone when the field changes.
      if (x.op !== "phi" && x.op !== "vslice" && x.aux?.rests) {
        k.places.push(x.aux.rests);
        (k.rests ??= []).push(x.aux.rests);
        if (x.op === "vroot" && !x.aux.mut) k.places.push(bytesPlace(x));
      }
    }
    // What a proc gives may lie in what it was given.
    for (const x of seen)
      if (x.op === "call" && x.aux.checked && !within.has(x)) {
        within.add(x);
        for (const g of [...x.g, ...inReach(x.g).map(h => h.g[1])])
          if (isRef(g) || isView(g)) {
            const o = killersOf(g);
            if (/^(owner|row|scope|lent)$/.test(x.aux.life)) {
              o.roots.forEach(q => k.roots.add(q));
              k.alloc ||= o.alloc;
              k.local ||= o.local;
            }
            for (const q of o.frames ?? []) {
              k.local = true;
              (k.frames ??= new Set()).add(q);
            }
            for (const q of o.rests ?? []) {
              k.places.push(q);
              (k.rests ??= []).push(q);
            }
            for (const q of o.blocks ?? []) {
              k.local = true;
              (k.blocks ??= new Set()).add(q);
            }
            for (const q of o.tokens ?? []) {
              k.local = true;
              (k.tokens ??= new Set()).add(q);
            }
          }
        within.delete(x);
      }
    return k;
  }
  const within = new Set<Val>();
  /** The loads from memory that can change, on which a condition rests. */
  function loadsUnder(c: Val, out = new Set<Val>(), seen = new Set<Val>()) {
    if (seen.has(c)) return out;
    seen.add(c);
    if (c.op === "load") {
      if (!c.aux.fixed) out.add(c);
    } else if (isPure(c) || c.op === "narrow") for (const a of c.args) loadsUnder(a, out, seen);
    else if (c.op === "phi") {
      const inner = new Set<Val>();
      for (const a of c.args) loadsUnder(a, inner, seen);
      if (inner.size) {
        out.add(c);
        through.set(
          c,
          [...inner].flatMap(x => through.get(x) ?? [x]),
        );
      }
    }
    return out;
  }
  const through = new Map<Val, Val[]>(),
    stale = new Map<Val, Val>(),
    swept = new Map<Val, Val>(),
    staleFor = (v: Val) => (v.aux.life === "alloc" ? swept : stale);
  for (const b of f.blocks)
    for (const v of [...b.phis, ...b.ins]) {
      if (isRef(v) || isView(v)) killers.set(v, killersOf(v));
      else if (v.op === "hold") killers.set(v, killersOf(v.g[1]));
      if (v.op === "hold" ? lost.has(v.g[1]) || (!isCell(v.g[1]) && ownersOf(v.g[1]).size) : lost.has(v))
        killers.get(v)!.alloc = true;
      if (v.op === "narrow" && v.aux.fresh) {
        const y = { ...v } as Val;
        youth.set(v, y);
        killers.set(y, { roots: new Set(), js: true, alloc: true, places: [], families: new Set(), local: false });
      }
      const rests =
        v.op === "narrow" && v.aux.again
          ? v.aux.again.fixed
            ? []
            : v.args
          : v.op === "narrow" && (v.aux.deps.length || v.aux.life === "js" || v.aux.life === "alloc")
            ? [...v.g, ...(v.aux.life ? v.args : [])]
            : v.op === "vroot" && v.aux.life === "js"
              ? v.g.slice(0, 2)
              : [];
      const loads = [...new Set(rests.flatMap(c => [...loadsUnder(c)]))];
      evidence.set(v, loads);
      for (const l of loads)
        if (!staleFor(v).has(l)) {
          const s = { ...l } as Val;
          staleFor(v).set(l, s);
          killers.set(s, {
            roots: new Set(),
            js: true,
            alloc: v.aux.life === "alloc",
            places: (through.get(l) ?? [l]).map(x => x.aux.place),
            families: new Set(),
            local: false,
          });
        }
    }
  const all = [...killers];

  let final = false;
  const fail = (pos: Pos, message: string, rule: string) => {
    if (final && report) throw new CompileError(pos, message, rule);
  };
  const name = (v: Val) => v.aux?.name ?? v.aux?.ref?.layout.name ?? "view";
  const kind = (v: Val): string => {
    for (const seen = new Set<Val>(); v.op === "phi" && !seen.has(v); v = v.args[0]) seen.add(v);
    return name(v);
  };
  const moved = all.map(x => x[0]).filter(v => v.op === "narrow" && v.aux.ref?.state && !v.aux.ref.state.rest);
  const givenAway = (dead: Map<Val, Pos>, token: Val, pos: Pos) => {
    for (const [x, k] of all) if (!dead.has(x) && k.tokens?.has(token)) dead.set(x, pos);
  };
  const unkept = (v: Val) => lost.has(v) || [...(f.owners.get(v) ?? [])].some(c => c.op !== "param" || !isRef(c));
  const onlyThrough = (v: Val, root: Val) =>
    effectOf(v)
      ? (v.aux.writes ?? []).every(
          (w: any) => !mayAlias(w, bytesPlace(root)) || (w.through && rootsOf(find(w.through)).every(r => r === root)),
        )
      : isView(v.g[0]) && rootsOf(v.g[0]).every(r => r === root);
  function step(b: Block, s: State) {
    const use = (v: Val, by: { pos: Pos }) => {
      const at = s.dead.get(v);
      if (at)
        fail(
          by.pos,
          `What is known of this ${isView(v) ? "view" : name(v)} (${show(v.pos)}) ended at ${show(at)}`,
          "expiry",
        );
    };
    const born = (v: Val) => {
      s.dead.delete(v);
      for (const m of [youth, stale, swept]) if (m.has(v)) s.dead.delete(m.get(v)!);
    };
    const isYoung = (r: Val) => {
      const n = newborn(r);
      return !!n && !s.dead.has(youth.get(n)!);
    };
    b.phis.forEach(born);
    for (const phi of b.phis) if (isToken(phi)) for (const a of phi.args) if (a !== phi) givenAway(s.dead, a, phi.pos);
    b.ins.forEach((v, i) => {
      for (const g of v.op === "narrow"
        ? v.aux.again
          ? v.g
          : parents(v)
        : v.op === "inner"
          ? parents(v)
          : v.aux?.was
            ? v.g.slice(0, -1)
            : v.g)
        if (killers.has(g) && v.op !== "unpin") use(g, v);
      for (const l of evidence.get(v) ?? []) {
        const at = s.dead.get(staleFor(v).get(l)!);
        if (at)
          fail(v.pos, `This rests on what was read at ${show(l.pos)}, which can have changed at ${show(at)}`, "expiry");
      }
      const e = effectOf(v),
        looks = /^(call|sys|jsenter)$/.test(v.op) || v.aux?.whole;
      for (const h of looks ? inReach(v.g, s.held) : heldIn(v)) if (s.held.has(h)) use(h, v);
      if (v.op === "call" && v.g.some(g => killers.get(g)?.frames || killers.get(g)?.blocks)) v.aux.framed = true;
      // What has been put among others stands for all that has been put there from here.
      const still = v.op === "hold" && v.aux.among && s.held.has(v);
      if (v.op === "hold") {
        if (!v.aux.among)
          for (const h of s.held)
            if (
              !h.aux.among &&
              h.aux.offset === v.aux.offset &&
              h.aux.place.lo === v.aux.place.lo &&
              framesOf(h.g[0]).isSubsetOf(framesOf(v.g[0]))
            )
              s.held.delete(h);
        s.held.add(v);
      }
      // What is made again is not what it was.
      else if (v.op === "frame") {
        for (const h of heldBy(v)) s.held.delete(h);
        for (const [x, k] of all) if (k.frames?.has(v)) s.dead.set(x, v.pos);
      } else if (v.op === "pin") killers.get(v.g[0])!.roots.forEach(r => s.pinned.add(r));
      else if (v.op === "unpin") {
        const gone = killers.get(v.g[0])!.roots;
        gone.forEach(r => s.pinned.delete(r));
        if (v.aux?.now)
          for (const [x, k] of all) if (!s.dead.has(x) && !k.roots.isDisjointFrom(gone)) s.dead.set(x, v.pos);
      } else if (v.op === "end") {
        for (const [x, k] of all) if (!s.dead.has(x) && k.blocks?.has(v.g[0])) s.dead.set(x, v.pos);
      } else if (v.op === "linnew") {
        if (s.owed.has(v)) fail(v.pos, `"${name(v)}" is owed again before it was settled`, "linear");
        s.owed.add(v);
      } else if (v.op === "linuse") {
        givenAway(s.dead, v.g[0], v.pos);
        if (!s.owed.delete(v.g[0]) && !v.aux?.ifOwed)
          fail(v.pos, `"${name(v.g[0])}" has been settled already`, "linear");
        if (v.aux?.last)
          for (const o of s.owed)
            if (f.backing.includes(kind(o)) || kind(o).startsWith("watch "))
              fail(v.pos, `"${kind(o)}" is still owed`, "linear");
      } else if (v.op === "linneed") {
        if (!s.owed.has(v.g[0])) fail(v.pos, `"${name(v.g[0])}" has been given away`, "linear");
      } else if (v.op === "linnone") {
        for (const o of s.owed) if (o.aux?.loan === v.aux.loan) fail(v.pos, "This is lent", "state");
      } else if (v.op === "use" && v.aux?.returned) {
        if (
          framesOf(v.g[0]).size ||
          killers.get(v.g[0])?.frames ||
          killers.get(v.g[0])?.blocks ||
          killers.get(v.g[0])?.tokens ||
          unkept(v.g[0])
        )
          fail(v.pos, "This is gone with the frame", "escape");
        f.leadsInto = killers.get(v.g[0])?.rests;
      } else if (v.op === "use" && v.aux?.shown) {
        const k = killers.get(v.g[0])!;
        if (k.local || unkept(v.g[0])) fail(v.pos, "This is gone with the frame", "escape");
      } else if (v.op === "call" && (v.aux.checked || v.aux.asks)) {
        for (const g of v.g)
          if (
            (isView(g) ? killers.get(g)!.places : (killers.get(g)?.rests ?? [])).some(q =>
              v.aux.writes.some((w: Place) => mayAlias(w, q)),
            )
          )
            fail(v.pos, `"${v.aux.name}" writes to what it is given to read`, "expiry");
      } else if (v.op === "escape") {
        const k = killers.get(v.g[0]);
        if (k && (k.js || k.alloc || k.local || k.borrowed || k.roots.size || k.places.length))
          fail(v.pos, `"${v.aux.name}" would outlive what is stored in it`, "escape");
      } else if (v.op === "lend") {
        for (const [n, at] of v.aux.needs)
          if (!s.written.has(`${same(v.g[0]).id} ${at}`))
            fail(v.pos, `"${n}" is shown without a value for this turn`, "init");
      } else if (v.op === "barrier") {
        if (isYoung(v.g[0])) young.add(v);
        else young.delete(v);
      }
      if (/^(v?store|use)$/.test(v.op) && isView(v.g[0]) && (v.op !== "use" || v.aux?.young))
        for (const r of rootsOf(v.g[0]))
          if (r.aux.family === "fresh" && !v.aux.later && !isYoung(r.g[2]))
            fail(v.pos, "The collector can see this object before it is complete", "init");
      if (v.op === "store" || v.op === "vstore") {
        const cell = v.g[0].aux?.ref?.layout.lives === "gc";
        if (cell && v.aux.init && !isYoung(v.g[0]))
          fail(v.pos, "The collector can see this object before it is complete", "init");
        if (
          barriers &&
          v.aux.js &&
          !isYoung(v.g[0]) &&
          !(isView(v.g[0]) && rootsOf(v.g[0]).every(r => isYoung(r.g[2]))) &&
          !(bits(v.args[1])[1] & 0xfffe000000000002n) &&
          !(v.args[1].isConst && !v.args[1].imm)
        ) {
          const next = b.ins
            .slice(i + 1)
            .find(
              x =>
                effectOf(x) ||
                (x.op === "barrier" && same(x.args[0]) === same(isView(v.g[0]) ? v.g[0].g[2] : v.args[0])),
            );
          if (next?.op !== "barrier") fail(v.pos, "The collector is not told of this write", "barrier");
        }
        if (!v.aux.benign && !isYoung(v.g[0])) s.dirty ??= v.pos;
      }
      // Until it is known that nothing has been thrown, the engine is left alone.
      if (e === "gc" || e === "js" || (v.op === "calm" && !v.g.length))
        for (const x of s.thrown)
          fail(v.pos, `What "${x.aux.name}" (${show(x.pos)}) may have thrown has not been looked at`, "thrown");
      if (v.op === "calm") s.thrown.delete(v.g[0]);
      else if (v.aux?.throws && v.op === "call") s.thrown.add(v);
      // Who is given something takes it to be there until it returns. A proc knows that bytes end where JavaScript runs.
      if ((e === "gc" || e === "js") && v.op === "call" && !v.aux.prompt)
        for (let g of v.g) {
          while (g.op === "narrow" && g.aux.family && (g.aux.stays || g.args[0].aux?.ref?.layout === g.aux.ref.layout))
            g = g.args[0];
          const k = killers.get(g);
          if (
            k &&
            (isView(g) || /^(owner|row|scope|lent)$/.test(g.aux.ref.layout.lives)) &&
            (k.alloc ||
              (e === "js" &&
                !(isView(g) && v.aux.checked) &&
                !v.aux.hushed &&
                (k.js || [...k.roots].some(r => !s.pinned.has(r)))))
          )
            fail(v.pos, `"${v.aux.name}" is given what can be gone before it returns`, "expiry");
        }
      if (e === "js") {
        // Other code takes what is lent and at rest for something that has still to be done, and sees nothing of what is not lent.
        const owed = [...s.owed].map(kind),
          loan = [...s.owed].find(o => o.aux?.loan);
        if (v.aux?.hushed && !owed.includes("hush")) fail(v.pos, "JavaScript can run here", "expiry");
        if (!loan)
          for (const n of f.backing) {
            if (owed.includes(n)) fail(v.pos, `"${n}" is owed, and nothing shows that to what runs here`, "linear");
          }
        else if (
          !f.backing.every(n => owed.includes(n)) &&
          !owed.some(n => n.startsWith("watch ")) &&
          !moved.some(
            m =>
              same(m) === loan.aux.loan &&
              !s.dead.has(m) &&
              (m.block === b ? b.ins.indexOf(m) < i : dominates(m.block, b)),
          )
        )
          fail(v.pos, "What runs here would take this for something that has still to be done", "state");
      }
      if (v.aux?.checked ? v.aux.dirty : e === "quiet" || e === "js") s.dirty ??= v.pos;
      if (e === "js") s.written.clear();
      else if (v.op === "store" && same(v.args[0]).op === "frame") s.written.add(`${same(v.args[0]).id} ${v.imm}`);
      if (e || v.op === "store" || v.op === "vstore" || v.op === "changed")
        for (const [x, k] of all) {
          if (s.dead.has(x)) continue;
          if (k.alone && v.op !== "changed" && writesTo(v, bytesPlace(k.alone)) && !onlyThrough(v, k.alone)) {
            s.dead.set(x, v.pos);
            continue;
          }
          if (
            (e === "js" && (k.js || (!v.aux?.hushed && [...k.roots].some(r => !s.pinned.has(r))))) ||
            ((e === "js" || e === "gc") && k.alloc) ||
            (v.op === "changed"
              ? k.families.has(v.aux.family)
              : k.places.some(p =>
                  e === "js" ? (v.aux.writes ?? []).some((w: Place) => mayAlias(w, p)) : writesTo(v, p),
                ))
          )
            s.dead.set(x, v.pos);
        }
      if (looks) for (const h of inReach(v.g, s.held)) use(h, v);
      if (!still) born(v);
    });
    const t = b.term;
    if (t.t === "ret" || t.t === "tail")
      for (const o of s.owed) fail(o.pos, `"${name(o)}" is not settled on a way out of ${f.name}`, "linear");
    if (t.t === "ret" && s.thrown.size && final) f.throws = true;
    if (t.t === "ret" && s.dirty && final) {
      f.dirty = true;
      if (process.env.WHY_DIRTY) console.error(f.name, show(s.dirty));
    }
    if (t.t === "tail" && !t.own && s.dirty)
      fail(s.dirty, "This cannot be undone, and the older version starts from the beginning", "legacy");
    for (const n of b.succs)
      for (const phi of n.phis) {
        const a = phi.args[n.preds.indexOf(b)];
        if (killers.has(a)) use(a, phi);
      }
  }

  const out = new Map<Block, State>();
  function into(b: Block): State {
    let s: State | undefined;
    b.preds.forEach((p, i) => {
      let o = out.get(p);
      if (!o) return;
      const owed = new Set(o.owed);
      for (const phi of b.phis)
        if (isToken(phi)) {
          o = { ...o, dead: new Map(o.dead) };
          givenAway(o.dead, phi.args[i], phi.pos);
        }
      for (const phi of b.phis)
        if (isToken(phi) && !owed.delete(phi.args[i]))
          fail(phi.pos, `"${name(phi.args[i])}" has been settled already`, "linear");
      for (const phi of b.phis)
        if (isToken(phi)) {
          if (owed.has(phi)) fail(phi.pos, `"${kind(phi)}" is owed again before it was settled`, "linear");
          owed.add(phi);
        }
      if (!s) {
        s = {
          dead: new Map(o.dead),
          pinned: new Set(o.pinned),
          owed,
          dirty: o.dirty,
          written: new Set(o.written),
          held: new Set(o.held),
          thrown: new Set(o.thrown),
        };
        return;
      }
      s.written = s.written.intersection(o.written);
      s.held = s.held.union(o.held);
      s.thrown = s.thrown.union(o.thrown);
      for (const [v, at] of o.dead) if (!s.dead.has(v)) s.dead.set(v, at);
      for (const r of s.pinned) if (!o.pinned.has(r)) s.pinned.delete(r);
      for (const x of owed.symmetricDifference(s.owed)) {
        fail(x.pos, `"${name(x)}" is settled on one way and not on another`, "linear");
        s.owed.add(x);
      }
      s.dirty ??= o.dirty;
    });
    return (
      s ?? {
        dead: new Map(),
        pinned: new Set(),
        owed: new Set(),
        written: new Set(),
        held: new Set(),
        thrown: new Set(),
      }
    );
  }
  for (let changed = true; changed;) {
    changed = false;
    for (const b of f.blocks) {
      const s = into(b),
        old = out.get(b);
      step(b, s);
      if (
        !old ||
        old.dead.size !== s.dead.size ||
        old.pinned.size !== s.pinned.size ||
        old.owed.size !== s.owed.size ||
        old.written.size !== s.written.size ||
        old.held.size !== s.held.size ||
        old.thrown.size !== s.thrown.size ||
        !old.dirty !== !s.dirty
      )
        changed = true;
      out.set(b, s);
    }
  }
  final = true;
  for (const b of f.blocks) step(b, into(b));
  // What the collector looks after only stays for as long as the program itself comes back to it.
  const collected = values.filter(v => isCell(v) || lost.has(v) || ownersOf(v).size);
  if (report)
    f.gone = new Map(
      f.blocks.map(b => [b.id, Uint32Array.from([...out.get(b)!.dead.keys(), ...collected], v => v.id)]),
    );
  return young;
}
