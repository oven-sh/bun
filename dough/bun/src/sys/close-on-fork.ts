"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, failureOf } from "../../rust/core.ts";
import { takeLock } from "../../rust/threads.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { Ordered, spin } from "dough";
import { type Fd, newMutex } from "../bun-core/util.ts";
import { ThrownSysErrorError } from "./error.ts";
import { close, openat } from "./index.ts";

class PendingFork implements Value {
  readonly hasClosedFdsAt: Inline<Lasting<boolean[]>, 1>;

  get hasClosedFds(): boolean {
    return this.hasClosedFdsAt[0];
  }

  set hasClosedFds(x: boolean) {
    this.hasClosedFdsAt[0] = x;
  }

  constructor(
    /** Set by a `vfork` child, which shares this memory until its exec. Otherwise set once it has been started. */
    hasClosedFds: boolean,
  ) {
    this.hasClosedFdsAt = [hasClosedFds];
  }
}

class State implements Value {
  constructor(
    readonly fds: Pinned<Vec<i32>>,
    readonly pendingForks: Pinned<Vec<Pinned<PendingFork>>>,
  ) {}
}

const STATE: Gc<Ref<State>> = new Ref<State>(newMutex<State>(new State(pinned(new Vec<i32>()), pinned(new Vec<Pinned<PendingFork>>()))));

function updateFds(update: (a: Pinned<Vec<i32>>) => Pinned<File>): Pinned<File> {
  takeLock();
  const hasClosedFds = (it: Pinned<PendingFork>): boolean => {
    return Ordered.load(it.hasClosedFdsAt, 0);
  };
  while (!STATE.value.pendingForks.all().every(x => hasClosedFds(x))) spin();
  return update(STATE.value.fds);
}

function updateFds_UnitFn(update: (a: Pinned<Vec<i32>>) => void): void {
  takeLock();
  const hasClosedFds = (it: Pinned<PendingFork>): boolean => {
    return Ordered.load(it.hasClosedFdsAt, 0);
  };
  while (!STATE.value.pendingForks.all().every(x => hasClosedFds(x))) spin();
  update(STATE.value.fds);
}

export class File implements Value {
  constructor(public value: Fd) {}

  static openat(directory: Fd, path: Bytes, flags: i32, mode: u32): Pinned<File> {
    "use inline";
    return updateFds(fds => {
      const fd = openat(directory, path, flags, mode);
      fds.push(fd);
      return new File(fd);
    });
  }

  drop(this: Pinned<File>): void {
    updateFds_UnitFn(fds => {
      failureOf(() => close(this.value), ThrownSysErrorError);
      fds.retain(it => it !== this.value);
    });
  }

  [Symbol.dispose](this: Pinned<File>): void {
    "use inline";
    this.drop();
  }
}
