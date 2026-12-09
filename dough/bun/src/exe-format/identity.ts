"use on demand";
import { Buf, zeros } from "../../rust/buf.ts";
import { type Bytes, bytesOf, isSame, kept } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import { usizeOf } from "../../rust/integers.ts";
import { pinned } from "../../rust/vec.ts";
import { load16, load32, u64 } from "dough";
import { LoadCommandIterator } from "../ahead.ts";
import type { Image } from "./builtins.ts";
import { EI_CLASS, EI_DATA, ELFCLASS64, ELFDATA2LSB } from "./elf.ts";
import { PT_NOTE, findNoteDescriptor, noteAlignment } from "./elf-program-headers.ts";
import { EXECUTABLE_FORMAT_MAGIC_SIZE, ExecutableFormat, executableFormatFromMagic } from "./image.ts";
import { readStruct_DebugDirectoryEntry, readStruct_Elf64Phdr, readStruct_SectionHeader } from "./index.ts";
import { UUID } from "./macho-types.ts";
import { PE_SIGNATURE, type SectionHeader } from "./pe.ts";
import { type SectionError, ThrownSectionError } from "./section.ts";

export function loadCodeViewRecord(from: Bytes, at: usize): CodeViewRecord {
  return new CodeViewRecord(from.subarray(at, at + 4).slice(), from.subarray(at + 4, at + 4 + 16).slice(), load32(from, at + 20));
}

export function loadDebugDirectoryEntry(from: Bytes, at: usize): DebugDirectoryEntry {
  return new DebugDirectoryEntry(
    /* characteristics */ load32(from, at),
    /* timeDateStamp */ load32(from, at + 4),
    /* majorVersion */ load16(from, at + 8),
    /* minorVersion */ load16(from, at + 10),
    /* kind */ load32(from, at + 12),
    /* sizeOfData */ load32(from, at + 16),
    /* addressOfRawData */ load32(from, at + 20),
    /* pointerToRawData */ load32(from, at + 24),
  );
}

export function loadUuidCommand(from: Bytes, at: usize): UuidCommand {
  return new UuidCommand(load32(from, at), load32(from, at + 4), from.subarray(at + 8, at + 8 + 16).slice());
}

const NT_GNU_BUILD_ID: u32 = 3;
const GNU_NOTE_NAME: Bytes = bytesOf("GNU\u0000");
const PE32_PLUS_MAGIC: u16 = 523;
const IMAGE_DIRECTORY_ENTRY_DEBUG: usize = 6;
const IMAGE_DEBUG_TYPE_CODEVIEW: u32 = 2;
const CODE_VIEW_RSDS: Bytes = bytesOf("RSDS");
const MAX_HEADER_BYTES: usize = 1 << 20;

export const enum IdentityError {
  NoBuildId,
  UnrecognizedExecutable,
  Malformed,
}

function identityErrorFrom(given: SectionError): IdentityError {
  return IdentityError.Malformed;
}

const enum PeAddressing {
  File,
  Mapped,
}

export class UuidCommand implements Value {
  constructor(
    readonly cmd: u32,
    readonly cmdsize: u32,
    readonly uuid: Inline<Bytes, 16>,
  ) {}
}

export class DebugDirectoryEntry implements Value {
  constructor(
    readonly characteristics: u32,
    readonly timeDateStamp: u32,
    readonly majorVersion: u16,
    readonly minorVersion: u16,
    readonly kind: u32,
    readonly sizeOfData: u32,
    readonly addressOfRawData: u32,
    readonly pointerToRawData: u32,
  ) {}
}

export class CodeViewRecord implements Value {
  constructor(
    readonly signature: Inline<Bytes, 4>,
    readonly guid: Inline<Bytes, 16>,
    readonly age: u32,
  ) {}
}

