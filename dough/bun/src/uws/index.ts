"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { type Aim, aim, aimed } from "../../rust/pointers.ts";
import { type Inner, ToFlagsOfInner, handleTraffic, receiveData } from "../model/uws/ssl-wrapper.ts";
import type { UsBunVerifyErrorT } from "../uws-sys/index.ts";

export abstract class Handler {
  abstract onOpen(): void;
  abstract onHandshake(a: boolean, b: UsBunVerifyErrorT): void;
  abstract write(a: Bytes): usize;
  abstract onData(a: Bytes): void;
  abstract onClose(): void;
}

/** Boxed: the `SSL` and its BIO hold pointers into the state, so the state must not move. */
export class SSLWrapper implements Value {
  constructor(readonly inner: Pinned<Inner>) {}

  start(handler: Handler): void {
    "use inline";
    // trigger the onOpen callback so the user can configure the SSL connection before first handshake
    handler.onOpen();
    // start the handshake
    handleTraffic(this, handler);
  }

  startWithPayload(handler: Handler, payload: Bytes): void {
    "use inline";
    handler.onOpen();
    receiveData(this, handler, payload);
    // start the handshake
    handleTraffic(this, handler);
  }

  /** We sent or received a shutdown (closing or closed) */
  isShutdown(): boolean {
    "use inline";
    return (
      (this.inner.flags & FLAGS_CLOSED_NOTIFIED) !== 0 ||
      (this.inner.flags & FLAGS_RECEIVED_SSL_SHUTDOWN) !== 0 ||
      (this.inner.flags & FLAGS_SENT_SSL_SHUTDOWN) !== 0
    );
  }

  triggerWannaWriteCallback(handler: Handler, data: Bytes): usize {
    "use inline";
    if ((this.inner.flags & FLAGS_CLOSED_NOTIFIED) !== 0) return data.length;
    // trigger the write callback
    return handler.write(data);
  }

  triggerDataCallback(handler: Handler, data: Bytes): void {
    "use inline";
    if ((this.inner.flags & FLAGS_CLOSED_NOTIFIED) !== 0 || this.inner.isReadShutdown) return;
    // trigger the onData callback
    handler.onData(data);
  }

  triggerCloseCallback(handler: Handler): void {
    if ((this.inner.flags & FLAGS_CLOSED_NOTIFIED) !== 0) return;
    flagsSetBit(new ToFlagsOfInner(this.inner), FLAGS_CLOSED_NOTIFIED, true);
    // trigger the onClose callback
    handler.onClose();
  }
}

export type Flags = u8;

export const FLAGS_HANDSHAKE_MASK: u8 = 3;
export const FLAGS_RECEIVED_SSL_SHUTDOWN: u8 = 1 << 2;
export const FLAGS_SENT_SSL_SHUTDOWN: u8 = 1 << 3;
export const FLAGS_FATAL_ERROR: u8 = 1 << 6;
export const FLAGS_CLOSED_NOTIFIED: u8 = 1 << 7;

export function flagsSetBit(self: Aim<Flags>, mask: u8, v: boolean): void {
  "use inline";
  const b = aimed<u8>(self);
  aim<u8>(self, v ? b | mask : b & (~mask & 255));
}

export function flagsHandshakeState(self: Aim<Flags>): HandshakeState {
  "use inline";
  // bits 0-1 are always written via set_handshake_state with a valid
  // discriminant in range 0..=2; the 4th bit-state traps rather than
  // silently folding bitfield corruption to a valid variant.
  const n = aimed<u8>(self) & FLAGS_HANDSHAKE_MASK;
  switch (n) {
    case 0:
      return HandshakeState.HandshakePending;
    case 1:
      return HandshakeState.HandshakeCompleted;
    case 2:
      return HandshakeState.HandshakeRenegotiationPending;
    default:
      unreachable();
  }
}

export const enum HandshakeState {
  HandshakePending,
  HandshakeCompleted,
  HandshakeRenegotiationPending,
}

export const enum WriteDataError {
  ConnectionClosed,
  WantRead,
  WantWrite,
}

export class ThrownWriteDataError {
  constructor(readonly error: WriteDataError) {}
}
