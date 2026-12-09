"use dough";
import { atom, EMPTY, fixed, stackGuard, weak } from "dough";
import { F, K, Node } from "../compiler/ast.ts";
import { isTypeOnly, parse } from "../compiler/parser.ts";
import { Syntax } from "../compiler/text.ts";
import * as E from "./index.ts";
import { Args, attempt, Import, JSObject, Loose, JSPromise, Mode, O, P, Prop, realm, Scope, TDZ, vm } from "./index.ts";
import type { JS, Key } from "./index.ts";

export const enum Status {
  New,
  Linking,
  Linked,
  Evaluating,
  EvaluatingAsync,
  Evaluated,
}

export const enum Phase {
  Evaluation,
  Defer,
  Source,
  /** What is asked for is written as "bun", which is no module. */
  Bun,
}

export function phaseOf(word: string): Phase {
  return word === "" ? Phase.Evaluation : word === "defer" ? Phase.Defer : Phase.Source;
}

class Reexport {
  constructor(
    readonly from: Module,
    /** Null for the namespace. */
    readonly name: string | null,
    readonly isDeferred: boolean,
    readonly specifier: string,
  ) {}

  static of(from: Module, s: Node, spec: Node): Reexport {
    return new Reexport(from, spec.has(F.Star) ? null : spec.str, s.raw === "defer", s.str);
  }

  resolve(seen: Set<string>): Import | null {
    const { from, name } = this;
    if (name === null) return this.isDeferred ? from.cellOfNamespace(true) : from.namespaceToPassOn();
    return from.isLive ? from.liveExport(name, false) : from.resolveExport(name, seen);
  }

  private lookUp(name: string): Import | null {
    const from = this.from;
    return from.isLive ? from.liveExport(name, true) : from.lookUp(name);
  }

  partOfBun(): Import {
    return this.lookUp(this.name ?? "default") ?? new Import(fixed<JS>(1, undefined), 0, this.name!);
  }

  mustResolve(): Import {
    const i = this.name === null ? this.from.cellOfNamespace(this.isDeferred) : this.lookUp(this.name);
    if (i !== null && i !== AMBIGUOUS) return i;
    const where = " in module '" + this.from.path + "'.";
    if (i === null && this.name === "default") E.throwSyntax("Missing 'default' export" + where);
    const hint = this.from.nameOfDefault() === this.name ? " Did you mean to import default?" : "";
    const why = i === null ? "' not found" + where + hint : "' cannot be resolved due to ambiguous multiple bindings" + where;
    E.throwSyntax("Export named '" + this.name! + why);
  }
}

/** Of a module whose exports are just values, which it may not have read yet */
class Supplied extends Import {
  constructor(
    vars: Fixed<JS>,
    index: u32,
    name: string,
    readonly by: Module,
  ) {
    super(vars, index, name);
  }
}

/** TypeScript does without it, and only what is evaluated names it. */
class Dropped extends Import {
  whenUnset(): JS {
    E.throwReference(this.name + " is not defined");
  }
}

export const isUnread = (i: Import): boolean => i instanceof Supplied && i.by.isUnread(i.name);

function withValue(i: Import): Import {
  if (i.vars[i.index] === undefined && i instanceof Supplied) i.by.read(i.name);
  return i;
}

function typeOfRequest(s: Node): string {
  return s.a?.list.find(p => p.a!.str === "type")?.b?.str ?? "";
}

class Request {
  constructor(
    readonly m: Module,
    readonly isDeferred: boolean,
  ) {}
}

/** For a module that does not have to be read, and waits for something else. */
export class HeldBack extends JSPromise {
  /** If it only takes jobs from now on */
  comeNow: (() => void) | null = null;
  /** Another load has been quicker. */
  wasThere = false;
  isAskedFor = false;
}

/** By what has to run for its exports to be known */
class Throw {
  /** It has been read once more, for a call from before. */
  isReadAgain = false;
  isKept = false;
  isNew: boolean = steps === null;
  /** Until `import()` tells */
  jobs: int = 8;
  /** The load has not heard of it yet. */
  isUnheard = false;
  unaware: Errand | null = null;

  constructor(
    readonly value: JS,
    readonly by: Module,
  ) {}
}

/** Modules that import each other */
export class Modules {
  /** By type and path */
  readonly modules: Gc<Map<string, Module>> = new Map<string, Module>();
  readonly awaited = new Map<string, JSPromise>();
  /** Why what a module has asked for could not be had. Only who asks for it from outside of modules gets another try. */
  readonly failures = new Map<string, JS>();
  /** These get no other try. */
  readonly throws = new Map<string, Throw>();
  /** Where the loads have started that are not over */
  readonly underWay: string[] = [];
  /** Loads that have read all, and let jobs go first */
  readonly behind = new Set<Errand>();
  /** Files that have been asked for while nothing stood in for them */
  private readonly beingRead = new Set<string>();
  /** What runs for its exports to be known, and is not among `modules` yet */
  readonly beingMade: string[] = [];
  /** What is asked for now comes some jobs later, even if it is at hand. */
  goesByJobs = false;
  /** Loads that wait for the host */
  readonly waiting = new Set<Errand>();

  /** Throws if nothing is loaded or evaluated any more. */
  expectOpen(): void {}

  /** Whether `import()` is to stay without an answer */
  isDeaf(): boolean {
    return false;
  }

  /** In the realm that its modules are loaded into */
  loading(body: () => void): void {
    body();
  }

  /** In the context in which its modules are evaluated */
  evaluating(body: () => void): void {
    body();
  }

  /** Null if `loading` has to wait for it. */
  moduleAt(path: string, type: string, loading: Loading | null, isImported: boolean): Module | null {
    const key = keyOfModule(path, type);
    if (E.ahead.now !== null) host.looksUp(this, path, type);
    if (this.awaited.size > 0 && isImported && loading?.mayWait === false) this.hurry(key);
    const known = this.modules.get(key);
    if (known !== undefined) return this.taken(known, loading, isImported);
    if (this.throws.has(key)) return this.madeAgain(path, type, this.throws.get(key)!, loading);
    if (isImported && this.failures.has(key)) throw this.failures.get(key);
    this.failures.delete(key);
    const mayWait = loading?.mayWait === true;
    const asked = this.awaited.get(key), isRead = this.beingRead.size > 0 && this.beingRead.delete(key) && mayWait;
    if (isRead && asked !== undefined) this.beingRead.add(key);
    const needsTurn = isImported && loading !== null && (loading.leftJobsAt > 0 || loading.isInJob) && host.isReadAside(path);
    const isNext = isRead && asked === undefined && loading!.leftJobsAt > 0;
    if (isNext) this.beingRead.add(key);
    if (needsTurn && (isNext || !host.notesRequests)) return loading!.waitForTurn();
    if (needsTurn && !isRead && asked === undefined && !host.hasStandIn(path)) return this.readAside(key, loading!);
    const putsOff = isImported && loading !== null && !(mayWait && host.isReadAside(path));
    const isAsItWas = isImported ? isRead : loading?.wantsFile === true;
    this.goesByJobs = isImported && !isRead && loading?.isInJob === true && host.notesRequests;
    const isHeldBack = this.goesByJobs;
    const fetched = (mayWait ? asked : undefined) ?? this.fetch(path, type, mayWait, isImported && asked === undefined, putsOff, isAsItWas);
    const made = isHeldBack && fetched instanceof Module && fetched.take === null ? this.holdBack(path, type, 2, () => fetched) : fetched;
    if (made instanceof JSPromise) {
      if (loading === null) E.throwType("'" + path + "' cannot be loaded now");
      if (!this.awaited.has(key) && (isImported || !(made instanceof HeldBack))) this.await(key, made, isImported);
      loading.waits.push(asked ?? made);
      loading.distances.set(asked ?? made, isImported ? loading.distance : 0);
      return null;
    }
    if (asked !== undefined) this.needNotWaitFor(key, asked);
    const meanwhile = this.modules.get(key);
    if (meanwhile !== undefined && isImported && made.take !== null) loading?.lookForJobs();
    if (meanwhile !== undefined && (steps === null || meanwhile.take === null || made.take === null)) return meanwhile;
    made.registry = this;
    if (isImported && loading !== null) loading.hasNews = true;
    if (isImported && made.take !== null) loading?.answerFor(made, putsOff);
    else if (isImported && !mayWait && made.hasSucceeded()) loading?.answerFor(made, false);
    this.modules.set(key, made);
    return made;
  }

  /** A load at once takes along who waits for it. */
  private hurry(key: string): void {
    const asked = this.awaited.get(key);
    if (!(asked instanceof HeldBack) || asked.comeNow === null) return;
    asked.comeNow();
    this.gotAtOnce(key);
  }

  gotAtOnce(key: string): void {
    const asked = this.awaited.get(key);
    if (asked !== undefined) this.needNotWaitFor(key, asked, true);
  }

  /** Whether a load that has begun there is about to go on */
  isPending(path: string): boolean {
    return [...this.waiting].some(it => it.path === path && it.hasAllItWaitsFor);
  }

  /** What `make` gives is there after that many jobs. */
  private holdBack(path: string, type: string, jobs: int, make: Own<() => Module | JSPromise>): JSPromise {
    const key = keyOfModule(path, type), held = new HeldBack(realm.promiseShape);
    const provide = (): void => {
      const made = this.modules.get(key) ?? make();
      if (made instanceof JSPromise) return held.resolve(made);
      this.provide(path, made, type);
      held.fulfill(undefined);
    };
    this.await(key, held, false);
    afterJobs(jobs, () => attempt(provide, thrown => held.reject(thrown)));
    return held;
  }

  readAgain(path: string, type: string): void {
    this.holdBack(path, type, 1, () => this.fetch(path, type, true, false, false, true));
  }

  private readAside(key: string, loading: Loading): null {
    const read = E.newPromise();
    this.await(key, read, false);
    this.beingRead.add(key);
    loading.waits.push(read);
    host.afterWork(() => read.resolve(undefined));
    return null;
  }

  /** A load at once has got it. */
  private needNotWaitFor(key: string, asked: JSPromise, isLate: boolean = false): void {
    if (this.awaited.get(key) === asked) this.awaited.delete(key);
    for (const it of this.waiting) it.gotEarly(asked, isLate);
  }

  /** By a load at once, in the first jobs that the file has left. It is not among those required any more, and so has no names. */
  private madeAgain(path: string, type: string, thrown: Throw, loading: Loading | null): Module {
    if (!thrown.isUnheard || steps === null || loading?.isBehind === true) throw thrown.value;
    this.loseThrow(path, type);
    thrown.by.madeBy = null;
    return thrown.by;
  }

