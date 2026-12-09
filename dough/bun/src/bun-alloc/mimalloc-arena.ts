"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Vec } from "../../rust/vec.ts";
import { latin1 } from "dough";

/**
 * `bumpalo::collections::String` parity — a UTF-8 buffer backed by the arena.
 * Thin newtype over `Vec<u8, &'a MimallocArena>` so `write!` works and
 * `intoBumpStr()` leaks into the arena.
 */
export class ArenaString implements Value {
  constructor(readonly buf: Inline<Pinned<Buf>>) {}

  static newIn(): Pinned<ArenaString> {
    return new ArenaString(new Buf());
  }

  /** `bumpalo::collections::String.intoBumpStr` parity. */
  intoBumpStr(this: Pinned<ArenaString>): string {
    "use inline";
    const bytes = vecIntoBumpSlice(this.buf);
    return latin1(bytes);
  }

  writeStr(this: Pinned<ArenaString>, s: string): true | null {
    "use inline";
    this.buf.addText(s);
    return true;
  }
}

export function vecIntoBumpSlice(self: Pinned<Buf>): Bytes {
  return self.bytes();
}

export function babyVecIntoBumpSlice<T>(self: Pinned<Vec<T>>): Lasting<T[]> {
  return self.all();
}

export function babyVecIntoBumpSlice_U8(self: Pinned<Buf>): Bytes {
  return self.bytes();
}

export function babyVecIntoBumpSliceMut<T>(self: Pinned<Vec<T>>): Lasting<T[]> {
  return self.all();
}
