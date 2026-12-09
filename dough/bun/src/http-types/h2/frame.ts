"use on demand";
import { bytesOf32, fourBytes, listed, zeros } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, kept } from "../../../rust/bytes.ts";
import { reversed } from "../../../rust/formatting.ts";
import { swapped32 } from "../../../rust/rare.ts";
import { load32 } from "dough";
import { Entries } from "./settings.ts";

export function copyFrame(frame: Frame): Frame {
  switch (frame.kind) {
    case FrameKind.Data:
      return { kind: FrameKind.Data, data: frame.data, endStream: frame.endStream };
    case FrameKind.Headers:
      return { kind: FrameKind.Headers, fragment: frame.fragment, endStream: frame.endStream, endHeaders: frame.endHeaders };
    case FrameKind.Priority:
      return { kind: FrameKind.Priority };
    case FrameKind.RstStream:
      return { kind: FrameKind.RstStream, code: frame.code };
    case FrameKind.Settings:
      return { kind: FrameKind.Settings, value: frame.value.copy() };
    case FrameKind.SettingsAck:
      return { kind: FrameKind.SettingsAck };
    case FrameKind.PushPromise:
      return { kind: FrameKind.PushPromise };
    case FrameKind.Ping:
      return { kind: FrameKind.Ping, ack: frame.ack, payload: kept(frame.payload) };
    case FrameKind.GoAway:
      return { kind: FrameKind.GoAway, lastStreamId: frame.lastStreamId, code: frame.code };
    case FrameKind.WindowUpdate:
      return { kind: FrameKind.WindowUpdate, increment: frame.increment };
    case FrameKind.Continuation:
      return { kind: FrameKind.Continuation, fragment: frame.fragment, endHeaders: frame.endHeaders };
    case FrameKind.AltSvc:
      return { kind: FrameKind.AltSvc };
    case FrameKind.Origin:
      return { kind: FrameKind.Origin };
    case FrameKind.Unknown:
      return { kind: FrameKind.Unknown };
  }
}

export const CONNECTION_PREFACE: Bytes = bytesOf("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n");
export const FRAME_HEADER_SIZE: usize = 9;
export const MAX_STREAM_ID: u32 = 0x7fffffff;

export const enum FrameType {
  Data,
  Headers,
  Priority,
  RstStream,
  Settings,
  PushPromise,
  Ping,
  GoAway,
  WindowUpdate,
  Continuation,
  /** RFC 7838 §4 */
  AltSvc,
  /** RFC 8336 §2 */
  Origin = 12,
}

/** `null` for a type outside the registry, which §4.1 says to ignore. */
function frameTypeFromU8(value: u8): FrameType | null {
  switch (value) {
    case 0:
      return FrameType.Data;
    case 1:
      return FrameType.Headers;
    case 2:
      return FrameType.Priority;
    case 3:
      return FrameType.RstStream;
    case 4:
      return FrameType.Settings;
    case 5:
      return FrameType.PushPromise;
    case 6:
      return FrameType.Ping;
    case 7:
      return FrameType.GoAway;
    case 8:
      return FrameType.WindowUpdate;
    case 9:
      return FrameType.Continuation;
    case 10:
      return FrameType.AltSvc;
    case 12:
      return FrameType.Origin;
    default:
      return null;
  }
}

export const ACK: u8 = 1;
export const END_STREAM: u8 = 1;
export const END_HEADERS: u8 = 4;
const PADDED: u8 = 8;
const PRIORITY: u8 = 32;

/** RFC 9113 §7. A newtype, so a code outside the registry survives the trip from the wire. */
export type ErrorCode = u32;

export const ERROR_CODE_NO_ERROR: ErrorCode = 0;
export const ERROR_CODE_PROTOCOL_ERROR: ErrorCode = 1;
export const ERROR_CODE_FLOW_CONTROL_ERROR: ErrorCode = 3;
export const ERROR_CODE_FRAME_SIZE_ERROR: ErrorCode = 6;
export const ERROR_CODE_REFUSED_STREAM: ErrorCode = 7;
export const ERROR_CODE_CANCEL: ErrorCode = 8;
export const ERROR_CODE_ENHANCE_YOUR_CALM: ErrorCode = 11;
export const ERROR_CODE_HTTP_1_1_REQUIRED: ErrorCode = 13;

export class FrameHeader implements Value {
  constructor(
    /** 24 bits on the wire. */
    readonly length: u32,
    readonly frameType: u8,
    readonly flags: u8,
    /** Without the reserved bit. */
    readonly streamId: u32,
  ) {}

  static new(frameType: FrameType, flags: u8, streamId: u32, length: usize): FrameHeader {
    "use inline";
    return new FrameHeader(Math.min(length, 0xffffff), frameType, flags, streamId);
  }

