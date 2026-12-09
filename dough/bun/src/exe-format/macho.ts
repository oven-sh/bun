"use on demand";
import { Buf, bytesOf64, fourBytes, zeros } from "../../rust/buf.ts";
import { type Bytes, bytesOf, isSame, isText, startsWith } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, failureOf } from "../../rust/core.ts";
import { Formatter, u32OfFloat } from "../../rust/formatting.ts";
import {
  checkedAddU32,
  checkedAddU64,
  checkedAddUsize,
  checkedMulUsize,
  divCeil,
  divCeilU64,
  maxU64,
  saturatingAddU64,
  swapBytesU32,
  swapBytesU64,
  usizeOf,
} from "../../rust/integers.ts";
import { loadedAll, storedAll } from "../../rust/pointers.ts";
import { takeLock } from "../../rust/threads.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { i64, int, load32, u64, wrapU64 } from "dough";
import {
  BUN_NO_CODESIGN_MACHO_BINARY,
  FileBytesKind,
  LC_SEGMENT_64,
  LoadCommandIterator,
  OF_TEXT_TABLE,
  PartKind,
  ReadOnce,
  SegmentCommand64,
  ThrownSysErrorError,
  appendWith_U8UnitFn,
  fileBytesDefault,
  fileBytesExtendFromSlice,
  fileBytesResize,
  fileBytesSplitReadOnce,
  loadSegmentCommand64,
} from "../ahead.ts";
import { appendInParallel, newMutex } from "../bun-core/util.ts";
import { vecU8WriteAll } from "../common/answers.ts";
import { dropFileBytes, dropMachoFile } from "../common/members.ts";
import { SymbolTable, SymbolsSymbol, decodeWords } from "./elf-symbols.ts";
import { ThrownExeFormatErrorError, errorFromMachoError, errorFromTrue } from "./error.ts";
import { KnownSection, knownSectionNames } from "./image.ts";
import {
  alignUp,
  readStruct_LinkeditDataCommand,
  readStruct_MachHeader64,
  readStruct_Section64,
  readStruct_SegmentCommand64,
  readStruct_SysMachoLoadCommand2,
  writeStruct,
  writeStruct2,
  writeStruct4,
  writeStruct_DyldInfoCommand,
  writeStruct_SegmentCommand64,
} from "./index.ts";
import {
  SEGMENT_ALIGNMENT,
  SIGNATURE_ALIGNMENT,
  SYMBOL_ENTRY_SIZE,
  SymbolCommands,
  findLdLayout,
  writeCommand,
  writeCommand_LinkeditDataCommand,
  writeCommand_SegmentCommand64,
  writeCommand_SymtabCommand,
} from "./macho-symbols.ts";
import {
  BlobIndex,
  CODE_SIGNATURE,
  CPU_TYPE_ARM64,
  CodeDirectory,
  CommandKind,
  DYSYMTAB,
  type DyldInfoCommand,
  type DysymtabCommand,
  EXECUTE,
  INDIRECT_SYMBOL_LOCAL_OR_ABS,
  type LinkeditDataCommand,
  N_SECT,
  READ,
  SYMTAB,
  S_ATTR_NO_DEAD_STRIP,
  S_ATTR_SOME_INSTRUCTIONS,
  S_REGULAR,
  Section64,
  SuperBlob,
  type SymtabCommand,
  WRITE,
  commandKind,
  loadDyldInfoCommand,
  loadDysymtabCommand,
  loadLinkeditDataCommand,
  loadSymtabCommand,
} from "./macho-types.ts";
import type { Blocks, FileBytes } from "./mapped-file.ts";
import { forEachInParallel, getThreadCount } from "../model/core/util.ts";
import { sha256Hash } from "../model/sha-hmac/sha/evp.ts";
import "../model/sys/mmap.ts";
import type { SysErrorError } from "../sys/error.ts";
import type { File } from "../sys/file.ts";
import type { MachHeader64 } from "../sys/index.ts";

const SEGNAME_BUN: Bytes = bytesOf("__BUN\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000");

const SECTNAME: Bytes = bytesOf("__bun\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000");

export function FromFrom(machoError: MachoError): string {
  switch (machoError.kind) {
    case MachoErrorKind.InvalidObject:
      return "InvalidObject";
    case MachoErrorKind.MissingLinkeditSegment:
      return "MissingLinkeditSegment";
    case MachoErrorKind.OffsetOutOfRange:
      return "OffsetOutOfRange";
    case MachoErrorKind.OffsetOverflow:
      return "OffsetOverflow";
    case MachoErrorKind.InvalidLinkeditOffset:
      return "InvalidLinkeditOffset";
    case MachoErrorKind.OverlappingSegments:
      return "OverlappingSegments";
    case MachoErrorKind.MissingRequiredSegment:
      return "MissingRequiredSegment";
    case MachoErrorKind.OutOfMemory:
      return "OutOfMemory";
    case MachoErrorKind.ExecutableTooLarge:
      return "ExecutableTooLarge";
    case MachoErrorKind.UnknownLoadCommand:
      return "UnknownLoadCommand";
  }
}

export function machoErrorFmt(self: MachoError, formatter: Formatter): true | null {
  switch (self.kind) {
    case MachoErrorKind.InvalidObject:
      formatter.add("InvalidObject");
      return true;
    case MachoErrorKind.MissingLinkeditSegment:
      formatter.add("MissingLinkeditSegment");
      return true;
    case MachoErrorKind.OffsetOutOfRange:
      formatter.add("OffsetOutOfRange");
      return true;
    case MachoErrorKind.OffsetOverflow:
      formatter.add("OffsetOverflow");
      return true;
    case MachoErrorKind.InvalidLinkeditOffset:
      formatter.add("InvalidLinkeditOffset");
      return true;
    case MachoErrorKind.OverlappingSegments:
      formatter.add("OverlappingSegments");
      return true;
    case MachoErrorKind.MissingRequiredSegment:
      formatter.add("MissingRequiredSegment");
      return true;
    case MachoErrorKind.OutOfMemory:
      formatter.add("OutOfMemory");
      return true;
    case MachoErrorKind.ExecutableTooLarge:
      formatter.add("executable would exceed 4 GiB (Mach-O load commands store 32-bit file offsets)");
      return true;
    case MachoErrorKind.UnknownLoadCommand: {
      const v = self.value;
      const how = Formatter.with(1619001376, null, null);
      formatter.add(`cannot move the file offsets of unknown Mach-O load command ${how.number(v.toString(16), "0x")}`);
      return true;
    }
  }
}

export const enum MachoErrorKind {
  InvalidObject,
  MissingLinkeditSegment,
  OffsetOutOfRange,
  OffsetOverflow,
  InvalidLinkeditOffset,
  OverlappingSegments,
  MissingRequiredSegment,
  OutOfMemory,
  /** A shifted `__LINKEDIT` load command offset no longer fits the u32 Mach-O stores. */
  ExecutableTooLarge,
  UnknownLoadCommand,
}
export type MachoError =
  | { readonly kind: MachoErrorKind.InvalidObject }
  | { readonly kind: MachoErrorKind.MissingLinkeditSegment }
  | { readonly kind: MachoErrorKind.OffsetOutOfRange }
  | { readonly kind: MachoErrorKind.OffsetOverflow }
  | { readonly kind: MachoErrorKind.InvalidLinkeditOffset }
  | { readonly kind: MachoErrorKind.OverlappingSegments }
  | { readonly kind: MachoErrorKind.MissingRequiredSegment }
  | { readonly kind: MachoErrorKind.OutOfMemory }
  | { readonly kind: MachoErrorKind.ExecutableTooLarge }
  | { readonly kind: MachoErrorKind.UnknownLoadCommand; readonly value: u32 };

export class MachoFile implements Value {
  constructor(
    readonly header: MachHeader64,
    public data: FileBytes,
    readonly segment: Inline<Pinned<SegmentCommand64>>,
    readonly section: Inline<Pinned<Section64>>,
  ) {}

  [Symbol.dispose](this: Pinned<MachoFile>): void {
    "use inline";
    dropMachoFile(this);
  }

