"use on demand";
import { Buf, bytesOf16, bytesOf64, listed, zeros } from "../../rust/buf.ts";
import { type Bytes, bytesOf, isSame } from "../../rust/bytes.ts";
import { Ref, failureOf } from "../../rust/core.ts";
import { checkedAddU32, checkedAddU64, checkedMulUsize, checkedNextMultipleOfU64, minU64, usizeOf } from "../../rust/integers.ts";
import { allFrom, anyFrom } from "../../rust/lists.ts";
import { pinned, roomy } from "../../rust/vec.ts";
import { int, load32, load64, u64, wrapU64 } from "dough";
import { sliceToNul } from "../ahead.ts";
import {
  EM_AARCH64,
  EM_X86_64,
  type Elf64Ehdr,
  Elf64Shdr,
  SHF_ALLOC,
  SHF_EXECINSTR,
  SHF_WRITE,
  SHN_LORESERVE,
  SHT_NOBITS,
  SHT_PROGBITS,
  SHT_STRTAB,
  SHT_SYMTAB,
  STT_FUNC,
  ThrownElfError,
  readEhdr,
  validateElf64Le,
} from "./elf.ts";
import { KnownSection, knownSectionNames } from "./image.ts";
import { alignUp, readStruct, writeStruct3 } from "./index.ts";

const APPEND_SYMBOL_ENTRIES_TABLE: Bytes = listed([STT_FUNC, 0]);
const TABLE_ENTRY_SIZE: usize = 12;
const PAYLOAD_LENGTH_PREFIX_SIZE: u64 = 8n;

export class SymbolsSymbol implements Value {
  constructor(
    readonly offset: u32,
    readonly size: u32,
    readonly nameOffset: u32,
  ) {}
}

export class SymbolTable implements Value {
  constructor(
    readonly codeOffset: u32,
    readonly codeSize: u32,
    readonly names: Bytes,
    readonly entries: Bytes,
  ) {}

  static parse(table: Bytes): SymbolTable | null {
    if (table.length < 16) return null;
    const header = table.subarray(0, 16);
    const body = table.subarray(16);
    const [count, namesSize, codeOffset, codeSize]: [u32, u32, u32, u32] = decodeWords_4(header);
    const entriesSize = checkedMulUsize(count, TABLE_ENTRY_SIZE);
    if (entriesSize === null) return null;
    if (entriesSize > body.length) return null;
    const entries = body.subarray(0, entriesSize);
    const namesAndRest = body.subarray(entriesSize);
    if (namesSize > namesAndRest.length) return null;
    const names = namesAndRest.subarray(0, namesSize);
    if (names.length > 0 && names[names.length - 1] !== 0) return null;
    const symbols = new SymbolTable(codeOffset, codeSize, names, entries);
    const isInBounds = (symbol: SymbolsSymbol): boolean =>
      symbol.nameOffset < names.length && u64(symbol.offset) + u64(symbol.size) <= u64(codeSize);
    const length = symbols.entries.length;
    const units = symbols.entries;
    const count2 = Math.trunc(length / 12);
    const isValid = allFrom(0, count2, i => {
      const [offset, size, nameOffset]: [u32, u32, u32] = decodeWords(units.subarray(i * 12, (i + 1) * 12));
      return isInBounds(new SymbolsSymbol(offset, size, nameOffset));
    });
    return isValid ? symbols : null;
  }

  len(): usize {
    return Math.trunc(this.entries.length / TABLE_ENTRY_SIZE);
  }

  codeAddress(payloadAddress: u64, imageOffset: u64): u64 | null {
    "use inline";
    const checkedAddU642 = checkedAddU64(payloadAddress, PAYLOAD_LENGTH_PREFIX_SIZE);
    if (checkedAddU642 === null) return null;
    const checkedAddU643 = checkedAddU64(checkedAddU642, imageOffset);
    if (checkedAddU643 === null) return null;
    return checkedAddU64(checkedAddU643, u64(this.codeOffset));
  }
}

