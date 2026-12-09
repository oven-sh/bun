"use dough";
"use on demand";
import { hasRoomFor, load32, reserveSparsely, validUtf8 } from "dough";
import { Queue } from "../net/queue.ts";
import { Peer, Socket } from "../net/socket.ts";
import { Container, Deflater, Flush, Strategy } from "../zlib/deflater.ts";
import { Result, Unpacker, Wrapping } from "../zlib/unpack.ts";
import { applyMask, COMPRESSED, Failure, FINAL, Frames, isValidCloseCode, MOST_CONTROL_BYTES, Opcode, writeFrameHead } from "./frames.ts";
import { Agreement, randomBytes } from "./handshake.ts";

const NOTHING = new Uint8Array(0);
const FLUSH = new Uint8Array([0, 0, 255, 255]);
const forgetful = new Unpacker(Wrapping.Raw, 15);
const MOST_AT_ONCE = 131072;
const ALL = 2 ** 40;
const MOST_RESERVED = 16777216;
/** With more than this waiting to be sent, pings are not answered. */
const MOST_BEFORE_PONG = 16777216;

/** What the two ends of a WebSocket have in common. */
export function textIn(bytes: Uint8Array): string | Failure {
  try {
    return validUtf8(bytes) ?? Failure.Text;
  } catch {
    return Failure.OutOfMemory;
  }
}

function loosely(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  } catch {
    return "";
  }
}

export abstract class Endpoint extends Peer implements Alone {
  hasSentClose = false;
  protected isReading = true;
  protected mostBytes: u32 = 4294967295;
  protected answersPings = true;
  protected checksText = true;
  /** What the other end has given, be it valid or not */
  protected closeCode: u16 = 0;
  protected readonly frames: Frames;
  private readonly message = new Queue();
  private readonly control = new Queue();
  /** If a message can refer to those before it */
  private deflater: Deflater | null = null;
  private unpacker: Unpacker | null = null;

  constructor(
    protected readonly isServer: boolean,
    protected readonly agreement: Agreement | null,
  ) {
    super();
    this.frames = new Frames(isServer, agreement !== null);
  }

  protected abstract frame(first: u8, payload: Uint8Array): void;
  /** How much waits to be sent */
  protected abstract backlog(): int;
  protected abstract gotText(text: string): void;
  /** Of a binary message, a ping or a pong */
  protected abstract gotBytes(bytes: Uint8Array, opcode: Opcode): void;
  protected abstract gotClose(code: u16, reason: string, payload: Uint8Array): void;
  protected abstract failed(failure: Failure): void;

  /** The number that goes with it */
  protected detailOf(failure: Failure): int {
    if (failure === Failure.CloseCode) return this.closeCode;
    return failure === Failure.ControlFrameTooBig || failure === Failure.ClosePayload ? this.frames.beginning & 127 : (this.frames.beginning >> 8) & 15;
  }

  failForLackOfMemory(): void {
    this.failed(Failure.OutOfMemory);
  }

  protected stopReading(): void {
    this.isReading = false;
    this.message.clear();
    this.control.clear();
  }

  private inflate(payload: Uint8Array, unpacker: Unpacker): Uint8Array | Failure {
    const before = new Queue();
    let result = Result.NeedsInput;
    for (let turn = 0; turn < 2 && result === Result.NeedsInput; turn++) {
      unpacker.read = 0;
      while ((result = unpacker.step(turn === 0 ? payload : FLUSH, MOST_AT_ONCE, false)) === Result.NeedsRoom) {
        before.add(unpacker.handOut(ALL));
        if (before.length > this.mostBytes) return Failure.MessageTooBig;
      }
    }
    if (result === Result.Ended) unpacker.goOn();
    const last = unpacker.handOut(ALL);
    if (before.length + last.length > this.mostBytes) return Failure.MessageTooBig;
    if (result === Result.BadData) return Failure.CompressedData;
    if (before.length === 0) return last.slice();
    before.add(last);
    return before.hasGap ? Failure.OutOfMemory : before.take();
  }

  private inflated(payload: Uint8Array): Uint8Array | Failure {
    const unpacker = this.unpacker ?? forgetful;
    try {
      return this.inflate(payload, unpacker);
    } catch {
      return Failure.OutOfMemory;
    } finally {
      if (unpacker === forgetful) unpacker.reset();
      else unpacker.wait();
    }
  }

  protected deliver(payload: Uint8Array, opcode: u8): void {
    if (opcode === Opcode.Binary) return this.gotBytes(payload, Opcode.Binary);
    const text = textIn(payload);
    if (typeof text === "number") this.failed(text);
    else this.gotText(text);
  }

  private gotMessage(payload: Uint8Array, opcode: u8): void {
    if (!this.frames.isCompressed) return this.deliver(payload, opcode);
    const bits = (this.isServer ? this.agreement?.clientBits : this.agreement?.serverBits) ?? 15;
    if (bits !== 0) this.unpacker ??= new Unpacker(Wrapping.Raw, this.isServer ? bits & 15 : 15);
    const whole = this.inflated(payload);
    if (typeof whole === "number") this.failed(whole);
    else this.deliver(whole, opcode);
  }

