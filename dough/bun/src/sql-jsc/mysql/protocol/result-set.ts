"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { usizeOf } from "../../../../rust/integers.ts";
import { Vec, pinned, roomy } from "../../../../rust/vec.ts";
import { floatOf, i64, int, u64 } from "dough";
import { ThrownParseIntError, parseInt } from "../../../bun-core/fmt.ts";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { u8FromNeSlice, u8SIZE } from "../../../bun-core/util.ts";
import {
  i16TryFromTryFrom,
  i16TryFromWide,
  i32TryFromTryFrom,
  i32TryFromWide,
  i64TryFromTryFrom,
  i64TryFromWide,
  u16TryFromTryFrom,
  u16TryFromWide,
  u32TryFromTryFrom,
  u32TryFromWide,
  u64TryFromTryFrom,
  u64TryFromWide,
} from "../../../common/answers.ts";
import { ThrownInvalidCharacter } from "../../../common/records.ts";
import { fmtParseDouble } from "../../../model/core/fmt.ts";
import { raw } from "../../../model/sql-jsc/shared/sql-data-cell.ts";
import { DateTime } from "../my-sqlvalue.ts";
import { BINARY_CHARSET, decodeBinaryValue } from "./decode-binary-value.ts";
import { SQLDataCell } from "../../shared/sqldata-cell.ts";
import { FieldType } from "../../../sql/mysql/my-sqltypes.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError } from "../../../sql/mysql/protocol/any-my-sqlerror.ts";
import { COLUMN_FLAGS_BINARY, COLUMN_FLAGS_UNSIGNED, type ColumnDefinition41 } from "../../../sql/mysql/protocol/column-definition41.ts";
import { decodeLengthInt } from "../../../sql/mysql/protocol/encode-int.ts";
import {
  packetReaderEncodeLenString,
  packetReaderInt,
  packetReaderPeek,
  packetReaderRead,
  packetReaderSkip,
} from "../../../sql/mysql/protocol/packet-reader.ts";
import type { StackReader } from "../../../sql/shared/stack-reader.ts";

export class Row implements Value {
  constructor(
    readonly columns: Lasting<Pinned<ColumnDefinition41>[]>,
    readonly binary: boolean,
    readonly raw: boolean,
    readonly bigint_: boolean,
  ) {}

  parseValue(column: Pinned<ColumnDefinition41>, value: Bytes): Pinned<SQLDataCell> {
    switch (column.columnType) {
      case FieldType.MYSQL_TYPE_FLOAT:
      case FieldType.MYSQL_TYPE_DOUBLE: {
        const float = floatOf(0x7ff8000000000000n);
        let result: number;
        try {
          result = fmtParseDouble(value);
        } catch (e) {
          if (!(e instanceof ThrownInvalidCharacter)) throw e;
          result = float;
        }
        return SQLDataCell.float8(result);
      }
      case FieldType.MYSQL_TYPE_TINY:
      case FieldType.MYSQL_TYPE_SHORT:
      case FieldType.MYSQL_TYPE_YEAR: {
        // YEAR arrives as a bare ASCII integer in the text protocol; parse it
        // like SHORT so `.simple()` returns the same JS number as the binary path.
        if ((column.flags & COLUMN_FLAGS_UNSIGNED) === COLUMN_FLAGS_UNSIGNED) {
          let result: u16;
          try {
            result = parseInt(value, 10, u16TryFromTryFrom, u16TryFromWide);
          } catch (e) {
            if (!(e instanceof ThrownParseIntError)) throw e;
            result = 0;
          }
          return SQLDataCell.uint4(result);
        }
        let result: i16;
        try {
          result = parseInt(value, 10, i16TryFromTryFrom, i16TryFromWide);
        } catch (e) {
          if (!(e instanceof ThrownParseIntError)) throw e;
          result = 0;
        }
        return SQLDataCell.int4(result);
      }
      case FieldType.MYSQL_TYPE_LONG: {
        if ((column.flags & COLUMN_FLAGS_UNSIGNED) === COLUMN_FLAGS_UNSIGNED) {
          let result: u32;
          try {
            result = parseInt(value, 10, u32TryFromTryFrom, u32TryFromWide);
          } catch (e) {
            if (!(e instanceof ThrownParseIntError)) throw e;
            result = 0;
          }
          return SQLDataCell.uint4(result);
        }
        let result: i32;
        try {
          result = parseInt(value, 10, i32TryFromTryFrom, i32TryFromWide);
        } catch (e) {
          if (!(e instanceof ThrownParseIntError)) throw e;
          result = -0x80000000;
        }
        return SQLDataCell.int4(result);
      }
      case FieldType.MYSQL_TYPE_INT24: {
        if ((column.flags & COLUMN_FLAGS_UNSIGNED) === COLUMN_FLAGS_UNSIGNED) {
          let result: u32;
          try {
            result = parseInt(value, 10, u32TryFromTryFrom, u32TryFromWide);
          } catch (e) {
            if (!(e instanceof ThrownParseIntError)) throw e;
            result = 0;
          }
          return SQLDataCell.uint4(result);
        }
        // -8_388_608 is the minimum value of a signed 24-bit int
        let result: i32;
        try {
          result = parseInt(value, 10, i32TryFromTryFrom, i32TryFromWide);
        } catch (e) {
          if (!(e instanceof ThrownParseIntError)) throw e;
          result = -0x800000;
        }
        return SQLDataCell.int4(result);
      }
      case FieldType.MYSQL_TYPE_LONGLONG:
        if ((column.flags & COLUMN_FLAGS_UNSIGNED) === COLUMN_FLAGS_UNSIGNED) {
          let result: u64;
          try {
            result = parseInt(value, 10, u64TryFromTryFrom, u64TryFromWide);
          } catch (e) {
            if (!(e instanceof ThrownParseIntError)) throw e;
            result = 0n;
          }
          if (result <= 0xffffffffn) return SQLDataCell.uint4(int(result));
          if (this.bigint_) return SQLDataCell.uint8(result);
        } else {
          let result: i64;
          try {
            result = parseInt(value, 10, i64TryFromTryFrom, i64TryFromWide);
          } catch (e) {
            if (!(e instanceof ThrownParseIntError)) throw e;
            result = 0n;
          }
          if (result >= -0x80000000n && result <= 0x7fffffffn) return SQLDataCell.int4(int(result));
          if (this.bigint_) return SQLDataCell.int8(result);
        }
        return SQLDataCell.string(value);
      case FieldType.MYSQL_TYPE_JSON:
        return SQLDataCell.json(value);
      case FieldType.MYSQL_TYPE_TIME:
        // lets handle TIME special case as string
        // -838:59:50 to 838:59:59 is valid
        return SQLDataCell.string(value);
      case FieldType.MYSQL_TYPE_DATE:
      case FieldType.MYSQL_TYPE_DATETIME:
      case FieldType.MYSQL_TYPE_TIMESTAMP: {
        // MySQL's DATE/DATETIME/TIMESTAMP text has no timezone, so parse
        // the components directly and convert them as UTC — matching the
        // binary path. Routing through JS Date.parse here would instead
        // read "2024-06-15 12:00:00" as local time and make the text and
        // binary protocols disagree on non-UTC hosts. Zero/invalid dates
        // fall through to NaN (Invalid Date).
        const dt = DateTime.fromText(value);
        let date: number;
        if (dt !== null) {
          const float = floatOf(0x7ff8000000000000n);
          try {
            date = dt.toJsTimestamp();
          } catch (e) {
            if (!(e instanceof ThrownJsError)) throw e;
            date = float;
          }
        } else {
          date = floatOf(0x7ff8000000000000n);
        }
        return SQLDataCell.date(date);
      }
      case FieldType.MYSQL_TYPE_NEWDECIMAL:
        // NEWDECIMAL is always sent as an ASCII decimal string regardless of the
        // column's BINARY flag / charset. Computed decimals (SUM/AVG/arithmetic/CAST)
        // carry the BINARY flag and charset 63, so the catch-all arm's binary-charset
        // heuristic would wrongly return them as a Buffer.
        return SQLDataCell.string(value);
      case FieldType.MYSQL_TYPE_BIT:
        // BIT(1) is a special case, it's a boolean
        if (column.columnLength === 1) return SQLDataCell.bool(value.length > 0 && value[0] === 1);
        return raw(value);
      default:
        // Only treat as binary if character_set indicates the binary pseudo-charset.
        // The BINARY flag alone is insufficient because VARCHAR/CHAR columns
        // with _bin collations (e.g., utf8mb4_bin) also have the BINARY flag set,
        // but should return strings, not buffers.
        if ((column.flags & COLUMN_FLAGS_BINARY) === COLUMN_FLAGS_BINARY && column.characterSet === BINARY_CHARSET) return raw(value);
        return SQLDataCell.string(value);
    }
  }

