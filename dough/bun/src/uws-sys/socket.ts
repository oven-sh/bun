"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, orNull, unreachable } from "../../rust/core.ts";
import { absent } from "../../rust/system.ts";
import type { ActiveSocketSlot } from "../http/httpcontext.ts";
import type { SSL } from "../model/boringssl-sys/boringssl.ts";
import {
  connectingSocketClose,
  connectingSocketExtPtr,
  connectingSocketGetDnsError,
  connectingSocketIsClosed,
  connectingSocketIsShutdown,
  connectingSocketShutdown,
} from "../model/uws-sys/connecting-socket.ts";
import { usSslSetInlineReject } from "../model/uws-sys/ssl.ts";
import type { UsSocketT } from "../model/uws-sys/us-socket.ts";
import { ThrownUwsSysErrorError } from "./error.ts";
import { CloseCode, QueuedInput } from "./us-socket-t.ts";

abstract class Transport {
  abstract isClosed(): boolean;
  abstract isEstablished(): boolean;
  abstract isShutdown(): boolean;
  abstract write(a: Bytes): [i32, i32];
  abstract shutdown(): void;
  abstract close(): void;
  abstract pauseStream(): boolean;
  abstract resumeStream(): boolean;
  abstract flush(): void;
  abstract setTimeout(a: u32): void;
  abstract ssl(): SSL | null | undefined;
  abstract rejectSend(a: i32): void;
}

export const CLOSE_CODE_Normal: CloseCode = CloseCode.normal;
export const CLOSE_CODE_Failure: CloseCode = CloseCode.failure;
export const CLOSE_CODE_FastShutdown: CloseCode = CloseCode.fast_shutdown;

export function internalSocketDefault(): InternalSocket {
  return { kind: InternalSocketKind.Detached };
}

/** State of a single connection. An owner stores it in a `SocketCell`. */
export const enum InternalSocketKind {
  Connected,
  /** A node:http server connection while uWS still owes HTTP on it. Its group, kind and ext are uWS's. */
  UwsHttp,
  Connecting,
  Detached,
  Transport,
}
export type InternalSocket =
  | { readonly kind: InternalSocketKind.Connected; readonly value: Pinned<UsSocketT> }
  | { readonly kind: InternalSocketKind.UwsHttp; readonly value: Pinned<UsSocketT> }
  | { readonly kind: InternalSocketKind.Connecting; readonly value: Pinned<UsSocketT> }
  | { readonly kind: InternalSocketKind.Detached }
  | { readonly kind: InternalSocketKind.Transport; readonly value: Gc<Ref<Transport | null>> };

/** `Some` only for `.connected`. */
export function internalSocketGet(self: InternalSocket): Pinned<UsSocketT> | null {
  "use inline";
  if (self.kind === InternalSocketKind.Connected) return self.value;
  return null;
}

function internalSocketIsDetached(self: InternalSocket): boolean {
  "use inline";
  if (self.kind === InternalSocketKind.Detached) return true;
  return false;
}

function write(s: Pinned<UsSocketT>, ssl: boolean, data: Bytes): i32 {
  absent("bun_uws_sys::socket::uws_http::{extern#0}::Bun__NodeHTTPServerSocket__write");
}

export function newSocketHandlerIsDetached(self: InternalSocket): boolean {
  return internalSocketIsDetached(self);
}

/** Write that also reports a fatal write error as a positive errno (0 = none). */
export function newSocketHandlerWriteCheckError<IS_SSL extends Exact<boolean>>(
  self: InternalSocket,
  data: Bytes,
  isSsl: IS_SSL,
): [i32, i32] {
  if (self.kind === InternalSocketKind.UwsHttp) return [write(self.value, isSsl, data), 0];
  const internalSocket = self as InternalSocket;
  switch (internalSocket.kind) {
    case InternalSocketKind.Connected:
      return internalSocket.value.writeCheckError(data);
    case InternalSocketKind.UwsHttp:
      return internalSocket.value.writeCheckError(data);
    case InternalSocketKind.Connecting:
    case InternalSocketKind.Detached:
      return [0, 0];
    case InternalSocketKind.Transport: {
      const t = internalSocket.value.value!;
      return t.write(data);
    }
  }
  unreachable();
}

