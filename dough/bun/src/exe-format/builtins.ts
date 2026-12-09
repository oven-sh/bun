"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, bytesOf, isSame } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { Formatter } from "../../rust/formatting.ts";
import { checkedAddUsize, checkedMulUsize, usizeOf } from "../../rust/integers.ts";
import { pinned } from "../../rust/vec.ts";
import { load16, load32 } from "dough";
import type { Elf64Ehdr, Elf64Shdr } from "./elf.ts";
import type { CodeViewRecord } from "./identity.ts";
import { KnownSection } from "./image.ts";
import {
  readStruct,
  readStruct_CodeViewRecord,
  readStruct_DOSHeader,
  readStruct_Elf64Ehdr,
  readStruct_MachHeader64,
  readStruct_OptionalHeader64,
  readStruct_PEHeader,
  readStruct_Section64,
  readStruct_SectionHeader,
  readStruct_SegmentCommand64,
} from "./index.ts";
import type { Section64 } from "./macho-types.ts";
import type { DOSHeader, OptionalHeader64, PEHeader, SectionHeader } from "./pe.ts";
import { SectionError, ThrownSectionError, findKnownSection } from "./section.ts";
import type { MachHeader64, SegmentCommand64 } from "../sys/index.ts";

const MAGIC: Bytes = bytesOf("BUNBLTNS");
const FORMAT_VERSION: u32 = 2;
export const HEADER_SIZE: usize = 48;
const RECORD_SIZE: usize = 6 * 4;

export function builtinsErrorFmt(self: BuiltinsError, formatter: Formatter): true | null {
  switch (self) {
    case BuiltinsError.UnrecognizedExecutable:
      formatter.add("UnrecognizedExecutable");
      return true;
    case BuiltinsError.MissingSection:
      formatter.add("MissingBuiltinsSection");
      return true;
    case BuiltinsError.Invalid:
      formatter.add("InvalidBuiltinsSection");
      return true;
    case BuiltinsError.UnsupportedVersion:
      formatter.add("UnsupportedBuiltinsVersion");
      return true;
    default:
      formatter.add("BuiltinsEngineMismatch");
      return true;
  }
}

export const enum BuiltinsError {
  /** Not an ELF, Mach-O or PE file we can read. */
  UnrecognizedExecutable,
  /** The executable has no builtins section (a bun older than this format). */
  MissingSection,
  /** The section is there but not in a layout this bun understands. */
  Invalid,
  UnsupportedVersion,
  /** The sources were built for a different JavaScriptCore version or set of private names than this bun's. */
  EngineMismatch,
}

function builtinsErrorFrom(error: SectionError): BuiltinsError {
  "use inline";
  switch (error) {
    case SectionError.UnrecognizedExecutable:
      return BuiltinsError.UnrecognizedExecutable;
    case SectionError.MissingSection:
      return BuiltinsError.MissingSection;
    default:
      return BuiltinsError.Invalid;
  }
}

export class Module implements Value {
  constructor(
    /** Registry specifier, e.g. `node:fs` or `internal:streams/readable`. */
    readonly name: Bytes,
    /** Latin-1 module source as InternalModuleRegistry compiles it. */
    readonly source: Bytes,
  ) {}
}

/** A validated view over one executable's builtins section. */
export class Builtins implements Value {
  constructor(
    /** Identifies these sources to bytecode generated from them (JSC's `decodeBuiltinFunction` stamp). */
    public sourceStamp: u32,
    /** Identifies the JavaScriptCore version and private names of the bun that wrote the section (`engineStamp`). */
    readonly engineStamp: u32 | null,
    readonly count: u32,
    readonly records: Bytes,
    readonly depOffsets: Bytes,
    readonly deps: Bytes,
    readonly data: Bytes,
  ) {}

  /** Parse a builtins section (header onward). Trailing bytes past the blob are ignored. */
  static parse(section: Bytes): Pinned<Builtins> {
    if (section.length < HEADER_SIZE || !isSame(section.subarray(0, 8), MAGIC)) throw new ThrownBuiltinsError(BuiltinsError.Invalid);
    const field = (i: usize): u32 => u32At(section, 8 + i * 4);
    if (field(0) !== FORMAT_VERSION) throw new ThrownBuiltinsError(BuiltinsError.UnsupportedVersion);
    const sourceStamp = field(1);
    const count = field(2);
    const modulesOffset = field(3);
    const depOffsetsOffset = field(4);
    const depsOffset = field(5);
    const dataOffset = field(6);
    const dataLen = field(7);
    const field2 = field(8);
    const engineStamp = field2 !== 0 ? field2 : null;
    const len = checkedMulUsize(count, RECORD_SIZE);
    if (len === null) throw new ThrownBuiltinsError(BuiltinsError.Invalid);
    const records = sub(section, modulesOffset, len);
    const depOffsets = sub(section, depOffsetsOffset, (count + 1) * 2);
    const depsLen = u16At(depOffsets, count * 2);
    const deps = sub(section, depsOffset, depsLen * 2);
    const data = sub(section, dataOffset, dataLen);
    for (let i = 0; i < count; i++) {
      const r = records.subarray(i * RECORD_SIZE, i * RECORD_SIZE + RECORD_SIZE);
      for (let k = 0; k < 3; k++) sub(data, u32At(r, k * 8), u32At(r, k * 8 + 4));
    }
    let prev: usize = 0;
    const end = count + 1;
    for (let i = 0; i < end; i++) {
      const off = u16At(depOffsets, i * 2);
      if (off < prev || off > depsLen) throw new ThrownBuiltinsError(BuiltinsError.Invalid);
      prev = off;
    }
    for (let i = 0; i < depsLen; i++) if (u16At(deps, i * 2) >= count) throw new ThrownBuiltinsError(BuiltinsError.Invalid);
    return new Builtins(sourceStamp, engineStamp, count, records, depOffsets, deps, data);
  }

