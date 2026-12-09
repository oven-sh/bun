"use on demand";
import type { WTFStringImplStruct } from "../model/alloc.ts";

/**
 * A shared pointer whose reference count is managed externally; e.g., by extern functions.
 *
 * `T` must implement `ExternalSharedDescriptor`.
 */
export class ExternalShared<T_> implements Value {
  constructor(readonly ptr: T_) {}

  /** `incrementedRaw` should have already had its ref count incremented by 1. */
  static adopt<T_>(incrementedRaw: T_ | null): ExternalShared<T_> {
    return new ExternalShared<T_>(incrementedRaw!);
  }

  /** Gets the underlying pointer. This pointer may not be valid after `self` is dropped. */
  get(): T_ | null {
    return this.ptr;
  }

  /** Give up the handle without releasing its ref; the caller now owns that +1. */
  intoRaw(): T_ | null {
    return this.ptr;
  }

  clone(this: ExternalShared<Pinned<WTFStringImplStruct>>): ExternalShared<Pinned<WTFStringImplStruct>> {
    "use inline";
    wtfStringImplStructExtRef(this.ptr);
    return new ExternalShared<Pinned<WTFStringImplStruct>>(this.ptr);
  }
}

function wtfStringImplStructExtRef(this_: Pinned<WTFStringImplStruct> | null): void {
  "use inline";
}
