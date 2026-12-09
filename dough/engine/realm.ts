"use dough";
import { Rare } from "./index.ts";
import { discardAll, firstRealm, noteUsual, realm, setRealm } from "./index.ts";
import { fixed, isClear, isProfiled } from "dough";
import { Accessor, arraysInheritFrom, ErrorObject, JSArray, JSObject, Loose, markAsProto, NativeFunction, O, P, PlainObject, RealmGlobal } from "./index.ts";
import { bindingNames, epochs, functionName, rootShape, Scope, ScopeInfo, ScopeKind, Shape, StringObject } from "./index.ts";
import { breakPromise, ITERATION, NO_SHAPE, ORIGINALS, PrimitiveObject, promises, RegExpRealm, rely, serials, symIterator, symSpecies, symToStringTag } from "./index.ts";
import type { JS, Key, Modules, Native, Queue } from "./index.ts";

function inheriting(proto: JSObject | null): JSObject {
  const o = new Loose(rootShape(proto));
  markAsProto(o);
  return o;
}

class Original {
  private readonly above: JSObject | null;
  constructor(
    private readonly holder: JSObject,
    private readonly key: Key,
    /** Null if there is no such property. */
    private readonly value: JSObject | Accessor | null,
  ) {
    this.above = holder.shape.proto;
  }

  beReliedOn(bit: u32): void {
    if (this.value === null) lacks.add(this.key);
    if (this.isIntact()) rely(this.holder, this.key, bit);
    else breakPromise(bit);
  }

  /** If so, it is watched from now on. */
  isIntact(): boolean {
    const o = this.holder;
    const slot = o.shape.find(this.key);
    if (o.shape.proto !== this.above || (slot < 0 ? null : o.slot(slot)) !== this.value) return false;
    if (slot >= 0) o.setFlags(slot, o.shape.flagsAt(slot) | P.Watched);
    return this.value !== null || slot < 0;
  }
}

/** The keys that some prototype is relied on not to have. */
export const lacks = new Set<Key>();
const ofFirstRealm: Original[] = [];

export function relyOnOriginals(): void {
  for (const o of ofFirstRealm) o.beReliedOn(ORIGINALS);
}

/** What a shortcut takes for granted about built-in objects. */
export class Originals {
  private epoch: u32 = 0;
  private readonly all: Original[] = [];

  private note(o: Original): void {
    this.all.push(o);
    if (!serials.areOver) ofFirstRealm.push(o);
  }

  /** A method or an accessor stays what it is. */
  add(holder: JSObject, key: Key): void {
    this.note(new Original(holder, key, holder.slot(holder.shape.find(key)) as JSObject | Accessor));
  }

  /** `holder` has to be marked as a prototype. */
  addOwnLack(holder: JSObject, key: Key): void {
    this.note(new Original(holder, key, null));
  }

  /** What inherits from `proto` does not find `key`. */
  addLack(proto: JSObject, key: Key): void {
    for (let o: JSObject | null = proto; o !== null; o = o.shape.proto) this.addOwnLack(o, key);
  }

  beReliedOn(bit: u32): void {
    for (const o of this.all) o.beReliedOn(bit);
  }

  private check(): boolean {
    "use noinline";
    for (const o of this.all) if (!o.isIntact()) return false;
    this.epoch = epochs.protos;
    return true;
  }

  areIntact(): boolean {
    "use inline";
    return (isProfiled() && isClear(promises.broken, ORIGINALS)) || this.epoch === epochs.protos || this.check();
  }
}

class ObjectPrototype extends Loose {
  setProto(proto: JSObject | null): boolean {
    return proto === null;
  }
}

export const isObjectPrototype = (o: JSObject): boolean => o instanceof ObjectPrototype;

/** No job of a realm is run once its era is over, and no code at all once it is gone. */
export class Era {
  isOver = false;
  isGone = false;
}
export const eras = { current: new Era() };

export function beginEra(isGone: boolean): Era {
  eras.current.isOver = true;
  eras.current.isGone = isGone;
  return (eras.current = new Era());
}

export const realms = { count: 0 };

