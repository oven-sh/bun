"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { pinned } from "../../../rust/vec.ts";
import { u64 } from "dough";
import { LOC_EMPTY, type Log, type Source } from "../../ast/index.ts";
import { MAX_PATH_BYTES } from "../../bun-core/util.ts";
import { ThrownNameTooLong } from "../../common/records.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { resolveKeepingSep } from "../../resolver/resolver.ts";

export function absolutePath(workingDirectory: Bytes, path: Bytes): Buf {
  const self = pinned(resolveKeepingSep([workingDirectory, path]));
  return Buf.of(self.asSlice());
}

export function relativePath(workingDirectory: Bytes, from: Bytes, to: Bytes): Pinned<Buf> | null {
  const fromAbsolutePath = pinned(absolutePath(workingDirectory, from));
  const toAbsolutePath = pinned(absolutePath(workingDirectory, to));
  const fits = fromAbsolutePath.length < MAX_PATH_BYTES && toAbsolutePath.length < MAX_PATH_BYTES;
  let relative: Pinned<GenericPath<Pinned<HeapBackend>>> | null;
  try {
    relative = GenericPath.relative(fromAbsolutePath.bytes(), toAbsolutePath.bytes()).checkLen();
  } catch (e) {
    if (!(e instanceof ThrownNameTooLong)) throw e;
    relative = null;
  }
  if (!(relative !== null && fits)) return null;
  return Buf.of(relative.asSlice());
}

export function reportLongPath(log: Log, kind: string, path: Bytes): void {
  "use inline";
  log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `the ${kind} "${asUtf8(path)}" is too long`);
}

/** Two spellings of one file have the same identity. */
export class FileIdentity implements Value {
  constructor(
    readonly device: u64,
    readonly inode: u64,
    /** Of a file without an inode number: some file systems report 0 for every file. */
    readonly path: Pinned<Buf> | null,
  ) {}

  static new(device: u64, inode: u64, findPath: () => Pinned<Buf> | null): FileIdentity {
    "use inline";
    return new FileIdentity(device, inode, inode === 0n ? findPath() : null);
  }

  isSameFile(other: FileIdentity): boolean {
    return (
      this.device === other.device &&
      this.inode === other.inode &&
      (this.inode !== 0n ||
        (this.path !== null &&
          (this.path === null || other.path === null
            ? this.path === null && other.path === null
            : isSame(this.path.bytes(), other.path.bytes()))))
    );
  }
}
