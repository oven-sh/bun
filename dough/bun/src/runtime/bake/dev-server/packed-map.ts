"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Rc } from "../../../model/alloc/rcs/rc.ts";
import type { Chunk } from "../../../sourcemap/chunk.ts";

/**
 * `PackedMap.endState` — only the two fields the bundler needs to thread
 * between chunks (generated_column is always 0 because minification is off,
 * generated_line is recomputed per concatenation).
 */
class EndState implements Value {
  constructor(
    readonly originalLine: i32,
    readonly originalColumn: i32,
  ) {}
}

/** Packed source mapping data for a single file. */
export class PackedMap implements Value {
  constructor(
    /**
     * Allocated by `dev.arena()`. Access with `.vlq()`.
     * Stored to allow lazy construction of source map files.
     */
    readonly vlq_: Bytes,
    /**
     * The bundler runs quoting on multiple threads, so it only makes sense
     * to preserve that effort for concatenation and re-concatenation.
     */
    readonly escapedSource: Bytes,
    readonly endState: EndState,
  ) {}

  static newNonEmpty(chunk: Pinned<Chunk>, escapedSource: Bytes): Pinned<Rc<PackedMap, Gc<Ref<PackedMap>>>> {
    const buffer = chunk.buffer;
    return Rc.of<PackedMap, Gc<Ref<PackedMap>>>(
      boxed(new PackedMap(buffer.toOwnedSlice(), escapedSource, new EndState(chunk.endState.originalLine, chunk.endState.originalColumn))),
    );
  }

  memoryCost(): usize {
    return this.vlq_.length + this.escapedSource.length + 40;
  }
}

export function sharedDefault(): PackedMapShared {
  return { kind: SharedKind.None };
}

/**
 * HTML, CSS, Assets, and failed files do not have source maps. These cases
 * should never allocate an object. There is still relevant state for these
 * files to encode, so a tagged union is used.
 *
 * An SoA split buys nothing for a 2-word payload (and `MultiArrayElement`
 * cannot be derived for an enum), so callers store `Vec<Shared>`.
 */
export const enum SharedKind {
  Some,
  None,
  LineCount,
}
export type PackedMapShared =
  | { readonly kind: SharedKind.Some; readonly value: Pinned<Rc<PackedMap, Gc<Ref<PackedMap>>>> }
  | { readonly kind: SharedKind.None }
  | { readonly kind: SharedKind.LineCount; readonly value: u32 };

export function sharedGet(self: PackedMapShared): PackedMap | null {
  "use inline";
  if (self.kind === SharedKind.Some) return self.value.it.value.value;
  return null;
}

export function sharedTake(self: Ref<PackedMapShared>): Pinned<Rc<PackedMap, Gc<Ref<PackedMap>>>> | null {
  "use inline";
  const other = self.value;
  self.value = { kind: SharedKind.None } as PackedMapShared;
  if (other.kind === SharedKind.Some) return other.value;
  // Only the `Some` arm consumes the value, so restore the
  // original on miss.
  self.value = other as PackedMapShared;
  return null;
}

export function sharedMemoryCost(self: PackedMapShared): usize {
  "use inline";
  if (self.kind === SharedKind.Some) return self.value.it.value.value.memoryCost();
  return 0;
}

export function sharedClone(self: PackedMapShared): PackedMapShared {
  switch (self.kind) {
    case SharedKind.Some:
      return { kind: SharedKind.Some, value: Rc.another(self.value.it) };
    case SharedKind.None:
      return { kind: SharedKind.None };
    case SharedKind.LineCount:
      return { kind: SharedKind.LineCount, value: self.value };
  }
}
