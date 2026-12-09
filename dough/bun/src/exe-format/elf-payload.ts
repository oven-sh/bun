"use on demand";
import { bytesOf64 } from "../../rust/buf.ts";
import { type Bytes, isSame, isText, kept, startsWithText } from "../../rust/bytes.ts";
import { isSomeAnd, orderOf } from "../../rust/core.ts";
import {
  checkedAddU64,
  checkedAddUsize,
  checkedNextMultipleOfU64,
  minU64,
  saturatingAddU64,
  saturatingMulU64,
  usizeOf,
} from "../../rust/integers.ts";
import { positionFrom } from "../../rust/lists.ts";
import { Vec, pinned, vecOf } from "../../rust/vec.ts";
import { ch, load64, subarray, u64, wrapU64 } from "dough";
import {
  PT_INTERP,
  PT_LOAD,
  PartKind,
  ReadOnce,
  TemplateBytesKind,
  getValueOfTemplateBytes,
  immutableLastIndexOfChar,
  sliceToNul,
  templateBytesReadOnce,
} from "../ahead.ts";
import {
  BunSectionInfo,
  ELF64_PHDR_ZEROED,
  EM_AARCH64,
  EM_PPC64,
  type Elf64Ehdr,
  Elf64Phdr,
  type Elf64Shdr,
  ElfError,
  INTERP_MAP,
  PF_W,
  SHF_ALLOC,
  SHF_TLS,
  SHT_NOBITS,
  ThrownElfError,
  hostUsesNixStoreInterpreter,
  readEhdr,
  validateElf64Le,
  writeU64Le,
} from "./elf.ts";
import { PAYLOAD_SEGMENT_COUNT, PT_BUN_PAYLOAD, PT_NULL, findReservedSegment } from "./elf-program-headers.ts";
import { KnownSection, knownSectionNames } from "./image.ts";
import { alignUp, readStruct, readStruct_Elf64Phdr, writeStruct3, writeStruct_Elf64Phdr } from "./index.ts";
import type { TemplateBytes } from "./mapped-file.ts";

export function copyPiece(piece: Piece): Piece {
  switch (piece.kind) {
    case PieceTag.Bytes:
      return { kind: PieceTag.Bytes, value: piece.value };
    case PieceTag.Zeros:
      return { kind: PieceTag.Zeros, value: piece.value };
    case PieceTag.Length:
      return { kind: PieceTag.Length, value: kept(piece.value) };
  }
}

export const enum PieceTag {
  Bytes,
  Zeros,
  Length,
}
export type Piece =
  | { readonly kind: PieceTag.Bytes; readonly value: Pinned<ReadOnce> }
  | { readonly kind: PieceTag.Zeros; readonly value: u64 }
  | { readonly kind: PieceTag.Length; readonly value: Bytes };

export function pieceLen(self: Piece): u64 {
  switch (self.kind) {
    case PieceTag.Bytes: {
      const bytes = self.value;
      const x = bytes.bytes;
      const bytes2 = x.kind === PartKind.Kept ? x.value : x.value;
      return u64(bytes2.length);
    }
    case PieceTag.Zeros:
      return self.value;
    case PieceTag.Length:
      return 8n;
  }
}

class ProgramHeaderWrite implements Value {
  constructor(
    public fileOffset: u64,
    public header: Elf64Phdr,
  ) {}

  copy(): ProgramHeaderWrite {
    return new ProgramHeaderWrite(this.fileOffset, this.header);
  }
}

const enum ReservedSegmentUseKind {
  Absent,
  HoldsPayload,
  Unused,
}
type ReservedSegmentUse =
  | { readonly kind: ReservedSegmentUseKind.Absent }
  | { readonly kind: ReservedSegmentUseKind.HoldsPayload; readonly headerIndex: usize; readonly headerCount: usize; readonly address: u64 }
  | { readonly kind: ReservedSegmentUseKind.Unused; readonly headerIndex: usize; readonly headerCount: usize };

export class ElfFile implements Value {
  constructor(public data: TemplateBytes) {}

