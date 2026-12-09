// For `bun test`, which turns the event loop by itself. For what tools/from-rust/exact makes.
import { collectGarbage, heapInUse, isWithThreads, latin1 } from "dough";
import { builtinExec } from "../../engine/builtins/regexp-exec.ts";
import { forgetFailure, setMainPath } from "../../engine/host/builtins.ts";
import * as limits from "../../engine/host/limits.ts";
import { forbidOrphans, parentToEndWith } from "../../engine/host/orphans.ts";
import { restoreTerminal, setRaw } from "../../engine/host/own-process.ts";
import { isTakenByGraph } from "../../engine/host/graphs.ts";
import { consoles, printing, printThrown } from "../../engine/host/console.ts";
import { Printer, Tag } from "../../engine/host/inspect.ts";
import { forgetAllModules, importMain, program } from "../../engine/host/loader.ts";
import { drainNow, endRun, enter, hasWorkLeft, isAlive, leave, runImmediates, runQueued, turnByHand } from "../../engine/host/loop.ts";
import { Thrown } from "../../engine/host/printable.ts";
import { awaitsItsTurn } from "../../engine/host/signals.ts";
import * as host from "../../engine/host/translated.ts";
import { envFiles, presetBytes } from "../../engine/host/variables.ts";
import { persistCache } from "../../engine/host/compile-cache.ts";
import * as E from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { deepEquals, Mode, testers } from "../equal/deep-equals.ts";
import { Match } from "../equal/deep-match.ts";
import { wait } from "../net/poller.ts";
import { runner } from "../test/runner.ts";
import type { Bytes } from "./bytes.ts";
import { signals } from "./calls.ts";
import { callInternal, catching, hasException, numberOf, reporting, stringified, takeException, value } from "./script.ts";
import type { Any } from "./script.ts";
import { utf8 } from "./system.ts";
import { textOfUtf8 } from "./texts.ts";
import { ahead } from "./values.ts";
import { turnAmongThreads } from "./turning.ts";

export const hasTranslatedTests = (): boolean => host.hasTranslatedTests();

let isWoken = false;
export const wakeLoop = (): void => void (isWoken = true);
export const tickLoop = (): void => runQueued();
export const hasWork = (): boolean => hasWorkLeft();
export const isLoopAlive = (): boolean => isAlive();
export const drainJobs = (): void => drainNow();
export const reportRejections = (): void => E.reportUnhandled();
export const setMain = (path: Bytes): void => ((program.shown.length = 0), setMainPath(textOfUtf8(path)));
export const setInPreload = (yes: boolean): void => void (runner.isLoadingPreload = yes);

export function printError(it: Any): void {
  if (ahead.text === null) return printThrown(E.orUndefined(it));
  process.stderr.write(ahead.text);
  ahead.text = null;
}

export function setVariables(all: Lasting<Bytes[]>): void {
  for (const it of all.map(line => latin1(line))) presetBytes(it.slice(0, it.indexOf("=", 1)), it.slice(it.indexOf("=", 1) + 1));
}

export function turnLoop(staysAwake: boolean): void {
  const waits = !isWoken && (staysAwake || isAlive());
  isWoken = false;
  turnByHand(waits ? Infinity : 0);
}

/** No timer goes off. */
export function waitForEvents(): void {
  const waits = !isWoken;
  isWoken = false;
  wait(waits ? 1000 : 0);
}

export const turnLoopWithin = (milliseconds: number): void => (isWithThreads() ? turnAmongThreads(Math.min(milliseconds, 1000)) : turnByHand(milliseconds));

export const loadMain = (path: Bytes): Any => importMain(textOfUtf8(path));
export const forgetModules = (): void => forgetAllModules();
export const willTranspile = (): void => void (host.translated.mustTranspile = true);
export function willWatch(isHot: boolean = false): void {
  host.translated.isWatching = true;
  if (isHot) host.translated.hotRun = 0;
}
export function whileBusy(todo: Own<() => void>): void {
  E.lookout.todo = () => {
    if (awaitsItsTurn(2) && callInternal("hasSignalListeners", [2 as Any]) !== true) process.exit(0);
    signals.wait = true;
    try {
      todo();
    } finally {
      signals.wait = false;
    }
  };
  E.ending.isExpected = true;
  E.askAsBefore();
}
export const persistCompileCache = (): void => persistCache();
export const setConsoleDepth = (depth: u16): void => void (consoles.depth = depth);
export const setStrictness = (level: u8): void => void (E.strictness.level = level);
export const goByVariables = (all: Lasting<Bytes[]>): void => void (envFiles.loaded = all.map(it => latin1(it)));
export const skipEnvFiles = (): void => void (envFiles.areWanted = false);
export const willPrompt = (): void => void (host.translated.isPrompting = true);
export const willDeferRequires = (): void => void (host.translated.readsConfiguration = true);

const terminal = new Uint8Array(40);
export const setRawMode = (fd: i32, yes: boolean): i32 => setRaw(fd, yes, terminal) | 0;

export const willStartWith = (module: string): void => void (host.translated.entry = module);
export const restoreStdio = (): void => restoreTerminal();
export const leaveNoOrphans = (): void => forbidOrphans();
export const watchedParent = (): i32 => parentToEndWith();
export const mostAllocated = (): usize => limits.mostAllocated();

