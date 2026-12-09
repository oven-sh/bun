// Made by tools/from-rust/bun.sh.
import { bitOf, int, store64, u64, wrapU64 } from "dough";
import { Ref } from "../../rust/core.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { pinned } from "../../rust/vec.ts";
import { wrappingShrU64 } from "../../rust/integers.ts";
import { writeFourStreams } from "../../highway/stages/writing.ts";
import { CODE_LEN_MAX } from "./constants.ts";
import { Description, EntropyHuffmanTable } from "./records.ts";
import { Pending } from "./records-2.ts";
import { WordWriter } from "./records-3.ts";
import { CODE_END_MARK } from "./tables-2.ts";
import { fnsN1At_U64256 } from "./zstd-decoder-array.ts";
import { bytesPut } from "./zstd-encoder-bytes.ts";
import { newWordWriter, wordWriterPut, wordWriterTwoWords } from "./zstd-encoder-entropy-bit-writer.ts";
import { compress4Streams_Fn, entropyHuffmanTableDescribe, pendingDefault } from "./zstd-encoder-entropy-huffman.ts";
import {
  entropyHuffmanTableEncode_4False,
  entropyHuffmanTableEncode_5False,
  entropyHuffmanTableEncode_5True,
  entropyHuffmanTableEncode_6False,
  entropyHuffmanTableEncode_7False,
} from "./zstd-encoder-entropy-huffman-2.ts";

