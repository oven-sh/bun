// Transformations that a schedule asks for. None of them decides anything by itself.
import {
  type Block,
  blocksOf,
  type Func,
  type Instr,
  lexPrologue,
  type LexerStyle,
  newBlock,
  type Program,
  succs,
  type Term,
  type Val,
} from "./lower.ts";
import { ALL_BYTES, bit, members } from "./prove.ts";

export type Schedule = {
  lexer: LexerStyle;
  inline: string[]; // call sites of rules
  specialize: string[]; // "expr(1)": a copy of the rule for these constant arguments
  fuse: Record<string, { groups: number } & Partial<LexerStyle>>; // sites of `next` with their own dispatch
  wordBranch: boolean;
  thread: boolean;
  peel: number;
  chain: number;
  coldBelow: number;
  align: number;
  width: { name: number; blank: number; text: number };
};
export const isVar = (v: Val | null | undefined): v is string => typeof v === "string" && v[0] !== "%" && v[0] !== "@";
const mapTerm = (t: Term, f: (b: Block) => Block): Term =>
  t.t === "jmp"
    ? { ...t, to: f(t.to) }
    : t.t === "switch"
      ? { ...t, targets: t.targets.map(f) }
      : "yes" in t
        ? { ...t, yes: f(t.yes), no: f(t.no) }
        : { ...t };
function mapVals<T extends Instr | Term>(x: T, f: (v: Val) => Val, defs = true): T {
  const o: any = { ...x };
  for (const k of ["a", "b", "v", "m", "loc", "arg", "operator", ...(defs ? ["d"] : [])])
    if (o[k] !== undefined && o[k] !== null) o[k] = f(o[k]);
  if (o.args) o.args = o.args.map(f);
  return o;
}
let copies = 0;
export const resetCopies = () => {
  copies = 0;
};
function clone(
  entry: Block,
  prefix: string,
  stop?: (b: Block) => Block | undefined,
): { entry: Block; blocks: Block[] } {
  const n = copies++,
    map = new Map<Block, Block>(),
    rename = (v: Val) => (isVar(v) ? `${v}'${n}` : v);
  const go = (b: Block): Block => {
    const s = stop?.(b);
    if (s) return s;
    let c = map.get(b);
    if (!c) {
      map.set(b, (c = newBlock()));
      c.ins = b.ins.map(i => {
        const o: any = mapVals(i, rename);
        if (o.site !== undefined) o.site = `${prefix}/${o.site}`;
        return o;
      });
      c.term = mapTerm(mapVals(b.term, rename), go);
    }
    return c;
  };
  return { entry: go(entry), blocks: [...map.values()] };
}
function split(b: Block, i: number): Block {
  const rest = newBlock(b.term);
  rest.ins = b.ins.splice(i + 1);
  b.ins.pop();
  return rest;
}

function inlineCalls(p: Program, f: Func, wants: (i: Extract<Instr, { op: "call" }>) => boolean) {
  for (let again = true; again;) {
    again = false;
    for (const b of blocksOf(f)) {
      const at = b.ins.findIndex(i => i.op === "call" && wants(i));
      if (at < 0) continue;
      const call = b.ins[at] as Extract<Instr, { op: "call" }>,
        callee = p.fns.get(call.fn)!;
      const n = copies,
        c = clone(original.get(call.fn) ?? callee.entry, call.site),
        rest = split(b, at);
      callee.params.forEach((param, i) => b.ins.push({ op: "mov", d: `${param}'${n}`, a: call.args[i] }));
      b.term = { t: "jmp", to: c.entry };
      for (const x of c.blocks)
        if (x.term.t === "ret") {
          if (call.d) x.ins.push({ op: "mov", d: call.d, a: x.term.v ?? 0 });
          x.term = { t: "jmp", to: rest };
        }
      again = true;
    }
  }
}
let original = new Map<string, Block>();

