// Follows a new object through all that may see it, to prove that none of that keeps it. See "Ownership" in DESIGN.md.
//
// The type of a variable is rarely known, but that of the object is: whenever a variable has this array, its "push" is the built-in.
// The same goes for the new objects that hold it, which are followed with it. What a function does with an operand is its Summary.

import type { Reg } from "../lower";
import { Body } from "./bodies";
import { holdInSuspension, lendUntilSettled, useInCoroutine } from "./coroutines";
import { FunctionFacts, MAY, NO_FACT, type Known, type Target } from "./facts";
import { groundOf } from "./guards";
import { flagsOf, functionOf, IS_ASYNC, IS_CLASS, IS_GENERATOR, type IrBlock, type IrInstr } from "./ir";
import { modelsOf, TRUSTED } from "./lending";
import { LIES } from "./lies";
import { CAPTURES, VARIABLES } from "./lower";
import { CALLED, prefixOf, PRIMITIVES, REST, RESULT, Use, type Model, type Place } from "./models";
import { unsealed } from "./sealed";

const STEPS_PER_SITE = 100;
/** These bound the work for each site and the summaries of each function. */
const [MAX_STEPS, MAX_NESTING, MAX_CALL_DEPTH, MAX_SUMMARIES, MAX_ORIGINS] = [30_000, 6, 40, 200, 24];