  loseThrow(path: string, type: string): void {
    const thrown = this.throws.get(keyOfModule(path, type));
    if (thrown === undefined) return;
    this.throws.delete(keyOfModule(path, type));
    this.provide(path, thrown.by, type);
    thrown.unaware?.goOn();
  }

  /** What another load is at is made again. */
  taken(m: Module, loading: Loading | null, isImported: boolean): Module {
    if (m.madeBy === null || m.madeBy === loading) return m;
    if (loading?.isBehind === true) for (const it of this.throws.values()) if (it.by === m) throw it.value;
    if (loading !== null && isImported) return loading.answerFor(m, true), m;
    m.madeBy = null;
    m.make();
    return m;
  }

  private fetch(path: string, type: string, mayWait: boolean, keepsFailure: boolean, putsOff: boolean, wantsFile: boolean): Module | JSPromise {
    const before = this.beingMade.length;
    return attempt<Module | JSPromise>(
      () => {
        const made = host.load(path, type, this, mayWait, wantsFile);
        if (!(made instanceof Module) || putsOff) return made;
        this.beingMade.push(path);
        made.make();
        this.beingMade.length = before;
        if (mayWait) E.pauseAsAfterJob();
        return made;
      },
      thrown => {
        this.beingMade.length = before;
        if (keepsFailure && E.ahead.now !== null) E.refuse("it fails to import");
        this.keepThrows();
        if (keepsFailure) this.failures.set(keyOfModule(path, type), thrown);
        throw thrown;
      },
    );
  }

  await(key: string, promise: JSPromise, isImported: boolean): void {
    const forget = (): boolean => this.awaited.get(key) === promise && this.awaited.delete(key);
    this.awaited.set(key, promise);
    promise.whenSettled(
      () => void forget(),
      reason => void (forget() && isImported && this.failures.set(key, reason)),
    );
  }

  /** It is noted by the name, whatever that stands for by now. */
  failsToImport(path: string, type: string, reason: JS, hasRun: boolean = false): void {
    const there = this.modules.get(keyOfModule(path, type)), asked = this.awaited.get(keyOfModule(path, type));
    if (there !== undefined) there.lateFailure = reason;
    else if (hasRun && asked instanceof HeldBack && asked.comeNow !== null) asked.observe(() => this.failsToImport(path, type, reason), () => {});
  }

  has(path: string): boolean {
    return this.modules.has(":" + path);
  }

  find(path: string): Module | undefined {
    return this.modules.get(":" + path);
  }

  provide(path: string, m: Module, type: string = ""): void {
    m.registry = this;
    this.failures.delete(keyOfModule(path, type));
    this.modules.set(keyOfModule(path, type), m);
  }

  keysOf(path: string): string[] {
    return [":" + path, ...[...typesInUse].map(type => keyOfModule(path, type))];
  }

  /** Under which there is one for who does not name a type */
  typeOf(path: string): string | null {
    if (this.find(path)?.madeBy === null || this.refuses(path)) return "";
    const all = [...typesInUse].filter(type => this.modules.get(keyOfModule(path, type))?.madeBy === null);
    const type = all.find(each => host.placeFor(each) !== each) ?? all.sort().at(0);
    return type === undefined ? null : this.modules.get(keyOfModule(path, type))!.wasReached ? type : "";
  }

  /** It is not heard if another load has made the module meanwhile. */
  hasThrown(m: Module, type: string, value: JS): void {
    if (E.ahead.now !== null) E.refuse("it fails to import");
    const key = keyOfModule(m.path, type), other = this.modules.get(key);
    if (E.ending.isOn) throw (this.modules.delete(key), value);
    if (other !== undefined && other !== m && other.take !== null) return;
    this.modules.delete(key);
    this.throws.set(key, new Throw(value, m));
    throw value;
  }

  private refuses(path: string): boolean {
    const thrown = this.throws.get(":" + path);
    return thrown !== undefined && thrown.isKept && !thrown.isReadAgain;
  }

  keepThrows(): void {
    for (const it of this.throws.values()) it.isKept = true;
  }

  /** It keeps nothing else from being loaded. */
  wasThrown(value: JS): boolean {
    return this.throwOf(value) !== null;
  }

  throwOf(value: JS): Throw | null {
    return E.ending.isOn ? null : ([...this.throws.values()].find(it => it.value === value) ?? null);
  }

  isOver(path: string): void {
    const at = this.underWay.indexOf(path);
    if (at >= 0) this.underWay.splice(at, 1);
  }

  /** With those that import it, and so on */
  forgetImportersToo(path: string): string[] {
    const gone = new Set<string>([path]);
    for (let size = 0; size < gone.size; ) {
      size = gone.size;
      for (const m of this.modules.values()) if (m.isSettled() && m.importsAny(gone)) gone.add(m.path);
    }
    for (const each of gone) this.forget(each);
    return [...gone];
  }

  /** It is not on its way. */
  isSettled(path: string): boolean {
    const m = this.find(path);
    return !this.awaited.has(":" + path) && (m === undefined || (m.isSettled() && !m.isExpected));
  }

  forgetAll(): void {
    this.modules.clear();
    this.failures.clear();
    this.throws.clear();
    this.awaited.clear();
    this.waiting.clear();
    this.beingRead.clear();
  }

  /** Of all types */
  forget(path: string): void {
    for (const key of this.keysOf(path)) this.modules.delete(key), this.failures.delete(key), this.throws.delete(key), this.beingRead.delete(key);
  }
}

export function inAJob(todo: Own<() => void>): void {
  E.toPromise(undefined).whenSettled(
    () => todo(),
    () => {},
  );
}

export class Host {
  /** Those of the program itself */
  modules: Modules = new Modules();
  aboveNamespaces: () => JSObject | null = () => null;
  /** What `import()` loads waits for the module that has called it, even if that is waiting for the outcome. */
  awaitsImporter = true;
  /** The path of what `specifier` names. Throws if there is none. `importer` is the path of the module in the file `from`. */
  resolve: (specifier: string, from: string, isCall: boolean, importer: string) => string = specifier => specifier;
  /** Modules keep in mind what their specifiers have come to. */
  notesRequests = false;
  imports: (path: string, promise: JSPromise) => void = () => {};
  /** A load is over. */
  hasLoaded: (isWell: boolean) => void = () => {};
  /** Once a promise is fulfilled, it is asked again. `wantsFile`: nothing stood in for the file when it was asked for. */
  load: (path: string, type: string, into: Modules, mayWait: boolean, wantsFile: boolean) => Module | JSPromise = path => E.throwType("Cannot load " + path);
  hasStandIn: (path: string) => boolean = () => false;
  /** It has been forgotten since `import()` has found it. False if it is to be read from its file. */
  makeAgain: (m: Module, type: string) => boolean = () => false;
  /** `import()` has been called. What it returns is called with the promise. */
  watchImport: (from: E.Source, name: string) => JS = () => undefined;
  /** When `import()` begins to load */
  defer: (path: string, from: Modules, todo: Own<() => void>) => void = (path, from, todo) => inAJob(todo);
  /** When what could be done by another thread is done */
  afterWork: (todo: Own<() => void>) => void = todo => inAJob(todo);
  /** The same, but it need not wait for the next turn of the loop. */
  inATask: (todo: Own<() => void>) => void = todo => inAJob(todo);
  /** Whether somebody looks after what goes wrong in that context */
  isTakenIn: (context: JS, thrown: JS, kind: string) => boolean = () => false;
  /** It is going to be loaded, linked and evaluated without a break. */
  beforeImport: (path: string) => void = () => {};
  /** As many jobs pass until `import()` settles as in Bun. */
  takesItsTime = false;
  isReadAside: (path: string) => boolean = () => false;
  hasJobs: () => boolean = () => false;
  /** Types that have the same share their modules. */
  placeFor: (type: string) => string = type => type;
  looksUp: (among: Modules, path: string, type: string) => void = () => {};
  /** It has run ahead of time, and would run now. */
  reached: (path: string) => void = () => {};
  /** All that a module imports has been loaded. */
  beforeLinking: () => void = () => {};
  /** What a job threw. */
  uncaught: (thrown: JS) => void = () => {};
  /** Nothing handles it, and the program goes on. */
  survived: (thrown: JS) => void = () => {};
  /** Nothing handled them when they were rejected. */
  unhandled: (rejected: JSPromise[]) => void = () => {};
  /** It has been reported as unhandled before. */
  handledLate: (promise: JSPromise) => void = () => {};
  newMeta: (source: E.Source) => JSObject = () => new Loose(E.rootShape(null));
  originalOf: (source: E.Source) => E.Original | null = () => null;
  /** The name of a module that is written out in a file, likewise */
  renamed: (name: string) => string = name => name;
  /** An expression, as it would be in the text that is run in the place of `source` */
  reprinted: (text: string, code: E.Code, at: int) => string = text => text;
  onOneLine: (v: JS) => string = E.describe;
  functionText: (code: E.Code, isShown: boolean) => string = code => code.source.slice(code.start, code.end);
  nameOfMoved: (code: E.Code) => string = code => code.name;
  /** What built-in modules get for a global, whatever has become of it: where it is in `realm.originals`, or -1 */
  originalGlobal: (name: Key, isForNative: boolean) => int = () => -1;
  /** It lacks a private name. Classes that stand for native ones have words of their own for that. */
  metStranger: (v: JS) => void = () => {};
  urlOf: (path: string) => string = path => "file://" + path;
  /** Of a program that is in no file */
  textOf: (path: string) => string | null = () => null;
  /** `settleWaiters` has to be called when the bell rings, and after that many milliseconds. */
  awaitsNotice: (timeout: number) => void = () => {};

  /** For where nothing may be thrown */
  report(thrown: JS): undefined {
    "use no throw";
    E.attempt(
      () => this.uncaught(thrown),
      () => {},
    );
  }
}
export const host = new Host();

const typesInUse = new Set<string>();
export const keyOfModule = (path: string, type: string): string => (type === "" ? "" : host.placeFor(type)) + ":" + path;

const enum Stage {
  Unrequested,
  Requested,
  Fetched,
  Made,
  Recorded,
  Settled,
}