  findSymbolCommands(this: Pinned<MachoFile>): Pinned<SymbolCommands> | null {
    const names = knownSectionNames(KnownSection.Payload);
    const lcBase = 32;
    const segSz = 72;
    const sectSz = 80;
    let symtab: [usize, Pinned<SymtabCommand>] | null = null;
    let dysymtab: [usize, Pinned<DysymtabCommand>] | null = null;
    let signature: [usize, LinkeditDataCommand] | null = null;
    let linkedit: [usize, Pinned<SegmentCommand64>] | null = null;
    let bun: [u8, u64] | null = null;
    let ordinal: usize = 0;
    const iterator = this.iterator();
    for (let entry = iterator.next(); entry !== null; entry = iterator.next()) {
      const at = lcBase + entry.offset;
      switch (entry.hdr.cmd) {
        case LC_SEGMENT_64: {
          const command = entry.cast_3();
          if (command === null) return null;
          const nsects = command.nsects;
          const mulUsize = checkedMulUsize(nsects, sectSz);
          if (mulUsize === null) return null;
          const addUsize = checkedAddUsize(mulUsize, segSz);
          if (addUsize === null) return null;
          if (addUsize > entry.data.length) return null;
          const isBunSegment = isSame(command.segName(), names.machoSegment);
          for (let i = 0; i < nsects; i++) {
            ordinal++;
            const data = this.data;
            let bytes: Bytes;
            if (data.kind === FileBytesKind.Vector) {
              bytes = data.value.bytes();
            } else {
              const mapping = data.value;
              bytes = mapping.pages!.subarray(0, mapping.length);
            }
            const sect = readStruct_Section64(bytes.subarray(at + segSz + i * sectSz, at + segSz + i * sectSz + sectSz));
            if (isBunSegment && isSame(sect.sectName(), names.machoSection)) {
              if (ordinal > 255) return null;
              bun = [ordinal, sect.addr];
            }
          }
          if (isSame(command.segName(), SEG_LINKEDIT)) linkedit = [at, command.copy()];
          break;
        }
        case SYMTAB: {
          const cast = entry.cast_4();
          if (cast === null) return null;
          symtab = [at, cast];
          break;
        }
        case DYSYMTAB: {
          const cast = entry.cast();
          if (cast === null) return null;
          dysymtab = [at, cast];
          break;
        }
        case CODE_SIGNATURE: {
          const cast = entry.cast_2();
          if (cast === null) return null;
          signature = [at, cast];
          break;
        }
      }
    }
    if (bun === null) return null;
    const [bunOrdinal, bunAddress] = bun;
    if (symtab === null) return null;
    if (dysymtab === null) return null;
    if (linkedit === null) return null;
    return new SymbolCommands(
      [symtab[0], symtab[1].copy()],
      [dysymtab[0], dysymtab[1].copy()],
      signature,
      /* linkedit */ [linkedit[0], linkedit[1].copy()],
      bunOrdinal,
      bunAddress,
    );
  }

  static init(objFile: Bytes, blobToEmbedLength: usize): Pinned<MachoFile> {
    readMachoHeader(objFile);
    const sizeWithBlob = objFile.length + blobToEmbedLength;
    const signatureCapacity = MachoSigner.computeSignatureSize(u64(sizeWithBlob)) + 0x10000;
    const data = pinned(new Buf(sizeWithBlob + signatureCapacity));
    appendWith_U8UnitFn(data, USIZE_MAX, spare => {
      appendInParallel(spare, objFile);
    });
    return MachoFile.over({ kind: FileBytesKind.Vector, value: data });
  }

  static over(data: FileBytes): Pinned<MachoFile> {
    let dataLives = true;
    try {
      let obj: Bytes;
      if (data.kind === FileBytesKind.Vector) {
        obj = data.value.bytes();
      } else {
        const mapping = data.value;
        obj = mapping.pages!.subarray(0, mapping.length);
      }
      const header = readMachoHeader(obj);
      dataLives = false;
      return new MachoFile(
        header,
        data,
        new SegmentCommand64(
          /* cmd */ 0,
          /* cmdsize */ 0,
          /* segname */ new Uint8Array(16),
          /* vmaddr */ 0n,
          /* vmsize */ 0n,
          /* fileoff */ 0n,
          /* filesize */ 0n,
          /* maxprot */ 0,
          /* initprot */ 0,
          /* nsects */ 0,
          /* flags */ 0,
        ),
        new Section64(
          /* sectname */ new Uint8Array(16),
          /* segname */ new Uint8Array(16),
          /* addr */ 0n,
          /* size */ 0n,
          /* offset */ 0,
          /* align */ 0,
          /* reloff */ 0,
          /* nreloc */ 0,
          /* flags */ 0,
          /* reserved1 */ 0,
          /* reserved2 */ 0,
          /* reserved3 */ 0,
        ),
      );
    } finally {
      if (dataLives) dropFileBytes(data);
    }
  }

