"use dough";
// In which order the factories of mocks are called, and what they get when they import. From jsc/bindings/BunPlugin.cpp
import { askPlugins } from "../../engine/host/resolving.ts";
import * as E from "../../engine/index.ts";
import { JSPromise, Module, State, Status } from "../../engine/index.ts";
import { factoriesInContext, isInPackage, mocks, ModuleMock, originalKey, Running, Stage, unwaitedKey } from "./module-mock.ts";
import { withoutOriginalQuery } from "./module-mock.ts";

export const EVALUATOR = "\0bun:module-mock";

export class Importers {
  private readonly byImported = new Map<string, Gc<string[]>>();

  add(importer: string, imported: string): void {
    if (!this.byImported.has(imported)) this.byImported.set(imported, []);
    this.byImported.get(imported)!.push(importer);
  }

  of(imported: string): string[] {
    return this.byImported.get(imported)?.slice() ?? [];
  }

  above(key: string): Set<string> {
    const all = new Set<string>(this.of(key));
    for (const importer of all) for (const next of this.of(importer)) all.add(next);
    return all;
  }
}

export function pathsKnown(m: Module): string[] {
  const known: string[] = [];
  for (const path of m.pathsRequested()) if (path !== null) known.push(path);
  return known;
}

class Turn {
  readonly promise: JSPromise = E.newPromise();
  /** The module at the top of the load that has asked for the mock */
  load = "";
  /** Its place in that load. 0 until that has fetched all that it can. */
  rank = 0;
  constructor(readonly mock: ModuleMock) {}
}

let waiting: Turn[] = [];
let taken: Turn[] = [];
let timesRanked = 0;
let loadsBeingFetched = 0;
let willGiveTurns = false;
const givenTime = new Set<string>();
/** Those that the file of a factory, but not the factory, has imported while that ran */
const rootsDuringFactories = new Set<string>();
/** Of loads that have not begun to read */
export const rootFetches = new Map<string, JSPromise>();

export function forgetAllAboutLoads(): void {
  forgetTurns();
  loadsBeingFetched = 0;
  willGiveTurns = false;
}

export function forgetLoads(): void {
  givenTime.clear();
  mocks.loadRoots.clear();
  rootsDuringFactories.clear();
  rootFetches.clear();
}

/** Gives the keys of those that have waited. */
export function forgetTurns(): string[] {
  const keys = waiting.map(turn => turn.mock.key);
  waiting = [];
  taken = [];
  forgetLoads();
  return keys;
}

export function isWaitingForFactory(key: string): boolean {
  const mock = mocks.registered.get(key) ?? mocks.beingLoaded.get(key);
  return mock !== undefined && (mock.stage === Stage.Running || waiting.some(turn => turn.mock === mock));
}

function isFetchedWithoutFactory(key: string): boolean {
  if (mocks.beingLoaded.has(key)) return false;
  const mock = mocks.registered.get(key);
  return mock === undefined || mock.stage === Stage.Settled || (mock.stage === Stage.NotCalled && mock.importsOriginal);
}

function isBeingFetchedWithoutFactory(key: string): boolean {
  return mocks.isBeingFetched(key) && isFetchedWithoutFactory(key);
}

function rankAgainAfter(fetches: JSPromise[]): void {
  const all = fetches.length === 0 ? [E.toPromise(undefined)] : fetches.splice(0);
  const now = timesRanked;
  let left = all.length;
  const settled = (): void => {
    if (--left > 0 || now !== timesRanked) return;
    mocks.ranksAreStale = true;
    giveTurns();
  };
  loadsBeingFetched++;
  for (const fetch of all) {
    fetch.whenSettled(
      () => settled(),
      () => settled(),
    );
  }
}

function importsOf(m: Module): (string | null)[] {
  return m.status === Status.New ? m.pathsRequested() : m.modulesImported().map<string | null>(it => it.path);
}

function unfinished(key: string): Module | null {
  const m = mocks.recordOf(key);
  return m !== null && !m.isDone() ? m : null;
}

class Groups {
  private readonly leaders: int[] = [];

  add(): void {
    this.leaders.push(this.leaders.length);
  }

  first(of: int): int {
    let load = of;
    while (this.leaders[load] !== load) load = this.leaders[load];
    return load;
  }

  join(load: int, other: int): void {
    this.leaders[this.first(other)] = this.first(load);
  }
}

class Visit {
  next = 0;
  constructor(
    readonly key: string,
    readonly requests: Gc<(string | null)[]>,
  ) {}
}

