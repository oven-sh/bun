"use on demand";
import { Buf, bytesOf64, listed } from "../../rust/buf.ts";
import { type Bytes, isSame } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX } from "../../rust/core.ts";
import { Formatter } from "../../rust/formatting.ts";
import { checkedAddU32 } from "../../rust/integers.ts";
import { allFrom, positionFrom } from "../../rust/lists.ts";
import { addBits, loadedAll } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, int, load16, load32, load64, store16, store32, store64, u64, wrapU64 } from "dough";
import { fileWriterWriteAll } from "../common/answers.ts";
import { ThrownExeFormatErrorError, errorFromTrue } from "./error.ts";
import { readStruct_SectionHeader, writeStruct_SectionHeader } from "./index.ts";
import { makeRoomForASectionHeader } from "./pe-ranges.ts";
import { getOptionalHeaderMut, getPeHeaderMut, recomputePeChecksum } from "../model/exe-format/pe.ts";
import type { FileWriter } from "../sys/index.ts";

const ADD_BUN_SECTION_TABLE: Bytes = listed([ch("."), ch("b"), ch("u"), ch("n"), 0, 0, 0, 0]);

export function loadDOSHeader(from: Bytes, at: usize): DOSHeader {
  return new DOSHeader(
    /* eMagic */ load16(from, at),
    /* eCblp */ load16(from, at + 2),
    /* eCp */ load16(from, at + 4),
    /* eCrlc */ load16(from, at + 6),
    /* eCparhdr */ load16(from, at + 8),
    /* eMinalloc */ load16(from, at + 10),
    /* eMaxalloc */ load16(from, at + 12),
    /* eSs */ load16(from, at + 14),
    /* eSp */ load16(from, at + 16),
    /* eCsum */ load16(from, at + 18),
    /* eIp */ load16(from, at + 20),
    /* eCs */ load16(from, at + 22),
    /* eLfarlc */ load16(from, at + 24),
    /* eOvno */ load16(from, at + 26),
    /* eRes */ [load16(from, at + 28), load16(from, at + 28 + 2), load16(from, at + 28 + 4), load16(from, at + 28 + 6)],
    /* eOemid */ load16(from, at + 36),
    /* eOeminfo */ load16(from, at + 38),
    /* eRes2 */ loadedAll<u16>(from.subarray(at + 40, at + 40 + 20), 2, (from: Bytes, at: usize): u16 => load16(from, at)).slice(),
    /* eLfanew */ load32(from, at + 60),
  );
}

function loadDataDirectory(from: Bytes, at: usize): DataDirectory {
  return new DataDirectory(load32(from, at), load32(from, at + 4));
}

export function loadOptionalHeader64(from: Bytes, at: usize): OptionalHeader64 {
  return new OptionalHeader64(
    /* magic */ load16(from, at),
    /* majorLinkerVersion */ from[at + 2],
    /* minorLinkerVersion */ from[at + 3],
    /* sizeOfCode */ load32(from, at + 4),
    /* sizeOfInitializedData */ load32(from, at + 8),
    /* sizeOfUninitializedData */ load32(from, at + 12),
    /* addressOfEntryPoint */ load32(from, at + 16),
    /* baseOfCode */ load32(from, at + 20),
    /* imageBase */ load64(from, at + 24),
    /* sectionAlignment */ load32(from, at + 32),
    /* fileAlignment */ load32(from, at + 36),
    /* majorOperatingSystemVersion */ load16(from, at + 40),
    /* minorOperatingSystemVersion */ load16(from, at + 42),
    /* majorImageVersion */ load16(from, at + 44),
    /* minorImageVersion */ load16(from, at + 46),
    /* majorSubsystemVersion */ load16(from, at + 48),
    /* minorSubsystemVersion */ load16(from, at + 50),
    /* win32VersionValue */ load32(from, at + 52),
    /* sizeOfImage */ load32(from, at + 56),
    /* sizeOfHeaders */ load32(from, at + 60),
    /* checksum */ load32(from, at + 64),
    /* subsystem */ load16(from, at + 68),
    /* dllCharacteristics */ load16(from, at + 70),
    /* sizeOfStackReserve */ load64(from, at + 72),
    /* sizeOfStackCommit */ load64(from, at + 80),
    /* sizeOfHeapReserve */ load64(from, at + 88),
    /* sizeOfHeapCommit */ load64(from, at + 96),
    load32(from, at + 104),
    /* numberOfRvaAndSizes */ load32(from, at + 108),
    /* dataDirectories */ loadedAll<DataDirectory>(from.subarray(at + 112, at + 112 + 128), 8, (from: Bytes, at: usize): DataDirectory =>
      loadDataDirectory(from, at),
    ).slice(),
  );
}