export function findFileIdentity(file: Pinned<Image>): Bytes {
  let magic: Pinned<Buf>;
  try {
    magic = file.bytes(0, EXECUTABLE_FORMAT_MAGIC_SIZE);
  } catch (e) {
    if (!(e instanceof ThrownSectionError)) throw e;
    throw new ThrownIdentityError(IdentityError.UnrecognizedExecutable);
  }
  const executableFormat = executableFormatFromMagic(magic.bytes());
  let id: Bytes | ThrownIdentityError;
  if (executableFormat !== null && executableFormat === ExecutableFormat.Elf) {
    const result = caught(() => findElfFileIdentity(file), ThrownIdentityError);
    id = result;
  } else if (executableFormat !== null && executableFormat === ExecutableFormat.MachO) {
    const result = caught(() => findMachoFileIdentity(file), ThrownIdentityError);
    id = result;
  } else if (executableFormat !== null && executableFormat === ExecutableFormat.Pe) {
    const result = caught(() => findCodeViewGuid(file, PeAddressing.File), ThrownIdentityError);
    id = result;
  } else {
    id = new ThrownIdentityError(IdentityError.UnrecognizedExecutable);
  }
  if (id instanceof ThrownIdentityError) throw id;
  return checkIdentity(id);
}

export type LeftOutOfBuild = u32;

const LEFT_OUT_OF_BUILD_CODE_FROM_STRINGS: u32 = 1 << 1;

export function leftOutOfBuildHasCodeFromStrings(self: LeftOutOfBuild): boolean {
  return (self & LEFT_OUT_OF_BUILD_CODE_FROM_STRINGS) === 0;
}

function checkIdentity(id: Bytes): Bytes {
  "use inline";
  if (isSame(id, zeros(16))) throw new ThrownIdentityError(IdentityError.NoBuildId);
  return kept(id);
}

function toUsize(value: u64): usize {
  return usizeOf(value);
}

function readHeaders(file: Pinned<Image>, offset: usize, size: usize): Buf {
  if (size > MAX_HEADER_BYTES) throw new ThrownIdentityError(IdentityError.Malformed);
  return viaSectionError(() => file.bytes(offset, size)).moved();
}

function findElfFileIdentity(file: Pinned<Image>): Bytes {
  "use inline";
  return findInElfNotes(file, (notes, alignment, given) => findBuildId(notes, alignment));
}

function findInElfNotes(file: Pinned<Image>, find: (a: Bytes, b: usize, c: usize) => Bytes | null): Bytes {
  const header = viaSectionError(() => file.structAt_3(0));
  if (header.eIdent[EI_CLASS] !== ELFCLASS64 || header.eIdent[EI_DATA] !== ELFDATA2LSB)
    throw new ThrownIdentityError(IdentityError.UnrecognizedExecutable);
  const segmentCount = header.ePhnum;
  if (segmentCount > 0 && header.ePhentsize !== 56) throw new ThrownIdentityError(IdentityError.Malformed);
  const table = pinned(readHeaders(file, toUsize(header.ePhoff), segmentCount * 56));
  const length = table.length;
  const units = table.bytes();
  const count = Math.trunc(length / 56);
  for (let i = 0; i < count; i++) {
    const segment = readStruct_Elf64Phdr(units.subarray(i * 56, (i + 1) * 56));
    if (segment.pType !== PT_NOTE) continue;
    const offset = toUsize(segment.pOffset);
    const notes = pinned(readHeaders(file, offset, toUsize(segment.pFilesz)));
    const found = find(notes.bytes(), noteAlignment(segment.pAlign), offset);
    if (found !== null) return kept(found);
  }
  throw new ThrownIdentityError(IdentityError.NoBuildId);
}

function findBuildId(notes: Bytes, alignment: usize): Bytes | null {
  const descriptor = findNoteDescriptor(notes, alignment, GNU_NOTE_NAME, NT_GNU_BUILD_ID);
  if (descriptor === null) return null;
  const [from, to] = descriptor;
  return to - from >= 16 ? kept(notes.subarray(from, from + 16)) : null;
}

function findMachoFileIdentity(file: Pinned<Image>): Bytes {
  const header = viaSectionError(() => file.structAt_5(0));
  const commands = pinned(readHeaders(file, 32, header.sizeofcmds));
  return findUuid(header.ncmds, commands.bytes());
}

