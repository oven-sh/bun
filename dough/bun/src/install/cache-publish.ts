"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../rust/core.ts";
import { Formatter } from "../../rust/formatting.ts";
import { pinned } from "../../rust/vec.ts";
import { u64 } from "dough";
import { BUN_FEATURE_FLAG_DISABLE_INSTALL_INDEX } from "../bun-core/env-var.ts";
import { type Fd, zBoxAsZstr, zBoxFromBytes } from "../bun-core/util.ts";
import { ownDrop_2, ownDrop_4 } from "../common/traits.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { ThrownInstallErrorError } from "./error.ts";
import type { ExtractData } from "./index.ts";
import { borrow } from "../model/sys/dir.ts";
import { GenericPath } from "../paths/path.ts";
import { type Dir, rmdirat } from "../sys/dir.ts";
import { type SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { NOFOLLOW, O_CLOEXEC, RDONLY, RemoveOnDrop, renameat, symlinkat, unlinkat } from "../sys/index.ts";

export function newStagedEntry(parent: Fd, name: Bytes): RemoveOnDrop<Bytes, Fd> {
  return RemoveOnDrop.new<Bytes, Fd>(parent, name, true).moved();
}

export function stagedEntryName(self: Pinned<RemoveOnDrop<Bytes, Fd>>): Bytes {
  return self.getName();
}

export function stagedEntryPublishAndOpen(
  self: Pinned<RemoveOnDrop<Bytes, Fd>>,
  cacheDir: Fd,
  to: Bytes,
  isComplete: (a: Pinned<Dir>) => boolean,
): Dir {
  const kept = stagedEntryPublish(self, cacheDir, to, isComplete);
  if (kept !== null) return kept.moved();
  let dir: Pinned<Dir>;
  try {
    dir = borrow(cacheDir).openAt(to);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownRenameError(RenameError.from(e.error));
  }
  return dir.moved();
}

/** The first writer wins: if a folder at `to` passes `isComplete`, it's kept and returned. */
export function stagedEntryPublish(
  self: Pinned<RemoveOnDrop<Bytes, Fd>>,
  cacheDir: Fd,
  to: Bytes,
  isComplete: (a: Pinned<Dir>) => boolean,
): Pinned<Dir> | null {
  let stagedEntryPartLives = true;
  try {
    const cache = borrow(cacheDir);
    let attempts: u32 = 0;
    let emptyingErr: Pinned<SysErrorError> | null = null;
    for (;;) {
      // `rename` only replaces an empty directory, so it never replaces a published folder.
      let result: true | ThrownRenameError;
      try {
        const fromDir = self.dir;
        const name = self.name;
        if (name === null) unreachable();
        renameRetryRename(fromDir, name, cacheDir, to);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownRenameError)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownRenameError)) {
        stagedEntryPartLives = false;
        self.keep(ownDrop_4);
        return null;
      }
      const err = result.error;
      attempts = (attempts + 1) >>> 0;
      // Nothing below can remove a published folder, even one that appears in the meantime.
      const held = caught(() => cache.openAtWith(to, RDONLY | O_CLOEXEC | NOFOLLOW), ThrownSysErrorError);
      const held2 = held;
      let result2Lives = true;
      try {
        if (!(held instanceof ThrownSysErrorError)) {
          const published = held;
          if (isComplete(published)) {
            result2Lives = false;
            return published;
          }
        }
        if (attempts === MAX_ATTEMPTS) {
          // Prefer the error from emptying the folder, because it explains why the rename
          // kept failing.
          throw new ThrownRenameError(emptyingErr !== null ? RenameError.from(emptyingErr) : err);
        }
        if (!(held instanceof ThrownSysErrorError)) {
          const incomplete = held;
          result2Lives = false;
          let incompleteLives = true;
          try {
            // Emptied through its own handle. `rmdir` only removes an empty folder.
            try {
              incomplete.deleteChildren();
              emptyingErr = null;
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              emptyingErr = e.error;
            }
            incompleteLives = false;
            incomplete.drop();
            failureOf(() => rmdirat(cacheDir, to), ThrownSysErrorError);
          } finally {
            if (incompleteLives) incomplete.drop();
          }
        } else {
          // It isn't a folder, or it's gone by now. `unlink` never removes a folder.
          failureOf(() => unlinkat(cacheDir, to), ThrownSysErrorError);
        }
      } finally {
        if (result2Lives && !(held2 instanceof ThrownSysErrorError)) held2.drop();
      }
    }
  } finally {
    if (stagedEntryPartLives) self.drop_4();
  }
}

