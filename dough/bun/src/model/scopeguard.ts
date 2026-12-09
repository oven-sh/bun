"use on demand";
import type { Transpiler } from "../bundler/transpiler.ts";
import type { Worker } from "../runtime/cli/test/parallel/worker.ts";

export class ScopeGuard<T, F, U = T | null> implements Value {
  constructor(
    public value: U,
    public dropfn: F | null,
  ) {}

  static intoInner(guard: Pinned<ScopeGuard<Worker, (a: Worker) => void>>): Worker {
    "use inline";
    try {
      const old = guard.value;
      guard.value = null;
      return old!;
    } finally {
      guard.drop_2();
    }
  }

  drop<T>(this: Pinned<ScopeGuard<T, (a: T) => void>>): void {
    const value = this.value;
    this.value = null;
    const dropfn = this.dropfn;
    this.dropfn = null as ((a: T) => void) | null;
    if (value !== null && dropfn !== null) dropfn(value);
  }

  [Symbol.dispose]<T>(this: Pinned<ScopeGuard<T, (a: T) => void>>): void {
    "use inline";
    this.drop();
  }

  drop_2<T>(this: Pinned<ScopeGuard<T, (a: T) => void>>): void {
    "use inline";
    const value = this.value;
    this.value = null;
    const dropfn = this.dropfn;
    this.dropfn = null as ((a: T) => void) | null;
    if (value !== null && dropfn !== null) dropfn(value);
  }

  drop_3(this: Pinned<ScopeGuard<T, () => void, true | null>>): void {
    "use inline";
    const old = this.value;
    this.value = null;
    const dropfn = this.dropfn;
    this.dropfn = null as (() => void) | null;
    if (old !== null && dropfn !== null) dropfn();
  }

  drop_4(this: Pinned<ScopeGuard<Transpiler | null, (a: Transpiler | null) => void, Transpiler | null | undefined>>): void {
    const value = this.value;
    this.value = undefined;
    const dropfn = this.dropfn;
    this.dropfn = null as ((a: Transpiler | null) => void) | null;
    if (value !== undefined && dropfn !== null) dropfn(value);
  }

  drop_5(this: Pinned<ScopeGuard<T, (a: true) => void, true | null>>): void {
    "use inline";
    const old = this.value;
    this.value = null;
    const dropfn = this.dropfn;
    this.dropfn = null as ((a: true) => void) | null;
    if (old !== null && dropfn !== null) dropfn(true);
  }
}

export function guard<U extends V, V = U | null>(v: U, dropfn: (a: U) => void): ScopeGuard<U, (a: U) => void, V> {
  "use inline";
  return new ScopeGuard<U, (a: U) => void, V>(v, dropfn);
}

export function guard_MutMimallocArenaFn(dropfn: () => void): ScopeGuard<true, () => void> {
  return new ScopeGuard<true, () => void>(true, dropfn);
}
