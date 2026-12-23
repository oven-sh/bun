// Finds the owner of what each site makes. A function hands the objects that it returns to its callers, which follow them in turn.

import type { Reg } from "../lower";
import type { Body } from "./bodies";
import { leafOf, madeBy, Prover, sortOf, Summary, Walk, type Hold } from "./borrows";
import { dropsOf } from "./coroutines";
import type { Target } from "./facts";
import {
  flagsOf,
  IS_ASYNC,
  IS_CLASS,
  IS_GENERATOR,
  numberOfFunction,
  RUNS_ONCE,
  type IrBlock,
  type IrInstr,
} from "./ir";
import { modelsOf } from "./lending";
import { BOXED, familiesOf, MAX_BOXES, type Depth, type Home, type Kind, type Site } from "./owned";
import { WALKS } from "./sealed";

/** How many lots a function offers its callers, and how far up one goes. */
const [MAX_OFFERS, MAX_HEIGHT, MAX_RECURSION] = [30, 8, 60];
/** How many functions the search for a ring of tail calls visits. */
const MAX_RING = 200;
const WALKERS = new Set<unknown>(WALKS.map(name => "Array.prototype." + name));
/** In a large program, a proof may take a few more steps for each object that it would be about. */
const MIN_STEPS = 150;
/** And a variant is only compiled if it saves this many for each of its instructions. */
const OBJECTS_PER_COPY = 16;
const KINDS: Record<string, Kind> = {
  object: "object",
  array: "array",
  function: "closure",
  cell: "cell",
  instance: "instance",
  map: "map",
  set: "set",
  string: "string",
};

/** The objects that one site makes, as one instruction gets them. */
export interface Lot {
  body: Body;
  instr: IrInstr;
  maker: string;
  kind: string;
  made: Hold | Summary;
  /** That of the callee. */
  from?: Lot;
  /** A built-in makes it inside of its result. */
  isInner: boolean;
  height: number;
  /** How many there are for each run of the instruction. */
  weight: number;
  summary: Summary;
  home?: Home;
  loop?: number;
  box?: Site["box"];
  pins?: Reg[];
  /** In a ring of tail calls. */
  mayGoRound?: boolean;
  /** Its bit among the offers of the function. */
  bit: number;
}
/** Either it makes that, or it gets the offers of that function. */
type Source = [IrInstr, maker: string, Hold | number];
interface Demand {
  bits: number;
  runs: number;
  grant(variant: Depth, bits: number): void;
}
const bitsOf = (lots: Lot[]) => lots.reduce((sum, lot) => sum | (lot.from?.bit ?? 0), 0);
const resultsOf = (builtin: string) => [...new Set(modelsOf(builtin)?.flatMap(madeBy))];
const heatAt = ({ body, instr }: Lot) => body.blockOf[instr.index].heat;
const shareOf = (lot: Lot) => (lot.weight * heatAt(lot)) / (lot.body.fn.blocks[0].heat || 1);

const runsOf = (body: Body, i: IrInstr, from?: Lot) => body.blockOf[i.index].heat * (from ? shareOf(from) : 1);

/** Those that seem to be all that the function has left to do. */
function lastCallsOf({ fn }: Body) {
  function isReturned(value: Reg, block: IrBlock, from: number, jumps = 0): boolean {
    for (const i of block.instrs.slice(from))
      if (i.op === "mov") value = i.args[0] === value ? i.dst : value;
      else if (i.op === "jmp") return jumps < 20 && isReturned(value, block.succs[0], 0, jumps + 1);
      else if (i.op !== "forget") return i.op === "ret" && i.args[0] === value;
    return false;
  }
  return fn.blocks.flatMap(b => {
    const n = b.handler || fn.flags & (IS_ASYNC | IS_GENERATOR) ? -1 : b.instrs.findLastIndex(i => i.op === "call");
    return n >= 0 && isReturned(b.instrs[n].dst, b, n + 1) ? b.instrs[n] : [];
  });
}

const isGiven = (body: Body, r: Reg) => /^(param|argument|closure)$/.test(body.setterOf(r)?.op!);

export class Planner {
  /** Callees come first. */
  lots = new Map<Body, Lot[]>();
  #offers = new Map<number, Lot[] | undefined>();
  #depth = 0;
  /** The variants that are worth their code. The others are only inlined. */
  copies = new Set<number>();
  #results = new Map<string, Hold[]>();
  #sources = new Map<Body, Source[]>();
  /** By the index of their instruction. */
  #earlier = new Map<Body, Map<number, Lot[]>>();
  /** Calls in a recursion, whose callee did not have its offers yet. */
  #postponed: [Body, Source][] = [];
  #late: Lot[] = [];
  #lastCalls = new Map<Body, IrInstr[]>();
  constructor(
    public prover: Prover,
    /** A site that has run less often stays on the heap. */ public minRuns: number,
  ) {}

