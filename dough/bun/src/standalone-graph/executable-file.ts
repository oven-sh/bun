"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, isSame, kept } from "../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../rust/core.ts";
import { minU64, saturatingSubU64, usizeOf } from "../../rust/integers.ts";
import { Vec, pinned, vecOf } from "../../rust/vec.ts";
import { addressOfBytes, int, load64, u64, wrapI64, wrapU64 } from "dough";
import { bunAotLogPartOutsideStages } from "../aot/interface/linked.ts";
import type { Fd } from "../bun-core/util.ts";
import { Image, ThrownBuiltinsError } from "../exe-format/builtins.ts";
import { type ElfError, ThrownElfError } from "../exe-format/elf.ts";
import { ElfFile, type Piece, PieceTag, copyPiece, pieceLen } from "../exe-format/elf-payload.ts";
import { reservePayloadSegments } from "../exe-format/elf-ranges.ts";
import { symbolsTail } from "../exe-format/elf-symbols.ts";
import { ThrownImageError } from "../exe-format/image.ts";
import {
  PartKind,
  type ReadOnce,
  type TemplateBytes,
  TemplateBytesKind,
  ThrownMappedFileReadOnce,
  getValueOfTemplateBytes,
} from "../exe-format/mapped-file.ts";
import { UntouchedPagesHold, UntouchedPagesOf, fillBehindEnd } from "../model/standalone-graph/executable-file.ts";
import { borrow } from "../model/sys/file.ts";
import { type SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { NONBLOCK, O_CLOEXEC, RDONLY, ftruncate } from "../sys/index.ts";
import { ThrownTrimError } from "../trim/error.ts";

export class ImageSymbols implements Value {
  constructor(
    readonly table: Bytes,
    /** From the start of the payload. */
    readonly imageOffset: u64,
  ) {}
}

/** Where the image of the compiled program lies in the payload. */
export class ImageRange implements Value {
  constructor(
    readonly offset: u32,
    readonly length: u32,
  ) {}
}

/** `ImageHeader::address`, whose offset AOTImageFormat.h asserts. */
const OFFSET_OF_ADDRESS: usize = 56;

/**
 * The payload of an executable: the graph, and in it the image of the compiled program.
 * The image can lie outside the graph, where the engine left it. Its range of `graph` holds nothing then.
 */
export class PayloadParts implements Value {
  constructor(
    public graph: Bytes,
    readonly image: ImageRange | null,
    public imageOutsideGraph: Bytes | null,
  ) {}

  static new(graph: Bytes, image: ImageRange | null, imageOutsideGraph: Bytes | null): Pinned<PayloadParts> {
    const room: usize | null = image !== null ? image.length : null;
    const length: usize | null = imageOutsideGraph !== null ? imageOutsideGraph.length : null;
    if (!(length === null || length === room)) unreachable();
    return new PayloadParts(graph, image, imageOutsideGraph);
  }

  len(this: Pinned<PayloadParts>): usize {
    return this.graph.length;
  }

  /** One behind the other they are the payload. */
  slices(this: Pinned<PayloadParts>): Vec<Bytes> {
    const image = this.imageOutsideGraph;
    const range = this.image;
    if (range !== null && image !== null) {
      const at = range.offset;
      const front = this.graph.subarray(0, at);
      const others = this.graph.subarray(at);
      return vecOf<Bytes>([front, image, others.subarray(range.length)]);
    }
    return vecOf<Bytes>([this.graph]);
  }

  /** For a writer that takes the payload in one piece. */
  joined(this: Pinned<PayloadParts>): Bytes {
    "use inline";
    if (this.imageOutsideGraph !== null) unreachable();
    return this.graph;
  }

  imageBytes(this: Pinned<PayloadParts>): Bytes | null {
    "use inline";
    const range = this.image;
    if (range === null) return null;
    const image = this.imageOutsideGraph;
    return image ?? this.graph.subarray(range.offset, range.offset + range.length);
  }

  imageBytesMut(this: Pinned<PayloadParts>): Bytes | null {
    "use inline";
    const range = this.image;
    if (range === null) return null;
    const image = this.imageOutsideGraph;
    return image ?? this.graph.subarray(range.offset, range.offset + range.length);
  }

  /** Makes the addresses in the image those of an image whose first byte the loader puts at `address`. */
  relocateImage(this: Pinned<PayloadParts>, address: u64): void {
    const image = this.imageBytesMut();
    if (image !== null) relocateImage(image, address);
  }

  /** The address that the image outside the graph is made for. */
  addressOfImageOutsideGraph(this: Pinned<PayloadParts>): u64 | null {
    const image = this.imageOutsideGraph;
    if (image === null) return null;
    if (OFFSET_OF_ADDRESS > image.length) return null;
    if (image.length - OFFSET_OF_ADDRESS < 8) return null;
    const word = image.subarray(OFFSET_OF_ADDRESS, OFFSET_OF_ADDRESS + 8);
    return load64(word, 0);
  }
}

export const enum ElfWriteErrorKind {
  Template,
  Elf,
  Seek,
  Write,
  Truncate,
}
export type ElfWriteError =
  | { readonly kind: ElfWriteErrorKind.Template; readonly value: ElfError }
  | { readonly kind: ElfWriteErrorKind.Elf; readonly value: ElfError }
  | { readonly kind: ElfWriteErrorKind.Seek; readonly value: Pinned<SysErrorError> }
  | { readonly kind: ElfWriteErrorKind.Write; readonly value: Pinned<SysErrorError> }
  | { readonly kind: ElfWriteErrorKind.Truncate; readonly value: Pinned<SysErrorError> };

export class ElfWritten implements Value {
  constructor(readonly hasSymbols: boolean) {}
}

/** The pages of a private mapping of a whole file that nothing has written to. They hold what the file holds. */
export class UntouchedPages implements Value {
  constructor(
    readonly addresses: [usize, usize],
    readonly pageSize: usize,
    readonly isUntouched: Pinned<Vec<boolean>>,
  ) {}

  /** Whether `bytes` are the part of the mapping that begins at `position` of the file. */
  areMappedAt(bytes: Bytes, position: u64): boolean {
    "use inline";
    const start = addressOfBytes(bytes);
    return start >= this.addresses[0] && start + bytes.length <= this.addresses[1] && u64(start - this.addresses[0]) === position;
  }

  /** Where in the file `bytes` begin, if they are a part of the mapping. */
  positionOf(bytes: Bytes): u64 | null {
    "use inline";
    const start = addressOfBytes(bytes);
    return start >= this.addresses[0] && start + bytes.length <= this.addresses[1] ? u64(start - this.addresses[0]) : null;
  }
}

/**
 * Writes `bytes`, which stand elsewhere in `original` or not in it at all.
 * What nothing has written to is read from `original`, a block at a time. Read through the mapping, every page of it would stay resident until the mapping goes, and
 * the symbols and the debug information that a payload pushes back are tens or hundreds of megabytes.
 */
function writeMovedBlocks(
  file: Pinned<File>,
  position: u64,
  bytes: Bytes,
  original: Pinned<File>,
  untouched: UntouchedPages,
  block: Bytes,
): void {
  const positionInOriginal = untouched.positionOf(bytes);
  if (positionInOriginal === null) {
    file.pwriteAll(bytes, wrapI64(position));
    return;
  }
  let start: usize = 0;
  while (start < bytes.length) {
    const end = Math.min(bytes.length, start + block.length);
    const held = block.subarray(0, end - start);
    const isRead =
      UntouchedPagesHold(untouched, bytes.subarray(start, end)) &&
      original.preadAll(held, wrapU64(positionInOriginal + u64(start))) === held.length;
    const part = isRead ? held : bytes.subarray(start, end);
    file.pwriteAll(part, wrapI64(wrapU64(position + u64(start))));
    start = end;
  }
}

function writeChangedBlocks(
  file: Pinned<File>,
  position: u64,
  bytes: Bytes,
  original: Pinned<File>,
  untouched: UntouchedPages | null,
  block: Bytes,
): u64 {
  // What has moved, and what the original never held, differs from what stands there.
  if (untouched !== null && !untouched.areMappedAt(bytes, position)) {
    writeMovedBlocks(file, position, bytes, original, untouched, block);
    return u64(bytes.length);
  }
  let changedStart: usize = 0;
  let start: usize = 0;
  let bytesWritten: u64 = 0n;
  while (start < bytes.length) {
    const end = Math.min(bytes.length, start + block.length);
    let isHeld: boolean;
    if (untouched !== null && UntouchedPagesHold(untouched, bytes.subarray(start, end))) {
      isHeld = true;
    } else {
      const held = block.subarray(0, end - start);
      const heldSize = original.preadAll(held, wrapU64(position + u64(start)));
      if (heldSize === 0) break;
      isHeld = heldSize === held.length && isSame(held, bytes.subarray(start, end));
    }
    if (isHeld) {
      file.pwriteAll(bytes.subarray(changedStart, start), wrapI64(wrapU64(position + u64(changedStart))));
      bytesWritten = wrapU64(bytesWritten + u64(start - changedStart));
      changedStart = end;
    }
    start = end;
  }
  file.pwriteAll(bytes.subarray(changedStart), wrapI64(wrapU64(position + u64(changedStart))));
  return wrapU64(bytesWritten + u64(bytes.length - changedStart));
}

function writeBehindEnd(file: Pinned<File>, bytes: Pinned<ReadOnce>, position: u64): void {
  const result = failureOf(() => fillBehindEnd(file, bytes, position), ThrownMappedFileReadOnce);
  if (!(result instanceof ThrownMappedFileReadOnce)) return;
  const bytes2 = result.error;
  const x = bytes2.bytes;
  const bytes3 = x.kind === PartKind.Kept ? x.value : x.value;
  file.pwriteAll(bytes3, wrapI64(position));
}

/** What `file` holds already. */
export class Original implements Value {
  constructor(
    readonly file: Pinned<File>,
    /** The addresses of a private mapping of the whole of it, which pieces may be parts of. */
    readonly mapping: [usize, usize] | null,
  ) {}
}

/** Makes `pieces` the whole content of `file`. Returns its size and how many bytes were written. */
function writePieces(file: Pinned<File>, pieces: Pinned<Vec<Piece>>, original: Original | null): [u64, u64] {
  const mapping = original !== null ? original.mapping : null;
  const untouched = mapping !== null ? UntouchedPagesOf([mapping[0], mapping[1]]) : null;
  const zeros = pinned(Buf.filled(0x10000, 0));
  const block = pinned(Buf.filled(0x10000, 0));
  let size: u64 = 0n;
  let bytesKept: u64 = 0n;
  let result: usize;
  try {
    result = file.getEndPos();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownElfWriteError({ kind: ElfWriteErrorKind.Seek, value: e.error });
  }
  const previousSize = u64(result);
  for (const piece of pieces.all()) {
    const piece2 = copyPiece(piece);
    const pieceSize = pieceLen(piece2);
    if (piece2.kind === PieceTag.Bytes && original !== null) {
      const behind = piece2.value;
      const x = behind.bytes;
      const bytes = x.kind === PartKind.Kept ? x.value : x.value;
      const inside = Math.min(bytes.length, usizeOf(saturatingSubU64(previousSize, size)));
      const behindInside = behind.takeFirst(inside);
      let written: u64;
      try {
        const x = behindInside.bytes;
        const bytes = x.kind === PartKind.Kept ? x.value : x.value;
        written = writeChangedBlocks(file, size, bytes, original.file, untouched, block.bytes());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownElfWriteError({ kind: ElfWriteErrorKind.Write, value: e.error });
      }
      const behindInsideX = behindInside.bytes;
      const behindInsideXBytes = behindInsideX.kind === PartKind.Kept ? behindInsideX.value : behindInsideX.value;
      bytesKept = wrapU64(bytesKept + wrapU64(u64(behindInsideXBytes.length) - written));
      const x3 = behindInside.bytes;
      const bytes2 = x3.kind === PartKind.Kept ? x3.value : x3.value;
      const end = wrapU64(size + u64(bytes2.length));
      try {
        done2: {
          if (untouched !== null) {
            const x = behind.bytes;
            const bytes = x.kind === PartKind.Kept ? x.value : x.value;
            if (untouched.positionOf(bytes) !== null) {
              const x = behind.bytes;
              const bytes2 = x.kind === PartKind.Kept ? x.value : x.value;
              writeMovedBlocks(file, end, bytes2, original.file, untouched, block.bytes());
              break done2;
            }
          }
          writeBehindEnd(file, behind, end);
        }
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownElfWriteError({ kind: ElfWriteErrorKind.Write, value: e.error });
      }
    } else if (piece2.kind === PieceTag.Bytes && original === null) {
      const behind = piece2.value;
      const x = behind.bytes;
      const bytes = x.kind === PartKind.Kept ? x.value : x.value;
      const inside = Math.min(bytes.length, usizeOf(saturatingSubU64(previousSize, size)));
      const behindInside = behind.takeFirst(inside);
      try {
        const x = behindInside.bytes;
        const bytes = x.kind === PartKind.Kept ? x.value : x.value;
        file.pwriteAll(bytes, wrapI64(size));
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownElfWriteError({ kind: ElfWriteErrorKind.Write, value: e.error });
      }
      try {
        const behindInsideX = behindInside.bytes;
        const bytes = behindInsideX.kind === PartKind.Kept ? behindInsideX.value : behindInsideX.value;
        writeBehindEnd(file, behind, wrapU64(size + u64(bytes.length)));
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownElfWriteError({ kind: ElfWriteErrorKind.Write, value: e.error });
      }
    } else if (piece2.kind === PieceTag.Length) {
      const length = kept(piece2.value);
      try {
        file.pwriteAll(length, wrapI64(size));
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownElfWriteError({ kind: ElfWriteErrorKind.Write, value: e.error });
      }
    } else {
      if (piece2.kind !== PieceTag.Zeros) unreachable();
      const count = piece2.value;
      let written: u64 = 0n;
      while (written < count) {
        const block = zeros.room.subarray(0, int(minU64(wrapU64(count - written), u64(zeros.length))));
        try {
          file.pwriteAll(block, wrapI64(wrapU64(size + written)));
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownElfWriteError({ kind: ElfWriteErrorKind.Write, value: e.error });
        }
        written = wrapU64(written + u64(block.length));
      }
    }
    size = wrapU64(size + pieceSize);
  }
  // A file that was truncated is written to disk when it is closed.
  if (previousSize > size) {
    try {
      ftruncate(file.handle, wrapI64(size));
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownElfWriteError({ kind: ElfWriteErrorKind.Truncate, value: e.error });
    }
  }
  return [size, wrapU64(size - bytesKept)];
}

function appendElfSymbols(file: Pinned<File>, size: u64, symbols: ImageSymbols): boolean {
  const readAt = (offset: u64, out: Bytes): boolean => {
    const count: usize | ThrownSysErrorError = caught((): usize => file.preadAll(out, offset), ThrownSysErrorError);
    if (!(count instanceof ThrownSysErrorError) && count === out.length) return true;
    return false;
  };
  const tail = symbolsTail(size, readAt, symbols.table, symbols.imageOffset);
  if (tail === null) return false;
  return tail.write((offset, bytes) => {
    return !(failureOf(() => file.pwriteAll(bytes, wrapI64(offset)), ThrownSysErrorError) instanceof ThrownSysErrorError);
  });
}

/**
 * What is executed. The data behind it belongs to the image's code part too, and is only read.
 * Reads `ImageHeader::size`, `ImageHeader::codeOffset` and `ImageHeader::executableSize`, whose offsets AOTImageFormat.h asserts.
 */
function findCodeRange(payload: Pinned<PayloadParts>): [u64, u64] | null {
  const image = payload.image;
  if (image === null) return null;
  const bytes = payload.imageBytes();
  if (bytes === null) return null;
  const wordAt = (offset: usize): u64 | null => {
    if (offset > bytes.length) return null;
    if (bytes.length - offset >= 8) {
      const word = bytes.subarray(offset, offset + 8);
      return load64(word, 0);
    }
    return null;
  };
  const size = wordAt(32);
  if (size === null) return null;
  const codeOffset = wordAt(40);
  if (codeOffset === null) return null;
  const executableSize = wordAt(64);
  if (executableSize === null) return null;
  if (codeOffset < size && size <= u64(image.length) && executableSize <= wrapU64(size - codeOffset)) {
    const start = wrapU64(u64(image.offset) + codeOffset);
    return [start, wrapU64(start + executableSize)];
  }
  return null;
}

export function writeElf(
  file: Fd,
  template: TemplateBytes,
  original: Original | null,
  payload: Pinned<PayloadParts>,
  symbols: ImageSymbols | null,
): ElfWritten {
  const file2 = borrow(file);
  if (payload.image !== null) {
    bunAotLogPartOutsideStages("behind the engine: the template");
    let result: boolean | ThrownImageError;
    try {
      const elf = template.kind === TemplateBytesKind.Kept ? getValueOfTemplateBytes(template) : template.value.bytesAndFile()[0];
      result = reservePayloadSegments(elf);
    } catch (e) {
      if (!(e instanceof ThrownImageError)) throw e;
      result = e;
    }
  }
  let elf: Pinned<ElfFile>;
  try {
    elf = ElfFile.over(template);
  } catch (e) {
    if (!(e instanceof ThrownElfError)) throw e;
    throw new ThrownElfWriteError({ kind: ElfWriteErrorKind.Template, value: e.error });
  }
  elf.normalizeInterpreter();
  const madeFor = payload.addressOfImageOutsideGraph();
  const image = payload.image;
  if (image !== null) {
    // An image that is written for its address shares its pages with the file: nothing is written to them at start.
    let address: u64 | null;
    try {
      address = elf.payloadAddress(u64(payload.len()));
    } catch (e) {
      if (!(e instanceof ThrownElfError)) throw e;
      throw new ThrownElfWriteError({ kind: ElfWriteErrorKind.Elf, value: e.error });
    }
    if (address !== null) payload.relocateImage(wrapU64(address + u64(image.offset)));
    bunAotLogPartOutsideStages("behind the engine: addresses in the image");
  }
  const code = findCodeRange(payload);
  let written: [u64, u64] | ThrownElfWriteError;
  try {
    let pieces: Pinned<Vec<Piece>>;
    try {
      pieces = elf.bunSectionInPieces(payload.slices().all(), code);
    } catch (e) {
      if (!(e instanceof ThrownElfError)) throw e;
      throw new ThrownElfWriteError({ kind: ElfWriteErrorKind.Elf, value: e.error });
    }
    written = writePieces(file2, pieces, original);
  } catch (e) {
    if (!(e instanceof ThrownElfWriteError)) throw e;
    written = e;
  }
  // Whoever lent the image has it back as the compiler made it: the next executable is named after the same bytes.
  if (madeFor !== null) payload.relocateImage(madeFor);
  if (written instanceof ThrownElfWriteError) throw written;
  const size = written[0];
  const hasSymbols = symbols !== null && appendElfSymbols(file2, size, symbols);
  return new ElfWritten(hasSymbols);
}

/** The loader puts the first byte of `image` at `address`. Bytes whose header says another size than they have are no image. */
function relocateImage(image: Bytes, address: u64): void {
  "use inline";
  const size: Bytes | null = 32 <= image.length && image.length - 32 >= 8 ? image.subarray(32, 40) : null;
  if (size !== null && usizeOf(load64(size, 0)) === image.length) return;
}

export function withExecutableImage_BoolFn(path: Bytes, useImage: (a: Pinned<Image>) => boolean): boolean {
  // Without `O_NONBLOCK`, opening a named pipe waits for a writer.
  const flags = RDONLY | O_CLOEXEC | NONBLOCK;
  const file = pinned(File.open(path, flags, 0));
  let fileLives = true;
  try {
    const len = file.getEndPos();
    const read = (offset: usize, out: Bytes): boolean => {
      const count: usize | ThrownSysErrorError = caught((): usize => file.preadAll(out, u64(offset)), ThrownSysErrorError);
      if (!(count instanceof ThrownSysErrorError) && count === out.length) return true;
      return false;
    };
    return useImage(pinned(new Image(len, read)));
  } finally {
    if (fileLives) file.drop();
  }
}

export function withExecutableImage<U>(path: Bytes, useImage: (a: Pinned<Image>) => U): U | ThrownTrimError {
  // Without `O_NONBLOCK`, opening a named pipe waits for a writer.
  const flags = RDONLY | O_CLOEXEC | NONBLOCK;
  const file = pinned(File.open(path, flags, 0));
  let fileLives = true;
  try {
    const len = file.getEndPos();
    const read = (offset: usize, out: Bytes): boolean => {
      const count: usize | ThrownSysErrorError = caught((): usize => file.preadAll(out, u64(offset)), ThrownSysErrorError);
      if (!(count instanceof ThrownSysErrorError) && count === out.length) return true;
      return false;
    };
    return caught((): U => useImage(pinned(new Image(len, read))), ThrownTrimError);
  } finally {
    if (fileLives) file.drop();
  }
}

export function withExecutableImage_ResultVecU8BuiltinsErrorFn(
  path: Bytes,
  useImage: (a: Pinned<Image>) => Pinned<Buf>,
): Pinned<Buf> | ThrownBuiltinsError {
  // Without `O_NONBLOCK`, opening a named pipe waits for a writer.
  const flags = RDONLY | O_CLOEXEC | NONBLOCK;
  const file = pinned(File.open(path, flags, 0));
  let fileLives = true;
  try {
    const len = file.getEndPos();
    const read = (offset: usize, out: Bytes): boolean => {
      const count: usize | ThrownSysErrorError = caught((): usize => file.preadAll(out, u64(offset)), ThrownSysErrorError);
      if (!(count instanceof ThrownSysErrorError) && count === out.length) return true;
      return false;
    };
    return caught((): Pinned<Buf> => useImage(pinned(new Image(len, read))), ThrownBuiltinsError);
  } finally {
    if (fileLives) file.drop();
  }
}

export class ThrownElfWriteError {
  constructor(readonly error: ElfWriteError) {}
}
