// Made by tools/from-rust/bun.sh.
import { Attribute } from "./records.ts";
import { FieldPositionIteratorHandler } from "./records-3.ts";
import { ThrownUErrorCode } from "./records-11.ts";

/** Reserves capacity for the fields of most numbers and dates. */
export function fieldPositionIteratorHandlerAddFirst(
  fieldPositionIteratorHandler: Pinned<FieldPositionIteratorHandler>,
  attribute: Attribute,
): void {
  "use noinline";
  let result: true | ThrownUErrorCode;
  try {
    fieldPositionIteratorHandler.attributes.reserve(8);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  fieldPositionIteratorHandler.attributes.push(attribute);
}

export function fieldPositionIteratorHandlerAddAttribute(
  fieldPositionIteratorHandler: Pinned<FieldPositionIteratorHandler>,
  id: i32,
  start: i32,
  limit: i32,
): void {
  if (start < limit) {
    const attribute = new Attribute(fieldPositionIteratorHandler.category, id, start, limit);
    if (fieldPositionIteratorHandler.attributes.length === 0) {
      fieldPositionIteratorHandlerAddFirst(fieldPositionIteratorHandler, attribute);
      return;
    }
    fieldPositionIteratorHandler.attributes.push(attribute);
    return;
  }
}
