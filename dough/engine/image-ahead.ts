"use dough";
// What the program is going to do later is done before the image is made, and undone. It is redone when its time comes, if all that it has gone by is as it was.
import { collectGarbage, collectYoung, contact, EMPTY, excused, inOneGo, roundOfCollector, wasThere, weak } from "dough";
import { endFlight } from "./index.ts";
import { Reservation, Groundwork, keepAll, preparePatterns } from "./index.ts";
import { asyncContext, attempt, Collection, CollectionIterator, countOfJobs, countOnLast, fillIn, found, hiddenIn } from "./index.ts";
import { imaging, inOnePiece, JSArray, JSFunction, JSObject, JSSymbol, natives, newObject, spellOut } from "./index.ts";
import { beginToWatch, wouldBeAsExpected, keyInMessage, placeAt, vm, O, P, Pattern, realm, Realm, Record, sameValue, throwType, Unknowns, variableChanges } from "./index.ts";
import type { JS, Key } from "./index.ts";

export abstract class Change {
  /** By scripts, though the engine has told of it */
  isSeen = false;
  abstract redo(): void;
  abstract undo(): void;
}

class Condition {
  /** It is about whether it has been done yet. */
  isOnce = false;

  constructor(
    readonly what: string,
    readonly holds: () => boolean,
  ) {}
}

/** Something that the host keeps. */
export abstract class Ledger {
  abstract open(): void;
  /** What has been added since. */
  abstract close(): Change;
}

export const ledgers: Ledger[] = [];

class Additions<K, V> extends Change {
  private readonly made: K[] = [];

  constructor(
    private readonly to: Gc<Map<K, V>>,
    private readonly all: Map<K, V>,
  ) {
    super();
    this.made.push(...this.all.keys());
  }

  isFree(): boolean {
    for (const [key, value] of this.all) if (this.to.has(key) && this.to.get(key) !== value) return false;
    return true;
  }

  redo(): void {
    for (const [key, value] of this.all) {
      if (this.to.has(key)) continue;
      this.to.set(key, value);
      this.made.push(key);
    }
  }

  undo(): void {
    for (const key of this.made.splice(0)) this.to.delete(key);
  }
}

export class Register<K, V> extends Ledger {
  private before = new Map<K, V>();
  private readonly missed = new Set<K>();

  constructor(
    private readonly all: Gc<Map<K, V>>,
    /** It only saves asking again. */
    private readonly isCache: boolean,
  ) {
    super();
  }

  open(): void {
    this.before = new Map<K, V>(this.all);
  }

  looksUp(key: K): void {
    const all = this.all, value = all.get(key);
    if (this.before.has(key)) goesBy("a module that was there", () => all.get(key) === value);
    else this.missed.add(key);
  }

  asksIfEmpty(): void {
    const all = this.all, was = all.size === 0;
    if (all.size === this.before.size) goesBy("the first module", () => (all.size === 0) === was).isOnce = true;
  }

  close(): Change {
    const added = new Map<K, V>();
    for (const [key, value] of this.all) if (!this.before.has(key)) added.set(key, value);
    for (const [key, value] of this.before) if (this.all.get(key) !== value) ahead.refusal ||= "it makes the host forget something";
    const missing = [...this.missed].filter(key => !added.has(key)), made = new Additions<K, V>(this.all, added), all = this.all;
    if (!this.isCache) goesBy("a module that has been loaded", () => made.isFree() && !missing.some(key => all.has(key))).isOnce = true;
    this.before.clear();
    this.missed.clear();
    return made;
  }
}

class Variable extends Change {
  constructor(
    private readonly vars: Fixed<JS>,
    private readonly i: int,
    private readonly before: JS,
    private readonly after: JS,
  ) {
    super();
  }

  private put(value: JS): void {
    variableChanges(this.vars, this.i);
    this.vars[this.i] = value;
  }

  redo(): void {
    this.put(this.after);
  }

  undo(): void {
    this.put(this.before);
  }
}

