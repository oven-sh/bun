"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, unreachable } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { i64, letters } from "dough";
import { trim } from "../../bun-alloc/index.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { ThrownHpackErrorError } from "../../hpack/error.ts";
import { Headers } from "../../http-types/etag.ts";
import { isConnectionSpecific, isMalformedName, isMalformedValue } from "../../http-types/h2/fields.ts";
import { type RecvWindow, sendWindowIncrease, sendWindowShift } from "../../http-types/h2/flow-control.ts";
import {
  ACK,
  END_STREAM,
  ERROR_CODE_ENHANCE_YOUR_CALM,
  ERROR_CODE_FLOW_CONTROL_ERROR,
  ERROR_CODE_FRAME_SIZE_ERROR,
  ERROR_CODE_HTTP_1_1_REQUIRED,
  ERROR_CODE_NO_ERROR,
  ERROR_CODE_PROTOCOL_ERROR,
  ERROR_CODE_REFUSED_STREAM,
  type ErrorCode,
  FRAME_HEADER_SIZE,
  type FrameHeader,
  FrameKind,
  FrameType,
  type NextFrame,
  NextFrameKind,
  ThrownErrorCode,
  ThrownFrameError,
  copyFrame,
  frameParse,
  nextFrame,
} from "../../http-types/h2/frame.ts";
import { HeaderBlockError, ThrownHeaderBlockError } from "../../http-types/h2/header-block.ts";
import { DEFAULT_MAX_FRAME_SIZE, SettingId, settingIdFromU16 } from "../../http-types/h2/settings.ts";
import { State } from "../../http-types/h2/stream.ts";
import { methodRefIsIdempotent } from "../../http-types/method.ts";
import { parseStatusPseudoHeader } from "../../http-types/mime-type.ts";
import { ErrorKind, type HttpErrorError } from "../error.ts";
import { LOCAL_MAX_CONTINUATIONS, LOCAL_MAX_HEADER_LIST_SIZE, WRITE_BUFFER_CONTROL_LIMIT } from "../h2-client.ts";
import type { ClientSession } from "./client-session.ts";
import type { Stream } from "./stream.ts";
import { aliasableBoxAsPtr_H2ClientStreamStream } from "../../ptr/index.ts";

const ERROR_CODE_FOR_TABLE: Inline<Lasting<u32[]>, 56> = [
  2, 2, 2, 2, 2, 6, 1, 3, 11, 11, 2, 2, 9, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
  2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
];

/**
 * Dispatch every complete frame in `buf` and return the number of bytes
 * consumed. The caller spills the unconsumed tail (a partial frame) into
 * `readBuffer`. Operating on a borrowed slice lets `onData` parse
 * straight from the socket chunk in the common case where no partial
 * frame is carried over, saving one memcpy of every body byte.
 */
export function parseFrames(session: ClientSession, buf: Bytes): usize {
  let consumed: usize = 0;
  while (session.fatalError === null) {
    // We never advertise a SETTINGS_MAX_FRAME_SIZE above the default, which also caps `readBuffer`.
    let result: NextFrame | ThrownFrameError;
    try {
      result = nextFrame(buf.subarray(consumed), DEFAULT_MAX_FRAME_SIZE);
    } catch (e) {
      if (!(e instanceof ThrownFrameError)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownFrameError) && result.kind === NextFrameKind.Complete) {
      const header = result.header;
      const payload = result.payload;
      dispatchFrame(session, header, payload);
      consumed += FRAME_HEADER_SIZE + payload.length;
    } else {
      if (!(result instanceof ThrownFrameError) && (result.kind === NextFrameKind.NeedHeader || result.kind === NextFrameKind.Partial))
        break;
      if (!(result instanceof ThrownFrameError)) unreachable();
      const err = result.error;
      session.fatalError = errorFor(err.code);
    }
  }
  return consumed;
}

/** RFC 9113 §5.1.1: an id we never used. Push is disabled, so that includes every even id. */
function isIdleStream(session: ClientSession, streamId: u32): boolean {
  "use inline";
  return (streamId & 1) === 0 || streamId >= session.nextStreamId;
}

