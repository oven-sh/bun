"use dough";
// RFC 9000, sections 16 and 18
import { int, u64 } from "dough";
import { NOTHING } from "../crypto/reader.ts";
import type { Bytes } from "../crypto/reader.ts";

export const MOST = 9007199254740991;
export const MOST_STREAMS = 2 ** 50;
export const ID_SIZE = 8;

export const enum Code {
  None = 0,
  Internal = 1,
  Refused = 2,
  FlowControl = 3,
  StreamLimit = 4,
  StreamState = 5,
  FinalSize = 6,
  Encoding = 7,
  Parameters = 8,
  IdLimit = 9,
  Violation = 10,
  Application = 12,
  CryptoBuffer = 13,
  Crypto = 0x100,
}

/** What ends a connection */
export class Trouble extends Error {
  constructor(
    readonly code: u32,
    message: string,
  ) {
    super(message);
  }
}

export function complain(code: Code, message: string): never {
  throw new Trouble(code, message);
}

export class Cursor implements Value {
  at: usize = 0;
  constructor(readonly bytes: Bytes) {}

  get left(): int {
    return this.bytes.length - this.at;
  }

  u8(): u8 {
    if (this.at >= this.bytes.length) complain(Code.Encoding, "frame is cut short");
    return this.bytes[this.at++];
  }

  take(count: int): Bytes {
    if (count > this.left) complain(Code.Encoding, "frame is cut short");
    return this.bytes.subarray(this.at, (this.at += count));
  }

  wide(): u64 {
    const first = this.u8();
    let n = u64(first & 63);
    for (let more = (1 << (first >> 6)) - 1; more > 0; more--) n = ((n & 0xffffffffffffffn) << 8n) | u64(this.u8());
    return n;
  }

  /** What is too large counts as `MOST`. */
  varint(): Int<0, 9007199254740991> {
    const n = this.wide();
    return n > 9007199254740991n ? MOST : int(n);
  }

  sized(): Bytes {
    return this.take(this.varint());
  }

  id(): Bytes {
    const size = this.u8();
    if (size > 20) complain(Code.Encoding, "connection ID is too long");
    return this.take(size);
  }
}

export function sizeOfVarint(n: int): 1 | 2 | 4 | 8 {
  return n < 64 ? 1 : n < 16384 ? 2 : n < 1073741824 ? 4 : 8;
}

/** How long the one at the beginning is, or 0 if it is not all there */
export function varintAt(bytes: Uint8Array, at: int): int {
  const size = at < bytes.length ? 1 << (bytes[at] >> 6) : 9;
  return at + size <= bytes.length ? size : 0;
}

/** Who writes has looked at `room`. */
/** It is there in full. */
export function valueAt(bytes: Uint8Array, at: int): int {
  let n = u64(bytes[at] & 63);
  for (let i = 1; i < 1 << (bytes[at] >> 6); i++) n = ((n & 0xffffffffffffffn) << 8n) | u64(bytes[at + i]);
  return n > 9007199254740991n ? MOST : int(n);
}

export class Out {
  at: usize = 0;
  end: usize;

  constructor(readonly bytes: Bytes) {
    this.end = bytes.length;
  }

  get room(): int {
    return this.end - this.at;
  }

  u8(n: int): void {
    this.bytes[this.at++] = n;
  }

  number(size: int, n: int): void {
    const all = u64(n);
    for (let shift = 8 * (size - 1); shift >= 0; shift -= 8) this.u8(int((all >> u64(shift)) & 255n));
  }

  varint(n: int): void {
    const size = sizeOfVarint(n);
    const start = this.at;
    this.number(size, n);
    this.bytes[start] |= (31 - Math.clz32(size)) << 6;
  }

  wide(n: u64): void {
    if (n < 1073741824n) return this.varint(int(n));
    this.number(4, int((n >> 32n) & 0x3fffffffn) + 0xc0000000);
    this.number(4, int(n & 0xffffffffn));
  }

  add(bytes: Uint8Array): void {
    this.bytes.set(bytes, this.at);
    this.at += bytes.length;
  }

  sized(bytes: Uint8Array): void {
    this.varint(bytes.length);
    this.add(bytes);
  }

  id(id: Uint8Array): void {
    this.u8(id.length);
    this.add(id);
  }

  written(): Bytes {
    return this.bytes.subarray(0, this.at);
  }
}

/** A set of numbers. Each pair is the first of a run and the one after its last, in ascending order. */
export class Ranges implements Value {
  readonly all: int[] = [];

  get isEmpty(): boolean {
    return this.all.length === 0;
  }

  /** The place of the first pair that ends at or after `n` */
  private reaching(n: int): int {
    let at = this.all.length;
    while (at > 0 && this.all[at - 1] >= n) at -= 2;
    return at;
  }

  has(n: int): boolean {
    const at = this.reaching(n + 1);
    return at < this.all.length && this.all[at] <= n;
  }

  add(from: int, to: int): void {
    if (from >= to) return;
    const at = this.reaching(from);
    let past = at;
    while (past < this.all.length && this.all[past] <= to) past += 2;
    if (past === at) return void this.all.splice(at, 0, from, to);
    this.all[at] = Math.min(from, this.all[at]);
    this.all[at + 1] = Math.max(to, this.all[past - 1]);
    if (past > at + 2) this.all.splice(at + 2, past - at - 2);
  }

  remove(from: int, to: int): void {
    for (let at = this.reaching(from + 1); at < this.all.length && this.all[at] < to; ) {
      const first = this.all[at], end = this.all[at + 1];
      this.all.splice(at, 2);
      if (end > to) this.all.splice(at, 0, to, end);
      if (first < from) this.all.splice(at, 0, first, from), (at += 2);
    }
  }