  /**
   * If PT_INTERP points into a Nix/Guix store path, rewrite it to the
   * standard FHS path so `bun build --compile` output stays portable when
   * the bun binary itself was patchelf'd (NixOS autoPatchelfHook). See #24742.
   *
   * Skipped when the host system itself uses a Nix/Guix store interpreter
   * (i.e. the running bun process has a store-path PT_INTERP): on NixOS
   * `/lib64/ld-linux-x86-64.so.2` is a stub that refuses to run generic
   * binaries, so normalizing there would break locally-run compiled output
   * (#29290). Cross-compile-style portability is preserved on any non-Nix
   * Linux host that happens to have a patchelf'd bun installed.
   *
   * Store paths are always longer than the FHS path, so this is an in-place
   * shrink — no segment moves. No-op for any other interpreter.
   */
  normalizeInterpreter(this: Pinned<ElfFile>): void {
    // Don't rewrite on Nix/Guix hosts — the FHS path is a stub loader there.
    if (hostUsesNixStoreInterpreter()) return;
    const data = this.data;
    let bytes: Bytes;
    if (data.kind === TemplateBytesKind.Kept) {
      bytes = data.value;
    } else {
      const mapping = data.value;
      bytes = mapping.pages!.subarray(0, mapping.length);
    }
    const ehdr = readEhdr(bytes);
    const phdrSize = 56;
    // Bounds-check the program header table up-front; --compile-executable-path
    // accepts arbitrary files, so a corrupt e_phoff/e_phnum must not panic.
    const phdrTableEnd = saturatingAddU64(ehdr.ePhoff, saturatingMulU64(u64(ehdr.ePhnum), u64(phdrSize)));
    const data2 = this.data;
    let bytes2: Bytes;
    if (data2.kind === TemplateBytesKind.Kept) {
      bytes2 = data2.value;
    } else {
      const mapping = data2.value;
      bytes2 = mapping.pages!.subarray(0, mapping.length);
    }
    if (phdrTableEnd > u64(bytes2.length)) return;
    const end = ehdr.ePhnum;
    for (let i = 0; i < end; i++) {
      const phdrOffset = usizeOf(ehdr.ePhoff) + i * phdrSize;
      const data = this.data;
      let bytes: Bytes;
      if (data.kind === TemplateBytesKind.Kept) {
        bytes = data.value;
      } else {
        const mapping = data.value;
        bytes = mapping.pages!.subarray(0, mapping.length);
      }
      const phdr = readStruct_Elf64Phdr(bytes.subarray(phdrOffset, phdrOffset + phdrSize));
      if (phdr.pType !== PT_INTERP) continue;
      const interpOffset = usizeOf(phdr.pOffset);
      const interpFilesz = usizeOf(phdr.pFilesz);
      const addUsize = checkedAddUsize(interpOffset, interpFilesz);
      if (addUsize === null) return;
      const data2 = this.data;
      let bytes2: Bytes;
      if (data2.kind === TemplateBytesKind.Kept) {
        bytes2 = data2.value;
      } else {
        const mapping = data2.value;
        bytes2 = mapping.pages!.subarray(0, mapping.length);
      }
      if (addUsize > bytes2.length) return;
      const data3 = this.data;
      let bytes3: Bytes;
      if (data3.kind === TemplateBytesKind.Kept) {
        bytes3 = data3.value;
      } else {
        const mapping = data3.value;
        bytes3 = mapping.pages!.subarray(0, mapping.length);
      }
      const interpRegion = bytes3.subarray(interpOffset, interpOffset + interpFilesz);
      const current = sliceToNul(interpRegion);
      if (!startsWithText(current, "/nix/store/") && !startsWithText(current, "/gnu/store/")) return;
      const lastSlash = immutableLastIndexOfChar(current, ch("/"));
      if (lastSlash === null) return;
      const basename = current.subarray(lastSlash + 1);
      let replacement: Bytes | null = null;
      for (const entry of [INTERP_MAP[0], INTERP_MAP[1], INTERP_MAP[2], INTERP_MAP[3]] as const) {
        if (isSame(basename, entry[0])) {
          replacement = entry[1];
          break;
        }
      }
      if (replacement === null) return;
      // FHS path + NUL must fit in the existing segment (always true for
      // store paths: 32-char hash + pname + "/lib/" alone exceeds any FHS path).
      if (replacement.length + 1 > interpFilesz) return;
      const data4 = this.data;
      const bytes4 = data4.kind === TemplateBytesKind.Kept ? getValueOfTemplateBytes(this.data) : data4.value.bytesAndFile()[0];
      const interpRegion2 = bytes4.subarray(interpOffset, interpOffset + interpFilesz);
      interpRegion2.set(replacement);
      const from = replacement.length;
      interpRegion2.fill(0, from, interpRegion2.length);
      const newSize: u64 = u64(replacement.length) + 1n;
      // p_filesz @ +32, p_memsz @ +40 in Elf64_Phdr
      const data5 = this.data;
      const bytes5 = data5.kind === TemplateBytesKind.Kept ? getValueOfTemplateBytes(this.data) : data5.value.bytesAndFile()[0];
      writeU64Le(bytes5.subarray(phdrOffset + 32, phdrOffset + 32 + 8), newSize);
      const data6 = this.data;
      const bytes6 = data6.kind === TemplateBytesKind.Kept ? getValueOfTemplateBytes(this.data) : data6.value.bytesAndFile()[0];
      writeU64Le(bytes6.subarray(phdrOffset + 40, phdrOffset + 40 + 8), newSize);
      this.updateInterpSectionSize(ehdr, newSize);
      return;
    }
  }

  /**
   * Best-effort: keep the `.interp` section header's `shSize` consistent with
   * the rewritten PT_INTERP so `readelf -S` shows accurate metadata. The kernel
   * only consults PT_INTERP, so any failure here is silently ignored.
   */
  updateInterpSectionSize(this: Pinned<ElfFile>, ehdr: Pinned<Elf64Ehdr>, newSize: u64): void {
    const shdrSize = 64;
    const shnum = ehdr.eShnum;
    if (shnum === 0 || ehdr.eShstrndx >= shnum) return;
    const shdrTableEnd = saturatingAddU64(ehdr.eShoff, saturatingMulU64(u64(shnum), u64(shdrSize)));
    const data = this.data;
    let bytes: Bytes;
    if (data.kind === TemplateBytesKind.Kept) {
      bytes = data.value;
    } else {
      const mapping = data.value;
      bytes = mapping.pages!.subarray(0, mapping.length);
    }
    if (shdrTableEnd > u64(bytes.length)) return;
    const strtabShdr = this.readShdr(ehdr.eShoff, ehdr.eShstrndx);
    const strtabEnd = saturatingAddU64(strtabShdr.shOffset, strtabShdr.shSize);
    const data2 = this.data;
    let bytes2: Bytes;
    if (data2.kind === TemplateBytesKind.Kept) {
      bytes2 = data2.value;
    } else {
      const mapping = data2.value;
      bytes2 = mapping.pages!.subarray(0, mapping.length);
    }
    if (strtabEnd > u64(bytes2.length)) return;
    const strtabOff = usizeOf(strtabShdr.shOffset);
    const strtabLen = usizeOf(strtabShdr.shSize);
    for (let i = 0; i < shnum; i++) {
      const shdr = this.readShdr(ehdr.eShoff, i);
      if (shdr.shName >= strtabLen) continue;
      const data = this.data;
      let bytes: Bytes;
      if (data.kind === TemplateBytesKind.Kept) {
        bytes = data.value;
      } else {
        const mapping = data.value;
        bytes = mapping.pages!.subarray(0, mapping.length);
      }
      const strtab = bytes.subarray(strtabOff, strtabOff + strtabLen);
      const name = sliceToNul(strtab.subarray(shdr.shName));
      if (!isText(name, ".interp")) continue;
      // sh_size @ +32 in Elf64_Shdr
      const shdrOffset = usizeOf(ehdr.eShoff) + i * shdrSize;
      const data2 = this.data;
      const bytes2 = data2.kind === TemplateBytesKind.Kept ? getValueOfTemplateBytes(this.data) : data2.value.bytesAndFile()[0];
      writeU64Le(bytes2.subarray(shdrOffset + 32, shdrOffset + 32 + 8), newSize);
      return;
    }
  }

