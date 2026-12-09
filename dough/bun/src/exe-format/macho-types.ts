"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { addBits } from "../../rust/pointers.ts";
import { load16, load32, load64, store16, store32, store64, u64 } from "dough";
import { LC_SEGMENT_64, sliceToNul } from "../ahead.ts";
import { put16 } from "../common/members.ts";

export function loadDyldChainedFixupsHeader(from: Bytes, at: usize): DyldChainedFixupsHeader {
  return new DyldChainedFixupsHeader(
    /* fixupsVersion */ load32(from, at),
    /* startsOffset */ load32(from, at + 4),
    /* importsOffset */ load32(from, at + 8),
    /* symbolsOffset */ load32(from, at + 12),
    /* importsCount */ load32(from, at + 16),
    /* importsFormat */ load32(from, at + 20),
    /* symbolsFormat */ load32(from, at + 24),
  );
}

export function loadDyldChainedStartsInSegment(from: Bytes, at: usize): DyldChainedStartsInSegment {
  return new DyldChainedStartsInSegment(
    /* size */ load32(from, at),
    /* pageSize */ load16(from, at + 4),
    /* pointerFormat */ load16(from, at + 6),
    /* segmentOffset */ load64(from, at + 8),
    /* maxValidPointer */ load32(from, at + 16),
    /* pageCount */ load16(from, at + 20),
    /* firstPageStart */ load16(from, at + 22),
  );
}

export function loadDyldInfoCommand(from: Bytes, at: usize): DyldInfoCommand {
  return new DyldInfoCommand(
    /* cmd */ load32(from, at),
    /* cmdsize */ load32(from, at + 4),
    /* rebaseOff */ load32(from, at + 8),
    /* rebaseSize */ load32(from, at + 12),
    /* bindOff */ load32(from, at + 16),
    /* bindSize */ load32(from, at + 20),
    /* weakBindOff */ load32(from, at + 24),
    /* weakBindSize */ load32(from, at + 28),
    /* lazyBindOff */ load32(from, at + 32),
    /* lazyBindSize */ load32(from, at + 36),
    /* exportOff */ load32(from, at + 40),
    /* exportSize */ load32(from, at + 44),
  );
}

export function loadDysymtabCommand(from: Bytes, at: usize): DysymtabCommand {
  return new DysymtabCommand(
    /* cmd */ load32(from, at),
    /* cmdsize */ load32(from, at + 4),
    /* ilocalsym */ load32(from, at + 8),
    /* nlocalsym */ load32(from, at + 12),
    /* iextdefsym */ load32(from, at + 16),
    /* nextdefsym */ load32(from, at + 20),
    /* iundefsym */ load32(from, at + 24),
    /* nundefsym */ load32(from, at + 28),
    /* tocoff */ load32(from, at + 32),
    /* ntoc */ load32(from, at + 36),
    /* modtaboff */ load32(from, at + 40),
    /* nmodtab */ load32(from, at + 44),
    /* extrefsymoff */ load32(from, at + 48),
    /* nextrefsyms */ load32(from, at + 52),
    /* indirectsymoff */ load32(from, at + 56),
    /* nindirectsyms */ load32(from, at + 60),
    /* extreloff */ load32(from, at + 64),
    /* nextrel */ load32(from, at + 68),
    /* locreloff */ load32(from, at + 72),
    /* nlocrel */ load32(from, at + 76),
  );
}

export function loadLinkeditDataCommand(from: Bytes, at: usize): LinkeditDataCommand {
  return new LinkeditDataCommand(
    /* cmd */ load32(from, at),
    /* cmdsize */ load32(from, at + 4),
    /* dataoff */ load32(from, at + 8),
    /* datasize */ load32(from, at + 12),
  );
}

export function loadNlist64(from: Bytes, at: usize): Nlist64 {
  return new Nlist64(
    /* nStrx */ load32(from, at),
    /* nType */ from[at + 4],
    /* nSect */ from[at + 5],
    /* nDesc */ load16(from, at + 6),
    /* nValue */ load64(from, at + 8),
  );
}

