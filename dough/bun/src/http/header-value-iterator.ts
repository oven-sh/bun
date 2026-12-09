"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { ch, letters } from "dough";
import { trim } from "../bun-alloc/index.ts";
import { eqlCaseInsensitiveAsciiCheckLength } from "../bun-core/index.ts";
import { immutableIndexOfChar } from "../bun-core/string/immutable.ts";
import { Encoding, encodingFromToken } from "../http-types/encoding.ts";
import { ErrorKind, ThrownHttpErrorError } from "./error.ts";

/** Iterates comma-separated HTTP header list tokens, trimming OWS and skipping empties. */
export class HeaderValueIterator implements Value {
  constructor(public remaining: Bytes) {}

  static init(input: Bytes): Pinned<HeaderValueIterator> {
    "use inline";
    return new HeaderValueIterator(trim(input, letters(" \t")));
  }

  next(this: Pinned<HeaderValueIterator>): Bytes | null {
    for (;;) {
      while (this.remaining.length > 0 && this.remaining[0] === 44) {
        const rest = this.remaining.subarray(1);
        this.remaining = rest;
      }
      if (this.remaining.length === 0) return null;
      const end = immutableIndexOfChar(this.remaining, ch(",")) ?? this.remaining.length;
      const token = trim(this.remaining.subarray(0, end), letters(" \t"));
      this.remaining = this.remaining.subarray(end);
      if (token.length !== 0) return token;
    }
  }
}

/** RFC 9112 §6.1: `chunked`, if present, must be the final coding. Called once per field line. */
export function foldTransferEncoding(value: Bytes, coding: Ref<Encoding>): void {
  const iterator = HeaderValueIterator.init(value);
  for (let token = iterator.next(); token !== null; token = iterator.next()) {
    if (coding.value === Encoding.Chunked) throw new ThrownHttpErrorError({ kind: ErrorKind.UnsupportedTransferEncoding });
    const encoding = encodingFromToken(token);
    if (encoding !== null && encoding === Encoding.Chunked) coding.value = Encoding.Chunked;
    else if (encoding === null) throw new ThrownHttpErrorError({ kind: ErrorKind.UnsupportedTransferEncoding });
  }
}

/** `Some(false)` if any token is `close` (wins), `Some(true)` if `keep-alive`, else `null`. */
export function connectionHeaderKeepAlive(value: Bytes): boolean | null {
  let keepAlive: boolean | null = null;
  const iterator = HeaderValueIterator.init(value);
  for (let token = iterator.next(); token !== null; token = iterator.next()) {
    if (eqlCaseInsensitiveAsciiCheckLength(token, letters("close"))) return false;
    if (eqlCaseInsensitiveAsciiCheckLength(token, letters("keep-alive"))) keepAlive = true as boolean | null;
  }
  return keepAlive;
}
