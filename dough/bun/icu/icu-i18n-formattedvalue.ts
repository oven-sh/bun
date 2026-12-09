// Made by tools/from-rust/bun.sh.
import { ConstrainedFieldPosition } from "./records-2.ts";

export function constrainedFieldPositionDefault(): ConstrainedFieldPosition {
  "use inline";
  return new ConstrainedFieldPosition(0n, 0, 0, 0, 0, false);
}

export function constrainedFieldPositionSetToEnd(constrainedFieldPosition: Pinned<ConstrainedFieldPosition>, length: usize): void {
  "use inline";
  const next = Math.min(length, 0x7fffffff);
  constrainedFieldPosition.start = Math.min(length, 0x7fffffff);
  constrainedFieldPosition.limit = next;
}

export function constrainedFieldPositionSetState(
  constrainedFieldPosition: Pinned<ConstrainedFieldPosition>,
  category: i32,
  field: i32,
  start: i32,
  limit: i32,
): void {
  "use inline";
  constrainedFieldPosition.category = category;
  constrainedFieldPosition.field = field;
  constrainedFieldPosition.start = start;
  constrainedFieldPosition.limit = limit;
}
