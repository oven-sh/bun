// Made by tools/from-rust/bun.sh.
import { load16 } from "dough";
import { Ref } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { BYTES_VIEW_MIN_LINEAR_MATCH, BYTES_VIEW_VALUE_IS_FINAL, MAX_BRANCH_LINEAR_SUB_NODE_LENGTH } from "./constants.ts";
import { MIN_TWO_UNIT_VALUE_LEAD, THREE_UNIT_VALUE_LEAD, U8S_MIN_LINEAR_MATCH, U8S_VALUE_IS_FINAL } from "./constants-2.ts";
import { VALUE_IS_FINAL } from "./constants-3.ts";
import { StringTrieBytesViewU162 } from "./records-9.ts";
import { StringTrieU8s, UStringTrieResult } from "./records-10.ts";
import { DELTA_LEADS, VALUE_LEADS } from "./tables-3.ts";
import { bytestrieReadCompactInt, u8sSkipNodeValue } from "./icu-common-bytestrie.ts";
import { bytesViewReadDelta, bytesViewReadNodeValue, bytesViewSkipNodeValue, ucharstrieReadCompactInt } from "./icu-common-ucharstrie.ts";

export function trieUnitsValueAt_BytesViewU162(self: Bytes, pos: usize): i32 {
  const to = Math.trunc(self.length / 2);
  const lead = pos < to ? load16(self, pos * 2) : 0;
  if ((lead & BYTES_VIEW_VALUE_IS_FINAL) !== 0)
    return ucharstrieReadCompactInt(self, lead & ~VALUE_IS_FINAL, pos + 1, MIN_TWO_UNIT_VALUE_LEAD, THREE_UNIT_VALUE_LEAD)[0];
  return bytesViewReadNodeValue(self, lead, pos + 1)[0];
}

export function trieUnitsValueAt_U8s(self: Bytes, pos: usize): i32 {
  "use inline";
  const lead = pos < self.length ? self[pos] : 0;
  if ((lead & U8S_VALUE_IS_FINAL) !== 0) return bytestrieReadCompactInt(self, lead >> 1, pos + 1, VALUE_LEADS)[0];
  return bytestrieReadCompactInt(self, lead >> 1, pos + 1, VALUE_LEADS)[0];
}

export function trieUnitsReadBranchLength_BytesViewU162(self: Bytes, node: i32, pos: usize): [usize, usize] {
  "use inline";
  if (node === 0) {
    const to = Math.trunc(self.length / 2);
    return [usizeOfInt(pos < to ? load16(self, pos * 2) : 0) + 1, pos + 1];
  }
  return [usizeOfInt(node) + 1, pos];
}

export function trieUnitsReadBranchLength_U8s(self: Bytes, node: i32, pos: usize): [usize, usize] {
  "use inline";
  if (node === 0) return [usizeOfInt(pos < self.length ? self[pos] : 0) + 1, pos + 1];
  return [usizeOfInt(node) + 1, pos];
}

export function stringTrieResultAtNode_BytesViewU162(stringTrie: StringTrieBytesViewU162): UStringTrieResult {
  const to = Math.trunc(stringTrie.units.length / 2);
  const at = stringTrie.pos;
  const node = at < to ? load16(stringTrie.units, at * 2) : 0;
  if (node < 64) return UStringTrieResult.NoValue;
  if ((node & BYTES_VIEW_VALUE_IS_FINAL) !== 0) return UStringTrieResult.FinalValue;
  return UStringTrieResult.IntermediateValue;
}

export function stringTrieResultAtNode_U8s(stringTrie: StringTrieU8s): UStringTrieResult {
  "use inline";
  const at = stringTrie.pos;
  const node = at < stringTrie.units.length ? stringTrie.units[at] : 0;
  if (node < 32) return UStringTrieResult.NoValue;
  if ((node & U8S_VALUE_IS_FINAL) !== 0) return UStringTrieResult.FinalValue;
  return UStringTrieResult.IntermediateValue;
}

/** Returns `pos + delta`, or the end if that is out of bounds. Jumps backward if `delta` is negative. */
export function stringTrieJump_BytesViewU162(stringTrie: StringTrieBytesViewU162, given: [i32, usize]): usize {
  "use inline";
  const delta = given[0];
  const pos = given[1];
  return Math.min(pos + delta, Math.trunc(stringTrie.units.length / 2));
}

/** Returns `pos + delta`, or the end if that is out of bounds. Jumps backward if `delta` is negative. */
export function stringTrieJump_U8s(stringTrie: StringTrieU8s, given: [i32, usize]): usize {
  "use inline";
  const delta = given[0];
  const pos = given[1];
  return Math.min(pos + delta, stringTrie.units.length);
}