  writeSection(this: Pinned<MachoFile>, data: Bytes, hasCode: boolean): void {
    const blobAlignment: u64 = 0x4000n;
    const shouldSign = this.shouldSign();
    const headerSize: u64 = 8n;
    const totalSize: u64 = headerSize + u64(data.length);
    let alignedSize = alignUp(totalSize, blobAlignment);
    // Look for existing __BUN,__BUN section
    let originalFileoff: u64 = 0n;
    let originalDataEnd: u64 = 0n;
    let originalSegsize = blobAlignment;
    // Use an index instead of a pointer to avoid issues with resizing the arraylist later.
    let codeSignCmdIdx: usize | null = null;
    let linkeditSegIdx: usize | null = null;
    let foundBun: boolean = false;
    for (const entry of this.commandRanges().all()) {
      const data = this.data;
      let bytes: Bytes;
      if (data.kind === FileBytesKind.Vector) {
        bytes = data.value.bytes();
      } else {
        const mapping = data.value;
        bytes = mapping.pages!.subarray(0, mapping.length);
      }
      const cmd = readStruct_SysMachoLoadCommand2(bytes.subarray(entry[0], entry[1]));
      if (cmd.cmd === LC_SEGMENT_64) {
        const data = this.data;
        let bytes2: Bytes;
        if (data.kind === FileBytesKind.Vector) {
          bytes2 = data.value.bytes();
        } else {
          const mapping = data.value;
          bytes2 = mapping.pages!.subarray(0, mapping.length);
        }
        const bytes = bytes2.subarray(entry[0], entry[1]);
        if (bytes.length < 72) throw new ThrownMachoError({ kind: MachoErrorKind.InvalidObject });
        const command = loadedAll(bytes.subarray(0, 72), 72, (from: Bytes, at: usize): Pinned<SegmentCommand64> =>
          loadSegmentCommand64(from, at),
        )[0];
        if (isText(command.segName(), "__BUN")) {
          if (command.nsects > 0) {
            const sectionOffset = entry[0];
            const sectionsBase = sectionOffset + 72;
            const sectSz = 80;
            const nsects = command.nsects;
            // `nsects` is untrusted; reject a section table that
            // overflows or doesn't fit inside this command's cmdsize
            // (`entry.len()`) before indexing `this.data`.
            const mulUsize = checkedMulUsize(nsects, sectSz);
            const tableEnd = mulUsize !== null ? checkedAddUsize(mulUsize, 72) : null;
            if (tableEnd === null) throw new ThrownMachoError({ kind: MachoErrorKind.InvalidObject });
            if (tableEnd > Math.max(entry[1] - entry[0], 0)) throw new ThrownMachoError({ kind: MachoErrorKind.InvalidObject });
            for (let i = 0; i < nsects; i++) {
              const sectOff = sectionsBase + i * sectSz;
              const data = this.data;
              let bytes: Bytes;
              if (data.kind === FileBytesKind.Vector) {
                bytes = data.value.bytes();
              } else {
                const mapping = data.value;
                bytes = mapping.pages!.subarray(0, mapping.length);
              }
              const sect = readStruct_Section64(bytes.subarray(sectOff, sectOff + sectSz));
              if (isText(sect.sectName(), "__bun")) {
                foundBun = true;
                originalFileoff = u64(sect.offset);
                const originalVmaddr = sect.addr;
                const checkedAddU642 = checkedAddU64(command.fileoff, command.filesize);
                if (checkedAddU642 === null) throw new ThrownMachoError({ kind: MachoErrorKind.OffsetOverflow });
                originalDataEnd = checkedAddU642;
                originalSegsize = command.filesize;
                // The template may be a compiled executable with a larger payload. What lies behind
                // the segment only ever moves forward, so the segment keeps its size.
                alignedSize = maxU64(alignedSize, originalSegsize);
                this.segment.become(command);
                this.section.become(sect);
                // Update segment with proper sizes and alignment
                this.segment.vmsize = alignVmsize(alignedSize, blobAlignment);
                this.segment.filesize = alignedSize;
                const protection = hasCode ? READ | EXECUTE : READ | WRITE;
                this.segment.maxprot = protection;
                this.segment.initprot = protection;
                this.section.become(
                  new Section64(
                    SECTNAME.slice(),
                    SEGNAME_BUN.slice(),
                    originalVmaddr,
                    totalSize,
                    /* offset */ int(originalFileoff),
                    u32OfFloat(Math.log2(+Number(blobAlignment))),
                    /* reloff */ 0,
                    /* nreloc */ 0,
                    /* flags */ S_REGULAR | S_ATTR_NO_DEAD_STRIP | (hasCode ? S_ATTR_SOME_INSTRUCTIONS : 0),
                    /* reserved1 */ 0,
                    /* reserved2 */ 0,
                    /* reserved3 */ 0,
                  ),
                );
                const data = this.data;
                const bytes = data.kind === FileBytesKind.Vector ? data.value.bytes() : data.value.bytesAndFile()[0];
                writeStruct_SegmentCommand64(bytes.subarray(sectionOffset, sectionsBase), this.segment);
                const data2 = this.data;
                const bytes2 = data2.kind === FileBytesKind.Vector ? data2.value.bytes() : data2.value.bytesAndFile()[0];
                writeStruct2(bytes2.subarray(sectOff, sectOff + sectSz), this.section);
              }
            }
          }
        } else {
          if (isSame(command.segName(), SEG_LINKEDIT)) linkeditSegIdx = entry[0];
        }
      } else if (cmd.cmd === CODE_SIGNATURE) {
        codeSignCmdIdx = entry[0];
      }
    }
    if (!foundBun) throw new ThrownMachoError({ kind: MachoErrorKind.InvalidObject });
    // Validate the template's __BUN segment lies inside the file before any
    // growth arithmetic: these offsets came from untrusted load commands.
    const data2 = this.data;
    let bytes: Bytes;
    if (data2.kind === FileBytesKind.Vector) {
      bytes = data2.value.bytes();
    } else {
      const mapping = data2.value;
      bytes = mapping.pages!.subarray(0, mapping.length);
    }
    const prevLen = bytes.length;
    const originalBunEnd = (off => checkedAddUsize(off, usizeOf(originalSegsize)))(usizeOf(originalFileoff));
    if (originalBunEnd === null) throw new ThrownMachoError({ kind: MachoErrorKind.OffsetOverflow });
    const originalDataEnd2 = usizeOf(originalDataEnd);
    if (originalBunEnd > prevLen || originalDataEnd2 > originalBunEnd) {
      throw new ThrownMachoError({ kind: MachoErrorKind.OffsetOutOfRange });
    }
    // __BUN is grown to fit the bundle; shrinking is not implemented (the
    // offset-shift logic below only moves data forward), so `alignedSize`
    // is never less than the template's `filesize`.
    if (!(alignedSize >= originalSegsize)) throw new ThrownMachoError({ kind: MachoErrorKind.InvalidObject });
    const sizeDiff: u64 = alignedSize - originalSegsize;
    // We assume that the section is page-aligned, so we can calculate the number of new pages
    const numOfNewPages: u64 = sizeDiff / WRITE_SECTION_PAGE_SIZE;
    // Pre-grow the backing buffer to fit: the `sizeDiff` bytes of new section
    // content and one SHA-256 hash per new page. `buildAndSign` may grow further
    // to write the complete signature, but reserving this up front avoids the
    // common reallocation.
    const data3 = this.data;
    if (data3.kind === FileBytesKind.Vector) {
      const vector = data3.value;
      vector.reserve(usizeOf(wrapU64(sizeDiff + numOfNewPages * u64(WRITE_SECTION_HASH_SIZE))));
    }
    if (linkeditSegIdx === null) throw new ThrownMachoError({ kind: MachoErrorKind.MissingLinkeditSegment });
    let sigSize: usize = 0;
    const newLen = prevLen + usizeOf(sizeDiff);
    const data4 = this.data;
    if (data4.kind === FileBytesKind.Vector) {
      data4.value.length = newLen;
    } else {
      const ref = new Ref<FileBytes>(this.data);
      fileBytesResize(ref, newLen);
      this.data = ref.value;
    }
    // Binary is:
    // [header][...data before __BUN][__BUN][...data after __BUN]
    // We need to shift [...data after __BUN] forward by size_diff bytes.
    const data5 = this.data;
    const bytes2 = data5.kind === FileBytesKind.Vector ? data5.value.bytes() : data5.value.bytesAndFile()[0];
    const by = originalDataEnd2 + usizeOf(sizeDiff);
    const data6 = this.data;
    let bytes3: Bytes;
    if (data6.kind === FileBytesKind.Vector) {
      bytes3 = data6.value.bytes();
    } else {
      const mapping = data6.value;
      bytes3 = mapping.pages!.subarray(0, mapping.length);
    }
    const prevAfterBunLen = prevLen - originalBunEnd;
    bytes2.set(bytes3.subarray(originalBunEnd, originalBunEnd + prevAfterBunLen), by);
    // Now we copy the u64 size header (8 bytes for alignment)
    const data7 = this.data;
    const bytes4 = data7.kind === FileBytesKind.Vector ? data7.value.bytes() : data7.value.bytesAndFile()[0];
    bytes4.set(bytesOf64(u64(data.length)), usizeOf(originalFileoff));
    // Now we copy the data itself
    const data8 = this.data;
    const bytes5 = data8.kind === FileBytesKind.Vector ? data8.value.bytes() : data8.value.bytesAndFile()[0];
    bytes5.set(data, usizeOf(originalFileoff) + 8);
    // Lastly, we zero any of the padding that was added
    const data9 = this.data;
    const bytes6 = data9.kind === FileBytesKind.Vector ? data9.value.bytes() : data9.value.bytesAndFile()[0];
    const from = usizeOf(originalFileoff);
    const paddingBytes = bytes6.subarray(from + (data.length + 8), from + usizeOf(alignedSize));
    paddingBytes.fill(0);
    if (codeSignCmdIdx !== null) {
      const data = this.data;
      let bytes: Bytes;
      if (data.kind === FileBytesKind.Vector) {
        bytes = data.value.bytes();
      } else {
        const mapping = data.value;
        bytes = mapping.pages!.subarray(0, mapping.length);
      }
      const cs = readStruct_LinkeditDataCommand(bytes.subarray(codeSignCmdIdx, codeSignCmdIdx + 16));
      sigSize = cs.datasize;
    }
    if (sizeDiff !== 0n) {
      // We move the offsets of the LINKEDIT segment ahead by `sizeDiff`
      const segSz = 72;
      const data = this.data;
      let bytes: Bytes;
      if (data.kind === FileBytesKind.Vector) {
        bytes = data.value.bytes();
      } else {
        const mapping = data.value;
        bytes = mapping.pages!.subarray(0, mapping.length);
      }
      const v = readStruct_SegmentCommand64(bytes.subarray(linkeditSegIdx, linkeditSegIdx + segSz));
      v.fileoff = wrapU64(v.fileoff + sizeDiff);
      v.vmaddr = wrapU64(v.vmaddr + sizeDiff);
      const data2 = this.data;
      const bytes2 = data2.kind === FileBytesKind.Vector ? data2.value.bytes() : data2.value.bytesAndFile()[0];
      writeStruct_SegmentCommand64(bytes2.subarray(linkeditSegIdx, linkeditSegIdx + segSz), v);
    }
    if (codeSignCmdIdx !== null) {
      if (shouldSign) {
        // `buildAndSign` replaces the template's signature with one built by
        // `MachoSigner`, whose size depends only on the (possibly-shifted)
        // `cs.dataoff` — not on the template signature's shape. Resize
        // __LINKEDIT and `LC_CODE_SIGNATURE.datasize` to that exact size.
        //
        // This must run even when `size_diff == 0` (bundle fits in the
        // template's existing __BUN slot): the template may have been signed
        // with a different page size / identifier / blob set, so its
        // `cs.datasize` can be smaller than what `sign()` will produce, which
        // the trailing truncation in `sign()` then chops (issue #29120).
        const csSz = 16;
        const segSz = 72;
        const data = this.data;
        let bytes: Bytes;
        if (data.kind === FileBytesKind.Vector) {
          bytes = data.value.bytes();
        } else {
          const mapping = data.value;
          bytes = mapping.pages!.subarray(0, mapping.length);
        }
        let cs = readStruct_LinkeditDataCommand(bytes.subarray(codeSignCmdIdx, codeSignCmdIdx + csSz));
        const newSigDataoff = wrapU64(u64(cs.dataoff) + sizeDiff);
        const newSigSize = MachoSigner.computeSignatureSize(newSigDataoff);
        const data2 = this.data;
        let bytes2: Bytes;
        if (data2.kind === FileBytesKind.Vector) {
          bytes2 = data2.value.bytes();
        } else {
          const mapping = data2.value;
          bytes2 = mapping.pages!.subarray(0, mapping.length);
        }
        const seg = readStruct_SegmentCommand64(bytes2.subarray(linkeditSegIdx, linkeditSegIdx + segSz));
        // The template signature is the tail of __LINKEDIT; swap its footprint.
        // vmsize must be page-aligned and >= filesize, so derive it from the
        // freshly-computed filesize rather than the pre-update vmsize (otherwise
        // an old vmsize that was already page-aligned to a wider page can leave
        // the segment one page larger than necessary).
        seg.filesize = wrapU64(wrapU64(seg.filesize - u64(sigSize)) + u64(newSigSize));
        seg.vmsize = alignUp(seg.filesize, WRITE_SECTION_PAGE_SIZE);
        const data3 = this.data;
        const bytes3 = data3.kind === FileBytesKind.Vector ? data3.value.bytes() : data3.value.bytesAndFile()[0];
        writeStruct_SegmentCommand64(bytes3.subarray(linkeditSegIdx, linkeditSegIdx + segSz), seg);
        // Stamp datasize directly so the `size_diff == 0` path — which skips
        // `updateLoadCommandOffsets` below — still records the new size.
        cs = cs.withDatasize(newSigSize);
        const data4 = this.data;
        const bytes4 = data4.kind === FileBytesKind.Vector ? data4.value.bytes() : data4.value.bytesAndFile()[0];
        writeStruct4(bytes4.subarray(codeSignCmdIdx, codeSignCmdIdx + csSz), cs);
        sigSize = newSigSize;
      }
    }
    if (sizeDiff !== 0n) {
      const data = this.data;
      let bytes: Bytes;
      if (data.kind === FileBytesKind.Vector) {
        bytes = data.value.bytes();
      } else {
        const mapping = data.value;
        bytes = mapping.pages!.subarray(0, mapping.length);
      }
      const seg = readStruct_SegmentCommand64(bytes.subarray(linkeditSegIdx, linkeditSegIdx + 72));
      const { fileoff: leFileoff, filesize: leFilesize } = seg;
      this.updateLoadCommandOffsets(originalFileoff, sizeDiff, leFileoff, leFilesize, sigSize);
    }
    this.validateSegments();
  }

