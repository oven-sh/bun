"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../../rust/core.ts";
import { absent } from "../../../rust/system.ts";
import { pinned } from "../../../rust/vec.ts";
import { letters, u64 } from "dough";
import { dropBlobAny, dropMkdir } from "../../ahead.ts";
import { Loader } from "../../ast/loader.ts";
import type { ExternalShared } from "../../bun-core/external-shared.ts";
import { utf8BytesSlice } from "../../bun-core/string/index.ts";
import { wtfStringImplStructUtf8ByteLength, wtfStringImplStructUtf8Slice } from "../../bun-core/string/wtf.ts";
import { loaderFromMimeType } from "../../bundler/options.ts";
import { dropWebcoreTypesBlob } from "../../common/members.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { MimeType } from "../../http-types/mime-type.ts";
import { pathLikeBorrowed } from "../../jsc/node-path.ts";
import type { SystemError } from "../../jsc/system-error.ts";
import type { VirtualMachine } from "../../jsc/virtual-machine.ts";
import { BODY_FACTS_STRING, Blob, type BodyFacts } from "../../jsc/webcore-types.ts";
import type { WTFStringImplStruct } from "../../model/alloc.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { Path, dirname as pathsDirname } from "../../paths/index.ts";
import { pathLoader } from "../../resolver/index.ts";
import { MKDIR_DEFAULT_MODE, Mkdir, NodeFS } from "../node/node-fs.ts";
import { SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { TAG_mkdir } from "../../sys/index.ts";

/** Result delivered to `ReadBytesHandler::onReadBytes`. */
export const enum ReadBytesResultKind {
  /** global-allocator-owned by the callback. */
  Ok,
  Err,
}
export type ReadBytesResult =
  | { readonly kind: ReadBytesResultKind.Ok; readonly value: Pinned<Buf> }
  | { readonly kind: ReadBytesResultKind.Err; readonly value: Pinned<SystemError> };

function blobGetMimeTypeOrContentType(self: Blob): MimeType | null {
  if (self.contentTypeWasSet) return MimeType.init(self.contentTypeSlice());
  const store = self.getStore();
  return store !== null ? store.value.mimeType.clone() : null;
}

export function blobGetLoader(self: Blob, jscVm: VirtualMachine): Loader | null {
  const filename = self.getFileName();
  if (filename !== null) {
    const currentPath = pinned(Path.init(utf8BytesSlice(filename)));
    return pathLoader(currentPath, jscVm.transpiler.options.loaders) ?? Loader.Tsx;
  }
  const mimeType = blobGetMimeTypeOrContentType(self);
  if (mimeType !== null) return loaderFromMimeType(mimeType);
  // Be maximally permissive.
  return Loader.Tsx;
}

export function blobInMemoryView(self: Blob): Bytes | null {
  if (self.needsToReadFile() || self.isS3()) return null;
  return self.sharedView();
}

/** Create the parent directories of `path`. */
function mkdirpParent(path: Bytes): void {
  "use noinline";
  const dirname = pathsDirname(path);
  if (dirname === null) throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ENOENT, TAG_mkdir));
  mkdirp(dirname);
}

function mkdirp(directory: Bytes): void {
  const room = NodeFS.default();
  const made = new Mkdir(pathLikeBorrowed(directory), MKDIR_DEFAULT_MODE, true);
  try {
    room.mkdirRecursive(made);
    return;
  } finally {
    dropMkdir(made);
  }
}

/** Runs `create` again if the parents of `path` were missing and could be made, which clears `mkdirp`. */
export function creatingParents<T extends { drop(): void }>(mkdirp: Ref<boolean>, path: Bytes, create: () => T): T {
  const result = caught(() => create(), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) {
    const err = result.error;
    if (mkdirp.value && err.getErrno() === SystemErrno.ENOENT) {
      const result = failureOf(() => mkdirpParent(path), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        mkdirp.value = false;
        return create();
      }
    }
  }
  if (result instanceof ThrownSysErrorError) throw result;
  return result;
}

export class WriteFileOptions implements Value {
  constructor(
    readonly mkdirpIfNotExists: boolean | null,
    readonly extraOptions: JSValue | null,
    readonly mode: u32 | null,
  ) {}
}

export const enum AnyKind {
  Blob,
  InternalBlob,
  WTFStringImpl,
}
export type BlobAny =
  | { readonly kind: AnyKind.Blob; readonly value: Blob }
  | { readonly kind: AnyKind.InternalBlob; readonly value: Pinned<Internal> }
  | { readonly kind: AnyKind.WTFStringImpl; readonly value: ExternalShared<Pinned<WTFStringImplStruct>> };

