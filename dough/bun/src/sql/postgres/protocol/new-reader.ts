"use on demand";
import { zeros } from "../../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../../rust/bytes.ts";
import { load8 } from "../../../../rust/integers.ts";
import { swapped16, swapped32, swapped8 } from "../../../../rust/rare.ts";
import { load16, load32 } from "dough";
import { indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { atomEq } from "../../../common/answers.ts";
import { AnyPostgresError, ThrownAnyPostgresError } from "../any-postgres-error.ts";
import type { StackReader } from "../../shared/stack-reader.ts";

function u16SIZE(): 2 {
  return 2;
}

function u32SIZE(): 4 {
  return 4;
}

export function u8SIZE(): 1 {
  return 1;
}

export const ANY_POSTGRES_ERROR_SHORT_READ: AnyPostgresError = AnyPostgresError.ShortRead;
const SQL_POSTGRES_PROTOCOL_NEW_READER_U16_SIZE: usize = 2;
const SQL_POSTGRES_PROTOCOL_NEW_READER_U32_SIZE: usize = 4;
const SQL_POSTGRES_PROTOCOL_NEW_READER_U8_SIZE: usize = 1;

function u16FromBeSlice(bytes: Bytes): u16 {
  "use inline";
  const buf = zeros(2);
  buf.set(bytes.subarray(0, SQL_POSTGRES_PROTOCOL_NEW_READER_U16_SIZE));
  return swapped16(load16(buf, 0));
}

function u32FromBeSlice(bytes: Bytes): u32 {
  "use inline";
  const buf = zeros(4);
  buf.set(bytes.subarray(0, SQL_POSTGRES_PROTOCOL_NEW_READER_U32_SIZE));
  return swapped32(load32(buf, 0));
}

export function u8FromBeSlice(bytes: Bytes): u8 {
  "use inline";
  const buf = zeros(1);
  buf.set(bytes.subarray(0, SQL_POSTGRES_PROTOCOL_NEW_READER_U8_SIZE));
  return swapped8(load8(buf, 0));
}

export class NewReader implements Value {
  constructor(readonly wrapped: StackReader) {}

  markMessageStart(): void {
    "use inline";
    this.wrapped.markMessageStart();
  }

  read(count: usize): Bytes {
    return this.wrapped.readAnyPostgresError(count);
  }

  eatMessage(msg_: Bytes): void {
    "use inline";
    const msg = msg_.subarray(1);
    this.ensureCapacity(msg.length);
    const input = this.read(msg.length);
    if (isSame(input, msg)) return;
    throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
  }

  skip(count: usize): void {
    this.wrapped.skip(count);
  }

  peek(): Bytes {
    return this.wrapped.peek();
  }

  readZ(): Bytes {
    return this.wrapped.readZAnyPostgresError();
  }

  /**
   * Read a NUL-terminated string whose terminator must appear within the
   * next `limit` bytes. Returns `InvalidMessage` (not `ShortRead`) when it
   * does not: the caller has already established via `length()` that those
   * bytes are the message body, so a missing terminator is a framing
   * violation, not a partial read. Returns the string without its NUL and
   * the total bytes consumed (string + NUL).
   */
  stringWithin(limit: usize): [Bytes, usize] {
    const view = this.wrapped.peek();
    const bound = Math.min(view.length, limit);
    const zero = indexOfCharUsize(view.subarray(0, bound), 0);
    if (zero === null) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
    const data = this.read(zero);
    this.wrapped.skip(1);
    return [data, zero + 1];
  }

  ensureCapacity(count: usize): void {
    "use inline";
    if (!this.wrapped.ensureCapacity(count)) throw new ThrownAnyPostgresError(AnyPostgresError.ShortRead);
  }

  int<Int, U extends number>(size: () => U, fromBeSlice: (bytes: Bytes) => Int): Int {
    const data = this.read(size());
    return fromBeSlice(data);
  }

  expectInt(value: u32): boolean {
    "use inline";
    const actual = this.int<u32, 4>(u32SIZE, u32FromBeSlice);
    return atomEq(actual, value);
  }

  int4(): u32 {
    return this.int<u32, 4>(u32SIZE, u32FromBeSlice);
  }

  short(): u16 {
    return this.int<u16, 2>(u16SIZE, u16FromBeSlice);
  }

  /**
   * The length of every Postgres v3 message is a signed Int32 that includes
   * its own 4 bytes, so a value below 4 (or negative, i.e. the sign bit set
   * on the wire) is malformed. `raw` is server-controlled.
   */
  static validateLength(raw: u32): u32 {
    "use inline";
    if (raw < 4 || raw > 0x7fffffff) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessageLength);
    return raw;
  }

  getLength(): u32 {
    const expected = NewReader.validateLength(this.int<u32, 4>(u32SIZE, u32FromBeSlice));
    this.ensureCapacity((expected - 4) >>> 0);
    return expected;
  }

  /**
   * `length()` without consuming: validates the Int32 at the cursor and
   * confirms the whole message body is present, but leaves both for the
   * handler to read. Returns `(remaining, length)` where `remaining` is the
   * buffer's byte count before the length field, so after the handler runs
   * the frame boundary is `remaining - length`.
   */
  peekLength(): [usize, usize] {
    const view = this.wrapped.peek();
    if (view.length < 4) throw new ThrownAnyPostgresError(AnyPostgresError.ShortRead);
    const raw = u32FromBeSlice(view.subarray(0, 4));
    const length = NewReader.validateLength(raw);
    if (view.length < length) throw new ThrownAnyPostgresError(AnyPostgresError.ShortRead);
    return [view.length, length];
  }

  /**
   * `length()` minus the 4 bytes the length field itself occupies, i.e. the
   * number of body bytes remaining in this message. Cannot underflow:
   * `length()` has already returned `InvalidMessageLength` for any value
   * below 4, and `ensureCapacity` has confirmed those bytes are present.
   */
  bodyLength(): usize {
    "use inline";
    return (this.getLength() - 4) >>> 0;
  }

  body(): Bytes {
    return this.read(this.bodyLength());
  }

  skipMessage(): void {
    "use inline";
    const body = this.bodyLength();
    this.skip(body);
  }

  bytes(count: usize): Bytes {
    return this.read(count);
  }
}
