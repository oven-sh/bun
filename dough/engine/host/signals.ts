"use dough";
import { isMainThread } from "node:worker_threads";
import { dieOf, load32, sys, u64 } from "dough";
import { loop, Ready, soon, Task, Watched } from "../../bun/net/poller.ts";
import { readText } from "../../bun/sys/fs.ts";
import * as E from "../index.ts";
import { JSObject } from "../index.ts";
import { persistCache } from "./compile-cache.ts";
import { Call, checkpoint, enter, lastLooks, leave, urgent } from "./loop.ts";
import { writeProfiles } from "./profiler.ts";
import { callback, expose, integer } from "./system.ts";
import { withGlobal } from "./renewal.ts";
import { SignalObject } from "./web/signals.ts";

/** ILL, BUS, FPE and SEGV */
const FAULTS = [4, 7, 8, 11];
/** And KILL and STOP */
const NOT_TO_BE_HAD = [4, 7, 8, 9, 11, 19];
/** HUP, INT, QUIT and TERM */
const ENDS = [1, 2, 3, 15];
/** PIPE and XFSZ */
const IGNORED = (1n << 12n) | (1n << 24n);
/** SYS is never blocked. The nucleus passes on what has been sent. */
const [SYS, SENT] = [31, 56];
const bitOf = (signal: int): u64 => 1n << u64(((signal === SYS ? SENT : signal) - 1) & 63);
const wanted = new BigUint64Array(1);
const blocked = new BigUint64Array(1);

const handlers = new Map<int, (signal: u8) => void>();
const heardByScript = new Set<int>();
/** Once a script has listened they do what is usual, though they were ignored before. */
const givenUp = new Set<int>();

class Signals extends Watched {
  private readonly info = new Uint8Array(128);
  private arrived: u8[] = [];
  /** Of these, what other processes have sent */
  readonly fromOthers = new Set<int>();
  listener: JSObject | null = null;
  seen = 0;

  /** The system keeps only one of each. */
  gather(): void {
    while (this.arrived.length < 8192 && sys.read(this.descriptor()!, this.info) === 128) {
      this.arrived.push(this.info[0] === SENT ? SYS : this.info[0]);
      if (load32(this.info, 12) !== sys.processNumber()) this.fromOthers.add(this.info[0]);
    }
  }

  ready(events: u32): void {
    "use first";
    for (this.gather(); this.arrived.length > 0; this.gather()) {
      const signal = this.arrived.shift()!;
      this.fromOthers.delete(signal);
      this.seen++;
      const own = handlers.get(signal);
      if (own !== undefined) {
        E.attempt(
          () => own(signal),
          () => {},
        );
        continue;
      }
      if (this.listener === null) continue;
      enter();
      new Call(this.listener, [signal]).run(undefined);
      leave();
      checkpoint();
    }
  }
}

let signals: Signals | null = null;

class Look extends Task {
  run(): void {
    signals?.ready(Ready.ToRead);
  }
}

class LookIfWanted extends Task {
  run(): void {
    if (wanted[0] !== 0n) signals?.ready(Ready.ToRead);
  }
}

function start(): Signals {
  const fd = sys.newSignals(-1, wanted, 8, 0o2004000);
  if (typeof fd === "number") E.throwType("signalfd has failed: " + fd);
  const made = new Signals(fd);
  made.giveTo(null);
  if (made.want(Ready.ToRead) === 0) loop.bystanders++;
  urgent.look = new LookIfWanted();
  lastLooks.push(() => {
    const before = made.seen;
    made.ready(Ready.ToRead);
    return made.seen > before;
  });
  return made;
}

let forward: ((signal: int, yes: boolean) => void) | null = null;

/** There may be threads of native code that do not block what is listened for. */
export function forwardSignalsWith(how: Own<(signal: int, yes: boolean) => void>): void {
  forward = how;
  for (let signal = 1; signal < SYS; signal++) if ((wanted[0] & bitOf(signal)) !== 0n) forward?.(signal, true);
}

function watch(signal: int, yes: boolean, listener: JSObject | null): void {
  if (!isMainThread || NOT_TO_BE_HAD.includes(signal)) return;
  const bit = bitOf(signal);
  wanted[0] = yes ? wanted[0] | bit : wanted[0] & (bit ^ 0xffffffffffffffffn);
  blocked[0] = wanted[0] | IGNORED | (holders > 0 ? INTERRUPT[0] : 0n);
  signals ??= start();
  signals.listener = listener ?? signals.listener;
  sys.setSignals(signals.descriptor()!, wanted, 8);
  if (signal !== SYS) forward?.(signal, yes || (signal === 2 && holders > 0));
  sys.maskSignals(2, blocked, 0, 8);
}