function dispatchFrame(session: ClientSession, header: FrameHeader, payload: Bytes): void {
  const streamId = header.streamId;
  if (!session.headerBlock.admits(header)) {
    session.fatalError = { kind: ErrorKind.HTTP2ProtocolError } as HttpErrorError | null;
    return;
  }
  // RFC 9113 §3.4: the server connection preface is a SETTINGS frame and
  // MUST be the first frame. Without this, GOAWAY-before-SETTINGS leaves
  // coalesced waiters in `pendingAttach` forever (drainPending is gated
  // on settings_received and maybeRelease won't run while it's non-empty).
  if (!session.settingsReceived && header.frameType !== 4 + 0) {
    session.fatalError = { kind: ErrorKind.HTTP2ProtocolError } as HttpErrorError | null;
    return;
  }
  const result = caught(() => frameParse(header, payload, USIZE_MAX), ThrownFrameError);
  if (result instanceof ThrownFrameError) {
    if (result instanceof ThrownFrameError) {
      const err = result.error;
      if (err.streamId === 0) {
        session.fatalError = errorFor(err.code);
        return;
      }
    }
    if (!(result instanceof ThrownFrameError)) unreachable();
    const err = result.error;
    const aliasableBox = session.streams.getU32(err.streamId);
    const streamPtr = aliasableBox !== null ? aliasableBoxAsPtr_H2ClientStreamStream(aliasableBox) : undefined;
    if (streamPtr !== undefined) {
      const stream = streamPtr!;
      session.rstStream(stream, err.code);
      stream.fatalError = errorFor(err.code);
    } else if (streamPtr === undefined && isIdleStream(session, err.streamId)) {
      session.fatalError = { kind: ErrorKind.HTTP2ProtocolError } as HttpErrorError | null;
    }
    return;
  }
  const frame2 = copyFrame(result);
  const frame = copyFrame(frame2);
  switch (frame.kind) {
    case FrameKind.Settings: {
      const entries = pinned(frame.value.copy());
      const iterator = pinned(entries.copy());
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const [id, remoteMaxFrameSize] = next;
        const settingId = settingIdFromU16(id);
        if (settingId !== null && settingId === SettingId.MaxFrameSize) {
          session.remoteMaxFrameSize = remoteMaxFrameSize;
        } else if (settingId !== null && settingId === SettingId.MaxConcurrentStreams) {
          session.remoteMaxConcurrentStreams = remoteMaxFrameSize;
        } else if (settingId !== null && settingId === SettingId.HeaderTableSize) {
          session.encoder.setMaxTableSize(remoteMaxFrameSize);
        } else if (settingId !== null && settingId === SettingId.InitialWindowSize) {
          // RFC 9113 §6.9.2: the change applies to every open stream's window.
          const delta: i64 = i64(remoteMaxFrameSize) - i64(session.remoteInitialWindowSize);
          session.remoteInitialWindowSize = remoteMaxFrameSize;
          for (const item of session.streams.getValues<Pinned<Stream>, Vec<Pinned<Stream>>, Pinned<Stream>>()) {
            const sPtr = aliasableBoxAsPtr_H2ClientStreamStream(item);
            let result: true | ThrownErrorCode;
            try {
              const ref = new Ref<i64>(sPtr!.sendWindow);
              try {
                sendWindowShift(ref, delta);
              } finally {
                sPtr!.sendWindow = ref.value;
              }
              result = true;
            } catch (e) {
              if (!(e instanceof ThrownErrorCode)) throw e;
              result = e;
            }
            if (result instanceof ThrownErrorCode) {
              session.fatalError = { kind: ErrorKind.HTTP2FlowControlError } as HttpErrorError | null;
              return;
            }
          }
        }
      }
      if (session.writeBuffer.size() >= WRITE_BUFFER_CONTROL_LIMIT) {
        session.fatalError = { kind: ErrorKind.HTTP2EnhanceYourCalm } as HttpErrorError | null;
        return;
      }
      session.writeFrame(FrameType.Settings, ACK, 0, OF_TEXT_TABLE);
      session.settingsReceived = true;
      return;
    }
    case FrameKind.SettingsAck:
      return;
    case FrameKind.WindowUpdate: {
      const increment = frame.increment;
      if (streamId === 0) {
        let result: true | ThrownErrorCode;
        try {
          const ref = new Ref<i64>(session.connSendWindow);
          try {
            sendWindowIncrease(ref, increment);
          } finally {
            session.connSendWindow = ref.value;
          }
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownErrorCode)) throw e;
          result = e;
        }
        if (result instanceof ThrownErrorCode) {
          session.fatalError = { kind: ErrorKind.HTTP2FlowControlError } as HttpErrorError | null;
          return;
        }
        session.streamProgressed = true;
        return;
      }
      const aliasableBox = session.streams.getU32(streamId);
      const streamPtr = aliasableBox !== null ? aliasableBoxAsPtr_H2ClientStreamStream(aliasableBox) : undefined;
      if (streamPtr !== undefined) {
        const stream = streamPtr!;
        // §6.9.1: overflow on a stream is a stream error; RST_STREAM and fail just that one.
        let result: true | ThrownErrorCode;
        try {
          const ref = new Ref<i64>(stream.sendWindow);
          try {
            sendWindowIncrease(ref, increment);
          } finally {
            stream.sendWindow = ref.value;
          }
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownErrorCode)) throw e;
          result = e;
        }
        if (result instanceof ThrownErrorCode) {
          const code = result.error;
          session.rstStream(stream, code);
          stream.fatalError = { kind: ErrorKind.HTTP2FlowControlError } as HttpErrorError | null;
          return;
        }
        session.streamProgressed = true;
        return;
      }
      if (isIdleStream(session, streamId)) {
        session.fatalError = { kind: ErrorKind.HTTP2ProtocolError } as HttpErrorError | null;
        return;
      }
      return;
    }
    case FrameKind.Ping:
      if (!frame.ack) {
        const payload = kept(frame.payload);
        if (session.writeBuffer.size() >= WRITE_BUFFER_CONTROL_LIMIT) {
          session.fatalError = { kind: ErrorKind.HTTP2EnhanceYourCalm } as HttpErrorError | null;
          return;
        }
        session.writeFrame(FrameType.Ping, ACK, 0, payload);
        return;
      }
      if (frame.ack as boolean) {
        session.awaitingPingAck = false;
        return;
      }
      unreachable();
    case FrameKind.Headers: {
      const { fragment, endStream, endHeaders } = frame;
      const aliasableBox = session.streams.getU32(streamId);
      const streamPtr = aliasableBox !== null ? aliasableBoxAsPtr_H2ClientStreamStream(aliasableBox) : undefined;
      if (streamPtr !== undefined) {
        session.streamProgressed = true;
        session.livenessPingSpent = false;
        streamPtr!.headersEndStream = endStream;
      } else {
        if (streamPtr === undefined && isIdleStream(session, streamId)) {
          session.fatalError = { kind: ErrorKind.HTTP2ProtocolError } as HttpErrorError | null;
          return;
        }
        // Our RST_STREAM crossed this HEADERS.
        resetStreamFrameReceived(session);
      }
      if (session.headerBlock.begin(streamId, fragment, endHeaders)) {
        onHeaderBlock(session, streamId);
        return;
      }
      return;
    }
    case FrameKind.Continuation: {
      const { fragment, endHeaders } = frame;
      const result = caught(
        () => session.headerBlock.push(fragment, endHeaders, LOCAL_MAX_CONTINUATIONS, LOCAL_MAX_HEADER_LIST_SIZE),
        ThrownHeaderBlockError,
      );
      if (!(result instanceof ThrownHeaderBlockError) && result) {
        onHeaderBlock(session, streamId);
        return;
      }
      if (!(result instanceof ThrownHeaderBlockError) && !result) return;
      if (result instanceof ThrownHeaderBlockError && result.error === HeaderBlockError.TooManyContinuations) {
        session.fatalError = { kind: ErrorKind.HTTP2EnhanceYourCalm } as HttpErrorError | null;
        return;
      }
      session.fatalError = { kind: ErrorKind.HTTP2HeaderListTooLarge } as HttpErrorError | null;
      return;
    }
    case FrameKind.Data: {
      const { data, endStream } = frame;
      // Padding counts against both windows (§6.9.1).
      const ref = new Ref<RecvWindow>(session.connRecvWindow);
      ref.value = ref.value.onData(payload.length);
      session.connRecvWindow = ref.value;
      if (session.connRecvWindow.isOverflowed(0)) {
        session.fatalError = { kind: ErrorKind.HTTP2FlowControlError } as HttpErrorError | null;
        return;
      }
      const aliasableBox = session.streams.getU32(streamId);
      const streamPtr = aliasableBox !== null ? aliasableBoxAsPtr_H2ClientStreamStream(aliasableBox) : undefined;
      if (streamPtr === undefined) {
        // DATA on a stream we already closed or reset is ignored.
        if (isIdleStream(session, streamId)) session.fatalError = { kind: ErrorKind.HTTP2ProtocolError } as HttpErrorError | null;
        resetStreamFrameReceived(session);
        return;
      }
      const stream = streamPtr!;
      session.streamProgressed = true;
      session.livenessPingSpent = false;
      // §8.1.1: DATA before the *final* response HEADERS is malformed —
      // a 1xx alone (status_code still 0) doesn't satisfy this.
      if (stream.statusCode === 0) {
        session.rstStream(stream, ERROR_CODE_PROTOCOL_ERROR);
        stream.fatalError = { kind: ErrorKind.HTTP2ProtocolError } as HttpErrorError | null;
        return;
      }
      // §5.1: DATA on a half-closed(remote) or reset stream is
      // STREAM_CLOSED. Without this, frames in the same TCP read as
      // END_STREAM would be appended to body_buffer before the
      // deliver loop swaps the stream out.
      if (stream.remoteClosed()) {
        if (stream.fatalError === null) stream.fatalError = { kind: ErrorKind.HTTP2ProtocolError } as HttpErrorError | null;
        return;
      }
      stream.recvWindow = stream.recvWindow.onData(payload.length);
      // The window is what bounds the bytes held for a paused consumer.
      if (stream.recvWindow.isOverflowed(0)) {
        session.rstStream(stream, ERROR_CODE_FLOW_CONTROL_ERROR);
        stream.fatalError = { kind: ErrorKind.HTTP2FlowControlError } as HttpErrorError | null;
        return;
      }
      if (endStream) stream.recvEndStream();
      stream.bodyBuffer.add(data);
      return;
    }
    case FrameKind.RstStream: {
      const code = frame.code;
      if (isIdleStream(session, streamId)) {
        session.fatalError = { kind: ErrorKind.HTTP2ProtocolError } as HttpErrorError | null;
        return;
      }
      const aliasableBox = session.streams.getU32(streamId);
      const streamPtr = aliasableBox !== null ? aliasableBoxAsPtr_H2ClientStreamStream(aliasableBox) : undefined;
      if (streamPtr === undefined) return;
      const stream = streamPtr!;
      if (stream.rstDone) return;
      const hadResponse = stream.remoteClosed();
      stream.rstDone = true;
      stream.state = State.Closed;
      // RFC 9113 §8.1: RST_STREAM(NO_ERROR) is the server's "stop
      // uploading, I've already sent the full response" signal —
      // valid only if END_STREAM had already arrived. Otherwise the
      // body is truncated and must surface as an error.
      stream.fatalError =
        code === ERROR_CODE_NO_ERROR && hadResponse
          ? null
          : code === ERROR_CODE_REFUSED_STREAM
            ? { kind: ErrorKind.HTTP2RefusedStream }
            : { kind: ErrorKind.HTTP2StreamReset };
      stream.http1Required = code === ERROR_CODE_HTTP_1_1_REQUIRED;
      // First RST_STREAM wins; a later STREAM_CLOSED for in-flight DATA is ignored.
      return;
    }
    case FrameKind.GoAway: {
      const { lastStreamId, code } = frame;
      session.goawayReceived = true;
      const graceful = code === ERROR_CODE_NO_ERROR;
      const http1Required = code === ERROR_CODE_HTTP_1_1_REQUIRED;
      for (const item of session.streams.getValues<Pinned<Stream>, Vec<Pinned<Stream>>, Pinned<Stream>>()) {
        const sPtr = aliasableBoxAsPtr_H2ClientStreamStream(item);
        const s = sPtr!;
        if (s.id > lastStreamId) {
          s.http1Required ||= http1Required;
          s.fatalError = graceful ? { kind: ErrorKind.HTTP2RefusedStream } : { kind: ErrorKind.HTTP2GoAway };
        } else if (!graceful && !s.remoteClosed()) {
          // RFC 9113 §6.8: streams ≤ last_stream_id "might
          // still complete successfully" — don't discard a
          // response that already finished in this same read.
          s.fatalError = { kind: ErrorKind.HTTP2GoAway } as HttpErrorError | null;
          // The server may have processed this stream, so only an idempotent request is sent again.
          const holds = http1Required && s.client !== null && methodRefIsIdempotent(s.client.http.value.client.method);
          s.http1Required ||= holds;
        }
      }
      return;
    }
    case FrameKind.PushPromise:
      // We send SETTINGS_ENABLE_PUSH = 0.
      session.fatalError = { kind: ErrorKind.HTTP2ProtocolError } as HttpErrorError | null;
      return;
    case FrameKind.Priority:
    case FrameKind.AltSvc:
    case FrameKind.Origin:
    case FrameKind.Unknown:
      return;
  }
}