export function stringTrieNextImpl_BytesViewU162(stringTrie: Ref<StringTrieBytesViewU162>, unit: i32): UStringTrieResult {
  const to = Math.trunc(stringTrie.value.units.length / 2);
  const at = stringTrie.value.pos;
  const node = at < to ? load16(stringTrie.value.units, at * 2) : 0;
  const pos = stringTrie.value.pos + 1;
  let node2: i32 = node as i32;
  let pos2: usize = pos as usize;
  while (node2 >= 64) {
    if ((node2 & BYTES_VIEW_VALUE_IS_FINAL) !== 0) {
      stringTrie.value = stringTrie.value.withRemaining(null);
      return UStringTrieResult.NoMatch;
    }
    const x: [i32, usize] = bytesViewSkipNodeValue(stringTrie.value.units, node2, pos2);
    const lhs = x[0];
    const lhs2 = x[1];
    node2 = lhs;
    pos2 = lhs2;
  }
  if (node2 < BYTES_VIEW_MIN_LINEAR_MATCH) return stringTrieBranchNext_BytesViewU162(stringTrie, node2, pos2, unit);
  return stringTrieLinearMatchNext_BytesViewU162(stringTrie, pos2, ((((node2 - BYTES_VIEW_MIN_LINEAR_MATCH) | 0) + 1) | 0) & 255, unit);
}

export function stringTrieNextImpl_U8s(stringTrie: Ref<StringTrieU8s>, unit: i32): UStringTrieResult {
  const at = stringTrie.value.pos;
  const node = at < stringTrie.value.units.length ? stringTrie.value.units[at] : 0;
  const pos = stringTrie.value.pos + 1;
  let node2: i32 = node as i32;
  let pos2: usize = pos as usize;
  while (node2 >= 32) {
    if ((node2 & U8S_VALUE_IS_FINAL) !== 0) {
      stringTrie.value = stringTrie.value.withRemaining(null);
      return UStringTrieResult.NoMatch;
    }
    const x: [i32, usize] = u8sSkipNodeValue(stringTrie.value.units, node2, pos2);
    const lhs = x[0];
    const lhs2 = x[1];
    node2 = lhs;
    pos2 = lhs2;
  }
  if (node2 < U8S_MIN_LINEAR_MATCH) return stringTrieBranchNext_U8s(stringTrie, node2, pos2, unit);
  return stringTrieLinearMatchNext_U8s(stringTrie, pos2, ((((node2 - U8S_MIN_LINEAR_MATCH) | 0) + 1) | 0) & 255, unit);
}

/** Requires `remaining > 0`. */
export function stringTrieLinearMatchNext_BytesViewU162(
  stringTrie: Ref<StringTrieBytesViewU162>,
  pos: usize,
  remaining: u8,
  unit: i32,
): UStringTrieResult {
  const to = Math.trunc(stringTrie.value.units.length / 2);
  if (unit !== (pos < to ? load16(stringTrie.value.units, pos * 2) : 0)) {
    stringTrie.value = stringTrie.value.withRemaining(null);
    return UStringTrieResult.NoMatch;
  }
  stringTrie.value = stringTrie.value.withPos(pos + 1);
  stringTrie.value = stringTrie.value.withRemaining((remaining - 1) & 255);
  if (remaining === 1) return stringTrieResultAtNode_BytesViewU162(stringTrie.value);
  return UStringTrieResult.NoValue;
}

/** Requires `remaining > 0`. */
export function stringTrieLinearMatchNext_U8s(stringTrie: Ref<StringTrieU8s>, pos: usize, remaining: u8, unit: i32): UStringTrieResult {
  if (unit !== (pos < stringTrie.value.units.length ? stringTrie.value.units[pos] : 0)) {
    stringTrie.value = stringTrie.value.withRemaining(null);
    return UStringTrieResult.NoMatch;
  }
  stringTrie.value = stringTrie.value.withPos(pos + 1);
  stringTrie.value = stringTrie.value.withRemaining((remaining - 1) & 255);
  if (remaining === 1) return stringTrieResultAtNode_U8s(stringTrie.value);
  return UStringTrieResult.NoValue;
}