/** `N` codes, 7 pending bits and, if `IS_ROOMY`, 4 more bits fit in 64. */
export function entropyHuffmanTableEncode_8False(
  cpu: D,
  entropyHuffmanTable: Pinned<EntropyHuffmanTable>,
  symbols: Bytes,
  writer: Pinned<WordWriter>,
): Pending | null {
  "use inline";
  const code = (symbol: u8): u64 => fnsN1At_U64256(cpu, entropyHuffmanTable.codes, symbol);
  const addGroup = (pending: Ref<Pending>, group: Bytes): void => {
    for (let i = 8 - 1; i >= 0; i--) {
      const symbol = group[i];
      if (i > 0) {
        const code2: u64 = code(symbol);
        pending.value = pending.value.withBits(wrappingShrU64(pending.value.bits, int(code2 & 0xffffffffn)) | code2);
        pending.value = pending.value.withCount(wrapU64(pending.value.count + code2));
      } else {
        const code2: u64 = code(symbol);
        pending.value = pending.value.withBits(
          wrappingShrU64(pending.value.bits, int(code2 & 0xffffffffn)) | (code2 & 0xffffffffffffff00n),
        );
        pending.value = pending.value.withCount(wrapU64(pending.value.count + code2));
      }
    }
  };
  let pending: Pending = pendingDefault(cpu);
  const length = symbols.length;
  const count = Math.trunc(length / 8);
  const rest = symbols.subarray(length - (length % 8));
  const groups: Bytes = symbols.subarray(0, count * 8);
  const rest2 = rest;
  if (rest2.length !== 0) {
    for (let i = rest2.length - 1; i >= 0; i--) {
      const symbol = rest2[i];
      const code2: u64 = code(symbol);
      pending = pending.withBits(wrappingShrU64(pending.bits, int(code2 & 0xffffffffn)) | (code2 & 0xffffffffffffff00n));
      pending = pending.withCount(wrapU64(pending.count + code2));
    }
    const count2 = int(pending.count & 255n);
    pending = pending.withCount(pending.count & 7n);
    const word: u64 = wrappingShrU64(pending.bits, (0 - count2) >>> 0);
    const len = 0 + Math.trunc(count2 / 8);
    const x: true | null = wordWriterPut(cpu, writer, word, len);
    if (x === null) return null;
  }
  const to = Math.trunc(groups.length / 8);
  const units: Bytes = groups.subarray(0, to * 8);
  const count2 = Math.trunc(to / 2);
  const from = to - (to % 2);
  let pairs: Bytes = units.subarray(0, count2 * 16);
  const single: Bytes = groups.subarray(from * 8, to * 8);
  if (Math.trunc(single.length / 8) === 1) {
    const group = single.subarray(0, 8);
    const lent = new Ref<Pending>(pending);
    addGroup(lent, group);
    pending = lent.value;
    const count3 = int(pending.count & 255n);
    pending = pending.withCount(pending.count & 7n);
    const word: u64 = wrappingShrU64(pending.bits, (0 - count3) >>> 0);
    const len = 0 + Math.trunc(count3 / 8);
    const x: true | null = wordWriterPut(cpu, writer, word, len);
    if (x === null) return null;
  }
  while (Math.trunc(pairs.length / 16) >= 1) {
    const first = pairs.subarray((Math.trunc(pairs.length / 16) - 1) * 2 * 8, (Math.trunc(pairs.length / 16) - 1) * 2 * 8 + 8);
    const second = pairs.subarray(((Math.trunc(pairs.length / 16) - 1) * 2 + 1) * 8, ((Math.trunc(pairs.length / 16) - 1) * 2 + 1) * 8 + 8);
    const before: Bytes = pairs.subarray(0, (Math.trunc(pairs.length / 16) - 1) * 16);
    const found: Bytes | null = wordWriterTwoWords(cpu, writer);
    if (found === null) {
    }
    if (found === null) break;
    const lent = new Ref<Pending>(pending);
    addGroup(lent, second);
    pending = lent.value;
    const count3 = int(pending.count & 255n);
    pending = pending.withCount(pending.count & 7n);
    const word: u64 = wrappingShrU64(pending.bits, (0 - count3) >>> 0);
    const len = 0 + Math.trunc(count3 / 8);
    if (!(16 >= 8)) return null;
    store64(found, 0, word);
    let more: Pending = pendingDefault(cpu);
    const lent2 = new Ref<Pending>(more);
    addGroup(lent2, first);
    more = lent2.value;
    const other = more;
    pending = pending.withBits(wrappingShrU64(pending.bits, int(other.count & 0xffffffffn)) | other.bits);
    pending = pending.withCount(wrapU64(pending.count + other.count));
    const count4 = int(pending.count & 255n);
    pending = pending.withCount(pending.count & 7n);
    const word2: u64 = wrappingShrU64(pending.bits, (0 - count4) >>> 0);
    const moreLen = 0 + Math.trunc(count4 / 8);
    const from2 = len % 8;
    if (!(from2 <= 16)) return null;
    if (!(16 - from2 >= 8)) return null;
    store64(found, from2, word2);
    writer.position = writer.position + ((len + moreLen) >>> 0);
    pairs = before;
  }
  const to2 = Math.trunc(pairs.length / 16) * 2 * 8;
  for (let i = to2 - 1; i >= 0; i--) {
    const symbol = pairs[i];
    const code2: u64 = code(symbol);
    pending = pending.withBits(wrappingShrU64(pending.bits, int(code2 & 0xffffffffn)) | (code2 & 0xffffffffffffff00n));
    pending = pending.withCount(wrapU64(pending.count + code2));
    const count3 = int(pending.count & 255n);
    pending = pending.withCount(pending.count & 7n);
    const word: u64 = wrappingShrU64(pending.bits, (0 - count3) >>> 0);
    const len = 0 + Math.trunc(count3 / 8);
    const x: true | null = wordWriterPut(cpu, writer, word, len);
    if (x === null) return null;
  }
  return pending;
}

