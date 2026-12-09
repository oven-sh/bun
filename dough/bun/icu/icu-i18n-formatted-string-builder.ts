// Made by tools/from-rust/bun.sh.
import { subarray } from "dough";
import { NOTHING, cut, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, repeated } from "../rust/buf.ts";
import { Vec, filled, isSameList, pinned } from "../rust/vec.ts";
import { saturatingAddUsize } from "../rust/formatting.ts";
import { saturatingMulUsize } from "../rust/rare.ts";
import { fillRows } from "../rust/grids.ts";
import { DEFAULT_CAPACITY } from "./constants.ts";
import { UNDEFINED_FIELD, U_INPUT_TOO_LONG_ERROR } from "./constants-3.ts";
import { FormattedStringBuilder, FormattedStringBuilderStorageKind } from "./records-4.ts";
import type { FormattedStringBuilderStorage } from "./records-4.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { fnsCopyAt_FormattedStringBuilderField, fnsCopyAt_U16 } from "./icu-common-slice-ext.ts";
import { checkedCopyWithin_FormattedStringBuilderField, checkedCopyWithin_U16 } from "./icu-common-memory.ts";

export function formattedStringBuilderStorageAsSlices(
  formattedStringBuilderStorage: FormattedStringBuilderStorage,
): [Lasting<u16[]>, Bytes] {
  if (formattedStringBuilderStorage.kind === FormattedStringBuilderStorageKind.Inline) {
    const chars2: Lasting<u16[]> = formattedStringBuilderStorage.first;
    const fields = formattedStringBuilderStorage.second;
    return [chars2, fields];
  }
  const chars2 = formattedStringBuilderStorage.first;
  const fields = formattedStringBuilderStorage.second;
  return [chars2.all(), fields.bytes()];
}

export function newFormattedStringBuilder(): FormattedStringBuilder {
  "use inline";
  const storage: FormattedStringBuilderStorage = {
    kind: FormattedStringBuilderStorageKind.Inline,
    first: filled<u16>(41, 0),
    second: repeated(UNDEFINED_FIELD, 40),
  } as FormattedStringBuilderStorage;
  return new FormattedStringBuilder(storage, 0 + Math.trunc(DEFAULT_CAPACITY / 2), 0, true);
}

export function formattedStringBuilderChars(formattedStringBuilder: Pinned<FormattedStringBuilder>): Lasting<u16[]> {
  const all: Lasting<u16[]> = formattedStringBuilderStorageAsSlices(formattedStringBuilder.storage)[0];
  const to = formattedStringBuilder.zero + formattedStringBuilder.length;
  let x: Lasting<u16[]>;
  if (formattedStringBuilder.zero <= to && to <= all.length) {
    const value: Lasting<u16[]> = subarray(all, formattedStringBuilder.zero, to);
    x = value;
  } else {
    x = [];
  }
  return x;
}

export function formattedStringBuilderFields(formattedStringBuilder: Pinned<FormattedStringBuilder>): Bytes {
  const all = formattedStringBuilderStorageAsSlices(formattedStringBuilder.storage)[1];
  const to = formattedStringBuilder.zero + formattedStringBuilder.length;
  let x: Bytes;
  if (formattedStringBuilder.zero <= to && to <= all.length) {
    const value: Bytes = cut(all, formattedStringBuilder.zero, to);
    x = value;
  } else {
    x = NOTHING;
  }
  return x;
}

/** Includes the unit after the text, which is a NUL after `new`, `clear` and `write_terminator`. */
export function formattedStringBuilderCharsWithNul(formattedStringBuilder: Pinned<FormattedStringBuilder>): Lasting<u16[]> {
  const all: Lasting<u16[]> = formattedStringBuilderStorageAsSlices(formattedStringBuilder.storage)[0];
  const to = formattedStringBuilder.zero + formattedStringBuilder.length + 1;
  let x: Lasting<u16[]>;
  if (formattedStringBuilder.zero <= to && to <= all.length) {
    const value: Lasting<u16[]> = subarray(all, formattedStringBuilder.zero, to);
    x = value;
  } else {
    x = [];
  }
  return x;
}

