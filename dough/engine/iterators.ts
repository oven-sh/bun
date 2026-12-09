"use dough";
import { EMPTY, makeRoom } from "dough";
import { getIndex, Iter, JSArray, JSObject, Loose, lengthOf, method, newPair, noteSlowStep, noteUnusual, realm, resultObject, rootShape, Shape } from "./index.ts";
import { Args, checkRoom, CollectionIterator, GeneratorObject, isHostRunning, Scope, symIterator, VARIES } from "./index.ts";
import { appendSimple, listOfLike, Pair, tag, throwType, TypedArray } from "./index.ts";
import type { JS } from "./index.ts";

/** The kinds of built-in iterators. */
export const enum Steps {
  Array,
  Map,
  Set,
  String,
  RegExpString,
  Helper,
  Generator,
  Params,
  Headers,
  Segments,
}

/** What an iterator over a collection gives. */
export const enum Gives {
  Keys,
  Values,
  Entries,
}

export abstract class NativeIterator extends Loose {
  constructor(
    readonly steps: Steps,
    shape: Shape = realm.iteratorShapes[steps],
  ) {
    "use inline";
    "use open";
    super(shape);
  }

  /** Empty at the end. */
  abstract step(): JS | Empty;

  skip(): boolean {
    return this.step() !== EMPTY;
  }

  drain(into: JSArray): void {
    for (let v = this.step(); v !== EMPTY; v = this.step()) into.push(v);
  }

  /** Given that it has the `next` that it came with. */
  record(): Iter {
    "use inline";
    return new NativeIter(this);
  }

  /** It has no `return`, and looking for it runs no code. */
  needsNoClosing(): boolean {
    "use inline";
    return this.steps <= Steps.RegExpString && this.shape === realm.iteratorShapes[this.steps] && (realm.lackOfReturn.areIntact() || isHostRunning());
  }

  /** It is its own iterator and has the `next` that it came with, and getting them runs no code. */
  iteratesPlainly(): boolean {
    "use inline";
    return this.shape === realm.iteratorShapes[this.steps] && realm.iteratorMethods.areIntact();
  }
}

/** For an iterator whose `next` is the one it came with. */
export class NativeIter extends Iter {
  constructor(readonly source: NativeIterator) {
    "use open";
    super(source, realm.nextMethods[source.steps]);
  }

  close(): void {
    "use open";
    if (!this.source.needsNoClosing()) super.close();
  }

  step(): JS | Empty {
    "use open";
    this.done = true;
    const v = this.source.step();
    this.done = v === EMPTY;
    return v;
  }

  /** The generator has been running in a plait, and its registers are at the top of the stack. */
  stepFrom(args: Args, scope: Scope, pc: u32): JS | Empty {
    const source = this.source as GeneratorObject, v = source.goOnFrom(args, scope, pc);
    this.done = source.isDone();
    return this.done ? EMPTY : v;
  }

  skip(): boolean {
    this.done = true;
    this.done = !this.source.skip();
    return !this.done;
  }

  drain(into: JSArray): void {
    this.done = true;
    this.source.drain(into);
  }
}

export abstract class KeyedIterator extends NativeIterator {
  constructor(
    steps: Steps,
    readonly gives: Gives,
  ) {
    "use inline";
    "use open";
    super(steps);
  }

  /** The next entry, without an array for it. */
  abstract stepEntry(): Pair;

  record(): Iter {
    "use inline";
    return this.gives === Gives.Entries ? new EntryIter(this) : super.record();
  }
}

class EntryIter extends NativeIter {
  constructor(readonly entries: KeyedIterator) {
    "use open";
    super(entries);
  }

  stepPair(count: u16): Pair {
    "use open";
    if (!realm.arrayIterationIsPristine()) return super.stepPair(count);
    this.done = true;
    const entry = this.entries.stepEntry();
    this.done = entry.first === EMPTY;
    return entry;
  }
}

const enum Source {
  Generator = 1,
  Collection,
  Array,
}

export function sourceMet(it: NativeIter): u8 {
  const source = it.source;
  return source instanceof GeneratorObject ? Source.Generator : source instanceof CollectionIterator ? Source.Collection : source instanceof ArrayIterator ? Source.Array : VARIES;
}

function after(it: Iter, v: JS | Empty): JS | Empty {
  "use inline";
  it.done = v === EMPTY;
  return v;
}

/** `met`: what `sourceMet` has always said here, or 0 */
export function stepAsMet(it: Iter, met: u8): JS | Empty {
  "use inline";
  if (met === 0 || !(it instanceof NativeIter)) return it.step();
  const source = it.source;
  if (met === Source.Generator && source instanceof GeneratorObject) return (it.done = true), after(it, source.step());
  if (met === Source.Collection && source instanceof CollectionIterator) return (it.done = true), after(it, source.step());
  if (met === Source.Array && source instanceof ArrayIterator) return (it.done = true), after(it, source.step());
  noteUnusual();
  return it.step();
}