export function loadSection64(from: Bytes, at: usize): Section64 {
  return new Section64(
    /* sectname */ from.subarray(at, at + 16).slice(),
    /* segname */ from.subarray(at + 16, at + 16 + 16).slice(),
    /* addr */ load64(from, at + 32),
    /* size */ load64(from, at + 40),
    /* offset */ load32(from, at + 48),
    /* align */ load32(from, at + 52),
    /* reloff */ load32(from, at + 56),
    /* nreloc */ load32(from, at + 60),
    /* flags */ load32(from, at + 64),
    /* reserved1 */ load32(from, at + 68),
    /* reserved2 */ load32(from, at + 72),
    /* reserved3 */ load32(from, at + 76),
  );
}

export function loadSymtabCommand(from: Bytes, at: usize): SymtabCommand {
  return new SymtabCommand(
    /* cmd */ load32(from, at),
    /* cmdsize */ load32(from, at + 4),
    /* symoff */ load32(from, at + 8),
    /* nsyms */ load32(from, at + 12),
    /* stroff */ load32(from, at + 16),
    /* strsize */ load32(from, at + 20),
  );
}

export const CPU_TYPE_ARM64: i32 = 0x100000c;
export const MH_MAGIC_64: u32 = 0xfeedfacf;
export const MH_EXECUTE: u32 = 2;
export const CPU_TYPE_X86_64: i32 = 0x1000007;
export const SG_READ_ONLY: u32 = 16;
export const S_REGULAR: u32 = 0;
export const SECTION_TYPE: u32 = 255;
export const S_ZEROFILL: u32 = 1;
export const S_CSTRING_LITERALS: u32 = 2;
export const S_4BYTE_LITERALS: u32 = 3;
export const S_8BYTE_LITERALS: u32 = 4;
export const S_GB_ZEROFILL: u32 = 12;
export const S_16BYTE_LITERALS: u32 = 14;
export const S_THREAD_LOCAL_ZEROFILL: u32 = 18;
export const S_ATTR_NO_DEAD_STRIP: u32 = 0x10000000;
export const S_ATTR_SOME_INSTRUCTIONS: u32 = 0x400;
export const N_SECT: u8 = 14;
export const N_STAB: u8 = 224;
export const INDIRECT_SYMBOL_LOCAL_OR_ABS: u32 = 0xc0000000;
const LC_REQ_DYLD: u32 = 0x80000000;
export const SYMTAB: u32 = 2;
export const DYSYMTAB: u32 = 11;
export const CODE_SIGNATURE: u32 = 29;
const FUNCTION_STARTS: u32 = 38;
const DATA_IN_CODE: u32 = 41;
const DYLIB_CODE_SIGN_DRS: u32 = 43;
const LINKER_OPTIMIZATION_HINT: u32 = 46;
const DYLD_INFO: u32 = 34;
const DYLD_INFO_ONLY: u32 = (34 | LC_REQ_DYLD) >>> 0;
const DYLD_EXPORTS_TRIE: u32 = (51 | LC_REQ_DYLD) >>> 0;
export const DYLD_CHAINED_FIXUPS: u32 = (52 | LC_REQ_DYLD) >>> 0;
const LOAD_DYLIB: u32 = 12;
const LOAD_DYLINKER: u32 = 14;
export const UUID: u32 = 27;
const SEGMENT_SPLIT_INFO: u32 = 30;
const VERSION_MIN_MACOSX: u32 = 36;
const DYLD_ENVIRONMENT: u32 = 39;
const SOURCE_VERSION: u32 = 42;
const BUILD_VERSION: u32 = 50;
const ATOM_INFO: u32 = 54;
const LOAD_WEAK_DYLIB: u32 = (24 | LC_REQ_DYLD) >>> 0;
const RPATH: u32 = (28 | LC_REQ_DYLD) >>> 0;
const MAIN: u32 = (40 | LC_REQ_DYLD) >>> 0;

