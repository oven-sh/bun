"use dough";
import { as8, load, load64, splat32, store, store64, u64, wideFor, wrapU64, xor } from "dough";
import type { Queue } from "../net/queue.ts";

export const enum Opcode {
  Continuation = 0,
  Text = 1,
  Binary = 2,
  Close = 8,
  Ping = 9,
  Pong = 10,
}

export const enum Failure {
  None,
  Masking,
  Rsv1,
  Rsv2Or3,
  Opcode,
  Continuation,
  Interleaved,
  FragmentedControlFrame,
  ControlFrameTooBig,
  ClosePayload,
  CloseCode,
  Text,
  CompressedData,
  MessageTooBig,
  /** 2 ** 53 or more */
  Length,
  OutOfMemory,
}

export const MOST_CONTROL_BYTES = 125;
export const FINAL = 0x80;
export const COMPRESSED = 0x40;

export function isValidCloseCode(code: int): boolean {
  return (code >= 1000 && code <= 1003) || (code >= 1007 && code <= 1014) || (code >= 3000 && code <= 4999);
}

/** All whole pieces of 64 bytes */
function maskMost(from: Uint8Array, to: Uint8Array, mask: u32): void {
  wideFor(from.length, d => {
    const key = as8(splat32(d, mask));
    const end = Math.min(from.length, to.length);
    for (let i = 0; i + 64 <= end; i += 64) for (let k = 0; k + d.bytes <= 64; k += d.bytes) store(to, i + k, xor(load(d, from, i + k), key));
  });
}

/** `mask` has the first byte of the key in its lowest. `to` can be `from`. */
export function applyMask(from: Uint8Array, to: Uint8Array, mask: u32): void {
  "use total";
  const twice = wrapU64(u64(mask) * 0x100000001n);
  const size = Math.min(from.length, to.length);
  if (size >= 128) maskMost(from, to, mask);
  let i = size >= 128 ? size - (size & 63) : 0;
  for (; i + 8 <= from.length && i + 8 <= to.length; i += 8) store64(to, i, load64(from, i) ^ twice);
  for (; i < from.length && i < to.length; i++) to[i] = from[i] ^ (mask >>> ((i & 3) * 8));
}

/** All but the key. */
export function writeFrameHead(out: Queue, first: u8, length: usize, isMasked: boolean): void {
  const room = out.room(10);
  const size = length < 126 ? 0 : length < 65536 ? 2 : 8;
  room[0] = first;
  room[1] = (isMasked ? 128 : 0) | (size === 0 ? length : size === 2 ? 126 : 127);
  for (let i = size, n = length; i > 0; i--, n = Math.floor(n / 256)) room[1 + i] = n % 256;
  out.wrote(2 + size);
}

/** Takes what has been read apart. After each step there is a piece of the payload of a frame, which may be empty, or a failure. */
export class Frames implements Value {
  failure: Failure = Failure.None;
  /** That of the message, for a continuation */
  opcode: u8 = 0;
  isCompressed = false;
  /** Where the piece is */
  start: usize = 0;
  end: usize = 0;
  /** How much of the frame is still to come */
  remaining: u32 = 0;
  /** The piece is the last of a message or of a control frame. */
  isComplete = false;
  /** It fails at the first byte that is wrong, and not when the head is whole. */
  isEager = false;
  private isFinal = true;
  private isInFrame = false;
  private unfinished: u8 = 0;
  private mask: u32 = 0;
  private readonly head = new Uint8Array(14);
  private kept: Int<0, 14> = 0;

  /** The first two bytes of the last frame */
  get beginning(): u16 {
    return this.head[0] * 256 + this.head[1];
  }

  constructor(
    private readonly expectsMask: boolean,
    private readonly allowsCompression: boolean,
  ) {
    this.isEager = !expectsMask;
  }