export function decodeWords(bytes: Bytes): [u32, u32, u32] {
  "use inline";
  return [
    load32(bytes.subarray(0 * 4, (0 + 1) * 4), 0),
    load32(bytes.subarray(1 * 4, (1 + 1) * 4), 0),
    load32(bytes.subarray(2 * 4, (2 + 1) * 4), 0),
  ];
}

function decodeWords_4(bytes: Bytes): [u32, u32, u32, u32] {
  return [
    load32(bytes.subarray(0 * 4, (0 + 1) * 4), 0),
    load32(bytes.subarray(1 * 4, (1 + 1) * 4), 0),
    load32(bytes.subarray(2 * 4, (2 + 1) * 4), 0),
    load32(bytes.subarray(3 * 4, (3 + 1) * 4), 0),
  ];
}

export class SymbolsTail implements Value {
  constructor(
    readonly bytes: Pinned<Buf>,
    readonly offset: u64,
    readonly sectionHeadersOffset: u64,
    readonly numberOfSections: u16,
  ) {}

  write(writeAt: (a: u64, b: Bytes) => boolean): boolean {
    "use inline";
    return (
      writeAt(this.offset, this.bytes.bytes()) &&
      writeAt(E_SHOFF_OFFSET, bytesOf64(this.sectionHeadersOffset)) &&
      writeAt(E_SHNUM_OFFSET, bytesOf16(this.numberOfSections))
    );
  }
}

const E_SHOFF_OFFSET: u64 = u64(40);
const E_SHNUM_OFFSET: u64 = u64(60);
const NEW_SECTION_NAMES: Bytes = bytesOf(".symtab\u0000.strtab\u0000.debug_frame\u0000.bun.pointer\u0000");
const STRTAB_NAME: u32 = 8;
const DEBUG_FRAME_NAME: u32 = 16;
const POINTER_NAME: u32 = 29;
const MAX_NEW_SECTIONS: usize = 4;
const MAX_OLD_SECTION_NAMES_SIZE: u64 = 0xffffffd5n;
const SECTION_HEADER_SIZE: usize = 64;
const SYMBOL_ENTRY_SIZE: usize = 24;
const DW_CIE_ID: u32 = 0xffffffff;
const DW_CIE_VERSION: u8 = 1;
const DW_CFA_NOP: u8 = 0;
const DW_CFA_DEF_CFA: u8 = 12;
const DW_CFA_OFFSET: u8 = 128;
const EMPTY_AUGMENTATION: u8 = 0;
const CODE_ALIGNMENT_FACTOR: u8 = 1;
const DATA_ALIGNMENT_FACTOR: u8 = 120;
const CIE_OFFSET: u32 = 0;
const FRAME_ENTRY_LENGTH: u32 = 20;
const DEBUG_FRAME_SIZE: u64 = 48n;

class FrameRegisters implements Value {
  constructor(
    readonly framePointer: u8,
    readonly returnAddress: u8,
  ) {}
}

class SectionTable implements Value {
  constructor(
    readonly headers: Pinned<Buf>,
    readonly names: Pinned<Buf>,
    readonly namesIndex: usize,
    readonly bunIndex: u16,
    readonly bunAddress: u64,
    readonly symbolsIndex: usize | null,
  ) {}
}

/** The symbol table that the file has already. A file has at most one, so the new symbols go into it. */
class OwnSymbols implements Value {
  constructor(
    readonly index: usize,
    readonly stringsIndex: usize,
    readonly entries: Pinned<Buf>,
    readonly strings: Pinned<Buf>,
    readonly firstGlobal: usize,
  ) {}
}

class TailBuilder implements Value {
  constructor(
    readonly offset: u64,
    readonly bytes: Inline<Pinned<Buf>>,
  ) {}

  nextAlignedOffset(this: Pinned<TailBuilder>): u64 {
    const bytes = this.bytes;
    bytes.resize(usizeOf(alignUp(u64(bytes.length), 8n)), 0);
    return wrapU64(this.offset + u64(bytes.length));
  }
}

function readSectionHeader(headers: Bytes, index: usize): Pinned<Elf64Shdr> {
  return readStruct(headers.subarray(index * SECTION_HEADER_SIZE, index * SECTION_HEADER_SIZE + SECTION_HEADER_SIZE));
}