export function loadPEHeader(from: Bytes, at: usize): PEHeader {
  return new PEHeader(
    /* signature */ load32(from, at),
    /* machine */ load16(from, at + 4),
    /* numberOfSections */ load16(from, at + 6),
    /* timeDateStamp */ load32(from, at + 8),
    /* pointerToSymbolTable */ load32(from, at + 12),
    /* numberOfSymbols */ load32(from, at + 16),
    /* sizeOfOptionalHeader */ load16(from, at + 20),
    /* characteristics */ load16(from, at + 22),
  );
}

export function loadSectionHeader(from: Bytes, at: usize): SectionHeader {
  return new SectionHeader(
    /* name */ from.subarray(at, at + 8).slice(),
    /* virtualSize */ load32(from, at + 8),
    /* virtualAddress */ load32(from, at + 12),
    /* sizeOfRawData */ load32(from, at + 16),
    /* pointerToRawData */ load32(from, at + 20),
    /* pointerToRelocations */ load32(from, at + 24),
    /* pointerToLineNumbers */ load32(from, at + 28),
    /* numberOfRelocations */ load16(from, at + 32),
    /* numberOfLineNumbers */ load16(from, at + 34),
    /* characteristics */ load32(from, at + 36),
  );
}

export function FromFrom(error: PeError): string {
  switch (error) {
    case PeError.OutOfBounds:
      return "OutOfBounds";
    case PeError.BadAlignment:
      return "BadAlignment";
    case PeError.Overflow:
      return "Overflow";
    case PeError.InvalidPEFile:
      return "InvalidPEFile";
    case PeError.InvalidDOSSignature:
      return "InvalidDOSSignature";
    case PeError.InvalidPESignature:
      return "InvalidPESignature";
    case PeError.UnsupportedPEFormat:
      return "UnsupportedPEFormat";
    case PeError.InsufficientHeaderSpace:
      return "InsufficientHeaderSpace";
    case PeError.TooManySections:
      return "TooManySections";
    case PeError.SectionExists:
      return "SectionExists";
    case PeError.InvalidSecurityDirectory:
      return "InvalidSecurityDirectory";
    case PeError.SecurityDirInsideImage:
      return "SecurityDirInsideImage";
    default:
      return "UnexpectedOverlayPresent";
  }
}

export function errorFmt(self: PeError, formatter: Formatter): true | null {
  switch (self) {
    case PeError.OutOfBounds:
      formatter.add("OutOfBounds");
      return true;
    case PeError.BadAlignment:
      formatter.add("BadAlignment");
      return true;
    case PeError.Overflow:
      formatter.add("Overflow");
      return true;
    case PeError.InvalidPEFile:
      formatter.add("InvalidPEFile");
      return true;
    case PeError.InvalidDOSSignature:
      formatter.add("InvalidDOSSignature");
      return true;
    case PeError.InvalidPESignature:
      formatter.add("InvalidPESignature");
      return true;
    case PeError.UnsupportedPEFormat:
      formatter.add("UnsupportedPEFormat");
      return true;
    case PeError.InsufficientHeaderSpace:
      formatter.add("InsufficientHeaderSpace");
      return true;
    case PeError.TooManySections:
      formatter.add("TooManySections");
      return true;
    case PeError.SectionExists:
      formatter.add("SectionExists");
      return true;
    case PeError.InvalidSecurityDirectory:
      formatter.add("InvalidSecurityDirectory");
      return true;
    case PeError.SecurityDirInsideImage:
      formatter.add("SecurityDirInsideImage");
      return true;
    default:
      formatter.add("UnexpectedOverlayPresent");
      return true;
  }
}

export const enum PeError {
  OutOfBounds,
  BadAlignment,
  Overflow,
  InvalidPEFile,
  InvalidDOSSignature,
  InvalidPESignature,
  UnsupportedPEFormat,
  InsufficientHeaderSpace,
  TooManySections,
  SectionExists,
  InvalidSecurityDirectory,
  SecurityDirInsideImage,
  UnexpectedOverlayPresent,
}

/** Windows PE Binary manipulation for codesigning standalone executables */
export class PEFile implements Value {
  constructor(
    readonly data: Inline<Pinned<Buf>>,
    readonly peHeaderOffset: usize,
    readonly sectionHeadersOffset: usize,
    public numSections: u16,
  ) {}

  getSectionHeaders(this: Pinned<PEFile>): Lasting<Pinned<SectionHeader>[]> {
    const start = this.sectionHeadersOffset;
    const size = 40 * this.numSections;
    const to = start + size;
    if (!(start <= to && to <= this.data.length)) throw new ThrownPeError(PeError.OutOfBounds);
    const bytes = this.data.room.subarray(start, to);
    return loadedAll<Pinned<SectionHeader>>(bytes, 40, (from, at) => loadSectionHeader(from, at));
  }