export function stringTrieBranchNext_BytesViewU162(
  stringTrie: Ref<StringTrieBytesViewU162>,
  node: i32,
  pos: usize,
  unit: i32,
): UStringTrieResult {
  const units: Bytes = stringTrie.value.units;
  const x: [usize, usize] = trieUnitsReadBranchLength_BytesViewU162(units, node, pos);
  let length: usize = x[0];
  let pos2: usize = x[1];
  while (length > MAX_BRANCH_LINEAR_SUB_NODE_LENGTH) {
    const to = Math.trunc(units.length / 2);
    const at = pos2;
    if (unit < (at < to ? load16(units, at * 2) : 0)) {
      length = 0 + Math.trunc(length / 2);
      pos2 = stringTrieJump_BytesViewU162(stringTrie.value, bytesViewReadDelta(units, pos2 + 1));
    } else {
      length -= 0 + Math.trunc(length / 2);
      pos2 = bytesViewReadDelta(units, pos2 + 1)[1];
    }
  }
  const end = Math.max(length, 2);
  for (let i = 1; i < end; i++) {
    const to = Math.trunc(units.length / 2);
    const at = pos2;
    if (unit === (at < to ? load16(units, at * 2) : 0)) {
      const to2 = Math.trunc(units.length / 2);
      const at6 = pos2 + 1;
      const lead = at6 < to2 ? load16(units, at6 * 2) : 0;
      if ((lead & BYTES_VIEW_VALUE_IS_FINAL) !== 0) {
        stringTrie.value = stringTrie.value.withPos(pos2 + 1);
        return UStringTrieResult.FinalValue;
      }
      stringTrie.value = stringTrie.value.withPos(
        stringTrieJump_BytesViewU162(
          stringTrie.value,
          ucharstrieReadCompactInt(units, lead & ~VALUE_IS_FINAL, pos2 + 2, MIN_TWO_UNIT_VALUE_LEAD, THREE_UNIT_VALUE_LEAD),
        ),
      );
      return stringTrieResultAtNode_BytesViewU162(stringTrie.value);
    }
    const to2 = Math.trunc(units.length / 2);
    const at6 = pos2 + 1;
    pos2 = ucharstrieReadCompactInt(
      units,
      (at6 < to2 ? load16(units, at6 * 2) : 0) & ~VALUE_IS_FINAL,
      pos2 + 2,
      MIN_TWO_UNIT_VALUE_LEAD,
      THREE_UNIT_VALUE_LEAD,
    )[1];
  }
  return stringTrieLinearMatchNext_BytesViewU162(stringTrie, pos2, 1, unit);
}

export function stringTrieBranchNext_U8s(stringTrie: Ref<StringTrieU8s>, node: i32, pos: usize, unit: i32): UStringTrieResult {
  const units = stringTrie.value.units;
  const x: [usize, usize] = trieUnitsReadBranchLength_U8s(units, node, pos);
  let length: usize = x[0];
  let pos2: usize = x[1];
  while (length > MAX_BRANCH_LINEAR_SUB_NODE_LENGTH) {
    const at = pos2;
    if (unit < (at < units.length ? units[at] : 0)) {
      length = 0 + Math.trunc(length / 2);
      const leadPos = pos2 + 1;
      pos2 = stringTrieJump_U8s(
        stringTrie.value,
        bytestrieReadCompactInt(units, leadPos < units.length ? units[leadPos] : 0, leadPos + 1, DELTA_LEADS),
      );
    } else {
      length -= 0 + Math.trunc(length / 2);
      const leadPos = pos2 + 1;
      pos2 = bytestrieReadCompactInt(units, leadPos < units.length ? units[leadPos] : 0, leadPos + 1, DELTA_LEADS)[1];
    }
  }
  const end = Math.max(length, 2);
  for (let i = 1; i < end; i++) {
    const at = pos2;
    if (unit === (at < units.length ? units[at] : 0)) {
      const at6 = pos2 + 1;
      const lead = at6 < units.length ? units[at6] : 0;
      if ((lead & U8S_VALUE_IS_FINAL) !== 0) {
        stringTrie.value = stringTrie.value.withPos(pos2 + 1);
        return UStringTrieResult.FinalValue;
      }
      const next = stringTrieJump_U8s(stringTrie.value, bytestrieReadCompactInt(units, lead >> 1, pos2 + 2, VALUE_LEADS));
      stringTrie.value = stringTrie.value.withPos(next);
      return stringTrieResultAtNode_U8s(stringTrie.value);
    }
    const at6 = pos2 + 1;
    pos2 = bytestrieReadCompactInt(units, (at6 < units.length ? units[at6] : 0) >> 1, pos2 + 2, VALUE_LEADS)[1];
  }
  return stringTrieLinearMatchNext_U8s(stringTrie, pos2, 1, unit);
}
