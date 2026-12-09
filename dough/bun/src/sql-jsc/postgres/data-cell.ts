"use on demand";
import { Buf, listed, stripPrefix, twoBytes } from "../../../rust/buf.ts";
import { type Bytes, isSame, isText, kept } from "../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import { piecesOf, swapped16, swapped32, swapped64 } from "../../../rust/rare.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { ch, floatOf, floatOf32, int, letters, load16, load32, load64, subarray, u64, wrapI64, wrapU64 } from "dough";
import { fmtParseF64, parseDecimal } from "../../bun-core/fmt.ts";
import { fillSpare } from "../../bun-core/index.ts";
import { immutableDecodeHexToBytes_1358, indexOfAny, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import {
  i32TryFromTryFrom,
  i32TryFromWide,
  i64TryFromTryFrom,
  i64TryFromWide,
  u32TryFromTryFrom,
  u32TryFromWide,
} from "../../common/answers.ts";
import { ThrownDecodeHexError } from "../../common/records.ts";
import { jsValuePurifyNan } from "../../jsc/jsvalue.ts";
import { JSVALUE_NULL, JSValue } from "../../model/jsc/js-value.ts";
import { float32Array, int32Array, raw, toJsObject } from "../../model/sql-jsc/shared/sql-data-cell.ts";
import { via_jsErrorToPostgres_ThrownJsError } from "../jsc.ts";
import { fromBinary as typesDateFromBinary, parseInfinity, timestamptzTextToMsUtc } from "./types/date.ts";
import type { CachedStructure } from "../shared/cached-structure.ts";
import { type Flags, SQLDataCell } from "../shared/sqldata-cell.ts";
import { AnyPostgresError, ThrownAnyPostgresError } from "../../sql/postgres/any-postgres-error.ts";
import type { FieldDescription } from "../../sql/postgres/protocol/field-description.ts";
import {
  type ResultFormats,
  TAG_bool,
  TAG_bpchar,
  TAG_bytea,
  TAG_char,
  TAG_cid,
  TAG_date,
  TAG_float4,
  TAG_float4_array,
  TAG_float8,
  TAG_float8_array,
  TAG_int2,
  TAG_int2_array,
  TAG_int4,
  TAG_int4_array,
  TAG_int8,
  TAG_json,
  TAG_jsonb,
  TAG_name,
  TAG_oid,
  TAG_text,
  TAG_timestamp,
  TAG_timestamptz,
  TAG_varchar,
  TAG_xid,
  type Tag,
  tagArrayDelimiter,
  tagArrayElement,
  tagFromOid,
  tagIsBinaryIn,
} from "../../sql/postgres/types/tag.ts";
import type { SQLQueryResultMode } from "../../sql/shared/sqlquery-result-mode.ts";

const BINARY_ARRAY_TABLE: Bytes = listed([0, 0, 0, 4]);

const POWERS_OF_TEN: Lasting<number[]> = [
  1, 10, 100, 1000, 10000, 100000, 1000000, 10000000, 100000000, 1000000000, 10000000000, 100000000000, 1000000000000, 10000000000000,
  100000000000000, 1000000000000000,
];

const POWERS_OF_TEN_AT_HAND: Inline<Lasting<number[]>, 16> = POWERS_OF_TEN.slice();

function filled6Usize(x: usize): Lasting<usize[]> {
  "use inline";
  return pinned(new Room6Usize(new Array<usize>(6).fill(x))).all;
}

/** The StartupMessage pins DateStyle=ISO; a style the session chose later reads as Invalid Date. */
function parseDateTimeText(bytes: Bytes): number {
  return parseInfinity(bytes) ?? timestamptzTextToMsUtc(bytes) ?? floatOf(0x7ff8000000000000n);
}

function parseBytea(hex: Bytes): Pinned<SQLDataCell> {
  const len = Math.trunc(hex.length / 2);
  const buf = pinned(new Buf());
  buf.reserveExactly(len);
  fillSpare(buf, 0, spare => {
    const written: usize | ThrownDecodeHexError = caught(
      (): usize => immutableDecodeHexToBytes_1358(spare.subarray(0, len), hex),
      ThrownDecodeHexError,
    );
    if (!(written instanceof ThrownDecodeHexError)) return [written, true];
    return [0, new ThrownAnyPostgresError(AnyPostgresError.InvalidByteSequence)];
  });
  return SQLDataCell.bytea(buf);
}

/** `MAXDIM` of the server. */
const MAX_ARRAY_DIMENSIONS: usize = 6;

function array(cells: Pinned<Vec<Pinned<SQLDataCell>>>): Pinned<SQLDataCell> {
  "use inline";
  if (cells.capacity() > 0xffffffff) throw new ThrownAnyPostgresError(AnyPostgresError.UnsupportedArrayFormat);
  return SQLDataCell.array(cells);
}

/** Appends the digits at the start of `bytes` to `value`. Returns what follows them. */
function digits(bytes: Bytes, value: Ref<u64>): Bytes {
  for (;;) {
    if (!(bytes.length >= 1 && bytes[0] >= ch("0") && bytes[0] <= ch("9"))) break;
    const digit = bytes[0];
    const rest = bytes.subarray(1);
    value.value = wrapU64(wrapU64(value.value * 10n) + u64((digit - ch("0")) & 255));
    bytes = rest;
  }
  return bytes;
}

/**
 * `-?digits`, for a float `-?digits(.digits)?`, at the start of `bytes`, and what follows it.
 * Only up to 15 digits: a double holds those exactly, and the power of ten too, so the division
 * rounds once and gives what `parse_f64` gives.
 */
function plainNumber(bytes: Bytes, isFloat: boolean): [JSValue, Bytes] | null {
  let negative: boolean;
  let unsigned: Bytes;
  if (bytes.length >= 1 && bytes[0] === ch("-")) {
    const rest = bytes.subarray(1);
    negative = true;
    unsigned = rest;
  } else {
    negative = false;
    unsigned = bytes;
  }
  let value: u64 = 0n;
  const ref = new Ref<u64>(value);
  const result = digits(unsigned, ref);
  value = ref.value;
  let rest = result;
  let count: usize = unsigned.length - rest.length;
  let fraction: usize = 0;
  if (count === 0) return null;
  if (isFloat && rest.length >= 1 && rest[0] === ch(".")) {
    const after = rest.subarray(1);
    const ref = new Ref<u64>(value);
    const afterDigits = digits(after, ref);
    value = ref.value;
    rest = afterDigits;
    fraction = after.length - rest.length;
    if (fraction === 0) return null;
    count += fraction;
  }
  if (count > 15) return null;
  const value2 = wrapI64(value);
  let number: JSValue;
  if (isFloat) {
    const value: number = Number(value2) / POWERS_OF_TEN_AT_HAND[fraction];
    number = JSValue.jsDoubleNumber(negative ? -value : value);
  } else {
    const x = negative ? -value2 : value2;
    if (!(x >= -0x80000000n && x <= 0x7fffffffn)) return null;
    number = JSValue.jsNumberFromInt32(int(x));
  }
  return [number, rest];
}

/** Parses what the server's `array_out` prints. */
class ArrayParser implements Value {
  constructor(
    public rest: Bytes,
    readonly element: Tag,
    readonly delimiter: u8,
    readonly bigint_: boolean,
    readonly unescaped: Inline<Pinned<Buf>>,
  ) {}

  level(this: Pinned<ArrayParser>, depth: usize): Pinned<SQLDataCell> {
    if (depth > MAX_ARRAY_DIMENSIONS || this.nextByte() !== ch("{"))
      throw new ThrownAnyPostgresError(AnyPostgresError.UnsupportedArrayFormat);
    const cells = pinned(new Vec<Pinned<SQLDataCell>>());
    if (this.rest.length > 0 && this.rest[0] === ch("}")) {
      this.rest = this.rest.subarray(1);
      return array(cells);
    }
    if (!(this.rest.length > 0 && this.rest[0] === ch("{"))) {
      if (this.element === TAG_int2 || this.element === TAG_int4) return this.numbers(false);
      if (this.element === TAG_float4 || this.element === TAG_float8) return this.numbers(true);
    }
    for (;;) {
      const cell =
        this.rest.length > 0 && this.rest[0] === ch("{")
          ? this.level(depth + 1)
          : this.rest.length > 0 && this.rest[0] === ch('"')
            ? this.quoted()
            : this.bare();
      cells.push(cell);
      const byte = this.nextByte();
      if (byte === ch("}")) return array(cells);
      if (byte !== this.delimiter) throw new ThrownAnyPostgresError(AnyPostgresError.UnsupportedArrayFormat);
    }
  }

  /** The rest of a level of numbers and NULLs, which need no cell each. */
  numbers(this: Pinned<ArrayParser>, isFloat: boolean): Pinned<SQLDataCell> {
    const values = pinned(new Vec<JSValue>());
    for (;;) {
      const plainNumber2 = plainNumber(this.rest, isFloat);
      let x: JSValue;
      done: {
        if (plainNumber2 !== null && plainNumber2[1].length >= 1) {
          const number = plainNumber2[0];
          const end = plainNumber2[1][0];
          const rest = plainNumber2[1];
          if (end === this.delimiter || end === ch("}")) {
            this.rest = rest;
            x = number;
            break done;
          }
        }
        const text = this.bareText();
        if (isText(text, "NULL")) {
          x = JSVALUE_NULL;
        } else if (isFloat) {
          const f642 = fmtParseF64(text);
          if (f642 === null) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidCharacter);
          x = JSValue.jsDoubleNumber(jsValuePurifyNan(f642));
        } else {
          const decimal = parseDecimal<i32>(text, i32TryFromTryFrom, i32TryFromWide);
          if (decimal === null) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidCharacter);
          x = JSValue.jsNumberFromInt32(decimal);
        }
      }
      values.push(x);
      if (this.nextByte() === ch("}")) break;
    }
    if (values.capacity() > 0xffffffff) throw new ThrownAnyPostgresError(AnyPostgresError.UnsupportedArrayFormat);
    return SQLDataCell.numbers(values);
  }

  nextByte(this: Pinned<ArrayParser>): u8 {
    "use inline";
    if (this.rest.length === 0) throw new ThrownAnyPostgresError(AnyPostgresError.UnsupportedArrayFormat);
    const rest = this.rest.subarray(1);
    const byte = this.rest[0];
    this.rest = rest;
    return byte;
  }

  /** Inside the quotes a backslash takes the next byte as it is. */
  quoted(this: Pinned<ArrayParser>): Pinned<SQLDataCell> {
    let rest = this.rest.subarray(1);
    this.unescaped.length = 0;
    for (;;) {
      const special = indexOfAny(rest, letters('"\\'));
      if (special === null) throw new ThrownAnyPostgresError(AnyPostgresError.UnsupportedArrayFormat);
      const plain = rest.subarray(0, special);
      const tail = rest.subarray(special);
      if (tail[0] === ch('"')) {
        this.rest = tail.subarray(1);
        let text: Bytes;
        if (this.unescaped.length === 0) {
          text = plain;
        } else {
          this.unescaped.add(plain);
          text = this.unescaped.bytes();
        }
        return fromText(this.bigint_, this.element, text);
      }
      if (1 >= tail.length) throw new ThrownAnyPostgresError(AnyPostgresError.UnsupportedArrayFormat);
      const escaped = tail[1];
      this.unescaped.add(plain);
      this.unescaped.push(escaped);
      rest = tail.subarray(2);
    }
  }

  bare(this: Pinned<ArrayParser>): Pinned<SQLDataCell> {
    "use inline";
    const text = this.bareText();
    if (isText(text, "NULL")) return SQLDataCell.null();
    return fromText(this.bigint_, this.element, text);
  }

  /** Up to the delimiter or the brace that ends the element. */
  bareText(this: Pinned<ArrayParser>): Bytes {
    const end = indexOfAny(this.rest, twoBytes(this.delimiter, ch("}")));
    if (!(end !== null && end > 0)) throw new ThrownAnyPostgresError(AnyPostgresError.UnsupportedArrayFormat);
    const text = this.rest.subarray(0, end);
    const rest = this.rest.subarray(end);
    this.rest = rest;
    return text;
  }
}

