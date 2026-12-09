"use dough";
import { check, getenv } from "dough";
import { Alone, asksForThreads } from "./alone.ts";
import { setAside } from "./body.ts";
import { Effects } from "./effects.ts";
import { isHosted } from "./guest.ts";
import { countDefinitions } from "./inline.ts";
import { Block, Diag, Fn, Ins, Op, PK, Place, Proj, Signature, VK, Var, isOfCrew, lineOf, successors } from "./ir.ts";
import { Layout } from "./layout.ts";
import { Origins } from "./origins.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { Shared, runsAmongThreads } from "./shared.ts";
import { Field, TK, Type } from "./types.ts";
import { isAnyBits } from "./verify.ts";

const APART = ["use alone", "use parallel", "use attempt", "use beside", "use meanwhile", "use woven", "use replaceable", "use model"];
/** None of them fills a field that it names itself. `Shared` would have to note that as written. */
const ALLOWED = new Set(
  (
    "vecPush vecPop vecReserve vecTruncate vecSwap vecInsert vecRemove vecDrain vecInsertAll vecAppendCopies vecMove vecPut vecClaim elementsOf fixedLoad frame " +
    "typedNew typedStale typedSub typedCopy typedLarger typedWider typedMoved typedNear typedOne typedOffset typedApart typedSame fixedNew fixedCopy fixedSame tail atLeast bytesOf bytesOfUnits unitsOf lent mayLend letters " +
    "typedLoadNow typedPeekNow typedStoreNow typedExchangeNow typedReplaceNow typedAddNow typedSubNow typedAddress typedAndNow typedOrNow typedXorNow atomicLoad compareExchange exchange atomicAdd atomically " +
    "comeTogether part mayHaveThreads crewSize allowStack isTogether threads isThread hire spin isOut isTask taskNumber self hold letBe current again replays recordsUsed changeOwner common isShared isMine " +
    "holdsAddress isZero addressHash hashOfKey addressOf addressAsName offBy abort single textNew longerTextNew asAtom literal literalAt letters unusual unexpected hide clearStack openBytes openWord openVector " +
    "v_has round heapEnd usedIn borrowedChild argument carried environment clock busy ticks cycles stackIsLow stackLeft forbid isPreserved hasImage givenSeed takesAdditions hasTools isArm64 bytesInPage keepAway"
  ).split(" "),
);
const KEPT = ["use inline", "use noinline", "use cold", "use table", "use shared", "use alone", "use among threads", "use first", "use values", "use gate", "use tool", "use gates", "use all gates", "use gates like this"];
/** For other processes */
const LAUNCHING = [13, 14, 16, 33, 44, 45, 53, 59, 60, 61, 62, 80, 105, 106, 109, 112, 116, 157, 292, 293, 319, 434, 436];
const NETWORK = [41, 42, 48, 49, 50, 51, 52, 54, 55, 232, 233, 247, 283, 286, 288, 290, 291, 294, 424, 441];
/** Files, the clock, waiting and the end of the process */
const CALLS = [0, 1, 3, 5, 7, 8, 17, 18, 20, 24, 28, 35, 39, 40, 63, 72, 73, 74, 75, 76, 77, 79, 91, 93, 102, 104, 110, 137, 138, 193, 196, 202, 204, 217, 231, 254, 255, 257, 258, 260, 262, 263, 264, 265, 266, 267, 268, 269, 280, 285, 296, 302, 316, 318, 326, 327, 328, 332, 437, 452];

const QUESTIONS = [95, 98, 99, 107, 108, 111, 115, 140];
const SYSTEM = new Set<int>([...LAUNCHING, ...NETWORK, ...CALLS, ...QUESTIONS]);

const isThread = (fn: Fn): boolean => fn.directives.includes("use thread");
const saysFirst = (fn: Fn): boolean => fn.directives.includes("use first");

export function isRoot(fn: Fn): boolean {
  return isThread(fn) || fn.directives.includes("use together");
}