/** `N` codes, 7 pending bits and, if `IS_ROOMY`, 4 more bits fit in 64. */
export function entropyHuffmanTableEncode_9True(
  cpu: D,
  entropyHuffmanTable: Pinned<EntropyHuffmanTable>,
  symbols: Bytes,
  writer: Pinned<WordWriter>,
): Pending | null {
  "use inline";
  const code = (symbol: u8): u64 => fnsN1At_U64256(cpu, entropyHuffmanTable.codes, symbol);
  const addGroup = (pending: Ref<Pending>, group: Bytes): void => {
    for (let i = 9 - 1; i >= 0; i--) {
      const symbol = group[i];
      const code2: u64 = code(symbol);
      pending.value = pending.value.withBits(wrappingShrU64(pending.value.bits, int(code2 & 0xffffffffn)) | code2);
      pending.value = pending.value.withCount(wrapU64(pending.value.count + code2));
    }
  };
  let pending: Pending = pendingDefault(cpu);
  const length = symbols.length;
  const count = Math.trunc(length / 9);
  const rest = symbols.subarray(length - (length % 9));
  const groups: Bytes = symbols.subarray(0, count * 9);
  const rest2 = rest;
  if (rest2.length !== 0) {
    for (let i = rest2.length - 1; i >= 0; i--) {
      const symbol = rest2[i];
      const code2: u64 = code(symbol);
      pending = pending.withBits(wrappingShrU64(pending.bits, int(code2 & 0xffffffffn)) | (code2 & 0xffffffffffffff00n));
      pending = pending.withCount(wrapU64(pending.count + code2));
    }
    const count2 = int(pending.count & 255n);
    pending = pending.withCount(pending.count & 7n);
    const word: u64 = wrappingShrU64(pending.bits, (0 - count2) >>> 0);
    const len = 0 + Math.trunc(count2 / 8);
    const x: true | null = wordWriterPut(cpu, writer, word, len);
    if (x === null) return null;
  }
  const to = Math.trunc(groups.length / 9);
  const units: Bytes = groups.subarray(0, to * 9);
  const count2 = Math.trunc(to / 2);
  const from = to - (to % 2);
  let pairs: Bytes = units.subarray(0, count2 * 18);
  const single: Bytes = groups.subarray(from * 9, to * 9);
  if (Math.trunc(single.length / 9) === 1) {
    const group = single.subarray(0, 9);
    const lent = new Ref<Pending>(pending);
    addGroup(lent, group);
    pending = lent.value;
    const count3 = int(pending.count & 255n);
    pending = pending.withCount(pending.count & 7n);
    const word: u64 = wrappingShrU64(pending.bits, (0 - count3) >>> 0);
    const len = 0 + Math.trunc(count3 / 8);
    const x: true | null = wordWriterPut(cpu, writer, word, len);
    if (x === null) return null;
  }
  while (Math.trunc(pairs.length / 18) >= 1) {
    const first = pairs.subarray((Math.trunc(pairs.length / 18) - 1) * 2 * 9, (Math.trunc(pairs.length / 18) - 1) * 2 * 9 + 9);
    const second = pairs.subarray(((Math.trunc(pairs.length / 18) - 1) * 2 + 1) * 9, ((Math.trunc(pairs.length / 18) - 1) * 2 + 1) * 9 + 9);
    const before: Bytes = pairs.subarray(0, (Math.trunc(pairs.length / 18) - 1) * 18);
    const found: Bytes | null = wordWriterTwoWords(cpu, writer);
    if (found === null) {
    }
    if (found === null) break;
    const lent = new Ref<Pending>(pending);
    addGroup(lent, second);
    pending = lent.value;
    const count3 = int(pending.count & 255n);
    pending = pending.withCount(pending.count & 7n);
    const word: u64 = wrappingShrU64(pending.bits, (0 - count3) >>> 0);
    const len = 0 + Math.trunc(count3 / 8);
    if (!(16 >= 8)) return null;
    store64(found, 0, word);
    let more: Pending = pendingDefault(cpu);
    const lent2 = new Ref<Pending>(more);
    addGroup(lent2, first);
    more = lent2.value;
    const other = more;
    pending = pending.withBits(wrappingShrU64(pending.bits, int(other.count & 0xffffffffn)) | other.bits);
    pending = pending.withCount(wrapU64(pending.count + other.count));
    const count4 = int(pending.count & 255n);
    pending = pending.withCount(pending.count & 7n);
    const word2: u64 = wrappingShrU64(pending.bits, (0 - count4) >>> 0);
    const moreLen = 0 + Math.trunc(count4 / 8);
    const from2 = len % 8;
    if (!(from2 <= 16)) return null;
    if (!(16 - from2 >= 8)) return null;
    store64(found, from2, word2);
    writer.position = writer.position + ((len + moreLen) >>> 0);
    pairs = before;
  }
  const to2 = Math.trunc(pairs.length / 18) * 2 * 9;
  for (let i = to2 - 1; i >= 0; i--) {
    const symbol = pairs[i];
    const code2: u64 = code(symbol);
    pending = pending.withBits(wrappingShrU64(pending.bits, int(code2 & 0xffffffffn)) | (code2 & 0xffffffffffffff00n));
    pending = pending.withCount(wrapU64(pending.count + code2));
    const count3 = int(pending.count & 255n);
    pending = pending.withCount(pending.count & 7n);
    const word: u64 = wrappingShrU64(pending.bits, (0 - count3) >>> 0);
    const len = 0 + Math.trunc(count3 / 8);
    const x: true | null = wordWriterPut(cpu, writer, word, len);
    if (x === null) return null;
  }
  return pending;
}

