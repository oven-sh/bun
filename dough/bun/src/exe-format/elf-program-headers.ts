"use on demand";
import { type Bytes, bytesOf, isSame } from "../../rust/bytes.ts";
import { orNull } from "../../rust/core.ts";
import { checkedAddU64, checkedAddUsize, checkedNextMultipleOfUsize, minU64, saturatingSubU64, usizeOf } from "../../rust/integers.ts";
import { lastPositionFrom, positionFrom } from "../../rust/lists.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { load32, u64, wrapU64 } from "dough";
import { PT_LOAD } from "../ahead.ts";
import { type Elf64Ehdr, Elf64Phdr, SHN_LORESERVE, ThrownElfError, readEhdr, validateElf64Le } from "./elf.ts";
import { ImageError, ThrownImageError } from "./image.ts";
import { readStruct_Elf64Ehdr, readStruct_Elf64Phdr, readStruct_NoteHeader, writeStruct3, writeStruct_Elf64Phdr } from "./index.ts";

export function loadNoteHeader(from: Bytes, at: usize): NoteHeader {
  return new NoteHeader(load32(from, at), load32(from, at + 4), load32(from, at + 8));
}

export const PT_BUN_RESERVED: u32 = 0x6fb00001;

/** Spans the payload's segments. llvm-strip writes a second copy of a section that no single segment contains. */
export const PT_BUN_PAYLOAD: u32 = 0x6fb00002;

export const PT_NULL: u32 = 0;
export const PT_NOTE: u32 = 4;
export const PT_PHDR: u32 = 6;
const MAX_TABLE_END_OFFSET: u64 = 0x1000n;
const MAX_TABLE_SIZE: u64 = 0x1000n;
const EI_OSABI: usize = 7;
const ELFOSABI_FREEBSD: u8 = 9;
const NT_BUN_PROGRAM_HEADER_ROOM: u32 = 1;
const PN_XNUM: u16 = 0xffff;
const PROGRAM_HEADER_SIZE: usize = 56;
const PROGRAM_HEADER_ALIGNMENT: u64 = 8n;
const ROOM_NOTE_NAME: Bytes = bytesOf("Bun\u0000");

/** `PT_BUN_PAYLOAD`, data before the compiled code, the code, data after it. */
export const PAYLOAD_SEGMENT_COUNT: usize = 4;

export class ReservedSegment implements Value {
  constructor(
    readonly headerIndex: usize,
    readonly headerCount: usize,
    readonly address: u64,
  ) {}
}

export function findReservedSegment(elf: Bytes): ReservedSegment | null {
  const ehdr: Pinned<Elf64Ehdr> | null = orNull(() => readHeader(elf), ThrownImageError);
  if (ehdr === null) return null;
  const elfBytesAt = bytesAt(elf, ehdr.ePhoff, tableSize(ehdr.ePhnum));
  if (elfBytesAt === null) return null;
  const count = Math.trunc(elfBytesAt.length / 56);
  const headers = pinned(new Vec<Elf64Phdr>());
  headers.reserve(count);
  for (let i = 0; i < count; i++) headers.push(readStruct_Elf64Phdr(elfBytesAt.subarray(i * 56, (i + 1) * 56)));
  const isReserved = (header: Elf64Phdr): boolean => header.pType === PT_BUN_RESERVED;
  const elf64_Phdrs = headers.all();
  const headerIndex = positionFrom(0, elf64_Phdrs.length, i => isReserved(elf64_Phdrs[i]));
  if (headerIndex === null) return null;
  let headerCount = 0;
  for (let i = headerIndex; i < headers.length; i++) {
    if (!isReserved(headers.room[i])) break;
    headerCount++;
  }
  return new ReservedSegment(headerIndex, headerCount, headers.room[headerIndex].pVaddr);
}

export function readHeader(elf: Bytes): Pinned<Elf64Ehdr> {
  try {
    validateElf64Le(elf);
  } catch (e) {
    if (!(e instanceof ThrownElfError)) throw e;
    throw new ThrownImageError(ImageError.UnrecognizedExecutable);
  }
  const ehdr = readEhdr(elf);
  const usesExtendedNumbering = ehdr.ePhnum === PN_XNUM || ehdr.eShnum >= SHN_LORESERVE || (ehdr.eShnum === 0 && ehdr.eShoff !== 0n);
  const programHeaders = new HeaderTable(ehdr.ePhoff, ehdr.ePhnum, ehdr.ePhentsize);
  const sectionHeaders = new HeaderTable(ehdr.eShoff, ehdr.eShnum, ehdr.eShentsize);
  if (usesExtendedNumbering || !programHeaders.isInFile(elf.length) || !sectionHeaders.isInFile_2(elf.length))
    throw new ThrownImageError(ImageError.MalformedHeaders);
  return ehdr.copy();
}

export function bytesAt(bytes: Bytes, offset: u64, size: u64): Bytes | null {
  "use inline";
  const offset2 = usizeOf(offset);
  const size2 = usizeOf(size);
  if (offset2 > bytes.length) return null;
  return size2 <= bytes.length - offset2 ? bytes.subarray(offset2, offset2 + size2) : null;
}