  static init(peData: Bytes): Pinned<PEFile> {
    // 1. Reserve capacity as before
    const data = pinned(new Buf(peData.length + 0x10000));
    data.add(peData);
    const layout = PEFile.layoutOf(data.bytes());
    return PEFile.fromLayout(data, layout);
  }

  static layoutOf(data: Bytes): PELayout {
    // 2. Validate DOS header
    if (data.length < 64) throw new ThrownPeError(PeError.InvalidPEFile);
    const dosHeader = viewAt_DOSHeader(data, 0);
    if (dosHeader.eMagic !== DOS_SIGNATURE) throw new ThrownPeError(PeError.InvalidDOSSignature);
    // Bound e_lfanew against file size, not 0x1000
    if (dosHeader.eLfanew < 64) throw new ThrownPeError(PeError.InvalidPEFile);
    if (dosHeader.eLfanew > Math.max(data.length - 24, 0)) throw new ThrownPeError(PeError.InvalidPEFile);
    // 3. Read PE header
    const peOff = dosHeader.eLfanew;
    const peHeader = viewAt_PEHeader(data, peOff);
    if (peHeader.signature !== PE_SIGNATURE) throw new ThrownPeError(PeError.InvalidPESignature);
    // 4. Compute optional_header_offset
    const optionalHeaderOffset = peOff + 24;
    if (data.length < optionalHeaderOffset + peHeader.sizeOfOptionalHeader) throw new ThrownPeError(PeError.InvalidPEFile);
    if (peHeader.sizeOfOptionalHeader < 240) throw new ThrownPeError(PeError.InvalidPEFile);
    // 5. Read optional header
    const { sizeOfOptionalHeader, numberOfSections } = peHeader;
    const optionalHeader = viewAt(data, optionalHeaderOffset);
    if (optionalHeader.magic !== OPTIONAL_HEADER_MAGIC_64) throw new ThrownPeError(PeError.UnsupportedPEFormat);
    // Validate file_alignment and section_alignment
    if (!isPow2(optionalHeader.fileAlignment) || !isPow2(optionalHeader.sectionAlignment)) throw new ThrownPeError(PeError.BadAlignment);
    // If section_alignment < 4096, then file_alignment == section_alignment
    if (optionalHeader.sectionAlignment < 0x1000 && optionalHeader.fileAlignment !== optionalHeader.sectionAlignment)
      throw new ThrownPeError(PeError.InvalidPEFile);
    // 6. Compute section_headers_offset
    const sectionHeadersOffset = optionalHeaderOffset + sizeOfOptionalHeader;
    // PE limit
    if (numberOfSections > 96) throw new ThrownPeError(PeError.TooManySections);
    const sectionHeadersSize = 40 * numberOfSections;
    if (data.length < sectionHeadersOffset + sectionHeadersSize) throw new ThrownPeError(PeError.InvalidPEFile);
    // 7. Validate each section's aligned virtual extent up front.
    const sectionAlignment = optionalHeader.sectionAlignment;
    for (let i = 0; i < numberOfSections; i++) {
      const shOff = sectionHeadersOffset + i * 40;
      const section = readStruct_SectionHeader(data.subarray(shOff));
      const vsEffective = Math.max(section.virtualSize, section.sizeOfRawData);
      if (checkedAddU32(section.virtualAddress, alignUpU32(vsEffective, sectionAlignment)) === null)
        throw new ThrownPeError(PeError.Overflow);
    }
    return new PELayout(
      /* peHeaderOffset */ dosHeader.eLfanew,
      optionalHeaderOffset,
      sectionHeadersOffset,
      /* numSections */ numberOfSections,
    );
  }

  static fromLayout(data: Pinned<Buf>, layout: PELayout): Pinned<PEFile> {
    "use inline";
    return new PEFile(data.moved(), layout.peHeaderOffset, layout.sectionHeadersOffset, layout.numSections);
  }