  /** Returns `self` if the bun that owns the `host` section can compile these sources. */
  requireSameEngine(this: Pinned<Builtins>, host: Pinned<Builtins>): Pinned<Builtins> {
    "use inline";
    if (this.engineStamp !== null && this.engineStamp === host.engineStamp) return this;
    throw new ThrownBuiltinsError(BuiltinsError.EngineMismatch);
  }

  module(this: Pinned<Builtins>, id: u32): Module | null {
    if (id >= this.count) return null;
    const r = this.records.subarray(id * RECORD_SIZE, id * RECORD_SIZE + RECORD_SIZE);
    const span = (k: usize): Bytes => {
      const result = u32At(r, k * 8);
      return this.data.subarray(result, result + u32At(r, k * 8 + 4));
    };
    const name = span(0);
    span(1);
    return new Module(name, span(2));
  }

  /** The id of the module whose registry specifier is exactly `name`. */
  find(this: Pinned<Builtins>, name: Bytes): u32 | null {
    const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([0, this.count]);
    const from = ref.value[0];
    const end = ref.value[1];
    let found: u32 | null = null;
    for (let item = from; item < end; item++) {
      const module = this.module(item);
      if (module !== null && isSame(module.name, name)) {
        found = item;
        break;
      }
    }
    return found;
  }
}

export function u32At(bytes: Bytes, offset: usize): u32 {
  return load32(bytes, offset);
}

export function u16At(bytes: Bytes, offset: usize): u16 {
  return load16(bytes, offset);
}

function sub(bytes: Bytes, offset: usize, len: usize): Bytes {
  const addUsize = checkedAddUsize(offset, len);
  const bytes2 = addUsize !== null ? (offset <= addUsize && addUsize <= bytes.length ? bytes.subarray(offset, addUsize) : null) : null;
  if (bytes2 === null) throw new ThrownBuiltinsError(BuiltinsError.Invalid);
  return bytes2;
}

export class Image implements Value {
  constructor(
    public len: usize,
    readonly read: (a: usize, b: Bytes) => boolean,
  ) {}

  range(this: Pinned<Image>, offset: usize, len: usize): [usize, usize] {
    "use inline";
    const addUsize = checkedAddUsize(offset, len);
    if (!(addUsize !== null && addUsize <= this.len)) throw new ThrownSectionError(SectionError.Invalid);
    return [offset, len];
  }

  bytes(this: Pinned<Image>, offset: usize, len: usize): Buf {
    this.range(offset, len);
    const bytes = pinned(Buf.filled(len, 0));
    if (this.read(offset, bytes.bytes())) return bytes.moved();
    throw new ThrownSectionError(SectionError.Invalid);
  }

  structAt(this: Pinned<Image>, offset: usize): Pinned<CodeViewRecord> {
    return readStruct_CodeViewRecord(this.bytes(offset, 24).bytes());
  }

  structAtDOSHeader(this: Pinned<Image>, offset: usize): Pinned<DOSHeader> {
    return readStruct_DOSHeader(this.bytes(offset, 64).bytes());
  }

  structAt_3(this: Pinned<Image>, offset: usize): Pinned<Elf64Ehdr> {
    return readStruct_Elf64Ehdr(this.bytes(offset, 64).bytes());
  }

  structAt_4(this: Pinned<Image>, offset: usize): Pinned<Elf64Shdr> {
    return readStruct(this.bytes(offset, 64).bytes());
  }

  structAt_5(this: Pinned<Image>, offset: usize): MachHeader64 {
    "use inline";
    return readStruct_MachHeader64(this.bytes(offset, 32).bytes());
  }

  structAtOptionalHeader64(this: Pinned<Image>, offset: usize): Pinned<OptionalHeader64> {
    return readStruct_OptionalHeader64(this.bytes(offset, 240).bytes());
  }

  structAtPEHeader(this: Pinned<Image>, offset: usize): Pinned<PEHeader> {
    return readStruct_PEHeader(this.bytes(offset, 24).bytes());
  }

  structAt_8(this: Pinned<Image>, offset: usize): Pinned<Section64> {
    return readStruct_Section64(this.bytes(offset, 80).bytes());
  }

  structAtSectionHeader(this: Pinned<Image>, offset: usize): Pinned<SectionHeader> {
    return readStruct_SectionHeader(this.bytes(offset, 40).bytes());
  }

  structAt_10(this: Pinned<Image>, offset: usize): Pinned<SegmentCommand64> {
    return readStruct_SegmentCommand64(this.bytes(offset, 72).bytes());
  }
}

/** Where the builtins section lies in an executable image of any of the three formats bun ships as: its offset and its length. */
export function findSection(file: Pinned<Image>): [usize, usize] {
  const location = viaSectionError(() => findKnownSection(file, KnownSection.BuiltinModules));
  return [usizeOf(location.fileOffset), usizeOf(location.size)];
}

export class ThrownBuiltinsError {
  constructor(readonly error: BuiltinsError) {}
}

function viaSectionError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownSectionError)) throw e;
    throw new ThrownBuiltinsError(builtinsErrorFrom(e.error));
  }
}