export function startsThreads(reach: Reach): boolean {
  return reach.fns.some(isThread);
}

/** Each thread has a copy of them. */
export function refuseLentGlobals(p: Program, reach: Reach, effects: Effects): void {
  const copied = new Map<int, Var>(p.globals.filter(g => !g.isRaced && !g.isCache && !g.isPerThread).map(g => [g.index, g]));
  for (const root of reach.fns.filter(isRoot)) {
    effects.eachLent(root, (key, by, call) => {
      if (copied.has(key)) p.fail("thread", "Threads change '" + copied.get(key)!.name + "', which has to be a PerThread or ForAll", call.module ?? by.module, call.pos);
    });
  }
}

/** The first `steps` steps stay in what no other thread gets at. */
export function isPrivate(place: Place, steps: int = place.projs.length): boolean {
  return place.isInVariable(steps) && !place.base.isRaced;
}

/** It makes no difference to it what other threads do. */
function isHarmless(ins: Ins): boolean {
  if (ins.place !== null) return (ins.op === Op.Load || ins.op === Op.Store) && isPrivate(ins.place) && ins.place.base.kind !== VK.Global;
  return [Op.Nop, Op.Mov, Op.Zero, Op.Call, Op.Jmp, Op.Br, Op.Ret, Op.Trap].includes(ins.op) || ins.name === "isTogether";
}

/** Likewise, once `Shared` has looked at it */
export function isUnshared(place: Place, steps: int = place.projs.length): boolean {
  return isPrivate(place, steps) || (steps < 30 && ((place.apart >> steps) & 1) !== 0);
}

class Way {
  constructor(
    readonly from: Fn,
    readonly call: Ins,
    /** No call on it depends on an object. */
    readonly isSure: boolean,
  ) {}
}

/** What can run while several threads share the heap loads and stores at once what takes more than a word, and counts on nothing that it has not got in a variable. All else traps. */
export class Racing {
  private readonly ways = new Map<Fn, Way | null>();
  /** What none but the first thread gets to */
  private readonly first = new Map<Fn, Way | null>();
  /** What the others use */
  private readonly globals = new Map<Var, Fn>();
  private readonly holders = new Map<Field, Fn>();
  private readonly blindly = new Set<Fn>();
  private origins: Origins | null = null;

  constructor(
    private readonly p: Program,
    private readonly reach: Reach,
    /** What the nucleus calls anywhere */
    private readonly fromC: Gc<Fn[]>,
  ) {}

  /** An interpreter can still get a second body, which is none. */
  private isEarly = false;

  private staysApart(fn: Fn): boolean {
    if (!this.isEarly && fn.directives.includes("use threaded")) return true;
    return !isRoot(fn) && !fn.directives.includes("use among threads") && (isHosted(fn) || fn === fn.module.init || fn.shunsThreads || (isOfCrew(fn) && !fn.directives.includes("use shared") && fn.noinline) || fn.directives.some(d => APART.includes(d) && !(d === "use alone" && saysFirst(fn))));
  }

  /** An address that lasts can lead into it. */
  private hasRoom(t: Type): boolean {
    return t.room > 0 ? !isAnyBits(t.elem!) : (t.kind === TK.Struct ? t.cls!.fields.map(f => f.type) : t.members.slice()).some(part => this.hasRoom(part));
  }

  /** The fields on the way that have a resource in them */
  private holdersOf(place: Place): Field[] {
    return place.projs.flatMap(s => (s.field !== null && this.p.types.isLinear(s.field.type) ? [s.field] : []));
  }

  private isLeftToFirst(place: Place): boolean {
    const all = this.holdersOf(place);
    return all.at(0)?.owner.isValue === false && !all.some(f => this.holders.has(f));
  }