export function newSocketHandlerIsClosed(self: InternalSocket): boolean {
  switch (self.kind) {
    case InternalSocketKind.Connected:
      return self.value.isClosed();
    case InternalSocketKind.UwsHttp:
      return self.value.isClosed();
    case InternalSocketKind.Connecting:
      return connectingSocketIsClosed(self.value);
    case InternalSocketKind.Detached:
      return true;
    case InternalSocketKind.Transport: {
      const t = self.value.value!;
      return t.isClosed();
    }
  }
}

export function newSocketHandlerIsShutdown(self: InternalSocket): boolean {
  switch (self.kind) {
    case InternalSocketKind.Connected:
      return self.value.isShutdown();
    case InternalSocketKind.UwsHttp:
      return self.value.isShutdown();
    case InternalSocketKind.Connecting:
      return connectingSocketIsShutdown(self.value);
    case InternalSocketKind.Detached:
      return true;
    case InternalSocketKind.Transport: {
      const t = self.value.value!;
      return t.isShutdown();
    }
  }
}

export function newSocketHandlerIsEstablished(self: InternalSocket): boolean {
  switch (self.kind) {
    case InternalSocketKind.Connected:
      return self.value.isEstablished();
    case InternalSocketKind.UwsHttp:
      return self.value.isEstablished();
    case InternalSocketKind.Connecting:
    case InternalSocketKind.Detached:
      return false;
    case InternalSocketKind.Transport: {
      const t = self.value.value!;
      return t.isEstablished();
    }
  }
}

export function newSocketHandlerIsClosedOrHasError(self: InternalSocket): boolean {
  "use inline";
  return newSocketHandlerIsClosed(self) || newSocketHandlerIsShutdown(self) || newSocketHandlerGetError(self) !== 0;
}

/** Gives up on a send that `writeCheckError` failed with `error`: no more writes, and once the peer's bytes are read the loop closes the socket. `rejected_send_error()` answers `error` from then on. */
export function newSocketHandlerRejectSend(self: InternalSocket, error: i32): void {
  switch (self.kind) {
    case InternalSocketKind.Connected:
      self.value.rejectSend(error);
      return;
    case InternalSocketKind.UwsHttp:
      self.value.rejectSend(error);
      return;
    case InternalSocketKind.Connecting:
    case InternalSocketKind.Detached:
      return;
    case InternalSocketKind.Transport: {
      const t = self.value.value!;
      t.rejectSend(error);
      return;
    }
  }
}

/**
 * What the read side holds right now, without waiting for the loop to
 * poll. Transports the loop does not `recv()` report nothing queued.
 */
export function newSocketHandlerQueuedInput(self: InternalSocket): QueuedInput {
  switch (self.kind) {
    case InternalSocketKind.Connected:
      return self.value.queuedInput();
    case InternalSocketKind.UwsHttp:
      return self.value.queuedInput();
    case InternalSocketKind.Connecting:
    case InternalSocketKind.Detached:
    case InternalSocketKind.Transport:
      return QueuedInput.None;
  }
}

export function newSocketHandlerGetError(self: InternalSocket): i32 {
  "use inline";
  switch (self.kind) {
    case InternalSocketKind.Connected:
    case InternalSocketKind.UwsHttp:
    case InternalSocketKind.Connecting:
    case InternalSocketKind.Detached:
    case InternalSocketKind.Transport:
      return 0;
  }
}

/**
 * Raw `getaddrinfo(3)` return code for a pending connect whose name
 * lookup failed; 0 otherwise (a connect failure past name resolution, or
 * any non-connecting handle). A different namespace from
 * `get_error` (errno).
 */
export function newSocketHandlerDnsError(self: InternalSocket): i32 {
  "use inline";
  if (self.kind === InternalSocketKind.Connecting) return connectingSocketGetDnsError(self.value);
  return 0;
}

export function newSocketHandlerClose(self: InternalSocket, code: CloseCode): void {
  if (self.kind === InternalSocketKind.UwsHttp) absent("bun_uws_sys::socket::uws_http::{extern#0}::Bun__NodeHTTPServerSocket__close");
  const internalSocket = self as InternalSocket;
  switch (internalSocket.kind) {
    case InternalSocketKind.Connected:
      internalSocket.value.close(code);
      return;
    case InternalSocketKind.UwsHttp:
      internalSocket.value.close(code);
      return;
    case InternalSocketKind.Connecting:
      connectingSocketClose(internalSocket.value);
      return;
    case InternalSocketKind.Detached:
      return;
    case InternalSocketKind.Transport: {
      const t = internalSocket.value.value!;
      t.close();
      return;
    }
  }
  unreachable();
}