/** An attempt to load modules, for some of which the host may need time */
class Loading {
  readonly waits: JSPromise[] = [];
  /** From the start to what they are for */
  readonly distances = new Map<JSPromise, int>();
  /** It goes on because of what a job has done. */
  isInJob = false;
  wantsFile = false;
  isByRequire = false;
  /** A load that begins while others as far from the start are made does not go by them. */
  private readonly made: Module[] = [];
  private readonly due: Module[] = [];
  distance = 1;
  /** Of what has run and left jobs, which come before the next file. 0 if there is none. */
  leftJobsAt = 0;
  private turn: JSPromise | null = null;
  /** There is something new as far from the start as it has come. */
  hasNews = false;
  isPaused = false;
  /** How far from the start */
  failedAt: int = 0;

  constructor(
    readonly mayWait: boolean,
    private readonly pauses: boolean = false,
    /** It has had to read the first file, and hears of what has been thrown meanwhile. */
    readonly isBehind: boolean = false,
  ) {}

  answerFor(m: Module, isDue: boolean): void {
    m.madeBy = this;
    this.made.push(m);
    if (isDue) this.due.push(m);
    else this.lookForJobs();
  }

  lookForJobs(): void {
    if (this.mayWait && E.ahead.now === null && !E.imaging.isOn && host.hasJobs()) this.leftJobsAt = this.distance;
  }

  waitForTurn(): null {
    if (this.turn !== null) return null;
    const turn = (this.turn = E.newPromise());
    this.waits.push(turn);
    host.afterWork(() => turn.resolve(undefined));
    return null;
  }

  /** All that is as far from the start has been read. */
  goFurther(fail: (m: Module, thrown: JS) => void): void {
    this.letOthersCatchUp();
    for (const m of this.due.splice(0)) this.makeIfOwn(m, fail);
    this.hear(fail);
    this.distance++;
    this.isPaused = this.hasNews && this.pauses;
    this.hasNews = false;
    if (this.leftJobsAt === 0) this.keep();
  }

  letOthersCatchUp(): void {
    if (this.hasNews && !this.pauses && this.distance > 1) takeSteps(4);
  }

  private readonly failed = new Map<Module, JS>();

  private makeIfOwn(m: Module, fail: (m: Module, thrown: JS) => void): void {
    const isHeard = (): boolean => this.pauses || steps === null || steps.all.length === 0;
    if (m.madeBy === this && !E.ending.isOn) attempt(() => this.make(m), it => (isHeard() ? fail(m, it) : void this.failed.set(m, it)));
    this.lookForJobs();
  }

  makeIfDue(m: Module, fail: (m: Module, thrown: JS) => void): void {
    const at = this.due.indexOf(m);
    if (at >= 0) this.makeIfOwn(this.due.splice(at, 1)[0], fail);
  }

  hear(fail: (m: Module, thrown: JS) => void): void {
    if (this.failed.size === 0) return;
    letStepsGoFirst(this.failed);
    for (const [m, thrown] of this.failed) fail(m, thrown);
    this.failed.clear();
  }

  private make(m: Module): void {
    m.make();
    if (this.mayWait) E.pauseAsAfterJob();
  }

  get isOvertaken(): boolean {
    return this.made.length > 0 && this.made.every(m => m.madeBy !== this);
  }

  keep(): void {
    for (const m of this.made.splice(0)) if (m.madeBy === this) m.madeBy = null;
  }
}

/** Of what has been asked for before they have thrown, which may make them again */
function letStepsGoFirst(failed: Map<Module, JS>): void {
  const all = [...failed].map(([m, thrown]) => m.registry.throwOf(thrown));
  for (const it of all) if (it !== null) it.isUnheard = true;
  takeSteps(5);
  for (const it of all) if (it !== null) (it.isUnheard = false), it.by.registry.wasThrown(it.value) || failed.delete(it.by);
}

/** Null if it would have to wait. */
export function loadAtOnce(from: Modules, path: string): Module | null {
  const type = from.typeOf(path), wasThere = type !== null;
  const loading = new Loading(false);
  loading.isByRequire = true;
  const m = from.moduleAt(path, type ?? "", loading, false);
  if (m !== null && from.awaited.size > 0) from.gotAtOnce(keyOfModule(path, type ?? ""));
  if (m !== null && !m.hasSucceeded() && !m.isRunning()) m.forOutside(() => m.load(loading));
  if (loading.waits.length === 0 && [...from.waiting].some(it => it.needsJobsFor(m))) return null;
  if (loading.waits.length === 0) return takeSteps(loading.distance + 3), m;
  new Errand(from, path, type ?? "", it => runUnheard(it), () => {}, 4).takeOver(loading, m);
  if (!wasThere) from.forget(path);
  return null;
}

/** Who has asked for it has been refused. */
function runUnheard(m: Module): void {
  m.link();
  m.evaluate().handled = true;
}

const OF_MAIN = 5;

/** Calls `then` once it is there with all that it imports. */
export function loadInTime(from: Modules, path: string, type: string, then: Own<(m: Module) => void>, fail: Own<(reason: JS) => void>, isMain = false): void {
  new Errand(from, path, type, then, fail, isMain ? OF_MAIN : 4).tryIt();
}

/** What `import()` has left to do while a load at once is under way, which does not take jobs */
let steps: Endings | null = null;
/** They go on at the end of it. */
const overtaken: Errand[] = [];

function afterSteps(count: int, todo: Own<() => void>): void {
  if (count === 0) todo();
  else if (steps === null) afterJobs(count, todo);
  else steps.push(() => afterSteps(count - 1, todo));
}

function takeSteps(rounds: number): void {
  for (let i = 0; i < rounds && steps !== null && steps.all.length > 0; i++) for (const step of steps.all.splice(0)) step();
}

export function withoutJobs(from: Modules, run: () => JSObject): JSObject {
  if (E.ahead.now !== null || !host.takesItsTime) return run();
  const before = steps;
  steps = new Endings();
  try {
    return run();
  } finally {
    takeSteps(Infinity);
    for (const it of overtaken.splice(0)) it.tryIt(), takeSteps(Infinity);
    if (from.behind.size > 0) for (const it of [...from.behind]) it.catchUp(true), takeSteps(Infinity);
    steps = before;
  }
}

/** For who turns the loop by hand */
export function leaveToJobs(): void {
  for (const step of steps?.all.splice(0) ?? []) inAJob(() => step());
  steps = null;
}

export function afterJobs(count: int, todo: Own<() => void>): void {
  if (count === 0) todo();
  else inAJob(() => afterJobs(count - 1, todo));
}

class Errand {
  private attempts = 0;
  private readonly left = new Set<JSPromise>();
  /** Of those that are left */
  private toBeRead = 0;
  /** It may be forgotten meanwhile. */
  private found: Module | null = null;
  private latest: Loading | null = null;
  /** How far from the start is what has been held back and has just come, or -1 */
  private cameAt: int = -1;
  private isInJobs = false;
  /** What `import()` has found at first */
  known: Module | null = null;
  wantsFile = false;
  sooner: int = 0;
  /** A load at once has taken it along. */
  wasHurried = false;
  /** By a load at once */
  private wasLeft = false;
  private readonly wasThere: boolean;
  private readonly isNew: boolean;

  constructor(
    private readonly from: Modules,
    readonly path: string,
    private readonly type: string,
    private readonly then: (m: Module) => void,
    private readonly fail: (reason: JS) => void,
    /** From the last file to the end */
    private readonly jobs: int,
  ) {
    this.wasThere = from.has(path);
    this.isNew = !this.wasThere && !from.throws.has(":" + path);
    from.underWay.push(path);
  }

  tryIt(): void {
    this.from.loading(() => this.tryHere());
  }

  private tryHere(): void {
    const m = attempt<Module | null>(
      () => this.load(),
      thrown => (this.hearLater(thrown), null),
    );
    if (m === null) return;
    this.attempts++;
    if (steps !== null) return afterSteps(Math.max(this.latest!.distance - 2, 0), () => this.from.loading(() => this.finish(m)));
    const distance = this.latest!.leftJobsAt;
    if (this.cameAt >= 0 && host.takesItsTime) afterJobs(this.cameAt + this.jobs - 3, () => this.finishNext(m));
    else if (distance === 0 && (this.wasThere || m.take === null || !host.hasJobs())) this.finish(m);
    else this.from.behind.add(this), afterJobs(distance + this.jobs, () => this.catchUp(false));
  }

  /** Early if a load at once has made all again that it has made */
  catchUp(isEarly: boolean): void {
    if ((!isEarly || this.latest!.isOvertaken) && this.from.behind.delete(this)) this.from.loading(() => this.finish(this.found!));
  }

  private finishNext(m: Module): void {
    this.from.waiting.delete(this);
    inAJob(() => this.from.loading(() => this.finish(m)));
  }

  private finish(m: Module): void {
    this.from.waiting.delete(this);
    this.latest!.keep();
    this.from.isOver(this.path);
    if (steps === null) E.pauseAsAfterJob();
    E.asJob(this.jobs === OF_MAIN, () => {
      attempt(
        () => m.forOutside(() => this.then(m)),
        thrown => this.fail(thrown),
      );
      host.hasLoaded(true);
    });
  }

  /** Null if it has to wait. */
  private load(): Module | null {
    this.from.expectOpen();
    this.latest?.keep();
    const loading = (this.latest = new Loading(steps === null, steps !== null, steps !== null && this.isNew));
    const isFirst = this.found === null, known = this.known;
    loading.wantsFile = this.wantsFile;
    loading.isInJob = this.cameAt >= 0 && loading.mayWait;
    const m = (this.found ??= known !== null ? this.from.taken(known, loading, false) : this.from.moduleAt(this.path, this.type, loading, false));
    if (steps !== null && isFirst && m !== null) return afterSteps(4, () => this.tryIt()), null;
    m?.forOutside(() => m!.load(loading));
    if (loading.isPaused) return afterSteps(4, () => this.tryIt()), null;
    if (m !== null && loading.waits.length === 0) return m;
    this.wait(loading);
    return null;
  }

  /** From a load at once that would have to wait */
  takeOver(loading: Loading, m: Module | null): void {
    this.latest = loading;
    this.found = m;
    this.wasLeft = true;
    this.wait(loading);
  }

  private wait(loading: Loading): void {
    const now = ++this.attempts;
    this.left.clear();
    this.isInJobs = false;
    this.from.waiting.add(this);
    for (const promise of loading.waits) this.left.add(promise);
    this.toBeRead = [...this.left].filter(promise => !(promise instanceof HeldBack)).length;
    if (this.toBeRead === 0 && this.found !== null) E.noteWhoHears(this.found, !loading.mayWait);
    for (const promise of this.left) {
      promise.whenSettled(
        () => (now === this.attempts && this.mayGoOnAfter(promise) ? this.goOnSoon(now) : undefined),
        reason => (now === this.attempts && this.left.has(promise) ? this.didNotGet(promise, reason) : undefined),
      );
    }
  }

