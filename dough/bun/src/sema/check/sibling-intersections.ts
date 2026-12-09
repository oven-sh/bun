"use on demand";
"use among threads";
import { saturatingAddUsize } from "../../../rust/formatting.ts";
import { saturatingAddU32 } from "../../../rust/integers.ts";
import { type One, expose, oneOf, serialIn } from "../../../rust/pointers.ts";
import { Vec, filled, isSameList, pinned, vecOf } from "../../../rust/vec.ts";
import { copyOver, u64 } from "dough";
import { OfUsizeAndU322 } from "../../common/manuals.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { newestCommitWithACycle } from "./commit.ts";
import type { Checker } from "./flow.ts";
import { checkerIsBoolean, isEveryTypeUnit, stackPointer } from "./index.ts";
import { COMMITS, inferenceDisturbances, tracesOfInference } from "./infer-traces.ts";
import { type PropInstantiation, PropInstantiationKind, instantiationOfProp } from "./instantiate.ts";
import { type Members, OfPropOfConstituent, type PropOfConstituent, typesOfInstantiatedProp } from "./shape.ts";
import { isPatternLiteral } from "./unions.ts";
import { type MapperId, type Prop, TYPE_ID_NEVER, type TypeId } from "../types.ts";

function copied9U64(x: Lasting<u64[]>): Lasting<u64[]> {
  "use inline";
  return pinned(new Room9U64(x.slice())).all;
}

/** The side effects a call has every time it runs. */
const enum EffectsKind {
  /** The call hasn't run yet, or it left a trace. */
  Unknown,
  Known,
}
type Effects =
  | { readonly kind: EffectsKind.Unknown }
  | { readonly kind: EffectsKind.Known; readonly stack: u16; readonly instantiations: u16; readonly reliability: u8 };

/** A property's type, and what `combineProps` needs to know about it. */
class TypeOfProp implements Value {
  constructor(
    readonly ty: TypeId,
    /** `isLiteralType`, `isPatternLiteralType` */
    readonly isLiteral: boolean,
  ) {}
}

/**
 * The facts `combineProps` has learned about one property of one member. It reads one `Fact` for each property of
 * each intersection, so a `Fact` is kept to half a cache line.
 */
class Fact implements Value {
  constructor(
    /** The result of `instantiationOfProp`. */
    readonly instantiation: PropInstantiation,
    readonly instantiationEffects: Effects,
    /** The first type `typesOfInstantiatedProp` returns. */
    readonly ty: TypeId,
    readonly typeEffects: Effects,
    /** 1 + the `PropOfConstituent`'s number, or 0 if it has no number yet. */
    readonly symbol: u32,
    /** `SiblingIntersections.generation` when the calls ran. In any other generation their effects are unknown. */
    readonly generation: u16,
    /** `TypeOfProp.isLiteral` */
    readonly isLiteral: boolean,
  ) {}

  withInstantiation(value: PropInstantiation): Fact {
    "use inline";
    return new Fact(
      /* instantiation */ value,
      this.instantiationEffects,
      this.ty,
      this.typeEffects,
      this.symbol,
      this.generation,
      this.isLiteral,
    );
  }

  withInstantiationEffects(value: Effects): Fact {
    "use inline";
    return new Fact(
      this.instantiation,
      /* instantiationEffects */ value,
      this.ty,
      this.typeEffects,
      this.symbol,
      this.generation,
      this.isLiteral,
    );
  }

  withTy(value: TypeId): Fact {
    "use inline";
    return new Fact(
      this.instantiation,
      this.instantiationEffects,
      /* ty */ value,
      this.typeEffects,
      this.symbol,
      this.generation,
      this.isLiteral,
    );
  }

  withTypeEffects(value: Effects): Fact {
    "use inline";
    return new Fact(
      this.instantiation,
      this.instantiationEffects,
      this.ty,
      /* typeEffects */ value,
      this.symbol,
      this.generation,
      this.isLiteral,
    );
  }

