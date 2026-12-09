"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { type Aim, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { i64, u64 } from "dough";
import type { ExternalShared } from "../../bun-core/external-shared.ts";
import { itoa } from "../../bun-core/fmt.ts";
import { resultUnwrapOrOom } from "../../bun-core/global.ts";
import { StringHashMap } from "../../collections/array-hash-map.ts";
import { OfBytes3 } from "../../common/manuals.ts";
import { internalBitFlagsDefault as propertiesBorderInternalBitFlagsDefault } from "../../css/properties/border.ts";
import type { WTFStringImplStruct } from "../../model/alloc.ts";
import { CowKind } from "../../model/alloc/borrow.ts";
import { cloneUtf8 } from "../../model/core/string.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { newArray } from "../../model/sql-jsc/shared/sql-data-cell.ts";
import {
  type ColumnIdentifier,
  ColumnIdentifierKind,
  columnIdentifierInit,
  getValueOfColumnIdentifier,
} from "../../sql/shared/column-identifier.ts";

/** `DataCell` in SQLClient.cpp, which only reads it. */
export class SQLDataCell implements Value {
  constructor(
    readonly value: SqlDataCellValue,
    public isIndexedColumn: u8,
    public index: u32,
  ) {}

  moved(): SQLDataCell {
    return new SQLDataCell(this.value, this.isIndexedColumn, this.index);
  }

  static new(value: SqlDataCellValue): Pinned<SQLDataCell> {
    return new SQLDataCell(value, 0, 0);
  }

  static null(): Pinned<SQLDataCell> {
    return SQLDataCell.new({ kind: ValueKind.Null });
  }

  /**
   * A `Null`-tagged cell pre-classified for `column` at ordinal `position`,
   * so that the cells a short DataRow has left out still carry
   * the right named/indexed/duplicate flag into `toJS`.
   */
  static nullForColumn(position: u32, column: ColumnIdentifier): Pinned<SQLDataCell> {
    const cell = SQLDataCell.null();
    cell.setColumn(position, column);
    return cell;
  }

  /**
   * Tags the cell with the column it was decoded for, in the encoding
   * SQLClient.cpp's `DataCell` reads: `isIndexedColumn` is 0 for a named
   * column, 1 for an array-index name (the object key is that number, not the
   * ordinal `position`, so indexed cells can land out of order) and 2 for a
   * duplicate, which object-mode results skip.
   */
  setColumn(this: Pinned<SQLDataCell>, position: u32, column: ColumnIdentifier): void {
    "use inline";
    let isIndexedColumn: u8;
    switch (column.kind) {
      case ColumnIdentifierKind.Duplicate:
        isIndexedColumn = 2;
        break;
      case ColumnIdentifierKind.Index:
        isIndexedColumn = 1;
        break;
      case ColumnIdentifierKind.Name:
        isIndexedColumn = 0;
        break;
    }
    this.isIndexedColumn = isIndexedColumn;
    const index = column.kind === ColumnIdentifierKind.Index ? column.value : position;
    this.index = index;
  }

  static int4(value: i32): Pinned<SQLDataCell> {
    return SQLDataCell.new({ kind: ValueKind.Int4, value });
  }

  static uint4(value: u32): Pinned<SQLDataCell> {
    return SQLDataCell.new({ kind: ValueKind.Uint4, value });
  }

  static int8(value: i64): Pinned<SQLDataCell> {
    return SQLDataCell.new({ kind: ValueKind.Int8, value });
  }

  static uint8(value: u64): Pinned<SQLDataCell> {
    return SQLDataCell.new({ kind: ValueKind.Uint8, value });
  }

  static float8(value: number): Pinned<SQLDataCell> {
    return SQLDataCell.new({ kind: ValueKind.Float8, value });
  }

  static bool(value: boolean): Pinned<SQLDataCell> {
    return SQLDataCell.new({ kind: ValueKind.Bool, value });
  }

  static date(value: number): Pinned<SQLDataCell> {
    return SQLDataCell.new({ kind: ValueKind.Date, value });
  }

  /** Empty input has no string, which C++ renders as the empty string. */
  static string(bytes: Bytes): Pinned<SQLDataCell> {
    "use inline";
    return SQLDataCell.new({ kind: ValueKind.String, value: cloneUtf8(bytes).intoWtf() });
  }

  /** Empty input has no string, which C++ renders as `null`. */
  static json(bytes: Bytes): Pinned<SQLDataCell> {
    "use inline";
    return SQLDataCell.new({ kind: ValueKind.Json, value: cloneUtf8(bytes).intoWtf() });
  }

  static bytea(bytes: Pinned<Buf>): Pinned<SQLDataCell> {
    "use inline";
    return SQLDataCell.new({ kind: ValueKind.Bytea, value: pinned(newArray(bytes)) });
  }

  static array(cells: Pinned<Vec<Pinned<SQLDataCell>>>): Pinned<SQLDataCell> {
    "use inline";
    return SQLDataCell.new({ kind: ValueKind.Array, value: pinned(newArray(cells)) });
  }

