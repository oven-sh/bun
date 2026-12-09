"use on demand";
import { Ref } from "../../rust/core.ts";
import { boxed, defined } from "../../rust/pointers.ts";
import { JSVALUE_ZERO, type JSValue } from "../model/jsc/js-value.ts";
import { implClear, implSet } from "../model/jsc/strong.ts";

export class Strong implements Value {
  constructor(public handle: Gc<Ref<JSValue>> | null) {}

  /** Hold a strong reference to a JavaScript value. Released on `Drop`. */
  static create(value: JSValue): Pinned<Strong> {
    return new Strong(boxed(value));
  }

  get(this: Pinned<Strong>): JSValue {
    return implGet(this.handle);
  }

  /** Set a new value for the strong reference. */
  set(this: Pinned<Strong>, newValue: JSValue): void {
    implSet(this.handle, newValue);
  }
}

/**
 * Holds a strong reference to a JS value, protecting it from garbage
 * collection. When not holding a value, the strong may still be allocated.
 */
export class Optional implements Value {
  constructor(public handle: Gc<Ref<JSValue>> | null | undefined) {}

  moved(): Optional {
    return new Optional(this.handle);
  }

  swapWith(this: Pinned<Optional>, other: Pinned<Optional>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  become(this: Pinned<Optional>, other: Optional): void {
    this.handle = other.handle;
  }

  static default(): Pinned<Optional> {
    return Optional.default2();
  }

  static default2(): Pinned<Optional> {
    return new Optional(undefined);
  }

  static empty(): Pinned<Optional> {
    return new Optional(undefined);
  }

  /** Hold a strong reference to a JavaScript value. Released on `Drop` or `clear`. */
  static create(value: JSValue): Pinned<Optional> {
    "use inline";
    if (!value.isEmpty()) return new Optional(boxed(value));
    return Optional.empty();
  }

  /** Clears the value, but does not de-allocate the Strong reference. */
  clearWithoutDeallocation(this: Pinned<Optional>): void {
    "use inline";
    if (this.handle === undefined) return;
    implClear(defined(this.handle));
  }

  get(this: Pinned<Optional>): JSValue | null {
    return this.asRef();
  }

  asRef(this: Pinned<Optional>): JSValue | null {
    const impl = this.handle;
    if (impl === undefined) return null;
    const result = implGet(impl);
    if (result.isEmpty()) return null;
    return result;
  }

  swap(this: Pinned<Optional>): JSValue {
    const imp = this.handle;
    if (imp === undefined) return JSVALUE_ZERO;
    const result = implGet(defined(this.handle));
    if (result.isEmpty()) return JSVALUE_ZERO;
    implClear(defined(this.handle));
    return result;
  }

  has(this: Pinned<Optional>): boolean {
    "use inline";
    const r = this.handle;
    if (r === undefined) return false;
    return !implGet(r).isEmpty();
  }

  trySwap(this: Pinned<Optional>): JSValue | null {
    "use inline";
    const result = this.swap();
    if (result.isEmpty()) return null;
    return result;
  }

  set(this: Pinned<Optional>, value: JSValue): void {
    "use inline";
    if (this.handle === undefined) {
      if (value.isEmpty()) return;
      this.handle = boxed(value);
      return;
    }
    implSet(defined(this.handle), value);
  }
}

export function strongCellFrom(value: Pinned<Strong> | null): Pinned<Strong> | null {
  return value;
}

function implGet(self: Gc<Ref<JSValue>> | null): JSValue {
  return self!.value;
}