  /** Each function is to be visited again once the solver has its facts. Only the proofs that those may help are then tried anew. */
  rewind() {
    for (const [body, lots] of this.lots)
      this.#earlier.set(
        body,
        Map.groupBy(lots, lot => lot.instr.index),
      );
    this.lots.clear();
    this.#offers.clear();
    this.#late = [];
  }
  visitAll(ids: number[]) {
    for (const id of ids) this.#visit(id);
    for (const [body, source] of this.#postponed.splice(0)) {
      const lots = this.lots.get(body)!;
      const count = lots.length;
      if (this.#offers.get(source[2] as number)) this.#take(body, source, lots);
      this.#late.push(...lots.slice(count));
    }
  }
  #take(body: Body, source: Source, lots: Lot[]) {
    const [i, maker, what] = source;
    const offers = typeof what === "number" ? this.#visit(what) : [undefined];
    if (!offers) return void this.#postponed.push([body, source]);
    for (const from of offers) {
      const made = from?.summary ?? (what as Hold);
      const lot = this.#earlier
        .get(body)
        ?.get(i.index)
        ?.find(lot => lot.made === made);
      lots.push(
        lot && !lot.mayGoRound && !this.prover.isDoubtful(lot.summary)
          ? ((lot.bit = 0), lot)
          : this.#follow(body, i, maker, made, from),
      );
    }
  }
  #sourcesOf = (body: Body) => {
    const [sources, probe, { blocks, flags }] = [[] as Source[], new Walk(this.prover, body, new Summary()), body.fn];
    const least = blocks[0].heat >= 4 * this.minRuns ? Math.min(1, this.minRuns) : this.minRuns;
    const found = (...source: Source) =>
      void ((typeof source[2] === "number" || familiesOf(source[1]).length) && sources.push(source));
    for (const b of blocks)
      if (b.heat >= least && !(flags & RUNS_ONCE && !body.headOf(b)))
        for (const i of b.instrs) this.#find(probe, i, found);
    return sources;
  };
  #visit(id: number): Lot[] | undefined {
    if (this.#offers.has(id) || this.#depth > MAX_RECURSION) return this.#offers.get(id);
    this.#offers.set(id, undefined);
    const [body, lots] = [this.prover.bodyOf(id), [] as Lot[]];
    if (!body) return [];
    this.#depth++;
    for (const source of this.#sources.getOrInsertComputed(body, this.#sourcesOf)) this.#take(body, source, lots);
    this.#depth--;
    const offers = lots
      .filter(lot => lot.home === "caller" && lot.height < MAX_HEIGHT && !(body.fn.flags & (IS_ASYNC | IS_GENERATOR)))
      .sort((a, b) => shareOf(b) - shareOf(a))
      .slice(0, MAX_OFFERS);
    offers.forEach((lot, n) => (lot.bit = 1 << n));
    this.lots.set(body, lots);
    return (this.#offers.set(id, offers), offers);
  }
  #find(probe: Walk, i: IrInstr, found: (...source: Source) => void) {
    const { op, x } = i;
    const { body } = probe;
    const sort = probe.sortMadeBy(i);
    if (sort)
      return found(i, op === "runtime" ? x : op === "new" ? "new " + body.builtinIn(i.args[0]) : op, sort.itself);
    if (
      op === "concat" ||
      (op === "binary" && x === "+" && !i.isUnary && !i.args.some(r => typeof body.constant(r) === "number"))
    )
      return found(i, op, sortOf("string").itself);
    if (op !== "call" && op !== "new" && op !== "runtime") return;
    // Any other callee leaves its result on the heap.
    const targets = op === "runtime" ? ["runtime:" + x] : probe.targetsOf(i);
    const target = targets?.length === 1 && targets[0] !== "%generator.next" ? targets[0] : probe.guessOf(i);
    if (typeof target === "number" && (numberOfFunction(target) < 0 || /^(call|apply)$/.test(body.methodOf(i)!)))
      return;
    if (/^Array\.(from|of)$/.test(target as string) && body.builtinIn(i.args[1]) !== "Array") return;
    if (op === "new" && !(typeof target === "number" && flagsOf(target) & IS_CLASS)) return;
    if (WALKERS.has(target) && i.args.length === 3 && !x.spread) {
      const [callback, other] = probe.sortsIn(i.args[2]) ?? [];
      if (!other && typeof callback?.target === "number") found(i, target as string, callback.target);
    }
    if (typeof target === "number") flagsOf(target) & (IS_ASYNC | IS_GENERATOR) || found(i, op, target);
    else if (target)
      for (const hold of this.#results.getOrInsertComputed(target, resultsOf))
        found(i, op === "runtime" ? x : target, hold);
  }
  /** Whether only tail calls may lead from one of these back to its function. They may get a closure to call. */
  #closesRing(first: Body, calls: IrInstr[], closure?: Target) {
    const bodies = new Map([[first, 0]]);
    for (const [body, distance] of bodies)
      for (const i of this.#lastCalls.getOrInsertComputed(body, lastCallsOf)) {
        if (body === first && !calls.includes(i)) continue;
        const probe = new Walk(this.prover, body, new Summary());
        const guess = () => probe.guessOf(i) || (distance < 2 && isGiven(body, i.args[0]) ? closure : undefined);
        for (const target of probe.targetsOf(i) ?? [guess()]) {
          if (!target || target === first.fn.id || /\.(call|apply)$/.test(`${target}`)) return true;
          const next = typeof target === "number" && bodies.size < MAX_RING && this.prover.bodyOf(target);
          if (next) bodies.getOrInsert(next, distance + 1);
        }
      }
    return false;
  }
  #follow(body: Body, instr: IrInstr, maker: string, made: Hold | Summary, from?: Lot): Lot {
    const calledBy = from && maker !== instr.op ? maker : undefined;
    const walk = this.prover.follow(
      body,
      instr,
      made,
      this.minRuns > 1 ? MIN_STEPS + 4 * runsOf(body, instr, from) : Infinity,
      calledBy,
    );
    const { summary } = walk;
    const lot: Lot = {
      body,
      instr,
      maker,
      kind: from?.kind ?? leafOf(made as Hold).name,
      made,
      from,
      isInner: from ? !!calledBy : !!(made as Hold).inner,
      height: from ? from.height + 1 : 0,
      weight: from ? shareOf(from) : 1,
      summary,
      home: undefined,
      loop: undefined,
      bit: 0,
    };
    if (summary.fault) return lot;
    const block = body.blockOf[instr.index];
    const head = body.headOf(block);
    const live = new Set(head ? walk.holds.keys().flatMap(r => body.liveAt(r)) : []);
    // Whether one may still be needed when the next is made.
    const ahead = new Set([block]);
    let overlaps = false;
    for (const b of live.has(block) ? ahead : [])
      for (const to of b.handler ? [...b.succs, b.handler] : b.succs)
        if (live.has(to)) (ahead.add(to), (overlaps ||= to === block));
    if (head && !live.has(head) && !summary.stores) lot.loop = head.id;
    if (!summary.needsRegion) {
      const calls = [...walk.holds.keys()].flatMap(r => body.usersOf(r)).filter(i => i.op === "call");
      const isInside = summary.isInside || from?.summary.isInside;
      if (isInside && instr.op === "call") calls.push(instr);
      // Each round would keep a frame.
      if (calls.length && !body.facts.cannotRecurse && this.#closesRing(body, calls, (made as Hold).sort?.target))
        lot.mayGoRound = summary.needsRegion = true;
      else if (isInside) lot.pins = [instr, ...calls].map(i => i.dst);
    }
    const isSingle = !overlaps && !lot.isInner && !summary.needsRegion;
    if (!walk.suspends) lot.home = summary.returned.size || summary.stores ? "caller" : isSingle ? "frame" : "region";
    else if (isSingle && BOXED.test(maker) && !summary.returned.size && body.boxes < MAX_BOXES)
      [lot.home, lot.box] = ["coroutine", { slot: body.boxes++, drops: dropsOf(walk, instr) }];
    else ((walk.at = instr), walk.fail("held in a suspension"));
    return lot;
  }

  /** Of each site: its own lot, and the one as which most of its objects end. */
  fates() {
    const takers = Map.groupBy([...this.lots.values()].flat(), lot => lot.from);
    const worth = (lot: Lot) => heatAt(lot) * (lot.home ? 1 : 4);
    return (takers.get(undefined) ?? []).map(lot => {
      let last = lot;
      for (let all; (all = takers.get(last));) last = all.reduce((a, b) => (worth(b) > worth(a) ? b : a));
      return { lot, last, runs: heatAt(lot) };
    });
  }
  /** For each site: its function, index and operation, then its home or its fault, and where that is. */
  table() {
    const rows = this.fates().map(({ lot, last }) => {
      const { reason = last.home, culprit = "", fn = last.body.fn.id } = last.summary.fault ?? {};
      return [
        lot.body.fn.id,
        lot.instr.index,
        lot.instr.op,
        last.home ?? "heap",
        reason,
        `${culprit} in ${this.prover.bodyOf(fn)!.fn.name}`.replace(/\s/g, " "),
      ];
    });
    return rows.map(row => row.join("\t")).join("\n");
  }

  /** By the id of a function, the facts that the owners rest on. */
  grounds() {
    const owners = this.lots.values().flatMap(lots => lots.filter(({ home }) => home && home !== "caller"));
    const [seen, all] = [new Set(owners.map(lot => lot.summary)), new Map<number, Set<number>>()];
    for (const { grounds = [] } of seen)
      for (const one of grounds)
        one instanceof Summary ? seen.add(one) : all.getOrInsertComputed(one[0], () => new Set()).add(one[1]);
    return all;
  }
  /** By four times the id of a function, plus the number of its variant. */
  plans() {
    const plans = new Map<number, Map<Reg, Site>>();
    const demands = new Map<Body, Demand[]>();
    /** Of the functions whose variants have been chosen. */
    const suppliers = new Map<Body, (demand: Demand) => void>();
    const ask = (callee: Body, demand: Demand) =>
      suppliers.has(callee) ? suppliers.get(callee)!(demand) : demands.getOrInsert(callee, []).push(demand);
    for (const lots of Map.groupBy(
      this.#late.filter(lot => lot.home && lot.home !== "caller"),
      lot => lot.instr,
    ).values())
      ask(lots[0].from!.body, { bits: bitsOf(lots), runs: heatAt(lots[0]), grant() {} });
    for (const [body, lots] of [...this.lots].reverse()) {
      if (!lots.some(lot => lot.home)) continue;
      const [asked, offers] = [demands.get(body) ?? [], this.#offers.get(body.fn.id)!];
      const [variants, runs] = [[0], [body.fn.blocks[0].heat, 0, 0]];
      const worth = (bits: number) => offers.reduce((sum, lot) => (bits & lot.bit ? sum + shareOf(lot) : sum), 0);
      const best = (all: number[], bits: number) => all.reduce((a, b) => (b & ~bits || worth(b) <= worth(a) ? a : b));
      const wanted = [...Map.groupBy(asked, ({ bits }) => bits)]
        .map(([bits, all]) => [bits, all.reduce((sum, { runs }) => sum + runs, 0)])
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6);
      const gain = (more: number) =>
        wanted.reduce((sum, [bits, runs]) => sum + runs * worth(best([...variants, more], bits)), 0);
      while (variants.length <= Math.min(2, wanted.length))
        variants.push(wanted.reduce((a, [b]) => (gain(b) > gain(a) ? b : a), 0));
      const supply = (demand: Demand) => {
        const n = variants.indexOf(best(variants, demand.bits));
        if (n) (demand.grant(n as Depth, variants[n]), (runs[n] += demand.runs), (runs[0] -= demand.runs));
      };
      suppliers.set(body, supply);
      asked.forEach(supply);
      const groups = Map.groupBy(lots, lot => lot.instr);
      variants.forEach((bits, n) => {
        if (n && runs[n] * worth(bits) >= (this.minRuns > 1 ? OBJECTS_PER_COPY * body.blockOf.length : 0))
          this.copies.add(4 * body.fn.id + n);
        const add = (all: Lot[], more: Partial<Site>) =>
          plans
            .getOrInsertComputed(4 * body.fn.id + n, () => new Map())
            .set(all[0].instr.dst, { ...siteOf(all), ...more });
        for (const all of groups.values()) {
          const owned = all.filter(lot => lot.home && (lot.home !== "caller" || bits & lot.bit));
          if (!owned.length) continue;
          const callee = owned.find(lot => lot.from)?.from!.body;
          const [made, mine] = [all, owned].map(lots => lots.filter(lot => !lot.from));
          if (mine.length === made.length && made.some(lot => lot.isInner)) add(made, { result: 2 });
          else if (mine.length && made.every(lot => lot.isInner || mine.includes(lot)))
            add(
              made.filter(lot => !lot.isInner),
              {},
            );
          if (callee)
            ask(callee, {
              bits: bitsOf(owned),
              runs: (Math.max(runs[n], 0.01) * heatAt(owned[0])) / (body.fn.blocks[0].heat || 1),
              grant: (result, bits) =>
                add(
                  owned.filter(lot => !lot.from || bits & lot.from.bit),
                  { callee: callee.fn.id, result, keepsResult: mine.length < made.length },
                ),
            });
        }
      });
    }
    return plans;
  }
}
function siteOf(lots: Lot[]): Site {
  const [{ kind, maker, loop, instr }] = lots;
  return {
    index: instr.index,
    kind: KINDS[kind] ?? "other",
    maker,
    home: (["coroutine", "caller", "region", "frame"] as const).find(home => lots.some(lot => lot.home === home))!,
    loop: lots.every(lot => lot.loop === loop) ? loop : undefined,
    needsRegion: lots.some(lot => lot.summary.needsRegion),
    isWritten: lots.some(lot => lot.summary.isWritten) ? 2 : 0,
    grows: lots.some(lot => lot.summary.grows),
    isPruned: lots.some(lot => lot.summary.isPruned) || undefined,
    box: lots[0].box,
    pins: lots.some(lot => lot.pins) ? lots.flatMap(lot => lot.pins ?? []) : undefined,
  };
}
