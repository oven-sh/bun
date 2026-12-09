"use on demand";
import { Buf, bytesOf16, bytesOf32, listed, zeros } from "../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../rust/bytes.ts";
import { reversed } from "../../../rust/formatting.ts";
import { ch, letters } from "dough";
import { AnyPostgresError, ThrownAnyPostgresError } from "./any-postgres-error.ts";

const SSL_REQUEST_TABLE: Bytes = listed([0, 0, 0, 8, 4, 210, 22, 47]);
export const SYNC: Bytes = bytesOf("S\u0000\u0000\u0000\u0004");
export const TERMINATE: Bytes = bytesOf("X\u0000\u0000\u0000\u0004");

/** The unnamed portal, with no limit on the rows. */
export const EXECUTE_AND_SYNC: Bytes = bytesOf("E\u0000\u0000\u0000\t\u0000\u0000\u0000\u0000\u0000S\u0000\u0000\u0000\u0004");

export const SSL_REQUEST: Bytes = SSL_REQUEST_TABLE;

/** Where an Int32 length goes once what it counts is written. */
export type Length = usize;

export function lengthReserve(out: Pinned<Buf>): Length {
  "use inline";
  const at = out.length;
  out.add(zeros(4));
  return at;
}

/** Of a message: it counts itself. */
export function lengthEndMessage(self: Length, out: Bytes): void {
  "use inline";
  const length = out.length - self;
  lengthFill(self, out, length);
}

export function lengthEndValue(self: Length, out: Bytes): void {
  "use inline";
  const length = out.length - self - 4;
  lengthFill(self, out, length);
}

function lengthFill(self: Length, out: Bytes, length: usize): void {
  "use inline";
  if (length > 0x7fffffff) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessageLength);
  out.set(reversed(bytesOf32(length >>> 0)), self);
}

export function frontendBegin(out: Pinned<Buf>, tag: u8): Length {
  "use inline";
  out.push(tag);
  return lengthReserve(out);
}

export function frontendCount(out: Pinned<Buf>, count: usize): void {
  "use inline";
  if (count > 0xffff) throw new ThrownAnyPostgresError(AnyPostgresError.TooManyParameters);
  out.add(reversed(bytesOf16(count)));
}

export function message(out: Pinned<Buf>, tag: u8, body: Lasting<Bytes[]>): void {
  const length = frontendBegin(out, tag);
  for (const item of body) out.add(item);
  lengthEndMessage(length, out.bytes());
}

export function query(out: Pinned<Buf>, text: Bytes): void {
  "use inline";
  message(out, ch("Q"), [text, letters("\u0000")]);
}

export function parse(out: Pinned<Buf>, name: Bytes, text: Bytes, types: Lasting<u32[]>): void {
  const length = frontendBegin(out, ch("P"));
  for (const item of [name, letters("\u0000"), text, letters("\u0000")] as const) out.add(item);
  frontendCount(out, types.length);
  for (const type2 of types) out.add(reversed(bytesOf32(type2)));
  lengthEndMessage(length, out.bytes());
}

export function describeStatement(out: Pinned<Buf>, name: Bytes): void {
  "use inline";
  message(out, ch("D"), [letters("S"), name, letters("\u0000")]);
}

export function closeStatement(out: Pinned<Buf>, name: Bytes): void {
  "use inline";
  message(out, ch("C"), [letters("S"), name, letters("\u0000")]);
}

export function copyData(out: Pinned<Buf>, data: Bytes): void {
  message(out, ch("d"), [data]);
}

export function copyFail(out: Pinned<Buf>, reason: Bytes): void {
  "use inline";
  message(out, ch("f"), [reason, letters("\u0000")]);
}
