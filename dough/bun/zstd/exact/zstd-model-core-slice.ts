// Made by tools/from-rust/bun.sh.
import { subarray } from "dough";
import { Ref } from "../../rust/core.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";

export function splitOff_SequenceRangeToUsize(cpu: D, all: Ref<Lasting<u32[]>>, range: [usize, usize]): Lasting<u32[]> | null {
  const to = Math.trunc(all.value.length / 3);
  const at = range[0];
  if (!(at <= to)) return null;
  const first: Lasting<u32[]> = subarray(all.value, 0, at * 3);
  const rest: Lasting<u32[]> = subarray(all.value, at * 3, to * 3);
  all.value = rest;
  return first;
}

export function splitOff_U8RangeToUsize(cpu: D, all: Ref<Bytes>, range: [usize, usize]): Bytes | null {
  const at = range[0];
  if (!(at <= all.value.length)) return null;
  const first = all.value.subarray(0, at);
  const rest = all.value.subarray(at);
  const first2 = first;
  const rest2 = rest;
  all.value = rest2;
  return first2;
}

export function splitOffMut_U32RangeToUsize(cpu: D, all: Ref<Lasting<u32[]>>, range: [usize, usize]): Lasting<u32[]> | null {
  const to = range[0];
  if (!(to <= all.value.length)) return null;
  const old: Lasting<u32[]> = all.value;
  all.value = [];
  const at = range[0];
  const first: Lasting<u32[]> = subarray(old, 0, at);
  const rest: Lasting<u32[]> = subarray(old, at);
  all.value = rest;
  return first;
}