  static parse(raw: Bytes): FrameHeader {
    return new FrameHeader(
      /* length */ swapped32(load32(fourBytes(0, raw[0], raw[1], raw[2]), 0)),
      /* frameType */ raw[3],
      /* flags */ raw[4],
      /* streamId */ readU31(fourBytes(raw[5], raw[6], raw[7], raw[8])),
    );
  }

  toBytes(): Bytes {
    const [, l, l2, l3]: Bytes = reversed(bytesOf32(this.length));
    const [s, s2, s3, s4]: Bytes = reversed(bytesOf32(this.streamId & MAX_STREAM_ID));
    return listed([l, l2, l3, this.frameType, this.flags, s, s2, s3, s4]);
  }

  has(flag: u8): boolean {
    return (this.flags & flag) !== 0;
  }
}

function readU32(payload: Bytes, at: usize): u32 {
  "use inline";
  return swapped32(load32(fourBytes(payload[at], payload[at + 1], payload[at + 2], payload[at + 3]), 0));
}

function readU31(raw: Bytes): u32 {
  "use inline";
  return swapped32(load32(raw, 0)) & MAX_STREAM_ID;
}

/** A frame its receiver has to answer with GOAWAY or RST_STREAM. */
export class FrameError implements Value {
  constructor(
    readonly code: ErrorCode,
    /** The stream to reset, or 0 for a connection error. */
    readonly streamId: u32,
  ) {}

  static connection(code: ErrorCode, reason: string): FrameError {
    return new FrameError(code, 0);
  }
}

export const enum NextFrameKind {
  /** The frame header is incomplete. */
  NeedHeader,
  /** `payload` is the part of the payload that has arrived. */
  Partial,
  Complete,
}
export type NextFrame =
  | { readonly kind: NextFrameKind.NeedHeader }
  | { readonly kind: NextFrameKind.Partial }
  | { readonly kind: NextFrameKind.Complete; readonly header: FrameHeader; readonly payload: Bytes };

/** Splits the first frame off `input`. A length over `maxFrameSize` is refused before its payload arrives (§4.2). */
export function nextFrame(input: Bytes, maxFrameSize: u32): NextFrame {
  if (input.length < 9) return { kind: NextFrameKind.NeedHeader };
  const raw = input.subarray(0, 9);
  const rest = input.subarray(9);
  const header = FrameHeader.parse(raw);
  if (header.length > maxFrameSize)
    throw new ThrownFrameError(FrameError.connection(ERROR_CODE_FRAME_SIZE_ERROR, "frame exceeds SETTINGS_MAX_FRAME_SIZE"));
  if (header.length <= rest.length) {
    const payload = rest.subarray(0, header.length);
    return { kind: NextFrameKind.Complete, header, payload };
  }
  return { kind: NextFrameKind.Partial };
}

/** The payload range between the Pad Length octet and the padding (§6.1). `padLength` is the payload's first octet. */
function unpaddedRange(header: FrameHeader, padLength: u8 | null): [usize, usize] {
  const length = header.length;
  if (!header.has(PADDED)) return [0, length];
  if (padLength !== null && padLength < length) return [1, length - padLength];
  throw new ThrownFrameError(FrameError.connection(ERROR_CODE_PROTOCOL_ERROR, "padding exceeds the frame payload"));
}

function unpadded(header: FrameHeader, payload: Bytes): Bytes {
  "use inline";
  const pair = unpaddedRange(header, payload.length > 0 ? payload[0] : null);
  return payload.subarray(pair[0], pair[1]);
}

/** One complete inbound frame that passed every check its own bytes decide. */
export const enum FrameKind {
  Data,
  Headers,
  Priority,
  RstStream,
  Settings,
  SettingsAck,
  PushPromise,
  Ping,
  GoAway,
  /** `increment` is never 0. */
  WindowUpdate,
  Continuation,
  /** An extension frame. Its payload is unchecked. */
  AltSvc,
  /** An extension frame. Its payload is unchecked. */
  Origin,
  Unknown,
}
export type Frame =
  | { readonly kind: FrameKind.Data; readonly data: Bytes; readonly endStream: boolean }
  | { readonly kind: FrameKind.Headers; readonly fragment: Bytes; readonly endStream: boolean; readonly endHeaders: boolean }
  | { readonly kind: FrameKind.Priority }
  | { readonly kind: FrameKind.RstStream; readonly code: ErrorCode }
  | { readonly kind: FrameKind.Settings; readonly value: Pinned<Entries> }
  | { readonly kind: FrameKind.SettingsAck }
  | { readonly kind: FrameKind.PushPromise }
  | { readonly kind: FrameKind.Ping; readonly ack: boolean; readonly payload: Bytes }
  | { readonly kind: FrameKind.GoAway; readonly lastStreamId: u32; readonly code: ErrorCode }
  | { readonly kind: FrameKind.WindowUpdate; readonly increment: u32 }
  | { readonly kind: FrameKind.Continuation; readonly fragment: Bytes; readonly endHeaders: boolean }
  | { readonly kind: FrameKind.AltSvc }
  | { readonly kind: FrameKind.Origin }
  | { readonly kind: FrameKind.Unknown };