function bytesAtMut(bytes: Bytes, offset: u64, size: u64): Bytes | null {
  "use inline";
  const offset2 = usizeOf(offset);
  const size2 = usizeOf(size);
  if (offset2 > bytes.length) return null;
  return size2 <= bytes.length - offset2 ? bytes.subarray(offset2, offset2 + size2) : null;
}

function tableSize(headerCount: usize): u64 {
  return u64(headerCount * PROGRAM_HEADER_SIZE);
}

class HeaderTable implements Value {
  constructor(
    readonly offset: u64,
    readonly count: u16,
    readonly entrySize: u16,
  ) {}

  isInFile(fileSize: usize): boolean {
    "use inline";
    const hasExpectedEntries = this.count === 0 || this.entrySize === 56;
    const size: u64 = u64(this.count) * 56n;
    const end = checkedAddU64(this.offset, size);
    return hasExpectedEntries && end !== null && end <= u64(fileSize);
  }

  isInFile_2(fileSize: usize): boolean {
    "use inline";
    const hasExpectedEntries = this.count === 0 || this.entrySize === 64;
    const size: u64 = u64(this.count) * 64n;
    const end = checkedAddU64(this.offset, size);
    return hasExpectedEntries && end !== null && end <= u64(fileSize);
  }
}

export class NoteHeader implements Value {
  constructor(
    readonly nameSize: u32,
    readonly descriptorSize: u32,
    readonly noteType: u32,
  ) {}
}

class FileExtent implements Value {
  constructor(
    readonly offset: u64,
    readonly size: u64,
  ) {}
}

class TableLocation implements Value {
  constructor(
    readonly fileOffset: u64,
    readonly capacity: usize,
    readonly address: u64 | null,
  ) {}
}

export function noteAlignment(segmentAlignment: u64): usize {
  "use inline";
  if (segmentAlignment === 8n) return 8;
  return 4;
}

export function findNoteDescriptor(notes: Bytes, alignment: usize, name: Bytes, noteType: u32): [usize, usize] | null {
  let noteStart: usize = 0;
  for (;;) {
    const nameStart = checkedAddUsize(noteStart, 12);
    if (nameStart === null) return null;
    if (!(noteStart <= nameStart && nameStart <= notes.length)) return null;
    const header = readStruct_NoteHeader(notes.subarray(noteStart, nameStart));
    const nameEnd = checkedAddUsize(nameStart, header.nameSize);
    if (nameEnd === null) return null;
    const descriptorStart = checkedNextMultipleOfUsize(nameEnd, alignment);
    if (descriptorStart === null) return null;
    const descriptorEnd = checkedAddUsize(descriptorStart, header.descriptorSize);
    if (descriptorEnd === null) return null;
    if (!(nameStart <= nameEnd && nameEnd <= notes.length)) return null;
    const noteName = notes.subarray(nameStart, nameEnd);
    if (descriptorEnd > notes.length) return null;
    if (header.noteType === noteType && isSame(noteName, name)) return [descriptorStart, descriptorEnd];
    const checkedNextMultiple = checkedNextMultipleOfUsize(descriptorEnd, alignment);
    if (checkedNextMultiple === null) return null;
    noteStart = checkedNextMultiple;
  }
}

function findRoomDescriptor(elf: Bytes, segment: Elf64Phdr): FileExtent | null {
  const notes = bytesAt(elf, segment.pOffset, segment.pFilesz);
  if (notes === null) return null;
  const descriptor = findNoteDescriptor(notes, noteAlignment(segment.pAlign), ROOM_NOTE_NAME, NT_BUN_PROGRAM_HEADER_ROOM);
  if (descriptor === null) return null;
  return new FileExtent(wrapU64(segment.pOffset + u64(descriptor[0])), u64(Math.max(descriptor[1] - descriptor[0], 0)));
}

function findTableAddress(headers: Lasting<Elf64Phdr[]>, table: FileExtent): u64 | null {
  const tableEnd = checkedAddU64(table.offset, table.size);
  if (tableEnd === null) return null;
  const result = headers.find(item => item.pType === PT_LOAD && item.pOffset === 0n && tableEnd <= item.pFilesz) ?? null;
  return result !== null ? checkedAddU64(result.pVaddr, table.offset) : null;
}

function computeRoomCapacity(room: FileExtent, osAbi: u8): usize {
  "use inline";
  const maxSize = osAbi === ELFOSABI_FREEBSD ? saturatingSubU64(MAX_TABLE_END_OFFSET, room.offset) : MAX_TABLE_SIZE;
  return usizeOf(minU64(room.size, maxSize) / u64(PROGRAM_HEADER_SIZE));
}