function afterPair(it: Iter, entry: Pair): Pair {
  "use inline";
  it.done = entry.first === EMPTY;
  return entry;
}

export function stepPairAsMet(it: Iter, count: u16, met: u8): Pair {
  "use inline";
  if (met === 0 || !(it instanceof EntryIter) || !realm.arrayIterationIsPristine()) return it.stepPair(count);
  const entries = it.entries;
  if (met === Source.Collection && entries instanceof CollectionIterator) return (it.done = true), afterPair(it, entries.stepEntry());
  if (met === Source.Array && entries instanceof ArrayIterator) return (it.done = true), afterPair(it, entries.stepEntry());
  noteUnusual();
  return it.stepPair(count);
}

/** `proto` has the method already. */
export function noteNextMethod(steps: Steps, proto: JSObject): void {
  realm.iteratorShapes[steps] = rootShape(proto);
  realm.nextMethods[steps] = proto.getProp("next") as JSObject;
}

/** The same, for those that rely on `iteratorMethods`. */
export function setNextMethod(steps: Steps, proto: JSObject): void {
  noteNextMethod(steps, proto);
  realm.iteratorMethods.add(proto, "next");
  realm.iteratorMethods.addOwnLack(proto, symIterator);
  if (steps <= Steps.RegExpString) realm.lackOfReturn.addLack(proto, "return");
}

function wrongIterator(name: string, self: JS): string {
  if (name.startsWith("R") && !(self instanceof JSObject)) return "%RegExpStringIteratorPrototype%.next requires |this| to be an Object";
  if (name === "Iterator Helper") return "|this| should be an iterator helper";
  return "%" + name.replaceAll(" ", "") + "Prototype%.next requires " + (name.startsWith("R") ? "|this| to be " : "that |this| be ") + (name.startsWith("A") ? "an " : "a ") + name + " instance";
}

/** Gives `proto` its `next` and its tag. */
export function installSteps(steps: Steps, proto: JSObject, name: string): void {
  method(proto, "next", 0, self => {
    if (!(self instanceof NativeIterator) || self.steps !== steps) throwType(wrongIterator(name, self));
    const v = self.step();
    return v === EMPTY ? resultObject(undefined, true) : resultObject(v, false);
  });
  setNextMethod(steps, proto);
  tag(proto, name);
}

export class ArrayIterator extends KeyedIterator {
  constructor(
    public array: JSObject | null,
    gives: Gives,
    public index: int = 0,
  ) {
    "use inline";
    "use open";
    super(Steps.Array, gives);
  }

  stepEntry(): Pair {
    "use inline";
    "use open";
    const a = this.array;
    const i = this.index;
    if (a instanceof JSArray && !a.sparse) {
      const v = i < a.elems.length ? a.elems[i] : EMPTY;
      if (v !== EMPTY) this.index = i + 1;
      if (v !== EMPTY) return new Pair(i, v);
      if (i >= a.elems.length) this.array = null;
      if (i >= a.elems.length) return new Pair(EMPTY, undefined);
    }
    noteUnusual();
    return this.slowStepEntry();
  }

  private slowStepEntry(): Pair {
    "use noinline";
    const a = this.array;
    const i = this.index;
    if (a === null || i >= (a instanceof TypedArray ? a.validLength() : lengthOf(a))) {
      this.array = null;
      return new Pair(EMPTY, undefined);
    }
    this.index = i + 1;
    noteSlowStep(a);
    return new Pair(i, this.gives === Gives.Keys ? undefined : a instanceof TypedArray ? a.at(i) : getIndex(a, i));
  }

  drain(into: JSArray): void {
    const a = this.array, all = this.gives === Gives.Values && this.index === 0 ? listOfLike(a) : null;
    if (all !== null) {
      this.array = null;
      return appendSimple(into, all, 0);
    }
    if (!(a instanceof JSArray) || this.gives !== Gives.Keys) return super.drain(into);
    const end = Math.max(a.length, this.index);
    checkRoom(into.elems.length + end - this.index);
    makeRoom(into.elems, end - this.index);
    for (let i = this.index; i < end; i++) into.elems.push(i);
    this.array = null;
  }

  step(): JS | Empty {
    "use open";
    const entry = this.stepEntry();
    if (entry.first === EMPTY || this.gives === Gives.Keys) return entry.first;
    return this.gives === Gives.Values ? entry.second : newPair(entry.first, entry.second);
  }
}

export class StringIterator extends NativeIterator {
  constructor(
    readonly text: string,
    public index: int,
  ) {
    "use inline";
    "use open";
    super(Steps.String);
  }

  step(): JS | Empty {
    const i = this.index;
    const s = this.text;
    if (i >= s.length) return EMPTY;
    const isPair = s.codePointAt(i)! > 0xffff;
    this.index = i + (isPair ? 2 : 1);
    return isPair ? s.slice(i, i + 2) : s[i];
  }
}