  /** Strip Authenticode signatures from the PE file */
  stripAuthenticode(this: Pinned<PEFile>): void {
    const opt = getOptionalHeaderMut(this);
    // Read Security directory (index 4)
    const security = opt.dataDirectories[IMAGE_DIRECTORY_ENTRY_SECURITY];
    // file offset (not RVA)
    const { virtualAddress: secOffU32, size: secSizeU32 } = security;
    // nothing to strip
    if (secOffU32 === 0 || secSizeU32 === 0) return;
    // Compute last_file_end from sections (reuse cached or recompute)
    let lastRawEnd: u32 = 0;
    const sections = this.getSectionHeaders();
    for (const s of sections) {
      const end = (s.pointerToRawData + s.sizeOfRawData) >>> 0;
      if (end > lastRawEnd) lastRawEnd = end;
    }
    const fileLen = this.data.length;
    if (secOffU32 >= fileLen || secSizeU32 === 0) throw new ThrownPeError(PeError.InvalidSecurityDirectory);
    if (secOffU32 < lastRawEnd) throw new ThrownPeError(PeError.SecurityDirInsideImage);
    // Remove certificate plus 8-byte padding at tail
    const endRaw = alignUpUsize(secOffU32 + secSizeU32, 8);
    if (endRaw > fileLen) throw new ThrownPeError(PeError.InvalidSecurityDirectory);
    if (endRaw === fileLen) {
      this.data.truncate(secOffU32);
    } else {
      const tailLen = fileLen - endRaw;
      // Use copy_within for potentially overlapping memory regions
      this.data.room.copyWithin(secOffU32, endRaw, fileLen);
      this.data.truncate(secOffU32 + tailLen);
    }
    const optAfter = getOptionalHeaderMut(this);
    // Zero Security directory entry
    optAfter.dataDirectories[IMAGE_DIRECTORY_ENTRY_SECURITY] = new DataDirectory(0, 0);
    optAfter.dllCharacteristics &= ~IMAGE_DLLCHARACTERISTICS_FORCE_INTEGRITY & 0xffff;
    // Recompute checksum (recommended)
    recomputePeChecksum(this);
    // After strip, ensure no remaining overlay beyond last section
    const afterStripLen = this.data.length;
    if (lastRawEnd < afterStripLen) throw new ThrownPeError(PeError.UnexpectedOverlayPresent);
  }

  /** Recompute PE checksum according to Windows spec */
  recomputePeChecksum(this: Pinned<PEFile>): void {
    // Zero checksum field before summing
    getOptionalHeaderMut(this).checksum = 0;
    const data = this.data.bytes();
    let sum: u64 = 0n;
    let i: usize = 0;
    // Sum 16-bit words
    while (i + 1 < data.length) {
      const w = data[i] | (data[i + 1] << 8);
      sum = wrapU64(sum + u64(w));
      // fold periodically
      sum = (sum & 0xffffn) + (sum >> 16n);
      i += 2;
    }
    // Odd trailing byte
    if ((data.length & 1) !== 0) sum = wrapU64(sum + u64(data[data.length - 1]));
    // Fold to 16 bits, then add file length (no fold after: result is 32-bit).
    sum = (sum & 0xffffn) + (sum >> 16n);
    sum = (sum & 0xffffn) + (sum >> 16n);
    const finalSum = (int(sum & 0xffffffffn) + (data.length >>> 0)) >>> 0;
    getOptionalHeaderMut(this).checksum = finalSum;
  }

  /**
   * `addBunSection` puts the section behind every other one in the headers, in the file and in memory. Where
   * something has been put behind it since, it stays and the file is refused.
   */
  removeBunSection(this: Pinned<PEFile>): void {
    const sections = this.getSectionHeaders();
    // Compare all 8 bytes exactly
    const isBunSection = (section: Pinned<SectionHeader>): boolean => isSame(section.name.subarray(0, 8), BUN_SECTION_NAME);
    const position = positionFrom(0, sections.length, i => isBunSection(sections[i]));
    if (position === null) return;
    const rawStart = sections[position].pointerToRawData;
    const address = sections[position].virtualAddress;
    const isInFront = (section: Pinned<SectionHeader>): boolean => {
      const rawEnd: u64 = u64(section.pointerToRawData) + u64(section.sizeOfRawData);
      return rawEnd <= u64(rawStart) && section.virtualAddress < address;
    };
    const isLast = position + 1 === sections.length && allFrom(0, position, i => isInFront(sections[i]));
    if (!isLast || rawStart > this.data.length) throw new ThrownPeError(PeError.SectionExists);
    this.data.truncate(rawStart);
    const headerStart = this.sectionHeadersOffset + 40 * position;
    const to = headerStart + 40;
    this.data.room.fill(0, headerStart, to);
    const peheader = getPeHeaderMut(this);
    peheader.numberOfSections = (peheader.numberOfSections - 1) & 0xffff;
    this.numSections = (this.numSections - 1) & 0xffff;
  }

  /** The least PointerToRawData among the sections that have data in the file. Without any: the end of the file. */
  firstRawData(this: Pinned<PEFile>): u32 {
    const endOfFile = this.data.length;
    const all = this.getSectionHeaders();
    let sum: u32 = endOfFile;
    for (const item of all) {
      if (item.sizeOfRawData <= 0) continue;
      sum = Math.min(sum, item.pointerToRawData);
    }
    return sum;
  }

