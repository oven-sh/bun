"use on demand";
import { bytesOf16, bytesOf32, bytesOf64, listed, oneByte, zeros } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { numberAbs, numberIsFinite, numberIsSignNegative, numberRemEuclid, u32OfFloat } from "../../../rust/formatting.ts";
import { i64OfFloat } from "../../../rust/integers.ts";
import { Vec } from "../../../rust/vec.ts";
import { bitOf, bitsOf, floatOf, i64, int, load16, load32, u64, wrapU64 } from "dough";
import { ThrownJsError } from "../../bun-core/global.ts";
import { type Utf8Bytes, utf8BytesSlice } from "../../bun-core/string/index.ts";
import { ERROR_CODE_INVALID_ARG_VALUE } from "../../codegen/error-code.generated.ts";
import { ArrayBuffer } from "../../jsc/array-buffer.ts";
import { MAX_SAFE_INTEGER } from "../../jsc/index.ts";
import {
  jsGlobalObjectErr,
  jsGlobalObjectGregorianDateTimeToMsUtc,
  jsGlobalObjectMsToGregorianDateTimeUtc,
  jsGlobalObjectThrowInvalidArguments,
} from "../../jsc/jsglobal-object.ts";
import {
  JSTYPE_BooleanObject,
  JSTYPE_HeapBigInt,
  JSTYPE_JSDate,
  JSTYPE_NumberObject,
  jsTypeIsArrayBufferLike,
  jsTypeIsFunction,
  jsTypeIsIndexable,
  jsTypeIsStringLike,
} from "../../jsc/jstype.ts";
import {
  jsValueAsNumber,
  jsValueGetUnixTimestamp,
  jsValueIsEmptyOrUndefinedOrNull,
  jsValueToBoolean,
  jsValueToInt64,
  jsValueToUint64NoTruncate,
  jsValueToUtf8,
} from "../../jsc/jsvalue.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { markedArgumentBufferAppend } from "../../model/jsc/marked-argument-buffer.ts";
import { jsGlobalObjectErrOutOfRange, via_jsErrorToMysql_ThrownJsError } from "../jsc.ts";
import { parseMysql } from "../shared/datetime-text.ts";
import type { FieldType } from "../../sql/mysql/my-sqltypes.ts";
import type { PacketWriter } from "../../sql/mysql/protocol/packet-writer.ts";

