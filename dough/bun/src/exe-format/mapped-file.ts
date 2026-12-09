"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { nextMultipleOf } from "../../rust/integers.ts";
import { pinned } from "../../rust/vec.ts";
import { addressOfBytes } from "dough";
import { dropFileBytes, dropMappedFile } from "../common/members.ts";
import { ImageBytes, VecU8AsImageBytes } from "./image.ts";
import { mmapSize } from "../model/sys/mmap.ts";
import type { File } from "../sys/file.ts";

export class FileBytesAsImageBytes extends ImageBytes {
  constructor(readonly it: Gc<Ref<FileBytes>>) {
    super();
  }

  moveDown(a: [usize, usize], b: usize): void {
    fileBytesMoveDown(this.it, a, b);
  }

  truncate(a: usize): void {
    fileBytesTruncate(this.it, a);
  }

  grow(a: usize): void {
    fileBytesGrow(this.it, a);
  }

  asVec(): Pinned<Buf> | null {
    return fileBytesAsVec(this.it);
  }

  derefMut(): Bytes {
    const x2 = this.it.value;
    let x: Bytes;
    if (x2.kind === FileBytesKind.Vector) {
      const vector = x2.value;
      x = vector.bytes();
    } else {
      const mapping = x2.value;
      x = mapping.bytesAndFile()[0];
    }
    return x;
  }

  deref(): Bytes {
    const x2 = this.it.value;
    let x: Bytes;
    if (x2.kind === FileBytesKind.Vector) {
      const vector = x2.value;
      x = vector.bytes();
    } else {
      const mapping = x2.value;
      const all = mapping.pages!;
      x = all.subarray(0, mapping.length);
    }
    return x;
  }
}

export class MappedFileAsImageBytes extends ImageBytes {
  constructor(readonly it: Pinned<MappedFile>) {
    super();
  }

  moveDown(a: [usize, usize], b: usize): void {
    this.it.moveDown(a, b);
  }

  truncate(a: usize): void {
    this.it.truncate(a);
  }

  grow(a: usize): void {
    this.it.grow(a);
  }

  asVec(): Pinned<Buf> | null {
    return this.it.asVec();
  }

  derefMut(): Bytes {
    return this.it.bytesAndFile()[0];
  }

  deref(): Bytes {
    const self = this.it;
    const all = self.pages!;
    return all.subarray(0, self.length);
  }
}

function getValueOfPart(part: Part): Bytes {
  switch (part.kind) {
    case PartKind.Kept:
    case PartKind.OfMapping:
      return part.value;
  }
}

export function getValueOfTemplateBytes(templateBytes: TemplateBytes): Bytes {
  switch (templateBytes.kind) {
    case TemplateBytesKind.Kept:
      return templateBytes.value;
    default:
      unreachable();
  }
}

/**
 * Every page of `pages` stays mapped until `drop`. The kernel can give
 * an address that is unmapped, even briefly, to another thread, and `drop` would unmap that thread's memory.
 */
export class MappedFile implements Value {
  constructor(
    readonly pages: Bytes | null,
    readonly file: Inline<Pinned<File>>,
    public length: usize,
    /** `moveDown` moves pages of this size whole: a multiple of the system's. */
    readonly page: usize,
  ) {}

  [Symbol.dispose](this: Pinned<MappedFile>): void {
    "use inline";
    dropMappedFile(this);
  }

  /** The longest that `grow` can make it. */
  capacity(this: Pinned<MappedFile>): usize {
    return mmapSize(this.pages);
  }

  addresses(this: Pinned<MappedFile>): [usize, usize] {
    "use inline";
    return [addressOfBytes(this.pages), addressOfBytes(this.pages) + this.length];
  }

  bytesAndFile(this: Pinned<MappedFile>): [Bytes, Pinned<File>] {
    "use inline";
    return [this.pages!.subarray(0, this.length), this.file];
  }

  /** The first `size` bytes, which are read for the last time, and the others. */
  splitReadOnce(this: Pinned<MappedFile>, size: usize): [Pinned<ReadOnce>, Bytes] {
    const all = this.bytesAndFile()[0];
    const first = all.subarray(0, size);
    const others = all.subarray(size);
    const bytes: Part = { kind: PartKind.OfMapping, value: first };
    return [new ReadOnce(0, bytes), others];
  }

  mapZeroPages(this: Pinned<MappedFile>, start: usize, end: usize): void {
    "use inline";
    if (!(start < end && end <= nextMultipleOf(this.capacity(), 0x1000))) unreachable();
    const all = this.pages!;
  }