export const enum CommandKind {
  Segment,
  SymbolTable,
  DynamicSymbolTable,
  LinkeditData,
  DyldInfo,
  NoFileOffsets,
  Unknown,
}

export function commandKind(cmd: u32): CommandKind {
  switch (cmd) {
    case LC_SEGMENT_64:
      return CommandKind.Segment;
    case SYMTAB:
      return CommandKind.SymbolTable;
    case DYSYMTAB:
      return CommandKind.DynamicSymbolTable;
    case CODE_SIGNATURE:
    case SEGMENT_SPLIT_INFO:
    case FUNCTION_STARTS:
    case DATA_IN_CODE:
    case DYLIB_CODE_SIGN_DRS:
    case LINKER_OPTIMIZATION_HINT:
    case DYLD_EXPORTS_TRIE:
    case DYLD_CHAINED_FIXUPS:
    case ATOM_INFO:
      return CommandKind.LinkeditData;
    case DYLD_INFO:
    case DYLD_INFO_ONLY:
      return CommandKind.DyldInfo;
    case UUID:
    case LOAD_DYLINKER:
    case LOAD_DYLIB:
    case LOAD_WEAK_DYLIB:
    case RPATH:
    case MAIN:
    case BUILD_VERSION:
    case VERSION_MIN_MACOSX:
    case SOURCE_VERSION:
    case DYLD_ENVIRONMENT:
      return CommandKind.NoFileOffsets;
    default:
      return CommandKind.Unknown;
  }
}

export const READ: i32 = 1;
export const WRITE: i32 = 2;
export const EXECUTE: i32 = 4;

export class Section64 implements Value {
  constructor(
    readonly sectname: Inline<Bytes, 16>,
    readonly segname: Inline<Bytes, 16>,
    public addr: u64,
    public size: u64,
    public offset: u32,
    public align: u32,
    public reloff: u32,
    public nreloc: u32,
    public flags: u32,
    public reserved1: u32,
    public reserved2: u32,
    public reserved3: u32,
  ) {}

  copy(): Section64 {
    return new Section64(
      this.sectname.slice(),
      this.segname.slice(),
      this.addr,
      this.size,
      this.offset,
      this.align,
      this.reloff,
      this.nreloc,
      this.flags,
      this.reserved1,
      this.reserved2,
      this.reserved3,
    );
  }

  become(this: Pinned<Section64>, other: Section64): void {
    put16(this.sectname, 0, other.sectname);
    put16(this.segname, 0, other.segname);
    this.addr = other.addr;
    this.size = other.size;
    this.offset = other.offset;
    this.align = other.align;
    this.reloff = other.reloff;
    this.nreloc = other.nreloc;
    this.flags = other.flags;
    this.reserved1 = other.reserved1;
    this.reserved2 = other.reserved2;
    this.reserved3 = other.reserved3;
  }

  store(this: Pinned<Section64>, to: Bytes, at: usize): void {
    addBits(to, at, this.sectname);
    addBits(to, at + 16, this.segname);
    store64(to, at + 32, load64(to, at + 32) | this.addr);
    store64(to, at + 40, load64(to, at + 40) | this.size);
    store32(to, at + 48, (load32(to, at + 48) | this.offset) >>> 0);
    store32(to, at + 52, (load32(to, at + 52) | this.align) >>> 0);
    store32(to, at + 56, (load32(to, at + 56) | this.reloff) >>> 0);
    store32(to, at + 60, (load32(to, at + 60) | this.nreloc) >>> 0);
    store32(to, at + 64, (load32(to, at + 64) | this.flags) >>> 0);
    store32(to, at + 68, (load32(to, at + 68) | this.reserved1) >>> 0);
    store32(to, at + 72, (load32(to, at + 72) | this.reserved2) >>> 0);
    store32(to, at + 76, (load32(to, at + 76) | this.reserved3) >>> 0);
  }

  sectName(this: Pinned<Section64>): Bytes {
    return parseName(this.sectname);
  }

  segName(this: Pinned<Section64>): Bytes {
    return parseName(this.segname);
  }
}