export function formattedStringBuilderClear(formattedStringBuilder: Pinned<FormattedStringBuilder>): void {
  "use inline";
  formattedStringBuilder.zero = 0 + Math.trunc(formattedStringBuilderStorageAsSlices(formattedStringBuilder.storage)[1].length / 2);
  formattedStringBuilder.length = 0;
  formattedStringBuilder.outcome = true as true | ThrownUErrorCode;
  formattedStringBuilderWriteNul(formattedStringBuilder);
}

/** All `insert*` methods return the number of code units inserted, which is 0 after a failure. */
export function formattedStringBuilderInsertCodePoint(
  formattedStringBuilder: Pinned<FormattedStringBuilder>,
  index: usize,
  codePoint: u32,
  field: u8,
): usize {
  "use inline";
  if (codePoint <= 0xffff) return formattedStringBuilderInsertUnit(formattedStringBuilder, index, codePoint & 0xffff, field);
  return formattedStringBuilderInsertUnits(
    formattedStringBuilder,
    index,
    [((codePoint >>> 10) + 55232) & 0xffff, (codePoint & 0x3ff) | 56320],
    field,
  );
}

export function formattedStringBuilderInsertCodePointRepeated(
  formattedStringBuilder: Pinned<FormattedStringBuilder>,
  index: usize,
  codePoint: u32,
  field: u8,
  times: usize,
): usize {
  const units = codePoint <= 0xffff ? 1 : 2;
  const x: [Lasting<u16[]>, Bytes] = formattedStringBuilderPrepareForInsert(
    formattedStringBuilder,
    index,
    saturatingMulUsize(units, times),
  );
  const chars2: Lasting<u16[]> = x[0];
  const fields: Bytes = x[1];
  if (units === 1) {
    chars2.fill(codePoint & 0xffff);
  } else {
    const length = chars2.length;
    const count = Math.trunc(length / 2);
    fillRows(subarray(chars2, 0, count * 2), [((codePoint >>> 10) + 55232) & 0xffff, (codePoint & 0x3ff) | 56320]);
  }
  fields.fill(field);
  return fields.length;
}

export function formattedStringBuilderInsert(
  formattedStringBuilder: Pinned<FormattedStringBuilder>,
  index: usize,
  text: Lasting<u16[]>,
  field: u8,
): usize {
  "use inline";
  if (text.length === 0) return 0;
  if (text.length === 1) {
    const unit = text[0];
    return formattedStringBuilderInsertUnit(formattedStringBuilder, index, unit, field);
  }
  return formattedStringBuilderInsertUnits(formattedStringBuilder, index, text, field);
}

export function formattedStringBuilderInsertUnit(
  formattedStringBuilder: Pinned<FormattedStringBuilder>,
  index: usize,
  unit: u16,
  field: u8,
): usize {
  const position: usize | null = formattedStringBuilderPrepareAtEnd(formattedStringBuilder, index, 1);
  if (position === null) return formattedStringBuilderInsertUnits(formattedStringBuilder, index, [unit], field);
  const x2 = formattedStringBuilder.storage;
  let x: [Lasting<u16[]>, Bytes];
  if (x2.kind === FormattedStringBuilderStorageKind.Inline) {
    const chars2: Lasting<u16[]> = x2.first;
    const fields = x2.second;
    x = [chars2, fields];
  } else {
    const chars2 = x2.first;
    const fields = x2.second;
    x = [chars2.all(), fields.bytes()];
  }
  const chars2: Lasting<u16[]> = x[0];
  const fields: Bytes = x[1];
  if (position < chars2.length) chars2[position] = unit;
  if (position < fields.length) fields[position] = field;
  return 1;
}

