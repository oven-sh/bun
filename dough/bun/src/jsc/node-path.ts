"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { type Utf8Bytes, Utf8BytesKind, type Utf8WithString, utf8BytesSlice } from "../bun-core/string/index.ts";
import type { Fd } from "../bun-core/util.ts";
import type { PinnedArrayBuffer } from "./array-buffer.ts";

/**
 * `node.PathLike`. Parsed from JS it is `PathLike<'static>`; `Utf8` may
 * instead borrow Rust-side bytes for a synchronous call (`PathLike.borrowed`).
 */
export const enum PathLikeKind {
  /** Pinned for the call; also GC-rooted when parsed for an async call. */
  Buffer,
  /**
   * Always shares its WTF string's bytes (built by `sharedOrUtf8`);
   * transcoded paths are `Utf8(Owned)`.
   */
  String,
  ThreadIsolatedString,
  Utf8,
  Joined,
}
export type PathLike =
  | { readonly kind: PathLikeKind.Buffer; readonly value: Pinned<PinnedArrayBuffer> }
  | { readonly kind: PathLikeKind.String; readonly value: Pinned<Utf8WithString> }
  | { readonly kind: PathLikeKind.ThreadIsolatedString; readonly value: Pinned<Utf8WithString> }
  | { readonly kind: PathLikeKind.Utf8; readonly value: Utf8Bytes }
  | { readonly kind: PathLikeKind.Joined; readonly value: Gc<Ref<JoinedPath>> };

/** A relative path that starts at the working directory in the executable, which the system does not know. */
class JoinedPath implements Value {
  constructor(
    /** Where it leads: an absolute path. */
    readonly joined: Pinned<Buf>,
  ) {}
}

export function pathLikeBorrowed(bytes: Bytes): PathLike {
  "use inline";
  return { kind: PathLikeKind.Utf8, value: { kind: Utf8BytesKind.Borrowed, value: bytes } };
}

export function pathLikeOwned(bytes: Pinned<Buf>): PathLike {
  "use inline";
  return { kind: PathLikeKind.Utf8, value: { kind: Utf8BytesKind.Owned, value: bytes } };
}

export function pathLikeSlice(self: PathLike): Bytes {
  switch (self.kind) {
    case PathLikeKind.Buffer:
      return self.value.buffer.slice();
    case PathLikeKind.String:
      return self.value.slice();
    case PathLikeKind.ThreadIsolatedString:
      return self.value.slice();
    case PathLikeKind.Utf8:
      return utf8BytesSlice(self.value);
    case PathLikeKind.Joined:
      return self.value.value.joined.bytes();
  }
}

/** `node.PathOrFileDescriptor`. */
export const enum PathOrFileDescriptorKind {
  Fd,
  Path,
}
export type PathOrFileDescriptor =
  | { readonly kind: PathOrFileDescriptorKind.Fd; readonly value: Fd }
  | { readonly kind: PathOrFileDescriptorKind.Path; readonly value: PathLike };
