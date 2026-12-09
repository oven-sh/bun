"use on demand";
import { orderOfBytes } from "../../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, pinned, roomy } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { loaderIsJavascriptLike } from "../../../ast/loader.ts";
import { immutableEndsWith, immutableStartsWith, indexOf } from "../../../bun-core/string/immutable.ts";
import { type Fd, MAX_PATH_BYTES, fdCwd, zStrLen } from "../../../bun-core/util.ts";
import type { BundleOptions } from "../../../bundler/options.ts";
import type { Transpiler } from "../../../bundler/transpiler.ts";
import { sortSliceBy } from "../../../collections/index-sort.ts";
import { dropScanEntry } from "../../../common/members.ts";
import { SystemErrno } from "../../../errno/linux-errno.ts";
import type { Prepared } from "../../../glob/index.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { VecDeque } from "../../../model/alloc/collections/vec-deque.ts";
import { Rc } from "../../../model/alloc/rcs/rc.ts";
import { topLevelDir } from "../../../model/core.ts";
import { extension } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import { fromPortableRooted } from "../../../paths/portable.ts";
import { internedIsEmpty } from "../../../ptr/index.ts";
import { ErrorKind, ThrownResolverErrorError, equalsError } from "../../../resolver/error.ts";
import { type Entry, EntryKind, joinDirEntry } from "../../../resolver/fs.ts";
import {
  type EntriesOption,
  EntriesOptionKind,
  FileSystem,
  type RealFS,
  dirnameStoreAppendSlice,
  filenameStoreAppendSlice,
  filenameStoreInstance,
} from "../../../resolver/index.ts";
import { ThrownRuntimeErrorError, viaResolverError } from "../../error.ts";
import { Dir } from "../../../sys/dir.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { openDirAt, typedSpelling } from "../../../sys/index.ts";

export class Scanner implements Value {
  constructor(
    /** Memory is borrowed. */
    readonly exclusionNames: Lasting<Bytes[]>,
    /**
     * When this list is empty, no filters are applied.
     * "test" suffixes (e.g. .spec.*) are always applied when traversing directories.
     */
    public filterNames: Lasting<Bytes[]>,
    /**
     * Glob patterns for paths to ignore. Matched against the path relative to the
     * project root (top_level_dir). When a file matches any pattern, it is excluded.
     */
    public pathIgnorePatterns: Lasting<Prepared<Bytes>[]>,
    readonly dirsToScan: Inline<Pinned<VecDeque<ScanEntry>>>,
    /** Paths to test files found while scanning. */
    readonly testFiles: Inline<Pinned<Vec<Bytes>>>,
    readonly fs: Pinned<FileSystem> | null,
    readonly options: BundleOptions,
    public hasIterated: boolean,
    public searchCount: usize,
    /** The directory being iterated; its fd closes once every child `ScanEntry` has been opened. */
    public currentDir: Pinned<Rc<Pinned<Dir>, Pinned<Dir>>> | null,
  ) {}

  dirEntryIteratorNext(this: Pinned<Scanner>, rfs: Pinned<RealFS>, entry: Pinned<Entry>): void {
    this.next(rfs, entry);
  }

  static init(transpiler: Transpiler, initialResultsCapacity: usize): Pinned<Scanner> {
    "use inline";
    const results = pinned(roomy<Bytes>(initialResultsCapacity));
    return new Scanner(
      /* exclusionNames */ [],
      /* filterNames */ [],
      /* pathIgnorePatterns */ [],
      /* dirsToScan */ VecDeque.default(),
      /* testFiles */ results.moved(),
      transpiler.resolver.fs,
      transpiler.options,
      /* hasIterated */ false,
      /* searchCount */ 0,
      /* currentDir */ null,
    );
  }

  /** Not from `next`: it runs under `readDirWithName`'s `&mut RealFS`. */
  getFs(this: Pinned<Scanner>): Pinned<FileSystem> {
    return FileSystem.get();
  }