  forgetOldest(most: int): void {
    if (this.all.length > 2 * most) this.all.splice(0, this.all.length - 2 * most);
  }

  clear(): void {
    this.all.length = 0;
  }
}

const enum Id {
  OriginalId,
  Idle,
  ResetToken,
  Payload,
  Data,
  BidiLocal,
  BidiRemote,
  Uni,
  StreamsBidi,
  StreamsUni,
  AckExponent,
  AckDelay,
  NoMigration,
  Preferred,
  Ids,
  InitialId,
  RetryId,
  Datagram = 32,
  LossBits = 0x1057,
}

export class Parameters {
  originalId: Bytes | null = null;
  initialId: Bytes | null = null;
  retryId: Bytes | null = null;
  resetToken: Bytes = NOTHING;
  /** As it is sent */
  preferred: Bytes = NOTHING;
  idle: int = 0;
  payload: int = 65527;
  data: int = 0;
  bidiLocal: int = 0;
  bidiRemote: int = 0;
  uni: int = 0;
  streamsBidi: int = 0;
  streamsUni: int = 0;
  ackExponent: int = 3;
  ackDelay: int = 25;
  ids: int = 2;
  datagram: int = 0;
  /** 0 if it takes them, 1 if it sends them too */
  lossBits: int = -1;
  forbidsMigration = false;

  encode(): Bytes {
    const out = new Out(new Uint8Array(320));
    const bytes = (id: Id, value: Bytes | null): void => (value === null ? undefined : (out.varint(id), out.sized(value)));
    const number = (id: Id, n: int, usual: int): void => {
      if (n !== usual) out.varint(id), out.varint(sizeOfVarint(n)), out.varint(n);
    };
    bytes(Id.OriginalId, this.originalId);
    bytes(Id.InitialId, this.initialId);
    bytes(Id.ResetToken, this.resetToken.length > 0 ? this.resetToken : null);
    bytes(Id.Preferred, this.preferred.length > 0 ? this.preferred : null);
    bytes(Id.NoMigration, this.forbidsMigration ? NOTHING : null);
    number(Id.Idle, this.idle, 0);
    number(Id.Payload, this.payload, 65527);
    number(Id.Data, this.data, 0);
    number(Id.BidiLocal, this.bidiLocal, 0);
    number(Id.BidiRemote, this.bidiRemote, 0);
    number(Id.Uni, this.uni, 0);
    number(Id.StreamsBidi, this.streamsBidi, 0);
    number(Id.StreamsUni, this.streamsUni, 0);
    number(Id.AckExponent, this.ackExponent, 3);
    number(Id.AckDelay, this.ackDelay, 25);
    number(Id.Ids, this.ids, 2);
    number(Id.Datagram, this.datagram, 0);
    number(Id.LossBits, this.lossBits, -1);
    return out.written();
  }

  private takeNumber(id: int, n: int): void {
    if (id === Id.Idle) this.idle = n;
    else if (id === Id.Payload) this.payload = n;
    else if (id === Id.Data) this.data = n;
    else if (id === Id.BidiLocal) this.bidiLocal = n;
    else if (id === Id.BidiRemote) this.bidiRemote = n;
    else if (id === Id.Uni) this.uni = n;
    else if (id === Id.StreamsBidi) this.streamsBidi = Math.min(n, MOST_STREAMS);
    else if (id === Id.StreamsUni) this.streamsUni = Math.min(n, MOST_STREAMS);
    else if (id === Id.AckExponent) this.ackExponent = n;
    else if (id === Id.AckDelay) this.ackDelay = n;
    else if (id === Id.Ids) this.ids = n;
    else if (id === Id.LossBits) this.lossBits = n;
    else this.datagram = n;
  }

  private take(id: int, value: Bytes): void {
    if (id === Id.OriginalId) this.originalId = value;
    else if (id === Id.InitialId) this.initialId = value;
    else if (id === Id.RetryId) this.retryId = value;
    else if (id === Id.ResetToken) this.resetToken = value;
    else if (id === Id.Preferred) this.preferred = value;
    else if (id === Id.NoMigration) this.forbidsMigration = true;
    else if (id <= Id.Ids || id === Id.Datagram || id === Id.LossBits) {
      const c = new Cursor(value);
      this.takeNumber(id, c.varint());
      if (c.left > 0) complain(Code.Parameters, "invalid transport parameter");
    }
  }

  private isPossible(isOfServer: boolean): boolean {
    const { preferred } = this;
    if (this.payload < 1200 || this.ackExponent > 20 || this.ackDelay >= 16384 || this.ids < 2 || this.lossBits > 1) return false;
    if (!isOfServer) return this.originalId === null && this.retryId === null && this.resetToken.length + preferred.length === 0;
    if (preferred.length > 0 && (preferred.length < 42 || preferred[24] > 20 || preferred.length !== 41 + preferred[24])) return false;
    return this.resetToken.length === 0 || this.resetToken.length === 16;
  }

  static decode(bytes: Bytes, isOfServer: boolean): Parameters {
    const all = new Parameters();
    const seen = new Set<u64>();
    try {
      for (const c = new Cursor(bytes); c.left > 0; ) {
        const id = c.wide();
        if (seen.has(id)) complain(Code.Parameters, "");
        seen.add(id);
        all.take(id > 65535n ? 65535 : int(id), c.sized());
      }
      if (all.isPossible(isOfServer)) return all;
    } catch {}
    complain(Code.Parameters, "invalid transport parameters");
  }
}
