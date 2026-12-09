"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import {
  Wire,
  addressOfPeer,
  beginHandshake,
  closeWire,
  dropFlightOfWire,
  hasInputOnWire,
  isWireClosed,
  isWireOpen,
  isWireShutDown,
  pauseWire,
  portOfPeer,
  resumeWire,
  sendOnWire,
  setOptionOfWire,
  shutDownWire,
  timeWire,
} from "../../../rust/sockets.ts";
import { bitOf } from "dough";
import type { SSL } from "../boringssl-sys/boringssl.ts";
import { usSslPeerDisconnectedError } from "./ssl.ts";
import { Channel } from "../../runtime/cli/test/parallel/channel.ts";
import { UsBunVerifyErrorT, onHandshake } from "../../uws-sys/index.ts";
import type { SocketKind } from "../../uws-sys/socket-kind.ts";
import { CloseCode, QueuedInput } from "../../uws-sys/us-socket-t.ts";

export class UsSocketT implements Value {
  constructor(
    public wire: Wire | null,
    public kind: SocketKind,
    public ext: unknown,
    public ssl: SSL | null,
    public lookupError: i32,
  ) {}

  getWire(this: Pinned<UsSocketT>): Wire {
    return this.wire!;
  }

  pause(this: Pinned<UsSocketT>): void {
    pauseWire(this.getWire());
  }

  resume(this: Pinned<UsSocketT>): void {
    resumeWire(this.getWire());
  }

  close(this: Pinned<UsSocketT>, code: CloseCode): void {
    closeWire(this.getWire(), code);
  }

  closeNow(this: Pinned<UsSocketT>): void {
    this.close(CloseCode.fast_shutdown);
  }

  shutdown(this: Pinned<UsSocketT>): void {
    shutDownWire(this.getWire());
  }

  isClosed(this: Pinned<UsSocketT>): boolean {
    return isWireClosed(this.getWire());
  }

  isShutdown(this: Pinned<UsSocketT>): boolean {
    return isWireShutDown(this.getWire());
  }

  isEstablished(this: Pinned<UsSocketT>): boolean {
    return isWireOpen(this.getWire());
  }

  write(this: Pinned<UsSocketT>, data: Bytes): i32 {
    "use inline";
    return Math.max(sendOnWire(this.getWire(), data), 0) | 0;
  }

  writeCheckError(this: Pinned<UsSocketT>, data: Bytes): [i32, i32] {
    "use inline";
    const sent = sendOnWire(this.getWire(), data) | 0;
    return [Math.max(sent, 0), Math.max(0 - sent, 0)];
  }

  releaseHeldFlight(this: Pinned<UsSocketT>): void {
    dropFlightOfWire(this.getWire());
  }

  remotePort(this: Pinned<UsSocketT>): u16 | null {
    "use inline";
    const port = portOfPeer(this.getWire());
    return port >= 0 && port <= 0xffff ? port : null;
  }

  remoteAddress(this: Pinned<UsSocketT>, buf: Bytes): Bytes {
    "use inline";
    const address = addressOfPeer(this.getWire());
    buf.set(address);
    return buf.subarray(0, address.length);
  }

  setTimeout(this: Pinned<UsSocketT>, seconds: u32): void {
    timeWire(this.getWire(), seconds);
  }

  setKeepalive(this: Pinned<UsSocketT>, enabled: boolean, delay: u32): i32 {
    "use inline";
    setOptionOfWire(this.getWire(), 6, 4, delay | 0);
    return setOptionOfWire(this.getWire(), 1, 9, bitOf(enabled)) | 0;
  }

  getNativeHandle(this: Pinned<UsSocketT>): unknown | null {
    return this.ssl;
  }

  extPtr<T>(this: Pinned<UsSocketT>): T | null {
    return this.ext as T | null;
  }

  getKind(this: Pinned<UsSocketT>): SocketKind {
    return this.kind;
  }

  startTlsHandshake(this: Pinned<UsSocketT>): void {
    beginHandshake(this.getWire());
  }

  getVerifyError(this: Pinned<UsSocketT>): UsBunVerifyErrorT {
    "use inline";
    const ssl = this.ssl;
    return ssl !== null ? ssl.trouble() : UsBunVerifyErrorT.default();
  }

  rejectSend(this: Pinned<UsSocketT>, given: i32): void {
    this.shutdown();
  }

  queuedInput(this: Pinned<UsSocketT>): QueuedInput {
    "use inline";
    if (hasInputOnWire(this.getWire())) return QueuedInput.Data;
    return QueuedInput.None;
  }
}

export function tell_ChannelChannel(it: Pinned<UsSocketT>, event: u8, code: i32, data: Bytes): void {
  switch (event) {
    case 0:
      return;
    case 1:
      Channel.onData(it, data);
      return;
    case 2:
      Channel.onWritable(it);
      return;
    case 3:
      if (Channel.HAS_ON_END) return;
      it.close(CloseCode.normal);
      return;
    case 4:
      Channel.onClose(it, code);
      return;
    case 5:
      if (Channel.HAS_ON_TIMEOUT) return;
      break;
    case 6:
    case 7:
      it.lookupError = event === 7 ? code : 0;
      return;
    case 8:
      if (Channel.HAS_ON_HANDSHAKE) {
        onHandshake(it, code === 1, code < 0 ? usSslPeerDisconnectedError() : it.getVerifyError());
        return;
      }
      break;
  }
}

export function tell<
  HClass extends { readonly HAS_ON_END: true; readonly HAS_ON_TIMEOUT: true | false },
  OfH extends {
    onOpen2(s: Pinned<UsSocketT>): void;
    onData2(s: Pinned<UsSocketT>, data: Bytes): void;
    onWritable2(s: Pinned<UsSocketT>): void;
    onEnd2(s: Pinned<UsSocketT>): void;
    onClose2(s: Pinned<UsSocketT>, code: i32): void;
    onTimeout2(s: Pinned<UsSocketT>): void;
    onConnectingError2(cs: Pinned<UsSocketT>, code: i32): void;
    HAS_ON_HANDSHAKE(): true | boolean;
    onHandshake2(s: Pinned<UsSocketT>, ok: boolean, err: UsBunVerifyErrorT): void;
  },
>(it: Pinned<UsSocketT>, event: u8, code: i32, data: Bytes, classOfH: HClass, ofH: OfH): void {
  switch (event) {
    case 0:
      ofH.onOpen2(it);
      return;
    case 1:
      ofH.onData2(it, data);
      return;
    case 2:
      ofH.onWritable2(it);
      return;
    case 3:
      if (classOfH.HAS_ON_END) {
        ofH.onEnd2(it);
        return;
      }
      it.close(CloseCode.normal);
      return;
    case 4:
      ofH.onClose2(it, code);
      return;
    case 5:
      if (classOfH.HAS_ON_TIMEOUT) {
        ofH.onTimeout2(it);
        return;
      }
      break;
    case 6:
    case 7:
      it.lookupError = event === 7 ? code : 0;
      ofH.onConnectingError2(it, event === 7 ? 111 : code);
      return;
    case 8:
      if (ofH.HAS_ON_HANDSHAKE()) {
        ofH.onHandshake2(it, code === 1, code < 0 ? usSslPeerDisconnectedError() : it.getVerifyError());
        return;
      }
      break;
  }
}