  /** Add a new section to the PE file for storing Bun module data */
  addBunSection(this: Pinned<PEFile>, dataToEmbed: Bytes, holdsCode: boolean): void {
    // 1. Strip Authenticode (before any addition)
    this.stripAuthenticode();
    // 2. Read the alignments
    const opt = getOptionalHeaderMut(this);
    const { fileAlignment, sectionAlignment } = opt;
    // 3. A template that is itself a compiled executable gives up its payload
    this.removeBunSection();
    // Check if we can add another section
    // PE limit
    if (this.numSections >= 96) throw new ThrownPeError(PeError.TooManySections);
    // 4. Compute header slack requirement
    const newHeadersEnd = this.sectionHeadersOffset + 40 * (this.numSections + 1);
    const newSizeOfHeaders = alignUpU32(newHeadersEnd, fileAlignment);
    // Where the data of the first section begins right behind the table, all data moves back.
    if (newSizeOfHeaders > this.firstRawData()) {
      try {
        makeRoomForASectionHeader(this);
      } catch (e) {
        if (!(e instanceof ThrownExeFormatErrorError)) throw e;
        throw new ThrownPeError(PeError.InsufficientHeaderSpace);
      }
    }
    const firstRaw = this.firstRawData();
    if (newSizeOfHeaders > firstRaw) throw new ThrownPeError(PeError.InsufficientHeaderSpace);
    const sectionHeaders = this.getSectionHeaders();
    // 5. Placement calculations
    // Recompute last_file_end and last_va_end after strip
    let lastFileEnd: u32 = 0;
    let lastVaEnd: u32 = 0;
    for (const section of sectionHeaders) {
      const fileEnd = (section.pointerToRawData + section.sizeOfRawData) >>> 0;
      if (fileEnd > lastFileEnd) lastFileEnd = fileEnd;
      // Use effective virtual size (max of virtual_size and size_of_raw_data)
      const vsEffective = Math.max(section.virtualSize, section.sizeOfRawData);
      const vaEnd = (section.virtualAddress + alignUpU32(vsEffective, sectionAlignment)) >>> 0;
      if (vaEnd > lastVaEnd) lastVaEnd = vaEnd;
    }
    // Check for overflow before adding 8
    if (dataToEmbed.length > 0xfffffff7) throw new ThrownPeError(PeError.Overflow);
    // 8 for LE length prefix
    const payloadLen = dataToEmbed.length + 8;
    const rawSize = alignUpU32(payloadLen, fileAlignment);
    const newVa = alignUpU32(lastVaEnd, sectionAlignment);
    const newRaw = alignUpU32(lastFileEnd, fileAlignment);
    // 6. Resize & zero only the new section area
    const newFileSize = newRaw + rawSize;
    this.data.resize(newFileSize, 0);
    this.data.room.fill(0, newRaw, newFileSize);
    // 7. Write the new SectionHeader by byte copy
    const sh = pinned(
      new SectionHeader(
        /* name */ ADD_BUN_SECTION_TABLE.slice(),
        /* virtualSize */ payloadLen,
        /* virtualAddress */ newVa,
        /* sizeOfRawData */ rawSize,
        /* pointerToRawData */ newRaw,
        /* pointerToRelocations */ 0,
        /* pointerToLineNumbers */ 0,
        /* numberOfRelocations */ 0,
        /* numberOfLineNumbers */ 0,
        /* characteristics */ IMAGE_SCN_CNT_INITIALIZED_DATA | IMAGE_SCN_MEM_READ | (holdsCode ? IMAGE_SCN_MEM_EXECUTE : 0),
      ),
    );
    const newShOff = this.sectionHeadersOffset + 40 * this.numSections;
    // Bounds check against first_raw (not file length)
    if (newShOff + 40 > firstRaw) throw new ThrownPeError(PeError.InsufficientHeaderSpace);
    writeStruct_SectionHeader(this.data.room.subarray(newShOff, this.data.length), sh);
    // 8. Write payload
    // At data[new_raw ..]: write u64 LE length prefix, then data
    this.data.room.set(bytesOf64(u64(dataToEmbed.length)), newRaw);
    this.data.room.set(dataToEmbed, newRaw + 8);
    // 9. Update headers
    const peheader = getPeHeaderMut(this);
    peheader.numberOfSections = (peheader.numberOfSections + 1) & 0xffff;
    this.numSections = (this.numSections + 1) & 0xffff;
    const optAfter = getOptionalHeaderMut(this);
    optAfter.sizeOfHeaders = Math.max(newSizeOfHeaders, optAfter.sizeOfHeaders);
    // Calculate size_of_image: aligned end of last section
    const sectionVaEnd = (newVa + sh.virtualSize) >>> 0;
    optAfter.sizeOfImage = alignUpU32(sectionVaEnd, optAfter.sectionAlignment);
    // Security directory must be zero (signature invalidated by change)
    optAfter.dataDirectories[IMAGE_DIRECTORY_ENTRY_SECURITY] = new DataDirectory(0, 0);
    // Do not touch size_of_initialized_data (leave as is)
    // 10. Recompute checksum (recommended)
    recomputePeChecksum(this);
  }

  /** Write the modified PE file */
  write(this: Pinned<PEFile>, writer: Ref<FileWriter>): void {
    if (fileWriterWriteAll(writer, this.data.bytes()) === null) throw new ThrownExeFormatErrorError(errorFromTrue(true));
  }