  topLevelDir(this: Pinned<Scanner>): Bytes {
    return topLevelDir();
  }

  filenameStore(this: Pinned<Scanner>): void {
    filenameStoreInstance();
  }

  /**
   * Take the list of test files out of this scanner. Caller owns the returned
   * allocation.
   */
  takeFoundTestFiles(this: Pinned<Scanner>): Lasting<Bytes[]> {
    "use inline";
    return this.testFiles.taken().all();
  }

  scan(this: Pinned<Scanner>, pathLiteral: Bytes): void {
    // One of several paths that is not found is no error.
    const cwd = this.topLevelDir();
    const spelling = typedSpelling(cwd, pathLiteral, fromPortableRooted);
    const path = pinned(GenericPath.resolve([cwd, cowDeref_U8s(spelling)]));
    path.copyTrailingSepFrom(pathLiteral);
    if (zStrLen(path.asSlice()) > MAX_PATH_BYTES) throw new ThrownScannerScanError(ScanError.DoesNotExist);
    const path2 = path.asSlice();
    let root: EntriesOption;
    try {
      root = this.readDirWithName(path2, null);
    } catch (e) {
      if (!(e instanceof ThrownRuntimeErrorError)) throw e;
      throw new ThrownScannerScanError(ScanError.OutOfMemory);
    }
    if (root.kind === EntriesOptionKind.Err) {
      const rootErr2 = root.value;
      const e = rootErr2.originalErr;
      if (equalsError(e, { kind: ErrorKind.Sys, value: SystemErrno.ENOTDIR })) {
        if (this.isTestFile(path2)) {
          let stored: Bytes;
          try {
            this.filenameStore();
            stored = filenameStoreAppendSlice(true, path2);
          } catch (e) {
            if (!(e instanceof ThrownResolverErrorError)) throw e;
            throw new ThrownScannerScanError(ScanError.OutOfMemory);
          }
          const relPath = stored;
          this.testFiles.push(relPath);
        }
      } else if (equalsError(e, { kind: ErrorKind.Sys, value: SystemErrno.ENOENT })) {
        throw new ThrownScannerScanError(ScanError.DoesNotExist);
      }
    }
    // you typed "." and we already scanned it
    if (!this.hasIterated) {
      if (root.kind === EntriesOptionKind.Entries) {
        const entries2 = root.value;
        // Collect first so `self.next(…)` doesn't overlap the
        // `entries.data` borrow.
        // this branch is taken when the resolver already has
        // `path` cached (e.g. `runEnvLoader`/`readDirInfo` read the
        // cwd before the scanner runs), so `readDirectoryWithIterator`
        // returned the cached `EntryMap` without invoking `iterator.next`.
        // Hash-map iteration order is not stable. Sort by (lowercased)
        // base name so test-file discovery order is deterministic —
        // regression/issue/26851 relies on `a_*.test` running before
        // `b_*.test` under `--bail`.
        const iterator = pinned(entries2.filled().data.values());
        const entries3 = pinned(new Vec<Pinned<Entry>>());
        for (let next = iterator.next(); next !== null; next = iterator.next()) entries3.push(next);
        sortSliceBy(entries3.all(), (a, b) => orderOfBytes(a.baseLowercase(), b.baseLowercase()));
        for (const entry of entries3.all()) this.next(this.getFs().fs, entry);
      }
    }
    for (let entry = this.dirsToScan.popFrontScanEntry(); entry !== null; entry = this.dirsToScan.popFrontScanEntry()) {
      const entry2 = entry;
      let entryLives = true;
      try {
        const path22 = joinDirEntry(entry.dirPath, entry.name);
        if (path22 === null) continue;
        const entryParent = entry.relativeDir;
        let parent: i32;
        let relPath: Bytes;
        if (entryParent !== null) {
          parent = entryParent.it.value.fd;
          relPath = entry.name;
        } else {
          parent = fdCwd();
          relPath = path22.asSlice();
        }
        let opened: Fd | ThrownSysErrorError;
        try {
          opened = openDirAt(parent, relPath);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          opened = e;
        }
        // Dropping `entry` releases the parent fd once its last child is opened.
        entryLives = false;
        dropScanEntry(entry);
        if (!!(opened instanceof ThrownSysErrorError)) continue;
        const childDir = Rc.newDir(Dir.fromFd(opened));
        try {
          let path2: Bytes;
          try {
            this.getFs().dirnameStore;
            path2 = dirnameStoreAppendSlice(true, path22.asSlice());
          } catch (e) {
            if (!(e instanceof ThrownResolverErrorError)) throw e;
            throw new ThrownScannerScanError(ScanError.OutOfMemory);
          }
          const next = Rc.another(childDir.it);
          const old = this.currentDir;
          if (old !== null) old.drop_3();
          this.currentDir = next;
          let entriesOption: EntriesOption | ThrownRuntimeErrorError;
          try {
            entriesOption = this.readDirWithName(path2, childDir.it.value.fd);
          } catch (e) {
            if (!(e instanceof ThrownRuntimeErrorError)) throw e;
            entriesOption = e;
          }
          const oldCurrentDir = this.currentDir;
          if (oldCurrentDir !== null) oldCurrentDir.drop_3();
          this.currentDir = null;
          try {
            if (entriesOption instanceof ThrownRuntimeErrorError) throw entriesOption;
          } catch (e) {
            if (!(e instanceof ThrownRuntimeErrorError)) throw e;
            throw new ThrownScannerScanError(ScanError.OutOfMemory);
          }
        } finally {
          childDir.drop_3();
        }
      } finally {
        if (entryLives) dropScanEntry(entry2);
      }
    }
  }

