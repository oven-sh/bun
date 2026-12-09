"use on demand";
import { bytesOf32 } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { loadedAll, storedAll } from "../../rust/pointers.ts";
import { load16, load32, u64, wrapU64 } from "dough";
import { loadMachHeader64, loadSegmentCommand64, loadSysMachoLoadCommand2 } from "../ahead.ts";
import { type Elf64Ehdr, type Elf64Phdr, type Elf64Shdr, loadElf64Ehdr, loadElf64Phdr, loadElf64Shdr } from "./elf.ts";
import { type NoteHeader, loadNoteHeader } from "./elf-program-headers.ts";
import { type CodeViewRecord, type DebugDirectoryEntry, loadCodeViewRecord, loadDebugDirectoryEntry } from "./identity.ts";
import {
  type DyldChainedFixupsHeader,
  type DyldChainedStartsInSegment,
  type DyldInfoCommand,
  type LinkeditDataCommand,
  type Nlist64,
  type Section64,
  loadDyldChainedFixupsHeader,
  loadDyldChainedStartsInSegment,
  loadLinkeditDataCommand,
  loadNlist64,
  loadSection64,
} from "./macho-types.ts";
import {
  type DOSHeader,
  type OptionalHeader64,
  type PEHeader,
  type SectionHeader,
  loadDOSHeader,
  loadOptionalHeader64,
  loadPEHeader,
  loadSectionHeader,
} from "./pe.ts";
import type { MachHeader64, SegmentCommand64, SysMachoLoadCommand2 } from "../sys/index.ts";

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_CodeViewRecord(bytes: Bytes): Pinned<CodeViewRecord> {
  "use inline";
  if (bytes.length < 24) unreachable();
  return loadedAll<Pinned<CodeViewRecord>>(bytes.subarray(0, 24), 24, (from, at) => loadCodeViewRecord(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_DOSHeader(bytes: Bytes): Pinned<DOSHeader> {
  "use inline";
  if (bytes.length < 64) unreachable();
  return loadedAll<Pinned<DOSHeader>>(bytes.subarray(0, 64), 64, (from, at) => loadDOSHeader(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_DebugDirectoryEntry(bytes: Bytes): DebugDirectoryEntry {
  "use inline";
  if (bytes.length < 28) unreachable();
  return loadedAll<DebugDirectoryEntry>(bytes.subarray(0, 28), 28, (from, at) => loadDebugDirectoryEntry(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_DyldChainedFixupsHeader(bytes: Bytes): DyldChainedFixupsHeader {
  "use inline";
  if (bytes.length < 28) unreachable();
  return loadedAll<DyldChainedFixupsHeader>(bytes.subarray(0, 28), 28, (from, at) => loadDyldChainedFixupsHeader(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_DyldChainedStartsInSegment(bytes: Bytes): DyldChainedStartsInSegment {
  "use inline";
  if (bytes.length < 24) unreachable();
  return loadedAll<DyldChainedStartsInSegment>(bytes.subarray(0, 24), 24, (from, at) => loadDyldChainedStartsInSegment(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_Elf64Ehdr(bytes: Bytes): Pinned<Elf64Ehdr> {
  "use inline";
  if (bytes.length < 64) unreachable();
  return loadedAll<Pinned<Elf64Ehdr>>(bytes.subarray(0, 64), 64, (from, at) => loadElf64Ehdr(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_Elf64Phdr(bytes: Bytes): Elf64Phdr {
  "use inline";
  if (bytes.length < 56) unreachable();
  return loadedAll<Elf64Phdr>(bytes.subarray(0, 56), 56, (from, at) => loadElf64Phdr(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct(bytes: Bytes): Pinned<Elf64Shdr> {
  "use inline";
  if (bytes.length < 64) unreachable();
  return loadedAll<Pinned<Elf64Shdr>>(bytes.subarray(0, 64), 64, (from, at) => loadElf64Shdr(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_LinkeditDataCommand(bytes: Bytes): LinkeditDataCommand {
  "use inline";
  if (bytes.length < 16) unreachable();
  return loadedAll<LinkeditDataCommand>(bytes.subarray(0, 16), 16, (from, at) => loadLinkeditDataCommand(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_MachHeader64(bytes: Bytes): MachHeader64 {
  "use inline";
  if (bytes.length < 32) unreachable();
  return loadedAll<MachHeader64>(bytes.subarray(0, 32), 32, (from, at) => loadMachHeader64(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_Nlist64(bytes: Bytes): Nlist64 {
  "use inline";
  if (bytes.length < 16) unreachable();
  return loadedAll<Nlist64>(bytes.subarray(0, 16), 16, (from, at) => loadNlist64(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_NoteHeader(bytes: Bytes): NoteHeader {
  "use inline";
  if (bytes.length < 12) unreachable();
  return loadedAll<NoteHeader>(bytes.subarray(0, 12), 12, (from, at) => loadNoteHeader(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_OptionalHeader64(bytes: Bytes): Pinned<OptionalHeader64> {
  "use inline";
  if (bytes.length < 240) unreachable();
  return loadedAll<Pinned<OptionalHeader64>>(bytes.subarray(0, 240), 240, (from, at) => loadOptionalHeader64(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_PEHeader(bytes: Bytes): Pinned<PEHeader> {
  "use inline";
  if (bytes.length < 24) unreachable();
  return loadedAll<Pinned<PEHeader>>(bytes.subarray(0, 24), 24, (from, at) => loadPEHeader(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_Section64(bytes: Bytes): Pinned<Section64> {
  "use inline";
  if (bytes.length < 80) unreachable();
  return loadedAll<Pinned<Section64>>(bytes.subarray(0, 80), 80, (from, at) => loadSection64(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_SectionHeader(bytes: Bytes): Pinned<SectionHeader> {
  "use inline";
  if (bytes.length < 40) unreachable();
  return loadedAll<Pinned<SectionHeader>>(bytes.subarray(0, 40), 40, (from, at) => loadSectionHeader(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_SegmentCommand64(bytes: Bytes): Pinned<SegmentCommand64> {
  "use inline";
  if (bytes.length < 72) unreachable();
  return loadedAll<Pinned<SegmentCommand64>>(bytes.subarray(0, 72), 72, (from, at) => loadSegmentCommand64(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_SysMachoLoadCommand2(bytes: Bytes): SysMachoLoadCommand2 {
  "use inline";
  if (bytes.length < 8) unreachable();
  return loadedAll<SysMachoLoadCommand2>(bytes.subarray(0, 8), 8, (from, at) => loadSysMachoLoadCommand2(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_U16(bytes: Bytes): u16 {
  "use inline";
  if (bytes.length < 2) unreachable();
  return loadedAll<u16>(bytes.subarray(0, 2), 2, (from, at) => load16(from, at))[0];
}

/** Read a `T` from the start of `bytes`. Panics if `bytes` is shorter. */
export function readStruct_U32(bytes: Bytes): u32 {
  "use inline";
  if (bytes.length < 4) unreachable();
  return loadedAll<u32>(bytes.subarray(0, 4), 4, (from, at) => load32(from, at))[0];
}

/** Write `value` to the start of `bytes`. Panics if `bytes` is shorter. */
export function writeStruct_DyldChainedFixupsHeader(bytes: Bytes, value: DyldChainedFixupsHeader): void {
  "use inline";
  bytes.set(
    storedAll([value], 28, (dyld_chained_fixups_header2, to, at) => {
      dyld_chained_fixups_header2.store(to, at);
    }),
  );
}

/** Write `value` to the start of `bytes`. Panics if `bytes` is shorter. */
export function writeStruct<T_ extends { store(to: Bytes, at: usize): void }>(bytes: Bytes, value: T_): void {
  "use inline";
  bytes.set(
    storedAll([value], 24, (bytes2, to, at) => {
      bytes2.store(to, at);
    }),
  );
}

/** Write `value` to the start of `bytes`. Panics if `bytes` is shorter. */
export function writeStruct_DyldInfoCommand(bytes: Bytes, value: Pinned<DyldInfoCommand>): void {
  "use inline";
  bytes.set(
    storedAll([value], 48, (dyld_info_command2, to, at) => {
      dyld_info_command2.store(to, at);
    }),
  );
}

/** Write `value` to the start of `bytes`. Panics if `bytes` is shorter. */
export function writeStruct2<T_ extends { store(to: Bytes, at: usize): void }>(bytes: Bytes, value: T_): void {
  "use inline";
  bytes.set(
    storedAll([value], 80, (bytes2, to, at) => {
      bytes2.store(to, at);
    }),
  );
}

/** Write `value` to the start of `bytes`. Panics if `bytes` is shorter. */
export function writeStruct3<T_ extends { store(to: Bytes, at: usize): void }>(bytes: Bytes, value: T_): void {
  "use inline";
  bytes.set(
    storedAll([value], 64, (bytes2, to, at) => {
      bytes2.store(to, at);
    }),
  );
}

/** Write `value` to the start of `bytes`. Panics if `bytes` is shorter. */
export function writeStruct_Elf64Phdr(bytes: Bytes, value: Elf64Phdr): void {
  "use inline";
  bytes.set(
    storedAll([value], 56, (elf64_Phdr, to, at) => {
      elf64_Phdr.store(to, at);
    }),
  );
}

/** Write `value` to the start of `bytes`. Panics if `bytes` is shorter. */
export function writeStruct4<T_ extends { store(to: Bytes, at: usize): void }>(bytes: Bytes, value: T_): void {
  "use inline";
  bytes.set(
    storedAll([value], 16, (bytes2, to, at) => {
      bytes2.store(to, at);
    }),
  );
}

/** Write `value` to the start of `bytes`. Panics if `bytes` is shorter. */
export function writeStruct_MachHeader64(bytes: Bytes, value: MachHeader64): void {
  "use inline";
  bytes.set(
    storedAll([value], 32, (mach_header_642, to, at) => {
      mach_header_642.store(to, at);
    }),
  );
}

/** Write `value` to the start of `bytes`. Panics if `bytes` is shorter. */
export function writeStruct_OptionalHeader64(bytes: Bytes, value: Pinned<OptionalHeader64>): void {
  "use inline";
  bytes.set(
    storedAll([value], 240, (optionalHeader64, to, at) => {
      optionalHeader64.store(to, at);
    }),
  );
}

/** Write `value` to the start of `bytes`. Panics if `bytes` is shorter. */
export function writeStruct_SectionHeader(bytes: Bytes, value: Pinned<SectionHeader>): void {
  "use inline";
  bytes.set(
    storedAll([value], 40, (sectionHeader, to, at) => {
      sectionHeader.store(to, at);
    }),
  );
}

/** Write `value` to the start of `bytes`. Panics if `bytes` is shorter. */
export function writeStruct_SegmentCommand64(bytes: Bytes, value: Pinned<SegmentCommand64>): void {
  "use inline";
  bytes.set(
    storedAll([value], 72, (segment_command_642, to, at) => {
      segment_command_642.store(to, at);
    }),
  );
}

/** Write `value` to the start of `bytes`. Panics if `bytes` is shorter. */
export function writeStruct_U32(bytes: Bytes, value: u32): void {
  bytes.set(bytesOf32(value));
}

/**
 * Round `value` up to the next multiple of `alignment`.
 *
 * Handles `alignment == 0` (returns `value` unchanged) and non-power-of-two
 * alignments. Shared by the ELF and Mach-O writers; the PE writer keeps its
 * own fallible u32/usize variants because it must validate untrusted header
 * fields and surface `BadAlignment`/`Overflow` as `pe::Error`.
 */
export function alignUp(value: u64, alignment: u64): u64 {
  "use inline";
  if (alignment === 0n) return value;
  const over: u64 = value % alignment;
  if (over === 0n) return value;
  return wrapU64(value + wrapU64(alignment - over));
}