/** END_HEADERS arrived. A block for a stream we no longer track is still decoded, to keep the HPACK table in sync (RFC 9113 §4.3). */
function onHeaderBlock(session: ClientSession, streamId: u32): void {
  const block = pinned(session.headerBlock.take());
  const aliasableBox = session.streams.getU32(streamId);
  const streamPtr = aliasableBox !== null ? aliasableBoxAsPtr_H2ClientStreamStream(aliasableBox) : undefined;
  if (streamPtr !== undefined) {
    const stream = streamPtr!;
    if (stream.headersEndStream) stream.recvEndStream();
    decodeHeaderBlock(session, stream, block.bytes());
  } else {
    decodeAndDiscard(session, block.bytes());
  }
  session.headerBlock.recycle(block);
}

function decodeAndDiscard(session: ClientSession, block: Bytes): void {
  const scratch = pinned(new Buf());
  const fields = session.decoder.decode(block, scratch);
  for (;;) {
    const result = caught(() => fields.next(), ThrownHpackErrorError);
    if (!(!(result instanceof ThrownHpackErrorError) && result !== null)) {
      if (!(result instanceof ThrownHpackErrorError) && result === null) return;
      session.fatalError = { kind: ErrorKind.HTTP2CompressionError } as HttpErrorError | null;
      return;
    }
  }
}

