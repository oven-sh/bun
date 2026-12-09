"use on demand";
import { Ptr } from "../../../../rust/pointers.ts";
import { CowKind } from "../../../model/alloc/borrow.ts";
import { AnyPostgresError, ThrownAnyPostgresError } from "../any-postgres-error.ts";
import type { NewReader } from "./new-reader.ts";
import { type Tag, tagFromOid } from "../types/tag.ts";
import { type ColumnIdentifier, columnIdentifierInit } from "../../shared/column-identifier.ts";

export class ToNameOrIndexOfFieldDescription extends Ptr<ColumnIdentifier> {
  constructor(private readonly it: Pinned<FieldDescription>) {
    super();
  }

  get(): ColumnIdentifier {
    return this.it.nameOrIndex;
  }

  set(x: ColumnIdentifier): void {
    this.it.nameOrIndex = x;
  }
}

export class FieldDescription implements Value {
  constructor(
    /**
     * JavaScriptCore treats numeric property names differently than string property names.
     * so we do the work to figure out if the property name is a number ahead of time.
     */
    public nameOrIndex: ColumnIdentifier,
    public tableOid: u32,
    /** Negative for a system column (`ctid`, `xmin`, ...). */
    readonly attributeNumber: i16,
    readonly typeOid: u32,
    readonly binary: boolean,
  ) {}

  typeTag(this: Pinned<FieldDescription>): Tag {
    return tagFromOid(this.typeOid);
  }

  static decodeInternal(reader: NewReader): Pinned<FieldDescription> {
    const name = reader.readZ();
    // Field name (null-terminated string)
    const fieldName = columnIdentifierInit({ kind: CowKind.Borrowed, value: name });
    // Table OID (4 bytes)
    // If the field can be identified as a column of a specific table, the object ID of the table; otherwise zero.
    const tableOid = reader.int4();
    // Column attribute number (2 bytes)
    // If the field can be identified as a column of a specific table, the attribute number of the column; otherwise zero.
    const attributeNumber = (reader.short() << 16) >> 16;
    // Data type OID (4 bytes)
    // The object ID of the field's data type. The type modifier (see pg_attribute.atttypmod). The meaning of the modifier is type-specific.
    const typeOid = reader.int4();
    // Data type size (2 bytes) The data type size (see pg_type.typlen). Note that negative values denote variable-width types.
    // Type modifier (4 bytes) The type modifier (see pg_attribute.atttypmod). The meaning of the modifier is type-specific.
    reader.skip(6);
    // Format code (2 bytes)
    // The format code being used for the field. Currently will be zero (text) or one (binary). In a RowDescription returned from the statement variant of Describe, the format code is not yet known and will always be zero.
    const short = reader.short();
    let binary: boolean;
    if (short === 0) binary = false;
    else if (short === 1) binary = true;
    else throw new ThrownAnyPostgresError(AnyPostgresError.UnknownFormatCode);
    return new FieldDescription(/* nameOrIndex */ fieldName, tableOid, attributeNumber, typeOid, binary);
  }
}