  len(this: Pinned<PEFile>): usize {
    return this.data.length;
  }
}

export class PELayout implements Value {
  constructor(
    readonly peHeaderOffset: usize,
    readonly optionalHeaderOffset: usize,
    readonly sectionHeadersOffset: usize,
    readonly numSections: u16,
  ) {}
}

export class DOSHeader implements Value {
  constructor(
    readonly eMagic: u16,
    readonly eCblp: u16,
    readonly eCp: u16,
    readonly eCrlc: u16,
    readonly eCparhdr: u16,
    readonly eMinalloc: u16,
    readonly eMaxalloc: u16,
    readonly eSs: u16,
    readonly eSp: u16,
    readonly eCsum: u16,
    readonly eIp: u16,
    readonly eCs: u16,
    readonly eLfarlc: u16,
    readonly eOvno: u16,
    readonly eRes: [u16, u16, u16, u16],
    readonly eOemid: u16,
    readonly eOeminfo: u16,
    readonly eRes2: Inline<Lasting<u16[]>, 10>,
    readonly eLfanew: u32,
  ) {}
}

export class PEHeader implements Value {
  constructor(
    public signature: u32,
    readonly machine: u16,
    public numberOfSections: u16,
    readonly timeDateStamp: u32,
    readonly pointerToSymbolTable: u32,
    readonly numberOfSymbols: u32,
    readonly sizeOfOptionalHeader: u16,
    readonly characteristics: u16,
  ) {}

  moved(): PEHeader {
    return new PEHeader(
      this.signature,
      this.machine,
      this.numberOfSections,
      this.timeDateStamp,
      this.pointerToSymbolTable,
      this.numberOfSymbols,
      this.sizeOfOptionalHeader,
      this.characteristics,
    );
  }

  copy(): PEHeader {
    return new PEHeader(
      this.signature,
      this.machine,
      this.numberOfSections,
      this.timeDateStamp,
      this.pointerToSymbolTable,
      this.numberOfSymbols,
      this.sizeOfOptionalHeader,
      this.characteristics,
    );
  }

  store(this: Pinned<PEHeader>, to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.signature) >>> 0);
    store16(to, at + 4, load16(to, at + 4) | this.machine);
    store16(to, at + 6, load16(to, at + 6) | this.numberOfSections);
    store32(to, at + 8, (load32(to, at + 8) | this.timeDateStamp) >>> 0);
    store32(to, at + 12, (load32(to, at + 12) | this.pointerToSymbolTable) >>> 0);
    store32(to, at + 16, (load32(to, at + 16) | this.numberOfSymbols) >>> 0);
    store16(to, at + 20, load16(to, at + 20) | this.sizeOfOptionalHeader);
    store16(to, at + 22, load16(to, at + 22) | this.characteristics);
  }
}

export class OptionalHeader64 implements Value {
  constructor(
    readonly magic: u16,
    readonly majorLinkerVersion: u8,
    readonly minorLinkerVersion: u8,
    readonly sizeOfCode: u32,
    readonly sizeOfInitializedData: u32,
    readonly sizeOfUninitializedData: u32,
    readonly addressOfEntryPoint: u32,
    readonly baseOfCode: u32,
    readonly imageBase: u64,
    readonly sectionAlignment: u32,
    readonly fileAlignment: u32,
    readonly majorOperatingSystemVersion: u16,
    readonly minorOperatingSystemVersion: u16,
    readonly majorImageVersion: u16,
    readonly minorImageVersion: u16,
    readonly majorSubsystemVersion: u16,
    readonly minorSubsystemVersion: u16,
    readonly win32VersionValue: u32,
    public sizeOfImage: u32,
    public sizeOfHeaders: u32,
    public checksum: u32,
    public subsystem: u16,
    public dllCharacteristics: u16,
    readonly sizeOfStackReserve: u64,
    readonly sizeOfStackCommit: u64,
    readonly sizeOfHeapReserve: u64,
    readonly sizeOfHeapCommit: u64,
    readonly loaderFlags: u32,
    readonly numberOfRvaAndSizes: u32,
    readonly dataDirectories: Inline<Lasting<DataDirectory[]>, 16>,
  ) {}

  moved(): OptionalHeader64 {
    return new OptionalHeader64(
      this.magic,
      this.majorLinkerVersion,
      this.minorLinkerVersion,
      this.sizeOfCode,
      this.sizeOfInitializedData,
      this.sizeOfUninitializedData,
      this.addressOfEntryPoint,
      this.baseOfCode,
      this.imageBase,
      this.sectionAlignment,
      this.fileAlignment,
      this.majorOperatingSystemVersion,
      this.minorOperatingSystemVersion,
      this.majorImageVersion,
      this.minorImageVersion,
      this.majorSubsystemVersion,
      this.minorSubsystemVersion,
      this.win32VersionValue,
      this.sizeOfImage,
      this.sizeOfHeaders,
      this.checksum,
      this.subsystem,
      this.dllCharacteristics,
      this.sizeOfStackReserve,
      this.sizeOfStackCommit,
      this.sizeOfHeapReserve,
      this.sizeOfHeapCommit,
      this.loaderFlags,
      this.numberOfRvaAndSizes,
      this.dataDirectories.slice(),
    );
  }