  /** Returns the file offset and section index of the `.bun` section. */
  findBunSection(this: Pinned<ElfFile>, ehdr: Pinned<Elf64Ehdr>): BunSectionInfo {
    const shdrSize = 64;
    const { eShoff: shdrTableOffset, eShnum: shnum } = ehdr;
    if (shnum === 0) throw new ThrownElfError(ElfError.BunSectionNotFound);
    const x = checkedAddU64(shdrTableOffset, u64(shnum) * u64(shdrSize));
    let isTableInFile: boolean;
    if (x !== null) {
      const data = this.data;
      let bytes: Bytes;
      if (data.kind === TemplateBytesKind.Kept) {
        bytes = data.value;
      } else {
        const mapping = data.value;
        bytes = mapping.pages!.subarray(0, mapping.length);
      }
      isTableInFile = x <= u64(bytes.length);
    } else {
      isTableInFile = false;
    }
    if (!isTableInFile || ehdr.eShstrndx >= shnum) throw new ThrownElfError(ElfError.InvalidElfFile);
    // Read the .shstrtab section to get section names
    const shstrtabShdr = this.readShdr(shdrTableOffset, ehdr.eShstrndx);
    const { shOffset: strtabOffset, shSize: strtabSize } = shstrtabShdr;
    const checkedAddU642 = checkedAddU64(strtabOffset, strtabSize);
    let isStrtabInFile: boolean;
    if (checkedAddU642 !== null) {
      const data = this.data;
      let bytes: Bytes;
      if (data.kind === TemplateBytesKind.Kept) {
        bytes = data.value;
      } else {
        const mapping = data.value;
        bytes = mapping.pages!.subarray(0, mapping.length);
      }
      isStrtabInFile = checkedAddU642 <= u64(bytes.length);
    } else {
      isStrtabInFile = false;
    }
    if (!isStrtabInFile) throw new ThrownElfError(ElfError.InvalidElfFile);
    const data = this.data;
    let bytes: Bytes;
    if (data.kind === TemplateBytesKind.Kept) {
      bytes = data.value;
    } else {
      const mapping = data.value;
      bytes = mapping.pages!.subarray(0, mapping.length);
    }
    const strtab = bytes.subarray(usizeOf(strtabOffset), usizeOf(strtabOffset) + usizeOf(strtabSize));
    // Search for .bun section
    for (let i = 0; i < shnum; i++) {
      const shdr = this.readShdr(shdrTableOffset, i);
      const nameOffset = shdr.shName;
      if (nameOffset < strtab.length) {
        const name = sliceToNul(strtab.subarray(nameOffset));
        if (isSame(name, knownSectionNames(KnownSection.Payload).elf))
          return new BunSectionInfo(/* fileOffset */ shdr.shOffset, /* vaddr */ shdr.shAddr, shdr.shSize, /* sectionIndex */ i);
      }
    }
    throw new ThrownElfError(ElfError.BunSectionNotFound);
  }

  static over(data: TemplateBytes): Pinned<ElfFile> {
    let bytes: Bytes;
    if (data.kind === TemplateBytesKind.Kept) {
      bytes = data.value;
    } else {
      const mapping = data.value;
      bytes = mapping.pages!.subarray(0, mapping.length);
    }
    validateElf64Le(bytes);
    return new ElfFile(data);
  }

  /**
   * Find the `.bun` section and place the payload so the kernel `mmap`s it at exec time alongside the rest of the binary.
   * `parts`, one behind the other, are the payload.
   */
  bunSectionInPieces(this: Pinned<ElfFile>, parts: Lasting<Bytes[]>, code: [u64, u64] | null): Vec<Piece> {
    let sum: u64 = 0n;
    for (const part of parts) sum += u64(part.length);
    const plan = this.planPayload(sum, code);
    this.writePayloadHeaders(plan);
    const headEnd = plan.headEnd();
    const data = templateBytesReadOnce(this.data);
    const takeUpTo = (end: u64): Pinned<ReadOnce> => {
      const end2 = usizeOf(end);
      return data.takeFirst(end2 - data.offset);
    };
    const head = takeUpTo(headEnd);
    takeUpTo(plan.tailStart);
    const tail = takeUpTo(plan.tailEnd);
    const pieces = pinned(
      vecOf<Piece>([
        { kind: PieceTag.Bytes, value: head },
        { kind: PieceTag.Zeros, value: wrapU64(plan.fileOffset - headEnd) },
        { kind: PieceTag.Length, value: bytesOf64(sum) },
      ]),
    );
    for (const part of parts) pieces.push({ kind: PieceTag.Bytes, value: ReadOnce.kept(part) });
    pieces.push({ kind: PieceTag.Zeros, value: wrapU64(plan.alignedSize - plan.contentSize) });
    pieces.push({ kind: PieceTag.Bytes, value: tail });
    return pieces.moved();
  }

  /** Where the first byte of a payload of this length is at run time. `null`: the loader chooses where the executable goes. */
  payloadAddress(this: Pinned<ElfFile>, payloadLength: u64): u64 | null {
    const data = this.data;
    let bytes: Bytes;
    if (data.kind === TemplateBytesKind.Kept) {
      bytes = data.value;
    } else {
      const mapping = data.value;
      bytes = mapping.pages!.subarray(0, mapping.length);
    }
    if (readEhdr(bytes).eType !== ET_EXEC) return null;
    const plan = this.planPayload(payloadLength, null);
    // The payload stands behind its length.
    return wrapU64(plan.address + 8n);
  }

  readShdr(this: Pinned<ElfFile>, tableOffset: u64, index: u16): Pinned<Elf64Shdr> {
    const offset = wrapU64(tableOffset + u64(index) * 64n);
    const data = this.data;
    let bytes: Bytes;
    if (data.kind === TemplateBytesKind.Kept) {
      bytes = data.value;
    } else {
      const mapping = data.value;
      bytes = mapping.pages!.subarray(0, mapping.length);
    }
    return readStruct(bytes.subarray(usizeOf(offset), usizeOf(offset) + 64));
  }

