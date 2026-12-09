import { sleep } from "dough";
import { ArrayBuffer } from "./typed.ts";

/** It is an `ArrayBuffer` for the library, and none for the program. */
export class SharedArrayBuffer extends ArrayBuffer {
  private origin: SharedArrayBuffer | null = null;

  $mayGrowTo(most: int): void {
    check(false);
  }

  get growable(): boolean {
    return false;
  }

  grow(length: number): void {
    throw new TypeError("SharedArrayBuffer is not growable");
  }

  slice(from: int = 0, to: int = this.$bytes.length): SharedArrayBuffer {
    return new SharedArrayBuffer(super.slice(from, to).$bytes);
  }

  $cloned(): SharedArrayBuffer {
    const made = new SharedArrayBuffer(this.$bytes);
    made.origin = this.$first();
    return made;
  }

  $first(): SharedArrayBuffer {
    return this.origin ?? this;
  }

  $show(p: $Printer): void {
    p.numbers("SharedArrayBuffer", this.$bytes);
  }

  get [Symbol.toStringTag](): string {
    return "SharedArrayBuffer";
  }
}

export function $$isUnshared<T>(x: T): boolean {
  return x instanceof ArrayBuffer && !(x instanceof SharedArrayBuffer);
}

export function $$isSameMemory(a: unknown, b: unknown): boolean {
  return a instanceof SharedArrayBuffer && b instanceof SharedArrayBuffer && a.$first() === b.$first();
}

export function $$detaches(x: unknown): boolean {
  (x as ArrayBuffer).$detach();
  return true;
}

export function $$pause(ms: number): void {
  sleep(ms);
}