export function inlineRules(p: Program, s: Schedule) {
  original = new Map();
  for (const f of p.fns.values())
    if (f.kind === "rule") {
      const keep = copies,
        c = cloneExact(f.entry);
      copies = keep;
      original.set(f.name, c);
    }
  const wanted = new Set(s.inline);
  for (const f of p.fns.values()) if (f.kind === "rule") inlineCalls(p, f, i => wanted.has(i.site));
  original = new Map();
  for (const f of p.fns.values())
    if (f.kind === "rule") {
      propagate(f);
      cleanup(f);
    }
  for (let again = true; again;) {
    again = false;
    for (const f of [...p.fns.values()])
      for (const b of blocksOf(f))
        for (const i of b.ins) {
          if (i.op !== "call") continue;
          const consts = i.args.map(a => (typeof a === "number" ? a : "_")),
            name = `${i.fn}(${consts})`;
          if (!s.specialize.includes(name)) continue;
          const id = name.replace(/\W/g, "_"),
            callee = p.fns.get(i.fn)!;
          if (!p.fns.has(id)) {
            const n = copies,
              c = clone(callee.entry, name),
              entry = newBlock({ t: "jmp", to: c.entry });
            callee.params.forEach((param, k) => {
              if (consts[k] !== "_") entry.ins.push({ op: "mov", d: `${param}'${n}`, a: consts[k] as number });
            });
            const copy: Func = {
              ...callee,
              name: id,
              entry,
              params: callee.params.filter((_, k) => consts[k] === "_").map(it => `${it}'${n}`),
            };
            propagate(copy);
            cleanup(copy);
            p.fns.set(id, copy);
            again = true;
          }
          i.fn = id;
          i.args = i.args.filter(a => typeof a !== "number");
        }
  }
  dropUnused(p);
}
function cloneExact(entry: Block): Block {
  const map = new Map<Block, Block>();
  const go = (b: Block): Block => {
    let c = map.get(b);
    if (!c) {
      map.set(b, (c = newBlock()));
      c.ins = b.ins.map(i => ({ ...i }));
      c.term = mapTerm(b.term, go);
    }
    return c;
  };
  return go(entry);
}
export function dropUnused(p: Program) {
  const used = new Set<string>(),
    visit = (n: string) => {
      if (used.has(n)) return;
      used.add(n);
      for (const b of blocksOf(p.fns.get(n)!)) {
        for (const i of b.ins) {
          if (i.op === "call") visit(i.fn);
          if (i.op === "lex") visit(i.entry);
        }
        if (b.term.t === "tail") visit(b.term.fn);
      }
    };
  visit(p.start);
  visit("lex");
  for (const n of [...p.fns.keys()]) if (!used.has(n)) p.fns.delete(n);
}
export const lexSites = (p: Program) =>
  [...p.fns.values()].flatMap(f =>
    blocksOf(f).flatMap(b => b.ins.filter(i => i.op === "lex" && i.entry === "lex")),
  ) as Extract<Instr, { op: "lex" }>[];
export const callSites = (p: Program) =>
  [...p.fns.values()]
    .filter(f => f.kind === "rule")
    .flatMap(f =>
      blocksOf(f).flatMap(b =>
        b.ins.filter(i => i.op === "call").map(i => ({ i: i as Extract<Instr, { op: "call" }>, b, f })),
      ),
    );
export function addHistograms(p: Program): string[] {
  const sites: string[] = [];
  for (const f of p.fns.values())
    for (const b of blocksOf(f))
      b.ins = b.ins.flatMap(i =>
        i.op === "lex" && i.entry === "lex"
          ? ([
              { op: "hist", site: sites.length, after: false },
              i,
              { op: "hist", site: sites.push(i.site) - 1, after: true },
            ] as Instr[])
          : [i],
      );
  return sites;
}