  /** What is held back may wait for all else to be known. */
  private mayGoOnAfter(promise: JSPromise): boolean {
    if (!this.left.delete(promise)) return false;
    if (!(promise instanceof HeldBack)) this.toBeRead--;
    this.cameAt = promise instanceof HeldBack && !(promise.wasThere && this.found === null) ? this.jobsToHear(promise) : -1;
    return this.toBeRead === 0;
  }

  private jobsToHear(promise: HeldBack): int {
    if (this.found === null) return promise.isAskedFor ? 1 : 0;
    const jobs = E.jobsToHear(this.found, promise);
    return jobs >= 0 ? jobs : (this.latest!.distances.get(promise) ?? 0);
  }

  private goOnSoon(now: number): void {
    if (this.cameAt < 0 || !host.takesItsTime) return this.tryIt();
    if (this.found === null) this.known = this.from.modules.get(keyOfModule(this.path, this.type)) ?? null;
    this.isInJobs = true;
    inAJob(() => (now === this.attempts ? this.tryIt() : undefined));
  }

  get hasAllItWaitsFor(): boolean {
    return [...this.left].every(promise => promise.state !== E.State.Pending);
  }

  /** A load at once cannot get ahead of it. */
  needsJobsFor(m: Module | null): boolean {
    return this.wasLeft && this.isInJobs && this.found === m && m?.status === Status.New;
  }

  private didNotGet(promise: JSPromise, reason: JS): void {
    if (!(promise instanceof HeldBack)) return this.giveUp(reason);
    if (this.found === null) inAJob(() => this.from.failsToImport(this.path, this.type, reason));
    this.giveUp(reason, this.jobsToFail(promise));
  }

  private jobsToFail(promise: JSPromise): int {
    const distance = this.latest!.distances.get(promise) ?? 0;
    return !host.takesItsTime ? 0 : distance === 0 ? 3 - this.sooner : 8 + 2 * distance - this.sooner;
  }

  gotEarly(promise: JSPromise, isLate: boolean): void {
    const now = this.attempts;
    if (!this.mayGoOnAfter(promise)) return;
    this.wasHurried = promise instanceof HeldBack;
    if (isLate && steps !== null) this.goOn();
    else afterSteps(1, () => (now === this.attempts ? this.tryIt() : undefined));
  }

  private hearLater(reason: JS): void {
    const it = this.from.throwOf(reason);
    if (it === null) return this.giveUp(reason);
    const wasNew = it.isNew;
    it.isNew = false;
    it.jobs = 8 + 2 * this.latest!.failedAt;
    if (!wasNew || steps !== null || !host.takesItsTime || !host.hasJobs()) return this.giveUp(reason);
    it.jobs--;
    const now = ++this.attempts;
    this.found?.pardon();
    it.isKept = false;
    it.isUnheard = true;
    it.unaware = this;
    inAJob(() => {
      it.isKept = true;
      it.isUnheard = false;
      it.unaware = null;
      if (now === this.attempts) this.giveUp(reason);
    });
  }

  goOn(): void {
    this.attempts++;
    overtaken.push(this);
  }

  private giveUp(reason: JS, jobs: int = 0): void {
    this.attempts++;
    this.from.waiting.delete(this);
    this.latest?.keep();
    this.from.isOver(this.path);
    this.from.modules.get(keyOfModule(this.path, this.type))?.strand(reason);
    afterJobs(jobs, () => this.fail(reason));
    host.hasLoaded(false);
  }
}

/** From outside of the module */
export function overrideExport(it: Import, value: JS): void {
  assign(it, value);
}

function assign(it: Import, value: JS): void {
  if (!E.sameValue(it.vars[it.index], value)) {
    E.variableChanges(it.vars, it.index);
    if (it.vars[it.index] !== undefined) E.noteChanged(it.vars, it.index);
    E.exportChanges(it);
  }
  it.vars[it.index] = value;
}

const AMBIGUOUS = new Import(E.NO_SLOTS, 0, "");
let nextAsyncOrder = 1;

export function eachDeclaredExport(s: Node, visit: (exported: string, name: string) => void): void {
  const d = E.unwrapExport(s);
  if (isTypeOnly(s)) return;
  if (s.kind === K.ExportDefault) visit("default", d === s ? "*default*" : E.declaredName(d.a!));
  else if (s.kind === K.ExportDecl) for (const name of d.kind === K.Var ? E.namesIn(d) : [d.kind >= K.TypeAlias ? d.str : d.a!.str]) visit(name, name);
}

/** How many modules have run ahead of time, and how many may */
export const head = { counts: false, done: 0 as int, limit: 0 as int };

class Reading extends E.Change {
  private readonly value: JS;

  constructor(
    private readonly unread: Gc<Set<string>>,
    private readonly cell: Import,
  ) {
    super();
    this.value = cell.vars[cell.index];
  }

  redo(): void {
    if (this.unread.delete(this.cell.name)) assign(this.cell, this.value);
  }

  undo(): void {
    this.unread.add(this.cell.name);
    assign(this.cell, undefined);
  }
}

export class Module implements Alone {
  status: Status = Status.New;
  private readonly requested: Request[] = [];
  readonly locals = new Map<string, Import>();
  /** Found by who names them */
  unlisted: string[] = [];
  private readonly indirect = new Map<string, Reexport>();
  private readonly stars: Module[] = [];
  private readonly resolved = new Map<string, Import | null>();
  /** The ordinary one, and the deferred one. */
  private readonly namespaces: (Import | null)[] = [null, null];
  private f: E.FuncInfo | null = null;
  private co: E.Resumable | null = null;
  private failure: JS | Empty = EMPTY;
  private index = 0;
  private ancestor = 0;
  private root: Module = this;
  private asyncOrder = 0;
  private waitingFor = 0;
  private readonly parents: Module[] = [];
  private promise: JSPromise | null = null;
  private hasRun = false;

  registry: Modules = host.modules;
  isDough = false;
  /** Of `node:vm` */
  isMadeByScript = false;
  /** 1: JavaScript imports it. 2: Dough does. */
  wantedBy: u8 = 0;
  /** What it imports, if that is not looked for. */
  readonly supplied = new Map<string, Module>();
  /** What is called in the place of the code. */
  private steps: JS = undefined;
  /** Exports that getters of `source` give when they are asked for */
  private readonly unread: Gc<Set<string>> = new Set<string>();
  private source: JS = undefined;
  /** It exports whatever `liveSource` has. */
  isLive = false;
  /** By the evaluation of what imports it */
  wasReached = false;
  liveSource: JSObject | null = null;
  private readonly liveExports = new Map<string, Import>();
  private passedOn: Import | null = null;
  /** Why it could not be loaded or linked for who asked from outside of modules */
  private refusal: JS | Empty = EMPTY;
  /** Why an `import()` of its name has failed. Those to come fail too. */
  lateFailure: JS | Empty = EMPTY;
  private readonly unresolved = new Map<Node, JS>();

  constructor(readonly path: string) {}

  liveExport(name: string, isDirect: boolean): Import {
    const key = (isDirect ? "+" : "-") + name;
    let i = this.liveExports.get(key);
    if (i === undefined) this.liveExports.set(key, (i = new E.LiveImport(this, E.keyOfString(name), name, isDirect)));
    return i;
  }

  /** For a name that is listed nowhere */
  private throughLiveStar(name: string, seen: Set<string>): Import | null {
    const key = this.path + "\0" + name, through = this.indirect.get(name);
    if (this.locals.has(name) || seen.has(key)) return null;
    stackGuard();
    seen.add(key);
    if (through !== undefined) return through.name === null ? null : through.from.throughLiveStar(through.name, seen);
    if (name === "default") return null;
    for (const star of this.stars) {
      const i = star.isLive ? star.liveExport(name, false) : star.throughLiveStar(name, seen);
      if (i !== null) return i;
    }
    return null;
  }

  namespaceToPassOn(): Import {
    return (this.passedOn ??= new Import(fixed<JS>(1, this.cellOfNamespace(false).vars[0]), 0, "*"));
  }

  /** It has code. */
  isCyclic(): boolean {
    return this.f !== null;
  }

  hasThrown(): boolean {
    return this.failure !== EMPTY;
  }

  get isStranded(): boolean {
    return this.refusal !== EMPTY || this.lateFailure !== EMPTY || this.unresolved.size > 0;
  }

  get whyNotImported(): JS | Empty {
    return this.lateFailure !== EMPTY ? this.lateFailure : this.failure;
  }

  strand(reason: JS): void {
    if (this.status === Status.New) this.refusal = reason;
  }

  pardon(): void {
    this.refusal = EMPTY;
  }

  /** What has failed once fails again. */
  forOutside(step: () => void): void {
    const refusal = this.refusal;
    if (refusal !== EMPTY && this.status === Status.New) throw refusal;
    attempt(step, thrown => {
      this.strand(thrown);
      throw thrown;
    });
  }

  /** In their order, as far as they are known */
  pathsRequested(): (string | null)[] {
    return this.requests().map(s => this.places.get(s) ?? this.sources.get(s)?.path ?? null);
  }

  hears: E.Hearing | null = null;

  get hasLoaded(): boolean {
    return this.loaded || this.f === null;
  }

  awaitedRequests(): JSPromise[] {
    const all: JSPromise[] = [];
    for (const [s, path] of this.places) {
      const it = this.sources.has(s) ? undefined : this.registry.awaited.get(keyOfModule(path, typeOfRequest(s)));
      if (it !== undefined) all.push(it);
    }
    return all;
  }

  modulesImported(): Module[] {
    return [...this.sources.values()];
  }

  /** The place in the order of asynchronous modules, if it is its own `await` that it waits at. Else 0. */
  orderOfAwaiting(): int {
    return this.status === Status.EvaluatingAsync && this.hasAwait() && this.waitingFor === 0 ? this.asyncOrder : 0;
  }

  isUnread(name: string): boolean {
    return this.unread.has(name);
  }

  /** It has been given another value. */
  needsNoReading(name: string): void {
    this.unread.delete(name);
  }

  readAgain(name: string): void {
    const local = this.locals.get(name);
    if (local !== undefined && this.source !== undefined) overrideExport(local, E.getV(this.source, E.keyOfString(name)));
  }

  readLater(source: JSObject, names: string[]): void {
    this.source = source;
    for (const name of names) this.unread.add(name);
    noteAsPartlyRead(this);
    if (readsAtOnce) readAllExports();
  }

  readAll(): void {
    for (const name of [...this.unread]) attempt(() => this.read(name), () => void this.unread.delete(name));
  }