const MAX_ATTEMPTS: u32 = 4;

export function newUnfinishedEntry(parent: Fd, name: Bytes): RemoveOnDrop<Bytes, Fd> {
  "use inline";
  return RemoveOnDrop.new<Bytes, Fd>(parent, zBoxFromBytes(name), true).moved();
}

export function unfinishedEntryParent(self: Pinned<RemoveOnDrop<Bytes, Fd>>): Fd {
  return self.dir;
}

export function unfinishedEntryName(self: Pinned<RemoveOnDrop<Bytes, Fd>>): Bytes {
  "use inline";
  const zBox = self.name;
  if (zBox === null) unreachable();
  return zBoxAsZstr(zBox);
}

export function unfinishedEntryFinish(
  self: Pinned<RemoveOnDrop<Bytes, Fd>>,
  publish: (a: Pinned<RemoveOnDrop<Bytes, Fd>>) => Pinned<Dir>,
): Dir {
  return publish(pinned(newStagedEntry(self.dir, zBoxAsZstr(self.keep(ownDrop_2))))).moved();
}

export function unfinishedEntryFinish_ResultExtractDataInstallErrorErrorFn(
  self: Pinned<RemoveOnDrop<Bytes, Fd>>,
  publish: (a: Pinned<RemoveOnDrop<Bytes, Fd>>) => Pinned<ExtractData> | ThrownInstallErrorError,
): Pinned<ExtractData> | ThrownInstallErrorError {
  const result = publish(pinned(newStagedEntry(self.dir, zBoxAsZstr(self.keep(ownDrop_2)))));
  if (result instanceof ThrownInstallErrorError) return result;
  return result;
}

export function renameRetryRename(fromDir: Fd, from: Bytes, toDir: Fd, to: Bytes): void {
  "use inline";
  try {
    renameat<Fd, Fd>(fromDir, from, toDir, to);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownRenameError(RenameError.from(e.error));
  }
}

export class RenameError implements Value {
  constructor(
    readonly err: Inline<Pinned<SysErrorError>>,
    /** Set when the budget of a `RenameRetry` ran out. */
    readonly gaveUpAfterMs: u64 | null,
  ) {}

  static from(err: Pinned<SysErrorError>): RenameError {
    return new RenameError(err.moved(), null);
  }

  fmt(this: Pinned<RenameError>, f: Formatter): true | null {
    if (this.err.fmt(f) === null) return null;
    const ms = this.gaveUpAfterMs;
    if (ms !== null) {
      f.add(
        ` (gave up after retrying for ${ms}ms; usually another process such as antivirus has a file in the directory open. Set BUN_INSTALL_WINDOWS_RENAME_RETRY_MS to wait longer)`,
      );
      return true;
    }
    return true;
  }
}

/** `<cache>/<name>/<version>`, for auto-install. Best effort, and never replaces a link. */
export function createIndexLink(cacheDir: Fd, cacheDirPath: Bytes, name: Bytes, version: Bytes, target: Bytes): void {
  if (BUN_FEATURE_FLAG_DISABLE_INSTALL_INDEX.get() ?? false) return;
  const link = pinned(GenericPath.join([name, version]));
  const result = failureOf(() => symlinkat(target, cacheDir, link.asSlice()), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) {
    const err = result.error;
    if (err.getErrno() === SystemErrno.ENOENT) {
      let result: true | ThrownSysErrorError;
      try {
        borrow(cacheDir).makePath(name);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownSysErrorError)) failureOf(() => symlinkat(target, cacheDir, link.asSlice()), ThrownSysErrorError);
    }
  }
}

export class ThrownRenameError {
  constructor(readonly error: Pinned<RenameError>) {}
}