export function put(o: JSObject, key: Key, value: JS, flags: u8): void {
  if (typeof key === "number") spellOut(o);
  const slot = o.shape.find(key);
  if (slot < 0) return o.append(key, value, flags);
  o.setFlags(slot, P.All);
  o.overwrite(slot, value);
  o.setFlags(slot, flags);
}

class Property extends Change {
  constructor(
    private readonly o: JSObject,
    private readonly key: Key,
    /** Empty if there was none */
    private readonly before: JS | Empty,
    private readonly flagsBefore: u8,
    private readonly after: JS,
    private readonly flagsAfter: u8,
  ) {
    super();
  }

  redo(): void {
    put(this.o, this.key, this.after, this.flagsAfter);
  }

  undo(): void {
    const before = this.before;
    if (before === EMPTY) this.o.remove(this.o.shape.find(this.key));
    else put(this.o, this.key, before, this.flagsBefore);
  }
}

class Elements extends Change {
  constructor(
    private readonly a: JSArray,
    private readonly before: JS[],
    private readonly after: JS[],
  ) {
    super();
  }

  private put(all: JS[]): void {
    this.a.resize(Math.min(this.a.length, all.length));
    for (let i = 0; i < all.length; i++) this.a.create(i, all[i]);
  }

  redo(): void {
    this.put(this.after);
  }

  undo(): void {
    this.put(this.before);
  }
}

class Entry extends Change {
  constructor(
    private readonly c: Collection,
    private readonly key: JS,
    private readonly before: JS | Empty,
    private readonly after: JS,
  ) {
    super();
  }

  redo(): void {
    this.c.put(this.key, this.after);
  }

  undo(): void {
    const before = this.before;
    if (before === EMPTY) this.c.take(this.key);
    else this.c.put(this.key, before);
  }
}

/** What `RegExp.lastMatch` and the like go by */
export class LastMatch extends Change {
  private pattern: Pattern | null = realm.regexp.lastPattern;
  private subject: string = realm.regexp.lastSubject;
  private start: u32 = realm.regexp.lastStart;
  private input: string | null = realm.regexp.input;

  redo(): void {
    const r = realm.regexp, { lastPattern, lastSubject, lastStart, input } = r;
    r.lastPattern = this.pattern;
    r.lastSubject = this.subject;
    r.lastStart = this.start;
    r.input = this.input;
    this.pattern = lastPattern;
    this.subject = lastSubject;
    this.start = lastStart;
    this.input = input;
  }

  undo(): void {
    this.redo();
  }
}

function isSeen(key: Key | Empty): boolean {
  return key !== EMPTY && !(key instanceof JSSymbol && key.isPrivate && !key.description!.startsWith("#"));
}

/** Null if they are properties like any other, or have gaps. */
function elementsOf(a: JSArray): JS[] | null {
  const all: JS[] = [];
  if (a.shape.hasIndices || a.length > 65536) return null;
  for (let i = 0; i < a.length; i++) {
    const v = a.getOwn(i).value;
    if (v === EMPTY) return null;
    all.push(v);
  }
  return all;
}

function areSame(a: JS[], b: JS[]): boolean {
  return a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
}

class Snapshot {
  private readonly slots = new Map<Key, int>();
  private readonly values: JS[] = [];
  private readonly flags: u8[] = [];
  private readonly record: Record;
  private readonly elements: JS[] | null;
  private readonly entries = new Map<JS, JS>();
  private readonly wasLazy: boolean;

  constructor(private readonly o: JSObject) {
    this.record = new Record(o);
    this.wasLazy = o instanceof JSFunction && (o.flags & O.Lazy) !== 0;
    this.elements = o instanceof JSArray ? elementsOf(o) : null;
    for (let i = 0; i < o.shape.count; i++) {
      if (!isSeen(o.shape.table.keys[i])) continue;
      this.slots.set(o.shape.table.keys[i] as Key, this.values.length);
      this.values.push(o.slot(i));
      this.flags.push(o.shape.flagsAt(i) & ~P.Watched);
    }
    if (o instanceof Collection) for (const e of o.entries) if (e.key !== EMPTY) this.entries.set(e.key, e.value);
  }