export class Realm implements Alone {
  readonly objectProto: JSObject = new ObjectPrototype(rootShape(null));
  readonly objectShape = rootShape(this.objectProto);
  readonly dataDescriptor = this.objectShape.with("value", P.All).with("writable", P.All).with("enumerable", P.All).with("configurable", P.All);
  readonly accessorDescriptor = this.objectShape.with("get", P.All).with("set", P.All).with("enumerable", P.All).with("configurable", P.All);
  functionProto: JSObject = this.objectProto;
  functionShape: Shape = this.objectShape;
  readonly arrayProto = new JSArray(this.objectShape.special(), []);
  readonly arrayShape: Shape = rootShape(this.arrayProto).special().ofArrays();
  frozenShape: Shape | null = null;
  readonly stringProto = new StringObject(this.objectShape, "");
  readonly stringShape: Shape = rootShape(this.stringProto).special();
  /** What a string has, as if it were an empty object. */
  readonly textShape: Shape = rootShape(this.stringProto);
  readonly numberProto = new PrimitiveObject(this.objectShape, 0);
  readonly numberShape: Shape = rootShape(this.numberProto);
  readonly booleanProto = new PrimitiveObject(this.objectShape, false);
  readonly symbolProto = inheriting(this.objectProto);
  readonly bigintProto = inheriting(this.objectProto);
  readonly errorProto = inheriting(this.objectProto);
  readonly typeErrorProto = inheriting(this.errorProto);
  readonly rangeErrorProto = inheriting(this.errorProto);
  readonly referenceErrorProto = inheriting(this.errorProto);
  readonly syntaxErrorProto = inheriting(this.errorProto);
  readonly evalErrorProto = inheriting(this.errorProto);
  readonly uriErrorProto = inheriting(this.errorProto);
  readonly aggregateErrorProto = inheriting(this.errorProto);
  readonly suppressedErrorProto = inheriting(this.errorProto);
  readonly iteratorProto = inheriting(this.objectProto);
  readonly asyncIteratorProto = inheriting(this.objectProto);
  readonly arrayIteratorProto = inheriting(this.iteratorProto);
  readonly asyncFromSyncProto = inheriting(this.asyncIteratorProto);
  readonly generatorProto = inheriting(this.iteratorProto);
  readonly asyncGeneratorProto = inheriting(this.asyncIteratorProto);
  /** By `Kind`: of generators that inherit from an empty object which no script gets */
  readonly shapesWithoutProto: Fixed<Shape | null> = fixed<Shape | null>(4, null);
  readonly promiseProto = inheriting(this.objectProto);
  readonly regexpProto = inheriting(this.objectProto);
  readonly regexp = new RegExpRealm();
  readonly regexpMethods = new Originals();
  readonly regexpSpecies = new Originals();
  readonly fulfilledShape = this.objectShape.with("status", P.All).with("value", P.All);
  readonly rejectedShape = this.objectShape.with("status", P.All).with("reason", P.All);
  readonly iterResultShape = this.objectShape.with("value", P.All).with("done", P.All);
  readonly argumentsShape = this.objectShape.with("length", P.Hidden).with(symIterator, P.Hidden);
  /** By twice their number, plus 1 if `callee` tells */
  readonly argumentsShapes: Fixed<Shape> = fixed<Shape>(256, NO_SHAPE);
  /** By `Kind`: the shape of a closure. */
  isFurther = false;
  readonly closureShapes: Fixed<Shape> = fixed<Shape>(4, NO_SHAPE);
  readonly twinned = new Map<string, Gc<u32[]>>();
  /** By `Elem` */
  readonly typedConstructors: JSObject[] = [];
  readonly typedShapes: Shape[] = [];
  readonly typedSpecies: Originals[] = [];
  /** The `Accessor` */
  typedLength: JS = undefined;
  typedTag: JS = undefined;
  iteratorSelf: JS = undefined;
  typedValues: JS = undefined;
  readonly bufferShape = rootShape(inheriting(this.objectProto));
  readonly sharedBufferShape = rootShape(inheriting(this.objectProto));
  global: Loose = new RealmGlobal(this.objectShape);
  /** Where scripts declare the rest, if `global` only passes on what it is asked */
  variables: JSObject | null = null;
  /** How a name is looked up there */
  find: ((key: Key) => JS | Empty) | null = null;
  /** What scripts declare with `let`, `const` and `class`. */
  readonly lexicals = new Loose(rootShape(null));
  /** What a context of `node:vm` looks into first, if that is an ordinary object, and what comes behind it */
  sandbox: Loose | null = null;
  behind: Loose = this.lexicals;
  readonly globalScope = new Scope(null, new ScopeInfo(ScopeKind.Global), 0);
  /** The other intrinsic objects, by the name that the specification has between the percent signs. */
  readonly originals = new Loose(rootShape(null));
  readonly intrinsics = new Map<string, JSObject>();
  /** By `Steps`. */
  readonly iteratorShapes: Fixed<Shape> = fixed<Shape>(12, NO_SHAPE);
  readonly nextMethods: Fixed<JSObject> = fixed<JSObject>(12, this.objectProto);
  readonly iteratorMethods = new Originals();
  readonly lackOfReturn = new Originals();
  readonly returnOfGenerators = new Originals();
  objectConstructor: JSObject = this.objectProto;
  arrayConstructor: JSObject = this.objectProto;
  readonly arrayText = new Originals();
  readonly objectValue = new Originals();
  readonly objectText = new Originals();
  readonly arraySpecies = new Originals();
  readonly arraySpreading = new Originals();
  readonly arrayIteration = new Originals();
  mapShape: Shape = NO_SHAPE;
  setShape: Shape = NO_SHAPE;
  readonly stringIteration = new Originals();
  readonly mapIteration = new Originals();
  readonly setIteration = new Originals();
  errorConstructor: JSObject = this.objectProto;
  /** What `Error.prepareStackTrace` is at first. */
  prepareStackTrace: JSObject | null = null;
  promiseConstructor: JSObject = this.objectProto;
  readonly promiseShape = rootShape(this.promiseProto);
  readonly promiseMethods = new Originals();
  readonly lackOfThen = new Originals();
  promiseThen: JS = undefined;
  hasInstance: JS = undefined;
  /** What `Atomics.waitAsync` has promised */
  readonly awaited = new Set<JSObject>();
  call: NativeFunction | null = null;
  apply: NativeFunction | null = null;
  reflectApply: NativeFunction | null = null;
  stringify: NativeFunction | null = null;
  assign: NativeFunction | null = null;
  defineProperty: NativeFunction | null = null;
  readonly lackOfDescription = new Originals();
  eval: JS = undefined;
  compilesStrings = true;
  compilesWasm = true;
  /** Where its jobs wait, if they are only run on demand */
  queue: Queue | null = null;
  /** If it does not share them with the first realm */
  modules: Modules | null = null;
  /** What `import()` calls in code that has been made up with no script running */
  importer: JS = undefined;
  bufferConstructor: JSObject | null = null;
  /** `import.meta.env`, if it is not `process.env` */
  envOfModules: JSObject | null = null;
  era: Era = eras.current;
  arrayValues: JS = undefined;
  numberValueOf: JS = undefined;
  arraySlice: NativeFunction | null = null;
  arrayConcat: NativeFunction | null = null;
  asyncNext: JS = null;
  drivenNext: JS = null;
  mapSet: JS = undefined;
  setAdd: JS = undefined;
  /** For `callee` */
  refusal: JS = undefined;
  readonly nothingRare = new Rare(this);