  planPayload(this: Pinned<ElfFile>, payloadLength: u64, code: [u64, u64] | null): Pinned<PayloadPlan> {
    const data = this.data;
    let bytes: Bytes;
    if (data.kind === TemplateBytesKind.Kept) {
      bytes = data.value;
    } else {
      const mapping = data.value;
      bytes = mapping.pages!.subarray(0, mapping.length);
    }
    const ehdr = readEhdr(bytes);
    const bunSection = this.findBunSection(ehdr);
    const pageSize = ElfFile.pageSize(ehdr);
    const contentSize = wrapU64(8n + payloadLength);
    const alignedSize = alignUp(contentSize, pageSize);
    const payloadSpan = this.findPayloadSpan(ehdr, bunSection, pageSize);
    const place =
      payloadSpan !== null
        ? this.placeOverSpan(ehdr, payloadSpan[0], payloadSpan[1], alignedSize)
        : this.placeOnLinkedSegments(ehdr, bunSection, alignedSize, pageSize);
    const { replacesPayload, mapping } = place;
    let spareHeaders = place.spareHeaders;
    const tail = place.tail;
    const headerSize: u64 = 8n;
    let codeInSection: [u64, u64] | null;
    if (code !== null) {
      const from = wrapU64(code[0] + headerSize);
      const to = wrapU64(code[1] + headerSize);
      codeInSection =
        from % pageSize === 0n && to % pageSize === 0n && from < to && to <= alignedSize
          ? [wrapU64(code[0] + headerSize), wrapU64(code[1] + headerSize)]
          : null;
    } else {
      codeInSection = null;
    }
    const headerWrite = (index: usize, header: Elf64Phdr): Pinned<ProgramHeaderWrite> =>
      new ProgramHeaderWrite(wrapU64(ehdr.ePhoff + u64(index * 56)), header);
    // A payload of an earlier build without code ends the linked segment, or is a segment.
    let linkedHeader: Pinned<ProgramHeaderWrite> | null = null;
    if (replacesPayload && codeInSection !== null && spareHeaders[0] === mapping.headerIndex + 1) {
      const linkedSize = wrapU64(mapping.address - mapping.header.pVaddr);
      if (linkedSize === 0n) {
        spareHeaders = [mapping.headerIndex, spareHeaders[1]];
      } else if (Math.max(spareHeaders[1] - spareHeaders[0], 0) >= PAYLOAD_SEGMENT_COUNT) {
        const linked = new Elf64Phdr(
          mapping.header.pType,
          mapping.header.pFlags,
          mapping.header.pOffset,
          mapping.header.pVaddr,
          mapping.header.pPaddr,
          /* pFilesz */ linkedSize,
          /* pMemsz */ linkedSize,
          mapping.header.pAlign,
        );
        linkedHeader = headerWrite(mapping.headerIndex, linked);
        mapping.headerIndex = spareHeaders[0];
        mapping.header = new Elf64Phdr(
          mapping.header.pType,
          mapping.header.pFlags,
          /* pOffset */ mapping.fileOffset,
          /* pVaddr */ mapping.address,
          /* pPaddr */ mapping.address,
          /* pFilesz */ alignedSize,
          /* pMemsz */ alignedSize,
          /* pAlign */ pageSize,
        );
      }
    }
    const hasOwnSegment = mapping.headerIndex >= spareHeaders[0] && mapping.headerIndex < spareHeaders[1];
    const [from, end] = spareHeaders;
    const headerWrites = pinned(new Vec<Pinned<ProgramHeaderWrite>>());
    headerWrites.reserve(Math.max(end - from, 0));
    for (let i = from; i < end; i++) headerWrites.push(headerWrite(i, ELF64_PHDR_ZEROED));
    if (codeInSection !== null && hasOwnSegment && Math.max(spareHeaders[1] - spareHeaders[0], 0) >= PAYLOAD_SEGMENT_COUNT) {
      const programHeaderWrites = headerWrites.all();
      const parts = mapping.splitAtCode(codeInSection);
      const elf64_Phdrs: Lasting<Elf64Phdr[]> = [parts[0], parts[1], parts[2], parts[3]];
      const count = Math.min(programHeaderWrites.length, 4);
      for (let i = 0; i < count; i++) {
        const write = programHeaderWrites[i];
        const header = elf64_Phdrs[i];
        write.header = header;
      }
    } else {
      if (hasOwnSegment) headerWrites.room[0].header = mapping.header;
      else headerWrites.push(headerWrite(mapping.headerIndex, mapping.header));
    }
    if (linkedHeader !== null) headerWrites.push(linkedHeader.copy());
    const movedTailStart = checkedAddU64(mapping.fileOffset, alignedSize);
    if (!(movedTailStart !== null && checkedAddU64(movedTailStart, wrapU64(tail[1] - tail[0])) !== null))
      throw new ThrownElfError(ElfError.InvalidElfFile);
    const plan = pinned(
      new PayloadPlan(
        replacesPayload,
        bunSection.fileOffset,
        bunSection.sectionIndex,
        mapping.address,
        mapping.fileOffset,
        contentSize,
        alignedSize,
        tail[0],
        tail[1],
        movedTailStart,
        /* sectionHeadersOffset */ ehdr.eShoff,
        /* sectionCount */ ehdr.eShnum,
        headerWrites.moved(),
      ),
    );
    // `writePayloadHeaders` writes at offsets read before the tail moves.
    if (!plan.hasHeadersInHead()) throw new ThrownElfError(ElfError.InvalidElfFile);
    return plan;
  }

  writeEhdrShoff(this: Pinned<ElfFile>, newShoff: u64): void {
    // e_shoff is at offset 40 in Elf64_Ehdr
    const data = this.data;
    const bytes = data.kind === TemplateBytesKind.Kept ? getValueOfTemplateBytes(this.data) : data.value.bytesAndFile()[0];
    writeU64Le(bytes.subarray(40, 48), newShoff);
  }

  static pageSize(ehdr: Pinned<Elf64Ehdr>): u64 {
    "use inline";
    // 64KB
    if (ehdr.eMachine === EM_AARCH64 || ehdr.eMachine === EM_PPC64) return 0x10000n;
    // 4KB
    return 0x1000n;
  }

