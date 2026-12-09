// Made by tools/from-rust/bun.sh.
import { load16 } from "dough";
import { Ref } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import {
  MIN_TWO_UNIT_DELTA_LEAD,
  MIN_TWO_UNIT_NODE_VALUE_LEAD,
  NODE_TYPE_BITS,
  THREE_UNIT_DELTA_LEAD,
  THREE_UNIT_NODE_VALUE_LEAD,
} from "./constants-2.ts";
import { StringTrieBytesViewU162 } from "./records-9.ts";
import { UStringTrieResult } from "./records-10.ts";
import { stringTrieLinearMatchNext_BytesViewU162, stringTrieNextImpl_BytesViewU162 } from "./icu-common-ustringtrie.ts";

/** `two` and `three` are the minimum lead units of integers of two and three units. */
export function ucharstrieReadCompactInt(units: Bytes, lead: i32, pos: usize, two: i32, three: i32): [i32, usize] {
  if (lead < two) return [lead, pos];
  if (lead < three) {
    const to = Math.trunc(units.length / 2);
    return [(((lead - two) | 0) << 16) | (pos < to ? load16(units, pos * 2) : 0), pos + 1];
  }
  const to = Math.trunc(units.length / 2);
  const to2 = Math.trunc(units.length / 2);
  const at = pos + 1;
  return [((pos < to ? load16(units, pos * 2) : 0) << 16) | (at < to2 ? load16(units, at * 2) : 0), pos + 2];
}

export function bytesViewReadNodeValue(bytesView: Bytes, lead: i32, pos: usize): [i32, usize] {
  "use inline";
  const valueBits = (lead2: i32): i32 => ((lead2 >> NODE_TYPE_BITS) - 1) | 0;
  const two = valueBits(MIN_TWO_UNIT_NODE_VALUE_LEAD);
  const three = valueBits(THREE_UNIT_NODE_VALUE_LEAD);
  return ucharstrieReadCompactInt(bytesView, valueBits(lead), pos, two, three);
}

export function bytesViewReadDelta(bytesView: Bytes, leadPos: usize): [i32, usize] {
  "use inline";
  const to = Math.trunc(bytesView.length / 2);
  return ucharstrieReadCompactInt(
    bytesView,
    leadPos < to ? load16(bytesView, leadPos * 2) : 0,
    leadPos + 1,
    MIN_TWO_UNIT_DELTA_LEAD,
    THREE_UNIT_DELTA_LEAD,
  );
}

export function bytesViewSkipNodeValue(bytesView: Bytes, lead: i32, pos: usize): [i32, usize] {
  "use inline";
  return [lead & ((1 << NODE_TYPE_BITS) - 1), bytesViewReadNodeValue(bytesView, lead, pos)[1]];
}

export function stringTrieNextForCodePoint(stringTrie: Ref<StringTrieBytesViewU162>, c: u32): UStringTrieResult {
  if (c <= 0xffff) {
    const unit = c | 0;
    const remaining = stringTrie.value.remaining;
    return remaining === null
      ? UStringTrieResult.NoMatch
      : remaining !== null && remaining === 0
        ? stringTrieNextImpl_BytesViewU162(stringTrie, unit)
        : stringTrieLinearMatchNext_BytesViewU162(stringTrie, stringTrie.value.pos, remaining, unit);
  }
  const unit = ((c >>> 10) + 55232) & 0xffff;
  const remaining = stringTrie.value.remaining;
  remaining === null
    ? UStringTrieResult.NoMatch
    : remaining !== null && remaining === 0
      ? stringTrieNextImpl_BytesViewU162(stringTrie, unit)
      : stringTrieLinearMatchNext_BytesViewU162(stringTrie, stringTrie.value.pos, remaining, unit);
  const unit2 = (c & 0x3ff) | 56320;
  const remaining2 = stringTrie.value.remaining;
  return remaining2 === null
    ? UStringTrieResult.NoMatch
    : remaining2 !== null && remaining2 === 0
      ? stringTrieNextImpl_BytesViewU162(stringTrie, unit2)
      : stringTrieLinearMatchNext_BytesViewU162(stringTrie, stringTrie.value.pos, remaining2, unit2);
}