  private isAllowed(ins: Ins, isFirst: boolean): boolean {
    if (ins.op === Op.CallValue) return !this.reach.open.has(ins.ty!);
    const g = ins.place?.base;
    if (g?.isChanged === true && ins.op !== Op.Load && ins.op !== Op.Len && !(isFirst && !this.globals.has(g!) && !this.hasRoom(g!.type))) return false;
    if (ins.op === Op.MoveOut || ins.op === Op.MoveIn) return isPrivate(ins.place!) || !this.p.types.isLinear(ins.place!.type) || (isFirst && this.isLeftToFirst(ins.place!));
    if (ins.op !== Op.Prim) return true;
    if (ins.name.startsWith("SYS(")) return SYSTEM.has(parseInt(ins.name.slice(4)) | 0);
    if ((ins.name.startsWith("vec") || ins.name === "typedMoved") && this.p.types.isLinear(ins.ty!)) return false;
    const isPlain = (t: Type): boolean => t.isUnit() || (t.kind >= TK.Bool && t.kind <= TK.Simd) || (t.kind === TK.Slice && (t.name !== "" || isAnyBits(t.elem!))) || (t.cls?.cpu ?? -1) >= 0;
    return ALLOWED.has(ins.name) || (this.p.pure.has(ins.name) && ins.args.every(a => isPlain(a.type)));
  }

  /** `says`: the ways out are closed. */
  private walk(says: boolean, visit: (fn: Fn, all: Ins[]) => void): void {
    const alone = new Alone(this.p, this.reach, true), origins = (this.origins = says ? null : new Origins(this.reach, true));
    for (const fn of [...this.reach.fns.filter(isThread), ...this.fromC]) this.ways.set(fn, null);
    this.follow(false, alone, origins, visit);
    for (const fn of this.reach.fns) if (isRoot(fn) && !this.ways.has(fn) && !this.first.has(fn)) this.first.set(fn, null);
    this.follow(true, alone, origins, visit);
  }

  private follow(isFirst: boolean, alone: Alone, origins: Origins | null, visit: (fn: Fn, all: Ins[]) => void): void {
    const says = origins === null;
    for (const [fn, way] of isFirst ? this.first : this.ways) {
      if (this.p.isPolicy(fn.module) || fn === this.p.allPieces) continue;
      if (this.staysApart(fn) || alone.isGiven(fn) || (says && !fn.races && !this.before(fn, alone, false).every(isHarmless))) {
        fn.shunsThreads ||= says;
        continue;
      }
      const all = this.before(fn, alone, says);
      visit(fn, all);
      for (const ins of all) {
        if (!isFirst && ins.place?.base.kind === VK.Global) this.globals.set(ins.place!.base, fn);
        if (!isFirst && ins.place !== null) for (const f of this.holdersOf(ins.place)) this.holders.set(f, fn);
        if (ins.op > Op.Call && ins.op <= Op.CallValue) for (const t of origins?.targets(ins) ?? []) this.blindly.add(t);
        const targets = origins?.targets(ins) ?? this.reach.targets(ins).slice();
        if (origins !== null && origins.loose !== "" && this.lists && !this.isEarly) console.error("loose\t" + lineOf(ins.module ?? fn.module, ins.pos) + "\t" + origins.loose + "\t" + targets.length);
        if (origins !== null) origins.loose = "";
        for (const t of targets) {
          const ends = !isFirst && (t.isForFirst || saysFirst(t));
          t.shunsOthers ||= says && ends;
          if (this.ways.has(t) || this.first.has(t)) continue;
          const next = new Way(fn, ins, targets.length === 1 && way?.isSure !== false);
          if (isFirst || ends) this.first.set(t, next);
          else this.ways.set(t, next);
        }
      }
    }
  }

  private before(fn: Fn, alone: Alone, says: boolean): Ins[] {
    const all: Ins[] = [], seen = new Set<Block>(fn.blocks.slice(0, 1));
    for (const b of seen) {
      for (const [i, ins] of b.ins.entries()) {
        if (!this.p.isPolicy(ins.module ?? fn.module) && (!this.isAllowed(ins, this.first.has(fn)) || alone.stopsAt(ins))) {
          if (says) this.stop(fn, b, i);
          break;
        }
        all.push(ins);
        if (ins.handler !== null) seen.add(ins.handler);
        if (ins.op === Op.Br && asksForThreads(fn, b, i)) seen.add(ins.to!);
        else successors(ins, to => void seen.add(to));
      }
    }
    return all;
  }

