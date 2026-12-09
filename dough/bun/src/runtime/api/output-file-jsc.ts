"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { u64 } from "dough";
import { loaderToMimeType } from "../../bundler/options.ts";
import { type OutputFile, type OutputFileValue, ValueKind } from "../../bundler/output-file.ts";
import type { MimeType } from "../../http-types/mime-type.ts";
import { PathOrFileDescriptorKind, pathLikeOwned } from "../../jsc/node-path.ts";
import { Blob, type BlobContentType, type Data, DataKind, Store, StoreBytes, blobContentTypeFromMime } from "../../jsc/webcore-types.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { RefPtr, newJsCell, newJsCell3, refPtrDrop_WebcoreTypesStoreStore } from "../../ptr/index.ts";
import { storeInitFile } from "../webcore/blob/store.ts";

function initBlobWithMime(bytes: Bytes, mime: MimeType): Blob {
  const size = u64(bytes.length);
  const contentType = newJsCell<BlobContentType>(blobContentTypeFromMime(mime));
  let refPtr: Pinned<RefPtr<Pinned<Store>>> | null;
  if (bytes.length !== 0) {
    const data: Data = { kind: DataKind.Bytes, value: StoreBytes.init(Buf.of(bytes)) };
    refPtr = RefPtr.newStore(Store.new(data, mime));
  } else {
    refPtr = null;
  }
  const base = Blob.initEmpty();
  const store = newJsCell3(refPtr, refPtrDrop_WebcoreTypesStoreStore);
  return new Blob(
    size,
    base.offset,
    store,
    contentType,
    base.contentTypeWasSet,
    base.isJsdomFile,
    base.bodyFacts,
    base.refCount,
    base.globalThis,
    base.lastModified,
    base.name,
  );
}

export function outputFileToBlob(self: Pinned<OutputFile>): Blob {
  if (self.value.kind === ValueKind.Noop) unreachable();
  const value = self.value;
  self.value = { kind: ValueKind.Buffer, bytes: NOTHING } as OutputFileValue;
  const mime = loaderToMimeType(self.loader, [self.destPath, cowDeref_U8s(self.srcPath)]);
  const value2 = value as OutputFileValue;
  switch (value2.kind) {
    case ValueKind.Copy: {
      const copy_ = value2.value;
      const fileBlob = storeInitFile({ kind: PathOrFileDescriptorKind.Path, value: pathLikeOwned(Buf.of(copy_.pathname)) }, mime);
      return Blob.initWithStore(fileBlob);
    }
    case ValueKind.Saved: {
      const fileBlob = storeInitFile(
        { kind: PathOrFileDescriptorKind.Path, value: pathLikeOwned(Buf.of(cowDeref_U8s(self.srcPath))) },
        mime,
      );
      return Blob.initWithStore(fileBlob);
    }
    case ValueKind.Buffer:
      return initBlobWithMime(value2.bytes, mime);
    case ValueKind.Noop:
      unreachable();
  }
}
