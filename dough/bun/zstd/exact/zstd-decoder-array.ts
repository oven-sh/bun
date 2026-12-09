// Made by tools/from-rust/bun.sh.
import { subarray, u64 } from "dough";
import { Ref } from "../../rust/core.ts";
import { at2, at3, at4 } from "../../rust/lists.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { isPowerOfTwo } from "../../rust/integers.ts";
import { Alphabet, EntropyHuffmanTable, FormatEncoding } from "./records.ts";
import { Leaf, Reuse, Row, Shape, Strategy } from "./records-2.ts";
import { TableSet, Transform } from "./records-3.ts";

export function inRange_1(cpu: D, index: usize): usize {
  "use inline";
  if (isPowerOfTwo(1)) return index % 1;
  if (index < 1) return index;
  return 0;
}

export function inRange_128(cpu: D, index: usize): usize {
  "use inline";
  if (isPowerOfTwo(128)) return index % 128;
  if (index < 128) return index;
  return 127;
}

export function inRange_16(cpu: D, index: usize): usize {
  "use inline";
  if (isPowerOfTwo(16)) return index % 16;
  if (index < 16) return index;
  return 15;
}

export function inRange_2(cpu: D, index: usize): usize {
  "use inline";
  if (isPowerOfTwo(2)) return index % 2;
  if (index < 2) return index;
  return 1;
}

export function inRange_2048(cpu: D, index: usize): usize {
  "use inline";
  if (isPowerOfTwo(0x800)) return index % 0x800;
  if (index < 0x800) return index;
  return 0x7ff;
}

export function inRange_23(cpu: D, index: usize): usize {
  "use inline";
  if (isPowerOfTwo(23)) return index % 23;
  if (index < 23) return index;
  return 22;
}

export function inRange_256(cpu: D, index: usize): usize {
  "use inline";
  if (isPowerOfTwo(0x100)) return index % 0x100;
  if (index < 0x100) return index;
  return 255;
}

export function inRange_257(cpu: D, index: usize): usize {
  "use inline";
  if (isPowerOfTwo(0x101)) return index % 0x101;
  if (index < 0x101) return index;
  return 0x100;
}

export function inRange_272(cpu: D, index: usize): usize {
  "use inline";
  if (isPowerOfTwo(0x110)) return index % 0x110;
  if (index < 0x110) return index;
  return 271;
}

export function inRange_3(cpu: D, index: usize): usize {
  "use inline";
  if (isPowerOfTwo(3)) return index % 3;
  if (index < 3) return index;
  return 2;
}

export function inRange_36(cpu: D, index: usize): usize {
  "use inline";
  if (isPowerOfTwo(36)) return index % 36;
  if (index < 36) return index;
  return 35;
}

export function inRange_4(cpu: D, index: usize): usize {
  "use inline";
  if (isPowerOfTwo(4)) return index % 4;
  if (index < 4) return index;
  return 3;
}

export function inRange_512(cpu: D, index: usize): usize {
  "use inline";
  if (isPowerOfTwo(0x200)) return index % 0x200;
  if (index < 0x200) return index;
  return 0x1ff;
}

export function inRange_53(cpu: D, index: usize): usize {
  "use inline";
  if (isPowerOfTwo(53)) return index % 53;
  if (index < 53) return index;
  return 52;
}

export function inRange_64(cpu: D, index: usize): usize {
  "use inline";
  if (isPowerOfTwo(64)) return index % 64;
  if (index < 64) return index;
  return 63;
}

export function inRange_8(cpu: D, index: usize): usize {
  "use inline";
  if (isPowerOfTwo(8)) return index % 8;
  if (index < 8) return index;
  return 7;
}

export function fnsN1At_Alphabet3(cpu: D, self: [Pinned<Alphabet>, Pinned<Alphabet>, Pinned<Alphabet>], index: usize): Pinned<Alphabet> {
  "use inline";
  return at3(self, inRange_3(cpu, index));
}

