"use on demand";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { USIZE_MAX } from "../../rust/core.ts";
import { u64 } from "dough";
import type { StringPointer } from "../bun-core/util.ts";
import type { SendFile } from "./send-file.ts";
import type { ThreadSafeStreamBuffer } from "./thread-safe-stream-buffer.ts";
import type { RefPtr } from "../ptr/index.ts";

/**
 * Request body payload. Parameterized over `'a` so callers can hand in
 * stack-/arena-borrowed bytes without erasing the lifetime to `&'static`
 * at every `AsyncHTTP.init` call site.
 */
export const enum HTTPRequestBodyKind {
  /** Borrowed bytes — caller guarantees they outlive the request. */
  Bytes,
  Sendfile,
  Stream,
}
export type HTTPRequestBody =
  | { readonly kind: HTTPRequestBodyKind.Bytes; readonly value: Bytes }
  | { readonly kind: HTTPRequestBodyKind.Sendfile; readonly value: Pinned<SendFile> }
  | { readonly kind: HTTPRequestBodyKind.Stream; readonly value: Pinned<Stream> };

class Stream implements Value {
  constructor(
    public buffer: Pinned<RefPtr<Pinned<ThreadSafeStreamBuffer>>> | null,
    public ended: boolean,
    readonly framing: StreamFraming,
  ) {}
}

/** Decided by the producer before the request is queued; the HTTP thread only prints it. */
export class StreamFraming implements Value {
  constructor(
    /** `Some`: `Content-Length` framing, the buffer gets exactly this many raw bytes. */
    readonly contentLength: u64 | null,
    /** Caller value (in the client's `headerBuf`) to send instead of plain `chunked`. */
    readonly transferEncoding: StringPointer | null,
  ) {}

  static default(): StreamFraming {
    return new StreamFraming(null, null);
  }
}

export function httpRequestBodyIsStream(self: HTTPRequestBody): boolean {
  "use inline";
  if (self.kind === HTTPRequestBodyKind.Stream) return true;
  return false;
}

/**
 * Borrow the in-memory byte payload, if any. `Sendfile` / `Stream` have no
 * contiguous slice and return `b""` (callers branch on the variant before
 * reaching for this).
 */
export function httpRequestBodySlice(self: HTTPRequestBody): Bytes {
  "use inline";
  if (self.kind === HTTPRequestBodyKind.Bytes) return self.value;
  return NOTHING;
}

export function httpRequestBodyLen(self: HTTPRequestBody): usize {
  "use inline";
  switch (self.kind) {
    case HTTPRequestBodyKind.Bytes:
      return self.value.length;
    case HTTPRequestBodyKind.Sendfile:
      return self.value.contentSize;
    case HTTPRequestBodyKind.Stream:
      // unknown amounts
      return USIZE_MAX;
  }
}
