"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { stringOrBufferSlice } from "../../../ahead.ts";
import { PathOrFileDescriptorKind, pathLikeSlice } from "../../../jsc/node-path.ts";
import { GenericPath } from "../../../paths/path.ts";
import type { HeapBackend } from "../../../paths/path-backend.ts";
import { type WriteFile, noteWrittenFile } from "../../../runtime/node/node-fs.ts";
import { File } from "../../../sys/file.ts";

export function noteOpenedForWrite(path: Bytes, given: boolean): void {
  "use inline";
  noteWrittenFile(path);
}

export function writeFileWithPathBuffer(given: Pinned<GenericPath<Pinned<HeapBackend>>>, args: Pinned<WriteFile>): void {
  const file = args.file;
  if (file.kind !== PathOrFileDescriptorKind.Path) unreachable();
  const path = file.value;
  const dirfd = args.dirfd;
  const self = pinned(GenericPath.fromU8(pathLikeSlice(path)));
  File.writeFileFd(dirfd, self.asSlice(), stringOrBufferSlice(args.data));
}