  /** An array of numbers and nulls. A GC cell among them would not be kept alive. */
  static numbers(values: Pinned<Vec<JSValue>>): Pinned<SQLDataCell> {
    "use inline";
    return SQLDataCell.new({ kind: ValueKind.Numbers, value: pinned(newArray(values)) });
  }
}

export type Flags = u32;

/** `DataCellTag` and `DataCellValue`. */
export const enum ValueKind {
  Null,
  String,
  Float8,
  Int4,
  Int8,
  Bool,
  Date,
  Bytea,
  Json,
  Array,
  Raw,
  Uint4,
  Uint8,
  /** Numbers and nulls as JS holds them. None of them is a GC cell. */
  Numbers,
  Int32Array,
  Float32Array,
}
export type SqlDataCellValue =
  | { readonly kind: ValueKind.Null }
  | { readonly kind: ValueKind.String; readonly value: ExternalShared<Pinned<WTFStringImplStruct>> | null }
  | { readonly kind: ValueKind.Float8; readonly value: number }
  | { readonly kind: ValueKind.Int4; readonly value: i32 }
  | { readonly kind: ValueKind.Int8; readonly value: i64 }
  | { readonly kind: ValueKind.Bool; readonly value: boolean }
  | { readonly kind: ValueKind.Date; readonly value: number }
  | { readonly kind: ValueKind.Bytea; readonly value: Pinned<Buf> }
  | { readonly kind: ValueKind.Json; readonly value: ExternalShared<Pinned<WTFStringImplStruct>> | null }
  | { readonly kind: ValueKind.Array; readonly value: Pinned<Vec<Pinned<SQLDataCell>>> }
  | { readonly kind: ValueKind.Raw; readonly value: Pinned<Buf> }
  | { readonly kind: ValueKind.Uint4; readonly value: u32 }
  | { readonly kind: ValueKind.Uint8; readonly value: u64 }
  | { readonly kind: ValueKind.Numbers; readonly value: Pinned<Vec<JSValue>> }
  | { readonly kind: ValueKind.Int32Array; readonly value: Pinned<Buf> }
  | { readonly kind: ValueKind.Float32Array; readonly value: Pinned<Buf> };

export function internalBitFlagsDefault(): u32 {
  return 0;
}

/**
 * Rewrites repeated column identifiers to `ColumnIdentifier.Duplicate` and
 * accumulates the column-set `Flags`. Callers pass the columns in reverse
 * order so the LAST occurrence of a repeated name/index keeps its identifier.
 */
export function dedupeColumns(columns: Lasting<Aim<ColumnIdentifier>[]>): Flags {
  const seenNumbers = pinned(new Vec<u32>());
  // StringHashMap clones to an owned `Box<[u8]>` key. Fine for a transient
  // dedup set.
  const seenFields = pinned(StringHashMap.default2<true, typeof OfBytes3>(OfBytes3));
  let flags: Flags = propertiesBorderInternalBitFlagsDefault();
  for (let i = 0; i < columns.length; i++) {
    const nameOrIndex = columns[i];
    // The verdict of an earlier pass, when the other columns may have had other names.
    const nameOrIndexAimed = aimed<ColumnIdentifier>(nameOrIndex);
    if (nameOrIndexAimed.kind === ColumnIdentifierKind.Duplicate) {
      const name = nameOrIndexAimed.value;
      aim<ColumnIdentifier>(nameOrIndex, columnIdentifierInit({ kind: CowKind.Owned, value: pinned(name.taken()) }));
    }
    const aimed2 = aimed<ColumnIdentifier>(nameOrIndex);
    switch (aimed2.kind) {
      case ColumnIdentifierKind.Name: {
        const name = aimed2.value;
        const foundExisting = resultUnwrapOrOom(seenFields.getOrPutTrue(name.bytes())).foundExisting;
        if (foundExisting) {
          aim<ColumnIdentifier>(nameOrIndex, { kind: ColumnIdentifierKind.Duplicate, value: pinned(name.taken()) });
          flags = (flags | FLAGS_HAS_DUPLICATE_COLUMNS) >>> 0;
        }
        flags = (flags | FLAGS_HAS_NAMED_COLUMNS) >>> 0;
        break;
      }
      case ColumnIdentifierKind.Index: {
        const index = getValueOfColumnIdentifier(aimed(nameOrIndex));
        if (seenNumbers.all().includes(index)) {
          aim<ColumnIdentifier>(nameOrIndex, { kind: ColumnIdentifierKind.Duplicate, value: pinned(Buf.of(itoa<u32>(index))) });
          flags = (flags | FLAGS_HAS_DUPLICATE_COLUMNS) >>> 0;
        } else {
          seenNumbers.push(index);
        }
        flags = (flags | FLAGS_HAS_INDEXED_COLUMNS) >>> 0;
        break;
      }
      case ColumnIdentifierKind.Duplicate:
        unreachable();
    }
  }
  return flags;
}

const FLAGS_HAS_DUPLICATE_COLUMNS: Flags = 1 << 2;
const FLAGS_HAS_INDEXED_COLUMNS: Flags = 1 << 0;
const FLAGS_HAS_NAMED_COLUMNS: Flags = 1 << 1;