/** Gives a `next` its own copy of the dispatch and of the handlers for the first bytes that it sees most. */
export function fuse(p: Program, s: Schedule, hist: Map<string, { before: number[]; after: number[] }>) {
  const dispatch = p.fns.get("lex_dispatch")!.entry,
    targets = (dispatch.term as Extract<Term, { t: "switch" }>).targets;
  const again = (targets[32].term as Extract<Term, { t: "jmp" }>).to;
  for (const f of p.fns.values())
    if (f.kind === "rule")
      for (let more = true; more;) {
        more = false;
        for (const b of blocksOf(f)) {
          const at = b.ins.findIndex(i => i.op === "lex" && i.entry === "lex" && s.fuse[i.site]);
          if (at < 0) continue;
          const { site } = b.ins[at] as Extract<Instr, { op: "lex" }>,
            how = s.fuse[site],
            style = p.index ? s.lexer : { ...s.lexer, ...how },
            skipsTrivia = style.ws === "simd" || p.index,
            h = hist.get(site)!;
          const weight = new Map<Block, number>();
          targets.forEach((t, c) => {
            const isTrivia = p.trivia.all & bit(c);
            weight.set(
              t,
              (weight.get(t) ?? 0) +
                (isTrivia ? (skipsTrivia || (c === 32 && style.space !== "none") ? 0 : h.before[c]) : h.after[c]),
            );
          });
          const chosen = new Set(
            [...weight]
              .filter(([, w]) => w > 0)
              .sort((x, y) => y[1] - x[1])
              .slice(0, how.groups)
              .map(([t]) => t),
          );
          const rest = split(b, at),
            head = newBlock(),
            loop = newBlock({ t: "jmp", to: head }),
            other = newBlock({ t: "jmp", to: rest });
          if (skipsTrivia) loop.ins.push({ op: "ws" });
          other.ins.push({ op: "lex", entry: "lex_dispatch", site: `${site}!` });
          const made = new Map<Block, Block>();
          for (const t of chosen) {
            const c = clone(t, site, x => (x === again ? loop : undefined));
            for (const x of c.blocks) {
              if (x.term.t === "tail") x.ins.push({ op: "call", fn: x.term.fn, args: [], d: null, site: `${site}!` });
              if (x.term.t === "tail" || x.term.t === "ret") x.term = { t: "jmp", to: rest };
            }
            made.set(t, c.entry);
          }
          head.ins.push({ op: "mov", d: "%start", a: "%cur" });
          head.term = { t: "switch", v: "@0", targets: targets.map(t => made.get(t) ?? other) };
          lexPrologue(b, style, newBlock({ t: "jmp", to: head }));
          more = true;
        }
      }
}
export function inlineScans(p: Program) {
  for (const f of p.fns.values()) if (f.kind !== "rule") inlineCalls(p, f, i => i.fn === "escape");
  for (const f of p.fns.values()) if (f.kind === "lexer" || f.kind === "rescan") inlineCalls(p, f, () => true);
  dropUnused(p);
}

const preds = (blocks: Block[]) => {
  const n = new Map<Block, number>();
  for (const b of blocks) for (const s of succs(b)) n.set(s, (n.get(s) ?? 0) + 1);
  return n;
};
export function cleanup(f: Func) {
  const skip = (b: Block) => {
    for (let n = 0; !b.ins.length && b.term.t === "jmp" && n < 99; n++) b = b.term.to;
    return b;
  };
  for (const b of blocksOf(f)) {
    b.term = mapTerm(b.term, skip);
    if ((b.term.t === "br" || b.term.t === "brset") && b.term.yes === b.term.no) b.term = { t: "jmp", to: b.term.yes };
    if (b.term.t === "jmp" && !b.term.to.ins.length && b.term.to.term.t === "ret") b.term = b.term.to.term;
  }
  f.entry = skip(f.entry);
  const blocks = blocksOf(f),
    n = preds(blocks),
    gone = new Set<Block>();
  for (const b of blocks)
    while (!gone.has(b) && b.term.t === "jmp" && b.term.to !== b && b.term.to !== f.entry && n.get(b.term.to) === 1) {
      const to = b.term.to;
      gone.add(to);
      b.ins.push(...to.ins);
      b.term = to.term;
    }
}
function propagate(f: Func) {
  for (let again = true; again;) {
    again = false;
    const blocks = blocksOf(f),
      defs = new Map<string, Instr[]>();
    for (const b of blocks)
      for (const i of b.ins) if ("d" in i && isVar(i.d)) defs.set(i.d, [...(defs.get(i.d) ?? []), i]);
    const count = (v: string) => (defs.get(v)?.length ?? 0) + (f.params.includes(v) ? 1 : 0),
      to = new Map<string, Val>();
    for (const [v, [i]] of defs)
      if (count(v) === 1 && i.op === "mov" && (typeof i.a === "number" || (isVar(i.a) && count(i.a) === 1)))
        to.set(v, i.a);
    const resolve = (v: Val): Val => (typeof v === "string" && to.has(v) ? resolve(to.get(v)!) : v);
    for (const b of blocks) {
      b.ins = b.ins.filter(i => !(i.op === "mov" && to.has(i.d))).map(i => mapVals(i, resolve, false));
      b.ins = b.ins.map(i =>
        i.op === "or" && typeof i.a === "number" && typeof i.b === "number"
          ? ((again = true), { op: "mov", d: i.d, a: i.a | i.b })
          : i,
      );
      const t = (b.term = mapVals(b.term, resolve));
      if (t.t === "br" && typeof t.a === "number" && typeof t.b === "number") {
        const yes = {
          eq: t.a === t.b,
          ne: t.a !== t.b,
          lt: t.a < t.b,
          le: t.a <= t.b,
          gt: t.a > t.b,
          ge: t.a >= t.b,
          test: (t.a & t.b) !== 0,
        }[t.cc];
        b.term = { t: "jmp", to: yes ? t.yes : t.no };
        again = true;
      }
    }
    again ||= to.size > 0;
  }
}

