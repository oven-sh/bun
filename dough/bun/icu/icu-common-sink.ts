// Made by tools/from-rust/bun.sh.
import { copyOver, subarray } from "dough";
import { Vec, pinned, roomy } from "../rust/vec.ts";
import { saturatingAddUsize } from "../rust/formatting.ts";
import { MAX_STRING_CAPACITY } from "./constants.ts";
import { U_MEMORY_ALLOCATION_ERROR } from "./constants-3.ts";
import { CheckedArraySinkU16 } from "./records-2.ts";
import { SinkState } from "./records-9.ts";
import { ThrownUErrorCode, WritableAlias } from "./records-11.ts";
import { fnsCopyAt_U16 } from "./icu-common-slice-ext.ts";

/** Ignores a value above U+10FFFF. A surrogate is written like any other code point. */
export function textSinkAddCodePoint_CheckedArraySinkU16U16(self: Pinned<CheckedArraySinkU16>, c: u32): void {
  "use inline";
  if (c <= 0xffff) {
    checkedArraySinkAdd_U16(self, c & 0xffff);
    return;
  }
  if (c >= 0x10000 && c <= 0x10ffff) {
    checkedArraySinkAddAll_U16(self, [((c >>> 10) + 55232) & 0xffff, (c & 0x3ff) | 56320]);
    return;
  }
}

/** Ignores a value above U+10FFFF. A surrogate is written like any other code point. */
export function textSinkAddCodePoint_VecU16U16(self: Pinned<Vec<u16>>, c: u32): void {
  "use inline";
  if (c <= 0xffff) {
    self.push(c & 0xffff);
    return;
  }
  if (c >= 0x10000 && c <= 0x10ffff) {
    self.pushAll(((c >>> 10) + 55232) & 0xffff, (c & 0x3ff) | 56320);
    return;
  }
}

/** Ignores a value above U+10FFFF. A surrogate is written like any other code point. */
export function textSinkAddCodePoint_WritableAliasU16(self: Pinned<WritableAlias>, c: u32): void {
  "use inline";
  if (c <= 0xffff) {
    writableAliasAddAll(self, [c & 0xffff]);
    return;
  }
  if (c >= 0x10000 && c <= 0x10ffff) {
    writableAliasAddAll(self, [((c >>> 10) + 55232) & 0xffff, (c & 0x3ff) | 56320]);
    return;
  }
}

export function vecGetBuffer(self: Pinned<Vec<u16>>, count: usize): [Lasting<u16[]>, Pinned<Vec<u16>>] {
  "use inline";
  self.reserve(count);
  const all: Lasting<u16[]> = [];
  const old = pinned(self.moved());
  self.become(new Vec<u16>());
  return [all, old];
}

export function writableAliasSetToBogus(writableAlias: Pinned<WritableAlias>): void {
  "use cold";
  const next = pinned(new Vec<u16>());
  writableAlias.len = 0;
  writableAlias.heap.become(next);
  writableAlias.state = SinkState.Bogus as SinkState;
}

export function writableAliasAsMutSlice(writableAlias: Pinned<WritableAlias>): Lasting<u16[]> {
  "use inline";
  if (writableAlias.state === SinkState.Buffer) {
    let x: Lasting<u16[]>;
    if (writableAlias.len <= writableAlias.buffer.length) {
      const value: Lasting<u16[]> = subarray(writableAlias.buffer, 0, writableAlias.len);
      x = value;
    } else {
      x = [];
    }
    return x;
  }
  return writableAlias.heap.all();
}

/** Moves the text to the heap if the buffer cannot take `count` more units. */
export function writableAliasReserveCapacity(writableAlias: Pinned<WritableAlias>, count: usize): void {
  if (writableAliasSpare(writableAlias, count) !== null) return;
  writableAliasGrowOnHeap_Fn(writableAlias, count, (given: Pinned<Vec<u16>>): void => {});
}

/** Returns the next `count` units of the buffer, or `None` if the text is not stored there or they do not fit. */
export function writableAliasSpare(writableAlias: Pinned<WritableAlias>, count: usize): Lasting<u16[]> | null {
  "use inline";
  const inBuffer = writableAlias.state === SinkState.Buffer;
  const from = writableAlias.len;
  let x: Lasting<u16[]> | null;
  if (writableAlias.len <= writableAlias.buffer.length && count <= writableAlias.buffer.length - from) {
    x = inBuffer ? subarray(writableAlias.buffer, from, from + count) : null;
  } else {
    x = null;
  }
  return x;
}