function parseArray(bytes: Bytes, array: Tag, element: Tag, bigint_: boolean): Pinned<SQLDataCell> {
  // `[0:2]={1,2,3}`: only the whole value has bounds, and JS arrays start at 0.
  let rest: Bytes;
  if (bytes.length > 0 && bytes[0] === ch("[")) {
    const equals = indexOfCharUsize(bytes, ch("="));
    if (equals === null) throw new ThrownAnyPostgresError(AnyPostgresError.UnsupportedArrayFormat);
    rest = bytes.subarray(equals + 1);
  } else {
    rest = bytes;
  }
  const parser = pinned(new ArrayParser(rest, element, tagArrayDelimiter(array), bigint_, /* unescaped */ new Buf()));
  const cell = parser.level(1);
  if (parser.rest.length !== 0) throw new ThrownAnyPostgresError(AnyPostgresError.UnsupportedArrayFormat);
  return cell;
}

function take_2(rest: Ref<Bytes>): Bytes {
  if (rest.value.length < 2) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidBinaryData);
  const head = rest.value.subarray(0, 2);
  const tail = rest.value.subarray(2);
  rest.value = tail;
  return kept(head);
}

function take(rest: Ref<Bytes>): Bytes {
  if (rest.value.length < 4) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidBinaryData);
  const head = rest.value.subarray(0, 4);
  const tail = rest.value.subarray(4);
  rest.value = tail;
  return kept(head);
}

