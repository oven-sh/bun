"use on demand";
import { wyhash11 } from "../../hash/wyhash.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import { Vec, filled, pinned, vecOf } from "../../rust/vec.ts";
import { bitOf, subarray, u64 } from "dough";
import { type Fd, FileKind, kindFromMode, zStrLen, zStrSubstring } from "../bun-core/util.ts";
import { dropWalker, dropWalkerSkippableRoot } from "../common/members.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import type { Dir } from "./dir.ts";
import { ThrownSysErrorError } from "./error.ts";
import { fdClose } from "./fd.ts";
import { type WrappedIterator, iterate, lstatat, openDirForIterationOsPath } from "./index.ts";

function hashWithSeed(seed: u64, bytes: Bytes): u64 {
  return wyhash11(seed, bytes);
}

export class Walker implements Value {
  constructor(
    readonly stack: Inline<Pinned<Vec<Pinned<StackItem>>>>,
    readonly _root: Root,
    readonly nameBuffer: Inline<Pinned<GenericPath<Pinned<HeapBackend>>>>,
    readonly skipFilenames: [usize, usize],
    readonly skipDirnames: [usize, usize],
    readonly skipAll: Lasting<u64[]>,
    readonly seed: u64,
    public resolveUnknownEntryTypes: boolean,
  ) {}

  moved(): Walker {
    return new Walker(
      this.stack.moved(),
      this._root,
      this.nameBuffer.moved(),
      this.skipFilenames,
      this.skipDirnames,
      this.skipAll,
      this.seed,
      this.resolveUnknownEntryTypes,
    );
  }

  [Symbol.dispose](this: Pinned<Walker>): void {
    "use inline";
    dropWalker(this);
  }

  /**
   * After each call to this function, and on drop, the memory returned
   * from this function becomes invalid. A copy must be made in order to keep
   * a reference to the path.
   */
  next(this: Pinned<Walker>): WalkerEntry | null {
    while (this.stack.length !== 0) {
      // Use an index instead of holding `&mut` to the top item: it would
      // be invalidated by appending to `this.stack` below.
      const topIdx = this.stack.length - 1;
      const dirnameLen = this.stack.room[topIdx].dirnameLen;
      const dirFd = this.stack.room[topIdx].iter.dir;
      const result = caught(() => this.stack.room[topIdx].iter.next(), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        throw new ThrownSysErrorError(err);
      }
      const res = result;
      if (res !== null) {
        // Some filesystems (NFS, FUSE, bind mounts) don't provide
        // d_type and return DT_UNKNOWN. Optionally resolve via
        // fstatat so callers get accurate types for recursion.
        // This only affects POSIX; Windows always provides types.
        const holds = this.resolveUnknownEntryTypes && (res.kind === FileKind.Unknown || res.kind === FileKind.SymLink);
        let kind: FileKind;
        if (holds) {
          const result = caught((): Pinned<Stat> => lstatat(dirFd, res.name), ThrownSysErrorError);
          if (!(result instanceof ThrownSysErrorError)) {
            const statBuf = pinned(result.copy());
            kind = kindFromMode(statBuf.stMode);
          } else {
            // skip entries we can't stat
            continue;
          }
        } else {
          kind = res.kind;
        }
        switch (kind) {
          case FileKind.Directory: {
            const skip = subarray(this.skipAll, this.skipDirnames[0], this.skipDirnames[1]);
            // avoid hashing if there will be 0 results
            // avoid hashing if there will be 0 results
            const x = skip.length !== 0 ? hashWithSeed(this.seed, res.name) : 0n;
            if (skip.includes(x)) continue;
            break;
          }
          case FileKind.File: {
            const skip = subarray(this.skipAll, this.skipFilenames[0], this.skipFilenames[1]);
            const x = skip.length !== 0 ? hashWithSeed(this.seed, res.name) : 0n;
            if (skip.includes(x)) continue;
            break;
          }
          case FileKind.SymLink: {
            // we don't know what it is for a symlink
            const skip = this.skipAll;
            // avoid hashing if there will be 0 results
            const x = skip.length !== 0 ? hashWithSeed(this.seed, res.name) : 0n;
            if (skip.includes(x)) continue;
            break;
          }
        }
        this.nameBuffer.truncateHeapBackend(dirnameLen);
        this.nameBuffer.push(res.name);
        let dir: Fd = dirFd;
        if (kind === FileKind.Directory) {
          dir = openDirForIterationOsPath(dirFd, res.name);
          this.stack.push(new StackItem(iterate(dir).moved(), zStrLen(this.nameBuffer.asSlice())));
        }
        const path = this.nameBuffer.asSlice();
        return new WalkerEntry(dir, /* basename */ zStrSubstring(path, dirnameLen + bitOf(dirnameLen !== 0)), path, kind);
      }
      for (const item of this.stack.drain(Math.min(topIdx, this.stack.length), this.stack.length).all()) item.drop();
    }
    return null;
  }
}