export function fnsN1At_FormatEncoding3(cpu: D, self: [FormatEncoding, FormatEncoding, FormatEncoding], index: usize): FormatEncoding {
  "use inline";
  return at3(self, inRange_3(cpu, index));
}

export function fnsN1At_I1664(cpu: D, self: Lasting<i16[]>, index: usize): i16 {
  "use inline";
  return self[inRange_64(cpu, index)];
}

export function fnsN1At_Leaf257(cpu: D, self: Lasting<Leaf[]>, index: usize): Leaf {
  "use inline";
  return self[inRange_257(cpu, index)];
}

export function fnsN1At_Reuse3(cpu: D, self: [Reuse, Reuse, Reuse], index: usize): Reuse {
  "use inline";
  return at3(self, inRange_3(cpu, index));
}

export function fnsN1At_Row128(cpu: D, self: Lasting<Pinned<Row>[]>, index: usize): Pinned<Row> {
  "use inline";
  return self[inRange_128(cpu, index)];
}

export function fnsN1At_Row64(cpu: D, self: Lasting<Pinned<Row>[]>, index: usize): Pinned<Row> {
  "use inline";
  return self[inRange_64(cpu, index)];
}

export function fnsN1At_Rows1282(cpu: D, self: [Lasting<Pinned<Row>[]>, Lasting<Pinned<Row>[]>], index: usize): Lasting<Pinned<Row>[]> {
  "use inline";
  return at2(self, inRange_2(cpu, index));
}

export function fnsN1At_Shape3(cpu: D, self: [Shape, Shape, Shape], index: usize): Shape {
  "use inline";
  return at3(self, inRange_3(cpu, index));
}

export function fnsN1At_Transform16(cpu: D, self: Lasting<Transform[]>, index: usize): Transform {
  "use inline";
  return self[inRange_16(cpu, index)];
}

export function fnsN1At_Transform256(cpu: D, self: Lasting<Transform[]>, index: usize): Transform {
  "use inline";
  return self[inRange_256(cpu, index)];
}

export function fnsN1At_U1616(cpu: D, self: Lasting<u16[]>, index: usize): u16 {
  "use inline";
  return self[inRange_16(cpu, index)];
}

export function fnsN1At_U162048(cpu: D, self: Lasting<u16[]>, index: usize): u16 {
  "use inline";
  return self[inRange_2048(cpu, index)];
}

export function fnsN1At_U16256(cpu: D, self: Lasting<u16[]>, index: usize): u16 {
  "use inline";
  return self[inRange_256(cpu, index)];
}

export function fnsN1At_U1664(cpu: D, self: Lasting<u16[]>, index: usize): u16 {
  "use inline";
  return self[inRange_64(cpu, index)];
}

export function fnsN1At_U16s6AndStrategy23(cpu: D, self: Lasting<[Lasting<u16[]>, Strategy][]>, index: usize): [Lasting<u16[]>, Strategy] {
  "use inline";
  return self[inRange_23(cpu, index)];
}

export function fnsN1At_U16s6AndStrategys234(
  cpu: D,
  self: [
    Lasting<[Lasting<u16[]>, Strategy][]>,
    Lasting<[Lasting<u16[]>, Strategy][]>,
    Lasting<[Lasting<u16[]>, Strategy][]>,
    Lasting<[Lasting<u16[]>, Strategy][]>,
  ],
  index: usize,
): Lasting<[Lasting<u16[]>, Strategy][]> {
  "use inline";
  return at4(self, inRange_4(cpu, index));
}

export function fnsN1At_U3216(cpu: D, self: Lasting<u32[]>, index: usize): u32 {
  "use inline";
  return self[inRange_16(cpu, index)];
}

export function fnsN1At_U32256(cpu: D, self: Lasting<u32[]>, index: usize): u32 {
  "use inline";
  return self[inRange_256(cpu, index)];
}

export function fnsN1At_U3236(cpu: D, self: Lasting<u32[]>, index: usize): u32 {
  "use inline";
  return self[inRange_36(cpu, index)];
}

