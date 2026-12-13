import { closeSync, fstatSync, openSync } from "node:fs";
import { readAt, stringAt } from "./binary-reader.ts";

export interface SectionHeader {
  name: string;
  nameOffset: number;
  type: number;
  flags: number;
  address: number;
  offset: number;
  size: number;
  link: number;
  info: number;
}

export interface ElfFile {
  fd: number;
  sectionHeadersOffset: number;
  namesIndex: number;
  sections: SectionHeader[];
}

export function openElf(path: string, mode: "r" | "r+", base = 0): ElfFile | undefined {
  const fd = openSync(path, mode);
  const table = readSectionTable(fd, base);
  if (table === undefined) {
    closeSync(fd);
    return undefined;
  }
  const { sectionHeadersOffset, namesIndex } = table;
  const sections = Array.from({ length: table.count }, (_, index) => table.at(index));
  const names = readAt(fd, sections[namesIndex]!.offset, sections[namesIndex]!.size);
  for (const section of sections) section.name = stringAt(names, section.nameOffset);
  return { fd, sectionHeadersOffset, namesIndex, sections };
}

/** Decodes a header when it is asked for, and leaves its name empty: the objects of a debug build have millions. */
function readSectionTable(fd: number, base: number) {
  if (fstatSync(fd).size < base + 64) return undefined;
  const header = readAt(fd, base, 64);
  if (header.readUInt32BE(0) !== 0x7f454c46) return undefined;
  const sectionHeadersOffset = base + Number(header.readBigUInt64LE(0x28));
  let count = header.readUInt16LE(0x3c);
  let namesIndex = header.readUInt16LE(0x3e);
  if (count === 0 || namesIndex === 0xffff) {
    const first = readAt(fd, sectionHeadersOffset, 64);
    if (count === 0) count = Number(first.readBigUInt64LE(0x20));
    if (namesIndex === 0xffff) namesIndex = first.readUInt32LE(0x28);
  }
  const table = readAt(fd, sectionHeadersOffset, count * 64);
  const typeAt = (index: number) => table.readUInt32LE(index * 64 + 4);
  const at = (index: number): SectionHeader => ({
    name: "",
    nameOffset: table.readUInt32LE(index * 64),
    type: typeAt(index),
    flags: Number(table.readBigUInt64LE(index * 64 + 8)),
    address: Number(table.readBigUInt64LE(index * 64 + 16)),
    offset: base + Number(table.readBigUInt64LE(index * 64 + 24)),
    size: Number(table.readBigUInt64LE(index * 64 + 32)),
    link: table.readUInt32LE(index * 64 + 40),
    info: table.readUInt32LE(index * 64 + 44),
  });
  const ofType = (type: number) => {
    for (let index = 0; index < count; index++) if (typeAt(index) === type) return at(index);
    return undefined;
  };
  return { sectionHeadersOffset, namesIndex, count, at, ofType };
}

// The names are those of <elf.h>.
const SHT_SYMTAB = 2;
const SHT_NOBITS = 8;
const SHT_SYMTAB_SHNDX = 18;
const SHF_ALLOC = 2;
const SHF_EXECINSTR = 4;
const SHN_UNDEF = 0;
const SHN_LORESERVE = 0xff00;
const SHN_COMMON = 0xfff2;
const SHN_XINDEX = 0xffff;
const STB_GLOBAL = 1;
const STB_WEAK = 2;
const STT_GNU_IFUNC = 10;
/** The offsets of its fields. */
const Elf64_Sym = { st_name: 0, st_info: 4, st_shndx: 6, st_size: 16, sizeof: 24 };

export interface GlobalDefinition {
  name: string;
  size: bigint;
  /** Weak or common: the linker folds duplicates. */
  foldable: boolean;
}

/** The code and data that the object at `base` defines for other objects. `undefined` if it is not an ELF file. */
export function readGlobalDefinitions(fd: number, base: number): GlobalDefinition[] | undefined {
  const sections = readSectionTable(fd, base);
  if (sections === undefined) return undefined;
  const symbolTable = sections.ofType(SHT_SYMTAB);
  if (symbolTable === undefined) return [];
  const contents = (section: SectionHeader) => readAt(fd, section.offset, section.size);
  const symbols = contents(symbolTable);
  const names = contents(sections.at(symbolTable.link));
  const extended = sections.ofType(SHT_SYMTAB_SHNDX);
  const extendedIndexes = extended && contents(extended);
  const firstNonLocal = symbolTable.info;
  const definitions: GlobalDefinition[] = [];
  for (let index = firstNonLocal; index < symbols.length / Elf64_Sym.sizeof; index++) {
    const at = index * Elf64_Sym.sizeof;
    const info = symbols[at + Elf64_Sym.st_info]!;
    const binding = info >> 4;
    const type = info & 0xf;
    const sectionIndex = symbols.readUInt16LE(at + Elf64_Sym.st_shndx);
    if (sectionIndex === SHN_UNDEF || type === STT_GNU_IFUNC) continue;
    const foldable = binding === STB_WEAK || sectionIndex === SHN_COMMON;
    if (!foldable) {
      if (binding !== STB_GLOBAL || (sectionIndex >= SHN_LORESERVE && sectionIndex !== SHN_XINDEX)) continue;
      const section = sections.at(
        sectionIndex === SHN_XINDEX ? extendedIndexes!.readUInt32LE(index * 4) : sectionIndex,
      );
      if (!(section.flags & (SHF_ALLOC | SHF_EXECINSTR)) && section.type !== SHT_NOBITS) continue;
    }
    definitions.push({
      name: stringAt(names, symbols.readUInt32LE(at + Elf64_Sym.st_name)),
      size: symbols.readBigUInt64LE(at + Elf64_Sym.st_size),
      foldable,
    });
  }
  return definitions;
}
