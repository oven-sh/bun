"use on demand";

export function fieldTypeNe(self: FieldType, other: FieldType): boolean {
  return self !== other;
}

export const enum FieldType {
  MYSQL_TYPE_DECIMAL,
  MYSQL_TYPE_TINY,
  MYSQL_TYPE_SHORT,
  MYSQL_TYPE_LONG,
  MYSQL_TYPE_FLOAT,
  MYSQL_TYPE_DOUBLE,
  MYSQL_TYPE_NULL,
  MYSQL_TYPE_TIMESTAMP,
  MYSQL_TYPE_LONGLONG,
  MYSQL_TYPE_INT24,
  MYSQL_TYPE_DATE,
  MYSQL_TYPE_TIME,
  MYSQL_TYPE_DATETIME,
  MYSQL_TYPE_YEAR,
  MYSQL_TYPE_NEWDATE,
  MYSQL_TYPE_VARCHAR,
  MYSQL_TYPE_BIT,
  MYSQL_TYPE_TIMESTAMP2,
  MYSQL_TYPE_DATETIME2,
  MYSQL_TYPE_TIME2,
  MYSQL_TYPE_JSON = 245,
  MYSQL_TYPE_NEWDECIMAL,
  MYSQL_TYPE_ENUM,
  MYSQL_TYPE_SET,
  MYSQL_TYPE_TINY_BLOB,
  MYSQL_TYPE_MEDIUM_BLOB,
  MYSQL_TYPE_LONG_BLOB,
  MYSQL_TYPE_BLOB,
  MYSQL_TYPE_VAR_STRING,
  MYSQL_TYPE_STRING,
  MYSQL_TYPE_GEOMETRY,
}

/**
 * Decode a raw protocol byte. On the wire any byte is possible; this
 * Rust enum is
 * exhaustive, so unknown bytes return `null` instead of producing an
 * invalid discriminant. LLVM folds the contiguous arms to two range
 * checks.
 */
export function fieldTypeFromRaw(b: u8): FieldType | null {
  switch (b) {
    case 0:
      return FieldType.MYSQL_TYPE_DECIMAL;
    case 1:
      return FieldType.MYSQL_TYPE_TINY;
    case 2:
      return FieldType.MYSQL_TYPE_SHORT;
    case 3:
      return FieldType.MYSQL_TYPE_LONG;
    case 4:
      return FieldType.MYSQL_TYPE_FLOAT;
    case 5:
      return FieldType.MYSQL_TYPE_DOUBLE;
    case 6:
      return FieldType.MYSQL_TYPE_NULL;
    case 7:
      return FieldType.MYSQL_TYPE_TIMESTAMP;
    case 8:
      return FieldType.MYSQL_TYPE_LONGLONG;
    case 9:
      return FieldType.MYSQL_TYPE_INT24;
    case 10:
      return FieldType.MYSQL_TYPE_DATE;
    case 11:
      return FieldType.MYSQL_TYPE_TIME;
    case 12:
      return FieldType.MYSQL_TYPE_DATETIME;
    case 13:
      return FieldType.MYSQL_TYPE_YEAR;
    case 14:
      return FieldType.MYSQL_TYPE_NEWDATE;
    case 15:
      return FieldType.MYSQL_TYPE_VARCHAR;
    case 16:
      return FieldType.MYSQL_TYPE_BIT;
    case 17:
      return FieldType.MYSQL_TYPE_TIMESTAMP2;
    case 18:
      return FieldType.MYSQL_TYPE_DATETIME2;
    case 19:
      return FieldType.MYSQL_TYPE_TIME2;
    case 245:
      return FieldType.MYSQL_TYPE_JSON;
    case 246:
      return FieldType.MYSQL_TYPE_NEWDECIMAL;
    case 247:
      return FieldType.MYSQL_TYPE_ENUM;
    case 248:
      return FieldType.MYSQL_TYPE_SET;
    case 249:
      return FieldType.MYSQL_TYPE_TINY_BLOB;
    case 250:
      return FieldType.MYSQL_TYPE_MEDIUM_BLOB;
    case 251:
      return FieldType.MYSQL_TYPE_LONG_BLOB;
    case 252:
      return FieldType.MYSQL_TYPE_BLOB;
    case 253:
      return FieldType.MYSQL_TYPE_VAR_STRING;
    case 254:
      return FieldType.MYSQL_TYPE_STRING;
    case 255:
      return FieldType.MYSQL_TYPE_GEOMETRY;
    default:
      return null;
  }
}
