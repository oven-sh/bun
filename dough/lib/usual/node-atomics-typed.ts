// There is nobody else.
import { $$isSameMemory, $$pause, SharedArrayBuffer } from "./shared-buffer.ts";
import { $asTask, $Timeout, clearTimeout, setTimeout } from "./timers.ts";

function isWhole(name) {
  return name === "Int8Array" || name === "Int16Array" || name === "Int32Array" || name === "Uint8Array" || name === "Uint16Array" || name === "Uint32Array";
}

function placeIn(a, index: number): int {
  if (!isWhole($classNameOf(a))) $leaveClosed("This is there for programs without types");
  const at = Math.trunc(index) || 0;
  if (at < 0 || at >= a.length) throw new RangeError("Access index out of bounds for atomic access.");
  return at | 0;
}

function changed(a, index: number, how: (old: number) => number): number {
  const at = placeIn(a, index), old: number = a[at];
  a.fill(how(old), at, at + 1);
  return old;
}

function placeToWaitAt(a, index: number): int {
  const at = placeIn(a, index);
  if ($classNameOf(a) !== "Int32Array") throw new TypeError("Typed array argument must be an Int32Array or BigInt64Array.");
  return at;
}

/** How long, or nothing if there is no need */
function patience(a, index: number, value: number, timeout: number): number | undefined {
  const at = placeToWaitAt(a, index);
  if (!(a.buffer instanceof SharedArrayBuffer)) throw new TypeError("Typed array for wait/waitAsync/notify must wrap a SharedArrayBuffer.");
  return a[at] !== (value | 0) ? undefined : Math.max(timeout === timeout ? timeout : Infinity, 0);
}

class Waiter {
  readonly promise = new Promise<string>();
  timer: $Timeout | undefined = undefined;

  constructor(
    readonly buffer: unknown,
    readonly at: number,
  ) {}

  end(how: string): void {
    waiting.splice(waiting.indexOf(this), 1);
    clearTimeout(this.timer);
    $asTask(() => this.promise.$accept(how));
  }
}

const waiting: Waiter[] = [];

export abstract class Atomics {
  static add(a, index: number, value: number): number {
    return changed(a, index, old => old + (value | 0));
  }

  static and(a, index: number, value: number): number {
    return changed(a, index, old => old & value);
  }

  static compareExchange(a, index: number, expected: number, value: number): number {
    const old = changed(a, index, () => expected);
    changed(a, index, fitted => (fitted === old ? value : old));
    return old;
  }

  static exchange(a, index: number, value: number): number {
    return changed(a, index, () => value);
  }

  static isLockFree(size: number): boolean {
    return [1, 2, 4, 8].includes(Math.trunc(size));
  }

  static load(a, index: number): number {
    return a[placeIn(a, index)];
  }

  static notify(a, index: number, count: number = Infinity): number {
    const at = a.byteOffset + placeToWaitAt(a, index) * 4, woken = waiting.filter(it => it.at === at && $$isSameMemory(it.buffer, a.buffer)).filter((it, i) => i + 1 <= count);
    for (const it of woken) it.end("ok");
    return woken.length;
  }

  static or(a, index: number, value: number): number {
    return changed(a, index, old => old | value);
  }

  static pause(): void {}

  static store(a, index: number, value: number): number {
    changed(a, index, () => value);
    return Math.trunc(value) || 0;
  }

  static sub(a, index: number, value: number): number {
    return changed(a, index, old => old - (value | 0));
  }

  static wait(a, index: number, value: number, timeout: number = Infinity): string {
    const ms = patience(a, index, value, timeout);
    if (ms === undefined) return "not-equal";
    check(ms < Infinity);
    $$pause(ms);
    return "timed-out";
  }

  static waitAsync(a, index: number, value: number, timeout: number = Infinity): $Shared<{ async: boolean; value: string | Promise<string> }> {
    const ms = patience(a, index, value, timeout);
    if (!ms) return { async: false, value: ms === undefined ? "not-equal" : "timed-out" };
    const it = new Waiter(a.buffer, a.byteOffset + (Math.trunc(index) || 0) * 4);
    if (ms < Infinity) it.timer = setTimeout(() => it.end("timed-out"), ms);
    waiting.push(it);
    return { async: true, value: it.promise };
  }

  static xor(a, index: number, value: number): number {
    return changed(a, index, old => old ^ value);
  }
}