/** Closes with a FIN before it returns; TLS sends close_notify but does not wait for the peer's, which `CloseCode.Normal` does. */
function newSocketHandlerCloseNow(self: InternalSocket): void {
  "use inline";
  if (self.kind === InternalSocketKind.Connected) {
    self.value.closeNow();
    return;
  }
  newSocketHandlerClose(self, CLOSE_CODE_FastShutdown);
}

export function newSocketHandlerShutdown(self: InternalSocket): void {
  if (self.kind === InternalSocketKind.UwsHttp) absent("bun_uws_sys::socket::uws_http::{extern#0}::Bun__NodeHTTPServerSocket__shutdown");
  const internalSocket = self as InternalSocket;
  switch (internalSocket.kind) {
    case InternalSocketKind.Connected:
      internalSocket.value.shutdown();
      return;
    case InternalSocketKind.UwsHttp:
      internalSocket.value.shutdown();
      return;
    case InternalSocketKind.Connecting:
      connectingSocketShutdown(internalSocket.value);
      return;
    case InternalSocketKind.Detached:
      return;
    case InternalSocketKind.Transport: {
      const t = internalSocket.value.value!;
      t.shutdown();
      return;
    }
  }
  unreachable();
}

export function newSocketHandlerWrite<IS_SSL extends Exact<boolean>>(self: InternalSocket, data: Bytes, isSsl: IS_SSL): i32 {
  if (self.kind === InternalSocketKind.UwsHttp) return write(self.value, isSsl, data);
  const internalSocket = self as InternalSocket;
  switch (internalSocket.kind) {
    case InternalSocketKind.Connected:
      return internalSocket.value.write(data);
    case InternalSocketKind.UwsHttp:
      return internalSocket.value.write(data);
    case InternalSocketKind.Connecting:
    case InternalSocketKind.Detached:
      return 0;
    case InternalSocketKind.Transport: {
      const t = internalSocket.value.value!;
      return t.write(data)[0];
    }
  }
  unreachable();
}

export function newSocketHandlerFlush(self: InternalSocket): void {
  switch (self.kind) {
    case InternalSocketKind.Connected:
    case InternalSocketKind.UwsHttp:
    case InternalSocketKind.Connecting:
    case InternalSocketKind.Detached:
      return;
    case InternalSocketKind.Transport: {
      const t = self.value.value!;
      t.flush();
      return;
    }
  }
}

/** Fires `onTimeout` once, at the first 4 s sweep after `seconds` have passed. 0 disarms. */
export function newSocketHandlerSetTimeout(self: InternalSocket, seconds: u32): void {
  // The timer of a connection that uWS owns is uWS's.
  if (self.kind === InternalSocketKind.UwsHttp) return;
  const internalSocket = self as InternalSocket;
  switch (internalSocket.kind) {
    case InternalSocketKind.Connected:
      internalSocket.value.setTimeout(seconds);
      return;
    case InternalSocketKind.UwsHttp:
      internalSocket.value.setTimeout(seconds);
      return;
    case InternalSocketKind.Connecting:
    case InternalSocketKind.Detached:
      return;
    case InternalSocketKind.Transport: {
      const t = internalSocket.value.value!;
      t.setTimeout(seconds);
      return;
    }
  }
  unreachable();
}

/**
 * A connect that has not completed yet is left alone (like the
 * `connecting` arm): the open re-arms reads, so latching a pause here
 * would only make the next real `pause()` a no-op.
 */
export function newSocketHandlerPauseStream(self: InternalSocket): boolean {
  if (self.kind === InternalSocketKind.UwsHttp) {
    absent("bun_uws_sys::socket::uws_http::{extern#0}::Bun__NodeHTTPServerSocket__setReadsPaused");
  }
  const internalSocket = self as InternalSocket;
  let s: Pinned<UsSocketT>;
  switch (internalSocket.kind) {
    case InternalSocketKind.Connected:
      s = internalSocket.value;
      break;
    case InternalSocketKind.UwsHttp:
      s = internalSocket.value;
      break;
    case InternalSocketKind.Connecting:
      return false;
    case InternalSocketKind.Detached:
      return true;
    case InternalSocketKind.Transport: {
      const t = internalSocket.value.value!;
      return t.pauseStream();
    }
  }
  if (s.isEstablished()) {
    s.pause();
    return true;
  }
  return false;
}