export class LinkeditDataCommand implements Value {
  constructor(
    readonly cmd: u32,
    readonly cmdsize: u32,
    readonly dataoff: u32,
    readonly datasize: u32,
  ) {}

  withDatasize(value: u32): LinkeditDataCommand {
    "use inline";
    return new LinkeditDataCommand(this.cmd, this.cmdsize, this.dataoff, /* datasize */ value);
  }

  withDataoff(value: u32): LinkeditDataCommand {
    "use inline";
    return new LinkeditDataCommand(this.cmd, this.cmdsize, /* dataoff */ value, this.datasize);
  }

  store(to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.cmd) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.cmdsize) >>> 0);
    store32(to, at + 8, (load32(to, at + 8) | this.dataoff) >>> 0);
    store32(to, at + 12, (load32(to, at + 12) | this.datasize) >>> 0);
  }
}

export class SymtabCommand implements Value {
  constructor(
    public cmd: u32,
    readonly cmdsize: u32,
    public symoff: u32,
    public nsyms: u32,
    public stroff: u32,
    public strsize: u32,
  ) {}

  copy(): SymtabCommand {
    return new SymtabCommand(this.cmd, this.cmdsize, this.symoff, this.nsyms, this.stroff, this.strsize);
  }

  store(this: Pinned<SymtabCommand>, to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.cmd) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.cmdsize) >>> 0);
    store32(to, at + 8, (load32(to, at + 8) | this.symoff) >>> 0);
    store32(to, at + 12, (load32(to, at + 12) | this.nsyms) >>> 0);
    store32(to, at + 16, (load32(to, at + 16) | this.stroff) >>> 0);
    store32(to, at + 20, (load32(to, at + 20) | this.strsize) >>> 0);
  }
}

export class DysymtabCommand implements Value {
  constructor(
    public cmd: u32,
    readonly cmdsize: u32,
    readonly ilocalsym: u32,
    public nlocalsym: u32,
    public iextdefsym: u32,
    readonly nextdefsym: u32,
    public iundefsym: u32,
    readonly nundefsym: u32,
    public tocoff: u32,
    readonly ntoc: u32,
    public modtaboff: u32,
    readonly nmodtab: u32,
    public extrefsymoff: u32,
    readonly nextrefsyms: u32,
    public indirectsymoff: u32,
    readonly nindirectsyms: u32,
    public extreloff: u32,
    readonly nextrel: u32,
    public locreloff: u32,
    readonly nlocrel: u32,
  ) {}

  copy(): DysymtabCommand {
    return new DysymtabCommand(
      this.cmd,
      this.cmdsize,
      this.ilocalsym,
      this.nlocalsym,
      this.iextdefsym,
      this.nextdefsym,
      this.iundefsym,
      this.nundefsym,
      this.tocoff,
      this.ntoc,
      this.modtaboff,
      this.nmodtab,
      this.extrefsymoff,
      this.nextrefsyms,
      this.indirectsymoff,
      this.nindirectsyms,
      this.extreloff,
      this.nextrel,
      this.locreloff,
      this.nlocrel,
    );
  }

  store(this: Pinned<DysymtabCommand>, to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.cmd) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.cmdsize) >>> 0);
    store32(to, at + 8, (load32(to, at + 8) | this.ilocalsym) >>> 0);
    store32(to, at + 12, (load32(to, at + 12) | this.nlocalsym) >>> 0);
    store32(to, at + 16, (load32(to, at + 16) | this.iextdefsym) >>> 0);
    store32(to, at + 20, (load32(to, at + 20) | this.nextdefsym) >>> 0);
    store32(to, at + 24, (load32(to, at + 24) | this.iundefsym) >>> 0);
    store32(to, at + 28, (load32(to, at + 28) | this.nundefsym) >>> 0);
    store32(to, at + 32, (load32(to, at + 32) | this.tocoff) >>> 0);
    store32(to, at + 36, (load32(to, at + 36) | this.ntoc) >>> 0);
    store32(to, at + 40, (load32(to, at + 40) | this.modtaboff) >>> 0);
    store32(to, at + 44, (load32(to, at + 44) | this.nmodtab) >>> 0);
    store32(to, at + 48, (load32(to, at + 48) | this.extrefsymoff) >>> 0);
    store32(to, at + 52, (load32(to, at + 52) | this.nextrefsyms) >>> 0);
    store32(to, at + 56, (load32(to, at + 56) | this.indirectsymoff) >>> 0);
    store32(to, at + 60, (load32(to, at + 60) | this.nindirectsyms) >>> 0);
    store32(to, at + 64, (load32(to, at + 64) | this.extreloff) >>> 0);
    store32(to, at + 68, (load32(to, at + 68) | this.nextrel) >>> 0);
    store32(to, at + 72, (load32(to, at + 72) | this.locreloff) >>> 0);
    store32(to, at + 76, (load32(to, at + 76) | this.nlocrel) >>> 0);
  }
}

