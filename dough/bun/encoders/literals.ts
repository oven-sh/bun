// Made by tools/from-rust/bun.sh.
import { bytesOf } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";

export function BYTES_0_0_0_0_0_0_0_0_0_0_0_1_1_1_1_1(): Bytes {
  "use inline";
  return madeBYTES_0_0_0_0_0_0_0_0_0_0_0_1_1_1_1_1 ?? makeBYTES_0_0_0_0_0_0_0_0_0_0_0_1_1_1_1_1();
}

let madeBYTES_0_0_0_0_0_0_0_0_0_0_0_1_1_1_1_1: ForAll<Bytes | null> = null;
function makeBYTES_0_0_0_0_0_0_0_0_0_0_0_1_1_1_1_1(): Bytes {
  "use cold";
  return (madeBYTES_0_0_0_0_0_0_0_0_0_0_0_1_1_1_1_1 = bytesOf(
    "\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0001\u0001\u0001\u0001\u0001",
  ));
}
export function BYTES_0_1_2_2_3_3_3_3_4_4_4_4_4_4_4_4(): Bytes {
  "use inline";
  return madeBYTES_0_1_2_2_3_3_3_3_4_4_4_4_4_4_4_4 ?? makeBYTES_0_1_2_2_3_3_3_3_4_4_4_4_4_4_4_4();
}

let madeBYTES_0_1_2_2_3_3_3_3_4_4_4_4_4_4_4_4: ForAll<Bytes | null> = null;
function makeBYTES_0_1_2_2_3_3_3_3_4_4_4_4_4_4_4_4(): Bytes {
  "use cold";
  return (madeBYTES_0_1_2_2_3_3_3_3_4_4_4_4_4_4_4_4 = bytesOf(
    "\u0000\u0001\u0002\u0002\u0003\u0003\u0003\u0003\u0004\u0004\u0004\u0004\u0004\u0004\u0004\u0004",
  ));
}