function writeSectionHeader(headers: Bytes, index: usize, shdr: Pinned<Elf64Shdr>): void {
  const entry = headers.subarray(index * SECTION_HEADER_SIZE, index * SECTION_HEADER_SIZE + SECTION_HEADER_SIZE);
  writeStruct3(entry, shdr);
}

function readSectionTable(fileSize: u64, read: (a: u64, b: Bytes) => boolean, ehdr: Pinned<Elf64Ehdr>): SectionTable | null {
  const { eShnum: shnum, eShstrndx: namesIndex } = ehdr;
  if (namesIndex >= shnum || shnum + MAX_NEW_SECTIONS >= SHN_LORESERVE) return null;
  const headers = pinned(Buf.filled(shnum * SECTION_HEADER_SIZE, 0));
  if (!read(ehdr.eShoff, headers.bytes())) return null;
  const namesSection = readSectionHeader(headers.bytes(), namesIndex);
  if (namesSection.shSize > minU64(fileSize, MAX_OLD_SECTION_NAMES_SIZE)) return null;
  const names = pinned(Buf.filled(usizeOf(namesSection.shSize), 0));
  if (!read(namesSection.shOffset, names.bytes())) return null;
  const bunName = knownSectionNames(KnownSection.Payload).elf;
  let bun: [u16, u64] | null = null;
  let symbolsIndex: usize | null = null;
  for (let index = 0; index < shnum; index++) {
    const shdr = readSectionHeader(headers.bytes(), index);
    if (shdr.shType === SHT_SYMTAB) {
      const old = symbolsIndex;
      symbolsIndex = index as usize | null;
      if (old !== null) return null;
    }
    const name = shdr.shName <= names.length ? sliceToNul(names.room.subarray(shdr.shName, names.length)) : null;
    if (name !== null && isSame(name, bunName)) bun = [index, shdr.shAddr];
  }
  if (bun === null) return null;
  const [bunIndex, bunAddress] = bun;
  return new SectionTable(headers, names, namesIndex, bunIndex, bunAddress, symbolsIndex);
}

function readSection(fileSize: u64, read: (a: u64, b: Bytes) => boolean, section: Pinned<Elf64Shdr>): Pinned<Buf> | null {
  "use inline";
  if (section.shSize > fileSize) return null;
  const bytes = pinned(Buf.filled(usizeOf(section.shSize), 0));
  return read(section.shOffset, bytes.bytes()) ? bytes : null;
}

function readOwnSymbols(fileSize: u64, read: (a: u64, b: Bytes) => boolean, sections: SectionTable, index: usize): OwnSymbols | null {
  const headers = sections.headers;
  const count = Math.trunc(headers.length / SECTION_HEADER_SIZE);
  const table = readSectionHeader(headers.bytes(), index);
  const stringsIndex = table.shLink;
  // New symbols move the ones behind them, so nothing else may number the symbols of this table.
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, count]);
  const from = ref.value[0];
  const end = ref.value[1];
  const isNumberedElsewhere = anyFrom(from, end, i => i !== index && readSectionHeader(headers.bytes(), i).shLink === index);
  if (isNumberedElsewhere || stringsIndex >= count || stringsIndex === sections.namesIndex) return null;
  const stringsSection = readSectionHeader(headers.bytes(), stringsIndex);
  if (stringsSection.shType !== SHT_STRTAB || table.shEntsize !== u64(SYMBOL_ENTRY_SIZE)) return null;
  const entries = readSection(fileSize, read, table);
  if (entries === null) return null;
  const strings = readSection(fileSize, read, stringsSection);
  if (strings === null) return null;
  const firstGlobal = table.shInfo;
  const hasWholeEntries = entries.length % SYMBOL_ENTRY_SIZE === 0;
  const hasNullSymbol = firstGlobal >= 1 && firstGlobal <= Math.trunc(entries.length / SYMBOL_ENTRY_SIZE);
  return hasWholeEntries && hasNullSymbol && strings.length > 0 && strings.room[strings.length - 1] === 0
    ? new OwnSymbols(index, stringsIndex, entries, strings, firstGlobal)
    : null;
}

