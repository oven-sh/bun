import { $rejections } from "../async.ts";
import { kill, maskSignals, newSignals, pollNumbers, readNumber, setSignals } from "../calls.ts";
import { Descriptor } from "../descriptor.ts";
import { $exitWith, $failWith } from "../system.ts";
import { $CodedError, $CodedTypeError } from "./coded.ts";
import { EventEmitter } from "./node-events.ts";
import { $printWarning } from "./warnings.ts";

type Name = string | symbol;

const SIGNALS = "0 HUP INT QUIT ILL TRAP ABRT BUS FPE KILL USR1 SEGV USR2 PIPE ALRM TERM STKFLT CHLD CONT STOP TSTP TTIN TTOU URG XCPU XFSZ VTALRM PROF WINCH IO PWR SYS".split(" ");
const events = new EventEmitter();
const wanted = new BigUint64Array(1);
const rejected: Promise<unknown>[] = [];
let signals: i32 = -1;
let isExiting = false;
let most = 10;

events.setMaxListeners(0);

function numberOf(name: Name): int {
  return typeof name === "string" && name.startsWith("SIG") ? SIGNALS.indexOf(name.slice(3)) : -1;
}

function listenFor(name: Name): void {
  check(name !== "rejectionHandled" && name !== "removeListener");
  const signal = numberOf(name);
  if (signal < 1) return;
  check(![4, 7, 8, 9, 11, 13, 19, 25].includes(signal));
  const bit = new BigUint64Array([1n << u64(signal - 1)]), isWanted = events.listenerCount(name) > 0;
  wanted[0] = isWanted ? wanted[0] | bit[0] : wanted[0] & (bit[0] ^ 0xffffffffffffffffn);
  if (signals < 0) {
    const made = newSignals(-1, wanted, 8, 0o2004000);
    if (typeof made === "number") throw new Error("signalfd has failed");
    signals = made.toNumber();
  }
  Descriptor.lend(signals, fd => setSignals(fd, wanted, 8));
  maskSignals(isWanted ? 0 : 1, bit, 0, 8);
}

export function $signals(): i32 {
  return signals;
}

/** It waits for one for so long. */
export function $heardSignal(ms: number): boolean {
  if (wanted[0] === 0n) return false;
  if (ms >= 1) pollNumbers(new Int32Array([signals, 1]), Math.min(Math.trunc(ms), 2147483647) | 0);
  const about = new Uint8Array(128);
  if (readNumber(signals, about) < 128) return false;
  const name = "SIG" + SIGNALS[about[0]];
  events.emit(name, name, about[0]);
  listenFor(name);
  return true;
}

function leave(code: int): never {
  if (!isExiting) {
    isExiting = true;
    events.emit("exit", code);
  }
  $exitWith(process.exitCode ?? code);
}

let failsBy: unknown;

/** `f` does not return. */
export function $$failsBy(f: unknown): void {
  failsBy = f;
}

export function $$leave(code: number): never {
  $exitWith(code | 0);
}

let isLoaded = false;
let hasFallen = false;

export function $uncaught(e: unknown): void {
  if (!isLoaded && !isExiting && !$hasWaited() && events.listenerCount("uncaughtException") > 0) (hasFallen = true), $asTask(() => ((hasFallen = false), tell(e, "unhandledRejection"))), $finish();
  events.emit("uncaughtExceptionMonitor", e, "uncaughtException");
  if (failsBy !== undefined) $call1(failsBy, undefined, e);
  check(events.listenerCount("uncaughtException") === 0);
  process.exitCode = 1;
  if (!isExiting) {
    isExiting = true;
    events.emit("exit", 1);
  }
  $failWith(e);
}

function tell(e: unknown, origin: string): void {
  events.emit("uncaughtExceptionMonitor", e, origin);
  try {
    check(events.emit("uncaughtException", e, origin));
  } catch (next) {
    $print(2, "error: " + (next instanceof Error ? next.message : String(next)) + "\n");
    process.exit(7);
  }
}

export function $guarded(run: () => void): void {
  try {
    run();
  } catch (e) {
    if (events.listenerCount("uncaughtException") === 0) throw e;
    tell(e, "uncaughtException");
  }
}

/** It traps if nobody listens. */
export function reportError(e: unknown): void {
  check(events.listenerCount("uncaughtException") > 0);
  tell(e, "uncaughtException");
}

export function $noteRejected(promise: Promise<unknown>): void {
  rejected.push(promise);
}