  copy(): OptionalHeader64 {
    return new OptionalHeader64(
      this.magic,
      this.majorLinkerVersion,
      this.minorLinkerVersion,
      this.sizeOfCode,
      this.sizeOfInitializedData,
      this.sizeOfUninitializedData,
      this.addressOfEntryPoint,
      this.baseOfCode,
      this.imageBase,
      this.sectionAlignment,
      this.fileAlignment,
      this.majorOperatingSystemVersion,
      this.minorOperatingSystemVersion,
      this.majorImageVersion,
      this.minorImageVersion,
      this.majorSubsystemVersion,
      this.minorSubsystemVersion,
      this.win32VersionValue,
      this.sizeOfImage,
      this.sizeOfHeaders,
      this.checksum,
      this.subsystem,
      this.dllCharacteristics,
      this.sizeOfStackReserve,
      this.sizeOfStackCommit,
      this.sizeOfHeapReserve,
      this.sizeOfHeapCommit,
      this.loaderFlags,
      this.numberOfRvaAndSizes,
      this.dataDirectories.slice(),
    );
  }

  store(this: Pinned<OptionalHeader64>, to: Bytes, at: usize): void {
    store16(to, at, load16(to, at) | this.magic);
    to[at + 2] |= this.majorLinkerVersion;
    to[at + 3] |= this.minorLinkerVersion;
    store32(to, at + 4, (load32(to, at + 4) | this.sizeOfCode) >>> 0);
    store32(to, at + 8, (load32(to, at + 8) | this.sizeOfInitializedData) >>> 0);
    store32(to, at + 12, (load32(to, at + 12) | this.sizeOfUninitializedData) >>> 0);
    store32(to, at + 16, (load32(to, at + 16) | this.addressOfEntryPoint) >>> 0);
    store32(to, at + 20, (load32(to, at + 20) | this.baseOfCode) >>> 0);
    store64(to, at + 24, load64(to, at + 24) | this.imageBase);
    store32(to, at + 32, (load32(to, at + 32) | this.sectionAlignment) >>> 0);
    store32(to, at + 36, (load32(to, at + 36) | this.fileAlignment) >>> 0);
    store16(to, at + 40, load16(to, at + 40) | this.majorOperatingSystemVersion);
    store16(to, at + 42, load16(to, at + 42) | this.minorOperatingSystemVersion);
    store16(to, at + 44, load16(to, at + 44) | this.majorImageVersion);
    store16(to, at + 46, load16(to, at + 46) | this.minorImageVersion);
    store16(to, at + 48, load16(to, at + 48) | this.majorSubsystemVersion);
    store16(to, at + 50, load16(to, at + 50) | this.minorSubsystemVersion);
    store32(to, at + 52, (load32(to, at + 52) | this.win32VersionValue) >>> 0);
    store32(to, at + 56, (load32(to, at + 56) | this.sizeOfImage) >>> 0);
    store32(to, at + 60, (load32(to, at + 60) | this.sizeOfHeaders) >>> 0);
    store32(to, at + 64, (load32(to, at + 64) | this.checksum) >>> 0);
    store16(to, at + 68, load16(to, at + 68) | this.subsystem);
    store16(to, at + 70, load16(to, at + 70) | this.dllCharacteristics);
    store64(to, at + 72, load64(to, at + 72) | this.sizeOfStackReserve);
    store64(to, at + 80, load64(to, at + 80) | this.sizeOfStackCommit);
    store64(to, at + 88, load64(to, at + 88) | this.sizeOfHeapReserve);
    store64(to, at + 96, load64(to, at + 96) | this.sizeOfHeapCommit);
    store32(to, at + 104, (load32(to, at + 104) | this.loaderFlags) >>> 0);
    store32(to, at + 108, (load32(to, at + 108) | this.numberOfRvaAndSizes) >>> 0);
    for (let i = 0; i < this.dataDirectories.length; i++) this.dataDirectories[i].store(to, at + 112 + i * 8);
  }
}

export class DataDirectory implements Value {
  constructor(
    readonly virtualAddress: u32,
    readonly size: u32,
  ) {}

  withSize(value: u32): DataDirectory {
    "use inline";
    return new DataDirectory(this.virtualAddress, value);
  }

  store(to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.virtualAddress) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.size) >>> 0);
  }
}