  /** `handle` stays owned by the caller; the resolver caches the listing but not the fd. */
  readDirWithName(this: Pinned<Scanner>, name: Bytes, handle: Fd | null): EntriesOption {
    const fsPtr = this.fs;
    return viaResolverError(() => fsPtr!.fs.readDirectoryWithIterator(name, handle, 0, false, this));
  }

  couldBeTestFile<NEEDS_TEST_SUFFIX extends Exact<boolean>>(
    this: Pinned<Scanner>,
    name: Bytes,
    needsTestSuffix: NEEDS_TEST_SUFFIX,
  ): boolean {
    const extname = extension(name);
    if (extname.length === 0 || !loaderIsJavascriptLike(this.options.loader(extname))) return false;
    if (!needsTestSuffix) return true;
    const nameWithoutExtension = name.subarray(0, name.length - extname.length);
    for (const suffix of [TEST_NAME_SUFFIXES[0], TEST_NAME_SUFFIXES[1], TEST_NAME_SUFFIXES[2], TEST_NAME_SUFFIXES[3]] as const) {
      if (immutableEndsWith(nameWithoutExtension, suffix)) return true;
    }
    return false;
  }

  doesAbsolutePathMatchFilter(this: Pinned<Scanner>, name: Bytes): boolean {
    if (this.filterNames.length === 0) return true;
    for (const filterName of this.filterNames) if (immutableStartsWith(name, filterName)) return true;
    return false;
  }

  doesPathMatchFilter(this: Pinned<Scanner>, name: Bytes): boolean {
    "use inline";
    if (this.filterNames.length === 0) return true;
    for (const filterName of this.filterNames) if (indexOf(name, filterName) !== null) return true;
    return false;
  }

