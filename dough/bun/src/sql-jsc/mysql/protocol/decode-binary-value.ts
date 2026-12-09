"use on demand";
import { zeros } from "../../../../rust/buf.ts";
import { bytesOf } from "../../../../rust/bytes.ts";
import { Formatter } from "../../../../rust/formatting.ts";
import { pow } from "../../../../rust/integers.ts";
import { floatOf, floatOf32, i64, int, u64 } from "dough";
import { itoa } from "../../../bun-core/fmt.ts";
import { JsError, ThrownJsError } from "../../../bun-core/global.ts";
import {
  i32FromNeSlice,
  i32SIZE,
  i64FromNeSlice,
  i64SIZE,
  u16FromNeSlice,
  u16SIZE,
  u32FromNeSlice,
  u32SIZE,
  u64FromNeSlice,
  u64SIZE,
} from "../../../bun-core/util.ts";
import { raw as sqlDataCellRaw } from "../../../model/sql-jsc/shared/sql-data-cell.ts";
import { DateTime, Time } from "../my-sqlvalue.ts";
import { SQLDataCell } from "../../shared/sqldata-cell.ts";
import { FieldType } from "../../../sql/mysql/my-sqltypes.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError } from "../../../sql/mysql/protocol/any-my-sqlerror.ts";
import { COLUMN_FLAGS_BINARY, COLUMN_FLAGS_UNSIGNED, type ColumnDefinition41 } from "../../../sql/mysql/protocol/column-definition41.ts";
import {
  packetReaderByte,
  packetReaderEncodeLenString,
  packetReaderInt,
  packetReaderIntI24,
  packetReaderIntU24,
  packetReaderInt_I16,
  packetReaderRead,
} from "../../../sql/mysql/protocol/packet-reader.ts";
import type { StackReader } from "../../../sql/shared/stack-reader.ts";

/**
 * MySQL's "binary" pseudo-charset ID. Columns with this character_set value
 * are true binary types (BINARY, VARBINARY, BLOB), as opposed to string columns
 * with binary collations (e.g., utf8mb4_bin) which have different character_set values.
 */
export const BINARY_CHARSET: u16 = 63;