  /** Call before `writeSection`, which sizes the signature from the offsets this moves. */
  addSymbols(this: Pinned<MachoFile>, table: Bytes, imageOffset: u64): true | null {
    const commands = this.findSymbolCommands();
    if (commands === null) return null;
    const data = this.data;
    let bytes: Bytes;
    if (data.kind === FileBytesKind.Vector) {
      bytes = data.value.bytes();
    } else {
      const mapping = data.value;
      bytes = mapping.pages!.subarray(0, mapping.length);
    }
    const length = bytes.length;
    const ldLayout = findLdLayout(commands, length);
    if (ldLayout === null) return null;
    const { symbolsAt, indirectAt, indirectEnd, stringsAt, stringsEnd, afterStrings } = ldLayout;
    const symtabAt = commands.symtab[0];
    const symtab = pinned(commands.symtab[1].copy());
    const dysymtabAt = commands.dysymtab[0];
    const dysymtab = pinned(commands.dysymtab[1].copy());
    const signature = commands.signature;
    const linkeditAt = commands.linkedit[0];
    const linkedit = pinned(commands.linkedit[1].copy());
    const { bunOrdinal, bunAddress } = commands;
    const localsEnd = symbolsAt + SYMBOL_ENTRY_SIZE * dysymtab.nlocalsym;
    const symbols = SymbolTable.parse(table);
    if (symbols === null) return null;
    const len = symbols.len();
    if (len > 0xffffffff) return null;
    const code = symbols.codeAddress(bunAddress, imageOffset);
    if (code === null) return null;
    const newSymbolsSize = SYMBOL_ENTRY_SIZE * symbols.len();
    const tail = pinned(new Buf(length - symbolsAt + newSymbolsSize + symbols.names.length + SIGNATURE_ALIGNMENT));
    const data2 = this.data;
    let bytes2: Bytes;
    if (data2.kind === FileBytesKind.Vector) {
      bytes2 = data2.value.bytes();
    } else {
      const mapping = data2.value;
      bytes2 = mapping.pages!.subarray(0, mapping.length);
    }
    tail.add(bytes2.subarray(symbolsAt, localsEnd));
    const symbolsLength = symbols.entries.length;
    const units = symbols.entries;
    const count = Math.trunc(symbolsLength / 12);
    for (let i = 0; i < count; i++) {
      const [offset, size, nameOffset]: [u32, u32, u32] = decodeWords(units.subarray(i * 12, (i + 1) * 12));
      const symbol = new SymbolsSymbol(offset, size, nameOffset);
      const nStrx = checkedAddU32(symtab.strsize, symbol.nameOffset);
      if (nStrx === null) return null;
      const nValue = checkedAddU64(code, u64(symbol.offset));
      if (nValue === null) return null;
      tail.add32(nStrx);
      tail.add(fourBytes(N_SECT, bunOrdinal, 0, 0));
      tail.add64(nValue);
    }
    const data3 = this.data;
    let bytes3: Bytes;
    if (data3.kind === FileBytesKind.Vector) {
      bytes3 = data3.value.bytes();
    } else {
      const mapping = data3.value;
      bytes3 = mapping.pages!.subarray(0, mapping.length);
    }
    tail.add(bytes3.subarray(localsEnd, indirectAt));
    const newIndirectAt = symbolsAt + tail.length;
    const data4 = this.data;
    let bytes4: Bytes;
    if (data4.kind === FileBytesKind.Vector) {
      bytes4 = data4.value.bytes();
    } else {
      const mapping = data4.value;
      bytes4 = mapping.pages!.subarray(0, mapping.length);
    }
    const indirectTable = bytes4.subarray(indirectAt, indirectEnd);
    const count2 = Math.trunc(indirectTable.length / 4);
    for (let i = 0; i < count2; i++) {
      const index = indirectTable.subarray(i * 4, (i + 1) * 4);
      const index2 = load32(index, 0);
      const moves = (index2 & INDIRECT_SYMBOL_LOCAL_OR_ABS) === 0 && index2 >= dysymtab.nlocalsym;
      const newIndex = checkedAddU32(index2, moves ? len : 0);
      if (newIndex === null) return null;
      tail.add32(newIndex);
    }
    const data5 = this.data;
    let bytes5: Bytes;
    if (data5.kind === FileBytesKind.Vector) {
      bytes5 = data5.value.bytes();
    } else {
      const mapping = data5.value;
      bytes5 = mapping.pages!.subarray(0, mapping.length);
    }
    tail.add(bytes5.subarray(indirectEnd, stringsAt));
    const newStringsAt = symbolsAt + tail.length;
    const data6 = this.data;
    let bytes6: Bytes;
    if (data6.kind === FileBytesKind.Vector) {
      bytes6 = data6.value.bytes();
    } else {
      const mapping = data6.value;
      bytes6 = mapping.pages!.subarray(0, mapping.length);
    }
    tail.add(bytes6.subarray(stringsAt, stringsEnd));
    tail.add(symbols.names);
    while (!((symbolsAt + tail.length) % SIGNATURE_ALIGNMENT === 0)) tail.push(0);
    const newAfterStrings = symbolsAt + tail.length;
    const data7 = this.data;
    let bytes7: Bytes;
    if (data7.kind === FileBytesKind.Vector) {
      bytes7 = data7.value.bytes();
    } else {
      const mapping = data7.value;
      bytes7 = mapping.pages!.subarray(0, mapping.length);
    }
    tail.add(bytes7.subarray(afterStrings));
    if (newAfterStrings < afterStrings) return null;
    const growth = u64(newAfterStrings - afterStrings);
    const nsyms = checkedAddU32(symtab.nsyms, len);
    if (nsyms === null) return null;
    symtab.nsyms = nsyms;
    if (newStringsAt > 0xffffffff) return null;
    symtab.stroff = newStringsAt;
    const strsize = newAfterStrings - newStringsAt;
    if (strsize > 0xffffffff) return null;
    symtab.strsize = strsize;
    const nlocalsym = checkedAddU32(dysymtab.nlocalsym, len);
    if (nlocalsym === null) return null;
    dysymtab.nlocalsym = nlocalsym;
    const iextdefsym = checkedAddU32(dysymtab.iextdefsym, len);
    if (iextdefsym === null) return null;
    dysymtab.iextdefsym = iextdefsym;
    const iundefsym = checkedAddU32(dysymtab.iundefsym, len);
    if (iundefsym === null) return null;
    dysymtab.iundefsym = iundefsym;
    if (dysymtab.nindirectsyms !== 0) {
      if (newIndirectAt > 0xffffffff) return null;
      dysymtab.indirectsymoff = newIndirectAt;
    }
    let signature2: [usize, LinkeditDataCommand] | null;
    if (signature !== null) {
      const at = signature[0];
      let command = signature[1];
      if (newAfterStrings > 0xffffffff) return null;
      command = command.withDataoff(newAfterStrings);
      signature2 = [at, command];
    } else {
      signature2 = null;
    }
    linkedit.filesize = wrapU64(linkedit.filesize + growth);
    linkedit.vmsize = alignUp(linkedit.filesize, SEGMENT_ALIGNMENT);
    const ref = new Ref<FileBytes>(this.data);
    fileBytesResize(ref, symbolsAt);
    this.data = ref.value;
    const ref2 = new Ref<FileBytes>(this.data);
    fileBytesExtendFromSlice(ref2, tail.bytes());
    this.data = ref2.value;
    const data8 = this.data;
    const bytes8 = data8.kind === FileBytesKind.Vector ? data8.value.bytes() : data8.value.bytesAndFile()[0];
    writeCommand_SymtabCommand(bytes8, symtabAt, symtab);
    const data9 = this.data;
    const bytes9 = data9.kind === FileBytesKind.Vector ? data9.value.bytes() : data9.value.bytesAndFile()[0];
    writeCommand(bytes9, dysymtabAt, dysymtab);
    const data10 = this.data;
    const bytes10 = data10.kind === FileBytesKind.Vector ? data10.value.bytes() : data10.value.bytesAndFile()[0];
    writeCommand_SegmentCommand64(bytes10, linkeditAt, linkedit);
    if (signature2 !== null) {
      const [at, command] = signature2;
      const data = this.data;
      const bytes = data.kind === FileBytesKind.Vector ? data.value.bytes() : data.value.bytesAndFile()[0];
      writeCommand_LinkeditDataCommand(bytes, at, command);
    }
    return true;
  }