export function newSocketHandlerResumeStream(self: InternalSocket): boolean {
  if (self.kind === InternalSocketKind.UwsHttp) {
    absent("bun_uws_sys::socket::uws_http::{extern#0}::Bun__NodeHTTPServerSocket__setReadsPaused");
  }
  const internalSocket = self as InternalSocket;
  let s: Pinned<UsSocketT>;
  switch (internalSocket.kind) {
    case InternalSocketKind.Connected:
      s = internalSocket.value;
      break;
    case InternalSocketKind.UwsHttp:
      s = internalSocket.value;
      break;
    case InternalSocketKind.Connecting:
      return false;
    case InternalSocketKind.Detached:
      return true;
    case InternalSocketKind.Transport: {
      const t = internalSocket.value.value!;
      return t.resumeStream();
    }
  }
  if (s.isEstablished()) {
    s.resume();
    return true;
  }
  return false;
}

export function newSocketHandlerSetKeepAlive(self: InternalSocket, enabled: boolean, delay: u32): boolean {
  if (self.kind === InternalSocketKind.Connected || self.kind === InternalSocketKind.UwsHttp) {
    return self.value.setKeepalive(enabled, delay) === 0;
  }
  return false;
}

/**
 * Refuse a bad server chain during the handshake, before the client
 * certificate goes out. Client-only; call it before the handshake is driven.
 */
export function newSocketHandlerSetInlineReject<IS_SSL extends Exact<boolean>>(self: InternalSocket, isSsl: IS_SSL): void {
  newSocketHandlerWithOpenSsl(self, usSslSetInlineReject, isSsl);
}

/** Drop the handshake flight that usockets holds across the handshake callback. */
function newSocketHandlerReleaseHeldFlight(self: InternalSocket): void {
  "use inline";
  if (self.kind === InternalSocketKind.Connected) self.value.releaseHeldFlight();
}

/** `SSL*` if this is a TLS socket, else `null`. */
function newSocketHandlerSsl<IS_SSL extends Exact<boolean>>(self: InternalSocket, isSsl: IS_SSL): SSL | null | undefined {
  "use inline";
  // A connecting socket has no `SSL` yet (its native handle is a
  // sentinel, not a pointer).
  if (!isSsl || self.kind === InternalSocketKind.Connecting) return undefined;
  const nativeHandle = newSocketHandlerGetNativeHandle(self);
  return nativeHandle !== null ? (nativeHandle as SSL | null) : undefined;
}

/** SAFETY: the socket is detached, connecting, or open with TLS attached. The borrow is last used before it closes or anything else touches its `SSL`. */
export function newSocketHandlerSslMut<IS_SSL extends Exact<boolean>>(self: InternalSocket, isSsl: IS_SSL): SSL | null {
  "use inline";
  const isSslSsl = newSocketHandlerSsl(self, isSsl);
  return isSslSsl !== undefined ? isSslSsl! : null;
}

/** For an `f` that neither closes the socket nor runs script. */
function newSocketHandlerWithOpenSsl<IS_SSL extends Exact<boolean>>(self: InternalSocket, f: (a: SSL) => void, isSsl: IS_SSL): true | null {
  const isSslSsl = newSocketHandlerSsl(self, isSsl);
  if (!(isSslSsl !== undefined && !newSocketHandlerIsClosed(self))) return null;
  f(isSslSsl!);
  return true;
}

/**
 * `*SSL` when `IS_SSL`, raw fd-as-ptr otherwise. Type-erased to
 * `*mut c_void` here because const-generic type dispatch
 * (`NativeSocketHandleType(isSsl)`) is unsupported in stable Rust;
 * callers `cast()` immediately anyway.
 */