  had(key: JS): boolean {
    return this.entries.has(key);
  }

  private properties(into: Change[]): void {
    const o = this.o;
    let kept = 0;
    for (let i = 0; i < o.shape.count; i++) {
      if (!isSeen(o.shape.table.keys[i])) continue;
      const key = o.shape.table.keys[i] as Key, at = this.slots.get(key), v = o.slot(i), flags = o.shape.flagsAt(i) & ~P.Watched;
      const isUsual = this.wasLazy && (key === "length" || key === "name" || key === "prototype");
      if (isUsual || (at !== undefined && at !== kept++)) refuse("it takes an object apart");
      if (at === undefined) into.push(new Property(o, key, EMPTY, 0, v, flags));
      else if (flags !== this.flags[at] || !sameValue(v, this.values[at])) into.push(new Property(o, key, this.values[at], this.flags[at], v, flags));
    }
    if (kept !== this.values.length) refuse("it deletes a property");
  }

  private entriesOf(c: Collection, into: Change[]): void {
    const order = [...this.entries.keys()];
    let kept = 0;
    for (const e of c.entries) {
      const key = e.key;
      if (key === EMPTY) continue;
      if (kept === order.length) into.push(new Entry(c, key, EMPTY, e.value));
      else if (!sameValue(key, order[kept++])) refuse("it deletes an entry");
      else if (!sameValue(e.value, this.entries.get(key))) into.push(new Entry(c, key, this.entries.get(key), e.value));
    }
    if (kept !== order.length) refuse("it deletes an entry");
  }

  changes(into: Change[]): void {
    const o = this.o, before = this.elements?.slice() ?? null;
    if (this.record.isExactly()) return;
    if (o.shape.proto !== this.record.facts[0] || (o.flags & O.Extensible) !== this.record.facts[1]) refuse("it changes what an object is");
    this.properties(into);
    if (o instanceof Collection) this.entriesOf(o, into);
    if (!(o instanceof JSArray)) return;
    const after = elementsOf(o);
    if (before === null || after === null) refuse("it changes an odd array");
    if (!areSame(before, after)) into.push(new Elements(o, before, after));
  }
}

/** How an object that was there has been used */
class Use {
  readonly keys = new Set<Key>();
  isWhole = false;
  before: Snapshot | null = null;
}

function ownCondition(o: JSObject, key: Key): Condition {
  const slot = o.shape.find(key), value = slot < 0 ? undefined : o.slot(slot), flags = slot < 0 ? -1 : o.shape.flagsAt(slot) & ~P.Watched;
  const later = hiddenIn(o, key);
  return new Condition("the property " + keyInMessage(key), () => {
    if (typeof key === "number") spellOut(o);
    const now = o.shape.find(key);
    if (now < 0) return flags < 0;
    return flags === (o.shape.flagsAt(now) & ~P.Watched) && sameValue(later?.isFilled === true ? later.u.value : value, o.slot(now));
  });
}

abstract class Part {
  /** False if it cannot be, and nothing has been done. */
  abstract redo(taken: Later[]): boolean;
  abstract undo(): void;
  /** It would come to the same if it were done now. */
  abstract couldBeNow(): boolean;
}

/** From one thing that has been done ahead of time to the next */
class Stretch extends Part {
  readonly conditions: Condition[] = [];
  private readonly changes: Change[] = [];
  /** Scripts can see what it has changed. */
  private isSeen = false;
  /** What the engine has said itself */
  readonly told: Change[] = [];
  readonly groundwork: Groundwork[] = [];
  readonly uses = new Map<JSObject, Use>();
  /** With what they had before they were assigned */
  readonly variables = new Map<Fixed<JS>, Gc<Map<int, JS | Empty>>>();
  private readonly lastMatch = new LastMatch();