/** The mocks of a load are ranked as their modules would be evaluated, once it has fetched all that takes no factory. */
class Ranking {
  private readonly byKey = new Map<string, Turn>();
  private readonly direct = new Set<Turn>();
  private loads: string[] = [];
  private readonly fetches: JSPromise[] = [];
  /** No factory starts meanwhile, since nobody knows what the file imports. */
  private isReadingFile = false;
  private readonly seen = new Map<string, int>();
  private readonly found = new Map<Turn, int>();
  private readonly areBeingFetched = new Set<int>();
  private readonly fetchedWith = new Groups();
  private readonly sharesTurnWith = new Groups();

  private addFetch(key: string, fetch: JSPromise): void {
    this.fetches.push(fetch);
    this.isReadingFile ||= askPlugins("hasOnLoad", withoutOriginalQuery(key)) !== true;
  }

  private needsTime(key: string): boolean {
    const isNew = !givenTime.has(key);
    givenTime.add(key);
    return isNew;
  }

  /** False if it is over. What a running factory has asked for comes first. */
  private lookAtRoot(key: string): boolean {
    const turn = this.byKey.get(key);
    if (turn !== undefined) return this.direct.add(turn), true;
    const hasEntry = mocks.hasEntry(key);
    if (hasEntry) rootFetches.delete(key);
    const fetch = rootFetches.get(key);
    if (fetch !== undefined && isFetchedWithoutFactory(key)) {
      if (fetch.state === State.Pending) this.addFetch(key, fetch);
      else if (this.needsTime(key)) this.isReadingFile = true;
      else return false;
    } else if (!hasEntry || mocks.recordOf(key)?.isDone() === true) {
      return false;
    } else if (mocks.recordOf(key) === null) {
      if (isBeingFetchedWithoutFactory(key)) this.addFetch(key, mocks.fetchOf(key)!);
    } else if (!rootsDuringFactories.has(key) && mocks.running.some(r => r.importChain.has(key))) {
      this.loads.unshift(key);
    } else {
      this.loads.push(key);
    }
    return true;
  }

  /** The imports of a test file or a preload start at a module that nothing unfinished imports. */
  private addOtherLoads(): void {
    const imported = new Set<string>();
    const others: string[] = [];
    for (const m of mocks.space.modules.values()) {
      if (m.isDone()) continue;
      if (!this.seen.has(m.path)) others.push(m.path);
      for (const path of importsOf(m)) if (path !== null) imported.add(path);
    }
    for (const key of others) if (!imported.has(key)) this.loads.push(key);
  }

  private walk(load: int): void {
    const stack: Visit[] = [];
    let needsTime = false;
    const enter = (key: string): void => {
      const earlier = this.seen.get(key);
      if (earlier !== undefined) return this.fetchedWith.join(earlier, load);
      this.seen.set(key, load);
      const turn = this.byKey.get(key);
      if (turn !== undefined) return void (this.direct.has(turn) || this.found.set(turn, load));
      if (!mocks.hasEntry(key)) return;
      const m = unfinished(key);
      if (m !== null) stack.push(new Visit(key, importsOf(m)));
      else if (isBeingFetchedWithoutFactory(key)) this.addFetch(key, mocks.fetchOf(key)!);
      else if (mocks.beingLoaded.has(key) && this.needsTime(key)) needsTime = true;
    };
    this.fetchedWith.add();
    this.sharesTurnWith.add();
    enter(this.loads[load]);
    for (let visit = stack.at(-1); visit !== undefined; visit = stack.at(-1)) {
      if (visit.next === visit.requests.length) {
        stack.pop();
        continue;
      }
      const path = visit.requests[visit.next++];
      if (path !== null) enter(path);
      else if (this.needsTime(visit.key)) needsTime = true;
    }
    if (this.fetches.length === 0 && !needsTime) return;
    this.areBeingFetched.add(load);
    this.isReadingFile ||= needsTime;
    rankAgainAfter(this.fetches);
  }

  /** A load that a factory has started shares its turn. */
  private shareTurns(): void {
    for (const holder of taken) {
      const at = this.loads.indexOf(holder.load);
      const running = mocks.runningOf(holder.mock);
      if (running === null || at < 0) continue;
      for (const [load, key] of this.loads.entries()) {
        if (running.importChain.has(key) && !rootsDuringFactories.has(key)) this.sharesTurnWith.join(at, load);
      }
    }
    for (const holder of taken) {
      const at = this.loads.indexOf(holder.load);
      if (at >= 0) holder.load = this.loads[this.sharesTurnWith.first(at)];
    }
  }

