"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, lower } from "../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../rust/formatting.ts";
import { pinned } from "../../rust/vec.ts";
import { letters } from "dough";
import type { MultiArrayListHeaderEntry } from "../collections/index.ts";
import type { Headers } from "../http-types/etag.ts";
import { Protocol, type Request } from "./index.ts";
import type { Callback } from "./thread-safe-stream-buffer.ts";
import type { VecDeque } from "../model/alloc/collections/vec-deque.ts";
import type { RefPtr } from "../ptr/index.ts";
import type { GuardedBy } from "../threading/guarded.ts";
import type { InternalSocket } from "../uws-sys/socket.ts";

/** The first request, or the one that follows a redirect, before it is sent. */
export class Hop implements Value {
  unused: u8 = 0;
}

/** Of a connection, which keeps them for the requests that follow. */
export class Endpoints implements Value {
  unused: u8 = 0;
}

export const enum EventKind {
  /** No open connection serves the request. */
  Connecting,
  HeadSent,
  BodyChunkSent,
  BodySent,
  /** A stream has written all that `Content-Length` announced. The response may be complete before it ends. */
  DeclaredLengthSent,
  ResponseHead,
  /** Not decompressed. */
  BodyChunkReceived,
  ResponseEnd,
  /** The request waits for `RequestTrace.followRedirect`, or to be aborted. */
  Redirect,
}
export type Event =
  | { readonly kind: EventKind.Connecting }
  | { readonly kind: EventKind.HeadSent }
  | { readonly kind: EventKind.BodyChunkSent }
  | { readonly kind: EventKind.BodySent }
  | { readonly kind: EventKind.DeclaredLengthSent }
  | { readonly kind: EventKind.ResponseHead }
  | { readonly kind: EventKind.BodyChunkReceived }
  | { readonly kind: EventKind.ResponseEnd }
  | { readonly kind: EventKind.Redirect };

class RequestTrace implements Value {
  constructor(
    /** No other lock is taken while this one is held. */
    readonly state: Inline<Pinned<GuardedBy<Pinned<State>, never>>>,
    readonly onEvent: Callback,
    readonly wantsSentChunks: boolean,
    readonly wantsReceivedChunks: boolean,
  ) {}

  /** Whether it is the only one, so that nothing is on its way to pop it. */
  push(this: Pinned<RequestTrace>, event: Event): boolean {
    using made = this.state.lock();
    const events = made.unsynchronizedValue.events;
    events.all.push(event);
    return events.all.length - events.head === 1;
  }
}

class State implements Value {
  constructor(
    readonly events: Inline<Pinned<VecDeque<Event>>>,
    public headersOfNextHop: Pinned<Headers> | null,
  ) {}
}

export class Tracing implements Value {
  constructor(
    readonly trace: Inline<Pinned<RefPtr<Pinned<RequestTrace>>>>,
    /** The caller's, while `headerEntries` has what was made of them for this hop. */
    public ownEntries: Pinned<MultiArrayListHeaderEntry> | null,
    readonly ownLen: usize,
    readonly ownDisableKeepalive: boolean,
    /** Backs `headerBuf`. It starts with the caller's, so what points there stays valid. */
    readonly buf: Inline<Pinned<Buf>>,
    readonly head: Inline<Pinned<Buf>>,
    public endpoints: Pinned<Endpoints> | null,
  ) {}

  emit(this: Pinned<Tracing>, event: Event): void {
    "use inline";
    if (this.trace.value.push(event)) this.trace.value.onEvent.getCall();
  }
}

export function endpointsOf(socket: InternalSocket): Pinned<Endpoints> {
  "use cold";
  return new Endpoints();
}

/** Without the empty line, and without what only a proxy is to read. */
export function textOfHead(request: Request, protocol: Protocol): Buf {
  "use cold";
  const isHttp = protocol === Protocol.Http1_1;
  const { method, path } = request;
  const start: Lasting<Bytes[]> = isHttp
    ? [method, letters(" "), path, letters(" HTTP/1.1\r\n")]
    : [letters(":method: "), method, letters("\r\n:scheme: https\r\n:path: "), path, letters("\r\n")];
  let sum: usize = 0;
  for (const item of start) sum += item.length;
  const all = request.headers;
  let sum2: usize = 0;
  for (const item of all) sum2 += item.name.length + 4 + item.value.length;
  const text = pinned(new Buf(sum + sum2 + 10));
  for (const part of start) text.add(part);
  for (const header of request.headers) {
    const name = header.name;
    if (isHttp) {
      text.add(name);
    } else if (eqIgnoreAsciiCase(name, letters("host"))) {
      text.addText(":authority");
    } else {
      if (eqIgnoreAsciiCase(name, letters("connection")) || eqIgnoreAsciiCase(name, letters("transfer-encoding"))) continue;
      for (const item of name) text.push(lower(item));
    }
    text.addShort(0x203an, 2);
    text.add(header.value);
    text.addShort(0xa0dn, 2);
  }
  return text.moved();
}
