"use on demand";
import { saturatingAddU32 } from "../../../rust/integers.ts";
import { keepAlive } from "../../../rust/polling.ts";
import { runOnce } from "../../../rust/system.ts";
import { turnLoopWithin } from "../../../rust/testing.ts";
import { pinned } from "../../../rust/vec.ts";
import { floatOf, u64, wrapU64 } from "dough";
import type { Timespec } from "../../bun-core/util.ts";
import { LocalKey } from "../std/thread/local.ts";
import { bunThreadingAfterTasks } from "../threading.ts";
import { runWhatIsReady, threadPoolFinishParsers, threadPoolRunUntil } from "../threading/thread-pool.ts";
import { internalLoopDataDefault } from "./internal-loop-data.ts";

export class Loop implements Value {
  constructor(
    public isWoken: boolean,
    public turns: u64,
    public active: u32,
    public internalLoopData: unknown,
  ) {}

  static default(): Loop {
    return new Loop(/* isWoken */ false, /* turns */ 0n, /* active */ 0, internalLoopDataDefault());
  }

  static get(): Pinned<Loop> {
    return THE().value;
  }

  iterationNumber(this: Pinned<Loop>): u64 {
    return this.turns;
  }

  ref(this: Pinned<Loop>): void {
    this.addActive(1);
  }

  unref(this: Pinned<Loop>): void {
    this.subActive(1);
  }

  isActive(this: Pinned<Loop>): boolean {
    return this.active > 0;
  }

  addActive(this: Pinned<Loop>, value: u32): void {
    "use inline";
    this.active = saturatingAddU32(this.active, value);
    keepAlive(this.isActive());
  }

  subActive(this: Pinned<Loop>, value: u32): void {
    "use inline";
    this.active = Math.max(this.active - value, 0);
    keepAlive(this.isActive());
  }

  wakeup(this: Pinned<Loop>): void {
    "use inline";
    bunThreadingAfterTasks(() => {
      this.isWoken = true;
    });
  }

  tick(this: Pinned<Loop>): void {
    this.turns = wrapU64(this.turns + 1n);
    threadPoolRunUntil(() => this.isWoken);
    this.isWoken = false;
  }

  tickWithTimeout(this: Pinned<Loop>, longest: Timespec | null, given: u64): void {
    "use inline";
    turnLoopWithin(longest !== null ? Number(longest.ms()) : floatOf(0x7ff0000000000000n));
  }

  tickWithoutIdle(this: Pinned<Loop>): void {
    "use inline";
    this.turns = wrapU64(this.turns + 1n);
    runWhatIsReady();
    while (threadPoolFinishParsers()) {}
    runOnce();
    this.isWoken = false;
  }
}

let THE_HERE: PerThread<Pinned<LocalKey<Pinned<Loop>>> | null> = null;
function THE(): Pinned<LocalKey<Pinned<Loop>>> {
  return (THE_HERE ??= pinned(new LocalKey<Pinned<Loop>>(atFirst())));
}

function atFirst(): Pinned<Loop> {
  return Loop.default();
}
