"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { displayed } from "../../../rust/formatting.ts";
import { absent } from "../../../rust/system.ts";
import { quote } from "../../bun-core/fmt.ts";
import { ThrownJsError } from "../../bun-core/global.ts";
import { immutableIndexOfChar } from "../../bun-core/string/immutable.ts";
import { type CoreString, type Utf8Bytes, Utf8BytesKind, type Utf8WithString, utf8BytesSlice } from "../../bun-core/string/index.ts";
import { ERROR_CODE_INVALID_ARG_VALUE } from "../../codegen/error-code.generated.ts";
import { MarkedArrayBuffer, type PinnedArrayBuffer } from "../../jsc/array-buffer.ts";
import { type StringOrJsBytes, StringOrJsBytesKind } from "../../jsc/bindgen.ts";
import { jsGlobalObjectErr } from "../../jsc/jsglobal-object.ts";
import { type PathLike, pathLikeSlice } from "../../jsc/node-path.ts";
import { vmReportExtraMemory } from "../../jsc/vm.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import type { Tag } from "../../sys/index.ts";

/**
 * Parsed from JS it is `StringOrBuffer<'static>`; `Utf8` may instead borrow
 * Rust-side bytes for a synchronous call (`StringOrBuffer.borrowed`).
 */
export const enum StringOrBufferKind {
  String,
  ThreadIsolatedString,
  Utf8,
  /** A JS buffer borrowed for a synchronous call, or owned result bytes not yet handed to JS. */
  Buffer,
  /** A JS buffer parsed for an async call: pinned and GC-rooted until this drops. */
  PinnedBuffer,
}
export type StringOrBuffer =
  | { readonly kind: StringOrBufferKind.String; readonly value: Pinned<Utf8WithString> }
  | { readonly kind: StringOrBufferKind.ThreadIsolatedString; readonly value: Pinned<Utf8WithString> }
  | { readonly kind: StringOrBufferKind.Utf8; readonly value: Utf8Bytes }
  | { readonly kind: StringOrBufferKind.Buffer; readonly value: Pinned<MarkedArrayBuffer> }
  | { readonly kind: StringOrBufferKind.PinnedBuffer; readonly value: Pinned<PinnedArrayBuffer> };

export function stringOrBufferBorrowed(bytes: Bytes): StringOrBuffer {
  "use inline";
  return { kind: StringOrBufferKind.Utf8, value: { kind: Utf8BytesKind.Borrowed, value: bytes } };
}

export function stringOrBufferOwned(bytes: Pinned<Buf>): StringOrBuffer {
  "use inline";
  return { kind: StringOrBufferKind.Utf8, value: { kind: Utf8BytesKind.Owned, value: bytes } };
}

export function stringOrBufferSlice(self: StringOrBuffer): Bytes {
  switch (self.kind) {
    case StringOrBufferKind.String:
      return self.value.slice();
    case StringOrBufferKind.ThreadIsolatedString:
      return self.value.slice();
    case StringOrBufferKind.Utf8: {
      const str = self.value;
      return utf8BytesSlice(str);
    }
    case StringOrBufferKind.Buffer:
      return self.value.slice();
    case StringOrBufferKind.PinnedBuffer:
      return self.value.buffer.slice();
  }
}

/** Rust-owned bytes for a work-pool job. */
export function stringOrBufferOwnedIsolated(bytes: Pinned<Buf>): StringOrBuffer {
  "use inline";
  return stringOrBufferOwned(bytes);
}

/** For a work-pool job that reads the bytes. */
export function stringOrBufferThreadIsolatedString(str: CoreString): StringOrBuffer {
  "use inline";
  const isolated = sharedOrUtf8(
    str.intoUtf8WithStringThreadIsolated(),
    a => {
      return { kind: StringOrBufferKind.ThreadIsolatedString, value: a };
    },
    a => {
      return { kind: StringOrBufferKind.Utf8, value: a };
    },
  );
  return isolated;
}

/** For a synchronous call: a string encoded as `encoding`, a buffer borrowed. */
export function stringOrBufferFromStringOrJsBytes(value: StringOrJsBytes, encoding: Encoding): StringOrBuffer {
  switch (value.kind) {
    case StringOrJsBytesKind.Bytes: {
      const bytes = value.value;
      return { kind: StringOrBufferKind.Buffer, value: MarkedArrayBuffer.fromArrayBuffer(bytes.toJs()) };
    }
    case StringOrJsBytesKind.String: {
      const str = value.value;
      if (encoding === Encoding.Utf8 || str.isEmpty()) return { kind: StringOrBufferKind.String, value: str.intoUtf8WithString() };
      absent("bun_runtime::node::types::encoded");
    }
  }
}

/**
 * https://github.com/nodejs/node/blob/master/lib/buffer.js#L587
 * See `webcore::encoding` for encoding and decoding functions.
 * must match src/jsc/bindings/BufferEncodingType.h
 */
export const enum Encoding {
  Utf8,
  Ucs2,
  Utf16le,
  Latin1,
  Ascii,
  Base64,
  Base64url,
  Hex,
  /** Refer to the buffer's encoding */
  Buffer,
}

export function pathLikeOsPathKernel32(self: PathLike, syscall: Tag): Pinned<GenericPath<Pinned<HeapBackend>>> {
  "use inline";
  const sliced = pathLikeSlice(self);
  return GenericPath.fromU8(sliced);
}

/**
 * `shared(utf8)` when the UTF-8 bytes are read out of `utf8`'s WTF string
 * (costs nothing to keep both); otherwise only the transcoded copy, reported
 * to the GC, as `owned(..)`.
 */
function sharedOrUtf8(
  utf82: Pinned<Utf8WithString>,
  shared: (a: Pinned<Utf8WithString>) => StringOrBuffer,
  owned: (a: Utf8Bytes) => StringOrBuffer,
): StringOrBuffer {
  if (utf82.isShared()) return shared(utf82);
  const utf83 = utf82.intoUtf8();
  if (utf83.kind === Utf8BytesKind.Owned) {
    const transcoded = utf83.value;
    vmReportExtraMemory(transcoded.length);
  }
  return owned(utf83);
}

export function validNoNullBytes(slice: Bytes, name: string, accepts: string): void {
  if (immutableIndexOfChar(slice, 0) === null) return;
  throw new ThrownJsError(
    jsGlobalObjectErr(
      ERROR_CODE_INVALID_ARG_VALUE,
      `The argument '${name}' must be ${accepts} without null bytes. Received ${displayed(quote(slice))}`,
    ).throw(),
  );
}