  rank(): void {
    for (const turn of waiting) {
      turn.rank = 0;
      turn.load = "";
      if (!this.byKey.has(turn.mock.key)) this.byKey.set(turn.mock.key, turn);
    }
    for (const key of [...mocks.loadRoots]) {
      if (this.lookAtRoot(key)) continue;
      mocks.loadRoots.delete(key);
      rootsDuringFactories.delete(key);
      rootFetches.delete(key);
    }
    if (this.fetches.length > 0 || this.isReadingFile) rankAgainAfter(this.fetches);
    let load = 0;
    for (; load < this.loads.length; load++) this.walk(load);
    if (this.found.size + this.direct.size < this.byKey.size) this.addOtherLoads();
    for (; load < this.loads.length; load++) this.walk(load);
    for (const each of [...this.areBeingFetched]) this.areBeingFetched.add(this.fetchedWith.first(each));
    this.shareTurns();
    let rank = 0;
    for (const [turn, from] of this.found) {
      if (this.isReadingFile || this.areBeingFetched.has(this.fetchedWith.first(from))) continue;
      turn.rank = ++rank;
      turn.load = this.loads[this.sharesTurnWith.first(from)];
    }
    for (const [key, turn] of this.byKey) {
      if (this.seen.has(key) && !this.direct.has(turn)) continue;
      turn.rank = 1;
      turn.load = key;
    }
  }
}

/** A factory that waits for this module would never give its turn back. */
function hasToWait(turn: Turn): boolean {
  return taken.some(other => other.load === turn.load && mocks.runningOf(other.mock)?.importChain.has(turn.mock.key) !== true);
}

function giveTurns(): void {
  if (waiting.length === 0) return;
  if (mocks.ranksAreStale) {
    mocks.ranksAreStale = mocks.hasNewLoad = false;
    timesRanked++;
    loadsBeingFetched = 0;
    new Ranking().rank();
  }
  for (;;) {
    let next: Turn | null = null;
    for (const turn of waiting) {
      if (turn.rank === 0 || hasToWait(turn)) continue;
      if (next === null || (turn.load === next.load && turn.rank < next.rank)) next = turn;
    }
    if (next === null) return;
    waiting.splice(waiting.indexOf(next), 1);
    taken.push(next);
    givenTime.clear();
    next.promise.fulfill(undefined);
  }
}

/** By then those that the loader asks for next are waiting. */
function giveTurnsSoon(): void {
  if (willGiveTurns) return;
  willGiveTurns = true;
  E.inAJob(() => {
    willGiveTurns = false;
    giveTurns();
  });
}

export function returnTurn(mock: ModuleMock): void {
  const at = taken.findIndex(turn => turn.mock === mock);
  if (at < 0) return;
  taken.splice(at, 1);
  giveTurns();
}

/** The factories that one load calls run one at a time. Null if it can call its factory now, else it has to ask again. */
export function waitForTurn(mock: ModuleMock, isBeingFetched: boolean): JSPromise | null {
  if (taken.some(turn => turn.mock === mock)) return null;
  const known = waiting.find(turn => turn.mock === mock);
  if (known !== undefined) return known.promise;
  const turn = new Turn(mock);
  waiting.push(turn);
  if (!isBeingFetched || loadsBeingFetched === 0 || mocks.hasNewLoad) mocks.ranksAreStale = true;
  if (mocks.ranksAreStale) giveTurnsSoon();
  return turn.promise;
}

// ── what a factory imports ──

export function addToImportChain(running: Running, key: string): void {
  running.importChain.add(key);
  if (key.includes("?")) running.chainWithoutQuery.add(key.slice(0, key.indexOf("?")));
  if (!waiting.some(turn => turn.mock.key === key)) return;
  mocks.ranksAreStale = true;
  giveTurnsSoon();
}

/** Whether `start` cannot finish before the module that `running` mocks. If it can, `first` gets what has to finish before it. */
function isWaitingForModule(running: Running, start: string, first: string[]): boolean {
  if (running.waitingModules.has(start)) return true;
  const target = running.mock.key;
  const importers = new Importers();
  const waits: string[] = [];
  const seen = new Set<string>();
  const add = (key: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    if (key === target || running.waitingModules.has(key)) return void waits.push(key);
    if (running.importChain.has(key) || key === EVALUATOR) return;
    const m = mocks.recordOf(key);
    const mock = mocks.registered.get(key);
    if (m !== null ? m.isDone() : mock?.stage === Stage.Settled && !mock!.importsOriginal) return;
    if (!isBeingFetchedWithoutFactory(key) || (isInPackage(key) && !isInPackage(target))) return void first.push(key);
    running.waitingModules.add(key);
    waits.push(key);
  };
  add(start);
  for (let i = 0; i < first.length; i++) {
    const importer = first[i];
    const m = mocks.recordOf(importer);
    for (const key of m === null ? [] : [...pathsKnown(m), ...m.modulesImported().map(it => it.path)]) {
      importers.add(importer, key);
      add(key);
    }
  }
  for (let i = 0; i < waits.length; i++) {
    for (const importer of importers.of(waits[i])) {
      if (!running.waitingModules.has(importer)) waits.push(importer);
      running.waitingModules.add(importer);
    }
  }
  return running.waitingModules.has(start);
}