export function newSocketHandlerGetNativeHandle(self: InternalSocket): unknown | null {
  switch (self.kind) {
    case InternalSocketKind.Connected:
      return self.value.getNativeHandle();
    case InternalSocketKind.UwsHttp:
      return self.value.getNativeHandle();
    case InternalSocketKind.Connecting: {
      const h = null as unknown;
      if (h === null) return null;
      return h;
    }
    case InternalSocketKind.Transport: {
      const ssl = self.value.value!.ssl();
      return ssl !== undefined ? ssl : null;
    }
    case InternalSocketKind.Detached:
      return null;
  }
}

/** Typed ext storage. `null` for non-uSockets transports. */
export function newSocketHandlerExt(self: InternalSocket): ActiveSocketSlot | null | undefined {
  if (self.kind === InternalSocketKind.Connected) return self.value.extPtr<ActiveSocketSlot>();
  if (self.kind === InternalSocketKind.Connecting) return connectingSocketExtPtr<ActiveSocketSlot>(self.value);
  return undefined;
}

export function newSocketHandlerRemotePort(self: InternalSocket): u16 | null {
  if (self.kind === InternalSocketKind.Connected || self.kind === InternalSocketKind.UwsHttp) return self.value.remotePort();
  return null;
}

export function newSocketHandlerRemoteAddress(self: InternalSocket, buf: Bytes): Bytes | null {
  if (self.kind === InternalSocketKind.Connected || self.kind === InternalSocketKind.UwsHttp) {
    const s = self.value;
    return orNull(() => s.remoteAddress(buf), ThrownUwsSysErrorError);
  }
  return null;
}

export function newSocketHandlerFrom(socket: Pinned<UsSocketT>): InternalSocket {
  return { kind: InternalSocketKind.Connected, value: socket };
}

export function newSocketHandlerFromConnecting(connecting: Pinned<UsSocketT>): InternalSocket {
  return { kind: InternalSocketKind.Connecting, value: connecting };
}

export function newSocketHandlerFromAny(socket: InternalSocket): InternalSocket {
  return socket;
}

/** TODO: rename to ConnectedSocket */
export const enum AnySocketKind {
  SocketTcp,
  SocketTls,
}
export type AnySocket =
  | { readonly kind: AnySocketKind.SocketTcp; readonly value: InternalSocket }
  | { readonly kind: AnySocketKind.SocketTls; readonly value: InternalSocket };

export function anySocketDefault(): AnySocket {
  return { kind: AnySocketKind.SocketTcp, value: internalSocketDefault() };
}

export function anySocketFrom<SSL_ extends Exact<boolean>>(s: InternalSocket, ssl: SSL_): AnySocket {
  "use inline";
  if (ssl) return { kind: AnySocketKind.SocketTls, value: s };
  return { kind: AnySocketKind.SocketTcp, value: s };
}

export function newSocketHandlerTryFrom(s: AnySocket): InternalSocket | null {
  const isSsl = s.kind === AnySocketKind.SocketTls;
  return isSsl === false ? anySocketSocket(s) : null;
}

export function anySocketCloseNow(self: AnySocket): void {
  if (self.kind === AnySocketKind.SocketTcp) {
    newSocketHandlerCloseNow(self.value);
    return;
  }
  newSocketHandlerCloseNow(self.value);
}

export function anySocketIsClosed(self: AnySocket): boolean {
  "use inline";
  if (self.kind === AnySocketKind.SocketTcp) return newSocketHandlerIsClosed(self.value);
  return newSocketHandlerIsClosed(self.value);
}

export function anySocketReleaseHeldFlight(self: AnySocket): void {
  "use inline";
  if (self.kind === AnySocketKind.SocketTcp) {
    newSocketHandlerReleaseHeldFlight(self.value);
    return;
  }
  newSocketHandlerReleaseHeldFlight(self.value);
}

export function anySocketWrite(self: AnySocket, data: Bytes): i32 {
  "use inline";
  if (self.kind === AnySocketKind.SocketTcp) return newSocketHandlerWrite(self.value, data, false);
  return newSocketHandlerWrite(self.value, data, true);
}

export function anySocketSocket(self: AnySocket): InternalSocket {
  "use inline";
  if (self.kind === AnySocketKind.SocketTcp) return self.value;
  return self.value;
}

export function anySocketAsTls(self: AnySocket): InternalSocket | null {
  "use inline";
  if (self.kind === AnySocketKind.SocketTcp) return null;
  return self.value;
}
