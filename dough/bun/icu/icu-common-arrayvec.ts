// Made by tools/from-rust/bun.sh.
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { ArrayVecFormattedvalImplSpan2, ArrayVecU8129, ArrayVecU816, ArrayVecU824, ArrayVecU831, ArrayVecU89 } from "./records.ts";
import { FormattedvalImplSpan } from "./records-4.ts";

export function arrayVecDefault_U824(): ArrayVecU824 {
  "use inline";
  return new ArrayVecU824(new Uint8Array(24), 0);
}

/** Returns false if the vector is full. */
export function arrayVecPush_FormattedvalImplSpan2(arrayVec: Pinned<ArrayVecFormattedvalImplSpan2>, unit: FormattedvalImplSpan): boolean {
  "use inline";
  const at = arrayVec.length;
  if (!(at < 2)) return false;
  arrayVec.units[at] = unit;
  arrayVec.length = (arrayVec.length + 1) & 255;
  return true;
}

/** Returns false if the vector is full. */
export function arrayVecPush_U816(arrayVec: Pinned<ArrayVecU816>, unit: u8): boolean {
  "use inline";
  const at = arrayVec.length;
  if (!(at < 16)) return false;
  arrayVec.units[at] = unit;
  arrayVec.length = (arrayVec.length + 1) & 255;
  return true;
}

export function arrayVecExtend_U8129(arrayVec: Pinned<ArrayVecU8129>, units: Bytes): void {
  let x: Bytes;
  if (arrayVec.length <= 129) {
    const value: Bytes = cut(arrayVec.units, arrayVec.length, 129);
    x = value;
  } else {
    x = NOTHING;
  }
  arrayVec.length = (arrayVec.length + (Math.min(x.length, units.length) & 255)) & 255;
  const count = Math.min(x.length, units.length);
  for (let i = 0; i < count; i++) {
    const unit = units[i];
    x[i] = unit;
  }
}

export function arrayVecExtend_U816(arrayVec: Pinned<ArrayVecU816>, units: Bytes): void {
  let x: Bytes;
  if (arrayVec.length <= 16) {
    const value: Bytes = cut(arrayVec.units, arrayVec.length, 16);
    x = value;
  } else {
    x = NOTHING;
  }
  arrayVec.length = (arrayVec.length + (Math.min(x.length, units.length) & 255)) & 255;
  const count = Math.min(x.length, units.length);
  for (let i = 0; i < count; i++) {
    const unit = units[i];
    x[i] = unit;
  }
}

export function arrayVecExtend_U824(arrayVec: Pinned<ArrayVecU824>, units: Bytes): void {
  let x: Bytes;
  if (arrayVec.length <= 24) {
    const value: Bytes = cut(arrayVec.units, arrayVec.length, 24);
    x = value;
  } else {
    x = NOTHING;
  }
  arrayVec.length = (arrayVec.length + (Math.min(x.length, units.length) & 255)) & 255;
  const count = Math.min(x.length, units.length);
  for (let i = 0; i < count; i++) {
    const unit = units[i];
    x[i] = unit;
  }
}

export function arrayVecExtend_U831(arrayVec: Pinned<ArrayVecU831>, units: Bytes): void {
  let x: Bytes;
  if (arrayVec.length <= 31) {
    const value: Bytes = cut(arrayVec.units, arrayVec.length, 31);
    x = value;
  } else {
    x = NOTHING;
  }
  arrayVec.length = (arrayVec.length + (Math.min(x.length, units.length) & 255)) & 255;
  const count = Math.min(x.length, units.length);
  for (let i = 0; i < count; i++) {
    const unit = units[i];
    x[i] = unit;
  }
}

export function arrayVecExtend_U89(arrayVec: Pinned<ArrayVecU89>, units: Bytes): void {
  let x: Bytes;
  if (arrayVec.length <= 9) {
    const value: Bytes = cut(arrayVec.units, arrayVec.length, 9);
    x = value;
  } else {
    x = NOTHING;
  }
  arrayVec.length = (arrayVec.length + (Math.min(x.length, units.length) & 255)) & 255;
  const count = Math.min(x.length, units.length);
  for (let i = 0; i < count; i++) {
    const unit = units[i];
    x[i] = unit;
  }
}