function take_8(rest: Ref<Bytes>): Bytes {
  if (rest.value.length < 8) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidBinaryData);
  const head = rest.value.subarray(0, 8);
  const tail = rest.value.subarray(8);
  rest.value = tail;
  return kept(head);
}

function double(value: number): JSValue {
  "use inline";
  return JSValue.jsDoubleNumber(jsValuePurifyNan(value));
}

/** `length` elements: 4 bytes of size, -1 for a NULL, and the value. */
function binaryNumbers(length: usize, rest: Ref<Bytes>, decode: (a: Bytes) => JSValue): Pinned<SQLDataCell> {
  const values = pinned(roomy<JSValue>(length));
  for (let i = 0; i < length; i++) {
    const size = swapped32(load32(take(rest), 0)) | 0;
    let x: JSValue;
    if (size === 2) x = decode(take_2(rest));
    else if (size === -1) x = JSVALUE_NULL;
    else throw new ThrownAnyPostgresError(AnyPostgresError.InvalidBinaryData);
    values.push(x);
  }
  return SQLDataCell.numbers(values);
}

/** `length` elements: 4 bytes of size, -1 for a NULL, and the value. */
function binaryNumbers_4Fn(length: usize, rest: Ref<Bytes>, decode: (a: Bytes) => JSValue): Pinned<SQLDataCell> {
  const values = pinned(roomy<JSValue>(length));
  for (let i = 0; i < length; i++) {
    const size = swapped32(load32(take(rest), 0)) | 0;
    let x: JSValue;
    if (size === 4) x = decode(take(rest));
    else if (size === -1) x = JSVALUE_NULL;
    else throw new ThrownAnyPostgresError(AnyPostgresError.InvalidBinaryData);
    values.push(x);
  }
  return SQLDataCell.numbers(values);
}