  withIsLiteral(value: boolean): Fact {
    "use inline";
    return new Fact(
      this.instantiation,
      this.instantiationEffects,
      this.ty,
      this.typeEffects,
      this.symbol,
      this.generation,
      /* isLiteral */ value,
    );
  }

  withSymbol(value: u32): Fact {
    "use inline";
    return new Fact(
      this.instantiation,
      this.instantiationEffects,
      this.ty,
      this.typeEffects,
      /* symbol */ value,
      this.generation,
      this.isLiteral,
    );
  }

  withGeneration(value: u16): Fact {
    "use inline";
    return new Fact(
      this.instantiation,
      this.instantiationEffects,
      this.ty,
      this.typeEffects,
      this.symbol,
      /* generation */ value,
      this.isLiteral,
    );
  }
}

const FACT_NONE: Fact = new Fact(
  { kind: PropInstantiationKind.Type, value: TYPE_ID_NEVER },
  /* instantiationEffects */ { kind: EffectsKind.Unknown },
  TYPE_ID_NEVER,
  /* typeEffects */ { kind: EffectsKind.Unknown },
  /* symbol */ 0,
  /* generation */ 0,
  /* isLiteral */ false,
);

export class SiblingIntersections implements Value {
  constructor(
    /** A number for each distinct `Members`, keyed by its shape's address and its mapper. */
    readonly members: Inline<Pinned<HashMap<[usize, MapperId], u32, typeof OfUsizeAndU322>>>,
    /** For each number, a fact for each property of the shape. */
    readonly facts: Inline<Pinned<Vec<Lasting<Fact[]>>>>,
    /** A number for each distinct property under a mapper. */
    readonly symbols: Inline<Pinned<HashMap<PropOfConstituent, u32, typeof OfPropOfConstituent>>>,
    /** For each entry of `symbols`, the last `name` for which `combineProps` saw it. */
    readonly seenFor: Inline<Pinned<Vec<u32>>>,
    /** Counts calls to `combineProps`. */
    public name: u32,
    /** `disturbancesForSiblings` at the start of this generation. */
    readonly disturbances: Inline<Lasting<u64[]>, 9>,
    /** Counts the commits that invalidated facts. */
    public generation: u16,
    /** This task has hit a cycle or a limit since the facts were created. */
    public isAbandoned: boolean,
  ) {}

  /** Returns the number of each element of `all`. */
  numbersOf(this: Pinned<SiblingIntersections>, all: Lasting<Members[]>): Vec<u32> {
    const vec = pinned(new Vec<u32>());
    vec.reserve(all.length);
    for (const item of all) {
      const shape = expose(item.resolved, serialIn(item.resolved.serial));
      const next = this.facts.length;
      const number = this.members.getOrInsert([shape, item.mapper], next);
      if (number === next) {
        const facts = pinned(vecOf(filled(item.resolved.shape.props.length, FACT_NONE)));
        this.facts.push(facts.all());
      }
      vec.push(number);
    }
    return vec.moved();
  }

  /** Invalidates the results cached so far. The numbers stay, because they don't depend on types. */
  beginGeneration(this: Pinned<SiblingIntersections>, disturbances: Lasting<u64[]>): void {
    copyOver(this.disturbances, 0, disturbances);
    this.generation = (this.generation + 1) & 0xffff;
    // After a wraparound, facts from 65,536 generations ago would look current.
    if (this.generation === 0) {
      const all = this.facts.all();
      for (let i = 0; i < all.length; i++) {
        const item = all[i];
        for (let i2 = 0; i2 < item.length; i2++) {
          item[i2] = item[i2].withInstantiationEffects({ kind: EffectsKind.Unknown });
          item[i2] = item[i2].withTypeEffects({ kind: EffectsKind.Unknown });
        }
      }
    }
  }
}