  /**
   * Returns true if the given path matches any of the path ignore patterns.
   * The path is matched as a relative path from the project root.
   */
  matchesPathIgnorePattern(this: Pinned<Scanner>, absPath: Bytes): boolean {
    if (this.pathIgnorePatterns.length === 0) return false;
    const relative = pinned(GenericPath.relative(this.topLevelDir(), absPath));
    relative.extendFromSlice(letters("/"));
    const relPath = relative.asSlice().subarray(0, zStrLen(relative.asSlice()) - 1);
    const holds = relPath.length !== 0;
    const bytes = relative.asSlice();
    const relWithSlash = holds ? bytes : null;
    for (const pattern of this.pathIgnorePatterns) {
      if (pattern.match(relPath).matches) return true;
      // Only try trailing separator for ** patterns (e.g. "vendor/**").
      // Single-star patterns like "vendor/*" must not prune entire
      // directories because * doesn't cross directory boundaries.
      if (relWithSlash !== null) {
        if (indexOf(pattern.getPattern(), letters("**")) !== null) {
          if (pattern.match(relWithSlash).matches) return true;
        }
      }
    }
    return false;
  }

  isTestFile(this: Pinned<Scanner>, name: Bytes): boolean {
    return this.couldBeTestFile(name, false) && this.doesPathMatchFilter(name) && !this.matchesPathIgnorePattern(name);
  }

  next(this: Pinned<Scanner>, rfs: Pinned<RealFS>, entry: Pinned<Entry>): void {
    const name = entry.baseLowercase();
    this.hasIterated = true;
    switch (entry.kind(rfs, false)) {
      case EntryKind.Dir: {
        if ((name.length !== 0 && name[0] === ch(".")) || isText(name, "node_modules")) return;
        for (const excludeName of this.exclusionNames) if (isSame(excludeName, name)) return;
        const dirPath = entry.buildAbsPath();
        if (dirPath === null) return;
        if (this.matchesPathIgnorePattern(dirPath.asSlice())) return;
        this.searchCount++;
        const currentDir = this.currentDir;
        const relativeDir = currentDir !== null ? Rc.another(currentDir.it) : null;
        const entryName = entry.base_;
        const entryDirPath = entry.dir;
        this.dirsToScan.pushBackScanEntry(new ScanEntry(relativeDir, entryDirPath, entryName));
        return;
      }
      case EntryKind.File: {
        // already seen it!
        if (!internedIsEmpty(entry.getAbsPath())) return;
        this.searchCount++;
        if (!this.couldBeTestFile(name, true)) return;
        const path = joinDirEntry(entry.dir, entry.base());
        if (path === null) return;
        const path2 = path.asSlice();
        if (!this.doesAbsolutePathMatchFilter(path2)) {
          const self = pinned(GenericPath.relative(this.topLevelDir(), path2));
          if (!this.doesPathMatchFilter(self.asSlice())) return;
        }
        // Prune ignored directory trees early so we never traverse them.
        if (this.matchesPathIgnorePattern(path2)) return;
        let s: Bytes | ThrownResolverErrorError;
        try {
          this.filenameStore();
          s = filenameStoreAppendSlice(true, path2);
        } catch (e) {
          if (!(e instanceof ThrownResolverErrorError)) throw e;
          s = e;
        }
        if (s instanceof ThrownResolverErrorError) unreachable();
        const stored2 = s;
        const absPath = entry.absPathOrFill(() => stored2);
        this.testFiles.push(absPath);
        return;
      }
      default:
        return;
    }
  }
}

export class ScanEntry implements Value {
  constructor(
    /** `null` for children of the root, which are opened by absolute path. */
    readonly relativeDir: Pinned<Rc<Pinned<Dir>, Pinned<Dir>>> | null,
    readonly dirPath: Bytes,
    readonly name: Bytes,
  ) {}
}

export const enum ScanError {
  /** The entrypoint does not exist or does not fit a `PathBuffer`; never returned for subdirectories. */
  DoesNotExist,
  OutOfMemory,
}

export const TEST_NAME_SUFFIXES: [Bytes, Bytes, Bytes, Bytes] = [letters(".test"), letters("_test"), letters(".spec"), letters("_spec")];

export class ThrownScannerScanError {
  constructor(readonly error: ScanError) {}
}
