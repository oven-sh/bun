// Made by tools/from-rust/bun.sh.
import { int, store64, u64, wrapU64 } from "dough";
import { Ref } from "../../rust/core.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { wrappingShrU64 } from "../../rust/integers.ts";
import { EntropyHuffmanTable } from "./records.ts";
import { Pending } from "./records-2.ts";
import { WordWriter } from "./records-3.ts";
import { fnsN1At_U64256 } from "./zstd-decoder-array.ts";
import { wordWriterPut, wordWriterTwoWords } from "./zstd-encoder-entropy-bit-writer.ts";
import { pendingDefault } from "./zstd-encoder-entropy-huffman.ts";

/** `N` codes, 7 pending bits and, if `IS_ROOMY`, 4 more bits fit in 64. */
export function entropyHuffmanTableEncode_4False(
  cpu: D,
  entropyHuffmanTable: Pinned<EntropyHuffmanTable>,
  symbols: Bytes,
  writer: Pinned<WordWriter>,
): Pending | null {
  "use inline";
  const code = (symbol: u8): u64 => fnsN1At_U64256(cpu, entropyHuffmanTable.codes, symbol);
  const addGroup = (pending: Ref<Pending>, group: Bytes): void => {
    for (let i = 4 - 1; i >= 0; i--) {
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
  const count = Math.trunc(length / 4);
  const rest = symbols.subarray(length - (length % 4));
  const groups: Bytes = symbols.subarray(0, count * 4);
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
  const to = Math.trunc(groups.length / 4);
  const units: Bytes = groups.subarray(0, to * 4);
  const count2 = Math.trunc(to / 2);
  const from = to - (to % 2);
  let pairs: Bytes = units.subarray(0, count2 * 8);
  const single: Bytes = groups.subarray(from * 4, to * 4);
  if (Math.trunc(single.length / 4) === 1) {
    const group = single.subarray(0, 4);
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
  while (Math.trunc(pairs.length / 8) >= 1) {
    const first = pairs.subarray((Math.trunc(pairs.length / 8) - 1) * 2 * 4, (Math.trunc(pairs.length / 8) - 1) * 2 * 4 + 4);
    const second = pairs.subarray(((Math.trunc(pairs.length / 8) - 1) * 2 + 1) * 4, ((Math.trunc(pairs.length / 8) - 1) * 2 + 1) * 4 + 4);
    const before: Bytes = pairs.subarray(0, (Math.trunc(pairs.length / 8) - 1) * 8);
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
  const to2 = Math.trunc(pairs.length / 8) * 2 * 4;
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
export function entropyHuffmanTableEncode_5False(
  cpu: D,
  entropyHuffmanTable: Pinned<EntropyHuffmanTable>,
  symbols: Bytes,
  writer: Pinned<WordWriter>,
): Pending | null {
  "use inline";
  const code = (symbol: u8): u64 => fnsN1At_U64256(cpu, entropyHuffmanTable.codes, symbol);
  const addGroup = (pending: Ref<Pending>, group: Bytes): void => {
    for (let i = 5 - 1; i >= 0; i--) {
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
  const count = Math.trunc(length / 5);
  const rest = symbols.subarray(length - (length % 5));
  const groups: Bytes = symbols.subarray(0, count * 5);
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
  const to = Math.trunc(groups.length / 5);
  const units: Bytes = groups.subarray(0, to * 5);
  const count2 = Math.trunc(to / 2);
  const from = to - (to % 2);
  let pairs: Bytes = units.subarray(0, count2 * 10);
  const single: Bytes = groups.subarray(from * 5, to * 5);
  if (Math.trunc(single.length / 5) === 1) {
    const group = single.subarray(0, 5);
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
  while (Math.trunc(pairs.length / 10) >= 1) {
    const first = pairs.subarray((Math.trunc(pairs.length / 10) - 1) * 2 * 5, (Math.trunc(pairs.length / 10) - 1) * 2 * 5 + 5);
    const second = pairs.subarray(((Math.trunc(pairs.length / 10) - 1) * 2 + 1) * 5, ((Math.trunc(pairs.length / 10) - 1) * 2 + 1) * 5 + 5);
    const before: Bytes = pairs.subarray(0, (Math.trunc(pairs.length / 10) - 1) * 10);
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
  const to2 = Math.trunc(pairs.length / 10) * 2 * 5;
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
export function entropyHuffmanTableEncode_5True(
  cpu: D,
  entropyHuffmanTable: Pinned<EntropyHuffmanTable>,
  symbols: Bytes,
  writer: Pinned<WordWriter>,
): Pending | null {
  "use inline";
  const code = (symbol: u8): u64 => fnsN1At_U64256(cpu, entropyHuffmanTable.codes, symbol);
  const addGroup = (pending: Ref<Pending>, group: Bytes): void => {
    for (let i = 5 - 1; i >= 0; i--) {
      const symbol = group[i];
      const code2: u64 = code(symbol);
      pending.value = pending.value.withBits(wrappingShrU64(pending.value.bits, int(code2 & 0xffffffffn)) | code2);
      pending.value = pending.value.withCount(wrapU64(pending.value.count + code2));
    }
  };
  let pending: Pending = pendingDefault(cpu);
  const length = symbols.length;
  const count = Math.trunc(length / 5);
  const rest = symbols.subarray(length - (length % 5));
  const groups: Bytes = symbols.subarray(0, count * 5);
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
  const to = Math.trunc(groups.length / 5);
  const units: Bytes = groups.subarray(0, to * 5);
  const count2 = Math.trunc(to / 2);
  const from = to - (to % 2);
  let pairs: Bytes = units.subarray(0, count2 * 10);
  const single: Bytes = groups.subarray(from * 5, to * 5);
  if (Math.trunc(single.length / 5) === 1) {
    const group = single.subarray(0, 5);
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
  while (Math.trunc(pairs.length / 10) >= 1) {
    const first = pairs.subarray((Math.trunc(pairs.length / 10) - 1) * 2 * 5, (Math.trunc(pairs.length / 10) - 1) * 2 * 5 + 5);
    const second = pairs.subarray(((Math.trunc(pairs.length / 10) - 1) * 2 + 1) * 5, ((Math.trunc(pairs.length / 10) - 1) * 2 + 1) * 5 + 5);
    const before: Bytes = pairs.subarray(0, (Math.trunc(pairs.length / 10) - 1) * 10);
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
  const to2 = Math.trunc(pairs.length / 10) * 2 * 5;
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
export function entropyHuffmanTableEncode_6False(
  cpu: D,
  entropyHuffmanTable: Pinned<EntropyHuffmanTable>,
  symbols: Bytes,
  writer: Pinned<WordWriter>,
): Pending | null {
  "use inline";
  const code = (symbol: u8): u64 => fnsN1At_U64256(cpu, entropyHuffmanTable.codes, symbol);
  const addGroup = (pending: Ref<Pending>, group: Bytes): void => {
    for (let i = 6 - 1; i >= 0; i--) {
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
  const count = Math.trunc(length / 6);
  const rest = symbols.subarray(length - (length % 6));
  const groups: Bytes = symbols.subarray(0, count * 6);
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
  const to = Math.trunc(groups.length / 6);
  const units: Bytes = groups.subarray(0, to * 6);
  const count2 = Math.trunc(to / 2);
  const from = to - (to % 2);
  let pairs: Bytes = units.subarray(0, count2 * 12);
  const single: Bytes = groups.subarray(from * 6, to * 6);
  if (Math.trunc(single.length / 6) === 1) {
    const group = single.subarray(0, 6);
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
  while (Math.trunc(pairs.length / 12) >= 1) {
    const first = pairs.subarray((Math.trunc(pairs.length / 12) - 1) * 2 * 6, (Math.trunc(pairs.length / 12) - 1) * 2 * 6 + 6);
    const second = pairs.subarray(((Math.trunc(pairs.length / 12) - 1) * 2 + 1) * 6, ((Math.trunc(pairs.length / 12) - 1) * 2 + 1) * 6 + 6);
    const before: Bytes = pairs.subarray(0, (Math.trunc(pairs.length / 12) - 1) * 12);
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
  const to2 = Math.trunc(pairs.length / 12) * 2 * 6;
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
export function entropyHuffmanTableEncode_7False(
  cpu: D,
  entropyHuffmanTable: Pinned<EntropyHuffmanTable>,
  symbols: Bytes,
  writer: Pinned<WordWriter>,
): Pending | null {
  "use inline";
  const code = (symbol: u8): u64 => fnsN1At_U64256(cpu, entropyHuffmanTable.codes, symbol);
  const addGroup = (pending: Ref<Pending>, group: Bytes): void => {
    for (let i = 7 - 1; i >= 0; i--) {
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
  const count = Math.trunc(length / 7);
  const rest = symbols.subarray(length - (length % 7));
  const groups: Bytes = symbols.subarray(0, count * 7);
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
  const to = Math.trunc(groups.length / 7);
  const units: Bytes = groups.subarray(0, to * 7);
  const count2 = Math.trunc(to / 2);
  const from = to - (to % 2);
  let pairs: Bytes = units.subarray(0, count2 * 14);
  const single: Bytes = groups.subarray(from * 7, to * 7);
  if (Math.trunc(single.length / 7) === 1) {
    const group = single.subarray(0, 7);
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
  while (Math.trunc(pairs.length / 14) >= 1) {
    const first = pairs.subarray((Math.trunc(pairs.length / 14) - 1) * 2 * 7, (Math.trunc(pairs.length / 14) - 1) * 2 * 7 + 7);
    const second = pairs.subarray(((Math.trunc(pairs.length / 14) - 1) * 2 + 1) * 7, ((Math.trunc(pairs.length / 14) - 1) * 2 + 1) * 7 + 7);
    const before: Bytes = pairs.subarray(0, (Math.trunc(pairs.length / 14) - 1) * 14);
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
  const to2 = Math.trunc(pairs.length / 14) * 2 * 7;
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