/** Whether there has been anybody to tell */
export function $toldOfRejections(): boolean {
  const all = $rejections.splice(0), promises = rejected.splice(0), left = all.filter(it => !it.isHandled);
  if (left.length === 0) return false;
  if (events.listenerCount("unhandledRejection") === 0) {
    check(!hasFallen);
    if (failsBy !== undefined) $call1(failsBy, undefined, left[0].reason);
    isExiting = true;
    events.emit("exit", process.exitCode ?? 0);
    $failWith(left[0].reason);
  }
  for (const [i, it] of all.entries()) if (!it.isHandled) $guarded(() => void events.emit("unhandledRejection", it.reason, promises[i]));
  return true;
}

export function $runToTheEnd(runNext: () => boolean, hasWork: () => boolean): never {
  isLoaded = true;
  for (let goesOn = true; ; goesOn = true) {
    while (goesOn) $guarded(() => void (goesOn = runNext()));
    $guarded(() => void events.emit("beforeExit", process.exitCode ?? 0));
    if (hasWork()) continue;
    for (goesOn = true; goesOn && !hasWork(); ) $guarded(() => void (goesOn = runNext()));
    if (!hasWork()) process.exit();
  }
}

class SystemError extends $CodedError {
  syscall = "kill";

  constructor(
    code: string,
    text: string,
    public errno: int,
  ) {
    super(code, "kill() failed: " + code + ": " + text);
  }

  $kind(): string {
    return "SystemError";
  }
}

let printsWarnings = true;

function warnOf(warning: Error, code: string | undefined, detail: string | undefined): void {
  process.nextTick(() => {
    if (printsWarnings) $printWarning(warning.name, warning.message, code, detail);
    events.emit("warning", warning);
  });
}

class Warning extends Error {
  constructor(
    message: string,
    name: string,
    public code: string | undefined,
    public detail: string | undefined,
  ) {
    super(message);
    this.$nameIt(name);
  }

  $isNameless(): void {}
}

export abstract class process$events {
  static exit$0(): never {
    leave(process.exitCode ?? 0);
  }

  static exit$1(code: int | undefined): never {
    if (code !== undefined) process.exitCode = code;
    leave(process.exitCode ?? 0);
  }

  static on<F>(name: Name, f: Own<F>): void {
    events.on(name, f);
    listenFor(name);
  }

  static addListener<F>(name: Name, f: Own<F>): void {
    process.on(name, f);
  }

  static once<F>(name: Name, f: Own<F>): void {
    events.once(name, f);
    listenFor(name);
  }

  static prependListener<F>(name: Name, f: Own<F>): void {
    events.prependListener(name, f);
    listenFor(name);
  }

  static off(name: Name, f: Own<unknown>): void {
    events.off(name, f);
    listenFor(name);
  }

  static removeListener(name: Name, f: Own<unknown>): void {
    process.off(name, f);
  }

  static removeAllListeners(name: Name): void {
    events.removeAllListeners(name);
    printsWarnings &&= name !== "warning";
    listenFor(name);
  }

  static emit(name: Name, ...args: unknown[]): boolean {
    check(name !== "warning");
    const isHeard = events.emit(name, ...args);
    listenFor(name);
    return isHeard;
  }

  static prependOnceListener<F>(name: Name, f: Own<F>): void {
    events.prependOnceListener(name, f);
    listenFor(name);
  }

  static eventNames(): Name[] {
    return printsWarnings ? ["warning", ...events.eventNames().filter(name => name !== "warning")] : events.eventNames();
  }

  static listeners(name: Name) {
    check(name !== "warning");
    return events.listeners(name);
  }

  static getMaxListeners(): number {
    return most;
  }

  static setMaxListeners(count: number): void {
    most = new EventEmitter().setMaxListeners(count).getMaxListeners();
  }

  static hasUncaughtExceptionCaptureCallback(): boolean {
    return false;
  }

  static listenerCount(name: Name): int {
    return events.listenerCount(name) + (name === "warning" && printsWarnings ? 1 : 0);
  }

  static kill(pid: int, signal: string | number = "SIGTERM"): true {
    const number = typeof signal === "string" ? numberOf(signal) : (signal as int);
    if (number < 0 || number > 64) throw new $CodedTypeError("ERR_UNKNOWN_SIGNAL", "Unknown signal: " + signal);
    const result = kill(pid | 0, number & 127);
    if (result === -3) throw new SystemError("ESRCH", "No such process", 3);
    if (result === -1) throw new SystemError("EPERM", "Operation not permitted", 1);
    check(result === 0);
    return true;
  }

  static emitWarning<W, O>(warning: W, options?: O, code?: string): void {
    if (typeof warning !== "string") return warnOf(warning, undefined, undefined);
    if (options === undefined || typeof options === "string") return warnOf(new Warning(warning, options ?? "Warning", code, undefined), code, undefined);
    const given: string | undefined = "code" in options ? options.code : undefined, detail: string | undefined = "detail" in options ? options.detail : undefined;
    warnOf(new Warning(warning, ("type" in options ? options.type : undefined) ?? "Warning", given, detail), given, detail);
  }
}