/** Where a handler has set the token, goes straight to the code that the parser would pick for it. */
export function thread(p: Program, f: Func) {
  const { allTokens, words } = p.names,
    keywords = words & ~bit(p.names.tok.get(p.m.wordToken)!);
  const step = (i: Instr, s: bigint) =>
    i.op === "mov" && i.d === "%tok"
      ? bit(i.a as number)
      : i.op === "word"
        ? words
        : ["lex", "call", "foreign"].includes(i.op)
          ? allTokens
          : s;
  const onEdge = (b: Block, to: Block, s: bigint): bigint => {
    const t = b.term;
    if (t.t === "wordbr") return to === t.yes ? keywords : s;
    if (t.t === "switch" && t.v === "%tok")
      return members(s).reduce((a, v) => (t.targets[v] === to ? a | bit(v) : a), 0n);
    if (t.t === "brset" && t.v === "%tok" && t.yes !== t.no) return s & (to === t.yes ? t.set : ~t.set);
    if (t.t === "br" && t.a === "%tok" && typeof t.b === "number" && t.yes !== t.no)
      return s & ((to === t.yes) === (t.cc === "eq") ? bit(t.b) : ~bit(t.b));
    return s;
  };
  for (let round = 0; round < 4; round++) {
    const blocks = blocksOf(f),
      entry = new Map<Block, bigint>([[f.entry, allTokens]]),
      work = [f.entry];
    for (let b; (b = work.pop());) {
      const out = b.ins.reduce((s, i) => step(i, s), entry.get(b)!);
      for (const to of succs(b)) {
        const was = entry.get(to) ?? 0n,
          now = was | onEdge(b, to, out);
        if (now !== was) {
          entry.set(to, now);
          work.push(to);
        }
      }
    }
    let changed = false;
    for (const b of blocks) {
      if (!entry.has(b)) continue;
      const out = b.ins.reduce((s, i) => step(i, s), entry.get(b)!),
        redirect = new Map<Block, Block>();
      for (const first of succs(b)) {
        let s = onEdge(b, first, out),
          at = first,
          best: { ins: Instr[]; to: Block } | null = null;
        if (!s) continue;
        const ins: Instr[] = [],
          seen = new Set<Block>();
        while (
          !seen.has(at) &&
          ins.length + at.ins.length <= 6 &&
          at.ins.every(
            i => !["lex", "call", "foreign", "scan", "ws", "word", "hist", "stackcheck", "gap"].includes(i.op),
          )
        ) {
          seen.add(at);
          ins.push(...at.ins);
          s = at.ins.reduce((x, i) => step(i, x), s);
          const t = at.term;
          if (t.t === "jmp") {
            at = t.to;
            continue;
          }
          const testsToken =
            t.t === "switch" || t.t === "brset"
              ? t.v === "%tok"
              : t.t === "br" && t.a === "%tok" && typeof t.b === "number";
          const live = testsToken ? succs(at).filter(x => onEdge(at, x, s)) : [];
          if (live.length !== 1) break;
          at = live[0];
          best = { ins: ins.slice(), to: at };
        }
        if (!best) continue;
        const via = newBlock({ t: "jmp", to: best.to });
        via.ins = best.ins.map(i => ({ ...i }));
        redirect.set(first, via);
        changed = true;
      }
      if (redirect.size) b.term = mapTerm(b.term, x => redirect.get(x) ?? x);
    }
    cleanup(f);
    if (!changed) break;
  }
}
export function splitWords(p: Program, f: Func) {
  for (const b of blocksOf(f)) {
    const at = b.ins.findIndex(i => i.op === "word");
    if (at < 0) continue;
    const keyword = split(b, at),
      name = newBlock(mapTerm(keyword.term, x => x));
    name.ins = [{ op: "mov", d: "%tok", a: p.names.tok.get(p.m.wordToken)! }, ...keyword.ins.map(i => ({ ...i }))];
    b.term = { t: "wordbr", yes: keyword, no: name };
  }
}

