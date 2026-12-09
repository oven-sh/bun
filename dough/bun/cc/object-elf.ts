// Made by tools/from-rust/cc.sh.
import { int, u64, wrapI64 } from "dough";
import { isText, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { Cursor } from "../rust/lists.ts";
import { isPowerOfTwo } from "../rust/integers.ts";
import { GRP_COMDAT } from "./constants-2.ts";
import {
  SHF_ALLOC,
  SHF_EXECINSTR,
  SHF_TLS,
  SHF_WRITE,
  SHN_ABS,
  SHN_COMMON,
  SHN_XINDEX,
  SHT_GROUP,
  SHT_NOBITS,
  SHT_PROGBITS,
  SHT_REL,
  SHT_RELA,
  SHT_SYMTAB,
  SHT_SYMTAB_SHNDX,
  SHT_X86_64_UNWIND,
  STT_GNU_IFUNC,
} from "./constants-3.ts";
import { Arch, Binding } from "./records.ts";
import { Contents, ElfHeader } from "./records-2.ts";
import { ObjectFile } from "./records-4.ts";
import { ObjectPlaceKind, ObjectSection, ObjectSymbol, Pending, RelocationKind } from "./records-5.ts";
import type { ObjectPlace } from "./records-5.ts";
import { UnreadableKind } from "./records-7.ts";
import { ThrownUnreadable, Version } from "./records-8.ts";
import { STATEMENT_TABLE } from "./tables.ts";
import {
  objectBytesPart,
  objectBytesRecords,
  objectBytesString,
  objectBytesU16,
  objectBytesU32,
  objectBytesU64,
  objectBytesU8,
  objectFileDefault,
  unsupportedRelocation,
  unsupportedThreadLocalFor1,
  versionOf,
} from "./object.ts";

export function elfHeader(from: Bytes): ElfHeader | null {
  const x: u32 | null = objectBytesU32(from, 0n);
  if (x === null) return null;
  const x2: u32 | null = objectBytesU32(from, 4n);
  if (x2 === null) return null;
  const x3: u64 | null = objectBytesU64(from, 8n);
  if (x3 === null) return null;
  const x4: u64 | null = objectBytesU64(from, 24n);
  if (x4 === null) return null;
  const x5: u64 | null = objectBytesU64(from, 32n);
  if (x5 === null) return null;
  const x6: u32 | null = objectBytesU32(from, 40n);
  if (x6 === null) return null;
  const x7: u32 | null = objectBytesU32(from, 44n);
  if (x7 === null) return null;
  const x8: u64 | null = objectBytesU64(from, 48n);
  if (x8 === null) return null;
  return new ElfHeader(x, x2, x3, x4, x5, x6, x7, x8);
}

/** With whether it is indirect. None if there is nothing to do. */
export function elfKindOf(number: u32, arch: Arch): [RelocationKind, boolean] | null {
  if (number === 0 || (arch === Arch.Arm64 && number === 0x100)) return null;
  let x: [RelocationKind, boolean];
  if ((arch === Arch.X64 && number === 1) || (arch === Arch.Arm64 && number === 0x101)) {
    x = [RelocationKind.Address64, false];
  } else if (arch === Arch.X64 && number === 2) {
    x = [RelocationKind.Distance32, false];
  } else if (arch === Arch.X64 && number === 4) {
    x = [RelocationKind.Branch32, false];
  } else if ((arch === Arch.X64 && (number === 9 || (number >= 41 && number <= 43))) || (arch === Arch.Arm64 && number === 315)) {
    x = [RelocationKind.Near32, true];
  } else if ((arch === Arch.X64 && (number === 10 || number === 11)) || (arch === Arch.Arm64 && number === 0x102)) {
    x = [RelocationKind.Address32, false];
  } else if ((arch === Arch.X64 && number === 24) || (arch === Arch.Arm64 && number === 0x104)) {
    x = [RelocationKind.Distance64, false];
  } else {
    if (
      (arch === Arch.X64 && ((number >= 16 && number <= 23) || (number >= 34 && number <= 36) || number === 44 || number === 45)) ||
      (arch === Arch.Arm64 && number >= 0x200 && number <= 573)
    )
      return unsupportedThreadLocalFor1();
    if (arch === Arch.Arm64 && (number === 261 || number === 314)) {
      x = [RelocationKind.Near32, false];
    } else if (arch === Arch.Arm64 && (number === 273 || number === 280)) {
      x = [RelocationKind.Branch19, false];
    } else if (arch === Arch.Arm64 && number === 274) {
      x = [RelocationKind.Near21, false];
    } else if (arch === Arch.Arm64 && (number === 275 || number === 276)) {
      x = [RelocationKind.Page21, false];
    } else if (arch === Arch.Arm64 && (number === 277 || number === 278 || (number >= 284 && number <= 286) || number === 299)) {
      x = [RelocationKind.OffsetInPage, false];
    } else if (arch === Arch.Arm64 && number === 279) {
      x = [RelocationKind.Branch14, false];
    } else if (arch === Arch.Arm64 && (number === 282 || number === 283)) {
      x = [RelocationKind.Branch26, false];
    } else if (arch === Arch.Arm64 && number === 309) {
      x = [RelocationKind.Branch19, true];
    } else if (arch === Arch.Arm64 && number === 311) {
      x = [RelocationKind.Page21, true];
    } else if (arch === Arch.Arm64 && number === 312) {
      x = [RelocationKind.OffsetInPage, true];
    } else if (arch === Arch.Arm64 && number === 313) {
      x = [RelocationKind.OffsetInTable, true];
    } else {
      return unsupportedRelocation(number);
    }
  }
  return x;
}

export function elfContentsOf(header: ElfHeader, name: Bytes): Contents {
  const has = (flag: u64): boolean => (header.flags & flag) !== 0n;
  let isLoaded: boolean;
  switch (header.kind) {
    case SHT_PROGBITS:
    case SHT_NOBITS:
    case 14:
    case 15:
    case 16:
    case SHT_X86_64_UNWIND: {
      isLoaded = true;
      break;
    }
    default: {
      isLoaded = false;
    }
  }
  if (!has(SHF_ALLOC) || !isLoaded || isText(name, ".sframe")) return Contents.Ignored;
  if (isText(name, ".eh_frame")) return Contents.Frames;
  if (has(SHF_TLS)) return Contents.ForEachThread;
  if (has(SHF_EXECINSTR)) return Contents.Code;
  if (has(SHF_WRITE)) return Contents.Data;
  return Contents.Constants;
}

export function elfRead(bytes: Bytes, arch: Arch): ObjectFile {
  const machine = arch === Arch.X64 ? 62 : 183;
  if (!startsWithText(bytes, "\x7fELF\u0002\u0001") || objectBytesU16(bytes, 18n) !== machine) {
    throw new ThrownUnreadable({ kind: UnreadableKind.ForAnotherPlatform });
  }
  const x: u64 | null = objectBytesU64(bytes, 40n);
  if (x === null) {
    throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
  }
  const x2: Bytes | null = objectBytesPart(bytes, x, 64n);
  if (x2 === null) {
    throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
  }
  const x3: ElfHeader | null = elfHeader(x2);
  if (x3 === null) {
    throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
  }
  const x4: u16 | null = objectBytesU16(bytes, 60n);
  if (x4 === null) {
    throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
  }
  const count: u64 = x4 === 0 ? x3.size : u64(x4);
  const x5: u16 | null = objectBytesU16(bytes, 62n);
  if (x5 === null) {
    throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
  }
  const ofNames = x5 === SHN_XINDEX ? x3.link : x5;
  const x6: Gc<Bytes[]> | null = objectBytesRecords(bytes, x, count, 64n);
  if (x6 === null) {
    throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
  }
  const all: Gc<ElfHeader[]> = [];
  let found: boolean = true;
  for (const item of x6) {
    const x7: ElfHeader | null = elfHeader(item);
    if (x7 !== null) all.push(x7);
    if (x7 === null) {
      found = false;
      break;
    }
  }
  if (!found) {
    throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
  }
  const bytesOf2 = (it: ElfHeader): Bytes | null => {
    const x7: Bytes | null = objectBytesPart(bytes, it.offset, it.size);
    return x7 !== null ? x7 : null;
  };
  const bytesAt = (index: u32): Bytes | null => {
    if (!(index < all.length)) return null;
    return bytesOf2(all[index]);
  };
  const x7: Bytes | null = bytesAt(ofNames);
  if (x7 === null) {
    throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
  }
  const object = objectFileDefault();
  for (const it of all) {
    const x8: Bytes | null = objectBytesString(x7, u64(it.name));
    if (x8 === null) {
      throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
    }
    const contents = elfContentsOf(it, x8);
    const hasBytes = contents !== Contents.Ignored && it.kind !== SHT_NOBITS;
    const x10 = Buf.of(x8);
    let x9: Bytes;
    if (hasBytes) {
      const x10: Bytes | null = bytesOf2(it);
      if (x10 === null) {
        throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
      }
      x9 = x10;
    } else {
      x9 = STATEMENT_TABLE;
    }
    object.sections.push(new ObjectSection(x10, contents, x9, it.size, it.align, startsWithText(x8, ".gnu.linkonce.") ? x8 : null, []));
  }
  const find = (kind: u32): ElfHeader | null => {
    let found2: ElfHeader | null = null;
    for (const item of all) {
      if (item.kind === kind) {
        found2 = item;
        break;
      }
    }
    return found2;
  };
  const x8: ElfHeader | null = find(SHT_SYMTAB_SHNDX);
  const largeIndices: Bytes | null = x8 !== null ? bytesOf2(x8) : null;
  const table: ElfHeader | null = find(SHT_SYMTAB);
  if (table !== null) {
    const x9: Bytes | null = bytesAt(table.link);
    if (x9 === null) {
      throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
    }
    const x10: Gc<Bytes[]> | null = objectBytesRecords(bytes, table.offset, table.size / 24n, 24n);
    if (x10 === null) {
      throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
    }
    for (let i = 0; i < x10.length; i++) {
      const it = x10[i];
      const x11: u8 | null = objectBytesU8(it, 4n);
      if (x11 === null) {
        throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
      }
      const x12: u64 | null = objectBytesU64(it, 8n);
      if (x12 === null) {
        throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
      }
      const x13: u16 | null = objectBytesU16(it, 6n);
      if (x13 === null) {
        throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
      }
      let place: ObjectPlace;
      switch (x13) {
        case 0: {
          place = { kind: ObjectPlaceKind.Undefined };
          break;
        }
        case SHN_ABS: {
          place = { kind: ObjectPlaceKind.Absolute, value: x12 };
          break;
        }
        case SHN_COMMON: {
          const x14: u64 | null = objectBytesU64(it, 16n);
          if (x14 === null) {
            throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
          }
          if (!isPowerOfTwo(int(x12 & 0xffffffffn))) {
            throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
          }
          place = { kind: ObjectPlaceKind.Common, size: x14, align: int(x12 & 0xffffffffn) };
          break;
        }
        default: {
          let x14: usize;
          if (x13 === SHN_XINDEX) {
            if (largeIndices === null) {
              throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
            }
            const x15: u32 | null = objectBytesU32(largeIndices, u64(i) * 4n);
            if (x15 === null) {
              throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
            }
            x14 = x15;
          } else {
            x14 = x13;
          }
          place = { kind: ObjectPlaceKind.In, section: x14, offset: x12 };
        }
      }
      if ((x11 & 15) === STT_GNU_IFUNC) {
        throw new ThrownUnreadable({ kind: UnreadableKind.Unsupported, value: "indirect functions" });
      }
      const x14: u32 | null = objectBytesU32(it, 0n);
      if (x14 === null) {
        throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
      }
      const x15: Bytes | null = objectBytesString(x9, u64(x14));
      if (x15 === null) {
        throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
      }
      const x17: [Bytes, Version] = versionOf(x15);
      let x16: Bytes;
      if (x17[1] === Version.Default || place.kind === ObjectPlaceKind.Undefined) {
        const plain: Bytes = x17[0];
        x16 = plain;
      } else {
        x16 = x15;
      }
      const x19 = x11 >> 4;
      object.symbols.push(new ObjectSymbol(x16, x19 === 0 ? Binding.Local : x19 === 1 ? Binding.Global : Binding.Weak, place));
    }
  }
  if (object.symbols.some(x9 => isText(x9.name, "__gnu_lto_slim"))) {
    throw new ThrownUnreadable({ kind: UnreadableKind.Unsupported, value: "code for -flto" });
  }
  for (const it of all) {
    if (it.kind === SHT_GROUP) {
      const at = it.info;
      if (!(at < object.symbols.length)) {
        throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
      }
      const name = object.symbols[at].name;
      const x9: Gc<Bytes[]> | null = objectBytesRecords(bytes, it.offset, it.size / 4n, 4n);
      if (x9 === null) {
        throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
      }
      const words = new Cursor<Bytes>(x9);
      const x10: Bytes | null = words.next();
      if ((x10 !== null ? objectBytesU32(x10, 0n) : null) === GRP_COMDAT && name.length !== 0) {
        for (;;) {
          const member = words.next();
          if (member === null) break;
          const x11: u32 | null = objectBytesU32(member, 0n);
          if (x11 === null) {
            throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
          }
          if (!(x11 < object.sections.length)) {
            throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
          }
          object.sections[x11].group = name;
        }
      }
    } else if (it.kind === SHT_RELA || it.kind === SHT_REL) {
      const at = it.info;
      if (!(at < object.sections.length)) {
        throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
      }
      const section = object.sections[at];
      if (section.contents === Contents.Ignored) continue;
      if (it.kind === SHT_REL) {
        throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
      }
      const x9: Gc<Bytes[]> | null = objectBytesRecords(bytes, it.offset, it.size / 24n, 24n);
      if (x9 === null) {
        throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
      }
      for (const entry of x9) {
        const x10: u64 | null = objectBytesU64(entry, 8n);
        if (x10 === null) {
          throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
        }
        const x11: [RelocationKind, boolean] | null = elfKindOf(int(x10 & 0xffffffffn), arch);
        if (x11 !== null) {
          const kind = x11[0];
          const isIndirect = x11[1];
          const x12: u64 | null = objectBytesU64(entry, 0n);
          if (x12 === null) {
            throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
          }
          const x13: u64 | null = objectBytesU64(entry, 16n);
          if (x13 === null) {
            throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
          }
          section.relocations.push(new Pending(x12, kind, isIndirect, int(x10 >> 32n), wrapI64(x13)));
        }
      }
    }
  }
  return object;
}
