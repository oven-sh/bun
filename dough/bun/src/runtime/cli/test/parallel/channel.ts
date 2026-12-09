"use on demand";
import { Buf } from "../../../../../rust/buf.ts";
import type { Bytes } from "../../../../../rust/bytes.ts";
import { caught } from "../../../../../rust/core.ts";
import { pinned } from "../../../../../rust/vec.ts";
import { load32 } from "dough";
import { vecDrainFront } from "../../../../collections/vec-ext.ts";
import { vecExprFlagsDefault } from "../../../../common/answers.ts";
import { ThrownExtSlotChannelChannel } from "../../../../common/records.ts";
import type { VirtualMachine } from "../../../../jsc/virtual-machine.ts";
import { socketGroupConnectWithExt_ExtSlotChannelChannelFalse } from "../../../../model/uws-sys/socket-group.ts";
import type { UsSocketT } from "../../../../model/uws-sys/us-socket.ts";
import { jsCellDefault2 } from "../../../../ptr/index.ts";
import { HEADER_LEN, Kind, MAX_PAYLOAD, Reader, kindTryFrom } from "./frame.ts";
import type { File } from "../../../../sys/file.ts";
import { socketWithExtExt_ExtSlotChannelChannel } from "../../../../uws-sys/index.ts";
import {
  CLOSE_CODE_Normal,
  type InternalSocket,
  internalSocketDefault,
  newSocketHandlerClose,
  newSocketHandlerIsDetached,
  newSocketHandlerSetTimeout,
  newSocketHandlerWrite,
} from "../../../../uws-sys/socket.ts";
import { type ConnectTarget, ConnectTargetKind } from "../../../../uws-sys/socket-group.ts";
import { SocketKind } from "../../../../uws-sys/socket-kind.ts";

export class Channel {
  constructor(
    /** Incoming bytes that the owner has not read as frames yet. */
    readonly in_: Inline<Pinned<Buf>>,
    /** `in` has grown since the owner last took it. */
    public hasIncoming: boolean,
    /** Outgoing bytes the kernel didn't accept yet. */
    readonly out: Inline<Pinned<Buf>>,
    public done: boolean,
    /**
     * The peer's byte stream stopped decoding as frames, i.e. something in
     * the peer wrote straight to fd 3: a length `nextFrame` rejected. Set
     * together with `done`. The coordinator kills
     * such a worker and reports this rather than the exit status it caused.
     */
    public corruptFrame: boolean,
    /** A corrupt frame or a failed write that the coordinator has not killed the worker for yet. */
    public killPending: boolean,
    readonly backend: Inline<Pinned<PosixBackend>>,
  ) {}

  become(other: Channel): void {
    this.in_.become(other.in_);
    this.hasIncoming = other.hasIncoming;
    this.out.become(other.out);
    this.done = other.done;
    this.corruptFrame = other.corruptFrame;
    this.killPending = other.killPending;
    this.backend.become(other.backend);
  }

  static get HAS_ON_END(): false {
    return false;
  }

  static get HAS_ON_HANDSHAKE(): false {
    return false;
  }

  static get HAS_ON_TIMEOUT(): false {
    return false;
  }

  static default(): Channel {
    "use inline";
    return new Channel(
      jsCellDefault2(vecExprFlagsDefault),
      /* hasIncoming */ false,
      /* out */ jsCellDefault2<Pinned<Buf>>(vecExprFlagsDefault),
      /* done */ false,
      /* corruptFrame */ false,
      /* killPending */ false,
      PosixBackend.default().moved(),
    );
  }

  /**
   * Adopt a duplex fd into the channel and start reading. POSIX: the
   * socketpair end. Windows: the inherited named-pipe end (worker side).
   */
  static adopt(this_: Channel, vm: VirtualMachine, end: Pinned<File>): boolean {
    let endLives = true;
    try {
      // As on POSIX: the link is no work of the tests, and the worker holds the loop itself while it waits for a command.
      // `pipe` closes it.
      const target: ConnectTarget = { kind: ConnectTargetKind.Fd, fd: end.handle };
      const channel = this_;
      const sock = caught(
        () => socketGroupConnectWithExt_ExtSlotChannelChannelFalse(SocketKind.Dynamic, null, target, 0, this_),
        ThrownExtSlotChannelChannel,
      );
      if (!!(sock instanceof ThrownExtSlotChannelChannel)) return false;
      const other = sock;
      channel.backend.socket = other;
      // `sock` closes it.
      endLives = false;
      end.intoRaw();
      newSocketHandlerSetTimeout(sock, 0);
      return true;
    } finally {
      if (endLives) end.drop();
    }
  }

  /** `adopt` for the coordinator's end, which it shares with no other process. */
  static adoptExclusive(this_: Channel, vm: VirtualMachine, end: Pinned<File>): boolean {
    "use inline";
    return Channel.adopt(this_, vm, end);
  }

  /**
   * Queue and write a complete encoded frame. If the kernel accepts only
   * part of it (or there's already a backlog), the remainder is buffered
   * and the writable callback finishes it.
   */
  send(frameBytes: Bytes): void {
    if (this.done) return;
    if (this.out.length !== 0) {
      this.out.add(frameBytes);
      return;
    }
    const wrote = newSocketHandlerWrite(this.backend.socket, frameBytes, false);
    const w = wrote > 0 ? wrote : 0;
    if (w < frameBytes.length) this.out.add(frameBytes.subarray(w));
  }

