"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";

/**
 * Assemble `&[T]` from a raw `(ptr, len)` pair handed across the FFI
 * boundary (C++ out-params, `extern "C"` callback args, `#[repr(C)]`
 * struct fields). Unlike a bare `from_raw_parts`, tolerates the C
 * convention of `(null, 0)` for an empty slice (Rust requires a
 * non-null, aligned pointer even at `len == 0`).
 *
 * Prefer bare `core::slice::from_raw_parts` at hot sites where `ptr` is
 * provably non-null (pointer-arith from `&self`, `NonNull.asPtr()`).
 */
export function slice(ptr: Bytes | null, len: usize): Bytes {
  "use inline";
  if (ptr === null) {
    // Hard assert: a `(null, N>0)` pair was UB under bare
    // `from_raw_parts`; silently returning `&[]` here would mask the
    // contract violation in release and let callers iterate 0 times
    // when they expect N. Fail loudly instead.
    if (len !== 0) unreachable();
    return OF_TEXT_TABLE;
  }
  return ptr.subarray(0, len);
}

/**
 * One shared, argument-free panic for the null checks above: thousands of
 * call sites inline `opaque_deref`, and a `#[track_caller]` `expect` would
 * give each its own message/location setup.
 */
export function nullHandle(): never {
  "use cold";
  unreachable();
}
