"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ptr } from "../../../rust/pointers.ts";
import {
  Secrets,
  hasEndedSecurely,
  hasFailedSecurely,
  hasShakenHands,
  isPeerNamed,
  newSecure,
  rejectInHandshake,
  seal,
  sealEnd,
  takePlain,
  takeSealed,
  unsealPart,
} from "../../../rust/sockets.ts";
import { pinned } from "../../../rust/vec.ts";
import { SSL } from "../boringssl-sys/boringssl.ts";
import { newAliasableBox } from "../../ptr/index.ts";
import {
  FLAGS_CLOSED_NOTIFIED,
  FLAGS_FATAL_ERROR,
  FLAGS_HANDSHAKE_MASK,
  FLAGS_RECEIVED_SSL_SHUTDOWN,
  FLAGS_SENT_SSL_SHUTDOWN,
  type Flags,
  type Handler,
  HandshakeState,
  SSLWrapper,
  ThrownWriteDataError,
  WriteDataError,
  flagsHandshakeState,
  flagsSetBit,
} from "../../uws/index.ts";

export class ToFlagsOfInner extends Ptr<u8> {
  constructor(private readonly it: Pinned<Inner>) {
    super();
  }

  get(): u8 {
    return this.it.flags;
  }

  set(x: u8): void {
    this.it.flags = x;
  }
}

export function checkServerIdentity(ssl: SSL, host: Bytes): boolean {
  return isPeerNamed(ssl.value, host);
}

export class Inner implements Value {
  constructor(
    public flags: Flags,
    public ssl: SSL | null,
    readonly incoming: Inline<Pinned<Buf>>,
    readonly outgoing: Inline<Pinned<Buf>>,
    public isBlocked: boolean,
    public isReadShutdown: boolean,
  ) {}
}

function inner(it: SSLWrapper): Pinned<Inner> {
  return it.inner;
}

export function initWithCtx(context: Secrets, given: boolean): SSLWrapper {
  const [flags, incoming, outgoing, isBlocked, isReadShutdown]: [Flags, Pinned<Buf>, Pinned<Buf>, boolean, boolean] = [
    0,
    pinned(new Buf()),
    pinned(new Buf()),
    false,
    false,
  ];
  const ssl: SSL | null = SSL.of(newSecure(context));
  return new SSLWrapper(
    newAliasableBox<Pinned<Inner>>(new Inner(flags, ssl, incoming.moved(), outgoing.moved(), isBlocked, isReadShutdown)),
  );
}

export function ssl(it: SSLWrapper): SSL | null {
  return inner(it).ssl;
}

export function setInlineReject(it: SSLWrapper): void {
  "use inline";
  const ssl = inner(it).ssl;
  let x: true | null;
  if (ssl !== null) {
    rejectInHandshake(ssl.value);
    x = true;
  } else {
    x = null;
  }
}

export function hasPendingData(it: SSLWrapper): boolean {
  "use inline";
  return inner(it).ssl !== null && !(inner(it).incoming.length === 0 && inner(it).outgoing.length === 0);
}

export function flush(it: SSLWrapper, handler: Handler): void {
  "use inline";
  inner(it).isBlocked = false;
  handleTraffic(it, handler);
}

export function refusedCiphertext(it: SSLWrapper): usize {
  "use inline";
  if (inner(it).isBlocked) return inner(it).outgoing.length;
  return 0;
}

function handleWriting(it: SSLWrapper, handler: Handler): void {
  const ssl = inner(it).ssl;
  if (ssl === null) return;
  inner(it).outgoing.add(takeSealed(ssl.value));
  if (inner(it).isBlocked || inner(it).outgoing.length === 0) return;
  const pending = pinned(inner(it).outgoing.taken());
  const sent = it.triggerWannaWriteCallback(handler, pending.bytes());
  pending.cut(0, sent);
  inner(it).isBlocked = pending.length !== 0;
  pending.add(inner(it).outgoing.taken().bytes());
  inner(it).outgoing.become(pending);
}

export function deinit(it: SSLWrapper): void {
  flagsSetBit(new ToFlagsOfInner(inner(it)), FLAGS_CLOSED_NOTIFIED, true);
  inner(it).ssl = null;
}

export function receiveData(it: SSLWrapper, handler: Handler, data: Bytes): void {
  "use inline";
  inner(it).incoming.add(data);
  handleTraffic(it, handler);
}

export function writeData(it: SSLWrapper, handler: Handler, data: Bytes): usize {
  const isOver = (inner(it).flags & FLAGS_SENT_SSL_SHUTDOWN) !== 0 || (inner(it).flags & FLAGS_FATAL_ERROR) !== 0;
  const ssl = inner(it).ssl;
  if (!(ssl !== null && !isOver)) throw new ThrownWriteDataError(WriteDataError.ConnectionClosed);
  if (data.length !== 0 && flagsHandshakeState(new ToFlagsOfInner(inner(it))) === HandshakeState.HandshakePending) {
    handleTraffic(it, handler);
    throw new ThrownWriteDataError(WriteDataError.WantRead);
  }
  seal(ssl.value, data);
  handleTraffic(it, handler);
  return data.length;
}

export function handleTraffic(it: SSLWrapper, handler: Handler): void {
  for (;;) {
    const ssl = inner(it).ssl;
    if (!(ssl !== null && (inner(it).flags & FLAGS_CLOSED_NOTIFIED) === 0)) break;
    const taken = unsealPart(ssl.value, inner(it).incoming.bytes());
    inner(it).incoming.cut(0, taken);
    handleWriting(it, handler);
    const hasFailed = hasFailedSecurely(ssl.value);
    flagsSetBit(new ToFlagsOfInner(inner(it)), FLAGS_FATAL_ERROR, hasFailed);
    if (hasShakenHands(ssl.value) && flagsHandshakeState(new ToFlagsOfInner(inner(it))) === HandshakeState.HandshakePending) {
      const result = inner(it);
      result.flags = (result.flags & (~FLAGS_HANDSHAKE_MASK & 255)) | HandshakeState.HandshakeCompleted;
      handler.onHandshake(!hasFailed, ssl.trouble());
      continue;
    }
    const plain = takePlain(ssl.value);
    if (plain.length !== 0) {
      it.triggerDataCallback(handler, plain);
    } else if (hasFailed) {
      it.triggerCloseCallback(handler);
    } else if (hasEndedSecurely(ssl.value)) {
      flagsSetBit(new ToFlagsOfInner(inner(it)), FLAGS_RECEIVED_SSL_SHUTDOWN, true);
      sealEnd(ssl.value);
      flagsSetBit(new ToFlagsOfInner(inner(it)), FLAGS_SENT_SSL_SHUTDOWN, true);
      handleWriting(it, handler);
      it.triggerCloseCallback(handler);
    } else if (taken === 0) {
      return;
    }
  }
}
