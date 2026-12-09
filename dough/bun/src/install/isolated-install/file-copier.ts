"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { type Fd, FileKind } from "../../bun-core/util.ts";
import { dropWalker } from "../../common/members.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { fchmod } from "../../model/sys/safe-libc.ts";
import { dirname } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { type LinuxCopyFileState, copyFileWithState, linuxCopyFileStateDefault } from "../../sys/copy-file.ts";
import { CreateFlags, Dir, OpenDirOptions } from "../../sys/dir.ts";
import { SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { RDONLY, TAG_copyfile, fstat, makeOpenPath, makePath, openat } from "../../sys/index.ts";
import { type Walker, walk } from "../../sys/walker-skippable.ts";

export class FileCopier implements Value {
  constructor(
    readonly srcPath: Inline<Pinned<GenericPath<Pinned<HeapBackend>>>>,
    readonly destSubpath: Inline<Pinned<GenericPath<Pinned<HeapBackend>>>>,
    readonly walker: Inline<Pinned<Walker>>,
  ) {}

  static init(
    srcDir: Fd,
    srcPath: Pinned<GenericPath<Pinned<HeapBackend>>>,
    destSubpath: Pinned<GenericPath<Pinned<HeapBackend>>>,
    skipDirnames: Lasting<Bytes[]>,
  ): FileCopier {
    // bun.default_allocator → deleted (global mimalloc)
    const w = walk(srcDir, [], skipDirnames);
    let wLives = true;
    let walker: Pinned<Walker>;
    try {
      w.resolveUnknownEntryTypes = true;
      wLives = false;
      walker = w;
    } finally {
      if (wLives) dropWalker(w);
    }
    return new FileCopier(srcPath.moved(), destSubpath.moved(), walker.moved());
  }

  copy(this: Pinned<FileCopier>): void {
    // `makeOpenPath` only takes bytes.
    const destSubpathU8 = pinned(GenericPath.fromU8(this.destSubpath.asSlice()));
    destSubpathU8.stripNtPrefix();
    let kept: Pinned<Dir> | null = null;
    let destDir: Pinned<Dir>;
    try {
      let d: Pinned<Dir> | ThrownSysErrorError;
      try {
        const dir = Dir.cwd();
        kept = dir;
        d = makeOpenPath(dir, destSubpathU8.asSlice(), OpenDirOptions.default());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        d = e;
      }
      if (!(d instanceof ThrownSysErrorError)) {
        destDir = d;
      } else {
        // TODO: remove the need for this and implement openDir makePath makeOpenPath in bun
        const other = d.error.getErrno();
        const errno = other === SystemErrno.EACCES ? SystemErrno.EPERM : other;
        throw new ThrownSysErrorError(SysErrorError.fromCode(errno, TAG_copyfile));
      }
    } finally {
      if (kept !== null) kept.drop();
    }
    using destDir2: Pinned<Dir> = destDir;
    let copyFileState: LinuxCopyFileState = linuxCopyFileStateDefault();
    for (let entry = this.walker.next(); entry !== null; entry = this.walker.next()) {
      // Also taken when the directory exists, a success for make_path.
      // No parent to create, so this is the real error. Skipping it would publish an incomplete entry.
      if (entry.kind !== FileKind.File) continue;
      const src = openat(entry.dir, entry.basename, RDONLY, 0);
      using src2 = pinned(File.fromFd(src));
      let file: Pinned<File> | ThrownSysErrorError;
      try {
        file = destDir.createFileZ(entry.path, CreateFlags.default());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        file = e;
      }
      let dest: Pinned<File>;
      if (!(file instanceof ThrownSysErrorError)) {
        dest = file;
      } else {
        const entryDirname = dirname(entry.path);
        if (entryDirname !== null) {
          let result: true | ThrownSysErrorError;
          try {
            makePath(destDir, entryDirname);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result = e;
          }
        }
        dest = destDir.createFileZ(entry.path, CreateFlags.default());
      }
      using dest2: Pinned<File> = dest;
      const stat = fstat(src2.handle);
      fchmod(dest.handle, stat.stMode);
      const ref = new Ref<u8>(copyFileState);
      try {
        copyFileWithState(src2.handle, dest.handle, ref);
      } finally {
        copyFileState = ref.value;
      }
    }
  }
}