/**
 * HPACK-decode a header block at parse time. Runs for every
 * END_HEADERS so the dynamic table stays in sync regardless of how many
 * HEADERS frames arrive in one read. 1xx and trailers are decoded then
 * dropped; the final response is stored on the stream for delivery.
 */
function decodeHeaderBlock(session: ClientSession, stream: Pinned<Stream>, block: Bytes): void {
  let status: u32 = 0;
  const headers = Headers.default();
  // The size cap counts a value before the trim, so whitespace is not free.
  let untrimmedLen: usize = 0;
  let seenRegular: boolean = false;
  let seenStatus: boolean = false;
  // Stream-level malformations seen mid-decode. The loop MUST consume the
  // whole block regardless — the dynamic table is connection-scoped, so
  // bailing early would desync it for every sibling stream. The error is
  // applied once decoding completes.
  let malformed: boolean = false;
  const scratch = pinned(new Buf());
  const fields = session.decoder.decode(block, scratch);
  for (;;) {
    const field = caught(() => fields.next(), ThrownHpackErrorError);
    if (!(!(field instanceof ThrownHpackErrorError) && field !== null)) {
      if (!(field instanceof ThrownHpackErrorError) && field === null) break;
      // The decoder has already committed earlier fields from this
      // block to the connection-level dynamic table; the table is
      // now out of sync with the server's encoder. RFC 9113 §4.3:
      // a decoding error MUST be treated as a connection error of
      // type COMPRESSION_ERROR.
      session.fatalError = { kind: ErrorKind.HTTP2CompressionError } as HttpErrorError | null;
      return;
    }
    if (startsWithText(field.name, ":")) {
      // §8.3.2: only `:status` is defined for responses, MUST appear
      // before any regular field, and MUST NOT repeat. §8.1: not
      // allowed in trailers.
      if (stream.statusCode !== 0 || seenRegular || seenStatus || !isText(field.name, ":status")) {
        malformed = true;
        continue;
      }
      seenStatus = true;
      const code = parseStatusPseudoHeader(field.value);
      if (code !== null) status = code;
      else malformed = true;
      continue;
    }
    seenRegular = true;
    if (stream.statusCode !== 0 || malformed) continue;
    if (isMalformedResponseField(field.name, field.value)) {
      malformed = true;
      continue;
    }
    // Cap decoded size independently of the wire size: HPACK indexed
    // refs can amplify a small block into huge name/value pairs.
    untrimmedLen += field.name.length + field.value.length;
    if (untrimmedLen > LOCAL_MAX_HEADER_LIST_SIZE) {
      session.fatalError = { kind: ErrorKind.HTTP2HeaderListTooLarge } as HttpErrorError | null;
      return;
    }
    headers.append(field.name, trimResponseValue(field.value));
  }
  if (malformed) {
    session.rstStream(stream, ERROR_CODE_PROTOCOL_ERROR);
    stream.fatalError = { kind: ErrorKind.HTTP2ProtocolError } as HttpErrorError | null;
    return;
  }
  // Trailers: status_code already set by an earlier HEADERS. RFC 9113
  // §8.1 — the trailers HEADERS MUST carry END_STREAM; otherwise the
  // server could interleave DATA → HEADERS → DATA and the second DATA
  // would be appended to the body.
  if (stream.statusCode !== 0) {
    if (!stream.headersEndStream) stream.fatalError = { kind: ErrorKind.HTTP2ProtocolError } as HttpErrorError | null;
    return;
  }
  if (status === 0) {
    stream.fatalError = { kind: ErrorKind.HTTP2ProtocolError } as HttpErrorError | null;
    return;
  }
  if (status >= 100 && status < 200) {
    // Only `100 Continue` is the go-ahead for a withheld body; 102/103
    // are informational and do not satisfy `Expect: 100-continue`.
    if (status === 100) stream.awaitingContinue = false;
    // RFC 9113 §8.1: a 1xx HEADERS that ends the stream is malformed.
    if (stream.remoteClosed()) stream.fatalError = { kind: ErrorKind.HTTP2ProtocolError } as HttpErrorError | null;
    return;
  }
  stream.statusCode = status;
  stream.decodedHeaders.become(headers);
  stream.headersReady = true;
  if (stream.awaitingContinue) {
    // Final status without a preceding 100: server has decided without
    // seeing the body. Half-close our side with an empty DATA so the
    // response can finish normally; Content-Length was already stripped
    // on this path so 0 bytes is not a §8.1.1 mismatch.
    stream.awaitingContinue = false;
    session.writeFrame(FrameType.Data, END_STREAM, stream.id, OF_TEXT_TABLE);
    stream.sentEndStream();
  }
}

