"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { base64Encode, base64Length } from "../../rust/highway.ts";
import { highBytes } from "../../simd/utf8.ts";
import { bitOf, subarray } from "dough";
import type { BorrowedBuf } from "../model/core/io/borrowed-buf.ts";
import {
  simdutfConvertLatin1ToUtf8,
  simdutfConvertUtf16leToUtf8WithErrors,
  simdutfConvertUtf8ToLatin1WithErrors,
  simdutfConvertUtf8ToUtf16leWithErrors,
  simdutfUtf16LengthFromUtf8,
  simdutfUtf8LengthFromUtf16le,
  simdutfUtf8LengthFromUtf16leWithReplacement,
  simdutfValidateUtf8WithErrors,
} from "../model/simdutf-sys/simdutf.ts";

export class SIMDUTFResult implements Value {
  constructor(
    readonly status: Status,
    readonly count: usize,
  ) {}

  isSuccessful(): boolean {
    return this.status === STATUS_SUCCESS;
  }
}

export type Status = i32;

export const STATUS_SUCCESS: Status = 0;

/**
 * The leading byte must be followed by N-1 continuation bytes, where N is the UTF-8 character length.
 * This is also the error when the input is truncated.
 */
export const STATUS_TOO_SHORT: Status = 2;

/** Found a character that cannot be part of a valid base64 string. */
export const STATUS_INVALID_BASE64_CHARACTER: Status = 7;

export function withErrorsUtf8(input: Bytes): SIMDUTFResult {
  return simdutfValidateUtf8WithErrors(input, input.length);
}

/** UTF-16 or Latin-1 text with an upper bound of the UTF-8 bytes that simdutf writes for it. */
export class WithUtf8Len<T, U> implements Value {
  constructor(
    readonly slice: U,
    readonly utf8Len: usize,
  ) {}

  static utf16(slice: Lasting<u16[]>): WithUtf8Len<u16, Lasting<u16[]>> {
    "use inline";
    const utf8Len = utf16Le(slice);
    return new WithUtf8Len<u16, Lasting<u16[]>>(slice, utf8Len);
  }

  static utf16WithReplacement(slice: Lasting<u16[]>): WithUtf8Len<u16, Lasting<u16[]>> {
    "use inline";
    const utf8Len = leWithReplacement(slice);
    return new WithUtf8Len<u16, Lasting<u16[]>>(slice, utf8Len);
  }

  /** `null` if the worst case does not fit in `capacity` bytes. */
  static utf16WorstCase(slice: Lasting<u16[]>, capacity: usize): WithUtf8Len<u16, Lasting<u16[]>> | null {
    "use inline";
    const utf8Len = slice.length * 3;
    return utf8Len <= capacity ? new WithUtf8Len<u16, Lasting<u16[]>>(slice, utf8Len) : null;
  }

  static latin1(slice: Bytes): WithUtf8Len<u8, Bytes> {
    "use inline";
    const utf8Len = fromLatin1(slice);
    return new WithUtf8Len<u8, Bytes>(slice, utf8Len);
  }
}

/** UTF-8 text with an upper bound of the UTF-16 units that simdutf writes for it. */
export class WithUtf16Len implements Value {
  constructor(
    readonly slice: Bytes,
    readonly utf16Len: usize,
  ) {}

  static utf8(slice: Bytes): WithUtf16Len {
    "use inline";
    const utf16Len = fromUtf8(slice);
    return new WithUtf16Len(slice, utf16Len);
  }

  /** `null` if the worst case does not fit in `capacity` units. */
  static utf8WorstCase(slice: Bytes, capacity: usize): WithUtf16Len | null {
    "use inline";
    const utf16Len = slice.length;
    return utf16Len <= capacity ? new WithUtf16Len(slice, utf16Len) : null;
  }
}

/** Appends nothing to `output` if the result is an error. */
export function latin1WithErrors(input: WithUtf16Len, output: Pinned<BorrowedBuf<u8, Bytes>>): SIMDUTFResult {
  if (input.utf16Len > output.buf.length - output.filled) unreachable();
  const from = output.filled;
  const result = simdutfConvertUtf8ToLatin1WithErrors(input.slice, input.slice.length, output.buf.subarray(from));
  if (result.isSuccessful()) output.filled += result.count;
  return result;
}

/** Appends nothing to `output` if the result is an error. */
export function withErrorsLe_196(input: WithUtf16Len, output: Pinned<BorrowedBuf<u16, Lasting<u16[]>>>): SIMDUTFResult {
  if (input.utf16Len > output.buf.length - output.filled) unreachable();
  const from = output.filled;
  const result = simdutfConvertUtf8ToUtf16leWithErrors(input.slice, input.slice.length, subarray(output.buf, from));
  if (result.isSuccessful()) output.filled += result.count;
  return result;
}

/** Appends nothing to `output` if the result is an error. */
export function withErrorsLe_230(input: WithUtf8Len<u16, Lasting<u16[]>>, output: Pinned<BorrowedBuf<u8, Bytes>>): SIMDUTFResult {
  if (input.utf8Len > output.buf.length - output.filled) unreachable();
  const from = output.filled;
  const result = simdutfConvertUtf16leToUtf8WithErrors(input.slice, input.slice.length, output.buf.subarray(from));
  if (result.isSuccessful()) output.filled += result.count;
  return result;
}

export function toUtf8(input: WithUtf8Len<u8, Bytes>, output: Pinned<BorrowedBuf<u8, Bytes>>): void {
  if (input.utf8Len > output.buf.length - output.filled) unreachable();
  const from = output.filled;
  const written = simdutfConvertLatin1ToUtf8(input.slice, input.slice.length, output.buf.subarray(from));
  output.filled += written;
}

function utf16Le(input: Lasting<u16[]>): usize {
  return simdutfUtf8LengthFromUtf16le(input, input.length);
}

/**
 * Like `le`, but charges 3 bytes (U+FFFD) per unpaired
 * surrogate instead of assuming valid UTF-16. This is the
 * exact byte count produced by the replacement encoder.
 */
export function leWithReplacement(input: Lasting<u16[]>): usize {
  return simdutfUtf8LengthFromUtf16leWithReplacement(input, input.length);
}

export function fromLatin1(input: Bytes): usize {
  "use inline";
  return input.length + highBytes(input.subarray(0, input.length));
}

export function fromUtf8(input: Bytes): usize {
  return simdutfUtf16LengthFromUtf8(input, input.length);
}

/** Panics if `output` is shorter than `encodeLen`. */
export function encode(input: Bytes, output: Pinned<BorrowedBuf<u8, Bytes>>, isUrlsafe: boolean): void {
  if (!(encodeLen(input.length, isUrlsafe) <= output.buf.length - output.filled)) unreachable();
  const from = output.filled;
  const written = base64Encode(input.subarray(0, input.length), output.buf.subarray(from), bitOf(isUrlsafe));
  output.filled += written;
}

export function encodeLen(input: usize, isUrlsafe: boolean): usize {
  return base64Length(input, bitOf(isUrlsafe));
}
