// Made by tools/from-rust/bun.sh.
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { PackedStrs1576, PackedStrs16166, PackedStrs2393915, PackedStrs33142 } from "./records-7.ts";
import { PackedStrs51772 } from "./records-8.ts";

export function packedStrsAt_1576(packedStrs: Pinned<PackedStrs1576>, index: usize): Bytes {
  let x: u16;
  if (index < 15) {
    const value = packedStrs.bounds[index];
    x = value;
  } else {
    x = 0;
  }
  const at = index + 1;
  let x2: u16;
  if (at < 15) {
    const value = packedStrs.bounds[at];
    x2 = value;
  } else {
    x2 = 0;
  }
  let x3: Bytes;
  if (x <= x2 && x2 <= 76) {
    const value: Bytes = cut(packedStrs.bytes, x, x2);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  return x3;
}

export function packedStrsAt_16166(packedStrs: Pinned<PackedStrs16166>, index: usize): Bytes {
  let x: u16;
  if (index < 16) {
    const value = packedStrs.bounds[index];
    x = value;
  } else {
    x = 0;
  }
  const at = index + 1;
  let x2: u16;
  if (at < 16) {
    const value = packedStrs.bounds[at];
    x2 = value;
  } else {
    x2 = 0;
  }
  let x3: Bytes;
  if (x <= x2 && x2 <= 166) {
    const value: Bytes = cut(packedStrs.bytes, x, x2);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  return x3;
}

export function packedStrsAt_2393915(packedStrs: Pinned<PackedStrs2393915>, index: usize): Bytes {
  let x: u16;
  if (index < 239) {
    const value = packedStrs.bounds[index];
    x = value;
  } else {
    x = 0;
  }
  const at = index + 1;
  let x2: u16;
  if (at < 239) {
    const value = packedStrs.bounds[at];
    x2 = value;
  } else {
    x2 = 0;
  }
  let x3: Bytes;
  if (x <= x2 && x2 <= 3915) {
    const value: Bytes = cut(packedStrs.bytes, x, x2);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  return x3;
}

export function packedStrsAt_33142(packedStrs: Pinned<PackedStrs33142>, index: usize): Bytes {
  let x: u16;
  if (index < 33) {
    const value = packedStrs.bounds[index];
    x = value;
  } else {
    x = 0;
  }
  const at = index + 1;
  let x2: u16;
  if (at < 33) {
    const value = packedStrs.bounds[at];
    x2 = value;
  } else {
    x2 = 0;
  }
  let x3: Bytes;
  if (x <= x2 && x2 <= 142) {
    const value: Bytes = cut(packedStrs.bytes, x, x2);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  return x3;
}

export function packedStrsAt_51772(packedStrs: Pinned<PackedStrs51772>, index: usize): Bytes {
  let x: u16;
  if (index < 51) {
    const value = packedStrs.bounds[index];
    x = value;
  } else {
    x = 0;
  }
  const at = index + 1;
  let x2: u16;
  if (at < 51) {
    const value = packedStrs.bounds[at];
    x2 = value;
  } else {
    x2 = 0;
  }
  let x3: Bytes;
  if (x <= x2 && x2 <= 772) {
    const value: Bytes = cut(packedStrs.bytes, x, x2);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  return x3;
}