export class DyldInfoCommand implements Value {
  constructor(
    public cmd: u32,
    readonly cmdsize: u32,
    public rebaseOff: u32,
    readonly rebaseSize: u32,
    public bindOff: u32,
    readonly bindSize: u32,
    public weakBindOff: u32,
    readonly weakBindSize: u32,
    public lazyBindOff: u32,
    readonly lazyBindSize: u32,
    public exportOff: u32,
    readonly exportSize: u32,
  ) {}

  store(this: Pinned<DyldInfoCommand>, to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.cmd) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.cmdsize) >>> 0);
    store32(to, at + 8, (load32(to, at + 8) | this.rebaseOff) >>> 0);
    store32(to, at + 12, (load32(to, at + 12) | this.rebaseSize) >>> 0);
    store32(to, at + 16, (load32(to, at + 16) | this.bindOff) >>> 0);
    store32(to, at + 20, (load32(to, at + 20) | this.bindSize) >>> 0);
    store32(to, at + 24, (load32(to, at + 24) | this.weakBindOff) >>> 0);
    store32(to, at + 28, (load32(to, at + 28) | this.weakBindSize) >>> 0);
    store32(to, at + 32, (load32(to, at + 32) | this.lazyBindOff) >>> 0);
    store32(to, at + 36, (load32(to, at + 36) | this.lazyBindSize) >>> 0);
    store32(to, at + 40, (load32(to, at + 40) | this.exportOff) >>> 0);
    store32(to, at + 44, (load32(to, at + 44) | this.exportSize) >>> 0);
  }
}

export class Nlist64 implements Value {
  constructor(
    readonly nStrx: u32,
    readonly nType: u8,
    readonly nSect: u8,
    readonly nDesc: u16,
    readonly nValue: u64,
  ) {}

  withNSect(value: u8): Nlist64 {
    "use inline";
    return new Nlist64(this.nStrx, this.nType, /* nSect */ value, this.nDesc, this.nValue);
  }

  store(to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.nStrx) >>> 0);
    to[at + 4] |= this.nType;
    to[at + 5] |= this.nSect;
    store16(to, at + 6, load16(to, at + 6) | this.nDesc);
    store64(to, at + 8, load64(to, at + 8) | this.nValue);
  }
}

export class DyldChainedFixupsHeader implements Value {
  constructor(
    readonly fixupsVersion: u32,
    readonly startsOffset: u32,
    readonly importsOffset: u32,
    readonly symbolsOffset: u32,
    readonly importsCount: u32,
    readonly importsFormat: u32,
    readonly symbolsFormat: u32,
  ) {}

  store(to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.fixupsVersion) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.startsOffset) >>> 0);
    store32(to, at + 8, (load32(to, at + 8) | this.importsOffset) >>> 0);
    store32(to, at + 12, (load32(to, at + 12) | this.symbolsOffset) >>> 0);
    store32(to, at + 16, (load32(to, at + 16) | this.importsCount) >>> 0);
    store32(to, at + 20, (load32(to, at + 20) | this.importsFormat) >>> 0);
    store32(to, at + 24, (load32(to, at + 24) | this.symbolsFormat) >>> 0);
  }
}