/** The facts, and where to find the ones for the properties with one name. */
export class FactsOfName implements Value {
  constructor(
    public all: Pinned<SiblingIntersections>,
    /** `SiblingIntersections.numbersOf` for the intersection's members. */
    readonly numbers: Lasting<u32[]>,
    /** For each property: the index of its member in `numbers`, and its position in the member's shape. */
    readonly propLocations: Lasting<[u32, u32][]>,
  ) {}

  static new(all: Pinned<SiblingIntersections>, numbers: Lasting<u32[]>, propLocations: Lasting<[u32, u32][]>): FactsOfName {
    "use inline";
    all.name = (all.name + 1) >>> 0;
    return new FactsOfName(all, numbers, propLocations);
  }

  /** `nth` is an index into `propLocations`. */
  fact(this: Pinned<FactsOfName>, nth: usize): One<Fact> | null {
    if (nth >= this.propLocations.length) return null;
    const [at, position] = this.propLocations[nth];
    if (at >= this.numbers.length) return null;
    const number = this.numbers[at];
    if (number >= this.all.facts.length) return null;
    const all = this.all.facts.room[number];
    if (position >= all.length) return null;
    if (all[position].generation !== this.all.generation) {
      all[position] = all[position].withGeneration(this.all.generation);
      all[position] = all[position].withInstantiationEffects({ kind: EffectsKind.Unknown });
      all[position] = all[position].withTypeEffects({ kind: EffectsKind.Unknown });
    }
    return oneOf<Fact>(all, position);
  }

  /**
   * `propSet.Add`: returns false if an equal `symbol` was added since `new`. `nth` is the property's index in
   * `propLocations`.
   */
  addSymbol(this: Pinned<FactsOfName>, nth: usize, symbol: PropOfConstituent): boolean {
    const fact = this.fact(nth);
    const known = fact !== null ? fact[0].symbol : 0;
    let number: u32;
    if (known >= 1) {
      const number2 = known - 1;
      number = number2;
    } else {
      const next = this.all.symbols.rows.keys.length >>> 0;
      const number2 = this.all.symbols.getOrInsert(symbol, next);
      if (number2 === next) this.all.seenFor.push(0);
      const fact = this.fact(nth);
      if (fact !== null) fact[0] = fact[0].withSymbol((number2 + 1) >>> 0);
      number = number2;
    }
    const name = this.all.name;
    if (number < this.all.seenFor.length) {
      const old = this.all.seenFor.room[number];
      this.all.seenFor.room[number] = name;
      return old !== name;
    }
    return true;
  }
}

/** Every value that a call leaving a trace would change. */
class Readings implements Value {
  constructor(
    readonly traces: Inline<Lasting<u64[]>, 14>,
    readonly disturbances: Inline<Lasting<u64[]>, 9>,
    readonly heldBack: u64,
    readonly lowestTaint: usize,
  ) {}

  equals(this: Pinned<Readings>, readings: Pinned<Readings>): boolean {
    return (
      isSameList(this.traces, readings.traces, (x, y) => x === y) &&
      isSameList(this.disturbances, readings.disturbances, (x, y) => x === y) &&
      this.heldBack === readings.heldBack &&
      this.lowestTaint === readings.lowestTaint
    );
  }
}

/** The state of the checker before `runForAFact` runs its call. */
class BeforeRun implements Value {
  constructor(
    readonly readings: Pinned<Readings>,
    readonly instantiationCount: u32,
    readonly stackInUse: usize,
    /** The bits the caller had set in `Checker.reliability`, which is cleared for the call. */
    readonly reliability: u8,
    /** `Checker.deepestStack`, which is reset to 0 for the call. */
    readonly deepestStack: usize,
  ) {}
}

/** True if a call whose lookups all hit would count the same instantiations if it ran again now. */
export function mayReuseForSiblings(self: Checker): boolean {
  "use inline";
  return self.instantiationDepth === 0 && self.indexInfosInInstantiation.length === 0 && self.unresolvedMembers.length === 0;
}