const STATE = ["%cur", "%start", "%tok", "%flags", "%out"];
const base = (v: Val) =>
  v === "%here" ? "%start" : v === "%end" || (typeof v === "string" && v[0] === "@") ? "%cur" : v;
export function usesDefs(p: Program, x: Instr | Term): { uses: string[]; defs: string[] } {
  const o: any = x,
    uses: string[] = [],
    defs: string[] = [];
  for (const k of ["a", "b", "v", "m", "loc", "arg", "operator"])
    if (typeof o[k] === "string") uses.push(base(o[k]) as string);
  for (const a of o.args ?? []) if (typeof a === "string") uses.push(base(a) as string);
  if (typeof o.d === "string") defs.push(o.d);
  switch (o.op ?? o.t) {
    case "lex":
      if (o.entry === "lex") {
        uses.push("%cur");
        defs.push("%tok", "%start", "%flags");
      } else if (o.entry === "lex_dispatch") {
        uses.push("%cur", "%flags");
        defs.push("%tok", "%start");
      } else {
        uses.push("%start", "%flags");
        defs.push("%tok");
      }
      break;
    case "call": {
      const f = p.fns.get(o.fn)!;
      if (f.kind === "rule") uses.push(...STATE);
      else {
        uses.push("%cur", "%start", "%flags");
        if (f.terminal) defs.push("%tok");
      }
      break;
    }
    case "tail":
      if (o.fn === "lex_dispatch") uses.push("%cur", "%flags", "%out");
      else uses.push(...STATE);
      break;
    case "ret":
    case "foreign":
      uses.push(...STATE);
      break;
    case "fail":
    case "oracle":
      uses.push("%start");
      break;
    case "word":
      uses.push("%cur", "%start");
      defs.push("%tok");
      break;
    case "wordbr":
      uses.push("%cur", "%start");
      break;
    case "tbl":
      uses.push("%tok");
      break;
    case "ws":
      if (!p.index) uses.push("%cur", "%flags");
      break;
    case "gap":
      uses.push("%start", "%flags");
      break;
    case "resync":
      uses.push("%cur");
      break;
    case "hist":
      uses.push("%cur", "%start");
      break;
  }
  return { uses, defs };
}
export function liveness(p: Program, f: Func) {
  const blocks = blocksOf(f),
    liveIn = new Map<Block, Set<string>>(blocks.map(b => [b, new Set()]));
  const liveOut = (b: Block) => {
    const s = new Set<string>();
    for (const x of succs(b))
      for (const v of liveIn.get(x)!) if (!(b.term.t === "wordbr" && x === b.term.yes && v === "%tok")) s.add(v);
    return s;
  };
  for (let again = true; again;) {
    again = false;
    for (const b of blocks.toReversed()) {
      const s = liveOut(b);
      for (const x of [b.term, ...b.ins.toReversed()]) {
        const { uses, defs } = usesDefs(p, x);
        for (const d of defs) s.delete(d);
        for (const u of uses) s.add(u);
      }
      if (s.size !== liveIn.get(b)!.size) {
        liveIn.set(b, s);
        again = true;
      }
    }
  }
  return { blocks, liveIn, liveOut };
}
export function removeDead(p: Program, f: Func) {
  for (let again = true; again;) {
    again = false;
    const { blocks, liveOut } = liveness(p, f);
    for (const b of blocks) {
      const s = liveOut(b),
        kept: Instr[] = [];
      for (const u of usesDefs(p, b.term).uses) s.add(u);
      for (const i of b.ins.toReversed()) {
        const { uses, defs } = usesDefs(p, i),
          pure = ["mov", "add", "sub", "and", "or", "shl", "shr", "mul", "lds", "tbl", "ldk", "word", "gap"].includes(
            i.op,
          );
        if (pure && defs[0] !== "%cur" && defs[0] !== "%out" && !s.has(defs[0])) {
          again = true;
          continue;
        }
        if (i.op === "call" && i.d && !s.has(i.d)) i.d = null;
        for (const d of defs) s.delete(d);
        for (const u of uses) s.add(u);
        kept.push(i);
      }
      b.ins = kept.reverse();
    }
  }
}
export function tailCalls(p: Program, f: Func) {
  for (const b of blocksOf(f)) {
    const last = b.ins.at(-1);
    if (b.term.t !== "ret" || !last) continue;
    if (
      last.op === "call" &&
      (b.term.v === null ? !f.returns : b.term.v === last.d) &&
      (f.kind === "rule") === (p.fns.get(last.fn)!.kind === "rule")
    ) {
      b.ins.pop();
      b.term = { t: "tail", fn: last.fn, args: last.args };
    } else if (last.op === "lex" && last.entry === "lex" && b.term.v === null && !f.returns) {
      b.ins.pop();
      b.term = { t: "tail", fn: "lex", args: [] };
    }
  }
}

