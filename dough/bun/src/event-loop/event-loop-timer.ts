"use on demand";
import { pinned } from "../../rust/vec.ts";
import { Ordered } from "dough";
import { TIMESPEC_EPOCH, type Timespec } from "../bun-core/util.ts";
import { INSTANCE, Loader } from "../dotenv/env-loader.ts";
import { AT_FIRST } from "./mini-event-loop.ts";
import { MiniEventLoop, bunRemoveTimer } from "../model/event-loop.ts";
import { LocalKey } from "../model/std/thread/local.ts";

let GLOBAL_HERE: PerThread<Pinned<LocalKey<Pinned<MiniEventLoop> | null>> | null> = null;

function GLOBAL(): Pinned<LocalKey<Pinned<MiniEventLoop> | null>> {
  return (GLOBAL_HERE ??= pinned(new LocalKey<Pinned<MiniEventLoop> | null>(AT_FIRST)));
}

export class EventLoopTimer implements Value {
  owner: unknown = null;

  constructor(
    /** The absolute time to fire this timer next. */
    public next: Timespec,
    public tag: Tag,
    public state: State,
  ) {}

  moved(): EventLoopTimer {
    return new EventLoopTimer(this.next, this.tag, this.state);
  }

  become(this: Pinned<EventLoopTimer>, other: EventLoopTimer): void {
    this.next = other.next;
    this.tag = other.tag;
    this.state = other.state;
  }

  static initPaused(tag: Tag): Pinned<EventLoopTimer> {
    return new EventLoopTimer(TIMESPEC_EPOCH, tag, State.PENDING);
  }

  /** Unlinks an armed timer from the heap of this thread's VM. A `WTFTimer` is in another. */
  disarm(this: Pinned<EventLoopTimer>): void {
    "use inline";
    if (this.state === State.ACTIVE) bunRemoveTimer(this);
  }
}

export type TaskTag = u8;

/** An `EventLoopTimer` that leaves the heap when it drops. */
export class OwnedTimer {
  owner: unknown = null;

  constructor(readonly value: Inline<Pinned<EventLoopTimer>>) {}

  become(other: OwnedTimer): void {
    this.value.become(other.value);
  }

  static initPaused(tag: Tag): OwnedTimer {
    "use inline";
    return new OwnedTimer(EventLoopTimer.initPaused(tag).moved());
  }

  drop(): void {
    "use inline";
    this.value.owner = this;
    this.value.disarm();
  }

  [Symbol.dispose](): void {
    "use inline";
    this.drop();
  }
}

/** Returns this thread's loop. `env` only counts for the call that makes it. */
export function initGlobal(env: Pinned<Loader> | null): Pinned<MiniEventLoop> {
  const localkey = GLOBAL();
  const global = localkey.value;
  if (global !== null) return global;
  const global2 = pinned(MiniEventLoop.init());
  // The process-global loader is stored as `AtomicPtr<Loader>`.
  global2.env = env ?? Ordered.load(INSTANCE, 0);
  // Thread-lifetime singleton.
  if (global2.env === null) global2.env = Loader.init();
  const localkey2 = GLOBAL();
  localkey2.value = global2;
  return global2;
}

export const enum Tag {
  TimeoutObject,
  ImmediateObject,
  StatWatcherScheduler,
  DNSResolver,
  DnsSdConnection,
  WindowsNamedPipe,
  WTFTimer,
  PostgresSQLConnectionTimeout,
  PostgresSQLConnectionMaxLifetime,
  MySQLConnectionTimeout,
  MySQLConnectionMaxLifetime,
  ValkeyConnectionTimeout,
  ValkeyConnectionReconnect,
  SubprocessTimeout,
  DevServerSweepSourceMaps,
  DevServerMemoryVisualizerTick,
  AbortSignalTimeout,
  DateHeaderTimer,
  BunTest,
  EventLoopDelayMonitor,
  CronJob,
  GcRepeating,
  FakeTimersTick,
  ViWait,
  /** An N-API addon's `uv_timer_t`. */
  UvTimer,
  WorkerWaitsForRoom,
}

/** Runtime-internal timers that never settle anything the program waits on. */
export function tagIsHousekeeping(self: Tag): boolean {
  "use inline";
  switch (self) {
    case Tag.WTFTimer:
    case Tag.DevServerSweepSourceMaps:
    case Tag.DevServerMemoryVisualizerTick:
    case Tag.DateHeaderTimer:
    case Tag.BunTest:
    case Tag.EventLoopDelayMonitor:
    case Tag.GcRepeating:
      return true;
    default:
      return false;
  }
}

export const enum State {
  /** The timer is waiting to be enabled. */
  PENDING,
  /** The timer is linked into a heap. */
  ACTIVE,
  /** The timer has been cancelled and will not fire. */
  CANCELLED,
  /** The heap has popped the timer. */
  FIRED,
}