/**
 * `inferenceDisturbances`, except that other tasks' commits count only if they resolve a cycle. A task publishes
 * what it computed in a cycle only in such a commit, and never publishes what it computed at a limit.
 */
function disturbancesForSiblings(self: Checker): Lasting<u64[]> {
  "use inline";
  const disturbances = inferenceDisturbances(self);
  const next = newestCommitWithACycle(self);
  disturbances[COMMITS] = next;
  return copied9U64(disturbances);
}

/** Returns empty facts, for a union that `reducedMembers` is about to filter. */
export function factsForSiblings(self: Checker): SiblingIntersections {
  const disturbances = disturbancesForSiblings(self);
  return new SiblingIntersections(
    /* members */ HashMap.default2(OfUsizeAndU322),
    new Vec<Lasting<Fact[]>>(),
    /* symbols */ HashMap.default2(OfPropOfConstituent),
    /* seenFor */ new Vec<u32>(),
    /* name */ 0,
    disturbances.slice(),
    /* generation */ 0,
    /* isAbandoned */ false,
  );
}

/**
 * `now` is the current `disturbancesForSiblings`. Starts a new generation if only commits
 * happened since the facts were cached, and gives the facts up if this task hit a cycle or a
 * limit.
 */
function noteDisturbances(facts: Pinned<SiblingIntersections>, now: Lasting<u64[]>): void {
  if (isSameList(facts.disturbances, now, (x, y) => x === y)) return;
  const afterCommitsOnly = copied9U64(facts.disturbances);
  afterCommitsOnly[COMMITS] = now[COMMITS];
  if (isSameList(afterCommitsOnly, now, (x, y) => x === y)) {
    facts.beginGeneration(now);
    return;
  }
  facts.isAbandoned = true;
}

/** Call this before reading the facts. Returns false if they've been given up. */
export function areFactsUsable(self: Checker, facts: Pinned<SiblingIntersections>): boolean {
  noteDisturbances(facts, disturbancesForSiblings(self));
  return !facts.isAbandoned;
}

function readingsForSiblings(self: Checker): Readings {
  "use inline";
  return new Readings(tracesOfInference(self).slice(), disturbancesForSiblings(self).slice(), self.task.getHeldBack(), self.lowestTaint);
}

/**
 * Applies the effects of a cached call. Returns false and applies nothing if the effects are unknown, or if the
 * count limit in `instantiate` or an `isStackLow` check would have stopped the call.
 */
function replay(self: Checker, effects: Effects): boolean {
  if (effects.kind !== EffectsKind.Known) return false;
  const { stack, instantiations, reliability } = effects;
  const instantiationCount = saturatingAddU32(self.instantiationCount, instantiations);
  const inUse = Math.max(self.stackBase - stackPointer(), 0);
  const deepest = saturatingAddUsize(inUse, stack);
  if (instantiationCount >= 0x4c4b40 || deepest > self.stackLimit) return false;
  self.instantiationCount = instantiationCount;
  self.reliability |= reliability;
  if (deepest > self.deepestStack) self.deepestStack = deepest;
  return true;
}

/**
 * Runs `call` and returns its result and its effects, which are known if it left no trace. Records in `facts`
 * whether it hit a cycle or a limit.
 */
function runForAFact<R>(self: Checker, facts: Pinned<SiblingIntersections>, call: (a: Checker) => R): [R, Effects] {
  "use inline";
  const before = beginRunForAFact(self);
  return [call(self), endRunForAFact(self, facts, before)];
}

function beginRunForAFact(self: Checker): BeforeRun {
  const readings = pinned(readingsForSiblings(self));
  const instantiationCount = self.instantiationCount;
  const stackInUse = Math.max(self.stackBase - stackPointer(), 0);
  const old = self.reliability;
  self.reliability = 0;
  const oldDeepestStack = self.deepestStack;
  self.deepestStack = 0;
  return new BeforeRun(readings, instantiationCount, stackInUse, /* reliability */ old, oldDeepestStack);
}