  placeOnLinkedSegments(
    this: Pinned<ElfFile>,
    ehdr: Pinned<Elf64Ehdr>,
    bunSection: BunSectionInfo,
    alignedSize: u64,
    pageSize: u64,
  ): PayloadPlace {
    const segments = this.findLoadSegments(ehdr, bunSection.vaddr);
    const rwPhdr = segments.rwPhdr;
    const replacesPayload = this.bunSectionIsPayload(ehdr, bunSection, rwPhdr, segments.maxVaddrEnd, pageSize);
    const replacedAddress = replacesPayload ? bunSection.vaddr : null;
    const appended = segments.computeAppendedMapping(replacedAddress, alignedSize, pageSize);
    const tail = this.findTail(ehdr, rwPhdr);
    const reserved = this.reservedSegment(replacesPayload, segments.maxVaddrEnd, alignedSize, pageSize);
    let mapping: Pinned<PayloadMapping>;
    let spareHeaders: [usize, usize];
    switch (reserved.kind) {
      case ReservedSegmentUseKind.HoldsPayload: {
        const { headerIndex, headerCount, address } = reserved;
        // The writable segment stays as it is, so `.bss` gets no file bytes.
        const fileOffset = alignUp(tail[0], pageSize);
        const header = new Elf64Phdr(
          rwPhdr.pType,
          rwPhdr.pFlags,
          /* pOffset */ fileOffset,
          /* pVaddr */ address,
          /* pPaddr */ address,
          /* pFilesz */ alignedSize,
          /* pMemsz */ alignedSize,
          /* pAlign */ pageSize,
        );
        const mapping2 = pinned(new PayloadMapping(address, fileOffset, headerIndex, header));
        mapping = mapping2;
        spareHeaders = [headerIndex, headerIndex + headerCount];
        break;
      }
      case ReservedSegmentUseKind.Unused: {
        const { headerIndex, headerCount } = reserved;
        mapping = appended;
        spareHeaders = [headerIndex, headerIndex + headerCount];
        break;
      }
      case ReservedSegmentUseKind.Absent:
        mapping = appended;
        spareHeaders = [0, 0];
        break;
    }
    return new PayloadPlace(replacesPayload, mapping, spareHeaders, tail);
  }

  /** The header that spans a payload with compiled code from an earlier build (`splitAtCode`), and its index. */
  findPayloadSpan(this: Pinned<ElfFile>, ehdr: Pinned<Elf64Ehdr>, bunSection: BunSectionInfo, pageSize: u64): [usize, Elf64Phdr] | null {
    const phdrSize = 56;
    const f = (offset: usize): Bytes | null => {
      const data = this.data;
      let bytes: Bytes;
      if (data.kind === TemplateBytesKind.Kept) {
        bytes = data.value;
      } else {
        const mapping = data.value;
        bytes = mapping.pages!.subarray(0, mapping.length);
      }
      if (offset > bytes.length) return null;
      const to = ehdr.ePhnum * phdrSize;
      return to <= bytes.length - offset ? bytes.subarray(offset, offset + to) : null;
    };
    const f2 = f(usizeOf(ehdr.ePhoff));
    if (f2 === null) throw new ThrownElfError(ElfError.InvalidElfFile);
    const count = Math.trunc(f2.length / phdrSize);
    const headers = pinned(new Vec<Elf64Phdr>());
    headers.reserve(count);
    for (let i = 0; i < count; i++) headers.push(readStruct_Elf64Phdr(f2.subarray(i * phdrSize, i * phdrSize + phdrSize)));
    const elf64_Phdrs = headers.all();
    const headerIndex = positionFrom(0, elf64_Phdrs.length, i => elf64_Phdrs[i].pType === PT_BUN_PAYLOAD);
    if (headerIndex === null) return null;
    const span = headers.room[headerIndex];
    const spanEnd = checkedAddU64(span.pVaddr, span.pMemsz);
    if (spanEnd === null) throw new ThrownElfError(ElfError.InvalidElfFile);
    const from = headerIndex + 1;
    const to = headerIndex + PAYLOAD_SEGMENT_COUNT;
    const isPiece = (header: Elf64Phdr): boolean => {
      return (
        header.pType === PT_NULL ||
        (header.pType === PT_LOAD &&
          header.pVaddr >= span.pVaddr &&
          isSomeAnd(checkedAddU64(header.pVaddr, header.pMemsz), checkedAddU642 => checkedAddU642 <= spanEnd))
      );
    };
    const spansSection =
      span.pVaddr === bunSection.vaddr &&
      span.pOffset === bunSection.fileOffset &&
      span.pFilesz === span.pMemsz &&
      checkedNextMultipleOfU64(bunSection.size, pageSize) === span.pFilesz;
    const [from2, to2]: [usize, usize] = [from, to];
    let isFollowedByPieces: boolean;
    if (from2 <= to2 && to2 <= headers.length) {
      const pieces = subarray(headers.room, from2, to2);
      isFollowedByPieces = pieces.every(x => isPiece(x));
    } else {
      isFollowedByPieces = false;
    }
    // Nothing is mapped past the payload, so a longer one runs into no other mapping.
    const elf64_Phdrs2 = headers.all();
    let found: boolean = true;
    for (let item = 0; item < elf64_Phdrs2.length; item++) {
      const header = elf64_Phdrs2[item];
      if (!(header.pType !== PT_LOAD || (item >= from && item < to))) {
        const checkedAddU642 = checkedAddU64(header.pVaddr, header.pMemsz);
        if (!(checkedAddU642 !== null && checkedAddU642 <= span.pVaddr)) {
          found = false;
          break;
        }
      }
    }
    if (spansSection && isFollowedByPieces && found) return [headerIndex, span];
    throw new ThrownElfError(ElfError.BunSectionAlreadyWritten);
  }