function findPointerSection(
  read: (a: u64, b: Bytes) => boolean,
  headers: Bytes,
  bunIndex: u16,
  bunAddress: u64,
  shName: u32,
): Pinned<Elf64Shdr> | null {
  if (bunIndex < 1) return null;
  const previousSection = readSectionHeader(headers, bunIndex - 1);
  if (previousSection.shType === SHT_NOBITS || (previousSection.shFlags & SHF_ALLOC) === 0n) return null;
  const previousSectionEnd = checkedAddU64(previousSection.shAddr, previousSection.shSize);
  if (previousSectionEnd === null) return null;
  const address = checkedNextMultipleOfU64(previousSectionEnd, 8n);
  if (address === null) return null;
  const offset = checkedAddU64(previousSection.shOffset, wrapU64(address - previousSection.shAddr));
  if (offset === null) return null;
  const stored = zeros(8);
  const isPointer = read(offset, stored) && load64(stored, 0) === bunAddress;
  return isPointer
    ? new Elf64Shdr(
        shName,
        /* shType */ SHT_PROGBITS,
        /* shFlags */ SHF_ALLOC | SHF_WRITE,
        /* shAddr */ address,
        offset,
        /* shSize */ 8n,
        /* shLink */ 0,
        /* shInfo */ 0,
        /* shAddralign */ 8n,
        /* shEntsize */ 0n,
      )
    : null;
}

function appendStringTable(tail: Pinned<TailBuilder>, shName: u32, symbolNames: Bytes): Pinned<Elf64Shdr> {
  "use inline";
  const strtabOffset = tail.nextAlignedOffset();
  tail.bytes.push(0);
  tail.bytes.add(symbolNames);
  return new Elf64Shdr(
    shName,
    /* shType */ SHT_STRTAB,
    /* shFlags */ 0n,
    /* shAddr */ 0n,
    /* shOffset */ strtabOffset,
    /* shSize */ 1n + u64(symbolNames.length),
    /* shLink */ 0,
    /* shInfo */ 0,
    /* shAddralign */ 1n,
    /* shEntsize */ 0n,
  );
}

function appendSymbolTable(
  tail: Pinned<TailBuilder>,
  shName: u32,
  strtabIndex: u32,
  symbols: SymbolTable,
  bunIndex: u16,
  code: u64,
): Pinned<Elf64Shdr> | null {
  const symtabOffset = tail.nextAlignedOffset();
  tail.bytes.add(zeros(24));
  if (appendSymbolEntries(tail.bytes, symbols, 1, bunIndex, code) === null) return null;
  const entryCount: u64 = u64(symbols.len()) + 1n;
  if (!(entryCount <= 0xffffffffn)) return null;
  return new Elf64Shdr(
    shName,
    /* shType */ SHT_SYMTAB,
    /* shFlags */ 0n,
    /* shAddr */ 0n,
    /* shOffset */ symtabOffset,
    /* shSize */ u64(SYMBOL_ENTRY_SIZE) * entryCount,
    /* shLink */ strtabIndex,
    /* shInfo */ int(entryCount),
    /* shAddralign */ 8n,
    /* shEntsize */ u64(SYMBOL_ENTRY_SIZE),
  );
}

function appendSymbolEntries(bytes: Pinned<Buf>, symbols: SymbolTable, namesOffset: u32, bunIndex: u16, code: u64): true | null {
  const length = symbols.entries.length;
  const units = symbols.entries;
  const count = Math.trunc(length / 12);
  for (let i = 0; i < count; i++) {
    const [offset, size, nameOffset]: [u32, u32, u32] = decodeWords(units.subarray(i * 12, (i + 1) * 12));
    const symbol = new SymbolsSymbol(offset, size, nameOffset);
    const checkedAddU322 = checkedAddU32(symbol.nameOffset, namesOffset);
    if (checkedAddU322 === null) return null;
    bytes.add32(checkedAddU322);
    bytes.add(APPEND_SYMBOL_ENTRIES_TABLE);
    bytes.add16(bunIndex);
    const checkedAddU642 = checkedAddU64(code, u64(symbol.offset));
    if (checkedAddU642 === null) return null;
    bytes.add64(checkedAddU642);
    bytes.add64(u64(symbol.size));
  }
  return true;
}