  private check(first: u8, second: u8): Failure {
    const opcode = first & 15;
    if (this.isEager && (first & 0x30) !== 0) return Failure.Rsv2Or3;
    if (second >= 128 !== this.expectsMask) return Failure.Masking;
    if (!this.isEager && this.kept < 6) return Failure.None;
    const isCompressedWrongly = (first & COMPRESSED) !== 0 && ((opcode !== Opcode.Text && opcode !== Opcode.Binary) || !this.allowsCompression);
    if (isCompressedWrongly && !this.isEager) return Failure.Rsv1;
    if ((first & 0x30) !== 0) return Failure.Rsv2Or3;
    if ((opcode & 7) > 2) return Failure.Opcode;
    if (opcode === Opcode.Continuation && this.unfinished === 0) return Failure.Continuation;
    if (opcode !== Opcode.Continuation && opcode < Opcode.Close && this.unfinished !== 0) return Failure.Interleaved;
    if (opcode >= Opcode.Close && first < FINAL) return Failure.FragmentedControlFrame;
    if (isCompressedWrongly) return Failure.Rsv1;
    if (opcode < Opcode.Close) return Failure.None;
    if ((second & 127) > MOST_CONTROL_BYTES) return Failure.ControlFrameTooBig;
    return this.isEager && opcode === Opcode.Close && (second & 127) === 1 ? Failure.ClosePayload : Failure.None;
  }

  private begin(size: Int<0, 8>, most: u32, isWhole: boolean): Failure {
    const head = this.head;
    if (head.length < 14) return Failure.Opcode;
    const opcode = head[0] & 15;
    const low = ((head[6] << 24) | (head[7] << 16) | (head[8] << 8) | head[9]) >>> 0;
    const length = size === 0 ? head[1] & 127 : size === 2 ? head[2] * 256 + head[3] : low;
    if (opcode === Opcode.Continuation && this.unfinished === 0) return Failure.Continuation;
    if (opcode !== Opcode.Continuation && opcode < Opcode.Close && this.unfinished !== 0) return Failure.Interleaved;
    if (size === 8 && (head[2] !== 0 || head[3] >= 0x20)) return Failure.Length;
    if (opcode < Opcode.Close && (length > most || (size === 8 && (head[3] | head[4] | head[5]) !== 0))) return Failure.MessageTooBig;
    if (!isWhole) return Failure.None;
    this.kept = 0;
    this.opcode = opcode === Opcode.Continuation ? this.unfinished : opcode;
    this.isFinal = head[0] >= FINAL;
    if (opcode < Opcode.Close) this.unfinished = this.isFinal ? 0 : this.opcode;
    if (opcode === Opcode.Text || opcode === Opcode.Binary) this.isCompressed = (head[0] & COMPRESSED) !== 0;
    this.mask = this.expectsMask ? (head[size + 2] | (head[size + 3] << 8) | (head[size + 4] << 16) | (head[size + 5] << 24)) >>> 0 : 0;
    this.remaining = length;
    this.isInFrame = true;
    return Failure.None;
  }

  private readHead(bytes: Uint8Array, from: usize, most: u32): usize {
    const head = this.head;
    const before = this.kept;
    let kept = before;
    for (let i = from; kept < 14 && kept < head.length && i < bytes.length; i++) head[kept++] = bytes[i];
    this.kept = kept;
    if (kept < 2 || head.length < 14) return bytes.length;
    this.failure = this.check(head[0], head[1]);
    const size = (head[1] & 127) < 126 ? 0 : (head[1] & 127) === 126 ? 2 : 8;
    const length = size + (this.expectsMask ? 6 : 2);
    if (this.failure !== Failure.None || kept < (this.isEager ? size + 2 : length)) return bytes.length;
    this.failure = this.begin(size, most, kept >= length);
    if (kept < length) return bytes.length;
    return Math.min(Math.max(from + length - before, 0), bytes.length);
  }

  /** It takes the mask off in place, and says where it has stopped. */
  next(bytes: Uint8Array, from: usize, most: u32): usize {
    "use total";
    "use no alloc";
    const start = this.isInFrame ? Math.min(from, bytes.length) : this.readHead(bytes, from, most);
    this.start = this.end = start;
    this.isComplete = false;
    if (!this.isInFrame) return start;
    const remaining = this.remaining;
    const piece = bytes.subarray(start, start + remaining);
    const count = Math.min(remaining, piece.length);
    if (this.mask !== 0) applyMask(piece, piece, this.mask);
    const turn = (count & 3) * 8;
    this.mask = ((this.mask >>> turn) | (turn === 0 ? 0 : this.mask << (32 - turn))) >>> 0;
    this.remaining = remaining - count;
    this.isInFrame = this.remaining > 0;
    this.isComplete = !this.isInFrame && this.isFinal;
    return (this.end = Math.min(start + count, bytes.length));
  }
}
