"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, kept } from "../../rust/bytes.ts";
import { usizeOf } from "../../rust/integers.ts";
import { Ptr } from "../../rust/pointers.ts";
import { letters, u64 } from "dough";
import { take } from "../bun-core/global.ts";
import { immutableEndsWith, immutableStartsWith } from "../bun-core/string/immutable.ts";
import { CoreString, type Utf8Bytes, Utf8BytesKind } from "../bun-core/string/index.ts";
import { dropWebcoreTypesBlob } from "../common/members.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { type MimeType, NONE, OTHER, byNameStatic, internedName } from "../http-types/mime-type.ts";
import { WrapperGuard } from "./index.ts";
import { globalRefFrom } from "./jsglobal-object.ts";
import { type PathLike, type PathOrFileDescriptor, PathOrFileDescriptorKind, pathLikeSlice } from "./node-path.ts";
import { CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import type { JSValue } from "../model/jsc/js-value.ts";
import { Bun__Bindgen__Blob__fromJS } from "../model/jsc/webcore-types.ts";
import {
  type BackRef2,
  RefPtr,
  destructor_WebcoreTypesStoreStore,
  jsCellClone,
  newJsCell,
  newJsCell3,
  refPtrDrop_WebcoreTypesStoreStore,
  threadSafeRefCountDeref,
  threadSafeRefCountInit,
  threadSafeRefCountRef,
} from "../ptr/index.ts";
import { DecrementResult, type RawRefCount, rawRefCountDecrement, rawRefCountInit } from "../ptr/raw-ref-count.ts";
import type { File as SysFileFile } from "../sys/file.ts";
import { URL } from "../url/index.ts";

class ToRefCountOfBlob extends Ptr<u32> {
  constructor(private readonly it: Blob) {
    super();
  }

  get(): u32 {
    return this.it.refCount;
  }

  set(x: u32): void {
    this.it.refCount = x;
  }
}

/** What is known about a body's bytes. It moves with them through every form a body takes. */
export type BodyFacts = u8;

/** Maximum blob size (52 bits). */
export const MAX_SIZE: u64 = 0xfffffffffffffn; // (1n << 52) - 1n

/**
 * A Blob's `type` string with ownership encoded in the variant, so assigning
 * a new value drops the old one and a static pointer can never be freed.
 * `Owned` is `Arc` so `clone()` just bumps a refcount.
 */
export const enum BlobContentTypeKind {
  Static,
  Owned,
  /** Script named a type that Bun sends with a charset: `type` is `given`, a `Content-Type` header is `header`. */
  Named,
}
export type BlobContentType =
  | { readonly kind: BlobContentTypeKind.Static; readonly value: Bytes }
  | { readonly kind: BlobContentTypeKind.Owned; readonly value: Bytes }
  | { readonly kind: BlobContentTypeKind.Named; readonly given: Bytes; readonly header: Bytes };

function blobContentTypeDefault(): BlobContentType {
  return { kind: BlobContentTypeKind.Static, value: NOTHING };
}

function blobContentTypeAsSlice(self: BlobContentType): Bytes {
  "use inline";
  switch (self.kind) {
    case BlobContentTypeKind.Static:
      return self.value;
    case BlobContentTypeKind.Owned:
      return self.value;
    case BlobContentTypeKind.Named:
      return self.header;
  }
}

/** What the `type` attribute answers. */
function blobContentTypeGiven(self: BlobContentType): Bytes {
  "use inline";
  if (self.kind === BlobContentTypeKind.Named) return self.given;
  return blobContentTypeAsSlice(self);
}

/** Borrow a `MimeType`'s value: `'static` stays static, `Owned` is copied. */
export function blobContentTypeFromMime(mime: MimeType): BlobContentType {
  "use inline";
  const x = mime.value;
  if (x.kind === CowKind.Borrowed) return { kind: BlobContentTypeKind.Static, value: x.value };
  return { kind: BlobContentTypeKind.Owned, value: kept(x.value.bytes()) };
}

/** The `type` of the Blob that a clone is made from. Not every Blob's is lowercase. */
export function blobContentTypeFromClone(given: Bytes): BlobContentType {
  const blobContentType2 = blobContentTypeFromKnownName(given);
  return blobContentType2 !== null && isSame(blobContentTypeGiven(blobContentType2), given)
    ? blobContentType2
    : { kind: BlobContentTypeKind.Owned, value: kept(given) };
}

function blobContentTypeFromKnownName(slice: Bytes): BlobContentType | null {
  const given = internedName(slice);
  if (given === null) return null;
  const nameStatic = byNameStatic(given);
  const cow = nameStatic !== null ? nameStatic.value : null;
  if (cow !== null && cow.kind === CowKind.Borrowed) {
    const header = cow.value;
    if (!isSame(header, given)) return { kind: BlobContentTypeKind.Named, given, header };
  }
  return { kind: BlobContentTypeKind.Static, value: given };
}

/**
 * What a JS `Blob` wraps (`src/runtime/webcore/Blob.bind.ts`).
 *
 * Every JS-facing host-fn takes `&Blob` (not `&mut Blob`)
 * so re-entrant JS calls cannot stack two `&mut` to the same instance. Fields
 * mutated by host-fns are therefore wrapped in `Cell` (Copy scalars) or
 * `JsCell` (the non-Copy `store`). `Cell<T>` and `JsCell<T>` are both
 * `#[repr(transparent)]`, so `#[repr(C)]` field layout is unchanged.
 */
export class Blob {
  constructor(
    public size: u64,
    public offset: u64,
    public store: Pinned<RefPtr<Pinned<Store>>> | null,
    public contentType: BlobContentType,
    public contentTypeWasSet: boolean,
    /** Was it created via the `File` constructor? */
    public isJsdomFile: boolean,
    /** Set while these are, or were, the bytes of a Request or Response body. */
    public bodyFacts: u8,
    /**
     * Zero for a by-value `Blob`. On a heap one, the JS wrapper, `BlobRefPtr`s and `ExternalShared`s each hold a ref.
     *
     * Public so `bun_runtime` can construct `Blob { ref_count: …, .. }`
     * literals.
     */
    public refCount: RawRefCount,
    public globalThis: BackRef2 | null,
    public lastModified: number,
    /** Only used by `<input type="file">` / `File` (issue #10178). */
    public name: CoreString,
  ) {}

  become(other: Blob): void {
    this.size = other.size;
    this.offset = other.offset;
    this.store = other.store;
    this.contentType = other.contentType;
    this.contentTypeWasSet = other.contentTypeWasSet;
    this.isJsdomFile = other.isJsdomFile;
    this.bodyFacts = other.bodyFacts;
    this.refCount = other.refCount;
    this.globalThis = other.globalThis;
    this.lastModified = other.lastModified;
    this.name.become(other.name);
  }

  [Symbol.dispose](this: Blob): void {
    "use inline";
    dropWebcoreTypesBlob(this);
  }

  static default(): Blob {
    return new Blob(
      /* size */ 0n,
      /* offset */ 0n,
      newJsCell3(null, refPtrDrop_WebcoreTypesStoreStore),
      newJsCell<BlobContentType>(blobContentTypeDefault()),
      /* contentTypeWasSet */ false,
      /* isJsdomFile */ false,
      /* bodyFacts */ 0,
      rawRefCountInit(0),
      /* globalThis */ null,
      /* lastModified */ 0,
      /* name */ newJsCell<CoreString>(CoreString.DEAD()),
    );
  }

  static fromJs(value: JSValue): WrapperGuard<Blob> | null {
    const blob2 = Bun__Bindgen__Blob__fromJS(value);
    const blob = blob2 === null ? null : (blob2 as Blob | null);
    // C++ `mayHoldBlob` (blob.h) answers for a cell of any other type without this call.
    return WrapperGuard.new<Blob>(value, blob);
  }

  /** Heap-promote. */
  static new(blob: Blob): Pinned<RefPtr<Blob>> {
    "use inline";
    let blobLives = true;
    try {
      blob.refCount = rawRefCountInit(1);
      blobLives = false;
      return RefPtr.newBlob(blob);
    } finally {
      if (blobLives) dropWebcoreTypesBlob(blob);
    }
  }

  contentTypeSlice(): Bytes {
    "use inline";
    return blobContentTypeAsSlice(this.contentType);
  }

  /** Borrowed accessor for the `JsCell`-wrapped store. */
  getStore(): Pinned<RefPtr<Pinned<Store>>> | null {
    return this.store;
  }

  setGlobalThis(): void {
    this.globalThis = globalRefFrom();
  }

  static initWithStore(store: Pinned<RefPtr<Pinned<Store>>>): Blob {
    let storeLives = true;
    try {
      const size = store.value.size();
      const data = store.value.data;
      const contentType = data.kind === DataKind.File ? blobContentTypeFromMime(data.value.mimeType) : blobContentTypeDefault();
      const blob = Blob.default();
      let blobLives = true;
      try {
        blob.size = size;
        storeLives = false;
        const old = blob.store;
        blob.store = store;
        if (old !== null) old.drop(Store);
        blob.contentType = contentType;
        blob.setGlobalThis();
        blobLives = false;
        return blob;
      } finally {
        if (blobLives) dropWebcoreTypesBlob(blob);
      }
    } finally {
      if (storeLives) store.drop(Store);
    }
  }

  /** Takes ownership of `bytes`. */
  static init(bytes: Pinned<Buf>): Blob {
    const size = u64(bytes.length);
    const store = bytes.length !== 0 ? Store.init(bytes) : null;
    let storeLives = true;
    try {
      const blob = Blob.default();
      let blobLives = true;
      try {
        blob.size = size;
        storeLives = false;
        const old = blob.store;
        blob.store = store;
        if (old !== null) old.drop(Store);
        blob.setGlobalThis();
        blobLives = false;
        return blob;
      } finally {
        if (blobLives) dropWebcoreTypesBlob(blob);
      }
    } finally {
      if (storeLives) {
        if (store !== null) store.drop(Store);
      }
    }
  }

  static initEmpty(): Blob {
    "use inline";
    const blob = Blob.default();
    let blobLives = true;
    try {
      blob.setGlobalThis();
      blobLives = false;
      return blob;
    } finally {
      if (blobLives) dropWebcoreTypesBlob(blob);
    }
  }

  /**
   * Borrowed view of the in-memory
   * bytes (`offset..offset+size` of the backing store). Empty for
   * file-/S3-backed or zero-length blobs.
   */
  sharedView(): Bytes {
    const store = this.getStore();
    if (store === null) return NOTHING;
    if (this.size === 0n) return NOTHING;
    let slice = store.value.sharedView();
    if (slice.length === 0) return NOTHING;
    const off = Math.min(usizeOf(this.offset), slice.length);
    slice = slice.subarray(off);
    return slice.subarray(0, Math.min(slice.length, usizeOf(this.size)));
  }

  /** New view onto the same store, +1 ref. */
  dupe(): Blob {
    // setNotHeapAllocated
    const store = this.store;
    return new Blob(
      this.size,
      this.offset,
      newJsCell3(store !== null ? store.clone_2(Store.rcAssertValid, Store.rcRef) : null, refPtrDrop_WebcoreTypesStoreStore),
      newJsCell<BlobContentType>(this.contentType),
      this.contentTypeWasSet,
      this.isJsdomFile,
      this.bodyFacts,
      rawRefCountInit(0),
      this.globalThis,
      this.lastModified,
      jsCellClone(this.name),
    );
  }

  /** Returns true if the type isn't empty and the user set it or the store is file/S3-backed (whose mime is sniffed). */
  hasContentTypeFromUser(): boolean {
    if (this.contentTypeSlice().length === 0) return false;
    if (this.contentTypeWasSet) return true;
    const s = this.getStore();
    let x: boolean | null;
    if (s !== null) {
      const data = s.value.data;
      x = data.kind === DataKind.File || data.kind === DataKind.S3;
    } else {
      x = null;
    }
    return x ?? false;
  }

  /**
   * `Blob.contentTypeOrMimeType()` — explicit `contentType` if set, else
   * the store-derived mime (file extension / S3 metadata), else `null`.
   */
  contentTypeOrMimeType(): Bytes | null {
    const ct = this.contentTypeSlice();
    if (ct.length !== 0) return ct;
    const store = this.getStore();
    if (store === null) return null;
    const data = store.value.data;
    switch (data.kind) {
      case DataKind.File: {
        const file = data.value;
        return cowDeref_U8s(file.mimeType.value);
      }
      case DataKind.S3:
        return cowDeref_U8s(data.value.mimeType.value);
      case DataKind.Bytes:
        return null;
    }
  }

  /** `Blob.isS3()` — backed by an S3 `Store.S3`. */
  isS3(): boolean {
    "use inline";
    const store = this.store;
    if (store !== null) {
      if (store.value.data.kind === DataKind.S3) return true;
    }
    return false;
  }

  /**
   * `Blob.needsToReadFile()` — backed by a filesystem `Store.File` (a
   * `Bun.file()`), so the bytes must be fetched off-disk before any
   * in-memory consumer can see them.
   */
  needsToReadFile(): boolean {
    "use inline";
    const store = this.store;
    if (store !== null) {
      if (store.value.data.kind === DataKind.File) return true;
    }
    return false;
  }

  /**
   * A usable filename: a non-empty `name`, else `storePath`. (`file.name`
   * itself may be `""`; that is not a filename.)
   *
   * [`storePath`]: Self::store_path
   */
  getFileName(): Utf8Bytes | null {
    const name = this.name;
    if (!name.isEmpty()) return name.toUtf8();
    const storePath = this.storePath();
    return storePath !== null ? { kind: Utf8BytesKind.Borrowed, value: storePath } : null;
  }

  /**
   * `Bytes.storedName`, the file path, or the S3 key, ignoring `name`.
   * `null` for fd-backed or unnamed stores.
   */
  storePath(): Bytes | null {
    const store = this.store;
    if (store === null) return null;
    const data = store.value.data;
    switch (data.kind) {
      case DataKind.Bytes: {
        const bytes = data.value;
        const n = bytes.storedName;
        if (n.length === 0) return null;
        return n;
      }
      case DataKind.File: {
        const file = data.value;
        const pathlike = file.pathlike;
        if (pathlike.kind === PathOrFileDescriptorKind.Path) {
          const path = pathlike.value;
          return pathLikeSlice(path);
        }
        return null;
      }
      case DataKind.S3:
        // Use `s3.path()` (URL-normalized), NOT `s3.pathlike.slice()`.
        return data.value.path();
    }
  }

  static rcDeref(this_: Blob | null): void {
    Blob__deref(this_);
  }
}

/** They are a JS string's, which `Bun.serve` sends as `text/plain;charset=utf-8`. */
export const BODY_FACTS_STRING: BodyFacts = 1 << 0;

/**
 * Release half of the refcount protocol behind `BlobImplRefDerefTraits`
 * (`src/jsc/bindings/blob.h`), `ExternalShared` and the JS
 * wrapper's ref (`AnyRefCounted`).
 */
function Blob__deref(this_: Blob | null): void {
  if (rawRefCountDecrement(new ToRefCountOfBlob(this_!)) === DecrementResult.ShouldDestroy) dropWebcoreTypesBlob(take<Blob>(this_));
}

/**
 * Intrusively-refcounted; always
 * heap-allocated.
 */
export class Store implements Value {
  readonly refCountAt: Inline<Lasting<u32[]>, 1>;

  get refCount(): u32 {
    return this.refCountAt[0];
  }

  set refCount(x: u32) {
    this.refCountAt[0] = x;
  }

  constructor(
    readonly data: Data,
    readonly mimeType: MimeType,
    refCount: u32,
  ) {
    this.refCountAt = [refCount];
  }

  static getRefCount(self: Pinned<Store> | null): Lasting<u32[]> | null {
    return self!.refCountAt;
  }

  static rcAssertValid(this_: Pinned<Store> | null): void {
    "use inline";
  }

  static rcDeref(this_: Pinned<Store> | null): void {
    "use inline";
    threadSafeRefCountDeref(this_, Store, destructor_WebcoreTypesStoreStore);
  }

  static rcRef(this_: Pinned<Store> | null): void {
    threadSafeRefCountRef(this_, Store);
  }

  static new(data: Data, mimeType: MimeType): Pinned<Store> {
    "use inline";
    return new Store(data, mimeType, threadSafeRefCountInit());
  }

  /**
   * Takes ownership of
   * `bytes`. Returns a +1-ref heap `Store`.
   */
  static init(bytes: Pinned<Buf>): Pinned<RefPtr<Pinned<Store>>> {
    return RefPtr.newStore(Store.new({ kind: DataKind.Bytes, value: StoreBytes.init(bytes) }, NONE()));
  }

  size(this: Pinned<Store>): u64 {
    "use inline";
    const data = this.data;
    if (data.kind === DataKind.Bytes) return data.value.len();
    return MAX_SIZE;
  }

  sharedView(this: Pinned<Store>): Bytes {
    "use inline";
    const data = this.data;
    if (data.kind === DataKind.Bytes) return data.value.slice();
    return OF_TEXT_TABLE;
  }
}

/** Backing data for a `Store`. */
export const enum DataKind {
  Bytes,
  File,
  S3,
}
export type Data =
  | { readonly kind: DataKind.Bytes; readonly value: StoreBytes }
  | { readonly kind: DataKind.File; readonly value: Pinned<File> }
  | { readonly kind: DataKind.S3; readonly value: Pinned<S3> };

export class StoreBytes implements Value {
  constructor(
    readonly storage: Storage,
    /** What `Storage.Mapped` maps, if it can be mapped again for a copy-on-write clone. */
    readonly memfd: Pinned<SysFileFile> | null,
    /** Used by standalone module graph and the `File` constructor. */
    readonly storedName: Bytes,
  ) {}

  static new(storage: Storage): StoreBytes {
    return new StoreBytes(storage, null, NOTHING);
  }

  static init(bytes: Pinned<Buf>): StoreBytes {
    return StoreBytes.new({ kind: StorageKind.Heap, value: bytes });
  }

  static initStatic(bytes: Bytes): StoreBytes {
    return StoreBytes.new({ kind: StorageKind.Static, value: bytes });
  }

  len(): u64 {
    return u64(this.slice().length);
  }

  slice(): Bytes {
    const storage = this.storage;
    switch (storage.kind) {
      case StorageKind.Heap:
        return storage.value.bytes();
      case StorageKind.Static:
        return storage.value;
      case StorageKind.Mapped: {
        const mapping = storage.value;
        return mapping!;
      }
    }
  }
}

const enum StorageKind {
  Heap,
  Static,
  Mapped,
}
type Storage =
  | { readonly kind: StorageKind.Heap; readonly value: Pinned<Buf> }
  | { readonly kind: StorageKind.Static; readonly value: Bytes }
  | { readonly kind: StorageKind.Mapped; readonly value: Bytes | null };

/** A blob store referencing a file on disk. */
export class File implements Value {
  unused: u8 = 0;

  constructor(
    /** Never written again. Pool jobs read it, `mode` and `seekable`, and write `lastModified`, without a lock. */
    readonly pathlike: PathOrFileDescriptor,
    readonly mimeType: MimeType,
  ) {}

  static init(pathlike: PathOrFileDescriptor, mimeType: MimeType | null): Pinned<File> {
    "use inline";
    return new File(pathlike, mimeType ?? OTHER());
  }
}

/**
 * An S3 blob store. Data-only at this tier;
 * I/O methods (`unlink`/`stat`/`listObjects`/`getCredentialsWithOptions`)
 * live in `bun_runtime` because they reach the HTTP client / event loop.
 */
export class S3 implements Value {
  unused: u8 = 0;

  owner: unknown = null;

  constructor(
    readonly pathlike: PathLike,
    readonly mimeType: MimeType,
  ) {}

  path(this: Pinned<S3>): Bytes {
    let pathName = URL.parse(pathLikeSlice(this.pathlike)).s3Path();
    // normalize start and ending
    if (immutableEndsWith(pathName, letters("/"))) pathName = pathName.subarray(0);
    else if (immutableEndsWith(pathName, letters("\\"))) pathName = pathName.subarray(0, pathName.length - 1);
    if (immutableStartsWith(pathName, letters("/")) || immutableStartsWith(pathName, letters("\\"))) pathName = pathName.subarray(1);
    return pathName;
  }
}