/**
 * The directory a walk starts from. The walker never closes a borrowed
 * root (callers share one across several walks); an owned one closes with
 * the walker.
 */
export const enum RootKind {
  Borrowed,
  Owned,
}
export type Root =
  { readonly kind: RootKind.Borrowed; readonly value: Fd } | { readonly kind: RootKind.Owned; readonly value: Pinned<Dir> };

export function rootFd(self: Root): Fd {
  "use inline";
  if (self.kind === RootKind.Borrowed) return self.value;
  return self.value.fd;
}

export class WalkerEntry implements Value {
  constructor(
    /**
     * The containing directory. This can be used to operate directly on `basename`
     * rather than `path`, avoiding `error.NameTooLong` for deeply nested paths.
     * The directory remains open until `next` is called or the walker is dropped.
     */
    readonly dir: Fd,
    readonly basename: Bytes,
    readonly path: Bytes,
    readonly kind: FileKind,
  ) {}
}

class StackItem implements Value {
  constructor(
    readonly iter: Inline<Pinned<WrappedIterator>>,
    /** 0 for the root alone, which `Root` looks after. */
    readonly dirnameLen: usize,
  ) {}

  drop(this: Pinned<StackItem>): void {
    "use inline";
    if (this.dirnameLen !== 0) fdClose(this.iter.dir);
  }

  [Symbol.dispose](this: Pinned<StackItem>): void {
    "use inline";
    this.drop();
  }
}

/**
 * Recursively iterates over a directory.
 * `self` must have been opened with `OpenDirOptions{.iterate = true}`.
 * The order of returned file system entries is undefined.
 * Walk `self_`, which the caller keeps open for the walker's lifetime.
 */
export function walk(self_: Fd, skipFilenames: Lasting<Bytes[]>, skipDirnames: Lasting<Bytes[]>): Pinned<Walker> {
  return walkRoot({ kind: RootKind.Borrowed, value: self_ }, skipFilenames, skipDirnames);
}

/** Walk `dir`, which the walker takes over and closes when it is dropped. */
export function walkOwned(dir: Pinned<Dir>, skipFilenames: Lasting<Bytes[]>, skipDirnames: Lasting<Bytes[]>): Pinned<Walker> {
  "use inline";
  return walkRoot({ kind: RootKind.Owned, value: dir }, skipFilenames, skipDirnames);
}

function walkRoot(root: Root, skipFilenames: Lasting<Bytes[]>, skipDirnames: Lasting<Bytes[]>): Pinned<Walker> {
  let rootLives = true;
  try {
    const nameBuffer = pinned(GenericPath.new());
    const stack = pinned(new Vec<Pinned<StackItem>>());
    let stackLives = true;
    try {
      const skipNames = vecOf(filled(skipFilenames.length + skipDirnames.length, 0n)).all();
      const seed = u64(skipFilenames.length + skipDirnames.length);
      let skipNameI: usize = 0;
      for (const name of skipFilenames) {
        skipNames[skipNameI] = hashWithSeed(seed, name);
        skipNameI++;
      }
      const skipNamesTo = skipNames.length;
      for (let i = 0; i < skipDirnames.length; i++) {
        const name = skipDirnames[i];
        skipNames[skipNameI + i] = hashWithSeed(seed, name);
      }
      stack.push(new StackItem(iterate(rootFd(root)).moved(), 0));
      rootLives = false;
      stackLives = false;
      return new Walker(
        stack.moved(),
        root,
        nameBuffer.moved(),
        /* skipFilenames */ [0, skipNameI],
        /* skipDirnames */ [skipNameI, skipNamesTo],
        /* skipAll */ skipNames,
        seed,
        /* resolveUnknownEntryTypes */ false,
      );
    } finally {
      if (stackLives) {
        for (const item of stack.all()) item.drop();
      }
    }
  } finally {
    if (rootLives) dropWalkerSkippableRoot(root);
  }
}