/** `length` elements: 4 bytes of size, -1 for a NULL, and the value. */
function binaryNumbers_8Fn(length: usize, rest: Ref<Bytes>, decode: (a: Bytes) => JSValue): Pinned<SQLDataCell> {
  const values = pinned(roomy<JSValue>(length));
  for (let i = 0; i < length; i++) {
    const size = swapped32(load32(take(rest), 0)) | 0;
    let x: JSValue;
    if (size === 8) x = decode(take_8(rest));
    else if (size === -1) x = JSVALUE_NULL;
    else throw new ThrownAnyPostgresError(AnyPostgresError.InvalidBinaryData);
    values.push(x);
  }
  return SQLDataCell.numbers(values);
}

function binaryLevel(element: Tag, lengths: Lasting<usize[]>, rest: Ref<Bytes>): Pinned<SQLDataCell> {
  if (lengths.length < 1) return array(new Vec<Pinned<SQLDataCell>>());
  const length = lengths[0];
  const inner = subarray(lengths, 1);
  // An element takes 4 bytes or more: a length that the message cannot hold reserves nothing.
  if (length > 0 + Math.trunc(rest.value.length / 4)) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidBinaryData);
  if (inner.length !== 0) {
    const cells = pinned(roomy<Pinned<SQLDataCell>>(length));
    for (let i = 0; i < length; i++) cells.push(binaryLevel(element, inner, rest));
    return array(cells);
  }
  switch (element) {
    case TAG_int2:
      return binaryNumbers(length, rest, bytes => JSValue.jsNumberFromInt32((swapped16(load16(bytes, 0)) << 16) >> 16));
    case TAG_int4:
      return binaryNumbers_4Fn(length, rest, bytes => JSValue.jsNumberFromInt32(swapped32(load32(bytes, 0)) | 0));
    case TAG_float4:
      return binaryNumbers_4Fn(length, rest, bytes => double(+floatOf32(swapped32(load32(bytes, 0)))));
    case TAG_float8:
      return binaryNumbers_8Fn(length, rest, bytes => double(floatOf(swapped64(load64(bytes, 0)))));
  }
  throw new ThrownAnyPostgresError(AnyPostgresError.UnknownFormatCode);
}

