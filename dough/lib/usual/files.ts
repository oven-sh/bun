// The files of a program as values
import { $$pathOf } from "./meta.ts";

const spaces = new Map<string, unknown>();

const marked = new Set<unknown>();
let above: $Shared<$Record<unknown>> | null = null;

function aboveSpaces(): $Shared<$Record<unknown>> {
  const made: $Shared<$Record<unknown>> = new $Record<unknown>(2);
  made.$standAbove((self): unknown => (marked.has(self) ? true : undefined), (self, value): unknown => void (value ? marked.add(self) : marked.delete(self)));
  return made;
}

/** What `require()` makes of a module */
export function $$marked(space: unknown): unknown {
  if ("module.exports" in space) return space["module.exports"];
  marked.add(space);
  return space;
}

function spaceWith(file: string, names: string[], reads: unknown[]): unknown {
  const made: $Shared<$Record<unknown>> = new $Record<unknown>(8);
  made.$becomeSpace(names, reads, (above ??= aboveSpaces()));
  spaces.set(file, made);
  return made;
}

export function $$spaceOfFile(file: string, names: string, reads: unknown): unknown {
  return spaces.has(file) ? spaces.get(file) : spaceWith(file, names === "" ? [] : names.split("\0"), reads as $Placed<unknown[]>);
}

const begun = new Set<string>(), failures = new Map<string, unknown>(), endings = new Map<string, unknown>();

export function $$evaluated(file: string, body: unknown): unknown {
  if (failures.has(file)) throw failures.get(file);
  if (begun.has(file)) return spaces.get(file);
  begun.add(file);
  try {
    $call0(body, undefined);
  } catch (e) {
    failures.set(file, e);
    throw e;
  }
  return spaces.get(file);
}

/** Of a file that waits at its top, or for another that does */
class Turn {
  pending: int = 0;
  readonly parents: Turn[] = [];
  isDone = false;
  /** Those that need it have been seen to. */
  isPassed = false;
  wake: (() => void) | null = null;

  constructor(
    readonly file: string,
    readonly waits: boolean,
    readonly order: int,
  ) {}

  gather(ready: Turn[]): void {
    this.isPassed = true;
    for (const parent of this.parents.slice()) {
      if (--parent.pending > 0) continue;
      ready.push(parent);
      if (!parent.waits) parent.gather(ready);
    }
  }

  fail(why: unknown): void {
    if (failures.has(this.file)) return;
    failures.set(this.file, why);
    for (const parent of this.parents.slice()) parent.fail(why);
    this.wake?.();
  }
}

const turns = new Map<string, Turn>();

export function $$mustWait(file: string, waits: boolean, needs: string): boolean {
  const turn = new Turn(file, waits, turns.size);
  turns.set(file, turn);
  for (const each of needs.split("\0")) {
    if (failures.has(each)) throw failures.get(each);
    const other = turns.get(each);
    if (other === undefined || other.isDone) continue;
    turn.pending++;
    other.parents.push(turn);
  }
  return turn.pending > 0;
}

export function $$turnOf(file: string): Promise<void> {
  return new Promise<void>(resolve => void (turns.get(file)!.wake = () => resolve()));
}

export function $$mustBeWhole(file: string): void {
  if (failures.has(file)) throw failures.get(file);
}

export function $$ended(file: string): void {
  const turn = turns.get(file)!, ready: Turn[] = [];
  turn.isDone = true;
  if (!turn.isPassed) turn.gather(ready);
  for (const each of ready.sort((a, b) => a.order - b.order)) each.wake!();
}

async function evaluatedAfter(file: string, body: unknown): Promise<boolean> {
  try {
    await $call0(body, undefined);
  } catch (e) {
    if (turns.has(file)) turns.get(file)!.fail(e);
    else failures.set(file, e);
  }
  return true;
}

export function $$evaluatedLater(file: string, body: unknown): unknown {
  if (!endings.has(file)) endings.set(file, evaluatedAfter(file, body));
  return spaces.get(file);
}

const commons = new Map<string, unknown>();

export function $$required(file: string, body: unknown): unknown {
  if (commons.has(file)) return commons.get(file).exports;
  const module: $Shared<$Record<unknown>> = new $Record<unknown>(4), first: $Shared<$Record<unknown>> = new $Record<unknown>(8);
  module.$set("exports", first);
  commons.set(file, module);
  try {
    $call2(body, first, first, module);
  } catch (e) {
    commons.delete(file);
    throw e;
  }
  return module.$get("exports");
}

function orNothing(all: unknown, name: string): unknown {
  try {
    return all[name];
  } catch {
    return undefined;
  }
}