  read(name: string): void {
    const local = this.locals.get(name);
    if (local === undefined || !this.unread.delete(name)) return;
    if (E.ahead.now !== null) E.reads(this.source, E.keyOfString(name));
    local.vars[local.index] = E.attempt<JS>(
      () => E.getV(this.source, E.keyOfString(name)),
      thrown => {
        this.unread.add(name);
        throw thrown;
      },
    );
    if (E.ahead.now !== null) E.hasChanged(new Reading(this.unread, local));
  }

  /** Both are just values. Those of `latest` take the place of its own. */
  catchUp(latest: Module): void {
    const before = new Map<string, Import>(this.locals);
    this.unlisted = [...latest.unlisted];
    this.locals.clear();
    this.resolved.clear();
    this.unread.clear();
    for (const name of latest.unread) this.unread.add(name);
    this.source ??= latest.source;
    for (const [name, i] of latest.locals) {
      const own = before.get(name) ?? new Supplied(i.vars, i.index, name, this);
      assign(own, i.vars[i.index]);
      this.locals.set(name, own);
    }
    for (const [name, i] of before) if (!this.locals.has(name)) E.exportChanges(i);
    for (const cell of this.namespaces) {
      const exports = cell === null ? null : (cell.vars[0] as Namespace).exports;
      exports?.clear();
      for (const name of [...this.locals.keys()].sort()) exports?.set(E.keyOfString(name), this.locals.get(name)!);
    }
  }

  /** A module whose exports are just values. */
  static of(path: string, names: string[], values: JS[]): Module {
    const m = new Module(path);
    const vars = fixed<JS>(names.length, undefined);
    for (let i = 0; i < names.length; i++) {
      vars[i] = values[i];
      m.locals.set(names[i], new Supplied(vars, i, names[i], m));
    }
    m.status = Status.Evaluated;
    return m;
  }

  static synthetic(path: string, names: string[], steps: JS): Module {
    const m = Module.of(path, names, names.map<JS>(() => undefined));
    m.status = Status.Linked;
    m.steps = steps;
    return m;
  }

  static parse(source: E.Source, file: string | null = null, outer: Scope = realm.globalScope): Module {
    const origin = new E.Origin(source, Syntax.Module);
    const f = E.parsed(() => E.analyze(parse(origin.text), E.Role.Module, origin, null), origin.source, file);
    return Module.from(file === "" ? E.findAlias(f) : f, outer);
  }

  /** `f` has been analyzed inside `outer`. */
  static from(f: E.FuncInfo, outer: Scope): Module {
    const m = new Module(f.origin.source.path);
    m.f = f;
    m.scope = outer;
    return m;
  }

  /** It has not been linked yet. */
  become(other: Module): void {
    this.f = other.f;
    this.scope = other.scope;
    this.requested.length = this.stars.length = 0;
    this.sources.clear();
    this.locals.clear();
    this.indirect.clear();
    this.resolved.clear();
    this.supplied.clear();
    for (const [name, m] of other.supplied) this.supplied.set(name, m);
    this.loaded = this.knowsRequests = false;
    this.status = Status.New;
    this.co = null;
  }

  /** The specifiers. */
  requests(): Node[] {
    return this.f === null
      ? []
      : this.f.node.list.filter(s => (s.kind === K.Import || s.kind === K.ExportAll || s.has(F.From)) && !this.isElided(s));
  }

  /** As `node:vm` calls it. */
  statusName(): string {
    return this.failure !== EMPTY ? "errored" : ["unlinked", "linking", "linked", "evaluating", "evaluating", "evaluated"][this.status];
  }

  /** It has been cut short. */
  blame(reason: JS): void {
    if (this.failure !== EMPTY) this.failure = reason;
  }

  error(): JS {
    const failure = this.failure;
    return failure === EMPTY ? undefined : failure;
  }

  /** Where to find what has to be waited for */
  private readonly places = new Map<Node, string>();

  private request(s: Node, loading: Loading | null): Module | null {
    const type = typeOfRequest(s);
    const supplied = this.supplied.get(s.str) ?? this.supplied.get(s.str + "\0" + type);
    if (supplied !== undefined) return supplied;
    for (const p of s.a?.list ?? s.list2)
      if (p.a!.str !== "type" && !E.conventions.ignoresAttributes) E.throwSyntax("Unsupported import attribute");
    const path = this.places.get(s) ?? this.resolve(s);
    if (type !== "") typesInUse.add(type);
    if (host.notesRequests) this.places.set(s, path);
    const m = this.registry.moduleAt(path, type, loading, true);
    if (m === null) this.places.set(s, path);
    return m;
  }

  private resolve(s: Node): string {
    if (this.unresolved.has(s)) throw this.unresolved.get(s);
    return attempt<string>(
      () => host.resolve(s.str, this.f!.origin.source.base, false, this.path),
      thrown => {
        this.unresolved.set(s, thrown);
        throw thrown;
      },
    );
  }

  /** Whether all are there */
  private requestAll(loading: Loading): void {
    const all = this.requests();
    const throws: JS[] = [];
    const goOn = (thrown: JS): null => (throws.push(thrown), null);
    const mayAsk = (): boolean => throws.length === 0 || this.registry.wasThrown(throws[throws.length - 1]);
    const ask = (s: Node): Module | null => (mayAsk() ? attempt<Module | null>(() => this.request(s, loading), goOn) : null);
    const found = all.map(s => (this.sources.has(s) ? this.registry.taken(this.sources.get(s)!, loading, true) : ask(s)));
    this.sources.clear();
    for (const [i, m] of found.entries()) if (m !== null) this.sources.set(all[i], m);
    if (throws.length > 0) throw throws[0];
  }

  importsAny(paths: Set<string>): boolean {
    return this.requested.some(r => paths.has(r.m.path));
  }

  private isElided(s: Node): boolean {
    if (s.has(F.TypeOnly)) return true;
    const f = this.f!;
    if (!f.origin.isTypeScript() || s.kind !== K.Import || s.list.length === 0) return false;
    const isPassedOn = (name: string): boolean =>
      f.node.list.some(e => e.kind === K.ExportNamed && !e.has(F.From | F.TypeOnly) && e.list.some(x => x.str === name));
    return s.list.every(spec => spec.has(F.TypeOnly) || (!E.isImportUsed(f, spec) && !isPassedOn(spec.raw)));
  }

  private readonly sources = new Map<Node, Module>();
  private loaded = false;
  /** For one that has the exports of something else, which may have to run first */
  take: (() => Module) | null = null;
  madeBy: Loading | null = null;
  private knowsRequests = false;
  /** It is being loaded or linked, or that has gone well. */
  private isGoingWell = false;

  get isExpected(): boolean {
    return this.isGoingWell && this.status === Status.New && !this.isStranded;
  }

  /** With all that it imports, the nearest first. */
  load(given: Loading | null = null): void {
    const goesOver = this.registry.behind.size > 0 && steps !== null && given !== null;
    const isDone = (m: Module): boolean => m.loaded && !(goesOver && m.status === Status.New);
    if (isDone(this) || this.f === null) return;
    stackGuard();
    const loading = given ?? new Loading(false);
    const all: Module[] = [this], importers: int[] = [-1], throws: JS[] = [];
    const seen = new Set<Module>(all);
    const fail = (i: int, thrown: JS): void => {
      const isFirst = throws.push(thrown) === 1;
      for (let at = i; at >= 0; at = importers[at]) (all[at].isGoingWell = false), (loading.failedAt += isFirst ? 1 : 0);
    };
    const lose = (m: Module, thrown: JS): void => all.forEach((each, i) => void (each.letGo(m) && fail(i, thrown)));
    if (loading.isByRequire) Module.loadByJobs(loading, all, importers, m => !isDone(m) && m.f !== null, fail, lose);
    for (let i = 0, asNear = 1; i < all.length && !loading.isByRequire; i++) {
      const m = all[i], f = isDone(m) ? null : m.f;
      if (f !== null) attempt(() => m.begin(loading), thrown => fail(i, thrown));
      if (throws.length > 0 && (E.ending.isOn || (loading.mayWait && !m.registry.wasThrown(throws[throws.length - 1])))) break;
      if (f !== null) for (const next of m.sources.values()) if (seen.size < seen.add(next).size) all.push(next), importers.push(i);
      if (i + 1 === asNear) loading.goFurther(lose), (asNear = all.length);
      if (loading.isPaused && throws.length === 0) return;
    }
    if (throws.length > 0) this.registry.keepThrows();
    if (throws.length > 0) throw throws[0];
    if (loading.waits.length === 0) for (const m of all) m.isLoaded();
    else if (given === null) E.throwType("'" + this.path + "' cannot be loaded now");
  }

  /** Each file goes on by one stage in a job of its own, and also when it is asked for again. */
  private static loadByJobs(loading: Loading, all: Module[], importers: int[], asks: (m: Module) => boolean, fail: (i: int, thrown: JS) => void, lose: (m: Module, thrown: JS) => void): void {
    const places = new Map<Module, int>([[all[0], 0]]), stages: Stage[] = [Stage.Recorded], walks: int[] = [0], jobs: int[] = [Stage.Recorded];
    let walk = 0;
    const reach = (i: int, stage: Stage): void => {
      const m = all[i];
      if (stages[i] === Stage.Fetched) loading.makeIfDue(m, lose);
      if (stage === Stage.Recorded && m.madeBy === loading) m.madeBy = null;
      stages[i] = stage === Stage.Recorded && !asks(m) ? Stage.Settled : stage;
      if (stages[i] !== Stage.Settled) jobs.push(8 * i + stage);
    };
    const walkFrom = (start: int): void => {
      const left: int[] = [start], walked: int[] = [];
      let isSettled = true;
      for (walk++; left.length > 0; ) {
        const i = left.pop()!, m = all[i], names = new Set<string>();
        if (walks[i] === walk) continue;
        if (walks[i] === 0) attempt(() => m.begin(loading), thrown => fail(i, thrown));
        walks[i] = walk;
        walked.push(i);
        for (const [s, next] of [...m.sources]) {
          const known = places.get(next), at = known ?? all.length;
          if (known === undefined) places.set(next, at), all.push(next), importers.push(i), stages.push(Stage.Unrequested), walks.push(0);
          if (stages[at] === Stage.Settled || names.size === names.add(s.str + "\0" + at).size) continue;
          const isEarly = stages[at] < Stage.Fetched;
          if (isEarly) isSettled = false;
          if (stages[at] < Stage.Recorded) reach(at, isEarly ? stages[at] + 1 : Stage.Recorded);
          if (stages[at] === Stage.Recorded) left.push(at);
        }
      }
      if (isSettled) for (const i of walked) stages[i] = Stage.Settled;
    };
    for (let round = 0; jobs.length > 0 && !E.ending.isOn; round++) {
      if (round % 4 === 2) loading.letOthersCatchUp();
      for (const job of jobs.splice(0)) {
        if (stages[job >> 3] !== (job & 7)) continue;
        if ((job & 7) === Stage.Recorded) walkFrom(job >> 3);
        else reach(job >> 3, (job & 7) + 1);
      }
      loading.hear(lose);
      if (round % 4 === 2) loading.distance++, (loading.hasNews = false);
    }
    loading.goFurther(lose);
  }