/** What the server's `array_send` writes. */
function binaryArray(element: Tag, rest: Bytes): Pinned<SQLDataCell> {
  const ref = new Ref<Bytes>(rest);
  let given: Bytes;
  try {
    given = take(ref);
  } finally {
    rest = ref.value;
  }
  const dimensions = swapped32(load32(given, 0));
  // Set also for an array that had a NULL once.
  const ref2 = new Ref<Bytes>(rest);
  let given2: Bytes;
  try {
    given2 = take(ref2);
  } finally {
    rest = ref2.value;
  }
  const ref3 = new Ref<Bytes>(rest);
  let given3: Bytes;
  try {
    given3 = take(ref3);
  } finally {
    rest = ref3.value;
  }
  const oid = swapped32(load32(given3, 0));
  if (dimensions > MAX_ARRAY_DIMENSIONS || tagFromOid(oid) !== element)
    throw new ThrownAnyPostgresError(AnyPostgresError.InvalidBinaryData);
  const lengths = filled6Usize(0);
  for (let i = 0; i < dimensions; i++) {
    // An array without elements has no dimensions.
    const ref = new Ref<Bytes>(rest);
    let given: Bytes;
    try {
      given = take(ref);
    } finally {
      rest = ref.value;
    }
    const swapped322 = swapped32(load32(given, 0)) | 0;
    if (!(swapped322 >= 0 && swapped322 > 0)) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidBinaryData);
    lengths[i] = swapped322;
    // JS arrays start at 0.
    const ref2 = new Ref<Bytes>(rest);
    let given2: Bytes;
    try {
      given2 = take(ref2);
    } finally {
      rest = ref2.value;
    }
  }
  // A typed array has one dimension and no place for a NULL.
  if ((element === TAG_int4 || element === TAG_float4) && dimensions <= 1) {
    const length = rest.length;
    const count = Math.trunc(length / 8);
    const x = rest.subarray(length - (length % 8));
    if (
      x.length === 0 &&
      count === lengths[0] &&
      allFrom(0, count, i => isSame(rest.subarray(i * 8, (i + 1) * 8).subarray(0, 4), BINARY_ARRAY_TABLE))
    )
      return element === TAG_int4 ? int32Array(piecesOf(rest, 0, count, 8)) : float32Array(piecesOf(rest, 0, count, 8));
  }
  const ref4 = new Ref<Bytes>(rest);
  let cell: Pinned<SQLDataCell>;
  try {
    cell = binaryLevel(element, subarray(lengths, 0, dimensions), ref4);
  } finally {
    rest = ref4.value;
  }
  if (rest.length !== 0) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidBinaryData);
  return cell;
}

