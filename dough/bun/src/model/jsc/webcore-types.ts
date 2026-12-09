"use on demand";
import type { Any } from "../../../../bun/rust/script.ts";
import {
  blobIn,
  blobOfFile,
  blobOver,
  bytesOfBlob,
  descriptorOfBlob,
  isMadeAsFile,
  isRemoteBlob,
  nameOfBlob,
  offsetOfBlob,
  pathOfBlob,
  readBlob,
  sizeOfBlob,
  timeOfBlob,
  typeOfBlob,
} from "../../../rust/blobs.ts";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { i32OfFloat, u64OfFloat } from "../../../rust/integers.ts";
import { addressOf, bytesIn, callInternal, functionOf, isUndefined, numberOf, property, stringified } from "../../../rust/script.ts";
import { pinned } from "../../../rust/vec.ts";
import { latin1, letters } from "dough";
import {
  Blob,
  PathOrFileDescriptorKind,
  S3,
  Store,
  StoreBytes,
  StoreDataKind as DataKind,
  StoreFile as File,
  WaitingForBytes,
  blobContentTypeFromClone,
  pathLikeBorrowed,
  pathLikeSlice,
} from "../../ahead.ts";
import { ThrownJsError } from "../../bun-core/global.ts";
import { CoreString } from "../../bun-core/string/index.ts";
import { dropStoreData, dropWaitingForBytes, dropWebcoreTypesBlob } from "../../common/members.ts";
import { NONE, OTHER } from "../../http-types/mime-type.ts";
import type { JsThread } from "../../jsc/job.ts";
import { SystemError } from "../../jsc/system-error.ts";
import type { Data } from "../../jsc/webcore-types.ts";
import { Rc } from "../alloc/rcs/rc.ts";
import { ofText, string_TextOf } from "../core/string.ts";
import { JSValue, jsValueAny, jsValueOf } from "./js-value.ts";
import { RefPtr } from "../../ptr/index.ts";
import { type ReadBytesResult, ReadBytesResultKind } from "../../runtime/webcore/blob.ts";

/** Only the host gets at it. */
function remote(): Data {
  const pathlike = pathLikeBorrowed(NOTHING);
  const mimeType = OTHER();
  return { kind: DataKind.S3, value: new S3(pathlike, mimeType) };
}

export function blobAt(given: Any): unknown {
  const it = blobIn(given);
  if (it === null) return null;
  const fd = descriptorOfBlob(it);
  const bytes = bytesOfBlob(it);
  const path = pathOfBlob(it);
  const data: Data | null = isRemoteBlob(it)
    ? remote()
    : bytes !== null
      ? { kind: DataKind.Bytes, value: StoreBytes.initStatic(bytes) }
      : path !== null
        ? { kind: DataKind.File, value: File.init({ kind: PathOrFileDescriptorKind.Path, value: pathLikeBorrowed(path) }, null) }
        : fd >= 0
          ? { kind: DataKind.File, value: File.init({ kind: PathOrFileDescriptorKind.Fd, value: fd }, null) }
          : null;
  let dataLives = true;
  try {
    const blob = Blob.initEmpty();
    let blobLives = true;
    try {
      if (data !== null && data.kind === DataKind.File) blob.offset = u64OfFloat(offsetOfBlob(it));
      blob.size = u64OfFloat(sizeOfBlob(it));
      dataLives = false;
      let store: Pinned<RefPtr<Pinned<Store>>> | null;
      if (data !== null) {
        const f = (data: Data): Pinned<RefPtr<Pinned<Store>>> => {
          return RefPtr.newStore(Store.new(data, NONE()));
        };
        store = f(data);
      } else {
        store = null;
      }
      const old = blob.store;
      blob.store = store;
      if (old !== null) old.drop(Store);
      const blobStore = blob.getStore();
      const data2 = blobStore !== null ? blobStore.value.data : null;
      if (data2 !== null && data2.kind === DataKind.S3) data2.value.owner = addressOf(given);
      blob.contentType = blobContentTypeFromClone(ofText(typeOfBlob(it)).toOwnedSlice().bytes());
      const text = nameOfBlob(it);
      const value = text !== null ? ofText(text) : CoreString.DEAD();
      blob.name.swapWith(value);
      blob.isJsdomFile = isMadeAsFile(it);
      blob.lastModified = timeOfBlob(it);
      blobLives = false;
      return Blob.new(blob).intoRaw(Blob);
    } finally {
      if (blobLives) dropWebcoreTypesBlob(blob);
    }
  } finally {
    if (dataLives && data !== null) dropStoreData(data);
  }
}

