"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import type { VecLike } from "../../rust/vec.ts";

export class OutputBuffer implements Value {
  constructor(
    readonly list: Inline<Pinned<Buf>>,
    public oom: boolean,
  ) {}

  moved(): OutputBuffer {
    return new OutputBuffer(this.list.moved(), this.oom);
  }

  write(this: Pinned<OutputBuffer>, data: Bytes): void {
    "use inline";
    if (this.oom) return;
    this.list.reserve(data.length);
    this.list.add(data);
  }

  writeByte(this: Pinned<OutputBuffer>, b: u8): void {
    "use inline";
    if (this.oom) return;
    this.list.reserve(1);
    this.list.push(b);
  }
}

/**
 * Grow `buf` by `data` without aborting on allocation failure; the failure
 * is recorded in `oom` and further writes become no-ops.
 */
export function tryExtend(oom: Ref<boolean>, buf: Pinned<Buf>, data: Bytes): void {
  "use inline";
  if (oom.value) return;
  buf.reserve(data.length);
  buf.add(data);
}

/** `tryExtend` for a single element. */
export function tryPush<T, U extends VecLike<T>>(oom: boolean, vec: Pinned<U>, value: T): boolean {
  "use inline";
  if (oom) return oom;
  vec.reserve(1);
  vec.push(value);
  return oom;
}