  private readonly lists: boolean = getenv("DOUGH_DUMP") === ":threads";

  private tellWhoLooks(place: Place): void {
    for (const other of [this.globals.get(place.base), ...this.holdersOf(place).map(f => this.holders.get(f))]) {
      if (other !== undefined) console.error("seen\t" + place.base.name + "\t" + this.wayTo(other).join(" > "));
    }
  }

  private stop(fn: Fn, b: Block, at: int): void {
    const ins = b.ins[at], test = new Ins(Op.Prim, ins.pos);
    if (this.lists) console.error("trap\t" + lineOf(ins.module ?? fn.module, ins.pos) + "\t" + (ins.place?.base.name ?? ins.fn?.name ?? ins.name) + "\t" + this.wayTo(fn).join(" > "));
    if (this.lists && this.first.has(fn) && ins.place !== null) this.tellWhoLooks(ins.place);
    else if (this.lists && fn.races && ins.place?.base.isChanged === true) console.error("changed\t" + ins.place!.base.name + "\t" + this.wayTo(fn).join(" > "));
    if (ins.place?.base.isChanged === true && !b.cold && this.wayInto(fn)?.isSure !== false) this.refuse(fn, ins);
    test.name = "notTogether";
    test.origin = ins.origin;
    b.ins = [...b.ins.slice(0, at), test, ...b.ins.slice(at)];
  }

  /** Not trusted */
  findSolos(): Fn[] {
    const others: Fn[] = [];
    this.isEarly = true;
    for (const fn of this.reach.fns) for (const b of fn.blocks) for (const ins of b.ins) ins.isSolo = true;
    this.walk(false, (fn, all) => {
      others.push(fn);
      for (const ins of all) ins.isSolo = false;
    });
    return others;
  }

  /** Not trusted. What is called with threads and without gets a second body for the first. */
  double(groups: Fn[][]): void {
    const among = new Map<Fn, Gc<Set<Ins>>>(), twins = new Map<Fn, Fn>();
    this.isEarly = true;
    this.walk(false, (fn, all) => void among.set(fn, new Set<Ins>(all)));
    const isApt = (fn: Fn): boolean => among.has(fn) && !isRoot(fn) && !fn.resumable && !fn.module.isForThreads && fn.name !== "$meanwhile" && fn.name !== "$mayRest";
    const solo = new Set<Fn>(this.reach.fns.filter(fn => !among.has(fn) || (isApt(fn) && (fn.isEntry || fn.directives.includes("use threaded")))));
    const note = (ins: Ins): void => {
      if (ins.op >= Op.Call && ins.op <= Op.CallValue) for (const t of this.origins!.targets(ins)) if (isApt(t)) solo.add(t);
    };
    for (const [fn, all] of among) for (const b of fn.blocks) for (const ins of b.ins) if (!all.has(ins)) note(ins);
    for (const fn of solo) for (const b of fn.blocks) b.ins.forEach(note);
    for (const fn of solo) if (isApt(fn)) twins.set(fn, this.twinOf(fn));
    for (const all of among.values()) for (const ins of all) if (ins.op === Op.Call) ins.fn = twins.get(ins.fn!) ?? ins.fn;
    const both = new Set<Fn>([...among.keys()].filter(fn => fn.resumable && !fn.module.isForThreads));
    for (const fn of both) for (const b of fn.blocks) for (const ins of b.ins) for (const t of this.origins!.targets(ins)) both.add(t);
    for (const fn of this.reach.fns) fn.shunsTasks = fn.module.isForThreads || (isApt(fn) && !fn.module.isLib && !solo.has(fn) && !both.has(fn));
    for (const [fn, twin] of twins) if (this.blindly.has(fn) || this.fromC.includes(fn)) this.passOn(fn, twin);
    for (const group of groups) group.push(...group.filter(fn => twins.has(fn)).map(fn => twins.get(fn)!));
    if (this.lists) for (const fn of twins.keys()) console.error("twin\t" + fn.module.path + "\t" + fn.name);
  }