/** A kind of models.ts, or "cell". There is one of each. */
export interface Sort {
  id: number;
  name: string;
  /** Of a function. */
  target?: Target;
  /** Of a literal: its keys, each with the id of the function that it starts with, or 0 for anything. Another object may have any. */
  methods?: Map<string, number>;
  itself: Hold;
}
/** An object that is the one being followed, or has "inner" under "key". There is one of each. */
export interface Hold {
  id: number;
  sort: Sort;
  key?: Key;
  inner?: Hold;
  depth: number;
  outer?: Map<string, Hold>;
  /** Of one that is its own inner, after some steps: what it may be instead. */
  exit?: Hold;
}
/** A name, a step of a model, or an offset in a closure or a cell. Names begin with a dot. */
type Key = string | number;
const [ANY_KEY, ELEMENTS] = ["*", "[]"];
const keyOfName = (name: string) => (/^[-\d]|^(NaN|Infinity)$/.test(name) ? ELEMENTS : "." + name);
const keyOfStep = (step: string) =>
  step === "&" ? ANY_KEY : /^[*[$]/.test(step) ? step : /^\d/.test(step) ? "#" + step : "." + step;
const isElement = (key?: Key) => key === ELEMENTS || (typeof key === "string" && key[0] === "#");

let count = 0;
const sorts = new Map<string, Sort>();
export function sortOf(name: string, target?: Target, methods?: [string, number][]) {
  return sorts.getOrInsertComputed(methods ? JSON.stringify(methods) : target ? name + target : name, () => {
    const sort = { id: count++, name, target, methods: methods && new Map(methods) } as Sort;
    sort.itself = { id: count++, sort, key: undefined, inner: undefined, depth: 0, outer: undefined };
    return sort;
  });
}
export function within(sort: Sort, key: Key, inner: Hold) {
  const link = ({ sort, key }: Pick<Hold, "sort" | "key">, inner: Hold): Hold => ({
    id: count++,
    sort,
    key,
    inner,
    depth: inner.depth + 1,
    outer: undefined,
  });
  function make() {
    const [first, between] = [link({ sort, key }, inner), [] as Hold[]];
    if (sort === SOME || isWish(key) || (sort === ARRAY && first.depth < MAX_NESTING)) return first;
    let again = inner;
    for (; again.sort !== sort || again.key !== key; again = again.inner) {
      if (!again.inner || again.exit || isWish(again.key)) return first;
      between.push(again);
    }
    [first.exit, first.depth] = [again, again.depth + 1];
    const tie = (inner: Hold, outer: Hold) => (
      (inner.outer ??= new Map()).set(outer.sort.id + " " + outer.key, outer),
      outer
    );
    return tie((first.inner = between.reduceRight((inner, one) => tie(inner, link(one, inner)), first)), first);
  }
  return (inner.outer ??= new Map()).getOrInsertComputed(sort.id + " " + key, make);
}
const overlap = (a: Key | undefined, b: Key) =>
  a === b || a === ANY_KEY || b === ANY_KEY || (isElement(a) && isElement(b));
/** What reading a key may give. */
const under = ({ key, inner }: Hold, wanted: Key) => (!isWish(key) && overlap(key, wanted) ? inner : undefined);
const withExits = (hold: Hold): Hold[] => (hold.exit ? [hold, ...withExits(hold.exit)] : [hold]);

// A store into "a.b" needs all that has ever been there. So "a" is followed with a wish for "b", and whatever is put there gets the store.
// The inner of a wish is SOME, with the key and the value of that store.
const wishFor = (key: Key) => "?" + key;
const isWish = (key?: Key) => typeof key === "string" && key[0] === "?";
const [SOME, INSTANCE] = [sortOf("some"), sortOf("instance")];
/** An object that is not being followed, and so may have got other methods. */
const CHANGED = sortOf("changed");
/** In place of an operand: the store is into what the function returns. */
const INTO_RESULT = -2;
/** A store by one of these methods has its name as the key, until the receiver turns out to be of this kind. */
const ADDERS = new Map<unknown, string>([
  ["push", "array"],
  ["unshift", "array"],
  ["add", "set"],
  ["set", "map"],
]);
const [ARRAY, CELL, TEXT, NUMBER, NOTHING] = ["array", "cell", "string", "number", "undefined"].map(name =>
  sortOf(name),
);
const isNullish = ({ name }: Sort) => name === "undefined" || name === "null";
const isPrimitive = ({ name }: Sort) => (PRIMITIVES as readonly string[]).includes(name);

/** Where a value comes from: an instruction that makes it, an operand of the function or a capture of that, or neither. */
interface Origin {
  sort?: Sort;
  site?: IrInstr;
  path?: number[];
  /** Any other instruction. */
  via?: IrInstr;
}
/** The registers of a call. One that is undefined may have anything, and so may those behind an open list. */
interface Caller {
  walk: Walk;
  operands: (Reg | undefined)[];
  isOpen?: boolean;
}
export interface Fault {
  reason: string;
  culprit: string;
  fn: number;
  index: number;
}

export class Summary {
  fault?: Fault;
  returned = new Set<Hold>();
  /** Into other operands. */
  stores?: Map<string, [path: number[], key: Key, Hold]>;
  /** What it has had to know of other operands. */
  asked?: Map<string, [path: number[], answer: string]>;
  /** The keys that may get another function, and those that are taken not to. The bits are hashes of their sorts. */
  claims?: Set<Summary | [Sort, Key, isTrusted: boolean]>;
  /** Without trust: the facts that it has used, each with the id of its function. */
  grounds?: (Summary | [number, number])[];
  assigned = 0;
  trusted = 0;
  /** The steps that it had. */
  budget = 0;
  isWritten = false;
  grows = false;
  isPruned = false;
  /** It may have to be left to the collector after all, so it cannot be in a frame. */
  needsRegion = false;
  /** Another object may have it. */
  isInside = false;
  /** It needs the operand until the promise that it returns is settled. */
  lasts = false;

  /** While it is being found: its depth, and whether a recursion has used it. */
  level = 0;
  isReentered = false;

  include(other: Summary) {
    if ((this.fault ??= other.fault)) return;
    this.assigned |= other.assigned;
    this.trusted |= other.trusted;
    if (other.claims) (this.claims ??= new Set()).add(other);
    if (other.grounds || other.level) (this.grounds ??= []).push(other);
    this.isWritten ||= other.isWritten;
    this.grows ||= other.grows;
    this.isPruned ||= other.isPruned;
    this.needsRegion ||= other.needsRegion;
    this.isInside ||= other.isInside;
  }
  assign(sort: Sort, key: Key) {
    if (sort.methods?.get(key as string) === 0 || key === ELEMENTS) return;
    this.assigned |= 1 << sort.id;
    (this.claims ??= new Set()).add([sort, key, false]);
  }
  trust(sort: Sort, key: Key) {
    this.trusted |= 1 << sort.id;
    return !!(this.claims ??= new Set()).add([sort, key, true]);
  }
  /** The key that it both trusts and assigns. */
  contradiction(prover: Prover) {
    if (!(this.assigned & this.trusted)) return;
    const [all, assigned] = [new Set(this.claims), new Set<string>()];
    for (const claim of all) {
      if (++prover.steps > prover.limit) return ANY_KEY;
      if (claim instanceof Summary) claim.claims!.forEach(other => all.add(other));
      else if (!claim[2]) assigned.add(claim[0].id + " " + claim[1]);
    }
    for (const claim of all)
      if (Array.isArray(claim) && claim[2] && [claim[1], ANY_KEY].some(key => assigned.has(claim[0].id + " " + key)))
        return claim[1];
  }
  get size() {
    return this.returned.size + +this.lasts + (this.stores?.size ?? 0) + (this.asked?.size ?? 0);
  }
}

const CONVERSIONS = [".toString", ".valueOf", ".toJSON"];
const answerOf = (all?: Sort[]) => all?.map(sort => sort.id).join() ?? "?";

const KEPT = "may lead to a weak target";
const FINAL_FAULTS = /^(too |nested|accessor|yielded|held|no model|not awaited|callee suspends)/;

export class Prover {
  #bodies = new Map<number, Body | undefined>();
  #summaries = new Map<Body, Map<number, Summary[]> & { total?: number }>();
  steps = 0;
  limit = 0;
  /** A held variable needs its value on the heap, but that breaks no annotation. */
  allowsHolds = false;
  /** Their claims have been in a contradiction. */
  #contradicted = new Set<unknown>();
  #level = 0;
  /** The least level of an unfinished summary that the current one has used. */
  #low = Infinity;

  constructor(
    /** What the profile has seen a call go to. */
    public guessAt: (fn: number, dst: Reg) => Target | undefined,
    public isProfiled = true,
    /** If not, it only uses the facts that guards.ts can test. */
    public trusts = true,
  ) {}
  bodyOf(id: number) {
    return this.#bodies.getOrInsertComputed(id, () => {
      const fn = functionOf(id);
      if (fn && !this.isProfiled) for (const b of fn.blocks) b.heat = 1;
      return fn && new Body(fn, steps => (this.steps += steps));
    });
  }
  /** Either what the instruction itself makes, or what its callee has left in the result and the operands. */
  follow(body: Body, i: IrInstr, made: Hold | Summary, budget: number, calledBy?: string) {
    const summary = new Summary();
    const walk = new Walk(this, body, summary);
    [this.limit, walk.at] = [this.steps + Math.min(budget, MAX_STEPS, body.credit), i];
    const before = this.steps;
    made instanceof Summary ? walk.takeFrom(made, calledBy) : walk.add(i.dst, made);
    walk.run();
    const key = summary.fault ? undefined : summary.contradiction(this);
    if (key) {
      ((walk.at = i), walk.fail("may get a method", key));
      this.#distrust(summary);
    }
    body.credit += STEPS_PER_SITE - (this.steps - before);
    return walk;
  }
  #distrust(summary: Summary) {
    if (this.#contradicted.size === this.#contradicted.add(summary).size) return;
    for (const claim of summary.claims!) if (claim instanceof Summary) this.#distrust(claim);
  }
  /** Whether the solver's facts may get a proof past what has stopped it without them. */
  isDoubtful = ({ fault }: Summary) => {
    if (!fault || LIES) return !!fault;
    const { callees, isReached, isBarren } = this.bodyOf(fault.fn)!.facts.at(fault.index);
    if (fault.reason === KEPT) return isBarren || !isReached;
    return !isReached || (!!callees && !FINAL_FAULTS.test(fault.reason)) || fault.reason.endsWith("may get a method");
  };
  learn() {
    const isStale = (summary: Summary) => this.isDoubtful(summary) || this.#contradicted.has(summary);
    for (const body of this.#bodies.values()) if (body) body.facts = new FunctionFacts(body.fn.id);
    for (const all of this.#summaries.values()) {
      all.total = 0;
      for (const [key, known] of all)
        if (known.some(isStale))
          all.set(
            key,
            known.filter(summary => !isStale(summary)),
          );
    }
  }
  /** "operand" is 0 for the callee, 1 for "this" and so on, or -1 for any argument. */
  summaryOf(body: Body, operand: number, hold: Hold, caller: Caller): Summary | undefined {
    const all = this.#summaries.getOrInsertComputed(body, () => new Map());
    const known = all.getOrInsertComputed(64 * hold.id + operand, () => []);
    const fits = ({ asked }: Summary) =>
      !asked || asked.values().every(([path, answer]) => answerOf(caller.walk.sortsAt(caller, path)) === answer);
    const budget = this.limit - this.steps;
    const found = known.find(one => (one.fault?.reason !== "too much work" || 3 * one.budget > budget) && fits(one));
    if (found?.level) [found.isReentered, this.#low] = [true, Math.min(this.#low, found.level)];
    if (
      found ||
      this.#level > MAX_CALL_DEPTH ||
      all.total! > MAX_SUMMARIES + 20_000 / body.blockOf.length ||
      known.length > 40
    )
      return found;

    const [summary, low] = [new Summary(), this.#low];
    [summary.level, this.#low] = [++this.#level, Infinity];
    summary.budget = Math.max(budget, 30);
    known.push(summary);
    for (let size = -1; size < 0 || (summary.isReentered && !summary.fault && size < summary.size);) {
      size = summary.size;
      new Walk(this, body, summary, caller).enter(operand, hold);
    }
    if (this.#low < summary.level && !summary.fault) known.splice(known.indexOf(summary), 1);
    else [all.total, this.#low] = [(all.total ?? 0) + 1, Infinity];
    [summary.level, this.#low] = [0, Math.min(low, this.#low)];
    return (this.#level--, summary);
  }
}

const TESTS = new Set("not is seq leq lt le gt ge has instanceof test listed inside".split(" "));

export class Walk {
  /** What each register may have. */
  holds = new Map<Reg, Hold[]>();
  #pending: [Reg, Hold][] = [];
  at!: IrInstr;
  /** Of the function that makes the object: whether it needs that after a suspension, and those during which a callee does. */
  suspends = false;
  waits?: Set<IrBlock>;
  /** The use of an idle parameter that leads to it. An owner would hide from the collector that nothing else needs the object. */
  keptBy?: IrInstr;

  constructor(
    public prover: Prover,
    public body: Body,
    public summary: Summary,
    public caller?: Caller,
  ) {}
  fail(reason: string, culprit: unknown = ""): undefined {
    this.summary.fault ??= { reason, culprit: String(culprit), fn: this.body.fn.id, index: this.at.index };
  }

  add(r: Reg, hold?: Hold) {
    if (!hold) return;
    if (hold.depth > MAX_NESTING) return this.fail("nested or cyclic");
    const known = this.holds.get(r);
    if (known?.includes(hold)) return;
    this.prover.steps += known ? known.push(hold) >> 3 : (this.holds.set(r, [hold]), 0);
    this.#pending.push([r, hold]);
    this.add(r, hold.exit);
    this.summary.isInside ||= !!hold.inner;
    if (known) return;
    // A frame is a root, so the first node of a queue would keep all later ones.
    this.summary.needsRegion ||= this.body.isCursor(r);
    if (this.body.isLiveInSuspension(r)) holdInSuspension(this, hold);
  }
  enter(operand: number, hold: Hold) {
    for (const { instrs } of operand === INTO_RESULT ? this.body.fn.blocks : [])
      if ((this.at = instrs.at(-1)!).op === "ret")
        this.#store(this.#originsOf(this.at.args[0]), hold.key!, hold.inner!);
    for (const i of operand === INTO_RESULT ? [] : this.body.inputs) {
      this.at = i;
      if (i.op === "param") i.x === operand && this.add(i.dst, hold);
      else if (i.op === "argument") (operand < 0 || i.x === operand - 2) && this.add(i.dst, hold);
      else if (operand < 0 || i.x <= operand - 2) this.add(i.dst, within(ARRAY, ELEMENTS, hold));
    }
    this.run();
  }
  run() {
    const { body, summary, prover } = this;
    for (const [r, hold] of this.#pending) {
      const reached = body.reachedWith(r, hold.sort.name);
      for (const i of body.usersOf(r)) {
        if (summary.fault) return;
        const block = body.blockOf[(this.at = i).index];
        if ((prover.steps += i.args.length) > prover.limit) return this.fail("too much work");
        if (reached && !reached.has(block) && (summary.isPruned = true)) continue;
        if (!block.heat && !body.facts.at(i.index).isReached) continue;
        for (let n = 0; n < i.args.length; n++) if (i.args[n] === r) this.#use(i, n, hold);
      }
    }
    if (this.keptBy && !(this.caller && summary.lasts)) ((this.at = this.keptBy), this.fail(KEPT));
  }

  // Other values

  #sortsByFact({ index }: IrInstr, part: "result" | "subject" = "result") {
    const known = this.body.facts.at(index)[part];
    const sorts = sortsOfKnown(known);
    if (!sorts || this.prover.trusts) return sorts;
    // Only the functions of the program have ids at run time.
    if (known.may & MAY.word || sorts.some(sort => typeof sort.target === "string")) return;
    return ((this.summary.grounds ??= []).push([this.body.fn.id, groundOf(index, part)]), sorts);
  }
  #trustedAt = (i: IrInstr) => (this.prover.trusts ? this.body.facts.at(i.index) : NO_FACT);
  /** Of what an instruction always makes anew. */
  sortMadeBy(i: IrInstr): Sort | undefined {
    const { op, x, args } = i;
    if (op === "closure") return sortOf("function", x);
    if (op === "make") return CELL;
    if (op === "rest" || (op === "array" && !x)) return ARRAY;
    if (op === "runtime" && x === "instance" && this.body.fn.flags & IS_CLASS) return INSTANCE;
    if (op === "runtime") return x === "cell" || x === "record" ? CELL : x === "clone" ? sortOf("object") : undefined;
    if (op === "new" && !x.hasTarget) {
      const code = this.body.builtinIn(args[0]);
      return code === "Map" || code === "Set" || code === "Array" ? sortOf(code.toLowerCase()) : undefined;
    }

    if (op === "object" && x.keys.every((key: unknown) => typeof key === "string"))
      return (x.sort ??= sortOf(
        "object",
        undefined,
        x.keys.map((key: string, n: number) => [keyOfName(key), this.body.functionIn(args[n])]),
      ));
  }
  #originsOf(first: Reg): Origin[] {
    const [{ body }, origins, seen] = [this, [] as Origin[], new Set([first])];
    for (const r of seen) {
      const setters = body.fn.constants[r] ? [body.fn.constants[r]] : body.settersOf(r);
      if (!setters.length || seen.size + setters.length > MAX_ORIGINS) return [{}];
      for (const i of setters) i.op === "mov" ? seen.add(i.args[0]) : origins.push(...this.#originsAt(i));
    }
    return origins;
  }
  #originsAt(i: IrInstr): Origin[] {
    const [{ op, x, args }, { body }] = [i, this];
    const just = (name: string, target?: Target) => [{ sort: sortOf(name, target) }];
    if (op === "const") {
      if (!x?.name) return just(x === null ? "null" : typeof x);
      const rest = x.name.slice(1);
      return x.name[0] === "f"
        ? just("function", +rest)
        : x.name[0] === "p" && modelsOf(rest)
          ? just("function", rest)
          : [{}];
    }
    const sort = this.sortMadeBy(i);
    if (sort) return [{ sort, site: i }];
    if (op === "concat" || op === "tostring" || op === "typeof") return just("string");
    if (op === "word" || op === "advance" || op === "count" || op === "tonumber") return just("number");
    if (op === "binary" && (x !== "+" || i.isUnary)) return just("number");
    if (TESTS.has(op)) return just("boolean");

    if (this.caller || !(body.fn.flags & (IS_ASYNC | IS_GENERATOR))) {
      if (op === "param" || op === "argument") return [{ path: [op === "param" ? x : x + 2], site: i }];
      if (op === "load" && args[0] === body.fn.self) return [{ path: [0, x], site: i }];
    }
    const known = this.#sortsByFact(i) ?? (op === "binary" ? [TEXT, NUMBER] : undefined);
    return known?.map(sort => ({ sort, via: i })) ?? [{ via: i }];
  }
  /** Of an operand of a call that this function makes. */
  #originsIn({ operands, isOpen }: Caller, [operand, ...offsets]: number[]) {
    const r = operands[operand];
    let origins =
      r !== undefined ? this.#originsOf(r) : operand < operands.length || isOpen ? [{}] : [{ sort: NOTHING }];
    for (const offset of offsets)
      origins = origins.flatMap(({ path, site, sort }): Origin[] => {
        if (path) return [path.length > MAX_NESTING ? {} : { path: [...path, offset] }];
        if (site?.op !== "closure") return sort && isPrimitive(sort) ? [] : [{}];
        const captured = site.args[(offset - CAPTURES) / 8];
        return captured === undefined ? [] : this.#originsOf(captured);
      });
    return origins.length > MAX_ORIGINS ? [{}] : origins;
  }
  sortsAt(call: Caller, path: number[]) {
    return this.#sortsOfAll(this.#originsIn(call, path));
  }
  /** Of a value that was made just before this instruction, and has only so many users. Nothing can have changed it. */
  #freshSort(r: Reg | undefined, first: IrInstr, users: number) {
    const { body } = this;
    const made = r !== undefined && body.usersOf(r).length === users && body.setterOf(r);
    if (!made || body.blockOf[made.index] !== body.blockOf[first.index] || made.index > first.index) return;
    const sort = made.op === "runtime" && made.x.endsWith("pattern") ? sortOf("regexp") : this.sortMadeBy(made);
    return sort && /^(array|map|set|regexp)$/.test(sort.name) ? [sort] : undefined;
  }
  #sortsOfAll(origins: Origin[]): Sort[] | undefined {
    const all = new Set<Sort>();
    this.prover.steps += origins.length;
    if (origins.some(({ sort, path }) => !sort && !path)) return;
    for (const { sort, path, site } of origins) {
      let some = sort && (!site || sort.target) ? [sort] : site && this.#sortsByFact(site);
      if (sort) some ??= [CHANGED];
      if (!some && this.caller) {
        some = this.caller.walk.sortsAt(this.caller, path!);
        (this.summary.asked ??= new Map()).set(path!.join(), [path!, answerOf(some)]);
      }
      if (!some) return;
      for (const one of some) all.add(one);
    }
    return [...all];
  }
  sortsIn = (r: Reg) => this.#sortsOfAll(this.#originsOf(r));
  #isPrimitive = (r: Reg) => !!this.sortsIn(r)?.every(isPrimitive);
  #keyIn(r: Reg): Key {
    const name = this.body.constant(r);
    if (typeof name === "string") return keyOfName(name);
    return this.sortsIn(r)?.every(sort => sort === NUMBER) ? ELEMENTS : ANY_KEY;
  }

  // Uses

  /** The holder is then followed from where it is made, which finds all of its other uses. */
  #store(origins: Origin[], key: Key, hold: Hold) {
    for (const { sort, site, path, via } of origins) {
      if (this.summary.fault || (sort && (isWish(key) ? isNullish : isPrimitive)(sort))) continue;
      if (hold.depth > MAX_NESTING) return this.fail("nested or cyclic");
      if (++this.prover.steps > this.prover.limit) return this.fail("too much work");
      const name = [path ?? "@" + (site ?? via)?.index, key, hold.id].join(" ");
      if (path) (this.summary.stores ??= new Map()).set(name, [path, key, hold]);
      else if (!site && !via) this.fail("stored in an older object");
      else if (this.#stored.size === this.#stored.add(name).size) continue;
      else if (!site) this.#storeThrough(via!, key, hold);
      else this.#storeInNew(site, sort!, key, hold);
    }
  }
  #stored = new Set<string>();
  #holderOf(sort: Sort, key: Key, hold: Hold) {
    if (sort.name === "function" && !/^\??\d/.test(key as string)) return this.fail("member of a function", key);
    if (!ADDERS.has(key)) return within(sort, key, hold);
    return ADDERS.get(key) === sort.name
      ? within(sort, key === "set" ? ANY_KEY : ELEMENTS, hold)
      : this.fail("unknown callee", key);
  }

  #storeInNew({ op, x, args, dst }: IrInstr, sort: Sort, key: Key, hold: Hold) {
    const holder = this.#holderOf(sort, key, hold);
    this.add(dst, holder);
    if (sort === ARRAY && (key === ".length" || key === ANY_KEY)) this.#convert(hold);
    if (!holder || !isWish(key)) return;
    // What it inherits is older.
    const name = (key as string).slice(1);
    const isOwn =
      /^\d/.test(name) ||
      isElement(name) ||
      sort === INSTANCE ||
      (sort.name === "object" && name !== ANY_KEY && !(name.slice(1) in {}));
    if (!isOwn || op === "rest" || x === "clone" || (op === "new" && args.length > 2))
      return this.fail("stored in an older object", sort.name + name);
    if (op !== "new" && sort !== INSTANCE)
      args.forEach((r, n) =>
        this.#grant(
          holder,
          op === "object"
            ? keyOfName(x.keys[n])
            : op === "array"
              ? ELEMENTS
              : op === "closure"
                ? CAPTURES + 8 * n
                : VARIABLES + 8 * n,
          r,
        ),
      );
  }
  /** Puts a value into an object that may have a wish. */
  #grant({ key: wish, inner }: Hold, key: Key, value?: Reg) {
    if (isWish(wish) && overlap((wish as string).slice(1), String(key)))
      this.#store(value === undefined ? [{}] : this.#originsOf(value), inner!.key!, inner!.inner!);
  }
  #storeThrough(i: IrInstr, key: Key, hold: Hold): unknown {
    const [{ op, x, args, dst }, store] = [i, within(SOME, key, hold)];
    const wish = (name: Key) => this.#store(this.#originsOf(args[0]), wishFor(name), store);
    if (op === "load" || op === "get" || op === "element")
      return wish(op === "load" ? x : op === "get" ? this.#keyIn(args[1]) : ELEMENTS);
    const targets = op === "call" || op === "new" ? this.targetsOf(i) : undefined;
    if (!targets?.every(target => typeof target === "number" && (op === "call" || flagsOf(target) & IS_CLASS)))
      return this.fail("stored in an older object", op === "runtime" ? x : op);
    for (const target of targets)
      for (const result of this.#invoke(target, this.#callerAt(i), INTO_RESULT, store)) this.add(dst, result);
  }
  #change({ inner }: Hold, grows: boolean) {
    if (!inner) ((this.summary.isWritten = true), (this.summary.grows ||= grows));
  }
  /** Returns whether no function can be under that key of its own. */
  #lacks(sort: Sort, key: string) {
    const { name, methods } = sort;
    if (key === ELEMENTS) return false;
    if (key === "@spreads") this.summary.trust(sort, key);
    if (name !== "object") return name !== "instance";
    return !!methods && !methods.has(key) && this.summary.trust(sort, key);
  }
  #convert(hold: Hold, isDeep = false) {
    this.summary.needsRegion = true;
    if (!CONVERSIONS.every(key => this.#lacks(hold.sort, key))) this.fail("converted");
    // The engine is asked for the text of a function.
    if (hold.exit || (hold.sort.name === "function" && !isDeep)) this.fail("converted");
    else if (hold.inner && !isWish(hold.key) && (isDeep || hold.sort === ARRAY)) this.#convert(hold.inner, isDeep);
  }
  /** The result may be the same string, or share its characters. */
  #stringify(hold: Hold) {
    for (this.#convert(hold); hold.inner && hold.sort === ARRAY;) hold = hold.exit ?? hold.inner;
    if (hold.sort === TEXT) this.add(this.at.dst, hold);
  }
  #use(i: IrInstr, n: number, hold: Hold): unknown {
    const [{ op, x, args, dst }, { sort }] = [i, hold];
    if (sort === INSTANCE && !n && (op === "get" || (op === "set" && !x))) {
      const { callees, slot } = this.#trustedAt(i);
      if (
        op === "get" &&
        slot === undefined &&
        isWish(hold.key) &&
        overlap((hold.key as string).slice(1), this.#keyIn(args[1]))
      )
        return this.fail("stored in an older object", "prototype");
      if (!callees || (op === "set" && callees.length))
        return this.fail("may have an accessor", this.body.constant(args[1]));
      for (const getter of callees)
        for (const result of this.#invoke(getter, { walk: this, operands: [undefined, args[0]] }, 1, hold))
          this.add(dst, result);
    }
    if (!n && isWish(hold.key)) {
      if (op === "fields") x.keys.forEach((key: string, n: number) => this.#grant(hold, keyOfName(key), args[n + 1]));
      else if (op === "set") this.#grant(hold, this.#keyIn(args[1]), args[2]);
      else if (op === "store" || op === "poke" || op === "push")
        this.#grant(hold, op === "push" ? ELEMENTS : x, args[1]);
    }
    if (useInCoroutine(this, i, n, hold)) return;
    switch (op) {
      case "cast":
      case "mov":
        return this.add(dst, hold);
      case "br":
      case "not":
      case "is":
      case "seq":
      case "nonnull":
      case "typeof":
      case "listed":
      case "inside":
      case "native":
        return;
      case "ret":
        return this.summary.returned.add(hold);
      case "leq":
      case "lt":
      case "le":
      case "gt":
      case "ge":
      case "tonumber":
      // See "unowned" in static_tier/text.h.
      case "binary":
        return sort === TEXT || this.#stringify(hold);
      case "concat":
        return this.#convert(hold);
      case "tostring":
        return this.#stringify(hold);
      case "load":
        return this.add(dst, hold.key === x ? hold.inner : undefined);
      case "store":
      case "poke":
        // As for "set".
        if (op === "poke" && !n && !this.body.fn.constants[args[1]] && !this.#isPrimitive(args[1]))
          this.summary.needsRegion = true;
        return n ? this.#store(this.#originsOf(args[0]), x, hold) : this.#change(hold, false);
      case "make":
        return this.add(dst, within(CELL, VARIABLES + 8 * n, hold));
      case "inner":
        if (hold.sort !== CELL || (hold.inner && typeof hold.key !== "number")) return this.fail("embedded");
        if (!hold.inner) return this.add(dst, hold);
        // It cannot read what lies in front of it, but the collector does.
        return this.add(dst, within(CELL, Math.max((hold.key as number) - x, 0), hold.inner));
      case "element":
        return this.add(dst, under(hold, ELEMENTS));
      case "closure":
        return this.add(dst, within(this.sortMadeBy(i)!, CAPTURES + 8 * n, hold));
      case "array":
      case "object": {
        const made = this.sortMadeBy(i);
        return made
          ? this.add(dst, within(made, op === "array" ? ELEMENTS : keyOfName(x.keys[n]), hold))
          : this.fail("accessor");
      }
      case "fields":
        if (x.keys.some(Array.isArray)) return this.fail("accessor");
        if (n) return this.#store(this.#originsOf(args[0]), keyOfName(x.keys[n - 1]), hold);
        for (const key of x.keys) if (sort.methods) this.summary.assign(sort, keyOfName(key));
        return this.#change(hold, true);
      case "push":
        return n ? this.#store(this.#originsOf(args[0]), ELEMENTS, hold) : this.#change(hold, true);
      case "get":
      case "has":
      case "delete":
        // A proxy gets the key.
        if (n) return this.#trustedAt(i).callees?.length === 0 ? this.#convert(hold) : this.fail("used as a key");
        if (op !== "get") return op === "delete" && this.#change(hold, true);
        if (sort.name === "function")
          return (
            /^(call|apply|length|name|then)$/.test(this.body.constant(args[1])) ||
            this.fail("member of a function", this.body.constant(args[1]))
          );
        return hold.inner && this.add(dst, under(hold, this.#keyIn(args[1])));
      case "set": {
        if (n === 1) return this.fail("used as a key");
        const key = this.#keyIn(args[1]);
        if (n) return this.#store(this.#originsOf(args[0]), key, hold);
        // It may be a node of a queue, or have the cursor.
        if (!x && !this.#isPrimitive(args[2])) this.summary.needsRegion = true;
        this.#change(hold, !sort.methods?.has(key as string));
        if (key === ELEMENTS || sort === TEXT || (sort === ARRAY && key === ".length")) return;
        const isOdd =
          (sort.name !== "object" && sort !== INSTANCE) || (!x && (key === ANY_KEY || key === ".__proto__"));
        // One that it inherits may be the engine's.
        if (!x && sort.name !== "object" && sort !== INSTANCE && sort !== ARRAY)
          return this.fail("may have an accessor", sort.name + key);
        // Under a symbol, even a primitive changes what built-ins do.
        if (isOdd && key !== ANY_KEY && this.#isPrimitive(args[2])) return;
        if (isOdd && sort.name === "object" && this.#isPrimitive(args[2])) return this.summary.assign(sort, ANY_KEY);
        if (isOdd && sort === ARRAY && this.#isPrimitive(args[2])) return this.summary.assign(sort, "@spreads");
        if (isOdd) return this.fail("may get a prototype or a method", sort.name + key);
        return sort.methods && this.summary.assign(sort, key);
      }
      case "instanceof":
        if (n || !(this.body.builtinIn(args[1]) || this.#trustedAt(i).callees?.length === 0)) this.fail(op);
        return;
      case "call":
      case "new":
        return this.#call(i, n, hold);
      case "next":
      case "runtime":
        if (x === "hold") return this.prover.allowsHolds ? undefined : this.fail("held for native code");
        if (x === "cell") return this.add(dst, within(CELL, VARIABLES, hold));
        if (x === "listed") return this.add(dst, n ? within(ARRAY, ELEMENTS, hold) : hold);
        if (x === "argument_at") return this.add(dst, n ? hold : under(hold, ELEMENTS));
        if (x === "append" && n)
          return this.#step(hold, "$each").forEach(h => this.#store(this.#originsOf(args[0]), ELEMENTS, h));
        if (x === "instance") return this.fail("constructor");
        if (/^(iterate|take|spread_alone)$/.test(x) && /^(object|function)$/.test(sort.name))
          return this.#step(hold, "$each");
        for (const result of this.#builtin(
          "runtime:" + x,
          { walk: this, operands: [undefined, undefined, ...args] },
          n + 2,
          hold,
        ))
          this.add(dst, result);
        return;
      default:
        return this.fail(op);
    }
  }

  // Calls

  /** The built-in that a value has under a key. A call of anything else that it has there throws. */
  #methodOf(sort: Sort, key: string): Target[] | undefined {
    const own = sort.methods?.get("." + key);
    // Once that is deleted, it would inherit the other.
    if (own && !(key in {}) && this.summary.trust(sort, "." + key)) return [own];
    if (!this.#lacks(sort, keyOfName(key))) return;
    if (isNullish(sort)) return [];
    const prefix = prefixOf(sort.name as any);
    const holder = sort.name === "iterator" ? [].values() : (globalThis as any)[prefix.split(".")[0]]?.prototype;
    if (!holder || unsealed.includes(prefix + key)) return;
    // The result of arithmetic counts as a number.
    if (sort === NUMBER && unsealed.includes("BigInt.prototype." + key)) return;
    return key in holder
      ? [(sort.name === "iterator" || Object.hasOwn(holder, key) ? prefix : "Object.prototype.") + key]
      : [];
  }
  /** As far as they are proven. */
  targetsOf(i: IrInstr): Target[] | undefined {
    const { body } = this;
    const fixed = i.x.known?.id ?? body.builtinIn(i.args[0]);
    if (fixed) return [fixed];
    const read = body.setterOf(i.args[0]);
    const holder = read?.op === "get" && body.builtinIn(read.args[0]);
    const member = holder && holder + "." + body.constant(read.args[1]);
    if (member && /^[A-Z][a-zS]/.test(member) && modelsOf(member)) return [member];
    return this.#targetsIn(i.args[0]);
  }
  #fewTargetsOf(i: IrInstr) {
    const all = this.targetsOf(i);
    return all?.length! < 8 && all!.every(target => typeof target === "number") ? all : undefined;
  }
  #targetsIn(r?: Reg) {
    const functions = r === undefined ? undefined : this.sortsIn(r)?.filter(sort => sort.name === "function");
    return functions?.every(sort => sort.target) ? functions.map(sort => sort.target!) : undefined;
  }
  /** Of a value that is not being followed. A plain object hides no method, but may have others. */
  #methodOfOther(sort: Sort, key: string) {
    if (isPrimitive(sort)) return this.#methodOf(sort, key);
    const found = /^(array|map|set|regexp)$/.test(sort.name) ? this.#methodOf(sort, key) : undefined;
    return found?.length ? found : undefined;
  }
  #receiversOf(i: IrInstr) {
    const [read, { trusts }] = [this.body.setterOf(i.args[0])!, this.prover];
    const all =
      this.#freshSort(i.args[1], read, 2) ??
      this.#sortsByFact(trusts ? i : read, "subject") ??
      // An object may have got a method since it was tested.
      this.sortsIn(i.args[1])?.map(sort => (trusts || isPrimitive(sort) ? sort : CHANGED));
    return all?.filter(sort => !isNullish(sort));
  }
  #call(i: IrInstr, n: number, hold: Hold) {
    const [{ op, x, args, dst }, { body }] = [i, this];
    const [key, call] = [body.methodOf(i), this.#callerAt(i)];
    if (op === "new" && n < 2) return this.fail("constructor");
    let targets = !n
      ? hold.sort.target
        ? [hold.sort.target]
        : []
      : n === 1 && key
        ? ((hold.sort.methods && this.#fewTargetsOf(i)) ?? this.#methodOf(hold.sort, key))
        : undefined;
    // The emitter may inline what the profile has seen, behind a test that this object fails.
    const seen = targets && this.guessOf(i);
    if (seen && !targets!.includes(seen)) this.summary.isPruned = true;
    targets ??= this.targetsOf(i);
    if (!targets && key && n > 1) {
      const each = this.#receiversOf(i)?.map(sort => this.#methodOfOther(sort, key));
      if (each?.every(Boolean)) targets = each.flat() as Target[];
    }
    // That ignores primitives, to which a program may give such a method.
    const isStore = ADDERS.has(key) && !unsealed.some(code => code.endsWith("." + key));
    if (!targets && n > 1 && isStore && !x.isCounted && typeof this.guessOf(i) !== "number")
      return (x.spread ? this.#step(hold, ELEMENTS) : [hold]).forEach(h =>
        this.#store(this.#originsOf(args[1]), key!, h),
      );
    if (!targets) {
      const guess = this.guessOf(i);
      return this.fail(
        !guess ? "unknown callee" : typeof guess === "string" ? "unproven receiver" : "unproven callee",
        key ?? op,
      );
    }
    if (x.isCounted && n === 6) return;
    const given = x.spread && n === 2 ? under(hold, ELEMENTS) : hold;

    for (const target of given ? targets : []) {
      const named = op === "new" && typeof target === "string" ? "new " + target : target;
      for (const result of this.#invoke(named, call, (x.spread && n === 2) || n > 60 ? -1 : n, given!, !!key))
        this.add(dst, result);
    }
  }
  guessOf(i: IrInstr) {
    const key = this.body.methodOf(i);
    return (
      this.prover.guessAt(this.body.fn.id, i.dst) ??
      (key &&
        ["Array", "String", "Map", "Set", "RegExp", "Function"]
          .map(name => name + ".prototype." + key)
          .concat("Generator#" + key)
          .find(code => modelsOf(code) || code === "Function.prototype.call"))
    );
  }
  /** Returns what the result may be. */
  #invoke(target: Target, call: Caller, operand: number, hold: Hold, isMethod = false): Iterable<Hold> {
    if (target === "Function.prototype.call" && operand > 0) {
      const targets = operand === 1 ? [hold.sort.target!].filter(Boolean) : this.#targetsIn(call.operands[1]);
      if (!targets) this.fail("unknown callee", "call");
      return (targets ?? []).flatMap(one => [
        ...this.#invoke(one, { ...call, operands: call.operands.slice(1) }, operand - 1, hold),
      ]);
    }
    if (typeof target === "string") return this.#builtin(target, call, operand, hold, isMethod);
    const body = this.prover.bodyOf(target);

    const summary = body && this.prover.summaryOf(body, operand, hold, call);
    if (!summary) return (this.fail("too many summaries", body?.fn.name), []);
    this.summary.include(summary);
    if (summary.fault) return [];
    if (summary.lasts) call.operands === this.at.args ? lendUntilSettled(this, hold) : this.fail("not awaited");
    this.#storeAll(summary, call);
    return summary.returned;
  }

  #step(hold: Hold, step: string): Hold[] {
    const { sort, inner, key } = hold;
    if (step === "$prototype") return [];
    if (sort === INSTANCE) this.fail("may have an accessor", step);
    if (step === "$flat" && sort !== ARRAY) return [hold];
    if (step === "$each" || step === "$listed") {
      if (!this.#lacks(sort, "@iterator")) this.fail("iterated");
      if (isWish(key)) return [];
      // A string that is one pair of surrogates is its own character.
      if (sort === TEXT) return [hold];
      if (sort.name === "map") return inner ? [within(ARRAY, key === "$key" ? "#0" : "#1", inner)] : [];
      if (sort.name === "object" && inner) return (this.#convert(inner), withExits(inner));
    }
    const found = under(hold, /^\$(each|listed|flat)/.test(step) ? ELEMENTS : keyOfStep(step));
    return found && sort.name !== "function" ? withExits(found) : [];
  }
  #builtin(name: string, call: Caller, operand: number, hold: Hold, isMethod = false): Hold[] {
    let models = modelsOf(name);
    if (!models) return (this.fail("no model", name), []);
    if (!TRUSTED.has(name)) this.summary.needsRegion = true;
    if (name === "Array.prototype.concat") this.#lacks(hold.sort, "@spreads");
    const rootOf = (model: Model, n: number) => (n - 1 <= model.params ? n - 1 : model.hasRest ? REST : -1);
    for (let n = 1; n < Math.max(call.operands.length, 6) + 1; n++) {
      const isAbsent = n >= call.operands.length && !call.isOpen;
      const needsOf = (model: Model) =>
        isAbsent && rootOf(model, n) === REST ? undefined : model.needs[rootOf(model, n)];
      if (!models.some(needsOf)) continue;
      if (
        n === 1 &&
        needsOf(models[0])?.[0] === "itself" &&
        name.startsWith(this.body.builtinIn(call.operands[1]!) + ".")
      )
        continue;
      const given =
        n === operand
          ? [hold.sort]
          : n === 1 && isMethod
            ? this.#receiversOf(this.at)
            : (this.#freshSort(call.operands[n], this.at, 1) ?? this.sortsAt(call, [n]));
      // Each other kind of receiver has a method of its own.
      const isOwn = (sort: Sort) =>
        n > 1 || !isMethod || this.#methodOfOther(sort, this.body.methodOf(this.at)!)?.includes(name) !== false;
      const names = given?.filter(isOwn).map(sort => sort.name) ?? ["unknown"];
      const meets = (model: Model, kind: string) =>
        needsOf(model)?.some(
          need =>
            need === kind ||
            need === (isAbsent ? "absent" : n < call.operands.length && "present") ||
            (need === "reference" && kind !== "unknown" && !isPrimitive(sortOf(kind))),
        ) ?? true;
      const other = names.find(kind => !models!.some(model => meets(model, kind)));
      if (other) return (this.fail("operand of a built-in", name + " " + (n - 1) + " " + other), []);
      models = models.filter(model => names.some(kind => meets(model, kind)));
    }
    return models.flatMap(model =>
      (operand < 0 ? [1, 2, 3, 4, REST] : [rootOf(model, operand)]).flatMap(root =>
        this.#apply(model, call, root, hold),
      ),
    );
  }
  /** From the callee of the current instruction, or from the callback of that built-in. */
  takeFrom(summary: Summary, builtin?: string) {
    const { args, dst } = this.at;
    const call = this.#callerAt(this.at);
    this.summary.include(summary);
    for (const hold of summary.returned)
      for (const result of builtin
        ? modelsOf(builtin)!.flatMap(model => this.#apply(model, call, CALLED, hold))
        : [hold])
        this.add(dst, result);
    this.#storeAll(summary, builtin ? { walk: this, operands: [args[2]], isOpen: true } : call);
  }
  #storeAll({ stores }: Summary, call: Caller) {
    if (stores)
      for (const [path, key, stored] of [...stores.values()]) this.#store(this.#originsIn(call, path), key, stored);
  }
  #callerAt({ op, x, args }: IrInstr): Caller {
    const isOpen = x.spread || x.isCounted;
    const operands: Caller["operands"] = isOpen ? args.slice(0, 2) : args;
    return { walk: this, operands: op === "new" ? operands.with(1, undefined) : operands, isOpen };
  }
  #apply(model: Model, call: Caller, given: number, hold: Hold) {
    const [results, roots] = [[] as Hold[], withExits(hold).map((h): [number, Hold] => [given, h])];
    for (const [root, hold] of roots) {
      if (hold.depth > MAX_NESTING || roots.length > MAX_ORIGINS) this.fail("nested or cyclic");
      if (this.summary.fault) break;
      const at = (place: Place | object): Hold[] =>
        "root" in place && place.root === root
          ? place.path.reduce((all, step) => all.flatMap(h => this.#step(h, step)), [hold])
          : [];
      const isRead = (place: Place) =>
        model.uses.some(([p, use]) => use & Use.text && p.root === place.root && p.path.length === place.path.length);
      if (hold.sort === TEXT && model.needs[root] && !isRead({ root, path: [] }))
        this.fail("string is kept", model.name);
      for (const [place, use] of model.uses)
        for (const h of at(place)) {
          if (use & (Use.keep | Use.count) || (use & Use.send && h.sort !== TEXT))
            this.fail("kept by a built-in", model.name);
          if (
            use & Use.convert &&
            (h.sort === TEXT ? !isRead(place) : leafOf(h) === TEXT && h.sort === ARRAY && !(use & Use.hold))
          )
            this.fail("string is kept", model.name);
          if (use & (Use.convert | Use.serialize))
            use & Use.hold
              ? this.#lacks(h.sort, "@spreads") || this.fail("converted")
              : this.#convert(h, !!(use & Use.serialize));
          if (use & (Use.change | Use.reshape)) this.#change(h, use !== Use.change);
          if (use === Use.grow && h.sort.name === "object") this.summary.assign(h.sort, ANY_KEY);
          if (use === Use.grow && model.name === "Object.assign")
            this.fail("may get a prototype or a method", model.name);
        }
      const put = (to: Place, h: Hold) => {
        const keyAt = (n: number) => (to.path[n] === "&" && hold.inner === h ? hold.key! : keyOfStep(to.path[n]));
        if (to.root !== RESULT) return this.#store(this.#originsIn(call, [to.root + 1]), keyAt(0), h);
        for (let n = to.path.length; n--;) h = within(sortAt(model, to.path.slice(0, n)), keyAt(n), h);
        results.push(h);
      };
      for (const [to, from] of isWish(hold.key) ? model.flows : []) {
        if (to.root !== root) continue;
        const isOperand = "root" in from && !from.path.length && from.root <= REST && !call.isOpen;
        const values = !isOperand
          ? [undefined]
          : from.root === REST
            ? call.operands.slice(model.params + 2)
            : [call.operands[from.root + 1]];
        for (const value of values) this.#grant(hold, keyOfStep(to.path[0]), value);
      }
      for (const [to, from] of model.flows) for (const h of at(from)) put(to, h);
      for (const [to, from] of model.shares) for (const h of at(from)) if (h.sort === TEXT) put(to, h);
      if (!model.call) continue;
      const { callee, args, repeats } = model.call;
      const inner = { walk: this, operands: [call.operands[callee.root + 1]], isOpen: true };
      const pass = (targets: Target[] | undefined, operand: number, h: Hold) => {
        if (!targets) return this.fail("unknown callback", model.name);
        for (const target of targets)
          for (const result of this.#invoke(target, inner, operand, h))
            if (!roots.some(([root, known]) => root === CALLED && known === result)) roots.push([CALLED, result]);
      };
      for (const h of at(callee)) if (h.sort.target) pass([h.sort.target], 0, h);
      args.forEach((sources, n) => {
        for (const h of sources.flatMap(at))
          pass(this.#targetsIn(inner.operands[0]), repeats && n === args.length - 1 ? -1 : n + 1, h);
      });
    }
    return results;
  }
}

export const leafOf = (hold: Hold): Sort => (hold.inner ? leafOf(hold.exit ?? hold.inner) : hold.sort);
/** Of what a built-in makes at this place of its result. */
function sortAt(model: Model, path: string[]) {
  const [, made] = model.flows.find(
    ([to, from]) => to.root === RESULT && to.path.join() === path.join() && "isNew" in from && from.isNew,
  )!;
  return sortOf((made as { kind: string }).kind);
}
/** How the result of a built-in holds each kind of object or string that it makes, the result itself first. */
export function madeBy(model: Model) {
  // What it inherits from may keep it.
  if (model.flows.some(([to, from]) => to.path[0] === "$prototype" && "root" in from)) return [];
  const isShared = model.flows.some(
    ([to, from]) => to.root === RESULT && "kind" in from && !from.isNew && /array|regexp/.test(from.kind),
  );
  return model.flows.flatMap(([{ root, path }, from]) => {
    if (
      isShared ||
      root !== RESULT ||
      !("kind" in from) ||
      !(from.isNew || from.kind === "string") ||
      from.kind === "json"
    )
      return [];
    return path.reduceRight(
      (h, step, n) => within(sortAt(model, path.slice(0, n)), keyOfStep(step), h),
      sortOf(from.kind).itself,
    );
  });
}

const NAMES_OF_MAY = "undefined null boolean boolean undefined number number string symbol bigint".split(" ");
function sortsOfKnown({ may, kind, isPlain, functions }: Known) {
  if ((may & MAY.object && !(kind && isPlain)) || (may & MAY.function && !functions)) return;
  const all = NAMES_OF_MAY.filter((_, n) => (may >> n) & 1).map(name => sortOf(name));
  if (may & MAY.object) all.push(sortOf(kind!));
  return may & MAY.function ? all.concat(functions!.map(target => sortOf("function", target))) : all;
}
