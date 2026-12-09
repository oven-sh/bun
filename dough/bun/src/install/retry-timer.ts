"use on demand";
"use among threads";
import { orNull } from "../../rust/core.ts";
import { minU64, saturatingAddU64, saturatingMulU64 } from "../../rust/integers.ts";
import { positionFrom } from "../../rust/lists.ts";
import { nanoseconds } from "../../rust/system.ts";
import { Vec } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { letters, u64, wrapU64 } from "dough";
import { trim } from "../bun-alloc/index.ts";
import { ThrownParseIntError, parseUnsigned } from "../bun-core/fmt.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import type { MutableString } from "../bun-core/string/mutable-string.ts";
import { u32TryFromWide, u64TryFromWide } from "../common/answers.ts";
import { dropAsyncHTTP } from "../common/members.ts";
import { AsyncHTTP } from "../http/async-http.ts";
import { ErrorKind } from "../http/error.ts";
import type { HTTPClientResult, HTTPResponseMetadata } from "../http/index.ts";
import type { NetworkTask } from "./network-task.ts";
import { packageManagerEnv } from "./package-manager.ts";
import { enqueueNetworkTask } from "./package-manager/package-manager-enqueue.ts";
import { LogLevel, logLevelIsVerbose } from "./package-manager/package-manager-options.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { downloadOutcome } from "./package-manager/run-tasks.ts";
import { flush } from "../model/core/output.ts";
import { DURATION_ZERO, type Duration } from "../model/core/time.ts";
import { fastRandom } from "../model/core/util.ts";
import { wakeAt } from "../model/install/retry-timer.ts";
import { sleep } from "../model/std/thread/functions.ts";
import type { Instant } from "../model/std/time.ts";

/**
 * Only used on the install thread. Its tasks aren't counted in `pendingTasks`, so
 * `pendingTaskCount` adds `len()`.
 */
export class RetryQueue implements Value {
  constructor(
    readonly waiting: Inline<Pinned<Vec<[Instant, Pinned<NetworkTask>]>>>,
    /**
     * True once "registry requests failed, retrying" has been printed. It's printed at most once
     * per install, after a timeout.
     */
    public announced: boolean,
    /**
     * The highest attempt for which a wait that the registry asked for was announced, since the
     * queue was last empty.
     */
    public announcedAsked: u16,
  ) {}

  become(this: Pinned<RetryQueue>, other: RetryQueue): void {
    this.waiting.become(other.waiting);
    this.announced = other.announced;
    this.announcedAsked = other.announcedAsked;
  }

  static default(): RetryQueue {
    "use inline";
    return new RetryQueue(new Vec<[u64, Pinned<NetworkTask>]>(), false, 0);
  }

  len(this: Pinned<RetryQueue>): usize {
    return this.waiting.length;
  }

  popDue(this: Pinned<RetryQueue>): Pinned<NetworkTask> | null {
    if (this.waiting.length === 0) return null;
    const now = nanoseconds(true);
    const all = this.waiting.all();
    const x = positionFrom(0, all.length, i => {
      const due = all[i][0];
      return due <= now;
    });
    if (x === null) return null;
    return this.waiting.swapRemove(x)[1];
  }
}

class Retry implements Value {
  constructor(
    readonly wait: Duration,
    /** `null` is now. */
    readonly due: Instant | null,
  ) {}

  static default(): Retry {
    return new Retry(0n, null);
  }

  enqueue(manager: PackageManager, task: Pinned<NetworkTask>): void {
    const due = this.due;
    if (due !== null) {
      manager.retryQueue.waiting.push([due, task]);
      return;
    }
    enqueueNetworkTask(manager, task);
  }
}

/** Sets the timer if there is a wait. `attempt` is 1 for the first retry. */
export function arm(manager: PackageManager, attempt: u16, response: Pinned<HTTPClientResult>): Retry {
  const before = waitBefore(manager, attempt, response);
  const [wait, asked] = before;
  if (wait === 0n) return Retry.default();
  const fail = response.fail;
  const timedOut = fail !== null && fail.kind === ErrorKind.Timeout;
  // A host that never answers costs minutes per attempt, so that is said at the first retry, also
  // with `--verbose`, whose lines are only printed once everything is resolved.
  // `--verbose` prints a line for every retry of every request.
  const queue = manager.retryQueue;
  const logLevel = manager.options.logLevel;
  // The requests of a later wave start at the first attempt again.
  if (queue.len() === 0) queue.announcedAsked = 0;
  let line: string | null;
  if (asked && attempt > queue.announcedAsked) {
    queue.announcedAsked = attempt;
    line = `registry asked to wait ${wait / 0x3b9aca00n}s before retrying`;
  } else if (!asked && !queue.announced && timedOut) {
    queue.announced = true;
    line = "registry requests failed, retrying";
  } else {
    line = null;
  }
  if (line !== null && logLevel !== LogLevel.Silent) {
    flush();
    manager.progress.log(`warn: ${line}\n`);
  }
  const due = saturatingAddU64(nanoseconds(true), wait);
  if (!wakeAt(due)) return Retry.default();
  return new Retry(wait, due);
}

