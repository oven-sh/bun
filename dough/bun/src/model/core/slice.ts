"use on demand";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { subarray } from "dough";
import type { RawToken } from "../../lint/tokens/index.ts";
import type { Place } from "../../zip/archive.ts";

export function takeFirstMut_MutArchivePlace(all: Ref<Lasting<Pinned<Place>[]>>, count: usize): Lasting<Pinned<Place>[]> | null {
  if (count > all.value.length) return null;
  const old = all.value;
  all.value = [];
  const first = subarray(old, 0, count);
  const rest = subarray(old, count);
  all.value = rest;
  return first;
}

export function takeFirstMut(all: Ref<Bytes>, count: usize): Bytes | null {
  if (count > all.value.length) return null;
  const old = all.value;
  all.value = NOTHING;
  const first = old.subarray(0, count);
  const rest = old.subarray(count);
  all.value = rest;
  return first;
}

export function takeFirst(all: Ref<Bytes>, count: usize): Bytes | null {
  if (count > all.value.length) return null;
  const first = all.value.subarray(0, count);
  const rest = all.value.subarray(count);
  all.value = rest;
  return first;
}

export function splitLastChunk(all: Bytes): [Bytes, Bytes] | null {
  "use inline";
  const y = 4;
  if (all.length < y) return null;
  if (all.length < 4) return null;
  return [all.subarray(0, all.length - y), all.subarray(all.length - 4)];
}

export function splitOffLast(all: Ref<Lasting<RawToken[]>>): RawToken | null {
  if (all.value.length === 0) return null;
  const to = all.value.length - 1;
  const last = all.value[all.value.length - 1];
  const rest = subarray(all.value, 0, to);
  all.value = rest;
  return last;
}

export function splitOffFirst_RawToken(all: Ref<Lasting<RawToken[]>>): RawToken | null {
  "use inline";
  if (all.value.length === 0) return null;
  const first = all.value[0];
  const rest = subarray(all.value, 1);
  all.value = rest;
  return first;
}

export function splitOffFirst(all: Ref<Bytes>): u8 | null {
  "use inline";
  if (all.value.length === 0) return null;
  const rest = all.value.subarray(1);
  const first = all.value[0];
  all.value = rest;
  return first;
}