  private twinOf(fn: Fn): Fn {
    const twin = new Fn(this.p.fns.length, fn.name, fn.module, fn.pos);
    this.p.fns.push(twin);
    setAside(fn).giveTo(twin);
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        ins.isSolo = true;
        if (ins.name !== "isTogether") continue;
        ins.op = Op.Mov;
        ins.name = "";
        ins.signature = null;
        ins.a = this.p.constant(this.p.types.bool, 0, "");
      }
    }
    twin.directives.push(...fn.directives.filter(d => KEPT.includes(d)));
    twin.state = fn.state;
    twin.ret = fn.ret;
    twin.cls = fn.cls;
    twin.anchor = fn.anchor;
    twin.cpu = fn.cpu;
    twin.size = fn.size;
    [twin.isInit, twin.isCtor, twin.isDispose, twin.isTable] = [fn.isInit, fn.isCtor, fn.isDispose, fn.isTable];
    [twin.checked, twin.throws, twin.inline, twin.noinline, twin.cold, twin.hides] = [true, fn.throws, fn.inline, fn.noinline, fn.cold, fn.hides];
    countDefinitions(fn);
    countDefinitions(twin);
    return twin;
  }

  private passOn(fn: Fn, twin: Fn): void {
    const temp = (t: Type): Var => fn.vars[fn.vars.push(new Var(fn.vars.length, VK.Temp, t)) - 1];
    const [asks, test, call, leave] = [Op.Prim, Op.Br, Op.Call, Op.Ret].map(op => new Ins(op, fn.pos));
    const id = fn.blocks.reduce<int>((most, b) => Math.max(most, b.id), 0), start = new Block(id + 1), other = new Block(id + 2);
    asks.name = "isTogether";
    test.a = asks.dst = temp(this.p.types.bool);
    asks.signature = new Signature(asks, [], this.p.types.bool);
    test.to = other;
    test.other = fn.blocks[0];
    call.fn = twin;
    call.args = fn.params.slice();
    const cell = fn.params.at(0)?.type.cls ?? null;
    if (cell?.isClosure === true && cell!.fields.length === 0) (call.args[0] = this.p.constant(cell!.type!, 0, "")).cell = cell;
    if (!fn.ret!.isUnit()) leave.a = call.dst = temp(fn.ret!);
    start.ins.push(asks, test);
    other.ins.push(call, fn.ret!.kind === TK.Never ? new Ins(Op.Trap, fn.pos) : leave);
    other.cold = start.reachable = other.reachable = true;
    fn.blocks = [start, ...fn.blocks, other];
    for (const [i, b] of fn.blocks.entries()) b.order = i;
    for (const b of fn.blocks) b.loopEnd += b.isLoop ? 1 : 0;
    countDefinitions(fn);
  }

  /** For the prover. Not trusted: loads that have a variable of their own can be merged. */
  prepare(): void {
    this.walk(false, (fn, all) => {
      if (all.every(isHarmless)) return;
      fn.races = true;
      fn.isForFirst = this.first.has(fn) && !isRoot(fn);
      this.split(fn);
    });
  }

  private split(fn: Fn): void {
    const ts = this.p.types;
    for (const b of fn.blocks) {
      for (let i = 0; i < b.ins.length; i++) {
        const ins = b.ins[i], place = ins.place;
        if (place === null || ins.op === Op.FactDef || ins.op === Op.FactUse || ins.op === Op.Touch || ins.op === Op.Nop || this.p.isPolicy(ins.module ?? fn.module)) continue;
        const isFit = (t: Type, steps: int): boolean => t.room === 0 && (t.kind === TK.Slice || t.kind === TK.Typed || (t.kind === TK.Array && ts.isCopy(t.elem!))) && !isPrivate(place, steps);
        let at = place.projs.findIndex((s, k) => s.kind === PK.Index && isFit(s.from, k));
        if (at < 0 && ins.op === Op.Len && place.type.kind !== TK.Array && isFit(place.type, place.projs.length)) at = place.projs.length;
        if (at < 0) continue;
        const from = at < place.projs.length ? place.projs[at].from : place.type, view = from.kind === TK.Array ? ts.elementsOf(from) : ts.borrowed(from);
        const load = new Ins(from.kind === TK.Slice ? Op.Load : Op.Borrow, ins.pos), rest = place.projs.slice(at);
        load.origin = ins.origin;
        load.dst = new Var(fn.vars.length, VK.Temp, view);
        load.place = new Place(place.base, place.deref, place.projs.slice(0, at), from);
        fn.vars.push(load.dst!);
        if (rest.length > 0) rest[0] = new Proj(PK.Index, null, rest[0].index, view, rest[0].type);
        if (rest.length > 0) rest[0].checked = place.projs[at].checked;
        load.proven = ins.proven & ((1 << at) - 1);
        ins.proven >>>= at;
        ins.place = new Place(load.dst!, false, rest, rest.length > 0 ? place.type : view);
        b.ins.splice(i, 0, load);
      }
    }
  }

  private wayInto(fn: Fn): Way | null {
    return this.ways.get(fn) ?? this.first.get(fn) ?? null;
  }

  private wayTo(fn: Fn): string[] {
    const way = this.wayInto(fn);
    return way === null ? [fn.name] : [...this.wayTo(way.from), fn.name];
  }

  private refuse(fn: Fn, ins: Ins): void {
    let at = ins, within = fn;
    const notes: string[] = [];
    while ((at.module ?? within.module).isLib && at.askedIn?.isLib !== false && this.wayInto(within) !== null) {
      notes.push("in " + lineOf(at.module ?? within.module, at.pos));
      [at, within] = [this.wayInto(within)!.call, this.wayInto(within)!.from];
    }
    const isAsked = (at.module ?? within.module).isLib && at.askedIn !== null;
    const what = ins.place?.base.isChanged === true ? "Threads change '" + ins.place!.base.name + "', which has to be a PerThread or ForAll" : "This is not for while there are threads";
    this.p.diags.push(new Diag("thread", what, isAsked ? at.askedIn! : (at.module ?? within.module), isAsked ? at.askedAt : at.pos, notes));
  }

  /** On what is going to be written */
  close(): void {
    for (const fn of this.reach.fns.filter(isRoot)) {
      if (!fn.module.isLib || this.p.guest !== null) this.p.fail("trusted", "Only the library knows who is at work", fn.module, fn.pos);
      if (isThread(fn) && (fn.throws || fn.params.some(v => this.p.types.holdsView(v.type)))) this.p.fail("trusted", "This cannot be left to another thread", fn.module, fn.pos);
    }
    this.walk(true, (fn, all) => {
      for (const ins of all) {
        ins.races = !this.p.isPolicy(ins.module ?? fn.module);
        if (ins.place?.base.kind === VK.Global && !ins.place!.base.isScratch) ins.place!.base.isSeenByTasks = true;
        check(!(ins.place?.base.isRaced === true && ins.place!.deref));
      }
      if (this.lists) console.error((this.first.has(fn) ? "first\t" : "in\t") + fn.module.path + "\t" + this.wayTo(fn).join(" > "));
    });
    for (const g of this.globals.keys()) g.isSeenByOthers = true;
    if (this.lists) for (const fn of [...this.ways.keys(), ...this.first.keys()]) if (fn.shunsThreads) console.error("apart\t" + fn.module.path + "\t" + this.wayTo(fn).join(" > "));
  }
}