  updateLoadCommandOffsets(
    this: Pinned<MachoFile>,
    previousFileoff: u64,
    sizeDiff: u64,
    newLinkeditFileoff: u64,
    newLinkeditFilesize: u64,
    sigSize: usize,
  ): void {
    // Validate inputs
    if (newLinkeditFileoff < previousFileoff) throw new ThrownMachoError({ kind: MachoErrorKind.InvalidLinkeditOffset });
    // Ensure all offsets are page-aligned
    const alignedPrevious = alignUp(previousFileoff, UPDATE_LOAD_COMMAND_OFFSETS_PAGE_SIZE);
    const alignedLinkedit = alignUp(newLinkeditFileoff, UPDATE_LOAD_COMMAND_OFFSETS_PAGE_SIZE);
    // Create shifter with validated parameters
    const shifter = new Shifter(
      /* start */ alignedPrevious,
      /* amount */ sizeDiff,
      /* linkeditFileoff */ alignedLinkedit,
      newLinkeditFilesize,
    );
    for (const entry of this.commandRanges().all()) {
      // `cmdsize` is untrusted: `editCommand` rejects a command too small for its struct.
      const data = this.data;
      const bytes = data.kind === FileBytesKind.Vector ? data.value.bytes() : data.value.bytesAndFile()[0];
      const command = bytes.subarray(entry[0], entry[1]);
      const cmd = readStruct_SysMachoLoadCommand2(command);
      switch (commandKind(cmd.cmd)) {
        case CommandKind.SymbolTable:
          editCommand_SymtabCommandFn(command, (symtab: Pinned<SymtabCommand>): void => {
            const ref = new Ref<u32>(symtab.symoff);
            try {
              shifter.shiftOne(ref);
            } finally {
              symtab.symoff = ref.value;
            }
            const ref2 = new Ref<u32>(symtab.stroff);
            try {
              shifter.shiftOne(ref2);
            } finally {
              symtab.stroff = ref2.value;
            }
          });
          break;
        case CommandKind.DynamicSymbolTable:
          editCommand_DysymtabCommandFn(command, (dysymtab: Pinned<DysymtabCommand>): void => {
            const ref = new Ref<u32>(dysymtab.tocoff);
            try {
              shifter.shiftOne(ref);
            } finally {
              dysymtab.tocoff = ref.value;
            }
            const ref2 = new Ref<u32>(dysymtab.modtaboff);
            try {
              shifter.shiftOne(ref2);
            } finally {
              dysymtab.modtaboff = ref2.value;
            }
            const ref3 = new Ref<u32>(dysymtab.extrefsymoff);
            try {
              shifter.shiftOne(ref3);
            } finally {
              dysymtab.extrefsymoff = ref3.value;
            }
            const ref4 = new Ref<u32>(dysymtab.indirectsymoff);
            try {
              shifter.shiftOne(ref4);
            } finally {
              dysymtab.indirectsymoff = ref4.value;
            }
            const ref5 = new Ref<u32>(dysymtab.extreloff);
            try {
              shifter.shiftOne(ref5);
            } finally {
              dysymtab.extreloff = ref5.value;
            }
            const ref6 = new Ref<u32>(dysymtab.locreloff);
            try {
              shifter.shiftOne(ref6);
            } finally {
              dysymtab.locreloff = ref6.value;
            }
          });
          break;
        case CommandKind.LinkeditData:
          editCommand_LinkeditDataCommandFn(command, (linkeditCmd: Ref<LinkeditDataCommand>): void => {
            const ref = new Ref<u32>(linkeditCmd.value.dataoff);
            try {
              shifter.shiftOne(ref);
            } finally {
              linkeditCmd.value = linkeditCmd.value.withDataoff(ref.value);
            }
            // Special handling for code signature
            // Update the size of the code signature to the newer signature size
            if (cmd.cmd === CODE_SIGNATURE) linkeditCmd.value = linkeditCmd.value.withDatasize(sigSize);
          });
          break;
        case CommandKind.DyldInfo:
          editCommand(command, (dyldInfo: Pinned<DyldInfoCommand>): void => {
            const ref = new Ref<u32>(dyldInfo.rebaseOff);
            try {
              shifter.shiftOne(ref);
            } finally {
              dyldInfo.rebaseOff = ref.value;
            }
            const ref2 = new Ref<u32>(dyldInfo.bindOff);
            try {
              shifter.shiftOne(ref2);
            } finally {
              dyldInfo.bindOff = ref2.value;
            }
            const ref3 = new Ref<u32>(dyldInfo.weakBindOff);
            try {
              shifter.shiftOne(ref3);
            } finally {
              dyldInfo.weakBindOff = ref3.value;
            }
            const ref4 = new Ref<u32>(dyldInfo.lazyBindOff);
            try {
              shifter.shiftOne(ref4);
            } finally {
              dyldInfo.lazyBindOff = ref4.value;
            }
            const ref5 = new Ref<u32>(dyldInfo.exportOff);
            try {
              shifter.shiftOne(ref5);
            } finally {
              dyldInfo.exportOff = ref5.value;
            }
          });
          break;
        case CommandKind.Segment:
        case CommandKind.NoFileOffsets:
          break;
        default:
          throw new ThrownMachoError({ kind: MachoErrorKind.UnknownLoadCommand, value: cmd.cmd });
      }
    }
  }

  iterator(this: Pinned<MachoFile>): Pinned<LoadCommandIterator> {
    const ncmds = this.header.ncmds;
    const data = this.data;
    let bytes: Bytes;
    if (data.kind === FileBytesKind.Vector) {
      bytes = data.value.bytes();
    } else {
      const mapping = data.value;
      bytes = mapping.pages!.subarray(0, mapping.length);
    }
    return LoadCommandIterator.new(ncmds, bytes.subarray(32, 32 + this.header.sizeofcmds));
  }

  /** Where each load command is in `this.data`. Borrows nothing, so the caller can edit them. */
  commandRanges(this: Pinned<MachoFile>): Vec<[usize, usize]> {
    const iterator = this.iterator();
    const all = pinned(new Vec<[usize, usize]>());
    for (let command = iterator.next(); command !== null; command = iterator.next()) {
      const start = 32 + command.offset;
      all.push([start, start + command.data.length]);
    }
    return all.moved();
  }

  build(this: Pinned<MachoFile>, writer: Pinned<Buf>): void {
    const data = this.data;
    let bytes: Bytes;
    if (data.kind === FileBytesKind.Vector) {
      bytes = data.value.bytes();
    } else {
      const mapping = data.value;
      bytes = mapping.pages!.subarray(0, mapping.length);
    }
    if (vecU8WriteAll(writer, bytes) === null) throw new ThrownExeFormatErrorError(errorFromTrue(true));
  }

  /** What `writeSection` and `addSymbols` leave as the template has it. */
  bytesOfTemplate(this: Pinned<MachoFile>): [usize, usize] {
    return [32 + this.header.sizeofcmds, this.section.offset];
  }

  validateSegments(this: Pinned<MachoFile>): void {
    let prevEnd: u64 = 0n;
    const iterator = this.iterator();
    for (let entry = iterator.next(); entry !== null; entry = iterator.next()) {
      const cmd = entry.hdr;
      if (cmd.cmd === LC_SEGMENT_64) {
        const seg = entry.cast_3();
        if (seg === null) throw new ThrownMachoError({ kind: MachoErrorKind.InvalidObject });
        if (seg.fileoff < prevEnd) throw new ThrownMachoError({ kind: MachoErrorKind.OverlappingSegments });
        prevEnd = wrapU64(seg.fileoff + seg.filesize);
      }
    }
  }

  shouldSign(this: Pinned<MachoFile>): boolean {
    "use inline";
    return BUN_NO_CODESIGN_MACHO_BINARY.get() !== true && (this.header.cputype === CPU_TYPE_ARM64 || this.hasBlankSignature());
  }

  buildAndSign(this: Pinned<MachoFile>, writer: Pinned<Buf>): usize {
    if (this.shouldSign()) {
      let signer: Pinned<MachoSigner>;
      try {
        const old = this.data;
        this.data = fileBytesDefault();
        signer = MachoSigner.init(old);
      } catch (e) {
        if (!(e instanceof ThrownMachoError)) throw e;
        throw new ThrownExeFormatErrorError(errorFromMachoError(e.error));
      }
      try {
        signer.sign(null);
        const data = signer.data;
        let bytes: Bytes;
        if (data.kind === FileBytesKind.Vector) {
          bytes = data.value.bytes();
        } else {
          const mapping = data.value;
          bytes = mapping.pages!.subarray(0, mapping.length);
        }
        if (vecU8WriteAll(writer, bytes) === null) throw new ThrownExeFormatErrorError(errorFromTrue(true));
        const data2 = signer.data;
        let bytes2: Bytes;
        if (data2.kind === FileBytesKind.Vector) {
          bytes2 = data2.value.bytes();
        } else {
          const mapping = data2.value;
          bytes2 = mapping.pages!.subarray(0, mapping.length);
        }
        return bytes2.length;
      } finally {
        signer.dropSelf();
      }
    }
    this.build(writer);
    const data = this.data;
    let bytes: Bytes;
    if (data.kind === FileBytesKind.Vector) {
      bytes = data.value.bytes();
    } else {
      const mapping = data.value;
      bytes = mapping.pages!.subarray(0, mapping.length);
    }
    return bytes.length;
  }