  constructor() {
    super();
    realm.regexp.lastPattern = null;
    for (const l of ledgers) l.open();
  }

  close(): void {
    for (const [vars, all] of this.variables) for (const [i, before] of all) if (before !== EMPTY) this.changes.push(new Variable(vars, i, before, vars[i]));
    if (realm.regexp.lastPattern === null) this.lastMatch.redo();
    else this.changes.push(this.lastMatch);
    const last = [...ledgers.map(l => l.close()), ...this.told.splice(0)];
    try {
      for (const use of this.uses.values()) use.before?.changes(this.changes);
    } finally {
      this.isSeen = this.changes.length > 0 || last.some(c => c.isSeen);
      this.changes.push(...this.groundwork, ...this.changes.splice(0), ...last);
    }
  }

  /** It leaves all as it has found it, and takes note of that. */
  retract(): void {
    this.undo();
    for (const [o, use] of this.uses) {
      const record = use.isWhole ? new Record(o) : null, proto = o.shape.proto, flags = o.flags & O.Extensible;
      this.conditions.push(new Condition("an object", () => record?.isExactly() ?? (o.shape.proto === proto && (o.flags & O.Extensible) === flags)));
      if (record === null) for (const key of use.keys) this.conditions.push(ownCondition(o, key));
    }
    for (const [vars, all] of this.variables) {
      for (const i of all.keys()) {
        const value = vars[i];
        this.conditions.push(new Condition("a variable", () => vars[i] === value || sameValue(vars[i], found(value))));
      }
    }
    this.uses.clear();
    this.variables.clear();
  }

  redo(taken: Later[]): boolean {
    const broken = this.conditions.find(c => !c.holds());
    if (broken !== undefined) against.what = broken.what;
    else for (const c of this.changes) c.redo();
    return broken === undefined;
  }

  undo(): void {
    for (let i = this.changes.length - 1; i >= 0; i--) this.changes[i].undo();
  }

  couldBeNow(): boolean {
    return !this.isSeen && this.conditions.every(c => c.isOnce || c.holds());
  }
}

/** What has stood in the way last */
export const against = { what: "" as string };

class Within extends Part {
  private hasTaken = false;

  constructor(
    private readonly later: Later,
    private readonly by: JS,
  ) {
    super();
  }

  redo(taken: Later[]): boolean {
    this.hasTaken = !this.later.isTaken;
    return this.hasTaken ? this.later.redo(this.by, taken) : this.later.isInPlace();
  }

  undo(): void {
    if (this.hasTaken) this.later.undo();
  }

  couldBeNow(): boolean {
    return this.later.couldBeNow();
  }
}

export abstract class Later {
  isTaken = false;
  /** Whether there is somebody who asks for it matters. */
  needsAsker = false;
  /** It stands for who asks for it. */
  asker: JSObject | null = null;
  readonly unknowns = new Unknowns();
  readonly parts: Part[] = [];
  readonly reservations: Reservation[] = [];
  private readonly context: JS = asyncContext.current;

  abstract run(): void;
  /** It learns who asks for it. */
  abstract accept(by: JS): boolean;
  /** It has been taken, and whoever asks for it again still gets it. */
  abstract isInPlace(): boolean;

  /** What it has made can be reached from there. */
  made(): JS[] {
    return [];
  }

  redo(by: JS, taken: Later[]): boolean {
    if (this.context !== asyncContext.current || (this.needsAsker && !(by instanceof JSObject)) || !this.accept(by)) return false;
    let done = 0;
    while (done < this.parts.length && this.parts[done].redo(taken)) done++;
    this.isTaken = done === this.parts.length;
    if (this.isTaken) taken.push(this);
    else while (--done >= 0) this.parts[done].undo();
    return this.isTaken;
  }

  undo(): void {
    for (let i = this.parts.length - 1; i >= 0; i--) this.parts[i].undo();
    this.isTaken = false;
  }

  couldBeNow(): boolean {
    return this.parts.every(p => p.couldBeNow());
  }