  private begin(loading: Loading): void {
    this.isGoingWell = true;
    if (this.knowsRequests) this.sources.forEach(m => void this.registry.taken(m, loading, true));
    else this.requestAll(loading);
  }

  private isLoaded(): void {
    this.loaded = true;
    if (this.knowsRequests || this.f === null) return;
    for (const [s, m] of this.sources) this.requested.push(new Request(m, s.kind === K.Import && s.raw === "defer"));
    for (const m of this.sources.values()) m.wantedBy |= this.isDough ? 2 : 1;
    this.knowsRequests = true;
    this.findExports(this.f);
  }

  /** Whether it has imported what could not be made */
  private letGo(m: Module): boolean {
    const lost = [...this.sources].filter(([, each]) => each === m);
    for (const [s] of lost) this.sources.delete(s);
    return lost.length > 0;
  }

  make(): void {
    if (this.take !== null) this.catchUp(this.take());
  }

  private scope: Scope | null = null;

  private findExports(f: E.FuncInfo): void {
    const laid = f.scope.layOut(), info = laid === this.scope!.info ? null : laid;
    const scope = info === null ? this.scope! : new Scope(this.scope, info, info.names.length);
    for (let i = 0; info !== null && i < scope.vars.length; i++) scope.vars[i] = info.initial[i];
    if (info !== null && info.made < 2) E.tally(info);
    if (info !== null) info.isExported = true;
    this.scope = scope;
    const imported = new Map<string, Reexport>();
    for (const [s, m] of this.sources) if (s.kind === K.Import) for (const spec of s.list) imported.set(spec.raw, Reexport.of(m, s, spec));
    const local = (exported: string, name: string): void => {
      const through = imported.get(name);
      const v = f.scope.vars.get(name);
      if (through !== undefined) this.indirect.set(exported, through);
      if (through !== undefined || v === undefined) return;
      const i = new Import(scope.vars, v.index, name);
      if (E.imaging.isOn) E.showVariable(scope.vars, v.index);
      i.members = v.members;
      i.variable = v;
      i.from = f.origin.source;
      i.scope = scope;
      (v.writes = 2), v.tell(true, false); // See overrideExport.
      this.locals.set(exported, i);
    };
    for (const s of f.node.list) {
      const from = this.sources.get(s);
      if (isTypeOnly(s)) continue;
      if (s.kind === K.ExportAll && s.has(F.Shorthand)) this.indirect.set(s.raw, new Reexport(from!, null, false, s.str));
      else if (s.kind === K.ExportAll) this.stars.push(from!);
      else eachDeclaredExport(s, local);
      if (s.kind !== K.ExportNamed) continue;
      for (const spec of s.list) {
        if (spec.has(F.TypeOnly)) continue;
        if (from === undefined) local(spec.raw, spec.str);
        else this.indirect.set(spec.raw, new Reexport(from, spec.str, false, s.str));
      }
    }
  }

  resolveExport(name: string, seen: Set<string>): Import | null {
    const local = this.locals.get(name);
    if (local !== undefined) return local;
    const through = this.indirect.get(name);
    if (through === undefined && (this.stars.length === 0 || name === "default")) return null;
    stackGuard();
    const key = this.path + "\0" + name;
    if (seen.has(key)) return null;
    seen.add(key);
    let found = through?.resolve(seen) ?? null;
    if (found !== null || (through !== undefined && !this.fallsBackToStars()) || name === "default") return found;
    for (const star of this.stars) {
      const listed = star.resolveExport(name, seen);
      if (listed === null) continue;
      if (listed === AMBIGUOUS) return listed;
      const i = star.isLive ? star.liveExport(name, false) : listed;
      if (found !== null && (found instanceof E.LiveImport || i instanceof E.LiveImport)) continue;
      if (found !== null && (found.vars !== i.vars || found.index !== i.index)) return AMBIGUOUS;
      found = i;
    }
    return found;
  }

  nameOfDefault(): string | undefined {
    return this.lookUp("default")?.name;
  }

  private fallsBackToStars(): boolean {
    return this.f !== null && this.f.origin.isRelaxed() && !this.f.origin.source.isCompiled;
  }

  private checkReexports(): void {
    for (const [name, through] of [...this.indirect]) {
      const i = this.lookUp(name);
      if (i === null && (name === "default" || through.name === "default")) E.throwSyntax("export default cannot be used with export *");
      if (i === null) E.throwSyntax("export '" + name + "' not found in '" + through.specifier + "'");
      if (i === AMBIGUOUS) E.throwSyntax("Cannot export '" + name + "' multiple times in '" + through.specifier + "'");
    }
  }

  lookUp(name: string): Import | null {
    let i = this.resolved.get(name);
    if (i === undefined) this.resolved.set(name, (i = this.resolveExport(name, new Set<string>()) ?? this.throughLiveStar(name, new Set<string>())));
    return i;
  }

  private exportedNames(into: Set<string>, seen: Set<Module>): void {
    if (seen.has(this)) return;
    stackGuard();
    seen.add(this);
    for (const name of [...this.locals.keys(), ...this.indirect.keys()]) if (seen.size === 1 || (name !== "default" && !this.unlisted.includes(name))) into.add(name);
    for (const star of this.stars) star.exportedNames(into, seen);
  }

  cellOfNamespace(isDeferred: boolean): Import {
    const known = this.namespaces[isDeferred ? 1 : 0];
    if (known !== null) return known;
    const names = new Set<string>();
    if (!this.isLive) this.exportedNames(names, new Set<Module>());
    if (isDeferred) names.delete("then");
    const made = this.isLive ? new E.LiveNamespace("Module", this) : isDeferred ? new DeferredNamespace(this) : new Namespace("Module", this);
    const cell = new E.Unchanging(fixed<JS>(1, made), 0, "*");
    this.namespaces[isDeferred ? 1 : 0] = cell;
    for (const name of [...names].sort()) {
      const i = this.lookUp(name);
      if (i !== null && i !== AMBIGUOUS) made.exports.set(E.keyOfString(name), i);
    }
    return cell;
  }

  getNamespace(): Namespace {
    return this.cellOfNamespace(false).vars[0] as Namespace;
  }

  /** If `require()` is the first to ask, it is left open. */
  getNamespaceAtOnce(): Namespace {
    const isNew = this.namespaces[0] === null, made = this.getNamespace();
    if (isNew) made.flags |= O.Extensible;
    return made;
  }

  link(): void {
    if (this.status !== Status.New) return;
    const linked: Module[] = [];
    const isUndone = (m: Module): boolean => m.status === Status.Linked && m.requested.some(r => r.m.status === Status.New);
    attempt(
      () => this.linkWith(linked),
      thrown => {
        for (let m = linked.find(isUndone); m !== undefined; m = linked.find(isUndone)) m.status = Status.New;
        throw thrown;
      },
    );
  }

  private linkWith(linked: Module[]): void {
    if (this.status !== Status.New) return;
    host.beforeLinking();
    this.load();
    const f = this.f;
    if (f === null) return;
    stackGuard();
    this.status = Status.Linking;
    attempt(
      () => {
        for (const r of this.requested) r.m.linkWith(linked);
        this.bindImports(f);
      },
      thrown => {
        this.status = Status.New;
        this.isGoingWell = false;
        throw thrown;
      },
    );
    this.status = Status.Linked;
    linked.push(this);
  }

  private bindImports(f: E.FuncInfo): void {
    this.checkReexports();
    const scope = this.scope!;
    f.code.imports.length = 0;
    for (const s of f.scope.allCaptured ? f.node.list : []) {
      for (const spec of s.kind === K.Import ? s.list : []) {
        const slot = scope.info.names.indexOf(atom(spec.raw));
        if (slot >= 0) scope.vars[slot] = new Dropped(fixed<JS>(1, E.TDZ), 0, spec.raw);
      }
    }
    for (const [s, from] of this.sources) {
      if (s.kind !== K.Import) continue;
      if (s.raw === "source") from.hasNoSource();
      for (const spec of s.list) {
        const v = f.scope.vars.get(spec.raw);
        if (v === undefined || (f.origin.isTypeScript() && !E.isImportUsed(f, spec))) continue;
        const wanted = Reexport.of(from, s, spec);
        const i = withValue(s.str === "bun" && f.origin.isTranspiled() ? wanted.partOfBun() : wanted.mustResolve());
        if (E.ahead.now !== null && from.f === null) E.usesImport(i);
        v.members = i.members;
        if (spec.has(F.Star) && s.raw === "" && from.f !== null && !from.isLive) v.module = from;
        f.origin.source.folds ||= i.members !== null || v.module !== null;
        v.index = f.code.imports.push(i) - 1;
        if (spec.raw !== i.name) f.origin.source.callImport(v.index, spec.raw);
        const slot = f.scope.allCaptured ? scope.info.names.indexOf(atom(spec.raw)) : -1;
        if (slot >= 0) scope.vars[slot] = i;
      }
    }
    f.code.isStrict = true;
    const pending = f.code.pending;
    if (pending !== null) E.compile(f.code, pending);
    const co = E.newResumable(new E.Closure(realm.functionShape, f.code, scope), undefined, f.code.registers);
    co.resume(Mode.Next, undefined);
    this.co = co;
  }

  hasNoSource(): never {
    E.throwSyntax("'" + this.path + "' cannot be imported as a source");
  }

  hasAwait(): boolean {
    return this.f !== null && this.f.origin.text.hasAwait;
  }

  /** See `Source.hasResult`. If it waits, a promise. */
  result: JS = undefined;

  private executeAsync(): void {
    const done = E.newPromise();
    done.whenSettled(
      () => this.fulfilled(),
      reason => this.rejected(reason),
    );
    this.co!.owner = this.result = done;
    this.goOn(done, Mode.Next, undefined);
  }