  hasBlankSignature(this: Pinned<MachoFile>): boolean {
    const iterator = this.iterator();
    let sum: LinkeditDataCommand | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.hdr.cmd !== CODE_SIGNATURE) continue;
      const cast = next.cast_2();
      if (cast === null) continue;
      sum = cast;
    }
    let bytes: Bytes | null;
    if (sum !== null) {
      const data = this.data;
      let bytes2: Bytes;
      if (data.kind === FileBytesKind.Vector) {
        bytes2 = data.value.bytes();
      } else {
        const mapping = data.value;
        bytes2 = mapping.pages!.subarray(0, mapping.length);
      }
      bytes = sum.dataoff <= bytes2.length ? bytes2.subarray(sum.dataoff) : null;
    } else {
      bytes = null;
    }
    return bytes !== null && startsWith(bytes, zeros(4));
  }

  /**
   * As `buildAndSign`, at the start of `file`. `holdsTemplate`: the file holds the bytes that `self` was made over.
   * A mapping is let go of as it is written, so the process never has the whole file in memory.
   */
  buildAndSignInto(this: Pinned<MachoFile>, file: Pinned<File>, holdsTemplate: boolean): usize {
    const held: [usize, usize] = holdsTemplate ? this.bytesOfTemplate() : [0, 0];
    const output = FileOutput.new(file, held);
    let data: FileBytes;
    if (this.shouldSign()) {
      let signer: Pinned<MachoSigner>;
      try {
        const old = this.data;
        this.data = fileBytesDefault();
        signer = MachoSigner.init(old);
      } catch (e) {
        if (!(e instanceof ThrownMachoError)) throw e;
        throw new ThrownExeFormatErrorError(errorFromMachoError(e.error));
      }
      let xPartLives = true;
      try {
        const signed = signer.sign(output);
        const data2 = signer.data;
        let bytes: Bytes;
        if (data2.kind === FileBytesKind.Vector) {
          bytes = data2.value.bytes();
        } else {
          const mapping = data2.value;
          bytes = mapping.pages!.subarray(0, mapping.length);
        }
        output.write(bytes.subarray(signed), signed);
        xPartLives = false;
        data = signer.data;
      } finally {
        if (xPartLives) dropFileBytes(signer.data);
      }
    } else {
      const old = this.data;
      this.data = fileBytesDefault();
      let data2 = old;
      let data2Lives = true;
      try {
        const x = data2;
        let bytes2: Bytes;
        if (x.kind === FileBytesKind.Vector) {
          bytes2 = x.value.bytes();
        } else {
          const mapping = x.value;
          bytes2 = mapping.pages!.subarray(0, mapping.length);
        }
        const ref = new Ref<FileBytes>(data2);
        const result = fileBytesSplitReadOnce(ref, bytes2.length);
        data2 = ref.value;
        const bytes = result[0];
        forEachRunInParallel(bytes, OF_TEXT_TABLE, (run, given) => {
          const iterator = run.blocks(FILE_OUTPUT_BLOCK_SIZE);
          for (let block = iterator.next(); block !== null; block = iterator.next()) {
            const x = block.bytes;
            const bytes = x.kind === PartKind.Kept ? x.value : x.value;
            output.write(bytes, block.offset);
          }
        });
        data2Lives = false;
        data = data2;
      } finally {
        if (data2Lives) dropFileBytes(data2);
      }
    }
    try {
      output.finish();
      let bytes: Bytes;
      if (data.kind === FileBytesKind.Vector) {
        bytes = data.value.bytes();
      } else {
        const mapping = data.value;
        bytes = mapping.pages!.subarray(0, mapping.length);
      }
      return bytes.length;
    } finally {
      dropFileBytes(data);
    }
  }
}

/** Read the `T` at the start of `command`, let `edit` change it, and write it back. */
function editCommand(command: Bytes, edit: (a: Pinned<DyldInfoCommand>) => void): void {
  if (command.length < 48) throw new ThrownMachoError({ kind: MachoErrorKind.InvalidObject });
  const value = loadedAll(command.subarray(0, 48), 48, (from: Bytes, at: usize): Pinned<DyldInfoCommand> =>
    loadDyldInfoCommand(from, at),
  )[0];
  edit(value);
  writeStruct_DyldInfoCommand(command, value);
}

/** Read the `T` at the start of `command`, let `edit` change it, and write it back. */
function editCommand_DysymtabCommandFn(command: Bytes, edit: (a: Pinned<DysymtabCommand>) => void): void {
  if (command.length < 80) throw new ThrownMachoError({ kind: MachoErrorKind.InvalidObject });
  const value = loadedAll(command.subarray(0, 80), 80, (from: Bytes, at: usize): Pinned<DysymtabCommand> =>
    loadDysymtabCommand(from, at),
  )[0];
  edit(value);
  writeStruct2(command, value);
}

/** Read the `T` at the start of `command`, let `edit` change it, and write it back. */
function editCommand_LinkeditDataCommandFn(command: Bytes, edit: (a: Ref<LinkeditDataCommand>) => void): void {
  if (command.length < 16) throw new ThrownMachoError({ kind: MachoErrorKind.InvalidObject });
  let value = loadedAll(command.subarray(0, 16), 16, (from, at) => loadLinkeditDataCommand(from, at))[0];
  const ref = new Ref<LinkeditDataCommand>(value);
  try {
    edit(ref);
  } finally {
    value = ref.value;
  }
  writeStruct4(command, value);
}

/** Read the `T` at the start of `command`, let `edit` change it, and write it back. */
function editCommand_SymtabCommandFn(command: Bytes, edit: (a: Pinned<SymtabCommand>) => void): void {
  if (command.length < 24) throw new ThrownMachoError({ kind: MachoErrorKind.InvalidObject });
  const value = loadedAll(command.subarray(0, 24), 24, (from: Bytes, at: usize): Pinned<SymtabCommand> => loadSymtabCommand(from, at))[0];
  edit(value);
  writeStruct(command, value);
}

/**
 * Read and validate the `mach_header_64` at the start of `obj`.
 * `--compile-executable-path` accepts arbitrary files, so reject inputs too
 * short for the header or whose load-command table runs past EOF; callers
 * slice `obj[header_size..][..header.sizeofcmds]` on the returned header.
 */
function readMachoHeader(obj: Bytes): MachHeader64 {
  const headerSize = 32;
  if (obj.length < headerSize) throw new ThrownMachoError({ kind: MachoErrorKind.InvalidObject });
  const header = readStruct_MachHeader64(obj.subarray(0, headerSize));
  const cmdsEnd = checkedAddUsize(header.sizeofcmds, headerSize);
  if (cmdsEnd === null) throw new ThrownMachoError({ kind: MachoErrorKind.InvalidObject });
  if (cmdsEnd > obj.length) throw new ThrownMachoError({ kind: MachoErrorKind.InvalidObject });
  return header;
}

const WRITE_SECTION_PAGE_SIZE: u64 = 0x1000n; // 1n << 12

const WRITE_SECTION_HASH_SIZE: usize = 32;

const UPDATE_LOAD_COMMAND_OFFSETS_PAGE_SIZE: u64 = 0x1000n; // 1n << 12

/** Where the bytes of a file go as soon as nothing needs them any more. */
class FileOutput implements Value {
  constructor(
    public file: Pinned<File>,
    /** The offsets at which the file holds the right bytes already. */
    readonly held: [usize, usize],
    public error: Pinned<SysErrorError> | null,
  ) {}

  static new(file: Pinned<File>, held: [usize, usize]): Pinned<FileOutput> {
    "use inline";
    return new FileOutput(file, held, newMutex(null));
  }

  write(this: Pinned<FileOutput>, bytes: Bytes, offset: usize): void {
    const isHeld = this.held[0] <= offset && offset + bytes.length <= this.held[1];
    if (!isHeld) {
      const result = failureOf(() => this.file.pwriteAll(bytes, i64(offset)), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const error = result.error;
        takeLock();
        if (this.error === null) this.error = error;
      }
    }
  }

  finish(this: Pinned<FileOutput>): void {
    "use inline";
    takeLock();
    const error = this.error;
    this.error = null;
    if (error !== null) throw new ThrownExeFormatErrorError(errorFromTrue(true));
  }
}

const FILE_OUTPUT_BLOCK_SIZE: usize = 0x100000;

