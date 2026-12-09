"use on demand";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { letters, u64 } from "dough";
import { trim } from "../../bun-alloc/index.ts";
import { type Headers, multiArrayListItemsName, multiArrayListItemsValue } from "../../http-types/etag.ts";
import { Method } from "../../http-types/method.ts";
import { ifMatch, ifNoneMatch } from "../../http-types/mime-type.ts";
import type { AnyServer } from "../../model/runtime/server.ts";
import type { Reply } from "../../model/uws-sys/response.ts";
import { parseHttpDate } from "../jsc-hooks.ts";
import { type Result, ResultKind } from "./range-request.ts";
import { type AnyRequest, anyRequestHeader } from "../../uws-sys/request.ts";

/** The headers of a route's `Response`, and the server's Alt-Svc. */
export function writeRouteHeaders(headers: Pinned<Headers>, server: AnyServer | null, resp: Pinned<Reply>): void {
  const entries = headers.entries;
  const names = multiArrayListItemsName(entries);
  const values = multiArrayListItemsValue(entries);
  const buf = headers.buf.bytes();
  const count = Math.min(names.length, values.length);
  for (let i = 0; i < count; i++) {
    const name = names[i];
    const value = values[i];
    resp.writeHeader(buf.subarray(name.offset, name.offset + name.length), buf.subarray(value.offset, value.offset + value.length));
  }
}

/**
 * RFC 9110 §13.2.2 precondition evaluation for a GET/HEAD file response.
 * Order: (1) If-Match, else (2) If-Unmodified-Since; then (3) If-None-Match,
 * else (4) If-Modified-Since. Steps 1/2 yield 412 on failure and must run
 * before steps 3/4 can yield 304. Preconditions only apply when the selected
 * representation would otherwise be 200 (§13.1.1).
 * Step 5, If-Range, is already applied to `range` by `RangeRequest::from_request`.
 */
export function statusForPreconditions(
  req: AnyRequest,
  method: Method,
  baseStatus: u16,
  etag: Bytes | null,
  lastModifiedMs: () => u64 | null,
  range: Result,
): u16 {
  if ((method === Method.HEAD || (method as Method) === Method.GET) && baseStatus === 200) {
    const im = anyRequestHeader(req, letters("if-match"));
    if (im !== null && im.length !== 0) {
      if (!ifMatch(etag, im)) return 412;
    } else {
      const reqHeader = anyRequestHeader(req, letters("if-unmodified-since"));
      const ius = reqHeader !== null ? parseHttpDate(reqHeader) : null;
      if (ius !== null) {
        const lm = lastModifiedMs();
        if (lm !== null && lm / 1000n > ius / 1000n) return 412;
      }
    }
    const inm = anyRequestHeader(req, letters("if-none-match"));
    if (inm !== null && inm.length !== 0) {
      // No stored ETag: only `*` can match (§13.1.2).
      const matched = etag !== null ? ifNoneMatch(etag, inm) : isText(trim(inm, letters(" \t")), "*");
      if (matched) return 304;
    } else {
      const reqHeader = anyRequestHeader(req, letters("if-modified-since"));
      const ims = reqHeader !== null ? parseHttpDate(reqHeader) : null;
      if (ims !== null) {
        // Did not match: fall through to Range/200 without consulting IMS.
        // Compare at second precision: the Last-Modified we emit is
        // second-granular (HTTP-date), so a sub-second mtime would never
        // satisfy `<=` against the client's echoed value otherwise.
        const lm = lastModifiedMs();
        if (lm !== null && lm / 1000n <= ims / 1000n) return 304;
      }
    }
  }
  switch (range.kind) {
    case ResultKind.Unsatisfiable:
      return 416;
    case ResultKind.Satisfiable:
      return 206;
    case ResultKind.None:
      return baseStatus;
  }
}