  constructor(hasCode = true) {
    if (hasCode && ++realms.count === 2) discardAll();
    this.global.renewShape();
    this.lexicals.renewShape();
  }

  /** The first one is kept, but not what it has been given. */
  empty(): void {
    if (this !== firstRealm) return;
    for (const o of [this.global, this.lexicals, this.originals, ...this.intrinsics.values()]) {
      o.removeAll();
      if ((o.flags & O.IsProto) !== 0) rootShape(o).forgetSuccessors();
    }
    for (const key of this.arrayProto.ownKeys()) this.arrayProto.deleteByForce(key);
    if (this.global instanceof RealmGlobal) this.global.isRetired = true;
    this.intrinsics.clear();
    this.envOfModules = null;
    this.global = this.lexicals;
  }

  shapeOf(proto: JSObject): Shape {
    return rootShape(proto);
  }

  intrinsic(name: string): JSObject {
    return this.intrinsics.get(name)!;
  }

  newError(proto: JSObject, message: string): ErrorObject {
    const e = new ErrorObject(rootShape(proto));
    e.append("message", message, P.Hidden);
    if (proto === this.syntaxErrorProto) e.isAboutSyntax();
    return e;
  }

  arrayIterationIsPristine(): boolean {
    "use inline";
    return (isProfiled() && isClear(promises.broken, ITERATION)) || this.arrayIteration.areIntact();
  }