/** See `runForAFact`. */
function endRunForAFact(self: Checker, facts: Pinned<SiblingIntersections>, before: BeforeRun): Effects {
  const deepest = self.deepestStack;
  self.deepestStack = Math.max(deepest, before.deepestStack);
  const reliability = self.reliability;
  self.reliability |= before.reliability;
  const after = pinned(readingsForSiblings(self));
  noteDisturbances(facts, after.disturbances);
  const x = Math.max(deepest - before.stackInUse, 0);
  const stack: u16 | null = x <= 0xffff ? x : null;
  const instantiations: u32 | null =
    self.instantiationCount >= before.instantiationCount ? self.instantiationCount - before.instantiationCount : null;
  const instantiations2: u16 | null = instantiations !== null ? (instantiations <= 0xffff ? instantiations : null) : null;
  if (stack !== null && instantiations2 !== null && after.equals(before.readings)) {
    return { kind: EffectsKind.Known, stack, instantiations: instantiations2, reliability };
  }
  return { kind: EffectsKind.Unknown };
}

/** `instantiationOfProp(prop, mapper)`. `nth` is the property's index in `facts`. */
export function instantiationOfPropWithFacts(
  self: Checker,
  facts: Pinned<FactsOfName> | null,
  nth: usize,
  prop: Pinned<Prop>,
  mapper: MapperId,
): PropInstantiation {
  if (!(facts !== null && !facts.all.isAbandoned)) return instantiationOfProp(self, prop, mapper);
  const fact = facts.fact(nth);
  if (fact !== null) {
    const fact2 = fact[0];
    if (replay(self, fact2.instantiationEffects)) return fact2.instantiation;
  }
  const [instantiation, effects] = runForAFact(self, facts.all, c => instantiationOfProp(c, prop, mapper));
  const factsFact = facts.fact(nth);
  if (factsFact !== null) {
    factsFact[0] = factsFact[0].withInstantiation(instantiation);
    factsFact[0] = factsFact[0].withInstantiationEffects(effects);
  }
  return instantiation;
}

/**
 * The first type that `typesOfInstantiatedProp(prop, instantiation)` returns. `nth` is the property's index in
 * `facts`. `instantiation` is what `instantiationOfPropWithFacts` returned for it, or `null` under the
 * identity mapper.
 */
export function typeOfPropWithFacts(
  self: Checker,
  facts: Pinned<FactsOfName> | null,
  nth: usize,
  prop: Pinned<Prop>,
  instantiation: PropInstantiation | null,
): TypeOfProp {
  const compute = (c: Checker): TypeOfProp => {
    const ty = typesOfInstantiatedProp(c, prop, instantiation)[0];
    const isLiteral = checkerIsBoolean(c, ty) || isPatternLiteral(c, ty) || isEveryTypeUnit(c, ty);
    return new TypeOfProp(ty, isLiteral);
  };
  if (!(facts !== null && !facts.all.isAbandoned)) return compute(self);
  const fact = facts.fact(nth);
  if (fact !== null) {
    const fact2 = fact[0];
    if (replay(self, fact2.typeEffects)) return new TypeOfProp(fact2.ty, fact2.isLiteral);
  }
  const [found, effects] = runForAFact(self, facts.all, compute);
  const factsFact = facts.fact(nth);
  if (factsFact !== null) {
    factsFact[0] = factsFact[0].withTy(found.ty);
    factsFact[0] = factsFact[0].withTypeEffects(effects);
    factsFact[0] = factsFact[0].withIsLiteral(found.isLiteral);
  }
  return found;
}

class Room9U64 implements Value {
  constructor(readonly all: Inline<Lasting<u64[]>, 9>) {}
}
