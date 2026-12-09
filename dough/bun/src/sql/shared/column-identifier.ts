"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isAsciiDigit } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { toStrLossy } from "../../model/bstr/ext-slice.ts";
import { JSC__parseIndex } from "../../model/sql/shared/column-identifier/init.ts";

export function getValueOfColumnIdentifier(columnIdentifier: ColumnIdentifier): u32 {
  switch (columnIdentifier.kind) {
    case ColumnIdentifierKind.Index:
      return columnIdentifier.value;
    default:
      unreachable();
  }
}

export const enum ColumnIdentifierKind {
  Name,
  Index,
  /** A later column has this name too, so a row object leaves this one out. */
  Duplicate,
}
export type ColumnIdentifier =
  | { readonly kind: ColumnIdentifierKind.Name; readonly value: Pinned<Buf> }
  | { readonly kind: ColumnIdentifierKind.Index; readonly value: u32 }
  | { readonly kind: ColumnIdentifierKind.Duplicate; readonly value: Pinned<Buf> };

export function columnIdentifierInit(bytes: Cow<Bytes, Pinned<Buf>>): ColumnIdentifier {
  const x = cowDeref_U8s(bytes).length;
  switch (x) {
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
    case 9:
    case 10:
      if (isAsciiDigit(cowDeref_U8s(bytes)[0])) {
        const index = JSC__parseIndex(cowDeref_U8s(bytes), cowDeref_U8s(bytes).length);
        if (index !== NOT_AN_INDEX) return { kind: ColumnIdentifierKind.Index, value: index };
        break;
      }
      break;
  }
  const strLossy = toStrLossy(cowDeref_U8s(bytes));
  let buf: Pinned<Buf>;
  if (strLossy.kind === CowKind.Owned) {
    const replaced = strLossy.value;
    buf = Buf.ofText(replaced);
  } else {
    const bytesBuf: Pinned<Buf> = bytes.kind === CowKind.Borrowed ? Buf.of(bytes.value) : bytes.value;
    buf = bytesBuf;
  }
  return { kind: ColumnIdentifierKind.Name, value: buf };
}

const NOT_AN_INDEX: u32 = 0xffffffff;