  /** It does not take a job to wait for a promise that has settled. */
  private runThrough(done: JSPromise, mode: Mode, value: JS, endings: Endings): void {
    const co = this.co!;
    let threw = false;
    const result = attempt(
      () => co.resume(mode, value),
      thrown => ((threw = true), thrown),
    );
    const awaited = !threw && co.how === E.Suspension.Await && result instanceof JSPromise ? result : null;
    if (awaited === null || awaited.state === E.State.Pending || !awaited.isPristine()) return co.stoppedWith(result, threw);
    awaited.handled = true;
    endings.push(() => this.goOn(done, awaited.state === E.State.Rejected ? Mode.Throw : Mode.Next, awaited.value));
  }

  private goOn(done: JSPromise, mode: Mode, value: JS): void {
    const endings = ranThrough;
    attempt(
      () => this.registry.evaluating(() => (endings === null ? this.co!.drive(mode, value, false) : this.runThrough(done, mode, value, endings))),
      thrown => done.reject(thrown),
    );
    if (done.state === E.State.Rejected) ranThrough?.push(() => this.rejected(done.value));
    else if (done.state !== E.State.Pending) ranThrough?.push(() => this.fulfilled());
  }

  private execute(): void {
    if (this.hasRun) return;
    const counts = head.counts;
    this.hasRun = true;
    head.counts = false;
    if (this.co === null) E.call0(this.steps, undefined);
    else this.registry.evaluating(() => void (this.result = this.co!.resume(Mode.Next, undefined)));
    head.counts = counts;
    if (counts) head.done++;
    if (this.f !== null) E.expectEnd(this.f.code, true);
  }

  /** It has run to its end. */
  hasFailed(): boolean {
    return this.failure !== EMPTY;
  }

  hasSucceeded(): boolean {
    return this.status === Status.Evaluated && this.failure === EMPTY;
  }

  /** Nothing more is going to happen to it. */
  isSettled(): boolean {
    return this.status === Status.Evaluated || this.status === Status.New;
  }

  /** It is among the callers. */
  isRunning(): boolean {
    return this.status === Status.Evaluating;
  }

  /** Once it goes on, it is after a wait. */
  isAsync(): boolean {
    return this.asyncOrder !== 0 || this.hasAwait();
  }

  private gatherReady(into: Module[]): void {
    stackGuard();
    for (const m of this.parents) {
      if (into.includes(m) || m.root.failure !== EMPTY || --m.waitingFor > 0) continue;
      into.push(m);
      if (!m.hasAwait()) m.gatherReady(into);
    }
  }

  private finished(): void {
    if (this.scope?.info.isExported === true) this.scope!.info.isOver = true;
    this.status = Status.Evaluated;
    this.asyncOrder = 0;
    this.promise?.resolve(undefined);
  }

  private fulfilled(): void {
    if (this.status === Status.Evaluated) return;
    this.finished();
    const ready: Module[] = [];
    this.gatherReady(ready);
    ready.sort((a, b) => a.asyncOrder - b.asyncOrder);
    for (const m of ready) {
      if (m.status === Status.Evaluated) continue;
      if (m.hasAwait()) {
        m.executeAsync();
        continue;
      }
      attempt(
        () => {
          m.execute();
          m.finished();
        },
        thrown => m.rejected(thrown),
      );
    }
  }

  private rejected(reason: JS): void {
    if (this.status === Status.Evaluated) return;
    this.failure = reason;
    this.status = Status.Evaluated;
    this.asyncOrder = 0;
    this.promise?.reject(reason);
    for (const m of this.parents.slice()) m.rejected(reason);
  }

  /** Null if it takes looking at the namespace. */
  exported(name: string): Import | null {
    const i = this.lookUp(name);
    return i === AMBIGUOUS || i instanceof E.LiveImport ? null : i;
  }

  isDone(): boolean {
    return this.status === Status.Evaluated && this.root.status === Status.Evaluated;
  }

  /** What cannot be put off. */
  gatherAsync(into: Set<Module>, seen: Set<Module>): void {
    if (seen.has(this) || this.status === Status.Evaluating || this.isDone()) return;
    stackGuard();
    seen.add(this);
    if (this.hasAwait()) into.add(this);
    else for (const r of this.requested) r.m.gatherAsync(into, seen);
  }

  private canRunAtOnce(seen: Set<Module>): boolean {
    if (seen.has(this) || this.isDone()) return true;
    stackGuard();
    seen.add(this);
    return this.status === Status.Linked && !this.hasAwait() && this.requested.every(r => r.m.canRunAtOnce(seen));
  }

  evaluateNow(): void {
    if (this.status !== Status.Evaluated && !this.canRunAtOnce(new Set<Module>()))
      E.throwType("'" + this.path + "' cannot be evaluated now");
    const promise = this.evaluate();
    promise.handled = true;
    if (promise.state === E.State.Rejected) throw promise.value;
  }

  /** `InnerModuleEvaluation` */
  private evaluateInner(active: Module[], index: int): int {
    this.wasReached = true;
    const failure = this.failure;
    if (failure !== EMPTY) throw failure;
    if (head.counts && this.status >= Status.Evaluating) host.reached(this.path);
    if (this.status >= Status.Evaluating) return index;
    stackGuard();
    this.status = Status.Evaluating;
    this.index = this.ancestor = index;
    let next = index + 1;
    active.push(this);
    const first = new Set<Module>();
    for (const r of this.requested) {
      if (r.isDeferred) r.m.gatherAsync(first, new Set<Module>());
      else first.add(r.m);
    }
    for (const m of first) {
      next = m.evaluateInner(active, next);
      let needed = m;
      if (m.status === Status.Evaluating) {
        this.ancestor = Math.min(this.ancestor, m.ancestor);
      } else {
        needed = m.root;
        const earlier = needed.failure;
        if (earlier !== EMPTY) throw earlier;
      }
      if (needed.asyncOrder === 0 || m === importer || importer?.holdsUp(needed, new Set<Module>()) === true || needed.waitsFor(wanted)) continue;
      this.waitingFor++;
      needed.parents.push(this);
    }
    if (head.counts && head.done === head.limit) throw undefined;
    if (this.waitingFor > 0 || this.hasAwait()) {
      if (E.ahead.now !== null) E.refuse("it waits");
      this.asyncOrder = nextAsyncOrder++;
      if (this.waitingFor === 0) this.executeAsync();
    } else {
      this.execute();
    }
    if (this.ancestor !== this.index) return next;
    for (;;) {
      const m = active.pop()!;
      m.status = m.asyncOrder === 0 ? Status.Evaluated : Status.EvaluatingAsync;
      m.root = this;
      if (m === this) return next;
    }
  }

  /** Only so many modules run. Those that are left are as if nothing had begun. */
  evaluateUpTo(count: int): void {
    const active: Module[] = [];
    head.limit = count;
    head.counts = true;
    attempt(
      () => void this.evaluateInner(active, 0),
      thrown => {
        head.counts = false;
        if (head.done < count) throw thrown;
        for (const m of active) m.status = Status.Linked;
      },
    );
    head.counts = false;
  }

  /** Of all that it imports, too */
  scopes(seen: Set<Module>): JS[] {
    if (seen.has(this)) return [];
    stackGuard();
    seen.add(this);
    return [this.scope, ...this.requested.flatMap(r => r.m.scopes(seen))];
  }

  private holdsUp(other: Module, seen: Set<Module>): boolean {
    if (seen.has(this)) return false;
    stackGuard();
    seen.add(this);
    return this.parents.some(m => m === other || m.holdsUp(other, seen));
  }

  /** What could have waited and has not is done without a job. */
  evaluateWithoutJobs(): JSPromise {
    const before = ranThrough;
    const endings = (ranThrough = new Endings());
    try {
      const promise = this.evaluate();
      for (let i = 0; i < endings.all.length; i++) endings.all[i]();
      return promise;
    } finally {
      ranThrough = before;
    }
  }

  /** Whether it cannot end before that has settled */
  waitsFor(promise: JSPromise | null): boolean {
    if (promise === null || host.awaitsImporter) return false;
    const all = new Set<JSPromise>([promise]);
    for (const each of all) {
      for (const it of each.allWaiting()) {
        const next = it.holdsUp();
        if (next instanceof JSPromise) all.add(next);
        else if (it instanceof E.Resumable && this.stopsAt(it, new Set<Module>())) return true;
      }
    }
    return false;
  }

  private stopsAt(body: E.Resumable, seen: Set<Module>): boolean {
    if (seen.has(this) || this.isDone()) return false;
    stackGuard();
    seen.add(this);
    return this.co === body || this.requested.some(r => r.m.stopsAt(body, seen));
  }

  /** `from` has asked for it with `import()`, which has given `given`. */
  evaluate(from: Module | null = null, given: JSPromise | null = null): JSPromise {
    const m = this.status >= Status.EvaluatingAsync ? this.root : this;
    const known = m.promise;
    if (known !== null) return known;
    const promise = E.newPromise();
    m.promise = promise;
    const active: Module[] = [];
    const before = importer, wantedBefore = wanted;
    importer = from;
    wanted = given;
    attempt(
      () => {
        m.evaluateInner(active, 0);
        if (m.asyncOrder === 0) promise.resolve(undefined);
      },
      thrown => {
        for (const failed of active) {
          failed.status = Status.Evaluated;
          failed.failure = thrown;
        }
        promise.reject(thrown);
      },
    );
    importer = before;
    wanted = wantedBefore;
    return promise;
  }
}

class Endings {
  readonly all: (() => void)[] = [];

  push(todo: Own<() => void>): void {
    this.all.push(todo);
  }
}

let ranThrough: Endings | null = null;
let importer: Module | null = null;
let wanted: JSPromise | null = null;
let partlyRead = weak<Module>(0);
let noted = 0;
let readsAtOnce = false;

function takePartlyRead(): Module[] {
  const all: Module[] = [];
  for (let i = 0; i < noted; i++) {
    const m = partlyRead[i];
    if (m != null) all.push(m);
  }
  partlyRead = weak<Module>(all.length * 2 + 32);
  noted = 0;
  return all;
}

function noteAsPartlyRead(m: Module): void {
  if (noted === partlyRead.length) for (const known of takePartlyRead()) partlyRead[noted++] = known;
  partlyRead[noted++] = m;
}

/** From now on. Dough modules look into namespaces without running code. */
export function readAllExports(): void {
  readsAtOnce = true;
  for (const m of takePartlyRead()) m.readAll();
}

export class Namespace extends Loose {
  readonly exports = new Map<Key, Import>();
  /** What `__esModule` has been set to */
  isMarked = false;

