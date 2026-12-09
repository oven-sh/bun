"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { failureOf } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { pinned } from "../../../rust/vec.ts";
import { PathFormatOptions, fmtOsPath } from "../../bun-core/fmt.ts";
import { Destination, printTo } from "../../bun-core/output.ts";
import { type Fd, FileKind, fdCwd } from "../../bun-core/util.ts";
import { dropWalker } from "../../common/members.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { verboseInstall } from "../package-manager.ts";
import { flush } from "../../model/core/output.ts";
import type { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { fdMakePath } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { fdDeleteTree } from "../../sys/fd.ts";
import { linkat } from "../../sys/index.ts";
import { type Walker, walk } from "../../sys/walker-skippable.ts";

export class Hardlinker implements Value {
  constructor(
    readonly src: Inline<Pinned<GenericPath<Pinned<HeapBackend>>>>,
    readonly dest: Inline<Pinned<GenericPath<Pinned<HeapBackend>>>>,
    readonly walker: Inline<Pinned<Walker>>,
  ) {}

  static init(
    folderDir: Fd,
    src: Pinned<GenericPath<Pinned<HeapBackend>>>,
    dest: Pinned<GenericPath<Pinned<HeapBackend>>>,
    skipDirnames: Lasting<Bytes[]>,
  ): Hardlinker {
    // bun.default_allocator dropped — global mimalloc
    const w = walk(folderDir, [], skipDirnames);
    let wLives = true;
    let walker: Pinned<Walker>;
    try {
      w.resolveUnknownEntryTypes = true;
      wLives = false;
      walker = w;
    } finally {
      if (wLives) dropWalker(w);
    }
    return new Hardlinker(src.moved(), dest.moved(), walker.moved());
  }

  link(this: Pinned<Hardlinker>): void {
    if (verboseInstall()) {
      const p = fmtOsPath(this.src.asSlice(), PathFormatOptions.default());
      const p2 = fmtOsPath(this.dest.asSlice(), PathFormatOptions.default());
      printTo(Destination.Stderr, `Hardlinking ${displayed(p)} to ${displayed(p2)}\n`);
      flush();
    }
    // `dest` is absolute for an entry of the global virtual store.
    for (let entry = this.walker.next(); entry !== null; entry = this.walker.next()) {
      const dest = pinned(this.dest.pushScoped(entry.path));
      try {
        const kind = entry.kind;
        if (kind === FileKind.Directory) {
          fdMakePath(fdCwd(), dest.path.asSlice());
        } else if (kind === FileKind.File) {
          const { dir, basename: name } = entry;
          const result = failureOf(() => linkat<Fd>(dir, name, fdCwd(), dest.path.asSlice()), ThrownSysErrorError);
          if (!(result instanceof ThrownSysErrorError)) continue;
          const linkErr = result.error;
          const errno = linkErr.getErrno();
          if (errno === SystemErrno.EEXIST) {
            failureOf(() => fdDeleteTree(fdCwd(), dest.path.asSlice()), ThrownSysErrorError);
          } else if (errno === SystemErrno.ENOENT) {
            const destParent = dest.path.dirname();
            if (destParent === null) throw new ThrownSysErrorError(linkErr);
            failureOf(() => fdMakePath(fdCwd(), destParent), ThrownSysErrorError);
          } else {
            throw new ThrownSysErrorError(linkErr);
          }
          linkat<Fd>(dir, name, fdCwd(), dest.path.asSlice());
        }
      } finally {
        dest.drop();
      }
    }
  }
}
