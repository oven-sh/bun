"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { checkedAddUsize, usizeOf } from "../../../../rust/integers.ts";
import { Ptr } from "../../../../rust/pointers.ts";
import { u16FromNeSlice, u16SIZE, u32FromNeSlice, u32SIZE, u8FromNeSlice, u8SIZE } from "../../../bun-core/util.ts";
import { charNe, columnFlagsNe } from "../../../common/answers.ts";
import { CowKind } from "../../../model/alloc/borrow.ts";
import { FieldType, fieldTypeFromRaw, fieldTypeNe } from "../my-sqltypes.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError } from "./any-my-sqlerror.ts";
import { decodeLengthInt } from "./encode-int.ts";
import { packetReaderEncodeLenString, packetReaderEncodedLenInt, packetReaderInt, packetReaderSkip } from "./packet-reader.ts";
import { type ColumnIdentifier, ColumnIdentifierKind, columnIdentifierInit } from "../../shared/column-identifier.ts";
import type { StackReader } from "../../shared/stack-reader.ts";

export class ToNameOrIndexOfColumnDefinition41 extends Ptr<ColumnIdentifier> {
  constructor(private readonly it: Pinned<ColumnDefinition41>) {
    super();
  }

  get(): ColumnIdentifier {
    return this.it.nameOrIndex;
  }

  set(x: ColumnIdentifier): void {
    this.it.nameOrIndex = x;
  }
}

export class ColumnDefinition41 implements Value {
  constructor(
    /** A copy: it is read after the packet is gone. */
    readonly table: Inline<Pinned<Buf>>,
    /** A copy of the name on the wire, which `nameOrIndex` is made from. */
    public name: Pinned<Buf> | null,
    public characterSet: u16,
    public columnLength: u32,
    public columnType: FieldType,
    public flags: ColumnFlags,
    public decimals: u8,
    public nameOrIndex: ColumnIdentifier,
  ) {}

  static default(): Pinned<ColumnDefinition41> {
    "use inline";
    return new ColumnDefinition41(
      /* table */ new Buf(),
      /* name */ null,
      /* characterSet */ 0,
      /* columnLength */ 0,
      /* columnType */ FieldType.MYSQL_TYPE_NULL,
      /* flags */ 0,
      /* decimals */ 0,
      { kind: ColumnIdentifierKind.Name, value: new Buf() },
    );
  }

  /** The next definition counts as `Changed.Name`. */
  forgetName(this: Pinned<ColumnDefinition41>): void {
    this.name = null;
  }