/** Local symbols come first in a table, so the new ones go in front of the first global one. */
function mergeSymbolTable(
  tail: Pinned<TailBuilder>,
  headers: Bytes,
  own: OwnSymbols,
  symbols: SymbolTable,
  bunIndex: u16,
  code: u64,
): true | null {
  const stringsSection = readSectionHeader(headers, own.stringsIndex);
  stringsSection.shOffset = tail.nextAlignedOffset();
  stringsSection.shSize = u64(own.strings.length + symbols.names.length);
  tail.bytes.add(own.strings.bytes());
  tail.bytes.add(symbols.names);
  writeSectionHeader(headers, own.stringsIndex, stringsSection);
  const at = own.firstGlobal * SYMBOL_ENTRY_SIZE;
  const locals = own.entries.room.subarray(0, at);
  const globals = own.entries.room.subarray(at, own.entries.length);
  if (own.strings.length > 0xffffffff) return null;
  const namesOffset = own.strings.length;
  const tableSection = readSectionHeader(headers, own.index);
  tableSection.shOffset = tail.nextAlignedOffset();
  tableSection.shSize = u64(own.entries.length + symbols.len() * SYMBOL_ENTRY_SIZE);
  const shInfo = own.firstGlobal + symbols.len();
  if (shInfo > 0xffffffff) return null;
  tableSection.shInfo = shInfo;
  tail.bytes.add(locals);
  if (appendSymbolEntries(tail.bytes, symbols, namesOffset, bunIndex, code) === null) return null;
  tail.bytes.add(globals);
  writeSectionHeader(headers, own.index, tableSection);
  return true;
}

function appendDebugFrame(tail: Pinned<TailBuilder>, shName: u32, registers: FrameRegisters, code: u64, codeBytes: u64): Pinned<Elf64Shdr> {
  const { framePointer, returnAddress } = registers;
  const frameOffset = tail.nextAlignedOffset();
  const bytes = tail.bytes;
  bytes.add32(FRAME_ENTRY_LENGTH);
  bytes.add32(DW_CIE_ID);
  bytes.pushAll(
    DW_CIE_VERSION,
    EMPTY_AUGMENTATION,
    CODE_ALIGNMENT_FACTOR,
    DATA_ALIGNMENT_FACTOR,
    returnAddress,
    DW_CFA_DEF_CFA,
    framePointer,
    16,
    DW_CFA_OFFSET | returnAddress,
    1,
    DW_CFA_OFFSET | framePointer,
    2,
    DW_CFA_NOP,
    DW_CFA_NOP,
    DW_CFA_NOP,
    DW_CFA_NOP,
  );
  bytes.add32(FRAME_ENTRY_LENGTH);
  bytes.add32(CIE_OFFSET);
  bytes.add64(code);
  bytes.add64(codeBytes);
  return new Elf64Shdr(
    shName,
    /* shType */ SHT_PROGBITS,
    /* shFlags */ 0n,
    /* shAddr */ 0n,
    /* shOffset */ frameOffset,
    /* shSize */ DEBUG_FRAME_SIZE,
    /* shLink */ 0,
    /* shInfo */ 0,
    /* shAddralign */ 8n,
    /* shEntsize */ 0n,
  );
}