  /** The new payload takes the address, the place in the file and the headers of the one that `span` covers. */
  placeOverSpan(this: Pinned<ElfFile>, ehdr: Pinned<Elf64Ehdr>, headerIndex: usize, span: Elf64Phdr, alignedSize: u64): PayloadPlace {
    if (checkedAddU64(span.pVaddr, alignedSize) === null) throw new ThrownElfError(ElfError.InvalidElfFile);
    const tail = this.findTail(ehdr, span);
    const header = new Elf64Phdr(
      /* pType */ PT_LOAD,
      /* pFlags */ PF_R | PF_W,
      span.pOffset,
      span.pVaddr,
      span.pPaddr,
      /* pFilesz */ alignedSize,
      /* pMemsz */ alignedSize,
      span.pAlign,
    );
    return new PayloadPlace(
      /* replacesPayload */ true,
      new PayloadMapping(/* address */ span.pVaddr, /* fileOffset */ span.pOffset, headerIndex, header),
      /* spareHeaders */ [headerIndex, headerIndex + PAYLOAD_SEGMENT_COUNT],
      tail,
    );
  }

  findLoadSegments(this: Pinned<ElfFile>, ehdr: Pinned<Elf64Ehdr>, bunSectionVaddr: u64): Pinned<LoadSegments> {
    const phdrSize = 56;
    const x = checkedAddU64(ehdr.ePhoff, u64(ehdr.ePhnum) * u64(phdrSize));
    let isTableInFile: boolean;
    if (x !== null) {
      const data = this.data;
      let bytes: Bytes;
      if (data.kind === TemplateBytesKind.Kept) {
        bytes = data.value;
      } else {
        const mapping = data.value;
        bytes = mapping.pages!.subarray(0, mapping.length);
      }
      isTableInFile = x <= u64(bytes.length);
    } else {
      isTableInFile = false;
    }
    if (!isTableInFile) throw new ThrownElfError(ElfError.InvalidElfFile);
    // Extend the writable PT_LOAD that contains `.bun` (matched by vaddr, not "first writable": patchelf'd templates have an extra writable PT_LOAD holding the relocated PHDR + `.interp`, #31023).
    let rwSegment: [usize, Elf64Phdr] | null = null;
    let maxVaddrEnd: u64 = 0n;
    let nextVaddr: u64 = 0xffffffffffffffffn;
    const end = ehdr.ePhnum;
    for (let i = 0; i < end; i++) {
      const phdrOffset = usizeOf(ehdr.ePhoff) + i * phdrSize;
      const data = this.data;
      let bytes: Bytes;
      if (data.kind === TemplateBytesKind.Kept) {
        bytes = data.value;
      } else {
        const mapping = data.value;
        bytes = mapping.pages!.subarray(0, mapping.length);
      }
      const phdr = readStruct_Elf64Phdr(bytes.subarray(phdrOffset, phdrOffset + phdrSize));
      if (phdr.pType !== PT_LOAD) continue;
      const vaddrEnd = checkedAddU64(phdr.pVaddr, phdr.pMemsz);
      if (vaddrEnd === null) throw new ThrownElfError(ElfError.InvalidElfFile);
      if (vaddrEnd > maxVaddrEnd) maxVaddrEnd = vaddrEnd;
      if (phdr.pVaddr > bunSectionVaddr) nextVaddr = minU64(nextVaddr, phdr.pVaddr);
      if ((phdr.pFlags & PF_W) !== 0 && phdr.pVaddr <= bunSectionVaddr && bunSectionVaddr < vaddrEnd) rwSegment = [i, phdr];
    }
    if (rwSegment === null) throw new ThrownElfError(ElfError.NoWritableLoadSegment);
    const [rwIndex, rwPhdr] = rwSegment;
    return new LoadSegments(rwIndex, rwPhdr, maxVaddrEnd, nextVaddr);
  }

  findTail(this: Pinned<ElfFile>, ehdr: Pinned<Elf64Ehdr>, rwPhdr: Elf64Phdr): [u64, u64] {
    // The tail behind the RW segment's file-backed bytes moves past the payload, and the gap is filled with zeros to keep BSS semantics.
    const data = this.data;
    let bytes: Bytes;
    if (data.kind === TemplateBytesKind.Kept) {
      bytes = data.value;
    } else {
      const mapping = data.value;
      bytes = mapping.pages!.subarray(0, mapping.length);
    }
    const tailEnd = u64(bytes.length);
    const tailStart = checkedAddU64(rwPhdr.pOffset, rwPhdr.pFilesz);
    if (!(tailStart !== null && tailStart <= tailEnd)) throw new ThrownElfError(ElfError.InvalidElfFile);
    // `findBunSection` checked that the table ends inside the file.
    const shdrTableSize: u64 = u64(ehdr.eShnum) * 64n;
    if (ehdr.eShoff < tailStart || wrapU64(ehdr.eShoff + shdrTableSize) > tailEnd) throw new ThrownElfError(ElfError.InvalidElfFile);
    return [tailStart, tailEnd];
  }

  reservedSegment(this: Pinned<ElfFile>, replacesPayload: boolean, imageEnd: u64, alignedSize: u64, pageSize: u64): ReservedSegmentUse {
    const data = this.data;
    let elf: Bytes;
    if (data.kind === TemplateBytesKind.Kept) {
      elf = data.value;
    } else {
      const mapping = data.value;
      elf = mapping.pages!.subarray(0, mapping.length);
    }
    const reserved = findReservedSegment(elf);
    if (reserved === null) return { kind: ReservedSegmentUseKind.Absent };
    const { headerIndex, headerCount } = reserved;
    // A replaced payload keeps its address, which BUN_COMPILED already holds.
    const address = checkedNextMultipleOfU64(reserved.address, pageSize);
    const freeAddress =
      address !== null && !replacesPayload && address >= imageEnd && checkedAddU64(address, alignedSize) !== null ? address : null;
    if (freeAddress !== null) return { kind: ReservedSegmentUseKind.HoldsPayload, headerIndex, headerCount, address: freeAddress };
    return { kind: ReservedSegmentUseKind.Unused, headerIndex, headerCount };
  }