  constructor(
    tag: string,
    readonly of: Module,
  ) {
    super(E.rootShape(of.isMadeByScript ? null : host.aboveNamespaces()).special());
    this.append(E.symToStringTag, tag, 0);
    this.flags = O.Exotic;
  }

  setProto(proto: JSObject | null): boolean {
    return proto === this.shape.proto;
  }

  isDeferred(): boolean {
    return false;
  }

  private cellFor(key: Key): Import | undefined {
    const i = this.exports.get(key);
    return i === undefined ? i : withValue(i);
  }

  getOwn(key: Key): Prop {
    const i = this.cellFor(key);
    if (i?.variable !== null && i !== undefined && isUnset(i)) E.uninitialized(E.keyToValue(key));
    return i === undefined ? super.getOwn(key) : new Prop(E.importedValue(i), P.Writable | P.Enumerable);
  }

  get(key: Key, receiver: JS): JS {
    const i = this.cellFor(key);
    return i === undefined || isUnset(i) ? super.get(key, receiver) : i.vars[i.index];
  }

  /** Null unless that is all there is to it, until `exportChanges`. */
  steadyCell(key: Key): Import | null {
    const i = this.isDeferred() ? undefined : this.exports.get(key);
    return i === undefined || isUnset(i) || (i.scope === null && i.vars[i.index] === undefined) ? null : i;
  }

  /** Undefined if it has no value yet. */
  peek(key: Key): JS {
    const i = this.cellFor(key);
    if (i instanceof E.LiveImport) return i.source === null ? undefined : i.whenUnset();
    return i === undefined || isUnset(i) ? undefined : i.vars[i.index];
  }

  /** What is live is not read. */
  names(): Key[] {
    return this.ownKeys().filter(key => !(key instanceof E.JSSymbol) && (this.exports.get(key) instanceof E.LiveImport || E.isEnumerable(this, key)));
  }

  override(key: Key, value: JS): void {
    const i = this.exports.get(key);
    if (i === undefined || i instanceof E.Unchanging) return;
    if (i instanceof Supplied) i.by.needsNoReading(i.name);
    overrideExport(i, value);
  }

  readAgain(key: Key): void {
    const i = this.exports.get(key);
    if (i instanceof Supplied) i.by.readAgain(i.name);
  }

  define(key: Key, desc: E.Desc): boolean {
    if (key instanceof E.JSSymbol) return super.define(key, desc);
    const p = this.getOwn(key);
    if (p.value === EMPTY || (desc.has & E.Has.Writable & ~desc.flags) !== 0 || E.applyDesc(p, desc).value === EMPTY) return false;
    return (desc.has & E.Has.Value) === 0 || E.sameValue(desc.value, p.value);
  }

  has(key: Key): boolean {
    return this.exports.has(key) || super.has(key);
  }

  set(key: Key, value: JS, receiver: JS): boolean {
    if (key !== "__esModule" || this.shape.proto === null || this.exports.has(key)) return false;
    if (E.ahead.now !== null && !(value === true && E.ahead.required.has(this))) E.refuse("it marks a module");
    this.isMarked = E.toBoolean(value);
    return true;
  }

  delete(key: Key): boolean {
    return !this.exports.has(key) && super.delete(key);
  }

  ownKeys(): Key[] {
    const unlisted = this.of.unlisted, all = [...this.exports.keys(), ...super.ownKeys()];
    return unlisted.length === 0 ? all : all.filter(key => typeof key !== "string" || !unlisted.includes(key));
  }
}

/** Looking at what it has evaluates the module. */
class DeferredNamespace extends Namespace {
  constructor(of: Module) {
    super("Deferred Module", of);
  }

  isDeferred(): boolean {
    return true;
  }

  private need(key: Key): void {
    if (!(key instanceof E.JSSymbol) && key !== "then") this.of.evaluateNow();
  }

  getOwn(key: Key): Prop {
    this.need(key);
    return super.getOwn(key);
  }

  get(key: Key, receiver: JS): JS {
    this.need(key);
    return super.get(key, receiver);
  }

  has(key: Key): boolean {
    this.need(key);
    return super.has(key);
  }

  delete(key: Key): boolean {
    this.need(key);
    return super.delete(key);
  }

  ownKeys(): Key[] {
    this.need("");
    return super.ownKeys();
  }
}

export function moduleAt(path: string, type: string, from: Modules = host.modules): Module {
  return from.moduleAt(path, type, null, false)!;
}

function attributeType(options: JS): string {
  if (options === undefined) return "";
  const attributes = E.objectOr("dynamic import's options should be an object", options).getProp("with");
  if (attributes === undefined) return "";
  const o = E.objectOr("dynamic import's options.with should be an object", attributes);
  let type = "";
  let unknown = false;
  for (const key of o.ownKeys()) {
    if (key instanceof E.JSSymbol || (o.getOwn(key).flags & P.Enumerable) === 0) continue;
    const value = o.getProp(key);
    if (typeof value !== "string") E.throwType("dynamic import's options.with includes non string property");
    if (key === "type") type = value;
    else unknown = true;
  }
  if (unknown && !E.conventions.ignoresAttributes) E.throwType("Unsupported import attribute");
  return type;
}

function importDeferred(m: Module, promise: JSPromise): void {
  const first = new Set<Module>();
  m.gatherAsync(first, new Set<Module>());
  let left = first.size;
  const done = (): void => promise.resolve(m.cellOfNamespace(true).vars[0]);
  if (left === 0) return done();
  for (const each of first) {
    each.evaluate().whenSettled(
      () => (--left === 0 ? done() : undefined),
      reason => (promise.state === E.State.Pending ? promise.reject(reason) : undefined),
    );
  }
}

export function importDynamically(from: E.Source, specifier: JS, options: JS, phase: Phase): JS {
  if (phase === Phase.Bun) return E.toPromise(realm.global.getProp("Bun"));
  const promise = E.newPromise();
  const fail = (reason: JS): void => promise.reject(reason);
  attempt(() => {
    const name = E.toStr(specifier);
    const type = attributeType(options);
    if (from.importer !== undefined) return promise.resolve(E.call2(from.importer, undefined, name, options));
    const registry = from.registry ?? realm.modules ?? host.modules;
    if (registry.isDeaf()) return;
    registry.expectOpen();
    const importer = host.awaitsImporter ? null : (registry.find(from.path) ?? null);
    const watcher = host.watchImport(from, name);
    attempt(() => {
      const path = host.resolve(name, from.base, true, from.base);
      host.imports(path, promise);
      importInto(registry, path, type, phase, promise, importer);
    }, reason => afterJobs(host.takesItsTime ? 2 : 0, () => fail(reason)));
    if (watcher !== undefined) E.call1(watcher, undefined, promise);
  }, fail);
  return promise;
}

/** `promise` gets the namespace, `sooner` jobs before that of `import()` would. */
export function importInto(registry: Modules, path: string, type: string, phase: Phase, promise: JSPromise, from: Module | null, sooner: int = 0): void {
  const before = registry.throws.get(":" + path), known = registry.modules.get(keyOfModule(path, type));
  const isSlow = host.takesItsTime && E.ahead.now === null && before === undefined && known?.hasFailed() !== true;
  const after = (jobs: int, todo: Own<() => void>): void => afterJobs(isSlow ? jobs : 0, todo);
  const fail = (reason: JS): void => {
    registry.failsToImport(path, type, reason);
    after(steps !== null ? 2 : (registry.throwOf(reason)?.jobs ?? 0), () => promise.reject(reason));
  };
  let errand: Errand | null = null;
  const evaluate = (m: Module): void => {
    if (phase === Phase.Source) m.hasNoSource();
    m.link();
    if (phase === Phase.Defer) return importDeferred(m, promise);
    const done = m.evaluate(from, promise);
    const settle = (): void => (done.state === E.State.Rejected ? promise.reject(done.value) : promise.resolve(m.getNamespace()));
    if (isSlow && steps !== null && done.state !== E.State.Pending) {
      done.noteHandled();
      if (done.state === E.State.Rejected) registry.failsToImport(path, type, done.value);
      return afterJobs(Math.max((errand?.wasHurried === true ? 1 : 2) - sooner, 0), () => settle());
    }
    done.whenSettled(
      () => after(5 - sooner, () => settle()),
      reason => after(2, () => (registry.failsToImport(path, type, reason, true), after(3 - sooner, () => settle()))),
    );
  };
  const wantsFile = steps === null && known === undefined && !host.hasStandIn(path);
  let found: Module | null = null;
  const begin = (): void => {
    const meanwhile = registry.throws.get(":" + path);
    if (meanwhile !== undefined && meanwhile !== before) meanwhile.isReadAgain = true;
    if (type === "" && phase === Phase.Evaluation && registry === host.modules) host.beforeImport(path);
    const it = new Errand(registry, path, type, evaluate, fail, 4);
    errand = it;
    it.known = found;
    it.sooner = sooner;
    it.wantsFile = wantsFile;
    it.tryIt();
  };
  const lookAgain = (was: Module): void => {
    found = registry.modules.get(keyOfModule(path, type)) ?? null;
    if (found !== null || registry.awaited.has(keyOfModule(path, type)) || registry.throws.has(":" + path)) return after(1, begin);
    if (!host.makeAgain(was, type)) registry.readAgain(path, type);
    begin();
  };
  const late = known === undefined ? EMPTY : known.whyNotImported;
  if (type !== "") typesInUse.add(type);
  if (late !== EMPTY) afterJobs(host.takesItsTime ? 2 - sooner : 1, () => promise.reject(late));
  else if (steps !== null) afterSteps(1, begin);
  else if (before !== undefined) afterJobs(2, begin);
  else if (isSlow && known === undefined && registry.has(path)) afterJobs(6, begin);
  else if (known !== undefined) host.defer(path, registry, () => lookAgain(known));
  else if (host.notesRequests && registry.awaited.has(keyOfModule(path, type))) begin();
  else host.defer(path, registry, () => after(!wantsFile || host.isReadAside(path) ? 0 : 5, begin));
}

/** The namespace, whether or not the module still waits for something. */
export function importAtOnce(from: E.Source, name: string): JS {
  const m = moduleAt(host.resolve(name, from.base, true, from.base), "");
  m.load();
  m.link();
  m.evaluate();
  return m.getNamespace();
}

export function importMeta(source: E.Source): JS {
  "use noinline";
  if (source.meta !== undefined) return source.meta;
  if (E.ahead.now !== null && E.isOld(source)) E.refuse("it asks about an old module");
  return (source.meta = host.newMeta(source));
}

export function isUnset(i: Import): boolean {
  return i.vars[i.index] === TDZ;
}