/**
 * HEADERS or DATA the peer sent before it saw the RST_STREAM of their stream. They are in
 * front of the ACK of a liveness PING, and a server's PING limit counts them as a response.
 */
function resetStreamFrameReceived(session: ClientSession): void {
  "use inline";
  session.streamProgressed ||= session.awaitingPingAck;
  session.livenessPingSpent = false;
}

/** RFC 9113 §8.2 and RFC 9114 §4.2, for a response: no field of an HTTP/1.1 connection, `te` included. */
function isMalformedResponseField(name: Bytes, value: Bytes): boolean {
  return isMalformedName(name) || isConnectionSpecific(name) || isText(name, "te") || isMalformedValue(value);
}

/** RFC 9110 §5.5: a parser strips leading and trailing SP / HTAB. HPACK and QPACK do not. */
function trimResponseValue(value: Bytes): Bytes {
  return trim(value, letters(" \t"));
}

function errorFor(code: ErrorCode): HttpErrorError {
  "use inline";
  if (code === ERROR_CODE_FRAME_SIZE_ERROR) return { kind: ErrorKind.HTTP2FrameSizeError };
  if (code === ERROR_CODE_FLOW_CONTROL_ERROR) return { kind: ErrorKind.HTTP2FlowControlError };
  if (code === ERROR_CODE_ENHANCE_YOUR_CALM) return { kind: ErrorKind.HTTP2EnhanceYourCalm };
  return { kind: ErrorKind.HTTP2ProtocolError };
}

export function errorCodeFor(err: HttpErrorError): ErrorCode {
  return ERROR_CODE_FOR_TABLE[err.kind];
}
