"use on demand";
import { Buf, zeros } from "../../../rust/buf.ts";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { USIZE_MAX, unreachable } from "../../../rust/core.ts";
import { flattened } from "../../../rust/rare.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { trim } from "../../bun-alloc/index.ts";
import { rawSliceIsEmpty } from "../../bun-core/global.ts";
import { copyLowercaseIfNeeded, eqlCaseInsensitiveAsciiiCheckLength } from "../../bun-core/string/immutable.ts";
import { Indexing } from "../../hpack/encoder.ts";
import { MAX_FIELD_LEN } from "../../hpack/index.ts";
import { DEFAULT_WINDOW_SIZE, sendWindowAvailable, sendWindowConsume } from "../../http-types/h2/flow-control.ts";
import { CONNECTION_PREFACE, END_HEADERS, END_STREAM, FrameType } from "../../http-types/h2/frame.ts";
import { entry } from "../../http-types/h2/settings.ts";
import { ErrorKind, ThrownHttpErrorError } from "../error.ts";
import { LOCAL_INITIAL_WINDOW_SIZE, LOCAL_MAX_HEADER_LIST_SIZE, WRITE_BUFFER_HIGH_WATER } from "../h2-client.ts";
import type { ClientSession } from "./client-session.ts";
import type { Stream } from "./stream.ts";
import { HTTPRequestBodyKind } from "../httprequest-body.ts";
import type { HTTPClient, InFlightRequest, Request } from "../index.ts";
import { HTTPStage } from "../internal-state.ts";
import { slice } from "../../opaque/index.ts";
import { aliasableBoxAsPtr_H2ClientStreamStream } from "../../ptr/index.ts";

export function writePreface(session: ClientSession): void {
  session.queue(CONNECTION_PREFACE);
  const settings = entry(2 + 0, 0);
  const settings2 = entry(4 + 0, LOCAL_INITIAL_WINDOW_SIZE);
  const settings3 = entry(6 + 0, LOCAL_MAX_HEADER_LIST_SIZE);
  session.writeFrame(FrameType.Settings, 0, 0, flattened([settings, settings2, settings3]));
  // Connection-level window starts at 64 KiB regardless of SETTINGS;
  // open it to match the per-stream window so the first response isn't
  // throttled before our first WINDOW_UPDATE.
  session.writeWindowUpdate(0, LOCAL_INITIAL_WINDOW_SIZE - DEFAULT_WINDOW_SIZE);
  session.prefaceSent = true;
}

/**
 * One classification pass per request header replaces a dozen case-insensitive
 * string compares. Names are lowercased once (required for the wire anyway),
 * then dispatched by length+content.
 */
const enum RequestHeader {
  /** RFC 9113 §8.2.2 hop-by-hop: never forwarded. */
  Drop,
  /** Promoted to `:authority`, then dropped. */
  Host,
  /** Forwarded only if value is exactly "trailers". */
  Te,
  /** Dropped under Expect: 100-continue (body may be abandoned). */
  ContentLength,
  /** Triggers awaiting_continue when value is "100-continue". */
  Expect,
  /** Forwarded with HPACK never-index so they don't enter the dynamic table. */
  Sensitive,
}

function classifyRequestHeader(name: Bytes): RequestHeader | null {
  if (isText(name, "connection")) return RequestHeader.Drop;
  if (isText(name, "keep-alive")) return RequestHeader.Drop;
  if (isText(name, "proxy-connection")) return RequestHeader.Drop;
  if (isText(name, "transfer-encoding")) return RequestHeader.Drop;
  if (isText(name, "upgrade")) return RequestHeader.Drop;
  if (isText(name, "host")) return RequestHeader.Host;
  if (isText(name, "te")) return RequestHeader.Te;
  if (isText(name, "content-length")) return RequestHeader.ContentLength;
  if (isText(name, "expect")) return RequestHeader.Expect;
  if (isText(name, "authorization")) return RequestHeader.Sensitive;
  if (isText(name, "cookie")) return RequestHeader.Sensitive;
  if (isText(name, "set-cookie")) return RequestHeader.Sensitive;
  return null;
}