  decodeText(reader: StackReader): Vec<Pinned<SQLDataCell>> {
    const cells = pinned(roomy<Pinned<SQLDataCell>>(this.columns.length));
    const all = this.columns;
    for (let index = 0; index < all.length; index++) {
      const column = all[index];
      const result = decodeLengthInt(packetReaderPeek(reader));
      if (result === null) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidResultRow);
      // The NULL marker is the byte 0xfb alone: a length of 251 is `0xfc 0xfb 0x00`.
      let value: Pinned<SQLDataCell>;
      if (result.bytesRead === 1 && result.value === 251n) {
        packetReaderSkip<usize>(reader, result.bytesRead);
        // this dont matter if is raw because we will sent as null too like in postgres
        value = SQLDataCell.null();
      } else if (this.raw) {
        value = raw(packetReaderEncodeLenString(reader));
      } else {
        packetReaderSkip<usize>(reader, result.bytesRead);
        const stringData = packetReaderRead(reader, usizeOf(result.value));
        value = this.parseValue(column, stringData);
      }
      value.setColumn(index, column.nameOrIndex);
      cells.push(value);
    }
    return cells.moved();
  }

  decodeBinary(reader: StackReader): Vec<Pinned<SQLDataCell>> {
    // Header
    packetReaderInt<u8, 1>(reader, u8SIZE, u8FromNeSlice);
    // Null bitmap
    const bitmapBytes = Math.trunc((this.columns.length + 7 + 2) / 8);
    const nullBitmap = packetReaderRead(reader, bitmapBytes);
    const cells = pinned(roomy<Pinned<SQLDataCell>>(this.columns.length));
    // Skip first 2 bits of null bitmap (reserved)
    const bitmapOffset = 2;
    const all = this.columns;
    for (let i = 0; i < all.length; i++) {
      const column = all[i];
      const bytePos = int(u64(bitmapOffset + i) >> 3n);
      const bitPos = (bitmapOffset + i) & 7;
      const isNull = (nullBitmap[bytePos] & (1 << bitPos)) !== 0;
      const value = isNull ? SQLDataCell.null() : decodeBinaryValue(column, this.raw, this.bigint_, reader);
      value.setColumn(i, column.nameOrIndex);
      cells.push(value);
    }
    return cells.moved();
  }

  decode(reader: StackReader): Vec<Pinned<SQLDataCell>> {
    "use inline";
    if (this.binary) return this.decodeBinary(reader);
    return this.decodeText(reader);
  }
}