export function fnsN1At_U324(cpu: D, self: [u32, u32, u32, u32], index: usize): u32 {
  "use inline";
  return at4(self, inRange_4(cpu, index));
}

export function fnsN1At_U32512(cpu: D, self: Lasting<u32[]>, index: usize): u32 {
  "use inline";
  return self[inRange_512(cpu, index)];
}

export function fnsN1At_U3253(cpu: D, self: Lasting<u32[]>, index: usize): u32 {
  "use inline";
  return self[inRange_53(cpu, index)];
}

export function fnsN1At_U328(cpu: D, self: Lasting<u32[]>, index: usize): u32 {
  "use inline";
  return self[inRange_8(cpu, index)];
}

export function fnsN1At_U32AndUsize16(cpu: D, self: Lasting<[u32, usize][]>, index: usize): [u32, usize] {
  "use inline";
  return self[inRange_16(cpu, index)];
}

export function fnsN1At_U64256(cpu: D, self: Lasting<u64[]>, index: usize): u64 {
  "use inline";
  return self[inRange_256(cpu, index)];
}

export function fnsN1At_U648(cpu: D, self: Lasting<u64[]>, index: usize): u64 {
  "use inline";
  return self[inRange_8(cpu, index)];
}

export function fnsN1At_U8128(cpu: D, self: Bytes, index: usize): u8 {
  "use inline";
  return self[inRange_128(cpu, index)];
}

export function fnsN1At_U8256(cpu: D, self: Bytes, index: usize): u8 {
  "use inline";
  return self[inRange_256(cpu, index)];
}

export function fnsN1At_U836(cpu: D, self: Bytes, index: usize): u8 {
  "use inline";
  return self[inRange_36(cpu, index)];
}

export function fnsN1At_U853(cpu: D, self: Bytes, index: usize): u8 {
  "use inline";
  return self[inRange_53(cpu, index)];
}

export function fnsN1At_U8AndU816(cpu: D, self: Lasting<[u8, u8][]>, index: usize): [u8, u8] {
  "use inline";
  return self[inRange_16(cpu, index)];
}

export function fnsN1At_U8s14s32(cpu: D, self: Bytes, index: usize): Bytes {
  "use inline";
  const result = inRange_2(cpu, index);
  return self.subarray(result * 3 * 14, (result * 3 + 3) * 14);
}

export function fnsN1At_Usize16(cpu: D, self: Lasting<usize[]>, index: usize): usize {
  "use inline";
  return self[inRange_16(cpu, index)];
}

export function fnsN1AtMut_U32s272s41(cpu: D, self: Lasting<u32[]>, index: usize): Lasting<u32[]> {
  "use inline";
  const result = inRange_1(cpu, index);
  return subarray(self, result * 4 * 272, (result * 4 + 4) * 272);
}

export function fnsN1AtMut_U32s272s42(cpu: D, self: Lasting<u32[]>, index: usize): Lasting<u32[]> {
  "use inline";
  const result = inRange_2(cpu, index);
  return subarray(self, result * 4 * 272, (result * 4 + 4) * 272);
}

/** What is in `slot`, which is `empty()` at first. */
export function arrayGetOrAllocate_EntropyHuffmanTableFn(
  cpu: D,
  slot: Ref<Pinned<EntropyHuffmanTable> | null>,
  empty: () => Pinned<EntropyHuffmanTable>,
): Pinned<EntropyHuffmanTable> {
  "use inline";
  const item = slot.value;
  let x: Pinned<EntropyHuffmanTable>;
  if (item !== null) {
    x = item;
  } else {
    slot.value = empty();
    x = slot.value!;
  }
  return x;
}

/** What is in `slot`, which is `empty()` at first. */
export function arrayGetOrAllocate_TableSetFn(cpu: D, slot: Ref<Pinned<TableSet> | null>, empty: () => Pinned<TableSet>): Pinned<TableSet> {
  "use inline";
  const item = slot.value;
  let x: Pinned<TableSet>;
  if (item !== null) {
    x = item;
  } else {
    slot.value = empty();
    x = slot.value!;
  }
  return x;
}