/** `Err` leaves the connection and its HPACK table as they were: nothing of the request was queued. */
export function writeRequest(session: ClientSession, client: Pinned<HTTPClient>, stream: Pinned<Stream>, request: Request): void {
  const fits = (name: Bytes, value: Bytes): boolean => name.length + value.length <= MAX_FIELD_LEN;
  let authority = client.url.host;
  let hasExpectContinue: boolean = false;
  const lowerBuf = zeros(256);
  for (const h of request.headers) {
    if (!fits(h.name, h.value)) throw new ThrownHttpErrorError({ kind: ErrorKind.UnableToEncode });
    // Pre-lowercase for the case-insensitive lookup.
    let lname: Bytes;
    if (h.name.length > 0x100) {
      // long names can't match any of the short keys above
      continue;
    }
    lname = copyLowercaseIfNeeded(h.name, lowerBuf);
    const kind = classifyRequestHeader(lname);
    if (kind === null) continue;
    if (kind === RequestHeader.Host) authority = h.value;
    else if (kind === RequestHeader.Expect) hasExpectContinue = eqlCaseInsensitiveAsciiiCheckLength(h.value, letters("100-continue"));
  }
  const path = request.path.length === 0 ? letters("/") : request.path;
  const pseudoHeaders: [[Bytes, Bytes], [Bytes, Bytes], [Bytes, Bytes], [Bytes, Bytes]] = [
    [letters(":method"), request.method],
    [letters(":scheme"), letters("https")],
    [letters(":authority"), authority],
    [letters(":path"), path],
  ];
  const bytess: Lasting<[Bytes, Bytes][]> = [pseudoHeaders[0], pseudoHeaders[1], pseudoHeaders[2], pseudoHeaders[3]];
  if (!bytess.every(x => fits(x[0], x[1]))) throw new ThrownHttpErrorError({ kind: ErrorKind.UnableToEncode });
  // `writeHeaderBlock` takes `&mut *session`, so the scratch Vec moves out for the call.
  const encoded = pinned(session.encodeScratch.taken());
  encoded.length = 0;
  const block = session.encoder.block(encoded);
  for (const item of [pseudoHeaders[0], pseudoHeaders[1], pseudoHeaders[2], pseudoHeaders[3]] as const) {
    const name = item[0];
    block.field(name, item[1], Indexing.Allowed);
  }
  for (const h of request.headers) {
    let heap: Pinned<Buf>;
    // §8.2.1: field names MUST be lowercase on the wire. copy_lowercase_if_needed
    // returns the input slice unchanged when it's already lowercase, so
    // the common (Fetch-normalised) case is zero-copy.
    let name: Bytes;
    if (h.name.length <= 0x100) {
      name = copyLowercaseIfNeeded(h.name, lowerBuf);
    } else {
      heap = Buf.filled(h.name.length, 0);
      name = copyLowercaseIfNeeded(h.name, heap.bytes());
    }
    let indexing = Indexing.Allowed;
    const kind = classifyRequestHeader(name);
    if (kind !== null) {
      switch (kind) {
        case RequestHeader.Drop:
        case RequestHeader.Host:
          continue;
        case RequestHeader.Te:
          if (!eqlCaseInsensitiveAsciiiCheckLength(trim(h.value, letters(" \t")), letters("trailers"))) continue;
          break;
        case RequestHeader.ContentLength:
          if (hasExpectContinue) continue;
          break;
        case RequestHeader.Sensitive:
          indexing = Indexing.Never;
          break;
        default:
          break;
      }
    }
    block.field(name, h.value, indexing);
  }
  // request_body points into original_request_body.bytes (lives in client.state).
  const body = client.state.requestBody;
  const hasInlineBody = client.state.originalRequestBody.kind === HTTPRequestBodyKind.Bytes && !rawSliceIsEmpty(body);
  const isStreaming = client.state.originalRequestBody.kind === HTTPRequestBodyKind.Stream;
  if (hasExpectContinue && (hasInlineBody || isStreaming)) stream.awaitingContinue = true;
  writeHeaderBlock(session, stream.id, encoded.bytes(), !hasInlineBody && !isStreaming);
  if (encoded.room.length <= 0x10000) session.encodeScratch.become(encoded);
  if (hasInlineBody) {
    stream.pendingBody = body;
    writeBody(session, client, stream, USIZE_MAX);
  } else if (!isStreaming) {
    stream.sentEndStream();
  }
}

function writeHeaderBlock(session: ClientSession, streamId: u32, block: Bytes, endStream: boolean): void {
  const max = session.remoteMaxFrameSize;
  let remaining = block;
  let first: boolean = true;
  for (;;) {
    const chunk = remaining.subarray(0, Math.min(remaining.length, max));
    remaining = remaining.subarray(chunk.length);
    const last = remaining.length === 0;
    let frameFlags: u8 = 0;
    if (last) frameFlags |= END_HEADERS;
    if (first && endStream) frameFlags |= END_STREAM;
    session.writeFrame(first ? FrameType.Headers : FrameType.Continuation, frameFlags, streamId, chunk);
    first = false;
    if (last) return;
  }
}

/**
 * Frame `data` into DATA frames respecting `remoteMaxFrameSize` and
 * both flow-control windows. Returns bytes consumed; END_STREAM is set
 * on the final frame only when `endStream` and all of `data` fit.
 */