  start(install: () => void): void {
    const before = realm;
    this.isFurther = serials.areOver;
    setRealm(this);
    const proto = new NativeFunction(this.objectShape.special(), "", 0, () => {
      "use gates like this";
      return undefined;
    });
    this.functionProto = proto;
    this.functionShape = rootShape(proto).special();
    this.closureShapes[0] = this.functionShape;
    let kind = 1;
    for (const name of bindingNames()) {
      const o = inheriting(proto);
      this.intrinsics.set(name + ".prototype", o);
      this.closureShapes[kind++] = rootShape(o).special();
    }
    for (const o of [this.numberProto, this.booleanProto]) markAsProto(o);
    arraysInheritFrom(this.arrayProto);
    this.stringProto.flags |= O.AboveArrays;
    const all: Gc<Loose[]> = (begun = []);
    for (const o of [this.global, this.objectProto, proto, this.arrayProto, this.stringProto, this.numberProto, this.iteratorProto, this.regexpProto]) unshared(o);
    install();
    begun = null;
    sizes = all.map<u32>(it => it.ownShape.count);
    noteUsual(this);
    setRealm(before);
  }
}

export function newObject(): PlainObject {
  return new PlainObject(realm.objectShape, 4).withBadge();
}

/** In further realms, built-in objects do without a shape for each of their properties. */
function unshared<T extends JSObject>(o: T): T {
  if (!realm.isFurther) return o;
  if (begun !== null && o instanceof Loose) o.makeRoomFor(sizes.at(begun.push(o) - 1) ?? 0);
  else o.renewShape();
  return o;
}

/** While a realm starts: those, and how many properties they have got the last time */
let begun: Gc<Loose[]> | null = null;
let sizes: u32[] = [];

export function newProto(above: JSObject): JSObject {
  return unshared(inheriting(above));
}

// ── for making the built-in objects ──

export function method(on: JSObject, key: Key, arity: u8, body: Own<Native>): NativeFunction {
  const f = new NativeFunction(realm.functionShape, functionName(key, ""), arity, body);
  on.append(key, f, P.Hidden);
  return f;
}

export function accessor(on: JSObject, key: Key, get: Own<Native>, set: Own<Native | null>): void {
  const getter = new NativeFunction(realm.functionShape, functionName(key, "get "), 0, get);
  const setter = set === null ? undefined : new NativeFunction(realm.functionShape, functionName(key, "set "), 1, set);
  on.append(key, new Accessor(getter, setter), P.Configurable | P.Accessor);
}

export function constant(on: JSObject, key: Key, value: JS): void {
  on.append(key, value, 0);
}

export function tag(on: JSObject, name: string): void {
  on.append(symToStringTag, name, P.Configurable);
}

export function global(name: Atom, value: JS): void {
  realm.global.append(name, value, P.Hidden);
}

/** A constructor that is linked to its prototype, and known as an intrinsic. */
export function constructor(name: string, arity: u8, proto: JSObject, body: Own<Native>): NativeFunction {
  const f = new NativeFunction(realm.functionShape, name, arity, body);
  f.flags |= O.Constructor;
  f.materialize();
  unshared(f).append("prototype", proto, 0);
  proto.append("constructor", f, P.Hidden);
  realm.intrinsics.set(name, f);
  realm.intrinsics.set(name + ".prototype", proto);
  return f;
}

export function species(on: JSObject): void {
  accessor(on, symSpecies, self => self, null);
}

/** An object like `Math`. */
export function namespace(name: Atom): JSObject {
  const o = unshared(new Loose(realm.objectShape));
  global(name, o);
  realm.intrinsics.set(name, o);
  return o;
}