  private gotControl(payload: Uint8Array, opcode: u8): void {
    if (opcode !== Opcode.Close) {
      if (opcode === Opcode.Ping && this.answersPings && !this.hasSentClose && this.backlog() <= MOST_BEFORE_PONG) this.frame(FINAL | Opcode.Pong, payload);
      return this.gotBytes(payload, opcode === Opcode.Ping ? Opcode.Ping : Opcode.Pong);
    }
    if (payload.length === 0) return this.gotClose(1005, "", payload);
    if (payload.length === 1) return this.failed(Failure.ClosePayload);
    const code = payload[0] * 256 + payload[1];
    const reason = textIn(payload.subarray(2));
    this.closeCode = code;
    if (!isValidCloseCode(code)) this.failed(Failure.CloseCode);
    else if (typeof reason !== "number") this.gotClose(code, reason, payload);
    else if (this.checksText) this.failed(reason);
    else this.gotClose(code, loosely(payload.subarray(2)), payload);
  }

  private gotPiece(piece: Uint8Array): void {
    const opcode = this.frames.opcode;
    const isControl = opcode >= Opcode.Close;
    const kept = isControl ? this.control : this.message;
    if (this.frames.isComplete && kept.length === 0) return isControl ? this.gotControl(piece, opcode) : this.gotMessage(piece, opcode);
    if (piece.length === 0 && !this.frames.isComplete) return;
    if (!isControl && kept.length + piece.length > this.mostBytes) return this.failed(Failure.MessageTooBig);
    kept.expect(Math.min(piece.length + this.frames.remaining, MOST_RESERVED));
    kept.add(piece);
    if (kept.hasGap) return this.failed(Failure.OutOfMemory);
    if (!this.frames.isComplete) return;
    const whole = kept.take();
    if (isControl) this.gotControl(whole, opcode);
    else this.gotMessage(whole, opcode);
  }

  received(bytes: Uint8Array): void {
    for (let at = 0; at < bytes.length && this.isReading; ) {
      at = this.frames.next(bytes, at, this.mostBytes);
      if (this.frames.failure !== Failure.None) this.failed(this.frames.failure);
      else this.gotPiece(bytes.subarray(this.frames.start, this.frames.end));
    }
  }

  /** Null if it cannot be done. */
  private compress(payload: Uint8Array, agreement: Agreement): Uint8Array | null {
    const bits = this.isServer ? agreement.serverLimit : agreement.clientLimit;
    const remembers = (this.isServer ? agreement.serverBits : agreement.clientBits) !== 0;
    if (bits < 8 || !hasRoomFor(payload.length)) return null;
    const deflater = this.deflater ?? new Deflater(Container.Raw, bits, remembers && this.isServer ? bits - 7 : 8, 6, Strategy.Default);
    try {
      reserveSparsely(remembers);
      const out = deflater.pack(payload, remembers ? Flush.Sync : Flush.Full);
      this.deflater = remembers ? deflater : null;
      if (!remembers) deflater.free();
      return out.slice(0, out.length - 4);
    } catch {
      this.deflater = null;
      return null;
    } finally {
      reserveSparsely(false);
    }
  }

  protected write(payload: Uint8Array, opcode: Opcode, compresses: boolean, final: u8 = FINAL): void {
    const agreement = this.agreement;
    const out = compresses && agreement !== null && payload.length > 0 && payload.length < 1073741824 ? this.compress(payload, agreement) : null;
    if (out === null) this.frame(final | opcode, payload);
    else this.frame(final | COMPRESSED | opcode, out);
  }

  protected sendClose(code: int, reason: Uint8Array): void {
    if (this.hasSentClose) return;
    this.hasSentClose = true;
    const sent = code & 0xffff;
    if (sent === 0 || sent === 1005 || sent === 1006) return this.frame(FINAL | Opcode.Close, NOTHING);
    const payload = new Uint8Array(Math.min(reason.length + 2, MOST_CONTROL_BYTES));
    payload[0] = code >> 8;
    payload[1] = code;
    payload.set(reason.subarray(0, MOST_CONTROL_BYTES - 2), 2);
    this.frame(FINAL | Opcode.Close, payload);
  }
}

/** One that has the connection for itself */
export abstract class Plugged extends Endpoint {
  constructor(
    readonly socket: Socket,
    isServer: boolean,
    agreement: Agreement | null,
  ) {
    super(isServer, agreement);
  }

  protected backlog(): int {
    return this.socket.buffered;
  }

  received(bytes: Uint8Array): void {
    using cork = this.socket.cork();
    super.received(bytes);
  }

  protected frame(first: u8, payload: Uint8Array): void {
    if (!this.socket.canSend && (this.isServer || !this.socket.isBroken)) return;
    using cork = this.socket.cork();
    writeFrameHead(this.socket.out, first, payload.length, !this.isServer);
    if (this.isServer) return cork.add(payload);
    const key = randomBytes(4);
    const mask = load32(key, 0);
    cork.add(key);
    const room = cork.room(payload.length);
    applyMask(payload, room, mask);
    cork.wrote(payload.length);
  }
}