export function $$spaceOfCommon(file: string, all: unknown, heedsMark: boolean): unknown {
  if (spaces.has(file)) return spaces.get(file);
  const isObject = all !== null && (typeof all === "object" || typeof all === "function"), isMarked = heedsMark && isObject && !!all.__esModule;
  const names = isObject ? Object.getOwnPropertyNames(all).filter(name => name !== "default" && !(isMarked && name === "__esModule")) : [];
  const first = isMarked && Object.hasOwn(all, "default") ? orNothing(all, "default") : all, reads: unknown[] = [];
  names.push("default");
  names.sort();
  for (const name of names) {
    const value = name === "default" ? first : orNothing(all, name);
    reads.push((): unknown => value);
  }
  return spaceWith(file, names, reads);
}

async function handOver(file: string, load: unknown, resolve: (made: unknown) => void, reject: (why: unknown) => void): Promise<void> {
  try {
    const made = $call0(load, undefined), isLater = endings.has(file);
    if (isLater) await endings.get(file), $$mustBeWhole(file);
    $afterJobs(isLater ? 5 : 6, () => resolve(made));
  } catch (e) {
    $afterJobs(6, () => reject(e));
  }
}

export function $$importing(file: string, isRead: boolean, load: unknown): Promise<unknown> {
  return new Promise<unknown>((resolve, reject) => $onArrival(isRead ? "" : file, () => void handOver(file, load, resolve, reject)));
}

/** These are more than a table of what they export. */
const LISTED = `events prototype captureRejections defaultMaxListeners once on getEventListeners getMaxListeners setMaxListeners EventEmitter usingDomains captureRejectionSymbol EventEmitterAsyncResource errorMonitor addAbortListener init listenerCount
stream _isArrayBufferView _isUint8Array _uint8ArrayToBuffer isDestroyed isDisturbed isErrored isReadable isWritable Readable Writable Duplex Transform PassThrough duplexPair pipeline addAbortSignal finished destroy compose setDefaultHighWaterMark getDefaultHighWaterMark promises Stream eos
assert AssertionError CallTracker ok fail equal notEqual deepEqual notDeepEqual deepStrictEqual notDeepStrictEqual strictEqual notStrictEqual partialDeepStrictEqual match doesNotMatch throws rejects doesNotThrow doesNotReject ifError strict Assert
module _cache _debug _extensions _findPath _initPaths _load _nodeModulePaths _pathCache _preloadModules _resolveFilename _resolveLookupPaths _stat builtinModules constants createRequire enableCompileCache findSourceMap flushCompileCache getCompileCacheDir globalPaths isBuiltin register runMain SourceMap syncBuiltinESMExports wrap wrapper Module
cluster _events _eventsCount _maxListeners isWorker isMaster isPrimary Worker workers settings SCHED_NONE SCHED_RR schedulingPolicy setupPrimary setupMaster fork disconnect
domain create createDomain _stack active`;

export function $$spaceOfNode(name: string, all: unknown, atFirst?: unknown): unknown {
  if (spaces.has(name)) return spaces.get(name);
  const first = atFirst?.(all);
  const names: string[] = LISTED.split("\n").find(line => line.startsWith(name.replace("/strict", "") + " "))?.split(" ").fill("default", 0, 1) ?? ["default"], reads: unknown[] = [];
  if (names.length === 1) for (const key of Object.getOwnPropertyNames(first ?? all)) if (key !== "default" && (first?.[key].enumerable ?? all.propertyIsEnumerable(key))) names.push(key);
  names.sort();
  for (const key of names) {
    if (key !== "default" && first?.[key] === undefined && !$$isThere(all, key)) {
      reads.push((): unknown => check(false));
      continue;
    }
    const how = first?.[key] ?? Object.getOwnPropertyDescriptor(all, key), value = key === "default" ? all : how.value;
    reads.push(how?.get === undefined ? (): unknown => value : (): unknown => all[key]);
  }
  return spaceWith(name, names, reads);
}

export function $$importingNode(name: string, all: unknown): Promise<unknown> {
  return $$importing("", true, (): unknown => $$spaceOfNode(name, all));
}

const offers = new Map<string, unknown>();

export function $$offer(place: string, isCommon: boolean, load: unknown, space: unknown): void {
  const all: $Placed<unknown[]> = [];
  for (const it of [isCommon, load, space ?? load]) all.push(it);
  offers.set($$pathOf(place), all);
}

export function $$offerFor(path: string): unknown {
  return offers.get(path);
}

export function $$endingOf(file: string): unknown {
  return endings.get(file);
}

export function $$untold(): string {
  return $unknownMessage();
}

export function $$isFirstCommon(module: unknown): boolean {
  return commons.values().next().value === module;
}

export function $$gaveUp(why: string): unknown {
  $print(2, "trap: not compiled: " + why + "\n");
  check(false);
  return undefined;
}