  moveDown(this: Pinned<MappedFile>, source: [usize, usize], target: usize): void {
    const page = this.page;
    const distance = source[0] - target;
    if (distance === 0 || source[0] >= source[1]) return;
    if (!(source[0] % page === 0) || !(target % page === 0)) {
      this.bytesAndFile()[0].copyWithin(target, source[0], source[1]);
      return;
    }
    // What follows `source` in its last page stays where it is.
    const length = Math.trunc(Math.max(source[1] - source[0], 0) / page) * page;
    this.movePagesDown(source[0], target, length);
    this.bytesAndFile()[0].copyWithin(target + length, source[0] + length, source[1]);
  }

  truncate(this: Pinned<MappedFile>, len: usize): void {
    this.length = Math.min(this.length, len);
  }

  grow(this: Pinned<MappedFile>, len: usize): void {
    const firstNewPage = nextMultipleOf(this.length, 0x1000);
    if (len > firstNewPage) this.mapZeroPages(firstNewPage, nextMultipleOf(len, 0x1000));
    const oldLength = this.length;
    this.length = len;
    const all = this.bytesAndFile()[0];
    const to = Math.min(firstNewPage, len);
    all.fill(0, oldLength, to);
  }

  asVec(this: Pinned<MappedFile>): Pinned<Buf> | null {
    return null;
  }

  /** `source`, `target` and `length` are multiples of the size of a page. */
  movePagesDown(this: Pinned<MappedFile>, source: usize, target: usize, length: usize): void {
    if (length === 0) return;
    const distance = source - target;
    // What has been copied is let go of, so that only the copy stays in memory.
    let copied: usize = 0;
    while (copied < length) {
      const size = Math.min(Math.min(distance, MOST_BYTES_AT_ONCE), length - copied);
      this.mapZeroPages(target + copied, target + copied + size);
      const all = this.pages!;
      const by = source + copied;
      const ptr = this.pages!;
      const by2 = target + copied;
      ptr.set(all.subarray(by, by + size), by2);
      this.mapZeroPages(source + copied, source + copied + size);
      copied += size;
    }
  }
}

/**
 * A part of the bytes of a file that is read for the last time. Nothing else refers to it.
 * Where it is a part of a mapping, its whole pages leave this process when it is dropped, and the mapping no longer holds their bytes.
 */
export class ReadOnce implements Value {
  constructor(
    public offset: usize,
    public bytes: Part,
  ) {}

  moved(): ReadOnce {
    return new ReadOnce(this.offset, this.bytes);
  }

  /** Bytes at the start of a file that stay as they are. */
  static kept(bytes: Bytes): Pinned<ReadOnce> {
    return new ReadOnce(0, { kind: PartKind.Kept, value: bytes });
  }

  /** One part of `size` bytes after the other. The last one may be shorter. */
  blocks(this: Pinned<ReadOnce>, size: usize): Pinned<Blocks> {
    "use inline";
    if (size <= 0) unreachable();
    return new Blocks(this.moved(), size);
  }

  /** Takes the first `size` bytes away. */
  takeFirst(this: Pinned<ReadOnce>, size: usize): Pinned<ReadOnce> {
    const offset = this.offset;
    this.offset += size;
    const x = this.bytes;
    let bytes: Part;
    if (x.kind === PartKind.Kept) {
      const all = getValueOfPart(this.bytes);
      const first = all.subarray(0, size);
      const others = all.subarray(size);
      this.bytes = { kind: PartKind.Kept, value: others } as Part;
      bytes = { kind: PartKind.Kept, value: first };
    } else {
      const old = getValueOfPart(this.bytes);
      this.bytes = { kind: PartKind.OfMapping, value: NOTHING } as Part;
      const first = old.subarray(0, size);
      const others = old.subarray(size);
      this.bytes = { kind: PartKind.OfMapping, value: others } as Part;
      bytes = { kind: PartKind.OfMapping, value: first };
    }
    return new ReadOnce(offset, bytes);
  }
}

export const enum PartKind {
  Kept,
  OfMapping,
}
export type Part = { readonly kind: PartKind.Kept; readonly value: Bytes } | { readonly kind: PartKind.OfMapping; readonly value: Bytes };

/** The bytes that a file is made from, which nothing else refers to. */
export const enum TemplateBytesKind {
  Kept,
  /** Whoever reads them is the last to do so. */
  ReadOnce,
}
export type TemplateBytes =
  | { readonly kind: TemplateBytesKind.Kept; readonly value: Bytes }
  | { readonly kind: TemplateBytesKind.ReadOnce; readonly value: Pinned<MappedFile> };