/** Calls `work` with runs of whole pages of `bytes`, and with the room for their hashes where there is any. */
function forEachRunInParallel(bytes: Pinned<ReadOnce>, hashes: Bytes, work: (a: Pinned<ReadOnce>, b: Bytes) => void): void {
  const [runs, pagesPerRun]: [Pinned<Blocks>, usize] = splitIntoRuns(bytes);
  if (hashes.length === 0) {
    forEachInParallel(runs, run => {
      work(run, OF_TEXT_TABLE);
    });
    return;
  }
  const size = pagesPerRun * MACHO_SIGNER_SIGNATURE_HASH_SIZE;
  const count = Math.trunc((hashes.length + size - 1) / size);
  let count2 = 0;
  for (let run = runs.next(); run !== null; run = runs.next()) {
    if (count2 >= count) break;
    const i = count2++;
    const hashes2 = hashes.subarray(i * size, Math.min(i * size + size, hashes.length));
    work(run, hashes2);
  }
}

/** `bytes` in runs of whole pages, about one for each thread, and the number of pages in every run but the last. */
function splitIntoRuns(bytes: Pinned<ReadOnce>): [Pinned<Blocks>, usize] {
  const x = bytes.bytes;
  const bytes2 = x.kind === PartKind.Kept ? x.value : x.value;
  const pagesPerRun = Math.max(
    divCeil(divCeil(bytes2.length, SPLIT_INTO_RUNS_PAGE_SIZE), Math.min(Math.max(getThreadCount(), 1), 16)),
    0x400,
  );
  return [bytes.blocks(pagesPerRun * SPLIT_INTO_RUNS_PAGE_SIZE), pagesPerRun];
}

const MACHO_SIGNER_SIGNATURE_PAGE_SIZE: usize = 1 << 12;

const SPLIT_INTO_RUNS_PAGE_SIZE: usize = MACHO_SIGNER_SIGNATURE_PAGE_SIZE;

class Shifter implements Value {
  constructor(
    readonly start: u64,
    readonly amount: u64,
    readonly linkeditFileoff: u64,
    readonly linkeditFilesize: u64,
  ) {}

  static do(value: u64, amount: u64, rangeMin: u64, rangeMax: u64): u32 {
    if (value === 0n) return 0;
    if (value < rangeMin) throw new ThrownMachoError({ kind: MachoErrorKind.OffsetOutOfRange });
    if (value > rangeMax) throw new ThrownMachoError({ kind: MachoErrorKind.OffsetOutOfRange });
    // The shifted offset goes back into a u32 load command field.
    const checkedAddU642 = checkedAddU64(value, amount);
    const x: u32 | null = checkedAddU642 !== null ? (checkedAddU642 <= 0xffffffffn ? int(checkedAddU642) : null) : null;
    if (x === null) throw new ThrownMachoError({ kind: MachoErrorKind.ExecutableTooLarge });
    return x;
  }

  shiftOne(field: Ref<u32>): void {
    "use inline";
    field.value = Shifter.do(u64(field.value), this.amount, this.start, saturatingAddU64(this.linkeditFileoff, this.linkeditFilesize));
  }
}

export class MachoSigner implements Value {
  constructor(
    public data: FileBytes,
    readonly sigOff: usize,
    readonly linkeditSeg: Inline<Pinned<SegmentCommand64>>,
    readonly textSeg: Inline<Pinned<SegmentCommand64>>,
  ) {}

  dropSelf(this: Pinned<MachoSigner>): void {
    dropFileBytes(this.data);
  }

  static init(data: FileBytes): Pinned<MachoSigner> {
    let dataLives = true;
    try {
      let obj: Bytes;
      if (data.kind === FileBytesKind.Vector) {
        obj = data.value.bytes();
      } else {
        const mapping = data.value;
        obj = mapping.pages!.subarray(0, mapping.length);
      }
      const headerSize = 32;
      const header = readMachoHeader(obj);
      let sigOff: usize = 0;
      let sigSz: usize = 0;
      let csCmdOff: usize = 0;
      let linkeditOff: usize = 0;
      let textSeg: Pinned<SegmentCommand64> = new SegmentCommand64(
        /* cmd */ 0,
        /* cmdsize */ 0,
        /* segname */ new Uint8Array(16),
        /* vmaddr */ 0n,
        /* vmsize */ 0n,
        /* fileoff */ 0n,
        /* filesize */ 0n,
        /* maxprot */ 0,
        /* initprot */ 0,
        /* nsects */ 0,
        /* flags */ 0,
      );
      let linkeditSeg: Pinned<SegmentCommand64> = new SegmentCommand64(
        /* cmd */ 0,
        /* cmdsize */ 0,
        /* segname */ new Uint8Array(16),
        /* vmaddr */ 0n,
        /* vmsize */ 0n,
        /* fileoff */ 0n,
        /* filesize */ 0n,
        /* maxprot */ 0,
        /* initprot */ 0,
        /* nsects */ 0,
        /* flags */ 0,
      );
      const commands = obj.subarray(headerSize, headerSize + header.sizeofcmds);
      // First pass: find segments to establish bounds
      const iterator = LoadCommandIterator.new(header.ncmds, commands);
      for (let cmd = iterator.next(); cmd !== null; cmd = iterator.next()) {
        if (cmd.hdr.cmd === LC_SEGMENT_64) {
          const seg = cmd.cast_3();
          if (seg === null) throw new ThrownMachoError({ kind: MachoErrorKind.InvalidObject });
          // Store segment info
          if (isSame(seg.segName(), SEG_LINKEDIT)) {
            linkeditSeg = seg.copy();
            linkeditOff = headerSize + cmd.offset;
            // Validate linkedit is after text
            if (linkeditSeg.fileoff < wrapU64(textSeg.fileoff + textSeg.filesize)) {
              throw new ThrownMachoError({ kind: MachoErrorKind.InvalidLinkeditOffset });
            }
          } else {
            if (isText(seg.segName(), "__TEXT")) textSeg = seg.copy();
          }
        }
      }
      // Second pass: find code signature
      const iterator2 = LoadCommandIterator.new(header.ncmds, commands);
      for (let cmd = iterator2.next(); cmd !== null; cmd = iterator2.next()) {
        if (cmd.hdr.cmd === CODE_SIGNATURE) {
          const cs = cmd.cast_2();
          if (cs === null) throw new ThrownMachoError({ kind: MachoErrorKind.InvalidObject });
          sigOff = cs.dataoff;
          sigSz = cs.datasize;
          csCmdOff = headerSize + cmd.offset;
        }
      }
      if (linkeditOff === 0 || sigOff === 0) throw new ThrownMachoError({ kind: MachoErrorKind.MissingRequiredSegment });
      dataLives = false;
      return new MachoSigner(data, sigOff, linkeditSeg.copy(), textSeg.copy());
    } finally {
      if (dataLives) dropFileBytes(data);
    }
  }

  /**
   * Compute the exact number of bytes that `sign()` will write at `sigOff`
   * (the `SuperBlob` + `BlobIndex` + `CodeDirectory` + identifier + page
   * hashes). `writeSection` uses this to size `linkeditSeg.filesize` and
   * the `LC_CODE_SIGNATURE.datasize` so the signer's output fits exactly
   * inside __LINKEDIT.
   */
  static computeSignatureSize(sigOff: u64): usize {
    const totalPages = usizeOf(divCeilU64(sigOff, u64(MACHO_SIGNER_SIGNATURE_PAGE_SIZE)));
    const superBlobHeaderSize = 12;
    const blobIndexSize = 8;
    const codeDirHeaderSize = 88;
    const hashOffset = codeDirHeaderSize + MACHO_SIGNER_IDENTIFIER.length;
    const hashesSize = totalPages * MACHO_SIGNER_SIGNATURE_HASH_SIZE;
    const codeDirLength = hashOffset + hashesSize;
    return superBlobHeaderSize + blobIndexSize + codeDirLength;
  }