  /** Whether `.bun` is a payload that an earlier build appended, in the layout that `planPayload` produces. */
  bunSectionIsPayload(
    this: Pinned<ElfFile>,
    ehdr: Pinned<Elf64Ehdr>,
    bunSection: BunSectionInfo,
    rwPhdr: Elf64Phdr,
    maxVaddrEnd: u64,
    pageSize: u64,
  ): boolean {
    const f = (offset: usize): Bytes | null => {
      const data = this.data;
      let bytes: Bytes;
      if (data.kind === TemplateBytesKind.Kept) {
        bytes = data.value;
      } else {
        const mapping = data.value;
        bytes = mapping.pages!.subarray(0, mapping.length);
      }
      if (offset > bytes.length) return null;
      return bytes.length - offset >= 8 ? bytes.subarray(offset, offset + 8) : null;
    };
    const f2 = f(usizeOf(bunSection.fileOffset));
    if (f2 === null) throw new ThrownElfError(ElfError.InvalidElfFile);
    const firstWord = load64(f2, 0);
    // BUN_COMPILED as linked. A payload starts with its length, and `writeExecutable` writes no empty one.
    if (firstWord === 0n) return false;
    // Where the linked image ends. `.tbss` takes no room in it.
    const end = ehdr.eShnum;
    let best: u64 | null = null;
    let top: u64 | null = null;
    for (let item = 0; item < end; item++) {
      if (item === bunSection.sectionIndex) continue;
      const shdr = this.readShdr(ehdr.eShoff, item);
      if (!((shdr.shFlags & SHF_ALLOC) !== 0n && !(shdr.shType === SHT_NOBITS && (shdr.shFlags & SHF_TLS) !== 0n))) continue;
      const saturatingAddU642 = saturatingAddU64(shdr.shAddr, shdr.shSize);
      if (top === null || orderOf(saturatingAddU642, top) >= 0) {
        best = saturatingAddU642;
        top = saturatingAddU642;
      }
    }
    const linkedEnd = best ?? 0n;
    const rwVaddrEnd = checkedAddU64(rwPhdr.pVaddr, rwPhdr.pMemsz);
    const checkedNextMultiple = checkedNextMultipleOfU64(bunSection.size, pageSize);
    const payloadVaddrEnd = checkedNextMultiple !== null ? checkedAddU64(bunSection.vaddr, checkedNextMultiple) : null;
    const hasLengthPrefix = bunSection.size >= 8n && bunSection.size - 8n === firstWord;
    const isPageAligned = bunSection.vaddr % pageSize === 0n;
    // 1.3.14 to 1.4.x left a second payload behind the one BUN_COMPILED points at: a page or more later.
    const followsLinkedSections = bunSection.vaddr >= linkedEnd && bunSection.vaddr - linkedEnd < pageSize;
    const offsetMatchesSegment =
      (bunSection.vaddr >= rwPhdr.pVaddr ? bunSection.vaddr - rwPhdr.pVaddr : null) ===
      (bunSection.fileOffset >= rwPhdr.pOffset ? bunSection.fileOffset - rwPhdr.pOffset : null);
    const isFileBacked = rwPhdr.pFilesz === rwPhdr.pMemsz;
    // Nothing is mapped past the payload, so a longer one runs into no other mapping.
    const segmentIsHighest = rwVaddrEnd === maxVaddrEnd;
    const endsSegment = payloadVaddrEnd === rwVaddrEnd;
    const startsSegment = bunSection.vaddr === rwPhdr.pVaddr;
    if (
      hasLengthPrefix &&
      isPageAligned &&
      (startsSegment || (followsLinkedSections && segmentIsHighest)) &&
      offsetMatchesSegment &&
      isFileBacked &&
      endsSegment
    )
      return true;
    throw new ThrownElfError(ElfError.BunSectionAlreadyWritten);
  }

  writePayloadHeaders(this: Pinned<ElfFile>, plan: Pinned<PayloadPlan>): void {
    // Write the vaddr of the appended data at the ORIGINAL .bun section location (where BUN_COMPILED symbol points).
    if (!plan.replacesPayload) {
      const data = this.data;
      const bytes = data.kind === TemplateBytesKind.Kept ? getValueOfTemplateBytes(this.data) : data.value.bytesAndFile()[0];
      writeU64Le(bytes.subarray(usizeOf(plan.pointerFileOffset), usizeOf(plan.pointerFileOffset) + 8), plan.address);
    }
    // Update every section header whose sh_offset pointed into the moved tail so tools like `readelf -S`, `objdump`, and `gdb` still find the right bytes.
    this.writeEhdrShoff(plan.movedTailOffset(plan.sectionHeadersOffset));
    const end = plan.sectionCount;
    for (let i = 0; i < end; i++) {
      const shdrFileOffset = wrapU64(plan.sectionHeadersOffset + u64(i) * 64n);
      const shdrFileOffsetUsz = usizeOf(shdrFileOffset);
      const data = this.data;
      let bytes: Bytes;
      if (data.kind === TemplateBytesKind.Kept) {
        bytes = data.value;
      } else {
        const mapping = data.value;
        bytes = mapping.pages!.subarray(0, mapping.length);
      }
      const shdr = readStruct(bytes.subarray(shdrFileOffsetUsz, shdrFileOffsetUsz + 64));
      if (i === plan.sectionIndex) {
        shdr.shOffset = plan.fileOffset;
        shdr.shSize = plan.contentSize;
        shdr.shAddr = plan.address;
      } else if (shdr.shType !== SHT_NOBITS && shdr.shOffset >= plan.tailStart && shdr.shOffset < plan.tailEnd) {
        shdr.shOffset = plan.movedTailOffset(shdr.shOffset);
      }
      const data2 = this.data;
      const bytes2 = data2.kind === TemplateBytesKind.Kept ? getValueOfTemplateBytes(this.data) : data2.value.bytesAndFile()[0];
      writeStruct3(bytes2.subarray(shdrFileOffsetUsz, shdrFileOffsetUsz + 64), shdr);
    }
    const phdrSize = 56;
    for (const write of plan.headerWrites.all()) {
      const phdrOffset = usizeOf(write.fileOffset);
      const data = this.data;
      const bytes = data.kind === TemplateBytesKind.Kept ? getValueOfTemplateBytes(this.data) : data.value.bytesAndFile()[0];
      writeStruct_Elf64Phdr(bytes.subarray(phdrOffset, phdrOffset + phdrSize), write.header);
    }
  }
}