export function valueOf(it: Blob): JSValue {
  const offset = Number(it.offset);
  const size = Number(it.size);
  const store = it.getStore();
  const data = store !== null ? store.value.data : null;
  let any2: Any;
  if (data !== null && data.kind === DataKind.File && data.value.pathlike.kind === PathOrFileDescriptorKind.Path) {
    const path = data.value.pathlike.value;
    any2 = blobOfFile(pathLikeSlice(path), -1, offset, size);
  } else if (data !== null && data.kind === DataKind.File && data.value.pathlike.kind === PathOrFileDescriptorKind.Fd) {
    any2 = blobOfFile(NOTHING, data.value.pathlike.value, offset, size);
  } else if (data !== null && data.kind === DataKind.S3) {
    any2 = jsValueAny(JSValue.fromCell(data.value.owner));
  } else {
    const { isJsdomFile: isFile, name } = it;
    const name2 = isFile || !name.isEmpty() ? string_TextOf(name) : null;
    any2 = blobOver(it.getStore() !== null ? it.sharedView() : null, latin1(it.contentTypeSlice()), name2, isFile, it.lastModified);
  }
  return jsValueOf(any2);
}

export function createWithBytesAndAllocator(bytes: Pinned<Buf>, given: boolean): Blob {
  return Blob.initWithStore(Store.init(bytes));
}

export function intoJs(it: Blob): JSValue {
  "use inline";
  try {
    return valueOf(it);
  } finally {
    dropWebcoreTypesBlob(it);
  }
}

function systemError(error: Any): SystemError {
  const get = (name: Bytes): Any | null => {
    const errorProperty = property(error, latin1(name));
    return !isUndefined(errorProperty) ? errorProperty : null;
  };
  const text = (name: Bytes): CoreString => {
    const any2 = get(name);
    return any2 !== null ? ofText(stringified(any2)) : CoreString.EMPTY();
  };
  const letters2 = get(letters("errno"));
  const errno = letters2 !== null ? i32OfFloat(numberOf(letters2)) : 0;
  const code = text(letters("code"));
  const message = text(letters("message"));
  const path = text(letters("path"));
  const syscall = text(letters("syscall"));
  const letters3 = get(letters("fd"));
  return new SystemError(
    errno,
    code,
    message,
    path,
    syscall,
    /* hostname */ CoreString.default(),
    /* fd */ letters3 !== null ? i32OfFloat(numberOf(letters3)) : -0x80000000,
    /* dest */ CoreString.default(),
  );
}

export function readBytesToHandler(it: Blob, ctx: Pinned<WaitingForBytes>, given: JsThread): void {
  let ctxLives = true;
  try {
    if (!it.needsToReadFile() && !it.isS3()) {
      ctxLives = false;
      WaitingForBytes.onReadBytes(ctx, { kind: ReadBytesResultKind.Ok, value: pinned(Buf.of(it.sharedView())) });
      return;
    }
    ctxLives = false;
    const waiting = Rc.newMaybeWaitingForBytes(ctx);
    let waitingLives = true;
    try {
      const reaction = (result: (a: Any) => ReadBytesResult): Any => {
        const waiting2 = Rc.another(waiting.it);
        return functionOf(given => {
          const box = waiting2.it.value;
          const old = box.value;
          box.value = null;
          let x: true | ThrownJsError | null;
          if (old !== null) {
            try {
              const f = (ctx: Pinned<WaitingForBytes>): void => {
                WaitingForBytes.onReadBytes(ctx, result(given[0]));
                return;
              };
              f(old);
              x = true;
            } catch (e) {
              if (!(e instanceof ThrownJsError)) throw e;
              x = e;
            }
          } else {
            x = null;
          }
          return undefined;
        });
      };
      const read = reaction(bytes => ({
        kind: ReadBytesResultKind.Ok,
        value: pinned(Buf.of(bytesIn(bytes) ?? NOTHING)),
      }));
      const failed = reaction(error => ({ kind: ReadBytesResultKind.Err, value: systemError(error) }));
      callInternal("then", [readBlob(jsValueAny(valueOf(it))), read, failed]);
      return;
    } finally {
      if (waitingLives) waiting.drop_2();
    }
  } finally {
    if (ctxLives) dropWaitingForBytes(ctx);
  }
}

export function Bun__Bindgen__Blob__fromJS(value: JSValue): unknown {
  return blobAt(jsValueAny(value));
}
