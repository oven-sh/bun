"use dough";
import { getenv, i64, sys } from "dough";
import type { Descriptor, Errno } from "dough";

/** NOSYS, NOTSUP, PERM, ACCES and INVAL: the kernel is old, or a filter is in the way. */
const NOT_HERE = [-38, -95, -1, -13, -22];
const NO_SUCH = -3;
const times = new BigInt64Array(4);
let lacksHandles = false;

function isSet(name: string): boolean {
  try {
    return getenv(name) !== undefined;
  } catch {
    return false;
  }
}

/** A child of this process */
export class Offspring {
  /** As `wait` gives it */
  readonly status = new Int32Array(1);
  readonly usage = new BigInt64Array(18);
  /** Why it is not known how it has ended, or 0 */
  trouble: int = 0;
  /** Its number may be another's. */
  private isGone = false;
  private pause = 1e5;

  constructor(readonly pid: i32) {}

  /** It can be read when the child has ended or, where the system has no such thing, now and then. */
  herald(): Descriptor | Errno {
    lacksHandles ||= isSet("BUN_FEATURE_FLAG_FORCE_WAITER_THREAD") && isSet("BUN_GARBAGE_COLLECTOR_LEVEL");
    const handle = lacksHandles ? -38 : sys.openProcess(this.pid);
    if (typeof handle !== "number" || (handle !== NO_SUCH && !NOT_HERE.includes(handle))) return handle;
    lacksHandles ||= handle !== NO_SUCH;
    const timer = sys.newTimer(1, 0o4000);
    if (typeof timer !== "number") this.hush(timer);
    return timer;
  }

  private hush(herald: Descriptor): void {
    times[3] = i64((this.pause = Math.min(this.pause * 2, 1e7)));
    sys.setTimer(herald, 0, times);
  }

  private reap(how: 0 | 1): boolean {
    if (this.isGone) return true;
    let result = sys.waitForNumber(this.pid, this.status, how, this.usage);
    while (result === -4) result = sys.waitForNumber(this.pid, this.status, how, this.usage);
    this.trouble = Math.min(result, 0);
    return (this.isGone = result !== 0);
  }

  /** The herald has been heard. */
  hasEnded(herald: Descriptor): boolean {
    if (this.reap(1)) return true;
    this.hush(herald);
    return false;
  }

  awaitEnd(): void {
    this.reap(0);
  }

  signal(signal: u8): int {
    const result = this.isGone ? 0 : sys.kill(this.pid, signal);
    return result === NO_SUCH ? 0 : result;
  }

  /** Nothing is going to tell when it ends. If it cannot be killed, it is left alone. `why` is the trouble unless it has ended by itself. */
  putDown(why: int): void {
    if (this.isGone) return;
    if (this.signal(9) === 0 && this.reap(0) && this.trouble === 0 && (this.status[0] & 127) !== 9) return;
    this.isGone = true;
    this.trouble = why;
  }
}