/**
 * Sends a request and waits for the answer, retrying as often and as slowly as `bun install`
 * does. A request that timed out is not retried, because the user has waited long enough.
 * Do not use this for a request that the registry must not get twice, like `bun publish`'s.
 */
export function sendWithRetries(self: PackageManager, request: AsyncHTTP, responseBuffer: Pinned<MutableString>): HTTPResponseMetadata {
  let requestLives = true;
  try {
    let attempt: u16 = 0;
    for (;;) {
      responseBuffer.reset();
      requestLives = false;
      const [lhs, lhs2]: [AsyncHTTP, Pinned<HTTPClientResult>] = AsyncHTTP.sendSyncForResult(request, responseBuffer);
      if (requestLives) dropAsyncHTTP(request);
      request = lhs;
      requestLives = true;
      const retry = downloadOutcome(lhs2, true)[1];
      if (!retry || attempt >= self.options.maxRetryCount) return lhs2.intoMetadata();
      attempt = (attempt + 1) & 0xffff;
      const before = waitBefore(self, attempt, lhs2);
      const [wait, asked] = before;
      if (self.options.logLevel !== LogLevel.Silent) {
        if (asked) {
          const p: u64 = wait / 0x3b9aca00n;
          printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} registry asked to wait ${p}s before retrying\n`);
          flush();
        } else if (logLevelIsVerbose(self.options.logLevel)) {
          const p = new Wide(wait / 0xf4240n, 0n);
          const p2 = attempt;
          const p3 = self.options.maxRetryCount;
          printTintedTo(
            Destination.Stderr,
            c => `${c.yellow}warn${c.r}${c.d}:${c.r} registry request failed, retry ${p2}/${p3} in ${p.text()}ms\n`,
          );
          flush();
        }
      }
      sleep(wait);
    }
  } finally {
    if (requestLives) dropAsyncHTTP(request);
  }
}

/**
 * Returns how long to wait before retry number `attempt`, and whether the registry asked for that
 * wait. Zero means the retry starts immediately.
 */
function waitBefore(manager: PackageManager, attempt: u16, response: Pinned<HTTPClientResult>): [Duration, boolean] {
  const letters2 = packageManagerEnv(manager).get(letters("BUN_CONFIG_HTTP_RETRY_BACKOFF"));
  const x: u32 | null = letters2 !== null ? orNull(() => parseUnsigned<u32>(letters2, 10, u32TryFromWide), ThrownParseIntError) : null;
  const baseMs = x ?? 50;
  // Under auto-install the JS thread is blocked on this request.
  if (baseMs === 0 || manager.options.runtimeAutoInstall) return [DURATION_ZERO, false];
  const wait = backoff(baseMs, attempt);
  const asked = retryAfter(response);
  if (asked !== null && asked > wait) return [asked, true];
  return [wait, false];
}

/** +-20%, so that a fleet of installs does not retry in step. */
function backoff(baseMs: u32, attempt: u16): Duration {
  const base = u64(baseMs);
  const ms = minU64(wrapU64(base << u64(Math.min(Math.max(attempt - 1, 0), 6))), base * 40n);
  const jitter: u64 = ms / 5n;
  return saturatingMulU64(wrapU64(wrapU64(ms - jitter) + (fastRandom() % (2n * jitter + 1n))), 0xf4240n);
}

/** `Retry-After: <seconds>`, at most a minute. The HTTP-date form is ignored. */
function retryAfter(response: Pinned<HTTPClientResult>): Duration | null {
  const metadata = response.metadata;
  if (metadata === null) return null;
  const value = metadata.header(letters("retry-after"));
  if (value === null) return null;
  const secs: u64 | null = orNull(() => parseUnsigned<u64>(trim(value, letters(" \t")), 10, u64TryFromWide), ThrownParseIntError);
  if (secs === null) return null;
  return saturatingMulU64(minU64(secs, 60n), 0x3b9aca00n);
}
