"use on demand";
import { bytesOf64 } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { saturatingSubU64, usizeOf } from "../../rust/integers.ts";
import { allFrom } from "../../rust/lists.ts";
import { Vec, partitionPoint, pinned } from "../../rust/vec.ts";
import { int, load64, u64, wrapU64 } from "dough";
import { PT_LOAD } from "../ahead.ts";
import { EM_AARCH64, EM_X86_64, type Elf64Ehdr } from "./elf.ts";
import { ProgramHeaderTable, readHeader } from "./elf-program-headers.ts";
import { type AddressRange, ImageError, ThrownImageError } from "./image.ts";
import { readStruct, writeStruct3 } from "./index.ts";

const PT_DYNAMIC: u32 = 2;
const DT_NULL: u64 = 0n;
const DT_RELA: u64 = 7n;
const DT_RELASZ: u64 = 8n;
const DT_RELACOUNT: u64 = 0x6ffffff9n;
const DT_RELRSZ: u64 = 35n;
const DT_RELR: u64 = 36n;
const SHT_RELA: u32 = 4;
const SHT_RELR: u32 = 19;
const R_X86_64_RELATIVE: u32 = 8;
const R_AARCH64_RELATIVE: u32 = 1027;
const DYNAMIC_ENTRY_SIZE: usize = 16;
const RELOCATION_SIZE: usize = 24;
const WORD_SIZE: u64 = 8n;
const WORDS_IN_A_BITMAP: u64 = 63n;

function readU64(bytes: Bytes, offset: usize): u64 {
  "use inline";
  const to = offset + 8;
  if (!(offset <= to && to <= bytes.length)) throw new ThrownImageError(ImageError.MalformedHeaders);
  const word = bytes.subarray(offset, to);
  return load64(word, 0);
}

function writeU64(bytes: Bytes, offset: usize, value: u64): void {
  bytes.set(bytesOf64(value), offset);
}

function isRemoved(removed: Lasting<AddressRange[]>, address: u64): boolean {
  "use inline";
  const next = partitionPoint(removed, 0, removed.length, range => range.start <= address);
  return next > 0 && wrapU64(address + WORD_SIZE) <= removed[next - 1].end;
}

function pack(addresses: Lasting<u64[]>): Vec<u64> {
  const words = pinned(new Vec<u64>());
  let at: usize = 0;
  while (at < addresses.length) {
    words.push(addresses[at]);
    let base = wrapU64(addresses[at] + WORD_SIZE);
    at++;
    for (;;) {
      let bitmap: u64 = 0n;
      while (at < addresses.length) {
        const distance = wrapU64(addresses[at] - base);
        if (distance >= WORDS_IN_A_BITMAP * WORD_SIZE || !(distance % WORD_SIZE === 0n)) break;
        bitmap |= wrapU64(1n << (distance / WORD_SIZE));
        at++;
      }
      if (bitmap === 0n) break;
      words.push(wrapU64(bitmap << 1n) | 1n);
      base = wrapU64(base + WORDS_IN_A_BITMAP * WORD_SIZE);
    }
  }
  return words.moved();
}

class Table implements Value {
  constructor(
    readonly address: u64,
    readonly sizeEntry: usize,
    readonly start: usize,
    readonly end: usize,
  ) {}

  shrink(elf: Bytes, ehdr: Pinned<Elf64Ehdr>, sectionType: u32, keptEnd: usize): void {
    elf.fill(0, keptEnd, this.end);
    writeU64(elf, this.sizeEntry, u64(keptEnd - this.start));
    const end = ehdr.eShnum;
    for (let index = 0; index < end; index++) {
      const at = usizeOf(ehdr.eShoff) + index * 64;
      const to = at + 64;
      if (!(at <= to && to <= elf.length)) break;
      const bytes = elf.subarray(at, to);
      const section = readStruct(bytes);
      if (section.shType === sectionType && section.shAddr === this.address) {
        section.shSize = u64(keptEnd - this.start);
        writeStruct3(bytes, section);
      }
    }
  }
}

