"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { pinned } from "../../rust/vec.ts";
import { subarray } from "dough";
import { argv, bunOptionsArgc } from "../bun-core/util.ts";

export function argIterLastIsFromBunOptions<T extends ArgIter>(self: T): boolean {
  "use inline";
  if ("lastIsFromBunOptions" in self) return self.lastIsFromBunOptions();
  return lastIsFromBunOptions(self);
}

export type ArgIter = OsIterator | SliceIterator;

/** Returns true if the arg that `next` returned last came from `BUN_OPTIONS`. */
function lastIsFromBunOptions(self: Pinned<SliceIterator>): boolean {
  return false;
}

/**
 * Pop the first element of `remain`, advancing the slice. Shared body for
 * `SliceIterator.next` / `OsIterator.next`.
 */
function popFirst(remain: Ref<Lasting<Bytes[]>>): Bytes | null {
  "use inline";
  if (remain.value.length === 0) return null;
  const res = remain.value[0];
  remain.value = subarray(remain.value, 1);
  return res;
}

/**
 * An argument iterator which iterates over a slice of arguments.
 * This implementation does not allocate.
 */
export class SliceIterator implements Value {
  constructor(public remain: Lasting<Bytes[]>) {}

  argIterRemain(this: Pinned<SliceIterator>): Lasting<Bytes[]> {
    return this.remain;
  }

  static new(words: Lasting<Bytes[]>): Pinned<SliceIterator> {
    return new SliceIterator(words);
  }

  next(this: Pinned<SliceIterator>): Bytes | null {
    const ref = new Ref<Lasting<Bytes[]>>(this.remain);
    const result = popFirst(ref);
    this.remain = ref.value;
    return result;
  }

  argIterNext(this: Pinned<SliceIterator>): Bytes | null {
    return this.next();
  }
}

/**
 * An argument iterator which wraps the ArgIterator in ::std.
 * On windows, this iterator allocates.
 */
export class OsIterator implements Value {
  constructor(public remain: Lasting<Bytes[]>) {}

  argIterRemain(this: Pinned<OsIterator>): Lasting<Bytes[]> {
    return this.remain;
  }

  static init(): Pinned<OsIterator> {
    const res = pinned(new OsIterator(osArgv()));
    // Consume argv[0] (the executable path).
    res.next();
    return res;
  }

  next(this: Pinned<OsIterator>): Bytes | null {
    const ref = new Ref<Lasting<Bytes[]>>(this.remain);
    const result = popFirst(ref);
    this.remain = ref.value;
    return result;
  }

  argIterNext(this: Pinned<OsIterator>): Bytes | null {
    return this.next();
  }

  lastIsFromBunOptions(this: Pinned<OsIterator>): boolean {
    // The order is argv[0], then the `BUN_OPTIONS` tokens, then what the user typed.
    return osArgv().length - this.remain.length <= 1 + bunOptionsArgc();
  }
}

/**
 * Process argv as a `&'static` slice of `&'static [u8]` — the process-global
 * view that includes `BUN_OPTIONS` injection.
 *
 * This used to project `&ZStr → &[u8]` through a `OnceLock<Vec<&[u8]>>`,
 * which (a) allocated a Vec on the `--version` startup path and (b) emitted a
 * distinct `OnceLock<Vec<&[u8]>>::initialize` / `Once.call_once_force`
 * monomorphisation that perf showed faulting in its own 4 KB `.text` page.
 * `ZStr` is `#[repr(transparent)]` over `[u8]`, so `&ZStr` and
 * `&[u8]` are layout-identical fat pointers — reinterpret the process-static
 * `[&ZStr]` view in place: zero alloc, zero lazy-init shim, zero extra
 * `.text`.
 */
function osArgv(): Lasting<Bytes[]> {
  "use inline";
  const z = argv();
  return subarray(z, 0);
}