  decode(this: Pinned<ColumnDefinition41>, reader: Ref<StackReader>, extendedTypeInfo: boolean): Changed {
    // Length encoded strings
    packetReaderEncodeLenString(reader.value);
    packetReaderEncodeLenString(reader.value);
    const table = packetReaderEncodeLenString(reader.value);
    let describedDifferently = !isSame(this.table.bytes(), table);
    if (describedDifferently) this.table.become(Buf.of(table));
    packetReaderEncodeLenString(reader.value);
    const name = packetReaderEncodeLenString(reader.value);
    packetReaderEncodeLenString(reader.value);
    // With MARIADB_CLIENT_EXTENDED_TYPE_INFO negotiated, a lenenc blob of
    // extended metadata sits between org_name and the fixed-length
    // fields: https://mariadb.com/kb/en/result-set-packets/
    let jsonFormat: boolean = false;
    if (extendedTypeInfo) {
      const extended = packetReaderEncodeLenString(reader.value);
      jsonFormat = extendedMetadataIsJson(extended);
    }
    // length of the fixed-length fields
    packetReaderEncodedLenInt(reader.value);
    this.characterSet = packetReaderInt<u16, 2>(reader.value, u16SIZE, u16FromNeSlice);
    const ref = new Ref<u32>(this.columnLength);
    const result = replace<u32>(ref, packetReaderInt<u32, 4>(reader.value, u32SIZE, u32FromNeSlice), charNe);
    this.columnLength = ref.value;
    describedDifferently ||= result;
    // `FieldType` is an exhaustive `#[repr(u8)]` enum, so an unknown wire byte
    // fails the whole query with `UnsupportedColumnType` rather than being
    // carried through and served as a raw/string cell. Resolves once
    // `FieldType` becomes a non-exhaustive newtype-over-u8 (see MySQLTypes.rs).
    const typeByte = packetReaderInt<u8, 1>(reader.value, u8SIZE, u8FromNeSlice);
    const raw = fieldTypeFromRaw(typeByte);
    if (raw === null) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.UnsupportedColumnType);
    let columnType = raw;
    // MariaDB has no MYSQL_TYPE_JSON: JSON columns and JSON function
    // results arrive as TEXT/BLOB marked format=json, so remap them onto
    // the MySQL JSON decode path. Only types whose wire values are
    // length-encoded strings (the shape MYSQL_TYPE_JSON decodes) remap,
    // keeping the row reader aligned.
    let holds = jsonFormat;
    if (holds) {
      switch (columnType) {
        case FieldType.MYSQL_TYPE_BLOB:
        case FieldType.MYSQL_TYPE_TINY_BLOB:
        case FieldType.MYSQL_TYPE_MEDIUM_BLOB:
        case FieldType.MYSQL_TYPE_LONG_BLOB:
        case FieldType.MYSQL_TYPE_STRING:
        case FieldType.MYSQL_TYPE_VAR_STRING:
        case FieldType.MYSQL_TYPE_VARCHAR:
          holds = true;
          break;
        default:
          holds = false;
      }
    }
    if (holds) columnType = FieldType.MYSQL_TYPE_JSON as FieldType;
    const ref2 = new Ref<FieldType>(this.columnType);
    const replace2 = replace(ref2, columnType, fieldTypeNe);
    this.columnType = ref2.value;
    describedDifferently ||= replace2;
    const ref3 = new Ref<u16>(this.flags);
    const replace3 = replace(ref3, columnFlagsFromInt(packetReaderInt<u16, 2>(reader.value, u16SIZE, u16FromNeSlice)), columnFlagsNe);
    this.flags = ref3.value;
    describedDifferently ||= replace3;
    this.decimals = packetReaderInt<u8, 1>(reader.value, u8SIZE, u8FromNeSlice);
    // The server re-sends column definitions on every COM_STMT_EXECUTE, so a
    // reused prepared statement re-decodes into the same slot once per query.
    const name2 = this.name;
    const renamed = !(name2 !== null && isSame(name2.bytes(), name));
    if (renamed) {
      this.name = Buf.of(name);
      this.nameOrIndex = columnIdentifierInit({ kind: CowKind.Borrowed, value: name });
    }
    // https://mariadb.com/kb/en/result-set-packets/#column-definition-packet
    // According to mariadb, there seem to be extra 2 bytes at the end that is not being used
    packetReaderSkip<i32>(reader.value, 2);
    return renamed ? Changed.Name : describedDifferently ? Changed.Description : Changed.Nothing;
  }
}

export type ColumnFlags = u16;

function columnFlagsFromInt(flags: u16): ColumnFlags {
  return flags;
}

/**
 * Chunk kind in MariaDB's extended column metadata: 0 carries a type name
 * ("uuid", "inet4", ...), 1 carries a storage format name ("json").
 */
const EXTENDED_METADATA_FORMAT: u8 = 1;

/**
 * Walks a MariaDB extended-metadata blob ((int<1> kind, string<lenenc> value)
 * pairs) and reports whether it marks the column as format=json. Other kinds
 * and values ("uuid", "inet4", ...) keep their string decoding; skip them.
 */
function extendedMetadataIsJson(bytes: Bytes): boolean {
  let isJson: boolean = false;
  while (bytes.length > 0) {
    const kind = bytes[0];
    const rest = bytes.subarray(1);
    const decoded = decodeLengthInt(rest);
    if (decoded === null) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidEncodedInteger);
    const len = usizeOf(decoded.value);
    const valueEnd = checkedAddUsize(decoded.bytesRead, len);
    if (!(valueEnd !== null && valueEnd <= rest.length)) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidEncodedLength);
    if (kind === EXTENDED_METADATA_FORMAT && isText(rest.subarray(decoded.bytesRead, valueEnd), "json")) isJson = true;
    bytes = rest.subarray(valueEnd);
  }
  return isJson;
}

export const enum Changed {
  Nothing,
  /** Table, type, length or flags. MariaDB derives the last three from each execution's values. */
  Description,
  Name,
}

function replace<T>(slot: Ref<T>, value: T, ne: (self: T, other: T) => boolean): boolean {
  "use inline";
  const changed = ne(slot.value, value);
  slot.value = value;
  return changed;
}

export const COLUMN_FLAGS_BINARY: ColumnFlags = 1 << 7;
export const COLUMN_FLAGS_UNSIGNED: ColumnFlags = 1 << 5;