/** `ResultFormats.Decodable`, plus the types whose binary form is their text. */
export function fromBinary(tag: Tag, bytes: Bytes): Pinned<SQLDataCell> {
  switch (tag) {
    case TAG_int2_array:
      return binaryArray(TAG_int2, bytes);
    case TAG_int4_array:
      return binaryArray(TAG_int4, bytes);
    case TAG_float4_array:
      return binaryArray(TAG_float4, bytes);
    case TAG_float8_array:
      return binaryArray(TAG_float8, bytes);
    case TAG_bool:
      return SQLDataCell.bool(bytes.length > 0 && bytes[0] === 1);
  }
  if (tag === TAG_int4) {
    if (bytes.length !== 4) throw new ThrownAnyPostgresError(AnyPostgresError.UnsupportedIntegerSize);
    const bytes2 = kept(bytes);
    return SQLDataCell.int4(swapped32(load32(bytes2, 0)) | 0);
  }
  if (tag === TAG_float4) {
    if (bytes.length !== 4) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidBinaryData);
    const bytes2 = kept(bytes);
    return SQLDataCell.float8(+floatOf32(swapped32(load32(bytes2, 0))));
  }
  if (tag === TAG_float8) {
    if (bytes.length !== 8) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidBinaryData);
    const bytes2 = kept(bytes);
    return SQLDataCell.float8(floatOf(swapped64(load64(bytes2, 0))));
  }
  if (tag === TAG_timestamp || tag === TAG_timestamptz) {
    if (bytes.length !== 8) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidBinaryData);
    return SQLDataCell.date(typesDateFromBinary(bytes));
  }
  if (tag === TAG_bytea) return raw(bytes);
  if (tag === TAG_text || tag === TAG_varchar || tag === TAG_bpchar || tag === TAG_name || tag === TAG_char)
    return SQLDataCell.string(bytes);
  if (tag === TAG_json) return SQLDataCell.json(bytes);
  throw new ThrownAnyPostgresError(AnyPostgresError.UnknownFormatCode);
}