function findRoom(elf: Bytes, headers: Lasting<Elf64Phdr[]>): TableLocation | null {
  let room: FileExtent | null = null;
  for (const header of headers) {
    if (header.pType !== PT_NOTE) continue;
    const roomDescriptor = findRoomDescriptor(elf, header);
    if (roomDescriptor !== null) {
      room = roomDescriptor;
      break;
    }
  }
  if (room === null) return null;
  if (!(room.offset % PROGRAM_HEADER_ALIGNMENT === 0n)) return null;
  const address = findTableAddress(headers, room);
  if (address === null) return null;
  if (EI_OSABI >= elf.length) return null;
  return new TableLocation(room.offset, computeRoomCapacity(room, elf[EI_OSABI]), address);
}

export class ProgramHeaderTable implements Value {
  constructor(
    readonly headers: Inline<Pinned<Vec<Elf64Phdr>>>,
    readonly capacity: usize,
    readonly fileOffset: u64,
    readonly address: u64 | null,
    readonly previousFileOffset: u64,
    readonly previousCount: usize,
  ) {}

  static read(elf: Bytes, ehdr: Pinned<Elf64Ehdr>): Pinned<ProgramHeaderTable> {
    const headerCount = ehdr.ePhnum;
    const current = new FileExtent(ehdr.ePhoff, tableSize(headerCount));
    const elfBytesAt = bytesAt(elf, current.offset, current.size);
    if (elfBytesAt === null) throw new ThrownImageError(ImageError.MalformedHeaders);
    const count = Math.trunc(elfBytesAt.length / 56);
    const headers = pinned(new Vec<Elf64Phdr>());
    headers.reserve(count);
    for (let i = 0; i < count; i++) headers.push(readStruct_Elf64Phdr(elfBytesAt.subarray(i * 56, (i + 1) * 56)));
    const tableLocation = findRoom(elf, headers.all());
    const location =
      tableLocation !== null && tableLocation.capacity >= headerCount
        ? tableLocation
        : new TableLocation(current.offset, headerCount, findTableAddress(headers.all(), current));
    return new ProgramHeaderTable(
      headers.moved(),
      location.capacity,
      location.fileOffset,
      location.address,
      current.offset,
      /* previousCount */ headerCount,
    );
  }

  endFileOffset(this: Pinned<ProgramHeaderTable>): u64 {
    return wrapU64(this.fileOffset + tableSize(this.capacity));
  }

  insertByAddress(this: Pinned<ProgramHeaderTable>, header: Elf64Phdr): void {
    const all = this.headers.all();
    const nextByAddress = positionFrom(0, all.length, i => {
      const other = all[i];
      return (other.pType === PT_LOAD || other.pType === PT_BUN_RESERVED) && other.pVaddr > header.pVaddr;
    });
    const elf64_Phdrs = this.headers.all();
    const lastPosition = lastPositionFrom(0, elf64_Phdrs.length, i => elf64_Phdrs[i].pType === PT_LOAD);
    const afterLastLoad: usize | null = lastPosition !== null ? lastPosition + 1 : null;
    const index = nextByAddress ?? afterLastLoad ?? this.headers.length;
    this.headers.insert(index, header);
  }

  write(this: Pinned<ProgramHeaderTable>, elf: Bytes): void {
    if (this.headers.length > this.capacity) throw new ThrownImageError(ImageError.HeaderRoomExhausted);
    const ehdrBytes = bytesAt(elf, 0n, 64n);
    if (ehdrBytes === null) throw new ThrownImageError(ImageError.MalformedHeaders);
    const ehdr = readStruct_Elf64Ehdr(ehdrBytes);
    ehdr.ePhoff = this.fileOffset;
    if (this.headers.length > 0xffff) throw new ThrownImageError(ImageError.HeaderRoomExhausted);
    ehdr.ePhnum = this.headers.length;
    const previousSize = tableSize(this.previousCount);
    const elfBytesAtMut = bytesAtMut(elf, this.previousFileOffset, previousSize);
    if (elfBytesAtMut === null) throw new ThrownImageError(ImageError.MalformedHeaders);
    elfBytesAtMut.fill(0);
    const table = bytesAtMut(elf, this.fileOffset, tableSize(this.capacity));
    if (table === null) throw new ThrownImageError(ImageError.MalformedHeaders);
    table.fill(0);
    const count = Math.trunc(table.length / 56);
    const all = this.headers.all();
    const count2 = Math.min(count, all.length);
    for (let i = 0; i < count2; i++) {
      const entry = table.subarray(i * 56, (i + 1) * 56);
      const header = all[i];
      writeStruct_Elf64Phdr(entry, this.resolveTableSegment(header));
    }
    writeStruct3(elf, ehdr);
  }

  resolveTableSegment(this: Pinned<ProgramHeaderTable>, header: Elf64Phdr): Elf64Phdr {
    if (header.pType !== PT_PHDR) return header;
    const size = tableSize(this.headers.length);
    return new Elf64Phdr(
      header.pType,
      header.pFlags,
      /* pOffset */ this.fileOffset,
      this.address ?? header.pVaddr,
      this.address ?? header.pPaddr,
      /* pFilesz */ size,
      /* pMemsz */ size,
      header.pAlign,
    );
  }
}
