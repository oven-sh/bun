"use on demand";
"use among threads";
import { type Bytes, cut, isSame } from "../../../rust/bytes.ts";
import { caught, failureOf } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { fdCwd } from "../../bun-core/util.ts";
import { ThrownNameTooLong } from "../../common/records.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { LinkedNodeModules, removePlantedLinks } from "../prune.ts";
import { dirname, withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { fdMakePath } from "../../sys/dir.ts";
import { SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { fdDeleteTree } from "../../sys/fd.ts";
import { TAG_access, TAG_lstat, existsZ, readlink, rmdir, symlink, unlink } from "../../sys/index.ts";

export class Symlinker implements Value {
  constructor(
    public dest: Bytes,
    readonly target: Bytes,
    /** The directories of `dest` after `dest[..real_len]` may be links that came with the project. */
    public realLen: usize,
    /**
     * When greater than `realLen`, `dest[..node_modules_len]` is a workspace's `node_modules`. If
     * that folder is a symlink, `ensureSymlink` fails with `ELOOP` before writing anything.
     */
    readonly nodeModulesLen: usize,
    /**
     * True if `dest` is inside a symlinked `node_modules` (see `LinkedNodeModules`). A file or
     * directory that is already at `dest` is then kept, and linking fails.
     */
    readonly isBehindLink: boolean,
    /**
     * Windows only: the link points to the absolute `fallback_junction_target` instead of the
     * relative `target`. `LinkedNodeModules.resolve` explains why.
     */
    readonly isAbsolute: boolean,
  ) {}

  /** True if it looked at a directory, which may be gone now. */
  removePlantedParents(this: Pinned<Symlinker>): boolean {
    const parent = dirname(this.dest);
    if (!(parent !== null && parent.length > this.realLen)) return false;
    if (this.realLen < this.nodeModulesLen) {
      const nodeModules = pinned(GenericPath.fromU8(cut(this.dest, 0, this.nodeModulesLen)));
      if (LinkedNodeModules.isAt(nodeModules.asSlice()) === true)
        throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ELOOP, TAG_lstat));
      this.realLen = this.nodeModulesLen;
    }
    removePlantedLinks(parent, this.realLen);
    this.realLen = parent.length;
    return true;
  }

  symlink(this: Pinned<Symlinker>): void {
    symlink(this.target, this.dest);
  }

  ensureSymlink(this: Pinned<Symlinker>, strategy: Strategy): boolean {
    return this.ensure(strategy, true);
  }

  /**
   * If `mayRetry` is set and `symlink` fails with `EEXIST` right after `readlink` found nothing
   * at `dest`, this runs once more to check what appeared there.
   */
  ensure(this: Pinned<Symlinker>, strategy: Strategy, mayRetry: boolean): boolean {
    if (strategy === Strategy.ExpectMissing) {
      this.removePlantedParents();
      const result = failureOf(() => this.symlink(), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) return true;
      const symlinkErr = result.error;
      const errno = symlinkErr.getErrno();
      if (errno === SystemErrno.ENOENT) {
        const destParent = dirname(this.dest);
        if (destParent === null) throw new ThrownSysErrorError(symlinkErr);
        failureOf(() => fdMakePath(fdCwd(), destParent), ThrownSysErrorError);
      } else if (errno === SystemErrno.EEXIST && !this.isBehindLink) {
        failureOf(() => fdDeleteTree(fdCwd(), this.dest), ThrownSysErrorError);
      } else {
        throw new ThrownSysErrorError(symlinkErr);
      }
      this.symlink();
      return true;
    }
    const currentLinkBuf = pinned(pathBufferPoolGet());
    try {
      const result = caught(() => readlink(this.dest, currentLinkBuf.buf), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const readlinkErr = result.error;
        if (this.removePlantedParents()) return this.ensure(strategy, mayRetry);
        if (readlinkErr.getErrno() === SystemErrno.ENOENT) {
          const result = failureOf(() => this.symlink(), ThrownSysErrorError);
          let linked: true | ThrownSysErrorError = result;
          let holds: boolean;
          try {
            if (linked instanceof ThrownSysErrorError) throw linked;
            holds = false;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            holds = e.error.getErrno() === SystemErrno.ENOENT;
          }
          if (holds) {
            const destParent = dirname(this.dest);
            if (destParent !== null) {
              failureOf(() => fdMakePath(fdCwd(), destParent), ThrownSysErrorError);
              const result = failureOf(() => this.symlink(), ThrownSysErrorError);
              linked = result;
            }
          }
          // Another install made it since the readlink.
          if (linked instanceof ThrownSysErrorError) {
            const err2 = linked.error;
            if (mayRetry && err2.getErrno() === SystemErrno.EEXIST) return this.ensure(strategy, false);
          }
          if (linked instanceof ThrownSysErrorError) throw linked;
          return true;
        }
        // Keep the copy that `bun patch <pkg>` made, or a mount point (EBUSY).
        let genericPath: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownNameTooLong;
        try {
          genericPath = GenericPath.fromParts([this.dest, letters("package.json")]).checkLen();
        } catch (e) {
          if (!(e instanceof ThrownNameTooLong)) throw e;
          genericPath = e;
        }
        if (!!(genericPath instanceof ThrownNameTooLong))
          throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ENAMETOOLONG, TAG_access));
        if (existsZ(genericPath.asSlice())) return false;
        if (!this.isBehindLink) {
          let holds: boolean;
          try {
            rmdir(this.dest);
            holds = false;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            holds = e.error.getErrno() === SystemErrno.EBUSY;
          }
          if (holds) return false;
          failureOf(() => fdDeleteTree(fdCwd(), this.dest), ThrownSysErrorError);
        }
        this.symlink();
        return true;
      }
      const len = result;
      const currentLinkLen: usize = len;
      let currentLink: Bytes = cut(currentLinkBuf.buf, 0, currentLinkLen);
      // A junction's target has a trailing slash.
      currentLink = withoutTrailingSep(currentLink);
      if (!this.isAbsolute && isSame(currentLink, withoutTrailingSep(this.target))) return false;
      if (this.removePlantedParents()) return this.ensure(strategy, mayRetry);
      // The wrong package. On Windows a directory link, dangling or not, needs rmdir.
      failureOf(() => unlink(this.dest), ThrownSysErrorError);
      this.symlink();
      return true;
    } finally {
      currentLinkBuf.drop();
    }
  }
}

export const enum Strategy {
  ExpectExisting,
  ExpectMissing,
}
