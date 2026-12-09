"use on demand";
import { isSame } from "../../rust/bytes.ts";
import { checkedAddUsize, usizeOf } from "../../rust/integers.ts";
import { pinned } from "../../rust/vec.ts";
import { u64 } from "dough";
import { LC_SEGMENT_64, sliceToNul } from "../ahead.ts";
import { type Image, u32At } from "./builtins.ts";
import { type Elf64Shdr, SHT_NOBITS } from "./elf.ts";
import {
  EXECUTABLE_FORMAT_MAGIC_SIZE,
  ExecutableFormat,
  type KnownSection,
  SectionLocation,
  type SectionNames,
  executableFormatFromMagic,
  knownSectionNames,
} from "./image.ts";
import { PE_SIGNATURE } from "./pe.ts";

export const enum SectionError {
  UnrecognizedExecutable,
  MissingSection,
  Invalid,
}

export function findKnownSection(file: Pinned<Image>, section: KnownSection): SectionLocation {
  const names = knownSectionNames(section);
  const magic = pinned(file.bytes(0, Math.min(file.len, EXECUTABLE_FORMAT_MAGIC_SIZE)));
  const executableFormat = executableFormatFromMagic(magic.bytes());
  if (executableFormat !== null && executableFormat === ExecutableFormat.Elf) return findElf(file, names);
  if (executableFormat !== null && executableFormat === ExecutableFormat.MachO) return findMacho(file, names);
  if (executableFormat !== null && executableFormat === ExecutableFormat.Pe) return findPe(file, names);
  throw new ThrownSectionError(SectionError.UnrecognizedExecutable);
}

function findElf(file: Pinned<Image>, names: Pinned<SectionNames>): SectionLocation {
  if (file.len < 64) throw new ThrownSectionError(SectionError.UnrecognizedExecutable);
  const ehdr = file.structAt_3(0);
  // EI_CLASS = ELFCLASS64, EI_DATA = ELFDATA2LSB: every target bun builds for.
  if (ehdr.eIdent[4] !== 2 || ehdr.eIdent[5] !== 1) throw new ThrownSectionError(SectionError.UnrecognizedExecutable);
  const shdr = (file: Pinned<Image>, index: usize): Pinned<Elf64Shdr> => {
    const offset = checkedAddUsize(index * 64, usizeOf(ehdr.eShoff));
    if (offset === null) throw new ThrownSectionError(SectionError.Invalid);
    return file.structAt_4(offset);
  };
  if (ehdr.eShstrndx >= ehdr.eShnum) throw new ThrownSectionError(SectionError.MissingSection);
  const strtabHdr = shdr(file, ehdr.eShstrndx);
  const strtab = pinned(file.bytes(toUsize(strtabHdr.shOffset), toUsize(strtabHdr.shSize)));
  const end = ehdr.eShnum;
  for (let i = 0; i < end; i++) {
    const s = shdr(file, i);
    if (s.shName > strtab.length) continue;
    const name = strtab.room.subarray(s.shName, strtab.length);
    if (isSame(sliceToNul(name), names.elf)) {
      if (s.shType === SHT_NOBITS) throw new ThrownSectionError(SectionError.Invalid);
      file.range(toUsize(s.shOffset), toUsize(s.shSize));
      return new SectionLocation(s.shAddr, s.shOffset, s.shSize);
    }
  }
  throw new ThrownSectionError(SectionError.MissingSection);
}

function findMacho(file: Pinned<Image>, names: Pinned<SectionNames>): SectionLocation {
  const header = file.structAt_5(0);
  let offset: usize = 32;
  const end = header.ncmds;
  for (let i = 0; i < end; i++) {
    const command = pinned(file.bytes(offset, 8));
    const cmd = u32At(command.bytes(), 0);
    const cmdsize = u32At(command.bytes(), 4);
    if (cmdsize < 8) throw new ThrownSectionError(SectionError.Invalid);
    if (cmd === LC_SEGMENT_64) {
      const seg = file.structAt_10(offset);
      let sectOffset: usize = offset + 72;
      const end = seg.nsects;
      for (let i2 = 0; i2 < end; i2++) {
        if (sectOffset + 80 > offset + cmdsize) throw new ThrownSectionError(SectionError.Invalid);
        const sect = file.structAt_8(sectOffset);
        if (isSame(sect.sectName(), names.machoSection) && isSame(sect.segName(), names.machoSegment)) {
          file.range(sect.offset, toUsize(sect.size));
          return new SectionLocation(sect.addr, u64(sect.offset), sect.size);
        }
        sectOffset += 80;
      }
    }
    const addUsize = checkedAddUsize(offset, cmdsize);
    if (addUsize === null) throw new ThrownSectionError(SectionError.Invalid);
    offset = addUsize;
  }
  throw new ThrownSectionError(SectionError.MissingSection);
}

function findPe(file: Pinned<Image>, names: Pinned<SectionNames>): SectionLocation {
  const dos = file.structAtDOSHeader(0);
  const peOffset = dos.eLfanew;
  const pe = file.structAtPEHeader(peOffset);
  if (pe.signature !== PE_SIGNATURE) throw new ThrownSectionError(SectionError.UnrecognizedExecutable);
  const x = checkedAddUsize(peOffset, 24 + pe.sizeOfOptionalHeader);
  if (x === null) throw new ThrownSectionError(SectionError.Invalid);
  let offset: usize = x;
  const end = pe.numberOfSections;
  for (let i = 0; i < end; i++) {
    const s = file.structAtSectionHeader(offset);
    if (isSame(s.name, names.pe)) {
      // virtual_size is the payload; size_of_raw_data is that rounded up to the file alignment.
      const len = s.virtualSize !== 0 ? Math.min(s.virtualSize, s.sizeOfRawData) : s.sizeOfRawData;
      file.range(s.pointerToRawData, len);
      return new SectionLocation(u64(s.virtualAddress), u64(s.pointerToRawData), u64(len));
    }
    offset += 40;
  }
  throw new ThrownSectionError(SectionError.MissingSection);
}

function toUsize(v: u64): usize {
  return usizeOf(v);
}

export class ThrownSectionError {
  constructor(readonly error: SectionError) {}
}