  /** True while any encoded bytes are still queued or in flight. */
  hasPendingWrites(): boolean {
    return this.out.length !== 0;
  }

  /** Best-effort drain of any buffered writes. */
  flush(): void {
    while (!this.done) {
      const value = pinned(new Buf());
      const slot = this.out;
      const pending = pinned(slot.moved());
      slot.become(value);
      let head: usize = this.backend.outHead;
      if (pending.length <= head) {
        this.backend.outHead = 0;
        this.out.become(pending);
        return;
      }
      const wrote = newSocketHandlerWrite(this.backend.socket, pending.room.subarray(head, pending.length), false);
      const w = Math.min(wrote >= 0 ? wrote : 0, pending.length - head);
      head += w;
      if (head === pending.length) {
        pending.length = 0;
        head = 0;
      } else if (head >= pending.length - head) {
        // Sent prefix caught up to the tail: compact (amortized linear).
        vecDrainFront(pending, head);
        head = 0;
      }
      this.backend.outHead = head;
      const cur = this.out;
      pending.add(cur.bytes());
      cur.become(pending);
      if (wrote <= 0) return;
    }
  }

  ingest(data: Bytes): void {
    "use inline";
    if (this.done) return;
    this.in_.add(data);
    this.hasIncoming = true;
  }

  /** `null` if nothing has arrived since the last call. Goes back through `restoreIncoming`. */
  takeIncoming(): Pinned<IncomingFrames> | null {
    const old = this.hasIncoming;
    this.hasIncoming = false;
    if (old) {
      const value = pinned(new Buf());
      const slot = this.in_;
      const slotOld = pinned(slot.moved());
      slot.become(value);
      return new IncomingFrames(slotOld.moved(), 0, false);
    }
    return null;
  }

  restoreIncoming(incoming: Pinned<IncomingFrames>): void {
    if (incoming.isCorrupt) {
      this.markCorrupt();
      return;
    }
    vecDrainFront(incoming.bytes, incoming.head);
    const value = incoming.bytes;
    this.in_.become(value);
  }

  markFailed(): void {
    "use inline";
    this.done = true;
    this.killPending = true;
  }

  markCorrupt(): void {
    "use inline";
    this.corruptFrame = true;
    this.markFailed();
  }

  drop(): void {
    this.done = true;
    const sock = this.backend.socket;
    this.backend.socket = internalSocketDefault();
    if (!newSocketHandlerIsDetached(sock)) {
      // `in` / `out` Vec drop automatically.
      newSocketHandlerClose(sock, CLOSE_CODE_Normal);
    }
  }

  [Symbol.dispose](): void {
    "use inline";
    this.drop();
  }

  static onData(s: Pinned<UsSocketT>, data: Bytes): void {
    socketWithExtExt_ExtSlotChannelChannel(s).ingest(data);
  }

  static onWritable(s: Pinned<UsSocketT>): void {
    "use inline";
    socketWithExtExt_ExtSlotChannelChannel(s).flush();
  }

  static onClose(s: Pinned<UsSocketT>, given: i32): void {
    "use inline";
    const this_ = socketWithExtExt_ExtSlotChannelChannel(s);
    this_.backend.socket = internalSocketDefault();
    this_.done = true;
  }
}

/** `in`, taken out while its frames are decoded. */
export class IncomingFrames implements Value {
  constructor(
    readonly bytes: Inline<Pinned<Buf>>,
    public head: usize,
    public isCorrupt: boolean,
  ) {}

  nextFrame(this: Pinned<IncomingFrames>): [Kind, Pinned<Reader>] | null {
    const from = this.head;
    if (this.bytes.length - from < 5) return null;
    const x = this.bytes.room.subarray(from, from + 5);
    const rest = this.bytes.room.subarray(from + 5, this.bytes.length);
    const kind = x[4];
    const len = x.subarray(0, 4);
    const len2 = load32(len, 0);
    // `Ready` carries no payload.
    const kind2 = kindTryFrom(kind);
    if (!(kind2 !== null && len2 <= MAX_PAYLOAD && (kind2 !== Kind.Ready || len2 === 0))) {
      this.isCorrupt = true;
      return null;
    }
    if (len2 > rest.length) return null;
    const p = rest.subarray(0, len2);
    this.head += HEADER_LEN + p.length;
    return [kind2, new Reader(p)];
  }
}

class PosixBackend implements Value {
  constructor(
    public socket: InternalSocket,
    /**
     * Bytes at the front of `out` already written to the kernel;
     * front-draining per partial write instead is quadratic in backlog size.
     */
    public outHead: usize,
  ) {}

  moved(): PosixBackend {
    return new PosixBackend(this.socket, this.outHead);
  }

  become(this: Pinned<PosixBackend>, other: PosixBackend): void {
    this.socket = other.socket;
    this.outHead = other.outHead;
  }

  static default(): Pinned<PosixBackend> {
    return new PosixBackend(internalSocketDefault(), 0);
  }
}