export function symbolsTail(fileSize: u64, read: (a: u64, b: Bytes) => boolean, table: Bytes, imageOffset: u64): SymbolsTail | null {
  const header = zeros(64);
  if (!read(0n, header) || failureOf(() => validateElf64Le(header), ThrownElfError) instanceof ThrownElfError) return null;
  const ehdr = readEhdr(header);
  let registers: FrameRegisters;
  if (ehdr.eMachine === EM_X86_64) registers = new FrameRegisters(6, 16);
  else if (ehdr.eMachine === EM_AARCH64) registers = new FrameRegisters(29, 30);
  else return null;
  const sections = readSectionTable(fileSize, read, ehdr);
  if (sections === null) return null;
  const index = sections.symbolsIndex;
  let ownSymbols: OwnSymbols | null;
  if (index !== null) {
    const symbols = readOwnSymbols(fileSize, read, sections, index);
    if (symbols === null) return null;
    ownSymbols = symbols;
  } else {
    ownSymbols = null;
  }
  const { headers, names, namesIndex, bunIndex, bunAddress } = sections;
  const shnum = ehdr.eShnum;
  const firstNewName = names.length >>> 0;
  const pointerName = (firstNewName + POINTER_NAME) >>> 0;
  const pointer = findPointerSection(read, headers.bytes(), bunIndex, bunAddress, pointerName);
  const symbols = SymbolTable.parse(table);
  if (symbols === null) return null;
  const count = symbols.len();
  const symbolNames = symbols.names;
  const code = symbols.codeAddress(bunAddress, imageOffset);
  if (code === null) return null;
  const codeBytes = u64(symbols.codeSize);
  const symtabSize = SYMBOL_ENTRY_SIZE * (count + 1);
  const ownSize: usize = ownSymbols !== null ? ownSymbols.entries.length + ownSymbols.strings.length : 0;
  const tail = pinned(
    new TailBuilder(alignUp(fileSize, 8n), new Buf(names.length + symbolNames.length + symtabSize + ownSize + headers.length + 0x200)),
  );
  names.add(NEW_SECTION_NAMES);
  const namesSection = readSectionHeader(headers.bytes(), namesIndex);
  namesSection.shOffset = tail.nextAlignedOffset();
  namesSection.shSize = u64(names.length);
  tail.bytes.add(names.bytes());
  writeSectionHeader(headers.bytes(), namesIndex, namesSection);
  const bunSection = readSectionHeader(headers.bytes(), bunIndex);
  bunSection.shFlags |= SHF_EXECINSTR;
  writeSectionHeader(headers.bytes(), bunIndex, bunSection);
  const strtabName = (firstNewName + STRTAB_NAME) >>> 0;
  const frameName = (firstNewName + DEBUG_FRAME_NAME) >>> 0;
  const newSections = pinned(roomy<Pinned<Elf64Shdr>>(MAX_NEW_SECTIONS));
  if (ownSymbols !== null) {
    if (mergeSymbolTable(tail, headers.bytes(), ownSymbols, symbols, bunIndex, code) === null) return null;
  } else {
    newSections.push(appendStringTable(tail, strtabName, symbolNames));
    const symbolTable = appendSymbolTable(tail, firstNewName, shnum, symbols, bunIndex, code);
    if (symbolTable === null) return null;
    newSections.push(symbolTable);
  }
  newSections.push(appendDebugFrame(tail, frameName, registers, code, codeBytes));
  const sectionHeadersOffset = tail.nextAlignedOffset();
  tail.bytes.add(headers.bytes());
  const all = newSections.all();
  const elf64_Shdrs: Lasting<Pinned<Elf64Shdr>[]> = pointer !== null ? [pointer] : [];
  for (const shdr of all) {
    const at = tail.bytes.length;
    tail.bytes.resize(at + SECTION_HEADER_SIZE, 0);
    writeStruct3(tail.bytes.room.subarray(at, tail.bytes.length), shdr);
  }
  for (const shdr of elf64_Shdrs) {
    const at = tail.bytes.length;
    tail.bytes.resize(at + SECTION_HEADER_SIZE, 0);
    writeStruct3(tail.bytes.room.subarray(at, tail.bytes.length), shdr);
  }
  const elf64_Shdrs2: Lasting<Pinned<Elf64Shdr>[]> = pointer !== null ? [pointer] : [];
  return new SymbolsTail(
    tail.bytes,
    tail.offset,
    sectionHeadersOffset,
    /* numberOfSections */ (shnum + newSections.length + elf64_Shdrs2.length) & 0xffff,
  );
}