export function decodeBinaryValue(
  column: Pinned<ColumnDefinition41>,
  raw: boolean,
  bigint_: boolean,
  reader: StackReader,
): Pinned<SQLDataCell> {
  const unsigned = (column.flags & COLUMN_FLAGS_UNSIGNED) !== 0;
  switch (column.columnType) {
    case FieldType.MYSQL_TYPE_TINY: {
      if (raw) {
        const data = packetReaderRead(reader, 1);
        return sqlDataCellRaw(data);
      }
      const val = packetReaderByte(reader);
      if (unsigned) return SQLDataCell.uint4(val);
      const ival = (val << 24) >> 24;
      return SQLDataCell.int4(ival);
    }
    case FieldType.MYSQL_TYPE_SHORT:
      if (raw) {
        const data = packetReaderRead(reader, 2);
        return sqlDataCellRaw(data);
      }
      if (unsigned) return SQLDataCell.uint4(packetReaderInt<u16, 2>(reader, u16SIZE, u16FromNeSlice));
      return SQLDataCell.int4(packetReaderInt_I16(reader));
    case FieldType.MYSQL_TYPE_YEAR:
      // Binary protocol sends YEAR as a fixed 2-byte unsigned field;
      // column_length is the display width (4), not the wire size.
      if (raw) {
        const data = packetReaderRead(reader, 2);
        return sqlDataCellRaw(data);
      }
      return SQLDataCell.uint4(packetReaderInt<u16, 2>(reader, u16SIZE, u16FromNeSlice));
    case FieldType.MYSQL_TYPE_INT24:
      if (raw) {
        // Binary protocol sends INT24 as a fixed 4-byte field; consume
        // all 4 to keep the cursor aligned and return only the low 3.
        const data = packetReaderRead(reader, 4);
        return sqlDataCellRaw(data.subarray(0, 3));
      }
      if (unsigned) return SQLDataCell.uint4(packetReaderIntU24(reader));
      return SQLDataCell.int4(packetReaderIntI24(reader));
    case FieldType.MYSQL_TYPE_LONG:
      if (raw) {
        const data = packetReaderRead(reader, 4);
        return sqlDataCellRaw(data);
      }
      if (unsigned) return SQLDataCell.uint4(packetReaderInt<u32, 4>(reader, u32SIZE, u32FromNeSlice));
      return SQLDataCell.int4(packetReaderInt<i32, 4>(reader, i32SIZE, i32FromNeSlice));
    case FieldType.MYSQL_TYPE_LONGLONG: {
      if (raw) return sqlDataCellRaw(packetReaderRead(reader, 8));
      if (unsigned) {
        const val = packetReaderInt<u64, 8>(reader, u64SIZE, u64FromNeSlice);
        if (val <= 0xffffffffn) return SQLDataCell.uint4(int(val));
        if (bigint_) return SQLDataCell.uint8(val);
        const slice = itoa(val);
        return SQLDataCell.string(slice);
      }
      const val = packetReaderInt<i64, 8>(reader, i64SIZE, i64FromNeSlice);
      if (val >= -0x80000000n && val <= 0x7fffffffn) return SQLDataCell.int4(int(val));
      if (bigint_) return SQLDataCell.int8(val);
      const slice = itoa(val);
      return SQLDataCell.string(slice);
    }
    case FieldType.MYSQL_TYPE_FLOAT:
      if (raw) {
        const data = packetReaderRead(reader, 4);
        return sqlDataCellRaw(data);
      }
      return SQLDataCell.float8(+floatOf32(packetReaderInt<u32, 4>(reader, u32SIZE, u32FromNeSlice)));
    case FieldType.MYSQL_TYPE_DOUBLE:
      if (raw) {
        const data = packetReaderRead(reader, 8);
        return sqlDataCellRaw(data);
      }
      return SQLDataCell.float8(floatOf(packetReaderInt<u64, 8>(reader, u64SIZE, u64FromNeSlice)));
    case FieldType.MYSQL_TYPE_TIME: {
      const length = packetReaderByte(reader);
      if (!(length === 0 || length === 8 || length === 12)) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidBinaryValue);
      const data = packetReaderRead(reader, length);
      if (raw) return sqlDataCellRaw(data);
      const time = Time.fromBinary(data);
      if (time.microseconds >= 0xf4240) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidBinaryValue);
      // As the text protocol sends it: the fraction padded to the column's precision.
      const buffer = zeros(32);
      let w = buffer;
      const decimals = Math.min(column.decimals, 6);
      const how = Formatter.with(1761607712, 2, null);
      const how2 = Formatter.with(1761607712, 2, null);
      const how3 = Formatter.with(1761607712, 2, null);
      const bytes = bytesOf(
        `${time.negative ? "-" : ""}${how.number(String(u64(time.days) * 24n + u64(time.hours)))}:${how2.number(String(time.minutes))}:${how3.number(String(time.seconds))}`,
      );
      const fits = Math.min(bytes.length, w.length);
      w.set(bytes.subarray(0, fits));
      w = w.subarray(fits);
      if (fits !== bytes.length) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidBinaryValue);
      if (decimals > 0) {
        const how = Formatter.with(1761607712, decimals, null);
        const bytes = bytesOf(`.${how.number(String(Math.trunc(time.microseconds / pow(10, 6 - decimals))))}`);
        const fits = Math.min(bytes.length, w.length);
        w.set(bytes.subarray(0, fits));
        w = w.subarray(fits);
        if (fits !== bytes.length) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidBinaryValue);
      }
      const remaining = w.length;
      return SQLDataCell.string(buffer.subarray(0, 32 - remaining));
    }
    case FieldType.MYSQL_TYPE_DATE:
    case FieldType.MYSQL_TYPE_TIMESTAMP:
    case FieldType.MYSQL_TYPE_DATETIME: {
      const length = packetReaderByte(reader);
      if (!(length === 0 || length === 4 || length === 7 || length === 11))
        throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidBinaryValue);
      const data = packetReaderRead(reader, length);
      if (raw) return sqlDataCellRaw(data);
      // A zero-length binary DATETIME is MySQL's "0000-00-00 00:00:00"
      // sentinel — surface it as Invalid Date (NaN), not the Unix epoch,
      // so it agrees with the text path's from_text().
      if (length === 0) return SQLDataCell.date(floatOf(0x7ff8000000000000n));
      let ts: number;
      try {
        ts = DateTime.fromBinary(data).toJsTimestamp();
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        throw new ThrownAnyMysqlErrorError(
          e.error === JsError.OutOfMemory ? AnyMysqlErrorError.OutOfMemory : AnyMysqlErrorError.InvalidBinaryValue,
        );
      }
      return SQLDataCell.date(ts);
    }
    case FieldType.MYSQL_TYPE_NEWDECIMAL: {
      // NEWDECIMAL is always sent as an ASCII decimal string regardless of the
      // column's BINARY flag / charset. Computed decimals (SUM/AVG/arithmetic/CAST)
      // carry the BINARY flag and charset 63, so the binary-charset heuristic in the
      // string/blob arm below would wrongly return them as a Buffer.
      if (raw) {
        const data = packetReaderEncodeLenString(reader);
        return sqlDataCellRaw(data);
      }
      const stringData = packetReaderEncodeLenString(reader);
      return SQLDataCell.string(stringData);
    }
    case FieldType.MYSQL_TYPE_ENUM:
    case FieldType.MYSQL_TYPE_SET:
    case FieldType.MYSQL_TYPE_GEOMETRY:
    case FieldType.MYSQL_TYPE_STRING:
    case FieldType.MYSQL_TYPE_VARCHAR:
    case FieldType.MYSQL_TYPE_VAR_STRING:
    case FieldType.MYSQL_TYPE_TINY_BLOB:
    case FieldType.MYSQL_TYPE_MEDIUM_BLOB:
    case FieldType.MYSQL_TYPE_LONG_BLOB:
    case FieldType.MYSQL_TYPE_BLOB: {
      // When the column contains a binary string we return a Buffer otherwise a string
      if (raw) {
        const data = packetReaderEncodeLenString(reader);
        return sqlDataCellRaw(data);
      }
      const stringData = packetReaderEncodeLenString(reader);
      // Only treat as binary if character_set indicates the binary pseudo-charset.
      // The BINARY flag alone is insufficient because VARCHAR/CHAR columns
      // with _bin collations (e.g., utf8mb4_bin) also have the BINARY flag set,
      // but should return strings, not buffers.
      if ((column.flags & COLUMN_FLAGS_BINARY) === COLUMN_FLAGS_BINARY && column.characterSet === BINARY_CHARSET)
        return sqlDataCellRaw(stringData);
      return SQLDataCell.string(stringData);
    }
    case FieldType.MYSQL_TYPE_JSON: {
      if (raw) {
        const data = packetReaderEncodeLenString(reader);
        return sqlDataCellRaw(data);
      }
      const stringData = packetReaderEncodeLenString(reader);
      return SQLDataCell.json(stringData);
    }
    case FieldType.MYSQL_TYPE_BIT: {
      const data = packetReaderEncodeLenString(reader);
      // BIT(1) is a special case, it's a boolean
      if (column.columnLength === 1 && !raw) return SQLDataCell.bool(data.length > 0 && data[0] === 1);
      return sqlDataCellRaw(data);
    }
    default: {
      const data = packetReaderRead(reader, column.columnLength);
      return sqlDataCellRaw(data);
    }
  }
}