export const beforePrinting = (todo: Own<() => void>): void => void (printing.before = todo);

export function endHotRun(cancelsRepeated: boolean, cancelsAll: boolean): void {
  endRun(cancelsRepeated, cancelsAll);
  if (cancelsRepeated || cancelsAll) forgetFailure();
  host.translated.hotRun++;
}

export const beforeExit = (todo: Own<() => void>): void => void (host.translated.beforeExit = todo);

export function tickImmediates(): void {
  enter();
  runImmediates();
  leave();
}

export function collectAll(): usize {
  collectGarbage();
  return heapInUse();
}

export function takeOverErrors(
  uncaught: Own<(thrown: Any) => void>,
  unhandled: Own<(reason: Any, promise: Any) => void>,
  survived: Own<(thrown: Any) => void>,
): void {
  E.host.survived = thrown => reporting(() => survived(thrown));
  E.host.uncaught = thrown =>
    isTakenByGraph(thrown) ? undefined : reporting(() => uncaught(E.isInFlight() && E.flight.value === thrown ? new Thrown(thrown) : thrown));
  E.host.unhandled = rejected => {
    for (const promise of rejected) {
      if (promise.handled) continue;
      promise.wasReported = true;
      reporting(() => unhandled(promise.value, promise));
    }
  };
}

function verdictOf(ask: (a: Any, b: Any) => i32, a: JS, b: JS): JS {
  const verdict = ask(a, b);
  if (hasException()) throw E.orUndefined(takeException());
  return verdict < 0 ? undefined : verdict > 0;
}

/** Less than 0 is for no opinion. */
export function askTesters(areThere: boolean, ask: Own<(a: Any, b: Any) => i32>): void {
  testers.ask = areThere ? (a, b) => verdictOf(ask, a, b) : null;
}

type Special = (it: Any, indent: u32, depth: u32) => Bytes | null;

function specialText(special: Special, it: Any, p: Printer): string | null {
  const text = special(it, p.indent >>> 0, p.depth >>> 0);
  if (hasException()) throw E.orUndefined(takeException());
  return text === null ? null : textOfUtf8(text);
}

/** `numbers`: the indentation, the depth and its limit. `flags`: one line, quotes, getters, colors, as an object, for tests. */
export function inspected(it: Any, numbers: Lasting<u32[]>, flags: Lasting<boolean[]>, special: Own<Special>): Bytes {
  if (typeof it === "string" && !flags[1]) return utf8(it);
  const v = E.orUndefined(it);
  const p = new Printer(numbers[0], numbers[2], flags[0]);
  p.depth = numbers[1];
  p.callsGetters = flags[2];
  p.hasColors = flags[3];
  p.isForTests = flags.length > 5 && flags[5];
  p.special = o => specialText(special, o, p);
  return utf8(catching("", () => (flags[4] && E.isCallable(v) ? p.as(Tag.Object, v) : p.value(v), p.out.finish())));
}

// ── `expect.any(Number)` and the like ──

function isPrimitiveOf(it: Any, kind: u8): boolean {
  const boxed = it instanceof E.PrimitiveObject ? it.value : it;
  switch (kind) {
    case 1:
      return it instanceof E.JSSymbol;
    case 2:
      return typeof it === "string" || it instanceof E.StringObject;
    case 5:
      return it instanceof E.JSBigInt;
    case 6:
      return typeof boxed === "boolean";
    default:
      return kind === 7 && typeof boxed === "number";
  }
}

/** By `AsymmetricMatcherConstructorType` */
export function isOfKind(it: Any, kind: u8, constructor: Any): boolean {
  if (kind === 3) return it === null || (it instanceof E.JSObject && !E.isCallable(it));
  if (isPrimitiveOf(it, kind) || (kind === 8 && it instanceof E.JSPromise)) return true;
  return catching(false, () => (kind === 4 && E.isArray(value(it))) || E.instanceOf(value(it), value(constructor)));
}

export const isOfType = (it: Any, name: Any): boolean => typeof name === "string" && E.typeOf(value(it)) === name;

export function hasMembers(it: Any, pattern: Any): boolean {
  return it instanceof E.JSObject && pattern instanceof E.JSObject && catching(false, () => new Match(it, pattern, true, true).isMatch);
}

function includes(list: E.JSArray, wanted: JS): boolean {
  for (let i = 0, length = list.length; i < length; i++) if (deepEquals(wanted, list.getProp(i), Mode.Matchers)) return true;
  return false;
}

export function hasItems(it: Any, items: Any): boolean {
  if (!(it instanceof E.JSArray && items instanceof E.JSArray)) return false;
  return catching(false, () => {
    for (let i = 0, length = items.length; i < length; i++) if (!includes(it, items.getProp(i))) return false;
    return true;
  });
}

export const hasText = (it: Any, text: Any): boolean => typeof it === "string" && it.includes(stringified(text));
export const fitsPattern = (it: Any, pattern: Any): boolean =>
  typeof it === "string" && pattern instanceof E.RegExpObject && catching(false, () => builtinExec(pattern, it) !== null);

export function isCloseTo(it: Any, number: Any, digits: Any): boolean {
  const [a, b] = [numberOf(it), numberOf(number)];
  return (a === b && Math.abs(a) === Infinity) || Math.abs(b - a) < 0.5 * Math.pow(10, 0 - (numberOf(digits) | 0));
}