/** `payload` is all `header.length` octets. `maxSettings` caps the entries of one SETTINGS frame. */
export function frameParse(header: FrameHeader, payload: Bytes, maxSettings: usize): Frame {
  const frameType = frameTypeFromU8(header.frameType);
  if (frameType === null) return { kind: FrameKind.Unknown };
  const onConnection = header.streamId === 0;
  let misplaced: boolean;
  switch (frameType) {
    case FrameType.Settings:
    case FrameType.Ping:
    case FrameType.GoAway:
      misplaced = !onConnection;
      break;
    case FrameType.Data:
    case FrameType.Headers:
    case FrameType.Priority:
    case FrameType.RstStream:
    case FrameType.PushPromise:
    case FrameType.Continuation:
      misplaced = onConnection;
      break;
    default:
      misplaced = false;
      break;
  }
  if (misplaced) throw new ThrownFrameError(FrameError.connection(ERROR_CODE_PROTOCOL_ERROR, "frame on the wrong kind of stream"));
  let wrongLength: boolean;
  switch (frameType) {
    case FrameType.Priority:
      wrongLength = payload.length !== 5;
      break;
    case FrameType.RstStream:
    case FrameType.WindowUpdate:
      wrongLength = payload.length !== 4;
      break;
    case FrameType.Ping:
      wrongLength = payload.length !== 8;
      break;
    case FrameType.GoAway:
      wrongLength = payload.length < 8;
      break;
    case FrameType.Settings:
      if (header.has(ACK)) {
        wrongLength = payload.length !== 0;
        break;
      }
      wrongLength = false;
      break;
    default:
      wrongLength = false;
  }
  if (wrongLength)
    throw new ThrownFrameError(FrameError.connection(ERROR_CODE_FRAME_SIZE_ERROR, "frame has the wrong length for its type"));
  const endStream = header.has(END_STREAM);
  const endHeaders = header.has(END_HEADERS);
  switch (frameType) {
    case FrameType.Data:
      return { kind: FrameKind.Data, data: unpadded(header, payload), endStream };
    case FrameType.Headers: {
      let fragment = unpadded(header, payload);
      if (header.has(PRIORITY)) {
        if (5 > fragment.length)
          throw new ThrownFrameError(FrameError.connection(ERROR_CODE_FRAME_SIZE_ERROR, "HEADERS priority fields are truncated"));
        const afterPriority = fragment.subarray(5);
        fragment = afterPriority;
      }
      return { kind: FrameKind.Headers, fragment, endStream, endHeaders };
    }
    case FrameType.Priority:
      return { kind: FrameKind.Priority };
    case FrameType.RstStream:
      return { kind: FrameKind.RstStream, code: readU32(payload, 0) };
    case FrameType.Settings:
      if (header.has(ACK)) return { kind: FrameKind.SettingsAck };
      return { kind: FrameKind.Settings, value: Entries.parse(payload, maxSettings) };
    case FrameType.PushPromise: {
      const all = unpadded(header, payload);
      if (all.length < 4)
        throw new ThrownFrameError(FrameError.connection(ERROR_CODE_FRAME_SIZE_ERROR, "PUSH_PROMISE has no promised stream id"));
      all.subarray(0, 4);
      all.subarray(4);
      return { kind: FrameKind.PushPromise };
    }
    case FrameType.Ping: {
      const opaque = zeros(8);
      opaque.set(payload);
      return { kind: FrameKind.Ping, ack: header.has(ACK), payload: kept(opaque) };
    }
    case FrameType.GoAway:
      return { kind: FrameKind.GoAway, lastStreamId: readU32(payload, 0) & MAX_STREAM_ID, code: readU32(payload, 4) };
    case FrameType.WindowUpdate: {
      const increment = readU32(payload, 0) & MAX_STREAM_ID;
      if (increment === 0) throw new ThrownFrameError(new FrameError(ERROR_CODE_PROTOCOL_ERROR, header.streamId));
      return { kind: FrameKind.WindowUpdate, increment };
    }
    case FrameType.Continuation:
      return { kind: FrameKind.Continuation, fragment: payload, endHeaders };
    case FrameType.AltSvc:
      return { kind: FrameKind.AltSvc };
    default:
      return { kind: FrameKind.Origin };
  }
}

export class ThrownErrorCode {
  constructor(readonly error: u32) {}
}

export class ThrownFrameError {
  constructor(readonly error: FrameError) {}
}
