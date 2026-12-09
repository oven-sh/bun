"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { staleBytes } from "dough";
import { LocalKey2 } from "../model/std/thread/local.ts";

let U8_POOL_HERE: PerThread<Pinned<LocalKey2<Pinned<Vec<Bytes>>>> | null> = null;
function U8_POOL(): Pinned<LocalKey2<Pinned<Vec<Bytes>>>> {
  return (U8_POOL_HERE ??= pinned(new LocalKey2<Pinned<Vec<Bytes>>>(__RUST_STD_INTERNAL_INIT().moved())));
}

const POOL_CAP: usize = 4;

function pathBufferWithPool(f: (a: Pinned<Vec<Bytes>>) => Bytes | null): Bytes | null | undefined {
  return f(U8_POOL().value);
}

function pathBufferWithPool_UnitFn(f: (a: Pinned<Vec<Bytes>>) => void): true | null {
  "use inline";
  f(U8_POOL().value);
  return true;
}

function __RUST_STD_INTERNAL_INIT(): Pinned<Vec<Bytes>> {
  return new Vec<Bytes>();
}

/**
 * Returns an RAII guard that derefs to `&mut T` and returns the buffer to
 * the pool on `Drop`. Replaces manual `get`/`put` pairing.
 */
function pathBufferPoolTGet(): PoolGuard {
  "use inline";
  const bytes = pathBufferWithPool(p => (p.length > 0 ? p.pop() : null));
  const bytes2 = bytes !== undefined ? bytes : null;
  const buf: Bytes = bytes2 ?? staleBytes(4096);
  return new PoolGuard(buf);
}

function pathBufferPoolTPut(buf: Bytes): void {
  "use inline";
  // Dropped when the pool is full or TLS is gone.
  pathBufferWithPool_UnitFn(p => {
    if (p.length < POOL_CAP) {
      p.push(buf);
      return;
    }
  });
}

/** RAII guard returned by `PathBufferPoolT::get()`. */
export class PoolGuard implements Value {
  constructor(public buf: Bytes) {}

  drop(this: Pinned<PoolGuard>): void {
    "use inline";
    pathBufferPoolTPut(this.buf);
  }

  [Symbol.dispose](this: Pinned<PoolGuard>): void {
    "use inline";
    this.drop();
  }
}

export function pathBufferPoolGet(): PoolGuard {
  "use noinline";
  return pathBufferPoolTGet();
}