  /** Its time has come. */
  take(by: JS): boolean {
    const now = ahead.now, taken: Later[] = [];
    if (now === null) {
      if (!this.redo(by, taken)) return false;
      against.what = "copies that are in use, or a value";
      if (taken.every(each => each.reservations.every(b => b.isFree())) && fillIn(taken.map(each => each.unknowns))) return conclude(taken), true;
      this.undo();
      return false;
    }
    const within = new Within(this, by);
    stretch().close();
    now.parts.push(within);
    const isTaken = lookingAgain(() => within.redo(taken));
    if (!isTaken) now.parts.pop();
    now.parts.push(new Stretch());
    return isTaken || refuse("what it needs cannot be had, for " + against.what);
  }
}

function conclude(taken: Later[]): void {
  for (const each of taken) for (const b of each.reservations.splice(0)) b.take();
  for (const each of taken) for (const part of each.parts.splice(0)) if (part instanceof Stretch) for (const g of part.groundwork) g.finish();
}

/** Copies count on them from now on. What is loaded anew after all has none. */
export function countOnAll(all: Later[]): boolean {
  const laid = all.flatMap(each => each.parts.flatMap<Groundwork>(part => (part instanceof Stretch ? part.groundwork.slice() : [])));
  let done = 0;
  while (done < laid.length && laid[done].canBe()) laid[done++].redo();
  if (done < laid.length) {
    while (--done >= 0) laid[done].undo();
    return false;
  }
  for (const g of laid) g.finish();
  for (const each of all) each.reservations.length = 0;
  keepAll();
  return true;
}

export const ahead = {
  now: null as Later | null,
  /** Nothing is going to come of this process but to know what can be done. */
  isTried: false,
  refusal: "" as string,
  /** What has to be made first, as a line of the plan */
  wanted: "" as string,
  /** It is code of the engine that says what it goes by. */
  isTrusted: false,
  /** And scripts only run as far as they are part of a question. */
  looksAgain: false,
  /** Stack traces end there. */
  depth: 0 as u32,
  /** What knows too much about who has asked, or when. Of an array, the elements are all right, but there may be more */
  tainted: new Set<JSObject>(),
  /** They are only tainted until `captureStackTrace` returns. */
  capturing: new Set<JS>(),
  /** Native code may come back to them at any time. */
  held: new Set<JS>(),
  /** The namespaces that `require` has returned */
  required: new Set<JSObject>(),
  /** Through collections that were there */
  walks: [] as CollectionIterator[],
  /** What may be under way in the host */
  pending: (): int => 0,
};

export function lookingAgain(look: () => boolean): boolean {
  ahead.looksAgain = true;
  const result = attempt(() => excused(() => trusting(look)), () => (contact(), false));
  ahead.looksAgain = false;
  return result;
}

function stretch(): Stretch {
  return ahead.now!.parts.at(-1) as Stretch;
}

export function refuse(why: string): never {
  if (ahead.now === null || !ahead.isTried) contact();
  if (ahead.refusal === "") ahead.refusal = why + " at " + placeAt(vm.depth);
  throwType(why);
}

export function want(what: string): never {
  ahead.wanted ||= what;
  refuse("it needs " + what);
}

export function trusting<T>(run: () => T): T {
  const before = ahead.isTrusted;
  ahead.isTrusted = true;
  try {
    return run();
  } finally {
    ahead.isTrusted = before;
  }
}

export function goesBy(what: string, holds: Own<() => boolean>): Condition {
  const made = new Condition(what, holds);
  stretch().conditions.push(made);
  return made;
}

export function hasChanged(c: Change): void {
  stretch().told.push(c);
}

export function hasLaid(g: Groundwork): void {
  stretch().groundwork.push(g);
}

/** Since the conditions that are added now will have been looked at */
export function toldSoFar(): Change[] {
  return stretch().told.slice();
}