/** Each thread has room for each kind of row, so there had better be few. */
function relaxRows(reach: Reach, l: Layout): void {
  const all = reach.fns.flatMap(fn => fn.blocks.flatMap(b => b.ins.filter(ins => ins.op === Op.Addr || (ins.op === Op.Conv && l.isTagged(ins.a!.type) && l.isTagged(ins.dst!.type)))));
  const lent = new Set<Type>(all.filter(ins => ins.op === Op.Addr && l.isNarrow(ins.place!.type) && ins.place!.projs.at(-1)?.from.kind === TK.Struct).map(ins => l.laidOutAs(ins.place!.projs.at(-1)!.from)));
  for (const fn of reach.fns.filter(each => each.races)) for (const b of fn.blocks) for (const ins of b.ins) {
    if (ins.ty !== null && (ins.name.startsWith("vec") || ins.name.startsWith("typed"))) l.relax(ins.ty, lent);
  }
  for (let more = true; more; ) more = all.filter(ins => ins.op === Op.Conv && l.isLax(ins.a!.type) && l.relax(ins.dst!.type, lent)).length > 0;
}

/** All that lies on the way to a place or in it has to be laid out for that. */
export function layOutForThreads(reach: Reach, l: Layout, fromC: Fn[]): void {
  if (startsThreads(reach) && getenv("DOUGH_ALL_SHARED") === undefined) {
    const shared = (l.shared = new Shared(reach, l, [...reach.fns.filter(fn => fn.directives.includes("use thread")), ...fromC.filter(runsAmongThreads)]));
    for (const fn of reach.fns) shared.mark(fn);
  }
  for (const fn of startsThreads(reach) ? reach.fns : []) {
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        const place = ins.place, isLent = (ins.op === Op.Addr || ins.op === Op.Borrow) && (ins.dst!.type.has(TK.Ref) || place!.type.kind === TK.Union);
        if (isLent || (ins.races && place !== null && place.projs.some((_, i) => !isUnshared(place, i + 1)))) for (const s of place!.projs) if (s.field !== null) l.align(s.field.owner);
        if (!ins.races) continue;
        if (ins.op === Op.New) for (const f of ins.dst!.type.cls!.fields) l.align(f.owner);
        if (place !== null) for (const [i, t] of [...place.projs.map(s => s.from), place.type].entries()) if (!isUnshared(place, i)) l.race(t);
        if (ins.op === Op.New) for (const f of ins.dst!.type.cls!.fields) l.race(f.type);
        if (ins.op === Op.Conv) for (const t of [ins.dst!.type, ...ins.dst!.type.members]) if (t.kind === TK.Box || (t.isPinned() && ins.a!.type === t.elem)) l.race(t.elem!);
        if (ins.op === Op.Prim && ins.ty !== null) l.race(ins.ty);
        if (ins.op === Op.Prim) for (const a of ins.args) l.race(a.type.kind === TK.Ref ? a.type.elem! : a.type.kind === TK.Fixed ? a.type : l.ts.bool);
      }
    }
  }
  l.settleRaces();
  if (l.shared !== null) relaxRows(reach, l);
  const isUnfit = (ins: Ins): boolean => {
    const elem = ins.name === "fixedNew" ? ins.ty : ins.op === Op.New ? (ins.dst!.type.cls!.tail?.type.elem ?? null) : ins.op === Op.Call && ins.dst?.type.kind === TK.Fixed ? ins.dst!.type.elem : null;
    return elem !== null && l.isUnfitRow(elem);
  };
  for (const fn of startsThreads(reach) ? reach.fns : []) {
    for (const ins of fn.module.isLib ? [] : fn.blocks.flatMap(b => b.ins.filter(isUnfit))) {
      reach.p.diags.push(new Diag("thread", "Threads cannot share a " + ins.dst!.type.toString(), ins.askedIn ?? ins.module ?? fn.module, ins.askedIn !== null ? ins.askedAt : ins.pos, []));
    }
  }
}
