"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { caught } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import type { CoreString } from "../../../bun-core/string/index.ts";
import { cloneUtf8 } from "../../../model/core/string.ts";
import { ErrorKind, ThrownSqlErrorError } from "../../error.ts";
import {
  FIELD_TYPE_CODE,
  FIELD_TYPE_COLUMN,
  FIELD_TYPE_CONSTRAINT,
  FIELD_TYPE_DATATYPE,
  FIELD_TYPE_DETAIL,
  FIELD_TYPE_FILE,
  FIELD_TYPE_HINT,
  FIELD_TYPE_INTERNAL,
  FIELD_TYPE_INTERNAL_POSITION,
  FIELD_TYPE_LINE,
  FIELD_TYPE_MESSAGE,
  FIELD_TYPE_POSITION,
  FIELD_TYPE_ROUTINE,
  FIELD_TYPE_SCHEMA,
  FIELD_TYPE_SEVERITY,
  FIELD_TYPE_SEVERITY_NOT_LOCALIZED,
  FIELD_TYPE_TABLE,
  FIELD_TYPE_WHERE,
  type FieldType,
  fieldTypeFrom,
} from "./field-type.ts";
import { type NewReader, u8FromBeSlice, u8SIZE } from "./new-reader.ts";

export const enum FieldMessageKind {
  Severity,
  Code,
  Message,
  Detail,
  Hint,
  Position,
  InternalPosition,
  Internal,
  Where,
  Schema,
  Table,
  Column,
  Datatype,
  Constraint,
  File,
  Line,
  Routine,
}
export type FieldMessage =
  | { readonly kind: FieldMessageKind.Severity; readonly value: CoreString }
  | { readonly kind: FieldMessageKind.Code; readonly value: CoreString }
  | { readonly kind: FieldMessageKind.Message; readonly value: CoreString }
  | { readonly kind: FieldMessageKind.Detail; readonly value: CoreString }
  | { readonly kind: FieldMessageKind.Hint; readonly value: CoreString }
  | { readonly kind: FieldMessageKind.Position; readonly value: CoreString }
  | { readonly kind: FieldMessageKind.InternalPosition; readonly value: CoreString }
  | { readonly kind: FieldMessageKind.Internal; readonly value: CoreString }
  | { readonly kind: FieldMessageKind.Where; readonly value: CoreString }
  | { readonly kind: FieldMessageKind.Schema; readonly value: CoreString }
  | { readonly kind: FieldMessageKind.Table; readonly value: CoreString }
  | { readonly kind: FieldMessageKind.Column; readonly value: CoreString }
  | { readonly kind: FieldMessageKind.Datatype; readonly value: CoreString }
  | { readonly kind: FieldMessageKind.Constraint; readonly value: CoreString }
  | { readonly kind: FieldMessageKind.File; readonly value: CoreString }
  | { readonly kind: FieldMessageKind.Line; readonly value: CoreString }
  | { readonly kind: FieldMessageKind.Routine; readonly value: CoreString };

/** Every variant carries a single `bun.String` payload. */
export function fieldMessagePayload(self: FieldMessage): CoreString {
  switch (self.kind) {
    case FieldMessageKind.Severity:
      return self.value;
    case FieldMessageKind.Code:
      return self.value;
    case FieldMessageKind.Message:
      return self.value;
    case FieldMessageKind.Detail:
      return self.value;
    case FieldMessageKind.Hint:
      return self.value;
    case FieldMessageKind.Position:
      return self.value;
    case FieldMessageKind.InternalPosition:
      return self.value;
    case FieldMessageKind.Internal:
      return self.value;
    case FieldMessageKind.Where:
      return self.value;
    case FieldMessageKind.Schema:
      return self.value;
    case FieldMessageKind.Table:
      return self.value;
    case FieldMessageKind.Column:
      return self.value;
    case FieldMessageKind.Datatype:
      return self.value;
    case FieldMessageKind.Constraint:
      return self.value;
    case FieldMessageKind.File:
      return self.value;
    case FieldMessageKind.Line:
      return self.value;
    case FieldMessageKind.Routine:
      return self.value;
  }
}

export function fieldMessageDecodeList(reader: NewReader, remaining: usize): Vec<FieldMessage> {
  const messages = pinned(new Vec<FieldMessage>());
  while (remaining > 0) {
    const fieldInt = reader.int<u8, 1>(u8SIZE, u8FromBeSlice);
    remaining--;
    if (fieldInt === 0) break;
    const field = fieldTypeFrom(fieldInt);
    const [message, consumed] = reader.stringWithin(remaining);
    remaining -= consumed;
    const fieldMsg = caught(() => fieldMessageInit(field, message), ThrownSqlErrorError);
    if (!!(fieldMsg instanceof ThrownSqlErrorError)) continue;
    messages.push(fieldMsg);
  }
  return messages.moved();
}

function fieldMessageInit(tag: FieldType, message: Bytes): FieldMessage {
  if (tag === FIELD_TYPE_SEVERITY || tag === FIELD_TYPE_SEVERITY_NOT_LOCALIZED) {
    return { kind: FieldMessageKind.Severity, value: cloneUtf8(message) };
  }
  if (tag === FIELD_TYPE_CODE) return { kind: FieldMessageKind.Code, value: cloneUtf8(message) };
  if (tag === FIELD_TYPE_MESSAGE) return { kind: FieldMessageKind.Message, value: cloneUtf8(message) };
  if (tag === FIELD_TYPE_DETAIL) return { kind: FieldMessageKind.Detail, value: cloneUtf8(message) };
  if (tag === FIELD_TYPE_HINT) return { kind: FieldMessageKind.Hint, value: cloneUtf8(message) };
  if (tag === FIELD_TYPE_POSITION) return { kind: FieldMessageKind.Position, value: cloneUtf8(message) };
  if (tag === FIELD_TYPE_INTERNAL_POSITION) return { kind: FieldMessageKind.InternalPosition, value: cloneUtf8(message) };
  if (tag === FIELD_TYPE_INTERNAL) return { kind: FieldMessageKind.Internal, value: cloneUtf8(message) };
  if (tag === FIELD_TYPE_WHERE) return { kind: FieldMessageKind.Where, value: cloneUtf8(message) };
  if (tag === FIELD_TYPE_SCHEMA) return { kind: FieldMessageKind.Schema, value: cloneUtf8(message) };
  if (tag === FIELD_TYPE_TABLE) return { kind: FieldMessageKind.Table, value: cloneUtf8(message) };
  if (tag === FIELD_TYPE_COLUMN) return { kind: FieldMessageKind.Column, value: cloneUtf8(message) };
  if (tag === FIELD_TYPE_DATATYPE) return { kind: FieldMessageKind.Datatype, value: cloneUtf8(message) };
  if (tag === FIELD_TYPE_CONSTRAINT) return { kind: FieldMessageKind.Constraint, value: cloneUtf8(message) };
  if (tag === FIELD_TYPE_FILE) return { kind: FieldMessageKind.File, value: cloneUtf8(message) };
  if (tag === FIELD_TYPE_LINE) return { kind: FieldMessageKind.Line, value: cloneUtf8(message) };
  if (tag === FIELD_TYPE_ROUTINE) return { kind: FieldMessageKind.Routine, value: cloneUtf8(message) };
  throw new ThrownSqlErrorError({ kind: ErrorKind.UnknownFieldType });
}