function writeDataWindowed(session: ClientSession, stream: Pinned<Stream>, data: Bytes, endStream: boolean, cap: usize): usize {
  let remaining = data;
  let consumed: usize = 0;
  for (;;) {
    const window = Math.min(sendWindowAvailable(stream.sendWindow), sendWindowAvailable(session.connSendWindow));
    if (remaining.length !== 0 && window === 0) break;
    // Socket-side backpressure: don't keep memcpy'ing into write_buffer
    // once it's past the high-water mark — onWritable resumes us.
    if (remaining.length !== 0 && session.writeBuffer.size() >= WRITE_BUFFER_HIGH_WATER) break;
    if (consumed >= cap && remaining.length !== 0) break;
    const chunkLen = Math.min(Math.min(remaining.length, session.remoteMaxFrameSize), window);
    const last = chunkLen === remaining.length;
    session.writeFrame(FrameType.Data, last && endStream ? END_STREAM : 0, stream.id, remaining.subarray(0, chunkLen));
    stream.sendWindow = sendWindowConsume(stream.sendWindow, chunkLen);
    session.connSendWindow = sendWindowConsume(session.connSendWindow, chunkLen);
    consumed += chunkLen;
    remaining = remaining.subarray(chunkLen);
    if (last) break;
  }
  return consumed;
}

/**
 * Push as much of `stream`'s request body as the send windows allow.
 * Buffers into `writeBuffer`; caller flushes.
 */
export function drainSendBody(session: ClientSession, stream: Pinned<Stream>, cap: usize): void {
  const client = stream.client;
  stream.client = null as Pinned<InFlightRequest> | null;
  if (client !== null) {
    writeBody(session, client.http.value.client, stream, cap);
    client.http.value.client.traceRequestStage();
    stream.client = client as Pinned<InFlightRequest> | null;
  }
}

function writeBody(session: ClientSession, client: Pinned<HTTPClient>, stream: Pinned<Stream>, cap: usize): void {
  if (stream.localClosed() || stream.awaitingContinue || stream.fatalError !== null) return;
  const originalRequestBody = client.state.originalRequestBody;
  switch (originalRequestBody.kind) {
    case HTTPRequestBodyKind.Bytes: {
      const pending = stream.pendingBody;
      const sent = writeDataWindowed(session, stream, pending, true, cap);
      // pending_body[sent..] is a suffix of the original slice.
      stream.pendingBody = pending.subarray(sent);
      if (rawSliceIsEmpty(stream.pendingBody)) {
        stream.sentEndStream();
        client.state.requestStage = HTTPStage.Done;
        return;
      }
      return;
    }
    case HTTPRequestBodyKind.Stream: {
      const body = originalRequestBody.value;
      const ended = body.ended;
      const buffer = body.buffer;
      if (buffer === null) return;
      const locked = buffer.value.lock();
      let lockedLives = true;
      try {
        const buffer = locked.unsynchronizedValue.buffer;
        const dataLen = buffer.size();
        const cursor = buffer.cursor;
        if (dataLen === 0 && !ended) {
          lockedLives = false;
          locked.drop();
          return;
        }
        const data = slice(buffer.list.room.subarray(cursor), dataLen);
        const sent = writeDataWindowed(session, stream, data, ended, cap);
        buffer.cursor += sent;
        const drained = buffer.isEmpty();
        if (drained) buffer.reset();
        if (drained && ended) {
          stream.sentEndStream();
          client.state.requestStage = HTTPStage.Done;
        } else if (drained && dataLen > 0) {
          locked.unsynchronizedValue.reportDrain();
        }
        lockedLives = false;
        locked.drop();
        if (stream.localClosed()) {
          body.buffer = null;
          return;
        }
        return;
      } finally {
        if (lockedLives) locked.drop();
      }
    }
    case HTTPRequestBodyKind.Sendfile:
      unreachable();
  }
}

/** True if it stopped at `WRITE_BUFFER_HIGH_WATER` with body bytes still sendable. */
export function drainSendBodies(session: ClientSession): boolean {
  // Round-robin: each pass gives every uploader at most one
  // remote_max_frame_size slice before the next stream gets a turn, so
  // the lowest-index stream can't monopolise conn_send_window.
  const slice = session.remoteMaxFrameSize;
  for (;;) {
    if (sendWindowAvailable(session.connSendWindow) === 0) return false;
    if (session.writeBuffer.size() >= WRITE_BUFFER_HIGH_WATER) return true;
    let progressed: boolean = false;
    // Iterating `session.streams.values()` while passing `session` mutably
    // to `drainSendBody` would conflict; iterate by index
    // and re-borrow each pass.
    let i: usize = 0;
    while (i < session.streams.count()) {
      const stream = aliasableBoxAsPtr_H2ClientStreamStream(
        session.streams.getValues<Pinned<Stream>, Vec<Pinned<Stream>>, Pinned<Stream>>()[i],
      );
      const s = stream!;
      i++;
      if (s.localClosed() || sendWindowAvailable(s.sendWindow) === 0) continue;
      const before = session.connSendWindow;
      drainSendBody(session, s, slice);
      if (session.connSendWindow !== before || s.localClosed()) progressed = true;
    }
    if (!progressed) return false;
  }
}
