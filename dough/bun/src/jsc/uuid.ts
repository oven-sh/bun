"use on demand";
import { listed, zeros } from "../../rust/buf.ts";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { Formatter } from "../../rust/formatting.ts";
import { ch, latin1 } from "dough";
import { hexByteLower } from "../bun-core/fmt.ts";

const ENCODED_POS_TABLE: Bytes = listed([0, 2, 4, 6, 9, 11, 14, 16, 19, 21, 24, 26, 28, 30, 32, 34]);
const ENCODED_POS: Bytes = ENCODED_POS_TABLE;
const ENCODED_POS_AT_HAND: Inline<Bytes, 16> = ENCODED_POS.slice();

export function uuidInitWith(bytes: Bytes): Bytes {
  "use inline";
  const uuid = kept(bytes);
  uuid[6] = (uuid[6] & 15) | 64;
  uuid[8] = (uuid[8] & 63) | 128;
  return kept(uuid);
}

function uuidPrint(self: Bytes, buf: Bytes): void {
  printBytes(self, buf);
}

export function uuidFmt(self: Bytes, f: Formatter): true | null {
  "use inline";
  const buf = zeros(36);
  uuidPrint(self, buf);
  f.add(latin1(buf));
  return true;
}

function printBytes(bytes: Bytes, buf: Bytes): void {
  buf[8] = ch("-");
  buf[13] = ch("-");
  buf[18] = ch("-");
  buf[23] = ch("-");
  for (let j = 0; j < 16; j++) {
    const i = ENCODED_POS_AT_HAND[j];
    const [hi, lo]: Bytes = hexByteLower(bytes[j]);
    buf[i] = hi;
    buf[i + 1] = lo;
  }
}

// From src/jsc/uuid.rs:
// https://github.com/dmgk/zig-uuid
