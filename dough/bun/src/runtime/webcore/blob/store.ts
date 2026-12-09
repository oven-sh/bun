"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { letters } from "dough";
import { trim } from "../../../bun-alloc/index.ts";
import { dropNodePathPathOrFileDescriptor } from "../../../common/members.ts";
import { type MimeType, NONE, byExtensionNoDefault } from "../../../http-types/mime-type.ts";
import { type PathOrFileDescriptor, PathOrFileDescriptorKind, pathLikeSlice } from "../../../jsc/node-path.ts";
import { DataKind, File, Store } from "../../../jsc/webcore-types.ts";
import { extension } from "../../../paths/index.ts";
import { RefPtr } from "../../../ptr/index.ts";

/**
 * Shared mime-sniffing fallback for the `init_*` constructors below: derive a
 * `MimeType` from the path's extension, returning `null` for empty paths or
 * unknown extensions.
 */
function mimeFromPathExt(sliced: Bytes): MimeType | null {
  if (sliced.length === 0) return null;
  const ext = trim(extension(sliced), letters("."));
  return byExtensionNoDefault(ext);
}

export function storeInitFile(pathlike: PathOrFileDescriptor, mimeType: MimeType | null): Pinned<RefPtr<Pinned<Store>>> {
  let pathlikeLives = true;
  try {
    // Compute the extension-derived fallback before moving `pathlike` into
    // the Store so we don't need to clone the owned PathOrFileDescriptor.
    let mimeType2: MimeType | null;
    if (mimeType !== null) {
      mimeType2 = mimeType;
    } else {
      const mimeType = pathlike.kind === PathOrFileDescriptorKind.Path ? mimeFromPathExt(pathLikeSlice(pathlike.value)) : null;
      mimeType2 = mimeType;
    }
    pathlikeLives = false;
    return RefPtr.newStore(Store.new({ kind: DataKind.File, value: File.init(pathlike, mimeType2) }, NONE()));
  } finally {
    if (pathlikeLives) dropNodePathPathOrFileDescriptor(pathlike);
  }
}