function useOf(o: JSObject): Use {
  let use = stretch().uses.get(o);
  if (use === undefined) stretch().uses.set(o, (use = new Use()));
  return use;
}

export function usesProperty(o: JSObject, key: Key, mayChange: boolean): void {
  const use = useOf(o);
  use.keys.add(key);
  if (mayChange) use.before ??= new Snapshot(o);
}

/** False if that is known. */
export function usesAll(o: JSObject): boolean {
  const use = useOf(o);
  if (use.isWhole) return false;
  use.isWhole = true;
  use.before ??= new Snapshot(o);
  return true;
}

/** To put it back moves it to the end, which those see who are going through. */
export function deletes(c: Collection, key: JS): void {
  usesAll(c);
  if (useOf(c).before!.had(key)) refuse("it deletes an entry");
}

export function usesVariable(vars: Fixed<JS>, i: int, isSet: boolean): void {
  let all = stretch().variables.get(vars);
  if (all === undefined) stretch().variables.set(vars, (all = new Map<int, JS | Empty>()));
  if ((all.has(i) ? all.get(i) : EMPTY) === EMPTY) all.set(i, isSet ? vars[i] : EMPTY);
}

let elsewhere: Realm | null = null;

/** A call of a native function from another realm goes the long way, on which it is seen. */
export function divert(yes: boolean): void {
  const there = (elsewhere ??= new Realm(false));
  for (const f of natives) if (f.realm === (yes ? realm : there)) f.realm = yes ? there : realm;
  imaging.elsewhere = elsewhere = yes ? there : null;
}

function carryOut(later: Later): void {
  const jobs = countOfJobs() + ahead.pending(), round = roundOfCollector();
  later.asker = newObject();
  later.parts.push(new Stretch());
  beginToWatch();
  ahead.depth = vm.depth;
  attempt(() => inOnePiece(() => later.run()), () => void (ahead.refusal ||= "it throws"));
  if (ahead.refusal === "" && !ahead.isTried) excused(() => preparePatterns(later.made()));
  ahead.depth = 0;
  if (ahead.walks.splice(0).some(it => it.isUnderWay())) ahead.refusal ||= "it is half way through a collection";
  if (jobs !== countOfJobs() + ahead.pending()) ahead.refusal ||= "it leaves something to be done";
  if (round !== roundOfCollector()) ahead.refusal ||= "it needs too much memory";
  attempt(() => stretch().close(), () => {});
  for (let i = later.parts.length - 1; i >= 0; i--) {
    const part = later.parts[i];
    if (part instanceof Stretch) part.retract();
    else part.undo();
  }
}

function weaken(later: Later): Weak<JSObject> {
  "use noinline";
  const all = [later.asker!, ...ahead.tainted], table = weak<JSObject>(all.length);
  for (let i = 0; i < all.length; i++) table[i] = all[i];
  endFlight();
  ahead.tainted.clear();
  ahead.capturing.clear();
  ahead.held.clear();
  ahead.required.clear();
  later.accept(undefined);
  later.asker = null;
  return table;
}

function hasAny(all: Weak<JSObject>): boolean {
  "use noinline";
  for (let i = 0; i < all.length; i++) if (all[i] != null) return true;
  return false;
}

/** Why it cannot be done, or "". A collection has just taken place, as it does at the end. */
export function doAhead(later: Later): string {
  ahead.now = later;
  ahead.refusal = "";
  inOneGo(4e9, () => carryOut(later));
  const left = inOneGo(0, () => weaken(later));
  collectYoung();
  if (hasAny(left)) collectGarbage();
  if (hasAny(left)) ahead.refusal ||= "it keeps an error, or its parent";
  if (ahead.refusal !== "" && !ahead.isTried) contact();
  if (later.unknowns.tests.length > 0) countOnLast("a value", () => wouldBeAsExpected(later.unknowns));
  const refusal = ahead.refusal;
  ahead.now = null;
  ahead.refusal = "";
  return refusal;
}

export function isOld<T extends object>(x: T): boolean {
  return wasThere(x);
}
