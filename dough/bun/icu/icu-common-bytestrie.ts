// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import { VALUE_LEADS } from "./tables-3.ts";

export function bytestrieReadCompactInt(bytes: Bytes, lead: i32, pos: usize, given: [i32, i32, i32, i32]): [i32, usize] {
  const one = given[0];
  const two = given[1];
  const three = given[2];
  const four = given[3];
  const byte = (i: usize): i32 => {
    const at = pos + i;
    return at < bytes.length ? bytes[at] : 0;
  };
  if (lead < two) return [(lead - one) | 0, pos];
  if (lead < three) return [(((lead - two) | 0) << 8) | byte(0), pos + 1];
  if (lead < four) return [(((lead - three) | 0) << 16) | (byte(0) << 8) | byte(1), pos + 2];
  if (lead === four) return [(byte(0) << 16) | (byte(1) << 8) | byte(2), pos + 3];
  return [(byte(0) << 24) | (byte(1) << 16) | (byte(2) << 8) | byte(3), pos + 4];
}

export function u8sSkipNodeValue(self: Bytes, lead: i32, pos: usize): [i32, usize] {
  "use inline";
  const pos2 = bytestrieReadCompactInt(self, lead >> 1, pos, VALUE_LEADS)[1];
  return [pos2 < self.length ? self[pos2] : 0, pos2 + 1];
}