withGlobal(() => {
  if (signals === null) return;
  signals.listener = null;
  heardByScript.clear();
  for (let signal = 1; signal < 32; signal++) if (!handlers.has(signal)) watch(signal, false, null);
});

const INTERRUPT = new BigUint64Array([2n]);
let holders = 0;
let interruptions: Watched | null = null;

class Unheeded extends Watched {
  ready(events: u32): void {}
}

/** Meanwhile SIGINT waits for `takeInterruption`. */
export function holdInterruptions(yes: boolean): void {
  holders += yes ? 1 : -1;
  if (!isMainThread || holders !== Number(yes)) return;
  if (!yes && (wanted[0] & INTERRUPT[0]) !== 0n) return;
  forward?.(2, yes);
  sys.maskSignals(yes ? 0 : 1, INTERRUPT, 0, 8);
}

export function takeInterruption(): boolean {
  if (!isMainThread) return false;
  if (interruptions === null) {
    const fd = sys.newSignals(-1, INTERRUPT, 8, 0o2004000);
    if (typeof fd === "number") return false;
    interruptions = new Unheeded(fd);
  }
  return sys.read(interruptions.descriptor()!, new Uint8Array(128)) === 128;
}

export function withoutMask(run: () => int): int {
  sys.maskSignals(2, new BigUint64Array(1), 0, 8);
  const result = run();
  sys.maskSignals(2, blocked, 0, 8);
  return result;
}

export function awaitsItsTurn(signal: int): boolean {
  signals?.gather();
  return signals?.fromOthers.has(signal) === true;
}

/** An order to end that has not had its turn is not lost. */
export function restartBy(run: () => int): int {
  for (const signal of ENDS) if (awaitsItsTurn(signal)) dieOf(signal, sys.processNumber());
  sys.maskSignals(2, new BigUint64Array([IGNORED]), 0, 8);
  const result = run();
  sys.maskSignals(2, blocked, 0, 8);
  return result;
}

/** For a command */
export function handleSignal(signal: int, handler: Own<(signal: u8) => void> | null): void {
  watch(signal, handler !== null || heardByScript.has(signal), null);
  if (handler === null) handlers.delete(signal);
  else handlers.set(signal, handler);
}

/** What `poll` can wait for, or -1 */
export const numberOfSignals = (): i32 => signals?.descriptor()?.number ?? -1;
export const lookForSignals = (): void => signals?.ready(Ready.ToRead);

function isIgnored(signal: int): boolean {
  if ((wanted[0] & bitOf(signal)) !== 0n) return false;
  if ((IGNORED & bitOf(signal)) !== 0n) return true;
  try {
    const status = readText("/proc/self/status"), low = status.indexOf("SigIgn:\t") + 16;
    return ((parseInt(status.slice(low, low + 8), 16) >>> (signal - 1)) & 1) === 1;
  } catch {
    return false;
  }
}

const OF_THE_RUNTIME = [32, 33, 54, 55, SENT];

export function exposeSignals(b: JSObject): void {
  expose(b, "watchSignal", 3, (self, args) => {
    const signal = integer(args.at(0), "signal", 1, 31), yes = args.at(1) === true;
    if (yes) heardByScript.add(signal);
    else if (heardByScript.delete(signal) && isMainThread && (signal < 17 || signal === 24 || signal === 25)) givenUp.add(signal);
    watch(signal, yes || handlers.has(signal), callback(args.at(2), "listener"));
    return undefined;
  });
  expose(b, "timeLeftOf", 1, (self, args) => {
    const signal = args.at(0);
    return signal instanceof SignalObject ? signal.due - performance.now() : Infinity;
  });
  expose(b, "sendSignal", 2, (self, args) => {
    const [target, signal] = [E.toInt32(args.at(0)), E.toInt32(args.at(1))];
    const own = sys.processNumber(), comesBack = target === 0 || target === -1 || Math.abs(target) === own;
    if (signal < 0 || signal > (comesBack || target < 0 ? 31 : 64) || OF_THE_RUNTIME.includes(signal)) return sys.kill(target, 0) === -3 ? 3 : 22;
    if (signal > 0 && comesBack && (wanted[0] & bitOf(signal)) === 0n) writeProfiles(), persistCache();
    const isForUs = target === 0 || target === own || (target < -1 && 0 - target === sys.groupNumber());
    if (isForUs && signal >= 4 && signal <= 11 && FAULTS.includes(signal)) dieOf(signal, target);
    if (isForUs && signal >= 1 && signal <= 31 && givenUp.has(signal) && isIgnored(signal)) dieOf(signal, target);
    const result = sys.kill(target, signal);
    signals?.gather();
    if (signals !== null) soon(new Look(), null);
    return 0 - result;
  });
}