export function formattedStringBuilderInsertUnits(
  formattedStringBuilder: Pinned<FormattedStringBuilder>,
  index: usize,
  text: Lasting<u16[]>,
  field: u8,
): usize {
  const x: [Lasting<u16[]>, Bytes] = formattedStringBuilderPrepareForInsert(formattedStringBuilder, index, text.length);
  const chars2: Lasting<u16[]> = x[0];
  const fields: Bytes = x[1];
  let x2: Lasting<u16[]>;
  if (chars2.length <= text.length) {
    const value: Lasting<u16[]> = subarray(text, 0, chars2.length);
    x2 = value;
  } else {
    x2 = [];
  }
  fnsCopyAt_U16(chars2, 0, x2);
  fields.fill(field);
  return fields.length;
}

export function formattedStringBuilderInsertBuilder(
  formattedStringBuilder: Pinned<FormattedStringBuilder>,
  index: usize,
  other: Pinned<FormattedStringBuilder>,
): usize {
  "use inline";
  let result: true | ThrownUErrorCode;
  try {
    const result2 = formattedStringBuilder.outcome;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    const result3 = other.outcome;
    if (result3 instanceof ThrownUErrorCode) throw result3;
    result = result3;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  formattedStringBuilder.outcome = result;
  if (other.length === 0) return 0;
  return formattedStringBuilderInsertNonemptyBuilder(formattedStringBuilder, index, other);
}

export function formattedStringBuilderInsertNonemptyBuilder(
  formattedStringBuilder: Pinned<FormattedStringBuilder>,
  index: usize,
  other: Pinned<FormattedStringBuilder>,
): usize {
  "use noinline";
  const x: [Lasting<u16[]>, Bytes] = formattedStringBuilderPrepareForInsert(formattedStringBuilder, index, other.length);
  const chars2: Lasting<u16[]> = x[0];
  const fields: Bytes = x[1];
  const all: Lasting<u16[]> = formattedStringBuilderChars(other);
  let x2: Lasting<u16[]>;
  if (chars2.length <= all.length) {
    const value: Lasting<u16[]> = subarray(all, 0, chars2.length);
    x2 = value;
  } else {
    x2 = [];
  }
  fnsCopyAt_U16(chars2, 0, x2);
  const all2 = formattedStringBuilderFields(other);
  let x3: Bytes;
  if (fields.length <= all2.length) {
    const value: Bytes = cut(all2, 0, fields.length);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  fnsCopyAt_FormattedStringBuilderField(fields, 0, x3);
  return fields.length;
}

/** Writes a NUL after the text. After a failure the extra element of the storage has room for it. */
export function formattedStringBuilderWriteTerminator(formattedStringBuilder: Pinned<FormattedStringBuilder>): void {
  "use inline";
  const range = formattedStringBuilderOpenGap(formattedStringBuilder, formattedStringBuilder.length, 1);
  formattedStringBuilder.length -= Math.max(range[1] - range[0], 0);
  formattedStringBuilderWriteNul(formattedStringBuilder);
}

export function formattedStringBuilderWriteNul(formattedStringBuilder: Pinned<FormattedStringBuilder>): void {
  const x2 = formattedStringBuilder.storage;
  let x: [Lasting<u16[]>, Bytes];
  if (x2.kind === FormattedStringBuilderStorageKind.Inline) {
    const chars2: Lasting<u16[]> = x2.first;
    const fields = x2.second;
    x = [chars2, fields];
  } else {
    const chars2 = x2.first;
    const fields = x2.second;
    x = [chars2.all(), fields.bytes()];
  }
  const all: Lasting<u16[]> = x[0];
  const at = formattedStringBuilder.zero + formattedStringBuilder.length;
  if (at < all.length) all[at] = 0;
}

/** Opens a gap of `count` code units at `index` and returns it. The slices are empty after a failure. */
export function formattedStringBuilderPrepareForInsert(
  formattedStringBuilder: Pinned<FormattedStringBuilder>,
  index: usize,
  count: usize,
): [Lasting<u16[]>, Bytes] {
  const gap: [usize, usize] = formattedStringBuilderOpenGap(formattedStringBuilder, index, count);
  const x2 = formattedStringBuilder.storage;
  let x: [Lasting<u16[]>, Bytes];
  if (x2.kind === FormattedStringBuilderStorageKind.Inline) {
    const chars2: Lasting<u16[]> = x2.first;
    const fields = x2.second;
    x = [chars2, fields];
  } else {
    const chars2 = x2.first;
    const fields = x2.second;
    x = [chars2.all(), fields.bytes()];
  }
  const chars2: Lasting<u16[]> = x[0];
  const fields: Bytes = x[1];
  const from = gap[0];
  const to = gap[1];
  let x3: Lasting<u16[]>;
  if (from <= to && to <= chars2.length) {
    const value: Lasting<u16[]> = subarray(chars2, from, to);
    x3 = value;
  } else {
    x3 = [];
  }
  const from2 = gap[0];
  const to2 = gap[1];
  let x4: Bytes;
  if (from2 <= to2 && to2 <= fields.length) {
    const value: Bytes = cut(fields, from2, to2);
    x4 = value;
  } else {
    x4 = NOTHING;
  }
  return [x3, x4];
}

export function formattedStringBuilderOpenGap(
  formattedStringBuilder: Pinned<FormattedStringBuilder>,
  index: usize,
  count: usize,
): [usize, usize] {
  const start: usize | null = formattedStringBuilderPrepareAtEnd(formattedStringBuilder, index, count);
  if (start !== null) return [start, start + count];
  return formattedStringBuilderOpenGapByMoving(formattedStringBuilder, index, count);
}

export function formattedStringBuilderOpenGapByMoving(
  formattedStringBuilder: Pinned<FormattedStringBuilder>,
  index: usize,
  count: usize,
): [usize, usize] {
  "use cold";
  let result: true | ThrownUErrorCode;
  try {
    const result2 = formattedStringBuilder.outcome;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    formattedStringBuilderPrepareForInsertHelper(formattedStringBuilder, index, count);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  formattedStringBuilder.outcome = result;
  const start = formattedStringBuilder.zero + index;
  if (!(formattedStringBuilder.outcome instanceof ThrownUErrorCode)) return [start, start + count];
  return [0, 0];
}

/** Opens the gap if it is at either end and fits in the spare capacity. Returns its index in the storage. */
export function formattedStringBuilderPrepareAtEnd(
  formattedStringBuilder: Pinned<FormattedStringBuilder>,
  index: usize,
  count: usize,
): usize | null {
  "use inline";
  let result: true | null;
  try {
    const result2 = formattedStringBuilder.outcome;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  if (index === 0 && count <= formattedStringBuilder.zero) {
    formattedStringBuilder.zero -= count;
  } else if (
    index !== formattedStringBuilder.length ||
    count >
      formattedStringBuilderStorageAsSlices(formattedStringBuilder.storage)[1].length -
        formattedStringBuilder.zero -
        formattedStringBuilder.length
  ) {
    return null;
  }
  formattedStringBuilder.length += count;
  return formattedStringBuilder.zero + index;
}

export function formattedStringBuilderPrepareForInsertHelper(
  formattedStringBuilder: Pinned<FormattedStringBuilder>,
  index: usize,
  count: usize,
): void {
  const capacity = formattedStringBuilderStorageAsSlices(formattedStringBuilder.storage)[1].length;
  const head = Math.min(index, formattedStringBuilder.length);
  const zero = formattedStringBuilder.zero;
  const tail = formattedStringBuilder.length - head;
  const newLength = saturatingAddUsize(formattedStringBuilder.length, count);
  if (newLength > capacity) {
    if (newLength > 0x3fffffff) throw new ThrownUErrorCode(U_INPUT_TOO_LONG_ERROR);
    const newCapacity = newLength * 2;
    const all = pinned(new Vec<u16>());
    all.resize(newCapacity + 1, 0);
    const all2 = pinned(new Buf());
    all2.resize(newCapacity, UNDEFINED_FIELD);
    const newZero = 0 + Math.trunc(newLength / 2);
    const all3: Lasting<u16[]> = formattedStringBuilderChars(formattedStringBuilder);
    let x: Lasting<u16[]>;
    if (head <= all3.length) {
      const value: Lasting<u16[]> = subarray(all3, 0, head);
      x = value;
    } else {
      x = [];
    }
    fnsCopyAt_U16(all.all(), newZero, x);
    const x3 = newZero + head + count;
    const all4: Lasting<u16[]> = formattedStringBuilderChars(formattedStringBuilder);
    let x2: Lasting<u16[]>;
    if (head <= all4.length) {
      const value: Lasting<u16[]> = subarray(all4, head);
      x2 = value;
    } else {
      x2 = [];
    }
    fnsCopyAt_U16(all.all(), x3, x2);
    const all5 = formattedStringBuilderFields(formattedStringBuilder);
    let x4: Bytes;
    if (head <= all5.length) {
      const value: Bytes = cut(all5, 0, head);
      x4 = value;
    } else {
      x4 = NOTHING;
    }
    fnsCopyAt_FormattedStringBuilderField(all2.bytes(), newZero, x4);
    const x6 = newZero + head + count;
    const all6 = formattedStringBuilderFields(formattedStringBuilder);
    let x5: Bytes;
    if (head <= all6.length) {
      const value: Bytes = cut(all6, head);
      x5 = value;
    } else {
      x5 = NOTHING;
    }
    fnsCopyAt_FormattedStringBuilderField(all2.bytes(), x6, x5);
    formattedStringBuilder.storage = {
      kind: FormattedStringBuilderStorageKind.Heap,
      first: all,
      second: all2,
    } as FormattedStringBuilderStorage;
    formattedStringBuilder.zero = newZero;
  } else if (head <= tail && count <= zero) {
    formattedStringBuilder.zero = zero - count;
    const to = formattedStringBuilder.zero;
    const x2 = formattedStringBuilder.storage as FormattedStringBuilderStorage;
    let x: [Lasting<u16[]>, Bytes];
    if (x2.kind === FormattedStringBuilderStorageKind.Inline) {
      const chars2: Lasting<u16[]> = x2.first;
      const fields = x2.second;
      x = [chars2, fields];
    } else {
      const chars2 = x2.first;
      const fields = x2.second;
      x = [chars2.all(), fields.bytes()];
    }
    const chars2: Lasting<u16[]> = x[0];
    const fields: Bytes = x[1];
    const value: true | null = checkedCopyWithin_U16(chars2, [zero, zero + head], to);
    if (value !== null) {
    }
    const value2: true | null = checkedCopyWithin_FormattedStringBuilderField(fields, [zero, zero + head], to);
    if (value2 !== null) {
    }
  } else if (head > tail && count <= capacity - zero - formattedStringBuilder.length) {
    const from = zero + head;
    const to = zero + head + count;
    const x2 = formattedStringBuilder.storage as FormattedStringBuilderStorage;
    let x: [Lasting<u16[]>, Bytes];
    if (x2.kind === FormattedStringBuilderStorageKind.Inline) {
      const chars2: Lasting<u16[]> = x2.first;
      const fields = x2.second;
      x = [chars2, fields];
    } else {
      const chars2 = x2.first;
      const fields = x2.second;
      x = [chars2.all(), fields.bytes()];
    }
    const chars2: Lasting<u16[]> = x[0];
    const fields: Bytes = x[1];
    const value: true | null = checkedCopyWithin_U16(chars2, [from, from + tail], to);
    if (value !== null) {
    }
    const value2: true | null = checkedCopyWithin_FormattedStringBuilderField(fields, [from, from + tail], to);
    if (value2 !== null) {
    }
  } else {
    formattedStringBuilder.zero = 0 + Math.trunc((capacity - newLength) / 2);
    const to = formattedStringBuilder.zero;
    const count2 = formattedStringBuilder.length;
    const x2 = formattedStringBuilder.storage as FormattedStringBuilderStorage;
    let x: [Lasting<u16[]>, Bytes];
    if (x2.kind === FormattedStringBuilderStorageKind.Inline) {
      const chars2: Lasting<u16[]> = x2.first;
      const fields = x2.second;
      x = [chars2, fields];
    } else {
      const chars2 = x2.first;
      const fields = x2.second;
      x = [chars2.all(), fields.bytes()];
    }
    const chars2: Lasting<u16[]> = x[0];
    const fields: Bytes = x[1];
    const value: true | null = checkedCopyWithin_U16(chars2, [zero, zero + count2], to);
    if (value !== null) {
    }
    const value2: true | null = checkedCopyWithin_FormattedStringBuilderField(fields, [zero, zero + count2], to);
    if (value2 !== null) {
    }
    const from = formattedStringBuilder.zero + head;
    const to2 = formattedStringBuilder.zero + head + count;
    const x4 = formattedStringBuilder.storage as FormattedStringBuilderStorage;
    let x3: [Lasting<u16[]>, Bytes];
    if (x4.kind === FormattedStringBuilderStorageKind.Inline) {
      const chars3: Lasting<u16[]> = x4.first;
      const fields2 = x4.second;
      x3 = [chars3, fields2];
    } else {
      const chars3 = x4.first;
      const fields2 = x4.second;
      x3 = [chars3.all(), fields2.bytes()];
    }
    const chars3: Lasting<u16[]> = x3[0];
    const fields2: Bytes = x3[1];
    const value3: true | null = checkedCopyWithin_U16(chars3, [from, from + tail], to2);
    if (value3 !== null) {
    }
    const value4: true | null = checkedCopyWithin_FormattedStringBuilderField(fields2, [from, from + tail], to2);
    if (value4 !== null) {
    }
  }
  formattedStringBuilder.length = newLength;
}

export function formattedStringBuilderRemove(formattedStringBuilder: Pinned<FormattedStringBuilder>, start: usize, end: usize): void {
  if (formattedStringBuilder.outcome instanceof ThrownUErrorCode) return;
  const end2 = Math.min(end, formattedStringBuilder.length);
  const start2 = Math.min(start, end2);
  const from = formattedStringBuilder.zero + end2;
  const to = formattedStringBuilder.zero + start2;
  const count = formattedStringBuilder.length - end2;
  const x2 = formattedStringBuilder.storage;
  let x: [Lasting<u16[]>, Bytes];
  if (x2.kind === FormattedStringBuilderStorageKind.Inline) {
    const chars2: Lasting<u16[]> = x2.first;
    const fields = x2.second;
    x = [chars2, fields];
  } else {
    const chars2 = x2.first;
    const fields = x2.second;
    x = [chars2.all(), fields.bytes()];
  }
  const chars2: Lasting<u16[]> = x[0];
  const fields: Bytes = x[1];
  const value: true | null = checkedCopyWithin_U16(chars2, [from, from + count], to);
  if (value !== null) {
  }
  const value2: true | null = checkedCopyWithin_FormattedStringBuilderField(fields, [from, from + count], to);
  if (value2 !== null) {
  }
  formattedStringBuilder.length -= end2 - start2;
}

export function formattedStringBuilderContentEquals(
  formattedStringBuilder: Pinned<FormattedStringBuilder>,
  other: Pinned<FormattedStringBuilder>,
): boolean {
  "use inline";
  return (
    isSameList<u16>(formattedStringBuilderChars(formattedStringBuilder), formattedStringBuilderChars(other), (x, y) => x === y) &&
    isSame(formattedStringBuilderFields(formattedStringBuilder), formattedStringBuilderFields(other))
  );
}