const PF_X: u32 = 1;

const PF_R: u32 = 4;

class PayloadMapping implements Value {
  constructor(
    public address: u64,
    readonly fileOffset: u64,
    public headerIndex: usize,
    public header: Elf64Phdr,
  ) {}

  /** `code` is relative to the start of the section. */
  splitAtCode(this: Pinned<PayloadMapping>, code: [u64, u64]): [Elf64Phdr, Elf64Phdr, Elf64Phdr, Elf64Phdr] {
    const piece = (range: [u64, u64], pFlags: u32): Elf64Phdr => {
      if (range[0] >= range[1]) return ELF64_PHDR_ZEROED;
      return new Elf64Phdr(
        this.header.pType,
        pFlags,
        wrapU64(this.header.pOffset + range[0]),
        wrapU64(this.header.pVaddr + range[0]),
        wrapU64(this.header.pPaddr + range[0]),
        /* pFilesz */ wrapU64(range[1] - range[0]),
        /* pMemsz */ wrapU64(range[1] - range[0]),
        this.header.pAlign,
      );
    };
    return [
      new Elf64Phdr(
        /* pType */ PT_BUN_PAYLOAD,
        /* pFlags */ PF_R,
        this.header.pOffset,
        this.header.pVaddr,
        this.header.pPaddr,
        this.header.pFilesz,
        this.header.pMemsz,
        this.header.pAlign,
      ),
      piece([0n, code[0]], PF_R),
      piece(code, PF_R | PF_X),
      piece([code[1], this.header.pFilesz], PF_R),
    ];
  }
}

class PayloadPlace implements Value {
  constructor(
    readonly replacesPayload: boolean,
    readonly mapping: Pinned<PayloadMapping>,
    readonly spareHeaders: [usize, usize],
    readonly tail: [u64, u64],
  ) {}
}

class LoadSegments implements Value {
  constructor(
    public rwIndex: usize,
    readonly rwPhdr: Elf64Phdr,
    readonly maxVaddrEnd: u64,
    readonly nextVaddr: u64,
  ) {}

  computeAppendedMapping(this: Pinned<LoadSegments>, replacedAddress: u64 | null, alignedSize: u64, pageSize: u64): Pinned<PayloadMapping> {
    const rwPhdr = this.rwPhdr;
    // Place the new data at a page-aligned virtual address past every existing mapping; a payload from an earlier call keeps its address.
    let address: u64;
    if (replacedAddress !== null) {
      address = replacedAddress;
    } else {
      const checkedNextMultiple = checkedNextMultipleOfU64(this.maxVaddrEnd, pageSize);
      if (checkedNextMultiple === null) throw new ThrownElfError(ElfError.InvalidElfFile);
      address = checkedNextMultiple;
    }
    // Sanity: `maxVaddrEnd` already reflects the RW segment's full memsz range (`findLoadSegments` folds every PT_LOAD), so address is past it by construction.
    if (replacedAddress === null && address < wrapU64(rwPhdr.pVaddr + rwPhdr.pMemsz)) throw new ThrownElfError(ElfError.NewVaddrCollides);
    if (replacedAddress !== null && saturatingAddU64(address, alignedSize) > this.nextVaddr)
      throw new ThrownElfError(ElfError.NewVaddrCollides);
    const offsetInSegment = wrapU64(address - rwPhdr.pVaddr);
    const fileOffset = checkedAddU64(rwPhdr.pOffset, offsetInSegment);
    if (fileOffset === null) throw new ThrownElfError(ElfError.InvalidElfFile);
    // Extend the existing writable PT_LOAD to cover the appended payload.
    const segmentSize = checkedAddU64(offsetInSegment, alignedSize);
    if (segmentSize === null) throw new ThrownElfError(ElfError.InvalidElfFile);
    const header = new Elf64Phdr(
      rwPhdr.pType,
      rwPhdr.pFlags,
      rwPhdr.pOffset,
      rwPhdr.pVaddr,
      rwPhdr.pPaddr,
      /* pFilesz */ segmentSize,
      /* pMemsz */ segmentSize,
      rwPhdr.pAlign,
    );
    return new PayloadMapping(address, fileOffset, /* headerIndex */ this.rwIndex, header);
  }
}

const ET_EXEC: u16 = 2;

class PayloadPlan implements Value {
  constructor(
    readonly replacesPayload: boolean,
    /** `.bun` as linked: where BUN_COMPILED holds the payload's address. */
    readonly pointerFileOffset: u64,
    readonly sectionIndex: u16,
    readonly address: u64,
    readonly fileOffset: u64,
    readonly contentSize: u64,
    readonly alignedSize: u64,
    readonly tailStart: u64,
    readonly tailEnd: u64,
    readonly movedTailStart: u64,
    readonly sectionHeadersOffset: u64,
    readonly sectionCount: u16,
    readonly headerWrites: Inline<Pinned<Vec<Pinned<ProgramHeaderWrite>>>>,
  ) {}

  /** Bytes below this offset neither move nor get overwritten by the payload. */
  headEnd(this: Pinned<PayloadPlan>): u64 {
    "use inline";
    if (this.replacesPayload) return this.fileOffset;
    return this.tailStart;
  }

  hasHeadersInHead(this: Pinned<PayloadPlan>): boolean {
    const headEnd = this.headEnd();
    const phdrSize = 56;
    const isInHead = (offset: u64, size: usize): boolean => {
      const checkedAddU642 = checkedAddU64(offset, u64(size));
      return checkedAddU642 !== null && checkedAddU642 <= headEnd;
    };
    const holds = headEnd <= this.fileOffset && isInHead(0n, 64) && this.headerWrites.all().every(x => isInHead(x.fileOffset, phdrSize));
    return holds && (this.replacesPayload || isInHead(this.pointerFileOffset, 8));
  }

  movedTailOffset(this: Pinned<PayloadPlan>, offset: u64): u64 {
    "use inline";
    // Subtract first: a smaller payload moves the tail down.
    return wrapU64(wrapU64(offset - this.tailStart) + this.movedTailStart);
  }
}