const DAYS_TABLE: Bytes = listed([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);
const DAYS: Bytes = DAYS_TABLE;
const DAYS_AT_HAND: Inline<Bytes, 12> = DAYS.slice();
const FIELD_TYPE_TABLE: Inline<Lasting<FieldType[]>, 10> = [6, 1, 3, 3, 8, 8, 5, 254, 252, 12];

export const enum ValueKind {
  Null,
  Bool,
  Int,
  Uint,
  Long,
  Ulong,
  Double,
  String,
  /**
   * An ArrayBuffer or a view, rooted by the caller. A later parameter's JS can detach or
   * resize it, so pointer and length are read when the value is written.
   */
  Bytes,
  Date,
}
export type MySqlValueValue =
  | { readonly kind: ValueKind.Null }
  | { readonly kind: ValueKind.Bool; readonly value: boolean }
  | { readonly kind: ValueKind.Int; readonly value: i32 }
  | { readonly kind: ValueKind.Uint; readonly value: u32 }
  | { readonly kind: ValueKind.Long; readonly value: i64 }
  | { readonly kind: ValueKind.Ulong; readonly value: u64 }
  | { readonly kind: ValueKind.Double; readonly value: number }
  | { readonly kind: ValueKind.String; readonly value: Utf8Bytes }
  | { readonly kind: ValueKind.Bytes; readonly second: JSValue }
  | { readonly kind: ValueKind.Date; readonly value: DateTime };

export function valueFieldType(self: MySqlValueValue): FieldType {
  // JSON too: MariaDB refuses a parameter declared MYSQL_TYPE_JSON.
  return FIELD_TYPE_TABLE[self.kind];
}

export function valueIsUnsigned(self: MySqlValueValue): boolean {
  "use inline";
  if (self.kind === ValueKind.Uint || self.kind === ValueKind.Ulong) return true;
  return false;
}

export function valueWrite(self: MySqlValueValue, writer: Pinned<PacketWriter>): void {
  switch (self.kind) {
    case ValueKind.Null:
      return;
    case ValueKind.Bool:
      writer.write(oneByte(bitOf(self.value)));
      return;
    case ValueKind.Int:
      writer.write(bytesOf32(self.value >>> 0));
      return;
    case ValueKind.Uint:
      writer.write(bytesOf32(self.value));
      return;
    case ValueKind.Long:
      writer.write(bytesOf64(wrapU64(self.value)));
      return;
    case ValueKind.Ulong:
      writer.write(bytesOf64(self.value));
      return;
    case ValueKind.Double:
      writer.write(bytesOf64(bitsOf(self.value)));
      return;
    case ValueKind.String:
      writer.writeLengthEncodedString(utf8BytesSlice(self.value));
      return;
    case ValueKind.Bytes: {
      const buffer = self.second.asArrayBuffer() ?? ArrayBuffer.default();
      writer.writeLengthEncodedString(buffer.byteSlice());
      return;
    }
    case ValueKind.Date: {
      const value = self.value;
      const buffer = zeros(12);
      writer.write(value.toBinary(buffer));
      return;
    }
  }
}

export function valueFromJs(value: JSValue, roots: Pinned<Vec<JSValue>>): MySqlValueValue {
  return via_jsErrorToMysql_ThrownJsError(() => valueConvert(value, roots));
}

function valueConvert(value: JSValue, roots: Pinned<Vec<JSValue>>): MySqlValueValue {
  if (jsValueIsEmptyOrUndefinedOrNull(value)) return { kind: ValueKind.Null };
  if (value.isCell()) {
    const tag = value.jsType();
    if (jsTypeIsStringLike(tag)) return { kind: ValueKind.String, value: jsValueToUtf8(value) };
    if (tag === JSTYPE_JSDate) return { kind: ValueKind.Date, value: DateTime.fromJs(value) };
    if (jsTypeIsArrayBufferLike(tag)) {
      markedArgumentBufferAppend(roots, value);
      return { kind: ValueKind.Bytes, second: value };
    }
    if (tag === JSTYPE_HeapBigInt) {
      if (value.isBigIntInInt64Range(-0x8000000000000000n, 0x7fffffffffffffffn)) {
        return { kind: ValueKind.Long, value: jsValueToInt64(value) };
      }
      if (value.isBigIntInUint64Range(0n, 0xffffffffffffffffn)) return { kind: ValueKind.Ulong, value: jsValueToUint64NoTruncate(value) };
      throw new ThrownJsError(
        jsGlobalObjectErrOutOfRange(
          `The value is out of range. It must be >= ${-0x8000000000000000n} and <= ${0xffffffffffffffffn}.`,
        ).throw(),
      );
    }
    // Ban these types:
    if (tag === JSTYPE_NumberObject)
      throw new ThrownJsError(
        jsGlobalObjectThrowInvalidArguments("Cannot bind NumberObject to query parameter. Use a primitive number instead."),
      );
    if (tag === JSTYPE_BooleanObject)
      throw new ThrownJsError(
        jsGlobalObjectThrowInvalidArguments("Cannot bind BooleanObject to query parameter. Use a primitive boolean instead."),
      );
    if (jsTypeIsFunction(tag)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Cannot bind a function to query parameter"));
    // It's something internal
    if (!jsTypeIsIndexable(tag)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Cannot bind this type to query parameter"));
    // We will JSON.stringify anything else.
    const json = value.jsonStringifyFast();
    if (json.isEmpty())
      throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Cannot bind an object whose JSON is undefined to query parameter"));
    return { kind: ValueKind.String, value: json.intoUtf8() };
  }
  if (value.isNumber()) {
    const number = jsValueAsNumber(value);
    const isSafeInteger = Math.trunc(+number) === number && numberAbs(+number) <= Number(MAX_SAFE_INTEGER);
    // -0 stays a double, an integer type would drop its sign
    if (!isSafeInteger || (number === 0 && numberIsSignNegative(+number))) return { kind: ValueKind.Double, value: number };
    const int_ = i64OfFloat(number);
    if (int_ >= -0x80000000n && int_ <= 0x7fffffffn) {
      const int2 = int(int_);
      return { kind: ValueKind.Int, value: int2 };
    }
    if (int_ >= 0n && int_ <= 0xffffffffn) {
      const int2 = int(int_);
      return { kind: ValueKind.Uint, value: int2 };
    }
    return { kind: ValueKind.Long, value: int_ };
  }
  return { kind: ValueKind.Bool, value: jsValueToBoolean(value) };
}

export class DateTime implements Value {
  constructor(
    readonly year: u16,
    readonly month: u8,
    readonly day: u8,
    readonly hour: u8,
    readonly minute: u8,
    readonly second: u8,
    readonly microsecond: u32,
  ) {}

  /** `val` is 4, 7 or 11 bytes long. */
  static fromBinary(val: Bytes): DateTime {
    switch (val.length) {
      case 4:
        // Byte 1: [year LSB]     (8 bits of year)
        // Byte 2: [year MSB]     (8 bits of year)
        // Byte 3: [month]        (8-bit unsigned integer, 1-12)
        // Byte 4: [day]          (8-bit unsigned integer, 1-31)
        //                     Byte 1: [year LSB]     (8 bits of year)
        // Byte 2: [year MSB]     (8 bits of year)
        // Byte 3: [month]        (8-bit unsigned integer, 1-12)
        // Byte 4: [day]          (8-bit unsigned integer, 1-31)
        // Byte 5: [hour]         (8-bit unsigned integer, 0-23)
        // Byte 6: [minute]       (8-bit unsigned integer, 0-59)
        // Byte 7: [second]       (8-bit unsigned integer, 0-59)
        //                     Byte 1:    [year LSB]      (8 bits of year)
        // Byte 2:    [year MSB]      (8 bits of year)
        // Byte 3:    [month]         (8-bit unsigned integer, 1-12)
        // Byte 4:    [day]           (8-bit unsigned integer, 1-31)
        // Byte 5:    [hour]          (8-bit unsigned integer, 0-23)
        // Byte 6:    [minute]        (8-bit unsigned integer, 0-59)
        // Byte 7:    [second]        (8-bit unsigned integer, 0-59)
        // Byte 8-11: [microseconds]  (32-bit little-endian unsigned integer
        return new DateTime(
          /* year */ load16(val, 0),
          /* month */ val[2],
          /* day */ val[3],
          /* hour */ 0,
          /* minute */ 0,
          0,
          /* microsecond */ 0,
        );
      case 7:
        return new DateTime(
          /* year */ load16(val, 0),
          /* month */ val[2],
          /* day */ val[3],
          /* hour */ val[4],
          /* minute */ val[5],
          val[6],
          /* microsecond */ 0,
        );
      case 11:
        return new DateTime(
          /* year */ load16(val, 0),
          /* month */ val[2],
          /* day */ val[3],
          /* hour */ val[4],
          /* minute */ val[5],
          val[6],
          /* microsecond */ load32(val, 7),
        );
      default:
        unreachable();
    }
  }

  /**
   * Parse a MySQL text-protocol DATE/DATETIME/TIMESTAMP string
   * (`YYYY-MM-DD`, `YYYY-MM-DD HH:MM:SS`, or with `.ffffff` fractional
   * seconds) into components so the text path can treat them as UTC, the
   * same way the binary path does. Returns `null` for MySQL zero-date
   * sentinels (`0000-00-00`), impossible calendar values (`2024-02-31`), and
   * malformed input, so the caller surfaces `Invalid Date` — matching what
   * the previous `Date.parse` path produced for those.
   */
  static fromText(text: Bytes): DateTime | null {
    const parsed = parseMysql(text);
    if (parsed === null) return null;
    if (!(parsed.year >= 0 && parsed.year <= 0xffff)) return null;
    const year = parsed.year;
    if (
      parsed.month < 1 ||
      parsed.month > 12 ||
      parsed.day < 1 ||
      parsed.day > daysInMonth(year, parsed.month) ||
      parsed.hour > 23 ||
      parsed.minute > 59 ||
      parsed.second > 59
    )
      return null;
    return new DateTime(year, parsed.month, parsed.day, parsed.hour, parsed.minute, parsed.second, parsed.microsecond);
  }

  toBinary(buffer: Bytes): Bytes {
    buffer[0] = this.microsecond === 0 ? 7 : 11;
    buffer.set(bytesOf16(this.year), 1);
    buffer[3] = this.month;
    buffer[4] = this.day;
    buffer[5] = this.hour;
    buffer[6] = this.minute;
    buffer[7] = this.second;
    buffer.set(bytesOf32(this.microsecond), 8);
    return buffer.subarray(0, 1 + buffer[0]);
  }

  toJsTimestamp(): number {
    // MySQL in permissive sql_mode can store zero / partial-zero dates like
    // "0000-00-00" or "2024-00-15" and send them over the binary protocol.
    // WTF::GregorianDateTime would silently wrap month=0 to December of the
    // prior year, so validate here and surface NaN instead — matching the
    // Invalid Date the text path produces via from_text().
    if (
      this.month < 1 ||
      this.month > 12 ||
      this.day < 1 ||
      this.day > daysInMonth(this.year, this.month) ||
      this.hour > 23 ||
      this.minute > 59 ||
      this.second > 59
    )
      return floatOf(0x7ff8000000000000n);
    // from_js() breaks a Date's epoch into UTC fields, so decode must also
    // treat the stored wall-clock as UTC.
    return jsGlobalObjectGregorianDateTimeToMsUtc(
      this.year,
      this.month,
      this.day,
      this.hour,
      this.minute,
      this.second,
      this.microsecond > 0 ? Math.trunc(this.microsecond / 1000) : 0,
    );
  }

  static fromJs(value: JSValue): DateTime {
    const ms = jsValueGetUnixTimestamp(value);
    if (!numberIsFinite(+ms))
      throw new ThrownJsError(jsGlobalObjectErr(ERROR_CODE_INVALID_ARG_VALUE, "Cannot bind an Invalid Date to query parameter").throw());
    const date = jsGlobalObjectMsToGregorianDateTimeUtc(ms);
    if (!(date.year >= 0 && date.year <= 0xffff && date.year <= 9999))
      throw new ThrownJsError(jsGlobalObjectErrOutOfRange("MySQL DATETIME value must be between 0000-01-01 and 9999-12-31").throw());
    const year = date.year;
    return new DateTime(
      year,
      date.month & 255,
      date.day & 255,
      date.hour & 255,
      date.minute & 255,
      date.second & 255,
      /* microsecond */ Math.imul(u32OfFloat(numberRemEuclid(+ms, +1000)), 1000) >>> 0,
    );
  }
}

export class Time implements Value {
  constructor(
    readonly negative: boolean,
    readonly days: u32,
    readonly hours: u8,
    readonly minutes: u8,
    readonly seconds: u8,
    readonly microseconds: u32,
  ) {}

  withNegative(value: boolean): Time {
    "use inline";
    return new Time(/* negative */ value, this.days, this.hours, this.minutes, this.seconds, this.microseconds);
  }

  withDays(value: u32): Time {
    "use inline";
    return new Time(this.negative, /* days */ value, this.hours, this.minutes, this.seconds, this.microseconds);
  }

  withHours(value: u8): Time {
    "use inline";
    return new Time(this.negative, this.days, /* hours */ value, this.minutes, this.seconds, this.microseconds);
  }

  withMinutes(value: u8): Time {
    "use inline";
    return new Time(this.negative, this.days, this.hours, /* minutes */ value, this.seconds, this.microseconds);
  }

  withSeconds(value: u8): Time {
    "use inline";
    return new Time(this.negative, this.days, this.hours, this.minutes, /* seconds */ value, this.microseconds);
  }

  withMicroseconds(value: u32): Time {
    "use inline";
    return new Time(this.negative, this.days, this.hours, this.minutes, this.seconds, /* microseconds */ value);
  }

  static default(): Time {
    return new Time(/* negative */ false, /* days */ 0, /* hours */ 0, /* minutes */ 0, /* seconds */ 0, /* microseconds */ 0);
  }

  /** `val` is 0, 8 or 12 bytes long. */
  static fromBinary(val: Bytes): Time {
    if (val.length === 0) return Time.default();
    let time = Time.default();
    if (val.length >= 8) {
      time = time.withNegative(val[0] !== 0);
      time = time.withDays(load32(val, 1));
      time = time.withHours(val[5]);
      time = time.withMinutes(val[6]);
      time = time.withSeconds(val[7]);
    }
    if (val.length > 8) time = time.withMicroseconds(load32(val, 8));
    return time;
  }
}

function isLeapYear(year: u16): boolean {
  "use inline";
  return (year % 4 === 0 && !(year % 100 === 0)) || year % 400 === 0;
}

function daysInMonth(year: u16, month: u8): u8 {
  "use inline";
  if (month === 2 && isLeapYear(year)) return 29;
  return DAYS_AT_HAND[month - 1];
}