/**
 * Unwrap the `InternalBlob` payload. Panics on any other variant — callers
 * (e.g. DevServer asset bundling) only invoke this on values they
 * constructed via `from_owned_slice`.
 */
export function anyInternalBlob(self: BlobAny): Pinned<Internal> {
  "use inline";
  if (self.kind === AnyKind.InternalBlob) return self.value;
  unreachable();
}

export function anyFromOwnedSlice(bytes: Pinned<Buf>): BlobAny {
  return { kind: AnyKind.InternalBlob, value: Internal.from(bytes) };
}

export function anyFastSize(self: BlobAny): u64 {
  "use inline";
  switch (self.kind) {
    case AnyKind.Blob:
      return self.value.size;
    case AnyKind.WTFStringImpl:
      return u64(self.value.ptr.byteLength());
    case AnyKind.InternalBlob:
      return u64(anySlice(self).length);
  }
}

export function anySize(self: BlobAny): u64 {
  "use inline";
  if (self.kind === AnyKind.Blob) return self.value.size;
  if (self.kind === AnyKind.WTFStringImpl) return u64(wtfStringImplStructUtf8ByteLength(self.value.ptr));
  return u64(anySlice(self).length);
}

export function anyHasContentTypeFromUser(self: BlobAny): boolean {
  "use inline";
  if (self.kind === AnyKind.Blob) return self.value.hasContentTypeFromUser();
  return false;
}

export function anyToBlob(self: Ref<BlobAny>): Blob {
  if (anySize(self.value) === 0n) return Blob.initEmpty();
  const x = self.value;
  if (x.kind === AnyKind.Blob) return x.value.dupe();
  // `Blob.create(.., true)` copied the bytes, so release the string.
  if (self.value.kind === AnyKind.WTFStringImpl) absent("bun_runtime::webcore::blob::create");
  const x2 = self.value as BlobAny;
  if (x2.kind !== AnyKind.InternalBlob) unreachable();
  const blob = x2.value.toBlob();
  let blobLives = true;
  try {
    const next: BlobAny = { kind: AnyKind.Blob, value: Blob.default() };
    dropBlobAny(self.value);
    self.value = next;
    blobLives = false;
    return blob;
  } finally {
    if (blobLives) dropWebcoreTypesBlob(blob);
  }
}

export function anyContentType(self: BlobAny): Bytes {
  switch (self.kind) {
    case AnyKind.Blob:
      return self.value.contentTypeSlice();
    case AnyKind.WTFStringImpl:
      // MimeType::TEXT is `const` — see Internal::content_type.
      return letters("text/plain;charset=utf-8");
    case AnyKind.InternalBlob:
      return self.value.contentType();
  }
}

export function anySlice(self: BlobAny): Bytes {
  switch (self.kind) {
    case AnyKind.Blob:
      return self.value.sharedView();
    case AnyKind.WTFStringImpl:
      return wtfStringImplStructUtf8Slice(self.value.ptr);
    case AnyKind.InternalBlob:
      return self.value.sliceConst();
  }
}

/** A single-use Blob backed by an allocation of memory. */
class Internal implements Value {
  constructor(
    readonly bytes: Inline<Pinned<Buf>>,
    readonly facts: BodyFacts,
  ) {}

  static from(bytes: Pinned<Buf>): Pinned<Internal> {
    return new Internal(bytes.moved(), 0);
  }

  /** Moves the bytes into a `Blob`, which can be shared. */
  toBlob(this: Pinned<Internal>): Blob {
    "use inline";
    const blob = Blob.init(this.toOwnedSlice());
    blob.bodyFacts = this.facts;
    return blob;
  }

  sliceConst(this: Pinned<Internal>): Bytes {
    return this.bytes.bytes();
  }

  toOwnedSlice(this: Pinned<Internal>): Buf {
    if (this.bytes.length === 0 && this.bytes.room.length > 0) {
      this.bytes.become(new Buf());
      return new Buf();
    }
    return this.bytes.taken().moved();
  }

  contentType(this: Pinned<Internal>): Bytes {
    "use inline";
    // MimeType::{TEXT,OTHER} are `const` (not `static`), so
    // borrowing `.value` would borrow a temporary. Inline the literals
    // (matches `MimeType.initComptime` values).
    // MimeType::TEXT
    if ((this.facts & BODY_FACTS_STRING) === BODY_FACTS_STRING) return letters("text/plain;charset=utf-8");
    // MimeType::OTHER
    return letters("application/octet-stream");
  }
}