/** If the module waits for the mock, the factory gets a copy. */
export function redirectedKey(running: Running, key: string): string {
  let instead = key;
  const first: string[] = [];
  while (isWaitingForModule(running, instead, first)) {
    if (mocks.registered.has(instead)) return unwaitedKey(instead);
    instead = originalKey(instead);
    first.length = 0;
  }
  for (const each of first) addToImportChain(running, each);
  return instead;
}

function haveUnfinishedImporterInCommon(earlier: string, later: string): boolean {
  const importers = new Importers();
  for (const m of mocks.space.modules.values()) if (!m.isDone()) for (const path of pathsKnown(m)) importers.add(m.path, path);
  const aboveEarlier = importers.above(earlier);
  return [...importers.above(later)].some(importer => aboveEarlier.has(importer));
}

/** A new import of the module, or of one that waits for it, ends the wait for a mock that has been replaced. */
function dropReplaced(key: string): void {
  const replaced: ModuleMock[] = [];
  const unawaited: ModuleMock[] = [];
  for (const running of mocks.running) {
    const mock = running.mock;
    if (mocks.isStillRegistered(mock.key, mock)) continue;
    if (!mocks.isBeingFetched(mock.key)) unawaited.push(mock);
    else if (mock.key === key || isWaitingForModule(running, key, [])) replaced.push(mock);
  }
  for (const mock of replaced) mock.giveUp();
  for (const mock of unawaited) mock.detach();
}

/** The one that asks, and those that may be waiting for it */
function callersFor(importer: string): ModuleMock[] {
  const callers = factoriesInContext();
  for (const r of mocks.running) if (r.importChain.has(importer) && !callers.includes(r.mock)) callers.push(r.mock);
  for (;;) {
    const more = mocks.running.find(r => !callers.includes(r.mock) && callers.some(caller => r.importChain.has(caller.key)));
    if (more === undefined) return callers;
    callers.push(more.mock);
  }
}

function isAskedByFactory(running: Running, importer: string, callers: ModuleMock[]): boolean {
  const mock = running.mock;
  if (callers.includes(mock)) return true;
  if (importer !== running.file || (mocks.registered.has(mock.key) && !mocks.isStillRegistered(mock.key, mock))) return false;
  return callers.length === 0 || !haveUnfinishedImporterInCommon(mock.key, callers[0].key);
}

/** Nothing waits for the factory, and the patch reaches whatever imports the module meanwhile. */
function isPatchedInPlace(key: string): boolean {
  const m = mocks.recordOf(key);
  return m !== null && (m.isDone() || (!m.isLive && m.status >= Status.Linked));
}

export function keyWhileFactoriesRun(key: string, importer: string, isImport: boolean): string {
  if (key === EVALUATOR) return key;
  dropReplaced(key);
  const isBeingLoaded = mocks.recordOf(importer)?.status === Status.New;
  const callers = callersFor(importer);
  let given = key;
  for (let requested = ""; requested !== given; ) {
    requested = given;
    for (const running of mocks.running) {
      const isInChain = running.importChain.has(importer);
      const isInvolved = isInChain || isAskedByFactory(running, importer, callers) || (!isBeingLoaded && running.chainWithoutQuery.has(importer));
      const mocked = running.mock.key;
      if (!isInvolved || (isImport && isPatchedInPlace(mocked))) continue;
      let instead = given === mocked ? originalKey(given) : given;
      const copy = redirectedKey(running, instead);
      if (isImport) instead = copy;
      else addToImportChain(running, instead);
      if (instead !== given && isInChain && !importer.includes("?actual") && !importer.includes("&actual")) running.givenTheOriginal.push(importer);
      given = instead;
    }
  }
  if (callers.length === 0 && !isBeingLoaded) rootsDuringFactories.add(given);
  else rootsDuringFactories.delete(given);
  return given;
}