/** Moves the text to the heap if necessary, then calls `grow`, which adds up to `count` units. */
export function writableAliasGrowOnHeap_Fn(writableAlias: Pinned<WritableAlias>, count: usize, grow: (a: Pinned<Vec<u16>>) => void): void {
  "use inline";
  const needed = saturatingAddUsize(writableAlias.len, count);
  let moved: true | ThrownUErrorCode;
  if (writableAlias.state === SinkState.Heap && needed <= MAX_STRING_CAPACITY) {
    moved = true;
  } else {
    let result: true | ThrownUErrorCode;
    try {
      writableAliasSpill(writableAlias, needed);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    moved = result;
  }
  let result: true | ThrownUErrorCode;
  try {
    if (moved instanceof ThrownUErrorCode) throw moved;
    grow(writableAlias.heap);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  writableAlias.len = writableAlias.heap.length;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    writableAliasSetToBogus(writableAlias);
    throw new ThrownUErrorCode(e.error);
  }
}

export function writableAliasSpill(writableAlias: Pinned<WritableAlias>, needed: usize): void {
  "use cold";
  if (writableAlias.state === SinkState.Bogus || needed > MAX_STRING_CAPACITY) throw new ThrownUErrorCode(U_MEMORY_ALLOCATION_ERROR);
  writableAlias.heap.become(roomy<u16>(Math.max(needed, 0x100)));
  writableAlias.state = SinkState.Heap as SinkState;
  let x: Lasting<u16[]>;
  if (writableAlias.len <= writableAlias.buffer.length) {
    const value: Lasting<u16[]> = subarray(writableAlias.buffer, 0, writableAlias.len);
    x = value;
  } else {
    x = [];
  }
  writableAlias.heap.add(x);
}

export function writableAliasAppendOnHeap(writableAlias: Pinned<WritableAlias>, text: Lasting<u16[]>): void {
  "use noinline";
  let result: true | ThrownUErrorCode;
  try {
    writableAliasGrowOnHeap_Fn(writableAlias, text.length, (heap: Pinned<Vec<u16>>): void => {
      heap.add(text);
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
}

export function writableAliasAddAll(writableAlias: Pinned<WritableAlias>, text: Lasting<u16[]>): void {
  "use inline";
  const spare: Lasting<u16[]> | null = writableAliasSpare(writableAlias, text.length);
  if (spare === null) {
    writableAliasAppendOnHeap(writableAlias, text);
    return;
  }
  copyOver(spare, 0, text);
  writableAlias.len += text.length;
}

export function writableAliasAsSlice(writableAlias: Pinned<WritableAlias>): Lasting<u16[]> {
  "use inline";
  if (writableAlias.state === SinkState.Buffer) {
    let x: Lasting<u16[]>;
    if (writableAlias.len <= writableAlias.buffer.length) {
      const value: Lasting<u16[]> = subarray(writableAlias.buffer, 0, writableAlias.len);
      x = value;
    } else {
      x = [];
    }
    return x;
  }
  return writableAlias.heap.all();
}

export function writableAliasTruncate(writableAlias: Pinned<WritableAlias>, len: usize): void {
  "use inline";
  writableAlias.len = Math.min(writableAlias.len, len);
  writableAlias.heap.truncate(len);
}

export function writableAliasGetBuffer(writableAlias: Pinned<WritableAlias>, count: usize): [Lasting<u16[]>, Pinned<Vec<u16>>] {
  "use inline";
  writableAliasReserveCapacity(writableAlias, count);
  let x: [Lasting<u16[]>, Pinned<Vec<u16>>];
  if (writableAlias.state === SinkState.Buffer) {
    x = [writableAlias.buffer, pinned(new Vec<u16>())];
  } else {
    const all: Lasting<u16[]> = [];
    const old = pinned(writableAlias.heap.moved());
    writableAlias.heap.become(new Vec<u16>());
    x = [all, old];
  }
  return x;
}

export function writableAliasReleaseBuffer(writableAlias: Pinned<WritableAlias>, text: [usize, Pinned<Vec<u16>>] | null): void {
  "use inline";
  if (text === null) {
    writableAliasSetToBogus(writableAlias);
    return;
  }
  const len = text[0];
  const heap = text[1];
  writableAlias.len = len;
  if (heap.capacity() !== 0) {
    writableAlias.heap.become(heap);
    writableAlias.state = SinkState.Heap as SinkState;
    return;
  }
}

/** Call `advance` after writing to the result. */
export function checkedArraySinkUnwritten_U16(checkedArraySink: Pinned<CheckedArraySinkU16>): Lasting<u16[]> {
  "use inline";
  const at = Math.min(checkedArraySink.length, checkedArraySink.buffer.length);
  return subarray(checkedArraySink.buffer, at);
}

export function checkedArraySinkAdd_U16(checkedArraySink: Pinned<CheckedArraySinkU16>, unit: u16): void {
  "use inline";
  const at = checkedArraySink.length;
  if (at < checkedArraySink.buffer.length) checkedArraySink.buffer[at] = unit;
  checkedArraySink.length = saturatingAddUsize(checkedArraySink.length, 1);
}

export function checkedArraySinkAddAll_U16(checkedArraySink: Pinned<CheckedArraySinkU16>, text: Lasting<u16[]>): void {
  const spare: Lasting<u16[]> = checkedArraySinkUnwritten_U16(checkedArraySink);
  const fits = Math.min(text.length, spare.length);
  let x: Lasting<u16[]>;
  if (fits <= text.length) {
    const value: Lasting<u16[]> = subarray(text, 0, fits);
    x = value;
  } else {
    x = [];
  }
  fnsCopyAt_U16(spare, 0, x);
  checkedArraySink.length = saturatingAddUsize(checkedArraySink.length, text.length);
}