export class SectionHeader implements Value {
  constructor(
    readonly name: Inline<Bytes, 8>,
    public virtualSize: u32,
    readonly virtualAddress: u32,
    public sizeOfRawData: u32,
    public pointerToRawData: u32,
    readonly pointerToRelocations: u32,
    readonly pointerToLineNumbers: u32,
    readonly numberOfRelocations: u16,
    readonly numberOfLineNumbers: u16,
    readonly characteristics: u32,
  ) {}

  copy(): SectionHeader {
    return new SectionHeader(
      this.name.slice(),
      this.virtualSize,
      this.virtualAddress,
      this.sizeOfRawData,
      this.pointerToRawData,
      this.pointerToRelocations,
      this.pointerToLineNumbers,
      this.numberOfRelocations,
      this.numberOfLineNumbers,
      this.characteristics,
    );
  }

  store(this: Pinned<SectionHeader>, to: Bytes, at: usize): void {
    addBits(to, at, this.name);
    store32(to, at + 8, (load32(to, at + 8) | this.virtualSize) >>> 0);
    store32(to, at + 12, (load32(to, at + 12) | this.virtualAddress) >>> 0);
    store32(to, at + 16, (load32(to, at + 16) | this.sizeOfRawData) >>> 0);
    store32(to, at + 20, (load32(to, at + 20) | this.pointerToRawData) >>> 0);
    store32(to, at + 24, (load32(to, at + 24) | this.pointerToRelocations) >>> 0);
    store32(to, at + 28, (load32(to, at + 28) | this.pointerToLineNumbers) >>> 0);
    store16(to, at + 32, load16(to, at + 32) | this.numberOfRelocations);
    store16(to, at + 34, load16(to, at + 34) | this.numberOfLineNumbers);
    store32(to, at + 36, (load32(to, at + 36) | this.characteristics) >>> 0);
  }
}

export const PE_SIGNATURE: u32 = 17744;
const DOS_SIGNATURE: u16 = 23117;
const OPTIONAL_HEADER_MAGIC_64: u16 = 523;
const IMAGE_SCN_CNT_INITIALIZED_DATA: u32 = 64;
const IMAGE_SCN_MEM_EXECUTE: u32 = 0x20000000;
const IMAGE_SCN_MEM_READ: u32 = 0x40000000;
const IMAGE_DIRECTORY_ENTRY_SECURITY: usize = 4;
const IMAGE_DLLCHARACTERISTICS_FORCE_INTEGRITY: u16 = 128;
export const IMAGE_SUBSYSTEM_WINDOWS_GUI: u16 = 2;
export const BUN_SECTION_NAME: Bytes = ADD_BUN_SECTION_TABLE;

function viewAt_DOSHeader(buf: Bytes, off: usize): Pinned<DOSHeader> {
  const to = off + 64;
  if (!(off <= to && to <= buf.length)) throw new ThrownPeError(PeError.OutOfBounds);
  const bytes = buf.subarray(off, to);
  return loadedAll<Pinned<DOSHeader>>(bytes, 64, (from, at) => loadDOSHeader(from, at))[0];
}

export function viewAt(buf: Bytes, off: usize): Pinned<OptionalHeader64> {
  const to = off + 240;
  if (!(off <= to && to <= buf.length)) throw new ThrownPeError(PeError.OutOfBounds);
  const bytes = buf.subarray(off, to);
  return loadedAll<Pinned<OptionalHeader64>>(bytes, 240, (from, at) => loadOptionalHeader64(from, at))[0];
}

export function viewAt_PEHeader(buf: Bytes, off: usize): Pinned<PEHeader> {
  const to = off + 24;
  if (!(off <= to && to <= buf.length)) throw new ThrownPeError(PeError.OutOfBounds);
  const bytes = buf.subarray(off, to);
  return loadedAll<Pinned<PEHeader>>(bytes, 24, (from, at) => loadPEHeader(from, at))[0];
}

function isPow2(x: u32): boolean {
  "use inline";
  return x !== 0 && (x & (x - 1)) === 0;
}

export function alignUpU32(v: u32, a: u32): u32 {
  if (a === 0) return v;
  if (!isPow2(a)) throw new ThrownPeError(PeError.BadAlignment);
  const add = (a - 1) >>> 0;
  if (v > 0xffffffff - add) throw new ThrownPeError(PeError.Overflow);
  return ((v + add) & ~add) >>> 0;
}

function alignUpUsize(v: usize, a: usize): usize {
  if (a === 0) return v;
  if (int(u64(a) & u64(a - 1) & 0x7fffffffffffn) !== 0) throw new ThrownPeError(PeError.BadAlignment);
  const add = a - 1;
  if (v > USIZE_MAX - add) throw new ThrownPeError(PeError.Overflow);
  return int(u64(v + add) & wrapU64(~u64(add)) & 0x7fffffffffffn);
}

export class ThrownPeError {
  constructor(readonly error: PeError) {}
}