/** With measured counts: tests the frequent cases of a switch first, and keeps a table for the rest if there are many. */
export function peelSwitches(p: Program, f: Func, s: Schedule) {
  for (const b of blocksOf(f)) {
    const t = b.term;
    if (t.t !== "switch") continue;
    const isImpossible = (x: Block) => x.term.t === "fail" && x.term.msg === "unreachable" && !x.ins.length;
    let left = succs(b)
      .filter(x => !isImpossible(x))
      .map(x => ({ x, n: b.edge?.get(x) ?? 0, set: t.targets.reduce((a, y, v) => (y === x ? a | bit(v) : a), 0n) }))
      .sort((x, y) => y.n - x.n);
    let at = b,
      total = left.reduce((a, it) => a + it.n, 0),
      universe = left.reduce((a, it) => a | it.set, 0n);
    while (left.length > 1 && (left.length <= s.chain || (total > 0 && left[0].n / total >= s.peel))) {
      const [top, ...others] = left,
        next = others.length === 1 ? others[0].x : newBlock();
      at.term = { t: "brset", v: t.v, set: top.set, yes: top.x, no: next, universe } as Term;
      total -= top.n;
      universe &= ~top.set;
      at.edge = new Map([
        [top.x, top.n],
        [next, total],
      ]);
      left = others;
      if (others.length === 1) {
        at = null!;
        break;
      }
      next.count = total;
      at = next;
    }
    if (!at) continue;
    if (left.length === 1) {
      at.term = { t: "jmp", to: left[0].x };
      continue;
    }
    const alive = new Set(left.map(it => it.x));
    at.term = { t: "switch", v: t.v, targets: t.targets.map(x => (alive.has(x) ? x : left[0].x)) };
    at.edge = new Map(left.map(it => [it.x, it.n]));
  }
}

export function layout(f: Func, s: Schedule, hottest: number): { hot: Block[]; cold: Block[] } {
  const blocks = blocksOf(f),
    chain = new Map<Block, Block[]>(blocks.map(b => [b, [b]]));
  const edges = blocks
    .flatMap(b => (b.term.t === "switch" ? [] : succs(b).map(to => ({ b, to, n: b.edge?.get(to) ?? 0 }))))
    .sort((x, y) => y.n - x.n);
  const isCold = (b: Block) => (b.count ?? 1) <= hottest * s.coldBelow;
  for (const { b, to } of edges) {
    const x = chain.get(b)!,
      y = chain.get(to)!;
    if (x === y || x.at(-1) !== b || y[0] !== to || to === f.entry || isCold(b) !== isCold(to)) continue;
    x.push(...y);
    for (const it of y) chain.set(it, x);
  }
  const heat = (c: Block[]) => (c[0] === f.entry ? Infinity : Math.max(...c.map(b => b.count ?? 0)));
  const chains = [...new Set(chain.values())].sort((x, y) => heat(y) - heat(x));
  return {
    hot: chains.filter(c => c[0] === f.entry || !isCold(c[0])).flat(),
    cold: chains.filter(c => c[0] !== f.entry && isCold(c[0])).flat(),
  };
}
export { ALL_BYTES };