function findUuid(commandCount: u32, commands: Bytes): Bytes {
  let visitedCount: u32 = 0;
  const iterator = LoadCommandIterator.new(commandCount, commands);
  for (let command = iterator.next(); command !== null; command = iterator.next()) {
    visitedCount = (visitedCount + 1) >>> 0;
    if (command.hdr.cmd !== UUID) continue;
    const command2 = command.castUuidCommand();
    if (command2 !== null) return kept(command2.uuid);
  }
  if (visitedCount < commandCount) throw new ThrownIdentityError(IdentityError.Malformed);
  throw new ThrownIdentityError(IdentityError.NoBuildId);
}

function findCodeViewGuid(pe: Pinned<Image>, addressing: PeAddressing): Bytes {
  const dosHeader = viaSectionError(() => pe.structAtDOSHeader(0));
  const peHeaderOffset = dosHeader.eLfanew;
  const peHeader = viaSectionError(() => pe.structAtPEHeader(peHeaderOffset));
  const optionalHeaderSize = peHeader.sizeOfOptionalHeader;
  if (peHeader.signature !== PE_SIGNATURE || optionalHeaderSize < 240) throw new ThrownIdentityError(IdentityError.UnrecognizedExecutable);
  const optionalHeaderOffset = peHeaderOffset + 24;
  const optionalHeader = viaSectionError(() => pe.structAtOptionalHeader64(optionalHeaderOffset));
  if (optionalHeader.magic !== PE32_PLUS_MAGIC) throw new ThrownIdentityError(IdentityError.UnrecognizedExecutable);
  const directory = optionalHeader.dataDirectories[IMAGE_DIRECTORY_ENTRY_DEBUG];
  if (optionalHeader.numberOfRvaAndSizes <= IMAGE_DIRECTORY_ENTRY_DEBUG || directory.size === 0)
    throw new ThrownIdentityError(IdentityError.NoBuildId);
  let directoryOffset: usize;
  if (addressing === PeAddressing.Mapped) {
    directoryOffset = directory.virtualAddress;
  } else {
    const sections = pinned(readHeaders(pe, optionalHeaderOffset + optionalHeaderSize, peHeader.numberOfSections * 40));
    directoryOffset = findFileOffset(sections.bytes(), directory.virtualAddress);
  }
  const entries = pinned(readHeaders(pe, directoryOffset, directory.size));
  const length = entries.length;
  const units = entries.bytes();
  const count = Math.trunc(length / 28);
  for (let i = 0; i < count; i++) {
    const entry = readStruct_DebugDirectoryEntry(units.subarray(i * 28, (i + 1) * 28));
    if (entry.kind !== IMAGE_DEBUG_TYPE_CODEVIEW || entry.sizeOfData < 24) continue;
    const recordOffset = addressing === PeAddressing.Mapped ? entry.addressOfRawData : entry.pointerToRawData;
    const record = viaSectionError(() => pe.structAt(recordOffset));
    if (isSame(record.signature, CODE_VIEW_RSDS)) return kept(record.guid);
  }
  throw new ThrownIdentityError(IdentityError.NoBuildId);
}

function findFileOffset(sections: Bytes, rva: u32): usize {
  const count = Math.trunc(sections.length / 40);
  let found: usize | null = null;
  for (let i = 0; i < count; i++) {
    const f = (section: Pinned<SectionHeader>): usize | null => {
      if (rva < section.virtualAddress) return null;
      const offsetInSection = rva - section.virtualAddress;
      const size = Math.max(section.virtualSize, section.sizeOfRawData);
      return offsetInSection < size ? section.pointerToRawData + offsetInSection : null;
    };
    const x = f(readStruct_SectionHeader(sections.subarray(i * 40, (i + 1) * 40)));
    if (x !== null) {
      found = x;
      break;
    }
  }
  if (found === null) throw new ThrownIdentityError(IdentityError.Malformed);
  return found;
}

export class ThrownIdentityError {
  constructor(readonly error: IdentityError) {}
}

function viaSectionError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownSectionError)) throw e;
    throw new ThrownIdentityError(identityErrorFrom(e.error));
  }
}