function removePackedRelocations(elf: Bytes, ehdr: Pinned<Elf64Ehdr>, table: Table, removed: Lasting<AddressRange[]>): u64 {
  const { start: from, end } = table;
  const step = int(WORD_SIZE);
  const words = pinned(new Vec<u64>());
  for (let i = from; i < end; i += step) words.push(readU64(elf, i));
  const all = words.all();
  const addresses = pinned(new Vec<u64>());
  let next: u64 = 0n;
  for (const word of all) {
    if ((word & 1n) === 0n) {
      addresses.push(word);
      next = wrapU64(word + WORD_SIZE);
      continue;
    }
    for (let item: u64 = 0n; item < WORDS_IN_A_BITMAP; item++) {
      if (((word >> wrapU64(item + 1n)) & 1n) === 0n) continue;
      addresses.push(wrapU64(next + wrapU64(item * WORD_SIZE)));
    }
    next = wrapU64(next + WORDS_IN_A_BITMAP * WORD_SIZE);
  }
  if (!allFrom(1, addresses.length, i => addresses.room[i - 1] <= addresses.room[i])) return 0n;
  const addressesAll = addresses.all();
  const kept = pinned(new Vec<u64>());
  for (const item of addressesAll) {
    if (isRemoved(removed, item)) continue;
    kept.push(item);
  }
  const packed = pinned(pack(kept.all()));
  if (kept.length === addresses.length || packed.length > words.length) return 0n;
  const packedAll = packed.all();
  for (let index = 0; index < packedAll.length; index++) {
    const word = packedAll[index];
    writeU64(elf, table.start + index * int(WORD_SIZE), word);
  }
  table.shrink(elf, ehdr, SHT_RELR, table.start + packed.length * int(WORD_SIZE));
  return u64(addresses.length - kept.length);
}

/** Drops the relative relocations whose target is in `removed` (sorted, disjoint), so the loader doesn't dirty those pages. */
export function removeRelativeRelocations(elf: Bytes, removed: Lasting<AddressRange[]>): u64 {
  const ehdr = readHeader(elf);
  let relative: u32;
  if (ehdr.eMachine === EM_X86_64) relative = R_X86_64_RELATIVE;
  else if (ehdr.eMachine === EM_AARCH64) relative = R_AARCH64_RELATIVE;
  else return 0n;
  const headers = ProgramHeaderTable.read(elf, ehdr).headers;
  const dynamic = headers.all().find(item => item.pType === PT_DYNAMIC) ?? null;
  if (dynamic === null) return 0n;
  let table: u64 | null = null;
  let sizeEntry: usize | null = null;
  let countEntry: usize | null = null;
  let packedTable: u64 | null = null;
  let packedSizeEntry: usize | null = null;
  const dynamicStart = usizeOf(dynamic.pOffset);
  const end = dynamicStart + usizeOf(dynamic.pFilesz);
  outer: for (let entry = dynamicStart; entry < end; entry += DYNAMIC_ENTRY_SIZE) {
    switch (readU64(elf, entry)) {
      case DT_NULL:
        break outer;
      case DT_RELA:
        table = readU64(elf, entry + 8);
        break;
      case DT_RELASZ:
        sizeEntry = entry + 8;
        break;
      case DT_RELACOUNT:
        countEntry = entry + 8;
        break;
      case DT_RELR:
        packedTable = readU64(elf, entry + 8);
        break;
      case DT_RELRSZ:
        packedSizeEntry = entry + 8;
        break;
    }
  }
  const locate = (elf2: Bytes, address: u64, sizeEntry: usize, entrySize: usize): Table => {
    const size = readU64(elf2, sizeEntry);
    const elf64_Phdrs = headers.all();
    const elf64_Phdr =
      elf64_Phdrs.find(
        item => item.pType === PT_LOAD && item.pVaddr <= address && wrapU64(address + size) <= wrapU64(item.pVaddr + item.pFilesz),
      ) ?? null;
    if (elf64_Phdr === null) throw new ThrownImageError(ImageError.MalformedHeaders);
    const start = usizeOf(wrapU64(elf64_Phdr.pOffset + wrapU64(address - elf64_Phdr.pVaddr)));
    const end = start + usizeOf(size);
    if (end > elf2.length || !(usizeOf(size) % entrySize === 0)) throw new ThrownImageError(ImageError.MalformedHeaders);
    return new Table(address, sizeEntry, start, end);
  };
  const removedFromThePackedTable =
    packedTable !== null && packedSizeEntry !== null
      ? removePackedRelocations(elf, ehdr, locate(elf, packedTable, packedSizeEntry, int(WORD_SIZE)), removed)
      : 0n;
  if (!(table !== null && sizeEntry !== null)) return removedFromThePackedTable;
  const table3 = locate(elf, table, sizeEntry, RELOCATION_SIZE);
  const { start, end: end2 } = table3;
  let keptEnd: usize = start;
  for (let relocation = start; relocation < end2; relocation += RELOCATION_SIZE) {
    const isRelative = int(readU64(elf, relocation + 8) & 0xffffffffn) === relative;
    if (isRelative && isRemoved(removed, readU64(elf, relocation))) continue;
    elf.copyWithin(keptEnd, relocation, relocation + RELOCATION_SIZE);
    keptEnd += RELOCATION_SIZE;
  }
  const removedCount = u64(Math.trunc((end2 - keptEnd) / RELOCATION_SIZE));
  if (removedCount === 0n) return removedFromThePackedTable;
  table3.shrink(elf, ehdr, SHT_RELA, keptEnd);
  if (countEntry !== null) {
    const count = readU64(elf, countEntry);
    writeU64(elf, countEntry, saturatingSubU64(count, removedCount));
  }
  return wrapU64(removedCount + removedFromThePackedTable);
}