export function fromText(bigint_: boolean, tag: Tag, bytes: Bytes): Pinned<SQLDataCell> {
  if (tag === TAG_int2 || tag === TAG_int4) {
    const decimal = parseDecimal<i32>(bytes, i32TryFromTryFrom, i32TryFromWide);
    if (decimal === null) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidCharacter);
    return SQLDataCell.int4(decimal);
  }
  if (tag === TAG_cid || tag === TAG_xid || tag === TAG_oid) {
    const decimal = parseDecimal<u32>(bytes, u32TryFromTryFrom, u32TryFromWide);
    if (decimal === null) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidCharacter);
    return SQLDataCell.uint4(decimal);
  }
  if (tag === TAG_int8 && bigint_) {
    const decimal = parseDecimal(bytes, i64TryFromTryFrom, i64TryFromWide);
    if (decimal === null) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidCharacter);
    return SQLDataCell.int8(decimal);
  }
  if (tag === TAG_float4 || tag === TAG_float8) {
    const f642 = fmtParseF64(bytes);
    if (f642 === null) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidCharacter);
    return SQLDataCell.float8(f642);
  }
  if (tag === TAG_jsonb || tag === TAG_json) return SQLDataCell.json(bytes);
  if (tag === TAG_bool) return SQLDataCell.bool(bytes.length > 0 && bytes[0] === ch("t"));
  if (tag === TAG_date || tag === TAG_timestamp || tag === TAG_timestamptz) {
    if (bytes.length === 0) return SQLDataCell.null();
    return SQLDataCell.date(parseDateTimeText(bytes));
  }
  if (tag === TAG_bytea) {
    const hex = stripPrefix(bytes, "\\x");
    if (hex === null) throw new ThrownAnyPostgresError(AnyPostgresError.UnsupportedByteaFormat);
    return parseBytea(hex);
  }
  const element = tagArrayElement(tag);
  if (element !== null) return parseArray(bytes, tag, element, bigint_);
  return SQLDataCell.string(bytes);
}

export class Putter implements Value {
  constructor(
    readonly list: Inline<Pinned<Vec<Pinned<SQLDataCell>>>>,
    readonly fields: Lasting<Pinned<FieldDescription>[]>,
    /** What Bind asked for; the `fields` of the Describe before it always say text. */
    readonly formats: ResultFormats,
    readonly bigint_: boolean,
  ) {}

  toJs(
    this: Pinned<Putter>,
    array: JSValue,
    structure: JSValue,
    flags: Flags,
    resultMode: SQLQueryResultMode,
    cachedStructure: Pinned<CachedStructure> | null,
  ): JSValue {
    // A short DataRow still has to match the Structure built from these fields.
    const all = this.fields;
    for (let i = this.list.length; i < all.length; i++) {
      const field = all[i];
      this.list.push(SQLDataCell.nullForColumn(i >>> 0, field.nameOrIndex));
    }
    return via_jsErrorToPostgres_ThrownJsError(() => toJsObject(array, structure, this.list.all(), flags, resultMode, cachedStructure));
  }

  putImpl<IS_RAW extends Exact<boolean>>(this: Pinned<Putter>, index: u32, optionalBytes: Bytes | null, isRaw: IS_RAW): boolean {
    // Bounds check to prevent crash when there are no fields
    if (index >= this.fields.length) return false;
    const field = this.fields[index];
    const tag = tagFromOid(field.typeOid);
    let cell: Pinned<SQLDataCell>;
    if (optionalBytes === null) {
      cell = SQLDataCell.null();
    } else if (optionalBytes !== null && isRaw) {
      cell = raw(optionalBytes);
    } else if (optionalBytes !== null && (field.binary || tagIsBinaryIn(tag, this.formats))) {
      cell = fromBinary(tag, optionalBytes);
    } else {
      if (optionalBytes === null) unreachable();
      cell = fromText(this.bigint_, tag, optionalBytes);
    }
    // TODO: when duplicate and we know the result will be an object
    // and not a .values() array, we can discard the data
    // immediately.
    cell.setColumn(index, field.nameOrIndex);
    this.list.push(cell);
    return true;
  }

  putRaw(this: Pinned<Putter>, index: u32, optionalBytes: Bytes | null): boolean {
    return this.putImpl(index, optionalBytes, true);
  }

  put(this: Pinned<Putter>, index: u32, optionalBytes: Bytes | null): boolean {
    return this.putImpl(index, optionalBytes, false);
  }
}

class Room6Usize implements Value {
  constructor(readonly all: Inline<Lasting<usize[]>, 6>) {}
}
