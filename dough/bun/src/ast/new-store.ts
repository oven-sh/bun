"use on demand";
import { Ref } from "../../rust/core.ts";
import { boxed } from "../../rust/pointers.ts";
import type { BackRef2 } from "../ptr/index.ts";

/**
 * Back-reference to the `ASTMemoryAllocator` installed by the
 * enclosing `ASTMemoryAllocatorScope` stack frame. Stored as
 * `Option<BackRef>` (vs. raw `*mut`) so `append()` can read it via
 * safe `Deref`; the back-reference invariant (pointee outlives every
 * copy) is upheld by `ASTMemoryAllocatorScope::{enter,exit}`, which
 * always restores the previous value before its frame returns.
 */
let AST_STMT_DATA_STORE_MEMORY_ALLOCATOR_HERE: PerThread<Gc<Ref<BackRef2 | null>> | null> = null;
function MEMORY_ALLOCATOR(): Gc<Ref<BackRef2 | null>> {
  return (AST_STMT_DATA_STORE_MEMORY_ALLOCATOR_HERE ??= boxed(null));
}

export function memoryAllocator(): true | null {
  "use inline";
  const mine = MEMORY_ALLOCATOR();
  const backRef = mine.value;
  return backRef !== null ? backRef.asPtr() : null;
}