  /**
   * Leaves the signed file in `this.data`. `output` gets what the signature covers, block by block as it is hashed,
   * and a mapping no longer has what `output` got. Returns where the signature starts.
   */
  sign(this: Pinned<MachoSigner>, output: Pinned<FileOutput> | null): usize {
    // Calculate total binary pages before signature
    const totalPages = divCeil(this.sigOff, SIGN_PAGE_SIZE);
    const alignedSigOff = totalPages * SIGN_PAGE_SIZE;
    // Calculate base signature structure sizes
    const id = MACHO_SIGNER_IDENTIFIER;
    const superBlobHeaderSize = 12;
    const blobIndexSize = 8;
    const codeDirHeaderSize = 88;
    const hashOffset = codeDirHeaderSize + id.length;
    // Calculate hash sizes
    const hashesSize = totalPages * SIGN_HASH_SIZE;
    const codeDirLength = hashOffset + hashesSize;
    // Calculate total signature size
    const sigStructureSize = superBlobHeaderSize + blobIndexSize + codeDirLength;
    const totalSigSize = usizeOf(alignUp(u64(sigStructureSize), u64(SIGN_PAGE_SIZE)));
    // Setup SuperBlob
    const superBlob = new SuperBlob(swapBytesU32(CSMAGIC_EMBEDDED_SIGNATURE), swapBytesU32(sigStructureSize >>> 0), swapBytesU32(1));
    // Setup BlobIndex
    const blobIndex = new BlobIndex(swapBytesU32(CSSLOT_CODEDIRECTORY), swapBytesU32(superBlobHeaderSize + blobIndexSize));
    // Setup CodeDirectory
    const codeDir = pinned(
      new CodeDirectory(
        /* magic */ 0,
        /* length */ 0,
        /* version */ 0,
        /* flags */ 0,
        /* hashOffset */ 0,
        /* identOffset */ 0,
        /* nSpecialSlots */ 0,
        /* nCodeSlots */ 0,
        /* codeLimit */ 0,
        /* hashSize */ 0,
        /* hashType */ 0,
        /* platform */ 0,
        /* pageSize */ 0,
        /* spare2 */ 0,
        /* scatterOffset */ 0,
        /* teamOffset */ 0,
        /* spare3 */ 0,
        /* codeLimit64 */ 0n,
        /* execSegBase */ 0n,
        /* execSegLimit */ 0n,
        /* execSegFlags */ 0n,
      ),
    );
    codeDir.magic = swapBytesU32(CSMAGIC_CODEDIRECTORY);
    codeDir.length = swapBytesU32(codeDirLength >>> 0);
    codeDir.version = swapBytesU32(0x20400);
    codeDir.flags = swapBytesU32(0x20002);
    codeDir.hashOffset = swapBytesU32(hashOffset >>> 0);
    codeDir.identOffset = swapBytesU32(codeDirHeaderSize);
    codeDir.nSpecialSlots = 0;
    codeDir.nCodeSlots = swapBytesU32(totalPages >>> 0);
    codeDir.codeLimit = swapBytesU32(this.sigOff >>> 0);
    codeDir.hashSize = SIGN_HASH_SIZE;
    codeDir.hashType = SEC_CODE_SIGNATURE_HASH_SHA256;
    // log2(4096)
    codeDir.pageSize = 12;
    // Get text segment info
    const textBase = alignUp(this.textSeg.fileoff, u64(SIGN_PAGE_SIZE));
    const textLimit = alignUp(this.textSeg.filesize, u64(SIGN_PAGE_SIZE));
    codeDir.execSegBase = swapBytesU64(textBase);
    codeDir.execSegLimit = swapBytesU64(textLimit);
    codeDir.execSegFlags = swapBytesU64(CS_EXECSEG_MAIN_BINARY);
    // Nothing of the template's signature stays behind the new one.
    const ref = new Ref<FileBytes>(this.data);
    fileBytesResize(ref, this.sigOff);
    this.data = ref.value;
    const ref2 = new Ref<FileBytes>(this.data);
    fileBytesResize(ref2, alignedSigOff + totalSigSize);
    this.data = ref2.value;
    const ref3 = new Ref<FileBytes>(this.data);
    fileBytesResize(ref3, this.sigOff);
    this.data = ref3.value;
    // Write signature components — SuperBlob / BlobIndex / CodeDirectory are
    // `NoUninit` (#[repr(C)] POD, no padding); byte-serialized verbatim into
    // the Mach-O signature.
    const ref4 = new Ref<FileBytes>(this.data);
    fileBytesExtendFromSlice(
      ref4,
      storedAll([superBlob], 12, (superBlob2, to, at) => {
        superBlob2.store(to, at);
      }),
    );
    this.data = ref4.value;
    const ref5 = new Ref<FileBytes>(this.data);
    fileBytesExtendFromSlice(
      ref5,
      storedAll([blobIndex], 8, (blobIndex2, to, at) => {
        blobIndex2.store(to, at);
      }),
    );
    this.data = ref5.value;
    const ref6 = new Ref<FileBytes>(this.data);
    fileBytesExtendFromSlice(
      ref6,
      storedAll([codeDir], 88, (codeDirectory, to, at) => {
        codeDirectory.store(to, at);
      }),
    );
    this.data = ref6.value;
    const ref7 = new Ref<FileBytes>(this.data);
    fileBytesExtendFromSlice(ref7, id);
    this.data = ref7.value;
    // Hash and write pages
    const data = this.data;
    let bytes: Bytes;
    if (data.kind === FileBytesKind.Vector) {
      bytes = data.value.bytes();
    } else {
      const mapping = data.value;
      bytes = mapping.pages!.subarray(0, mapping.length);
    }
    const hashesStart = bytes.length;
    const ref8 = new Ref<FileBytes>(this.data);
    fileBytesResize(ref8, hashesStart + hashesSize);
    this.data = ref8.value;
    let hashed: Pinned<ReadOnce>;
    let signature: Bytes;
    if (output !== null) {
      const ref = new Ref<FileBytes>(this.data);
      const result = fileBytesSplitReadOnce(ref, this.sigOff);
      this.data = ref.value;
      hashed = result[0];
      signature = result[1];
    } else {
      const data = this.data;
      const bytes = data.kind === FileBytesKind.Vector ? data.value.bytes() : data.value.bytesAndFile()[0];
      const at = this.sigOff;
      const bytesHashed = bytes.subarray(0, at);
      const bytesSignature = bytes.subarray(at);
      hashed = ReadOnce.kept(bytesHashed);
      signature = bytesSignature;
    }
    const hashes = signature.subarray(hashesStart - this.sigOff);
    forEachRunInParallel(hashed, hashes, (pages, hashes2) => {
      const blocks = pages.blocks(FILE_OUTPUT_BLOCK_SIZE);
      const count = Math.trunc((hashes2.length + HASHES_OF_BLOCK - 1) / HASHES_OF_BLOCK);
      let count2 = 0;
      for (let block = blocks.next(); block !== null; block = blocks.next()) {
        if (count2 >= count) break;
        const i = count2++;
        const hashes = hashes2.subarray(i * HASHES_OF_BLOCK, Math.min(i * HASHES_OF_BLOCK + HASHES_OF_BLOCK, hashes2.length));
        // The last partial page is hashed unpadded, as codesign does.
        const x = block.bytes;
        const bytes = x.kind === PartKind.Kept ? x.value : x.value;
        const count3 = Math.trunc((bytes.length + SIGN_PAGE_SIZE - 1) / SIGN_PAGE_SIZE);
        const count4 = Math.trunc(hashes.length / 32);
        const count5 = Math.min(count3, count4);
        for (let i2 = 0; i2 < count5; i2++) {
          const page = bytes.subarray(i2 * SIGN_PAGE_SIZE, Math.min(i2 * SIGN_PAGE_SIZE + SIGN_PAGE_SIZE, bytes.length));
          const hash = hashes.subarray(i2 * 32, (i2 + 1) * 32);
          sha256Hash(page, hash);
        }
        if (output !== null) {
          const x = block.bytes;
          const bytes = x.kind === PartKind.Kept ? x.value : x.value;
          output.write(bytes, block.offset);
        }
      }
    });
    // Finally, ensure that the length of data we write matches the total data expected
    let finalLen: usize;
    try {
      const checkedAddU642 = checkedAddU64(this.linkeditSeg.fileoff, this.linkeditSeg.filesize);
      const x2 = checkedAddU642 !== null ? usizeOf(checkedAddU642) : null;
      if (x2 === null) throw new ThrownMachoError({ kind: MachoErrorKind.OffsetOverflow });
      finalLen = x2;
    } catch (e) {
      if (!(e instanceof ThrownMachoError)) throw e;
      throw new ThrownExeFormatErrorError(errorFromMachoError(e.error));
    }
    if (finalLen > alignedSigOff + totalSigSize) {
      throw new ThrownExeFormatErrorError(errorFromMachoError({ kind: MachoErrorKind.OffsetOutOfRange }));
    }
    const ref9 = new Ref<FileBytes>(this.data);
    fileBytesResize(ref9, finalLen);
    this.data = ref9.value;
    return this.sigOff;
  }
}

const MACHO_SIGNER_IDENTIFIER: Bytes = bytesOf("a.out\u0000");

const MACHO_SIGNER_SIGNATURE_HASH_SIZE: usize = 32;

const SIGN_PAGE_SIZE: usize = MACHO_SIGNER_SIGNATURE_PAGE_SIZE;

const SIGN_HASH_SIZE: usize = MACHO_SIGNER_SIGNATURE_HASH_SIZE;

const HASHES_OF_BLOCK: usize = 0x2000;

function alignVmsize(size: u64, pageSize: u64): u64 {
  "use inline";
  return alignUp(size > 0x4000n ? size : 0x4000n, pageSize);
}

export const SEG_LINKEDIT: Bytes = bytesOf("__LINKEDIT");

const CSMAGIC_CODEDIRECTORY: u32 = 0xfade0c02;

const CSMAGIC_EMBEDDED_SIGNATURE: u32 = 0xfade0cc0;

const CSSLOT_CODEDIRECTORY: u32 = 0;

const SEC_CODE_SIGNATURE_HASH_SHA256: u8 = 2;

const CS_EXECSEG_MAIN_BINARY: u64 = 1n;

export class ThrownMachoError {
  constructor(readonly error: MachoError) {}
}