export function templateBytesReadOnce(self: TemplateBytes): Pinned<ReadOnce> {
  if (self.kind === TemplateBytesKind.Kept) {
    const bytes = self.value;
    return ReadOnce.kept(bytes);
  }
  const mapping = self.value;
  const all = mapping.pages!;
  return mapping.splitReadOnce(mapping.length)[0];
}

export class Blocks implements Value {
  constructor(
    readonly others: Inline<Pinned<ReadOnce>>,
    readonly size: usize,
  ) {}

  next(this: Pinned<Blocks>): Pinned<ReadOnce> | null {
    const size2 = this.size;
    const x = this.others.bytes;
    const bytes = x.kind === PartKind.Kept ? x.value : x.value;
    const size = Math.min(size2, bytes.length);
    return size > 0 ? this.others.takeFirst(size) : null;
  }
}

const MOST_BYTES_AT_ONCE: usize = 4 << 20;

/** The bytes of a file that is made from a template: a vector, or a private mapping of the template with room behind it. */
export const enum FileBytesKind {
  Vector,
  Mapping,
}
export type FileBytes =
  | { readonly kind: FileBytesKind.Vector; readonly value: Pinned<Buf> }
  | { readonly kind: FileBytesKind.Mapping; readonly value: Pinned<MappedFile> };

/** The bytes that are added are zero. */
export function fileBytesResize(self: Ref<FileBytes>, len: usize): void {
  const x = self.value;
  let bytes: Bytes;
  if (x.kind === FileBytesKind.Vector) {
    bytes = x.value.bytes();
  } else {
    const mapping = x.value;
    bytes = mapping.pages!.subarray(0, mapping.length);
  }
  if (len <= bytes.length) {
    fileBytesTruncate(self, len);
    return;
  }
  const x2 = self.value;
  if (x2.kind === FileBytesKind.Mapping) {
    const mapping = x2.value;
    if (len > mapping.capacity()) {
      const vector = pinned(new Buf(len));
      vector.add(mapping.pages!.subarray(0, mapping.length));
      const next: FileBytes = { kind: FileBytesKind.Vector, value: vector };
      dropFileBytes(self.value);
      self.value = next;
    }
  }
  fileBytesGrow(self, len);
}

export function fileBytesExtendFromSlice(self: Ref<FileBytes>, bytes: Bytes): void {
  const x = self.value;
  let bytes2: Bytes;
  if (x.kind === FileBytesKind.Vector) {
    bytes2 = x.value.bytes();
  } else {
    const mapping = x.value;
    bytes2 = mapping.pages!.subarray(0, mapping.length);
  }
  const start = bytes2.length;
  fileBytesResize(self, start + bytes.length);
  const x2 = self.value;
  const bytes3 = x2.kind === FileBytesKind.Vector ? x2.value.bytes() : x2.value.bytesAndFile()[0];
  bytes3.set(bytes, start);
}

/** The first `size` bytes, which are read for the last time, and the others. */
export function fileBytesSplitReadOnce(self: Ref<FileBytes>, size: usize): [Pinned<ReadOnce>, Bytes] {
  const x = self.value;
  if (x.kind === FileBytesKind.Vector) {
    const vector = x.value;
    const first = vector.room.subarray(0, size);
    const others = vector.room.subarray(size, vector.length);
    return [ReadOnce.kept(first), others];
  }
  return x.value.splitReadOnce(size);
}

export function fileBytesDefault(): FileBytes {
  return { kind: FileBytesKind.Vector, value: new Buf() };
}

function fileBytesMoveDown(self: Ref<FileBytes>, source: [usize, usize], target: usize): void {
  fileBytesAsImageBytes(self).moveDown(source, target);
}

function fileBytesTruncate(self: Ref<FileBytes>, len: usize): void {
  fileBytesAsImageBytes(self).truncate(len);
}

function fileBytesGrow(self: Ref<FileBytes>, len: usize): void {
  fileBytesAsImageBytes(self).grow(len);
}

function fileBytesAsVec(self: Ref<FileBytes>): Pinned<Buf> | null {
  return fileBytesAsImageBytes(self).asVec();
}

function fileBytesAsImageBytes(self: Ref<FileBytes>): ImageBytes {
  const x = self.value;
  const imageBytes = x.kind === FileBytesKind.Vector ? new VecU8AsImageBytes(x.value) : new MappedFileAsImageBytes(x.value);
  return imageBytes;
}

export class ThrownMappedFileReadOnce {
  constructor(readonly error: Pinned<ReadOnce>) {}
}