export function entropyHuffmanTableCompressStream(
  cpu: D,
  entropyHuffmanTable: Pinned<EntropyHuffmanTable>,
  symbols: Bytes,
  out: Bytes,
): usize | null {
  "use inline";
  const x: Pinned<WordWriter> | null = newWordWriter(cpu, out);
  if (x === null) return null;
  let x2: Pending | null;
  matched: {
    if (entropyHuffmanTable.log >= 12) {
      x2 = entropyHuffmanTableEncode_4False(cpu, entropyHuffmanTable, symbols, x);
      break matched;
    }
    switch (entropyHuffmanTable.log as u32) {
      case 11: {
        x2 = entropyHuffmanTableEncode_5False(cpu, entropyHuffmanTable, symbols, x);
        break matched;
      }
      case 10: {
        x2 = entropyHuffmanTableEncode_5True(cpu, entropyHuffmanTable, symbols, x);
        break matched;
      }
      case 9: {
        x2 = entropyHuffmanTableEncode_6False(cpu, entropyHuffmanTable, symbols, x);
        break matched;
      }
      case 8: {
        x2 = entropyHuffmanTableEncode_7False(cpu, entropyHuffmanTable, symbols, x);
        break matched;
      }
      case 7: {
        x2 = entropyHuffmanTableEncode_8False(cpu, entropyHuffmanTable, symbols, x);
        break matched;
      }
    }
    x2 = entropyHuffmanTableEncode_9True(cpu, entropyHuffmanTable, symbols, x);
  }
  if (x2 === null) return null;
  let pending: Pending = x2;
  pending = pending.withBits(wrappingShrU64(pending.bits, int(CODE_END_MARK & 0xffffffffn)) | (CODE_END_MARK & 0xffffffffffffff00n));
  pending = pending.withCount(wrapU64(pending.count + CODE_END_MARK));
  const count = int(pending.count & 255n);
  pending = pending.withCount(pending.count & 7n);
  const word: u64 = wrappingShrU64(pending.bits, (0 - count) >>> 0);
  const len = 0 + Math.trunc(count / 8);
  const x3: true | null = wordWriterPut(cpu, x, word, len);
  if (x3 === null) return null;
  return x.position < x.last ? x.position + bitOf(pending.count > 0n) : null;
}

/** `None` if there is no room, or too little to compress. */
export function entropyHuffmanTableCompress(
  cpu: D,
  entropyHuffmanTable: Pinned<EntropyHuffmanTable>,
  symbols: Bytes,
  out: Bytes,
  isSingleStream: boolean,
): usize | null {
  if (isSingleStream) return entropyHuffmanTableCompressStream(cpu, entropyHuffmanTable, symbols, out);
  if (entropyHuffmanTable.log <= CODE_LEN_MAX) {
    const x = writeFourStreams(cpu, symbols, entropyHuffmanTable.codes, out);
    if (x !== 0) return x;
  }
  return compress4Streams_Fn(cpu, symbols, out, (symbols2: Bytes, out2: Bytes): usize | null =>
    entropyHuffmanTableCompressStream(cpu, entropyHuffmanTable, symbols2, out2),
  );
}

export function DESCRIPTION_EMPTY(cpu: D): Pinned<Description> {
  return pinned(new Description(new Uint8Array(128), 0));
}

export function descriptionOf(cpu: D, table: Pinned<EntropyHuffmanTable>): Pinned<Description> {
  const description = DESCRIPTION_EMPTY(cpu);
  description.len = entropyHuffmanTableDescribe(cpu, table, description.bytes);
  return description;
}

export function descriptionWrite(cpu: D, description: Pinned<Description>, out: Bytes): true | null {
  if (!(description.len <= 128)) return null;
  return bytesPut(cpu, out, description.bytes.subarray(0, description.len));
}