export class DyldChainedStartsInSegment implements Value {
  constructor(
    readonly size: u32,
    readonly pageSize: u16,
    readonly pointerFormat: u16,
    readonly segmentOffset: u64,
    readonly maxValidPointer: u32,
    readonly pageCount: u16,
    readonly firstPageStart: u16,
  ) {}

  store(to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.size) >>> 0);
    store16(to, at + 4, load16(to, at + 4) | this.pageSize);
    store16(to, at + 6, load16(to, at + 6) | this.pointerFormat);
    store64(to, at + 8, load64(to, at + 8) | this.segmentOffset);
    store32(to, at + 16, (load32(to, at + 16) | this.maxValidPointer) >>> 0);
    store16(to, at + 20, load16(to, at + 20) | this.pageCount);
    store16(to, at + 22, load16(to, at + 22) | this.firstPageStart);
  }
}

export const DYLD_CHAINED_PTR_START_NONE: u16 = 0xffff;
export const DYLD_CHAINED_PTR_START_MULTI: u16 = 0x8000;

/** Tailored at version 0x20400. */
export class CodeDirectory implements Value {
  constructor(
    public magic: u32,
    public length: u32,
    public version: u32,
    public flags: u32,
    public hashOffset: u32,
    public identOffset: u32,
    public nSpecialSlots: u32,
    public nCodeSlots: u32,
    public codeLimit: u32,
    public hashSize: u8,
    public hashType: u8,
    readonly platform: u8,
    public pageSize: u8,
    readonly spare2: u32,
    readonly scatterOffset: u32,
    readonly teamOffset: u32,
    readonly spare3: u32,
    readonly codeLimit64: u64,
    public execSegBase: u64,
    public execSegLimit: u64,
    public execSegFlags: u64,
  ) {}

  store(this: Pinned<CodeDirectory>, to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.magic) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.length) >>> 0);
    store32(to, at + 8, (load32(to, at + 8) | this.version) >>> 0);
    store32(to, at + 12, (load32(to, at + 12) | this.flags) >>> 0);
    store32(to, at + 16, (load32(to, at + 16) | this.hashOffset) >>> 0);
    store32(to, at + 20, (load32(to, at + 20) | this.identOffset) >>> 0);
    store32(to, at + 24, (load32(to, at + 24) | this.nSpecialSlots) >>> 0);
    store32(to, at + 28, (load32(to, at + 28) | this.nCodeSlots) >>> 0);
    store32(to, at + 32, (load32(to, at + 32) | this.codeLimit) >>> 0);
    to[at + 36] |= this.hashSize;
    to[at + 37] |= this.hashType;
    to[at + 38] |= this.platform;
    to[at + 39] |= this.pageSize;
    store32(to, at + 40, (load32(to, at + 40) | this.spare2) >>> 0);
    store32(to, at + 44, (load32(to, at + 44) | this.scatterOffset) >>> 0);
    store32(to, at + 48, (load32(to, at + 48) | this.teamOffset) >>> 0);
    store32(to, at + 52, (load32(to, at + 52) | this.spare3) >>> 0);
    store64(to, at + 56, load64(to, at + 56) | this.codeLimit64);
    store64(to, at + 64, load64(to, at + 64) | this.execSegBase);
    store64(to, at + 72, load64(to, at + 72) | this.execSegLimit);
    store64(to, at + 80, load64(to, at + 80) | this.execSegFlags);
  }
}

export class BlobIndex implements Value {
  constructor(
    readonly type_: u32,
    readonly offset: u32,
  ) {}

  store(to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.type_) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.offset) >>> 0);
  }
}

export class SuperBlob implements Value {
  constructor(
    readonly magic: u32,
    readonly length: u32,
    readonly count: u32,
  ) {}

  store(to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.magic) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.length) >>> 0);
    store32(to, at + 8, (load32(to, at + 8) | this.count) >>> 0);
  }
}

function parseName(name: Bytes): Bytes {
  return sliceToNul(name);
}
