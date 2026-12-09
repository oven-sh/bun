"use on demand";
import { type Bytes, bytesOf, cut, isSame, isText, kept } from "../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../rust/core.ts";
import { Records } from "../../rust/records.ts";
import { type ListLike, Vec, pinned } from "../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { DIRECTORY, RDONLY, SysErrorError, TAG_open, ThrownSysErrorError, fstatat, iterate, lstatat, open, openat } from "../ahead.ts";
import { IS_MAC } from "../bun-core/env.ts";
import { wtf8ByteSequenceLength } from "../bun-core/index.ts";
import { indexOfAny } from "../bun-core/string/immutable.ts";
import {
  FileKind,
  ISDIR,
  ISREG,
  MAX_PATH_BYTES,
  kindFromMode,
  zBoxAsBytes,
  zBoxAsZstr,
  zBoxFromBytes,
  zStrFromSliceWithNul,
  zStrIsEmpty,
  zStrLen,
  zStrToZbox,
} from "../bun-core/util.ts";
import { StringArrayHashMap } from "../collections/array-hash-map.ts";
import {
  type AutoBitSet,
  autoBitSetClone,
  autoBitSetCount,
  autoBitSetFindFirstSet,
  autoBitSetInitEmpty,
  autoBitSetIterator,
  autoBitSetSet,
  copyAutoBitSet,
} from "../collections/bit-set.ts";
import {
  dropGlobWalkerIteratorSyscallAccessorFalse,
  dropGlobWalkerSyscallAccessorFalse,
  dropIterStateSyscallAccessor,
  dropWorkItemSyscallAccessor,
} from "../common/members.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { hasExtglobPrefix } from "./index.ts";
import { Dots, Shape, matchPrepared } from "./matcher.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { basename, hasTrailingSep, isAbsolute, isSep, root } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { DirEntryAccessor, DirEntryDirIter, type DirEntryHandle } from "../resolver/index.ts";
import { Dir } from "../sys/dir.ts";
import type { WrappedIterator } from "../sys/index.ts";

function dummyFilterFalse(val: Bytes): boolean {
  return false;
}

/** Not every `Accessor` makes a syscall that says so, or lets the walk go on after it. */
function nameTooLong(path: Bytes): SysErrorError {
  "use cold";
  return SysErrorError.fromCode(SystemErrno.ENAMETOOLONG, TAG_open).withPath(path).moved();
}

export class AccessorDirEntry implements Value {
  constructor(
    readonly name: Bytes,
    readonly kind: FileKind,
    /**
     * For accessors with [`Accessor.ENTRY_KIND_FOLLOWS_SYMLINKS`]: the
     * already-resolved real path of the entry's target when the entry itself
     * is a symlink (its `kind` is the target's kind). `null` for
     * non-symlinks and for accessors that never resolve targets. Must come
     * from data the accessor already holds — the walker uses it for the
     * followed-link ancestor check without issuing any extra syscall.
     */
    readonly symlinkTarget: Bytes | null,
  ) {}
}

export class SyscallAccessor implements Value {
  static get ENTRY_KIND_FOLLOWS_SYMLINKS(): boolean {
    return SYSCALL_ACCESSOR_ENTRY_KIND_FOLLOWS_SYMLINKS;
  }

  static open(path: Bytes): Pinned<Dir> | ThrownSysErrorError {
    return caught((): Pinned<Dir> => Dir.fromFd(open(path, DIRECTORY | RDONLY, 0)), ThrownSysErrorError);
  }

  static statat(handle: Pinned<Dir>, path: Bytes): Stat {
    return fstatat(handle.fd, path).moved();
  }

  /** Like statat but does not follow symlinks. */
  static lstatat(handle: Pinned<Dir>, path: Bytes): Stat {
    return lstatat(handle.fd, path);
  }

  static openat(handle: Pinned<Dir>, path: Bytes): Pinned<Dir> | ThrownSysErrorError {
    return caught((): Pinned<Dir> => Dir.fromFd(openat(handle.fd, path, DIRECTORY | RDONLY, 0)), ThrownSysErrorError);
  }
}

export class SyscallDirIter implements Value {
  constructor(readonly value: Inline<Pinned<WrappedIterator>>) {}

  moved(): SyscallDirIter {
    return new SyscallDirIter(this.value.moved());
  }

  next(this: Pinned<SyscallDirIter>): AccessorDirEntry | null {
    "use inline";
    const entry = this.value.next();
    return entry !== null ? new AccessorDirEntry(entry.name, entry.kind, null) : null;
  }

  static iterate(dir: Pinned<Dir>): SyscallDirIter {
    "use inline";
    return new SyscallDirIter(iterate(dir.fd).moved());
  }
}

const SYSCALL_ACCESSOR_ENTRY_KIND_FOLLOWS_SYMLINKS: boolean = false;

export class GlobWalker<A, U extends ListLike<unknown>> implements Value {
  constructor(
    /** not owned by this struct */
    readonly pattern: Bytes,
    public endByteOfBasenameExcludingSpecialSyntax: u32,
    public basenameExcludingSpecialSyntaxComponentIdx: u32,
    readonly patternComponents: Inline<Pinned<Vec<Component>>>,
    /** `Shape.of` each component's pattern, so matching an entry doesn't parse the groups again. */
    readonly componentShapes: Inline<Pinned<Records<Shape>>>,
    readonly matchedPaths: Inline<Pinned<StringArrayHashMap<true>>>,
    readonly dot: boolean,
    readonly absolute: boolean,
    readonly cwd: Bytes,
    readonly followSymlinks: boolean,
    /** Without `followSymlinks`: a link that a component other than `**` matches is followed, not only one that is named. */
    public followMatchedSymlinks: boolean,
    readonly errorOnBrokenSymlinks: boolean,
    readonly onlyFiles: boolean,
    readonly workbuf: Inline<Pinned<U>>,
    readonly followedLinks: Inline<Pinned<Vec<FollowedLink>>>,
    readonly isIgnored: (a: Bytes) => boolean,
  ) {}

  /**
   * `cwd` should be allocated with the arena
   * The arena parameter is dereferenced and copied if all allocations go well and nothing goes wrong
   */
  static initWithCwd(
    pattern: Bytes,
    cwd: Bytes,
    dot: boolean,
    absolute: boolean,
    followSymlinks: boolean,
    errorOnBrokenSymlinks: boolean,
    onlyFiles: boolean,
    ignoreFilterFn: ((a: Bytes) => boolean) | null,
  ): Pinned<GlobWalker<DirEntryAccessor, Records<WorkItem<DirEntryAccessor, DirEntryHandle>>>> | ThrownSysErrorError {
    const this_ = pinned(
      new GlobWalker<DirEntryAccessor, Records<WorkItem<DirEntryAccessor, DirEntryHandle>>>(
        kept(pattern),
        /* endByteOfBasenameExcludingSpecialSyntax */ 0,
        /* basenameExcludingSpecialSyntaxComponentIdx */ 0,
        new Vec<Component>(),
        new Records<Shape>(),
        /* matchedPaths */ StringArrayHashMap.default2(),
        dot,
        absolute,
        kept(cwd),
        followSymlinks,
        /* followMatchedSymlinks */ false,
        errorOnBrokenSymlinks,
        onlyFiles,
        /* workbuf */ new Records<WorkItem<DirEntryAccessor, DirEntryHandle>>(),
        new Vec<FollowedLink>(),
        /* isIgnored */ ignoreFilterFn ?? dummyFilterFalse,
      ),
    );
    const ref = new Ref<u32>(this_.endByteOfBasenameExcludingSpecialSyntax);
    const ref2 = new Ref<u32>(this_.basenameExcludingSpecialSyntaxComponentIdx);
    globWalkerBuildPatternComponents(this_.patternComponents, this_.pattern, ref, ref2);
    this_.endByteOfBasenameExcludingSpecialSyntax = ref.value;
    this_.basenameExcludingSpecialSyntaxComponentIdx = ref2.value;
    const all = this_.patternComponents.all();
    for (let index = 0; index < all.length; index++) {
      all[index] = all[index].withIndex(index >>> 0);
      this_.componentShapes.push(Shape.of(all[index].patternSlice(this_.pattern)));
    }
    // copy arena after all allocations are successful
    return this_;
  }

  /**
   * `cwd` should be allocated with the arena
   * The arena parameter is dereferenced and copied if all allocations go well and nothing goes wrong
   */
  static initWithCwdSyscallAccessor(
    pattern: Bytes,
    cwd: Bytes,
    dot: boolean,
    absolute: boolean,
    followSymlinks: boolean,
    errorOnBrokenSymlinks: boolean,
    onlyFiles: boolean,
    ignoreFilterFn: ((a: Bytes) => boolean) | null,
  ): Pinned<GlobWalker<SyscallAccessor, Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>>> | ThrownSysErrorError {
    const this_ = pinned(
      new GlobWalker<SyscallAccessor, Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>>(
        kept(pattern),
        /* endByteOfBasenameExcludingSpecialSyntax */ 0,
        /* basenameExcludingSpecialSyntaxComponentIdx */ 0,
        new Vec<Component>(),
        new Records<Shape>(),
        /* matchedPaths */ StringArrayHashMap.default2(),
        dot,
        absolute,
        kept(cwd),
        followSymlinks,
        /* followMatchedSymlinks */ false,
        errorOnBrokenSymlinks,
        onlyFiles,
        /* workbuf */ new Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>(),
        new Vec<FollowedLink>(),
        /* isIgnored */ ignoreFilterFn ?? dummyFilterFalse,
      ),
    );
    let thisLives = true;
    try {
      const ref = new Ref<u32>(this_.endByteOfBasenameExcludingSpecialSyntax);
      const ref2 = new Ref<u32>(this_.basenameExcludingSpecialSyntaxComponentIdx);
      globWalkerBuildPatternComponents(this_.patternComponents, this_.pattern, ref, ref2);
      this_.endByteOfBasenameExcludingSpecialSyntax = ref.value;
      this_.basenameExcludingSpecialSyntaxComponentIdx = ref2.value;
      const all = this_.patternComponents.all();
      for (let index = 0; index < all.length; index++) {
        all[index] = all[index].withIndex(index >>> 0);
        this_.componentShapes.push(Shape.of(all[index].patternSlice(this_.pattern)));
      }
      // copy arena after all allocations are successful
      thisLives = false;
      return this_;
    } finally {
      if (thisLives) dropGlobWalkerSyscallAccessorFalse(this_);
    }
  }

  walk(this: Pinned<GlobWalker<SyscallAccessor, Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>>>): true | ThrownSysErrorError {
    if (this.patternComponents.length === 0) return true;
    const iter = pinned(
      GlobWalkerIteratorDirEntryAccessorFalse.new<
        SyscallAccessor,
        Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>,
        Pinned<Dir>,
        SyscallDirIter
      >(this),
    );
    try {
      const err = iter.initDir();
      if (err instanceof ThrownSysErrorError) {
        const err2 = err.error;
        return new ThrownSysErrorError(err2);
      }
      // The paths are already put into self.matched_paths, which we use for the output,
      // so we don't need to do anything here
      for (;;) {
        const err = iter.next_2();
        if (err instanceof ThrownSysErrorError) {
          const err2 = err.error;
          return new ThrownSysErrorError(err2);
        }
        if (err === null) break;
      }
      return true;
    } finally {
      dropGlobWalkerIteratorSyscallAccessorFalse(iter);
    }
  }

  collapseDots(
    this: Pinned<GlobWalker<A, U>>,
    idx: u32,
    dirPath: Pinned<GenericPath<Pinned<HeapBackend>>>,
    encounteredDotDot: Ref<boolean>,
  ): u32 {
    let componentIdx: u32 = idx;
    for (;;) {
      if (componentIdx >= this.patternComponents.length) break;
      const component = this.patternComponents.room[componentIdx];
      const syntaxHint = component.syntaxHint;
      let dots: Bytes;
      if (syntaxHint === SyntaxHint.Dot) {
        dots = letters("/.");
      } else if (syntaxHint === SyntaxHint.DotBack) {
        encounteredDotDot.value = true;
        dots = letters("/..");
      } else {
        break;
      }
      // On Windows `//.` starts a device path.
      const hasSep = this.absolute && hasTrailingSep(dirPath.asSlice());
      const start = bitOf(zStrIsEmpty(dirPath.asSlice()) || hasSep);
      dirPath.extendFromSlice(cut(dots, start));
      componentIdx = (componentIdx + 1) >>> 0;
    }
    if (zStrLen(dirPath.asSlice()) >= MAX_PATH_BYTES) throw new ThrownSysErrorError(nameTooLong(dirPath.asSlice()));
    return componentIdx;
  }

  collapseSuccessiveDoubleWildcards(this: Pinned<GlobWalker<A, U>>, idx: u32): u32 {
    "use inline";
    let componentIdx: u32 = idx;
    // Collapse successive double wildcards
    while (
      (componentIdx + 1) >>> 0 < this.patternComponents.length &&
      this.patternComponents.room[(componentIdx + 1) >>> 0].syntaxHint === SyntaxHint.Double
    ) {
      componentIdx = (componentIdx + 1) >>> 0;
    }
    return componentIdx;
  }

  skipSpecialComponents(
    this: Pinned<GlobWalker<A, U>>,
    workItemIdx: u32,
    dirPath: Pinned<GenericPath<Pinned<HeapBackend>>>,
    encounteredDotDot: Ref<boolean>,
  ): u32 {
    const patternComponents = this.patternComponents.all();
    let componentIdx: u32 = workItemIdx;
    if (componentIdx < patternComponents.length) {
      // Skip `.` and `..` while also appending them to `dirPath`
      const syntaxHint = patternComponents[componentIdx].syntaxHint;
      componentIdx =
        syntaxHint === SyntaxHint.Dot || syntaxHint === SyntaxHint.DotBack
          ? this.collapseDots(componentIdx, dirPath, encounteredDotDot)
          : componentIdx;
    }
    if (componentIdx < patternComponents.length) {
      // Skip to the last `**` if there is a chain of them
      componentIdx =
        patternComponents[componentIdx].syntaxHint === SyntaxHint.Double
          ? this.collapseSuccessiveDoubleWildcards(componentIdx)
          : componentIdx;
    }
    return componentIdx;
  }

  matchPatternDir(
    this: Pinned<GlobWalker<A, U>>,
    pattern: Component,
    nextPattern: Component | null,
    entryName: Bytes,
    componentIdx: u32,
    isLast: boolean,
    add: Ref<boolean>,
  ): u32 | null {
    if (this.isIgnored(entryName)) return null;
    const hidden = !this.dot && globWalkerStartsWithDot(entryName);
    // Handle double wildcard `**`, this could possibly
    // propagate the `**` to the directory's children
    if (pattern.syntaxHint === SyntaxHint.Double) {
      // Stop the double wildcard if it matches the pattern afer it
      // Example: src/**/*.js
      // - Matches: src/bun.js/
      //            src/bun.js/foo/bar/baz.js
      if (!isLast && this.matchPatternImpl(nextPattern!, entryName)) {
        // But if the next pattern is the last
        // component, it should match and propagate the
        // double wildcard recursion to the directory's
        // children
        if ((componentIdx + 1) >>> 0 === this.patternComponents.length - 1) {
          add.value = true;
          // Matched via the explicit next segment; don't keep the
          // wildcard recursion alive through a hidden directory.
          if (hidden) return null;
          return 0;
        }
        // In the normal case skip over the next pattern
        // since we matched it, example:
        // BEFORE: src/**/node_modules/**/*.js
        //              ^
        //  AFTER: src/**/node_modules/**/*.js
        //                             ^
        return 2;
      }
      // `**` on its own does not match dotfiles without `dot: true`.
      if (hidden) return null;
      if (isLast) add.value = true;
      return 0;
    }
    // For non-`**` components the dot check lives in match_pattern_impl,
    // which lets patterns that explicitly start with `.` through.
    const matches = this.matchPatternImpl(pattern, entryName);
    if (matches) {
      if (isLast) {
        add.value = true;
        return null;
      }
      return 1;
    }
    return null;
  }

  /**
   * A file can only match if:
   * a) it matches against the last pattern, or
   * b) it matches the next pattern, provided the current
   *    pattern is a double wildcard and the next pattern is
   *    not a double wildcard
   *
   * Examples:
   * a -> `src/foo/index.ts` matches
   * b -> `src/** /*.ts` (on 2nd pattern) matches
   */
  matchPatternFile(
    this: Pinned<GlobWalker<A, U>>,
    entryName: Bytes,
    componentIdx: u32,
    isLast: boolean,
    pattern: Component,
    nextPattern: Component | null,
  ): boolean {
    if (pattern.trailingSep) return false;
    // Handle case b)
    if (!isLast)
      return (
        pattern.syntaxHint === SyntaxHint.Double &&
        (componentIdx + 1) >>> 0 === Math.max(this.patternComponents.length - 1, 0) &&
        nextPattern!.syntaxHint !== SyntaxHint.Double &&
        this.matchPatternImpl(nextPattern!, entryName)
      );
    // Handle case a)
    return this.matchPatternImpl(pattern, entryName);
  }

  matchPatternImpl(this: Pinned<GlobWalker<A, U>>, patternComponent: Component, filepath: Bytes): boolean {
    // A pattern segment that itself starts with a literal `.` opts into
    // matching dotfiles for that segment, regardless of the `dot` flag.
    if (!this.dot && globWalkerStartsWithDot(filepath) && !globWalkerStartsWithDot(patternComponent.patternSlice(this.pattern)))
      return false;
    if (this.isIgnored(filepath)) return false;
    switch (patternComponent.syntaxHint) {
      case SyntaxHint.Double:
      case SyntaxHint.Single:
        return true;
      case SyntaxHint.WildcardFilepath:
        return matchWildcardFilepath(patternComponent.patternSlice(this.pattern), filepath);
      case SyntaxHint.Literal:
        return matchWildcardLiteral(patternComponent.patternSlice(this.pattern), filepath);
      default:
        return this.matchPatternSlow(patternComponent, filepath);
    }
  }

  matchPatternSlow(this: Pinned<GlobWalker<A, U>>, patternComponent: Component, filepath: Bytes): boolean {
    return matchPrepared(
      patternComponent.patternSlice(this.pattern),
      this.componentShapes.room[patternComponent.index],
      filepath,
      Dots.Match,
    ).matches;
  }

  /** Create an empty ComponentSet sized for this pattern. */
  makeSet(this: Pinned<GlobWalker<A, U>>): AutoBitSet {
    "use inline";
    return autoBitSetInitEmpty(this.patternComponents.length);
  }

  singleSet(this: Pinned<GlobWalker<A, U>>, idx: u32): AutoBitSet {
    let s = this.makeSet();
    s = autoBitSetSet(s, idx);
    return copyAutoBitSet(s);
  }

  /**
   * Evaluate a directory entry against all active component indices.
   * Returns the child's active set (union of all recursion targets).
   * Sets `add` if any index says the directory itself is a match.
   */
  evalDir(this: Pinned<GlobWalker<A, U>>, active: AutoBitSet, entryName: Bytes, add: Ref<boolean>): AutoBitSet {
    let child = this.makeSet();
    const comps = this.patternComponents;
    const len = comps.length;
    const hidden = !this.dot && globWalkerStartsWithDot(entryName);
    const it = pinned(autoBitSetIterator(active));
    for (let i: usize | null = it.next(); i !== null; i = it.next()) {
      const pattern = comps.room[i];
      const nextPattern: Component | null = (i + 1) >>> 0 < len ? comps.room[(i + 1) >>> 0] : null;
      const isLast = i === (len - 1) >>> 0;
      let addThis: boolean = false;
      const ref = new Ref<boolean>(addThis);
      const bump = this.matchPatternDir(pattern, nextPattern, entryName, i, isLast, ref);
      addThis = ref.value;
      if (bump !== null) {
        child = autoBitSetSet(child, this.normalizeIdx((i + bump) >>> 0));
        // At `**/X` boundaries, keep the outer `**` alive unless
        // idx+2 is itself `**` (whose recursion already covers it)
        // or the entry is hidden (a `**` must not traverse dotdirs).
        if (bump === 2 && !hidden && comps.room[(i + 2) >>> 0].syntaxHint !== SyntaxHint.Double) child = autoBitSetSet(child, i);
      }
      if (addThis) add.value = true;
    }
    return copyAutoBitSet(child);
  }

  evalFile(this: Pinned<GlobWalker<A, U>>, active: AutoBitSet, entryName: Bytes): boolean {
    const comps = this.patternComponents;
    const len = comps.length;
    const it = pinned(autoBitSetIterator(active));
    for (let i: usize | null = it.next(); i !== null; i = it.next()) {
      const pattern = comps.room[i];
      const nextPattern: Component | null = (i + 1) >>> 0 < len ? comps.room[(i + 1) >>> 0] : null;
      const isLast = i === (len - 1) >>> 0;
      if (this.matchPatternFile(entryName, i, isLast, pattern, nextPattern)) return true;
    }
    return false;
  }

  evalImpl(this: Pinned<GlobWalker<A, U>>, active: AutoBitSet, entryName: Bytes): boolean {
    const comps = this.patternComponents;
    const it = pinned(autoBitSetIterator(active));
    for (let idx: usize | null = it.next(); idx !== null; idx = it.next()) {
      const comp = comps.room[idx];
      if (this.matchPatternImpl(comp, entryName)) return true;
      // Mirror match_pattern_dir's `**/X` peek so the SymLink/Unknown
      // pre-filter doesn't drop entries eval_dir would accept.
      if (comp.syntaxHint === SyntaxHint.Double && idx + 1 < comps.length && this.matchPatternImpl(comps.room[idx + 1], entryName))
        return true;
    }
    return false;
  }

  /**
   * Subset of `active` whose components are non-wildcard literals that
   * match `entryName`. Used to descend into a symlinked directory that the
   * pattern names explicitly even when `followSymlinks` is off.
   */
  evalLiteralSubset(this: Pinned<GlobWalker<A, U>>, active: AutoBitSet, entryName: Bytes): AutoBitSet {
    let subset = this.makeSet();
    const it = pinned(autoBitSetIterator(active));
    for (let idx: usize | null = it.next(); idx !== null; idx = it.next()) {
      const comp = this.patternComponents.room[idx];
      const syntaxHint = comp.syntaxHint;
      const mayFollow = syntaxHint === SyntaxHint.Literal || (syntaxHint !== SyntaxHint.Double && this.followMatchedSymlinks);
      if (mayFollow && this.matchPatternImpl(comp, entryName)) subset = autoBitSetSet(subset, idx);
    }
    return copyAutoBitSet(subset);
  }

  /** As npm's workspaces: `packages/*` has a member that is a link, `packages/**` does not go through one. */
  getFollowMatchedSymlinks(this: Pinned<GlobWalker<A, U>>): void {
    this.followMatchedSymlinks = true;
  }

  normalizeIdx(this: Pinned<GlobWalker<A, U>>, idx: u32): u32 {
    "use inline";
    if (idx < this.patternComponents.length && this.patternComponents.room[idx].syntaxHint === SyntaxHint.Double)
      return this.collapseSuccessiveDoubleWildcards(idx);
    return idx;
  }

  prepareMatchedPathSymlink(this: Pinned<GlobWalker<A, U>>, symlinkFullPath: Bytes): Bytes | null {
    // PERF: two lookups here (contains_key + insert); profile if hot.
    if (this.matchedPaths.containsKey(symlinkFullPath)) return null;
    const slice = kept(symlinkFullPath);
    this.matchedPaths.insert_2(slice, true);
    return slice;
  }

  prepareMatchedPath(this: Pinned<GlobWalker<A, U>>, entryName: Bytes, dirName: Bytes): Bytes | null {
    const nameMatchedPath = this.join(dirName, entryName);
    // PERF: two lookups here (contains_key + insert); profile if hot.
    if (this.matchedPaths.containsKey(nameMatchedPath)) return null;
    this.matchedPaths.insert_2(nameMatchedPath, true);
    // if SENTINEL { return name[0..name.len()-1 :0]; }
    return nameMatchedPath;
  }

  join(this: Pinned<GlobWalker<A, U>>, dir: Bytes, name: Bytes): Bytes {
    if (this.absolute) {
      const self = pinned(GenericPath.join([dir, name]));
      return dupeMatched(self.asSlice());
    }
    // Both stay as the pattern spells them: `name` can be `.`.
    const path = pinned(GenericPath.fromU8(dir));
    if (name.length !== 0) {
      path.pushTrailingSepHeapBackend();
      path.extendFromSlice(name);
    }
    return dupeMatched(path.asSlice());
  }

  pushSymlinkWorkItem(this: Pinned<GlobWalker<A, U>>, dirPath: Bytes, entryName: Bytes, active: AutoBitSet): void {
    const subdirEntryName = this.join(dirPath, entryName);
    const joined = workItemLogicalPath(subdirEntryName);
    const entryStart = joined.length - basename(joined).length;
    this.pushWorkItem(WorkItem.newSymlink(subdirEntryName, active, entryStart), null);
  }

  pushSymlinkWorkItemSyscallAccessor(this: Pinned<GlobWalker<A, U>>, dirPath: Bytes, entryName: Bytes, active: AutoBitSet): void {
    const subdirEntryName = this.join(dirPath, entryName);
    const joined = workItemLogicalPath(subdirEntryName);
    const entryStart = joined.length - basename(joined).length;
    this.pushWorkItemSyscallAccessor(WorkItem.newSymlink(subdirEntryName, active, entryStart), null);
  }

  /**
   * Single push site: snapshots the followed-link ancestor chain (and the
   * link `item` itself descends into) so the pop site can restore it.
   */
  pushWorkItem(this: Pinned<GlobWalker<A, U>>, workItem: Pinned<WorkItem<A, DirEntryHandle>>, followedLink: FollowedLink | null): void {
    "use inline";
    workItem.followedLinksLen = this.followedLinks.length;
    workItem.followedLink = followedLink;
    this.workbuf.push(workItem);
  }

  /**
   * Single push site: snapshots the followed-link ancestor chain (and the
   * link `item` itself descends into) so the pop site can restore it.
   */
  pushWorkItemSyscallAccessor(
    this: Pinned<GlobWalker<A, U>>,
    workItem: Pinned<WorkItem<A, Pinned<Dir>>>,
    followedLink: FollowedLink | null,
  ): void {
    "use inline";
    workItem.followedLinksLen = this.followedLinks.length;
    workItem.followedLink = followedLink;
    this.workbuf.push(workItem);
  }

  /**
   * Identify `Pending` ancestors in place (each is stat'd at most once) so
   * the chain can be compared by `(stDev, stIno)`. Only called when a
   * nested followed link actually needs the comparison.
   */
  resolvePendingFollowedLinks<AClass extends { statat(handle: V, path_: Bytes): Stat }, V>(
    this: Pinned<GlobWalker<A, U>>,
    cwdFd: V,
    classOfA: AClass,
  ): void {
    const all = this.followedLinks.all();
    for (let i = 0; i < all.length; i++) {
      const item = all[i];
      if (item.kind === FollowedLinkKind.Pending) {
        const path = item.value;
        const result = caught((): Pinned<Stat> => classOfA.statat(cwdFd, zBoxAsZstr(path)), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError)) {
          const target = pinned(result.copy());
          all[i] = { kind: FollowedLinkKind.Target, value: target.copy() } as FollowedLink;
        }
      }
    }
  }

  /**
   * `followedLinks` holds exactly the ancestor chain of the work item
   * being processed, so a match means descending re-enters it.
   */
  isFollowedLinkCycle(this: Pinned<GlobWalker<A, U>>, target: FollowedLink): boolean {
    "use inline";
    return this.followedLinks.all().some(x => followedLinkSameTarget(x, target));
  }

  /**
   * Returns the record to attach to the descent's work item, or `null` when
   * `target` is already on the followed-link ancestor chain (a cycle).
   */
  checkFollowedLink(this: Pinned<GlobWalker<A, U>>, target: FollowedLink): FollowedLink | null {
    "use inline";
    if (this.isFollowedLinkCycle(target)) return null;
    return target;
  }

  /**
   * Accessors with `Accessor.ENTRY_KIND_FOLLOWS_SYMLINKS` report a
   * symlinked directory as `Directory`, so it never reaches the Symlink
   * work-item arm's ancestor check; run the same check here on the
   * accessor's already-resolved target (no extra syscall).
   */
  shouldDescendResolvedDir<AClass extends { readonly ENTRY_KIND_FOLLOWS_SYMLINKS: true | boolean }>(
    this: Pinned<GlobWalker<A, U>>,
    entrySymlinkTarget: Bytes | null,
    followedLink: Ref<FollowedLink | null>,
    classOfA: AClass,
  ): boolean {
    if (!classOfA.ENTRY_KIND_FOLLOWS_SYMLINKS) return true;
    if (entrySymlinkTarget === null) return true;
    const link = this.checkFollowedLink({ kind: FollowedLinkKind.RealPath, value: kept(entrySymlinkTarget) });
    if (link !== null) {
      followedLink.value = link as FollowedLink | null;
      return true;
    }
    return false;
  }
}

/**
 * The glob walker references the .directory.path so its not safe to
 * copy/move this
 */
export const enum IterStateKind {
  /** Pops the next item off the work stack */
  GetNext,
  /** Currently iterating over a directory */
  Directory,
  /**
   * Two particular cases where this is used:
   *
   * 1. A pattern with no special glob syntax was supplied, for example: `/Users/zackradisic/foo/bar`
   *
   *    In that case, the mere existence of the file/dir counts as a match, so we can eschew directory
   *    iterating and walking for a simple stat call to the path.
   *
   * 2. Pattern ending in literal optimization
   *
   *    With a pattern like: `packages/** /package.json`, once the iteration component index reaches
   *    the final component, which is a literal string ("package.json"), we can similarly make a
   *    single stat call to complete the pattern.
   */
  Matched,
}
export type IterState<A, U, V> =
  | { readonly kind: IterStateKind.GetNext }
  | { readonly kind: IterStateKind.Directory; readonly value: Pinned<Directory<A, U, V>> }
  | { readonly kind: IterStateKind.Matched; readonly value: Bytes };

export class Directory<A, U, V> implements Value {
  constructor(
    /** `null` is the iterator's `cwdFd`. */
    readonly fd: U | null,
    readonly iter: Inline<Pinned<V>>,
    readonly path: Inline<Pinned<GenericPath<Pinned<HeapBackend>>>>,
    /**
     * Active component indices. Multiple indices mean one readdir
     * evaluates all of them instead of revisiting the directory.
     */
    readonly active: AutoBitSet,
  ) {}
}

export class GlobWalkerIteratorDirEntryAccessorFalse<A, U extends ListLike<unknown>, V, W> implements Value {
  constructor(
    public walker: Pinned<GlobWalker<A, U>>,
    public iterState: IterState<A, V, W>,
    /** `init` opens it unless there is nothing to walk. */
    public cwdFd: V | null,
  ) {}

  static new<A, U extends ListLike<unknown>, V, W>(walker: Pinned<GlobWalker<A, U>>): GlobWalkerIteratorDirEntryAccessorFalse<A, U, V, W> {
    "use inline";
    return new GlobWalkerIteratorDirEntryAccessorFalse<A, U, V, W>(walker, { kind: IterStateKind.GetNext }, null);
  }

  init(this: Pinned<GlobWalkerIteratorDirEntryAccessorFalse<A, U, DirEntryHandle, DirEntryDirIter>>): true | ThrownSysErrorError {
    let wasAbsolute: boolean = false;
    let rootWorkItem: Pinned<WorkItem<A, DirEntryHandle>>;
    if (!isAbsolute(this.walker.pattern)) {
      rootWorkItem = WorkItem.new(kept(this.walker.cwd), this.walker.singleSet(0), WorkItemKind.Directory);
    } else {
      wasAbsolute = true;
      let pathWithoutSpecialSyntax = cut(this.walker.pattern, 0, this.walker.endByteOfBasenameExcludingSpecialSyntax);
      let startingComponentIdx: u32 = this.walker.basenameExcludingSpecialSyntaxComponentIdx;
      // In the above branch, if `starting_component_idx >= pattern_components.len` then
      // it should also mean that `end_byte_of_basename_excluding_special_syntax >= pattern.len`
      //
      // So if we see that `endByteOfBasenameExcludingSpecialSyntax < this.walker.pattern.len` we
      // miscalculated the values
      if (pathWithoutSpecialSyntax.length === 0) {
        pathWithoutSpecialSyntax = !IS_MAC ? letters("/") : root(this.walker.cwd);
      } else {
        // Skip the components associated with the literal path
        startingComponentIdx = (startingComponentIdx + 1) >>> 0;
        // This means we got a pattern without any special glob syntax, for example:
        // `/Users/zackradisic/foo/bar`
        //
        // In that case we don't need to do any walking and can just open up the FS entry
        if (startingComponentIdx >= this.walker.patternComponents.length) {
          // Matched-path payload must respect SENTINEL. The open()
          // probe always needs a NUL — use a separate `ZBox` for it so
          // SENTINEL=false matched paths don't carry a spurious 0x00.
          const path = dupeMatched(pathWithoutSpecialSyntax);
          const pathz = zBoxFromBytes(pathWithoutSpecialSyntax);
          const e = DirEntryAccessor.open(zBoxAsZstr(pathz));
          if (e instanceof ThrownSysErrorError) {
            const e2 = e.error;
            if (e2.getErrno() !== SystemErrno.ENOTDIR) {
              // Doesn't exist
              if (e2.getErrno() === SystemErrno.ENOENT) {
                this.iterState = { kind: IterStateKind.GetNext } as IterState<A, DirEntryHandle, DirEntryDirIter>;
                return true;
              }
              return new ThrownSysErrorError(e2.withPath(path));
            }
          }
          this.iterState = { kind: IterStateKind.Matched, value: path } as IterState<A, DirEntryHandle, DirEntryDirIter>;
          return true;
        }
      }
      rootWorkItem = WorkItem.new(kept(pathWithoutSpecialSyntax), this.walker.singleSet(startingComponentIdx), WorkItemKind.Directory);
    }
    const rootPath = rootWorkItem.path;
    if (rootPath.length >= MAX_PATH_BYTES) return new ThrownSysErrorError(nameTooLong(rootPath));
    const self = pinned(GenericPath.fromU8(rootPath));
    const err = DirEntryAccessor.open(self.asSlice());
    if (err instanceof ThrownSysErrorError) {
      const err2 = err.error;
      return new ThrownSysErrorError(err2.withPath(rootPath));
    }
    this.cwdFd = err as DirEntryHandle | null;
    const trans = wasAbsolute ? this.transitionToDirIterState(rootWorkItem, false) : this.transitionToDirIterState(rootWorkItem, true);
    if (trans instanceof ThrownSysErrorError) {
      const err = trans.error;
      return new ThrownSysErrorError(err);
    }
    return true;
  }

  initDir(this: Pinned<GlobWalkerIteratorDirEntryAccessorFalse<A, U, Pinned<Dir>, SyscallDirIter>>): true | ThrownSysErrorError {
    let wasAbsolute: boolean = false;
    let rootWorkItem: Pinned<WorkItem<A, Pinned<Dir>>>;
    if (!isAbsolute(this.walker.pattern)) {
      rootWorkItem = WorkItem.new(kept(this.walker.cwd), this.walker.singleSet(0), WorkItemKind.Directory);
    } else {
      wasAbsolute = true;
      let pathWithoutSpecialSyntax = cut(this.walker.pattern, 0, this.walker.endByteOfBasenameExcludingSpecialSyntax);
      let startingComponentIdx: u32 = this.walker.basenameExcludingSpecialSyntaxComponentIdx;
      // In the above branch, if `starting_component_idx >= pattern_components.len` then
      // it should also mean that `end_byte_of_basename_excluding_special_syntax >= pattern.len`
      //
      // So if we see that `endByteOfBasenameExcludingSpecialSyntax < this.walker.pattern.len` we
      // miscalculated the values
      if (pathWithoutSpecialSyntax.length === 0) {
        pathWithoutSpecialSyntax = !IS_MAC ? letters("/") : root(this.walker.cwd);
      } else {
        // Skip the components associated with the literal path
        startingComponentIdx = (startingComponentIdx + 1) >>> 0;
        // This means we got a pattern without any special glob syntax, for example:
        // `/Users/zackradisic/foo/bar`
        //
        // In that case we don't need to do any walking and can just open up the FS entry
        if (startingComponentIdx >= this.walker.patternComponents.length) {
          // Matched-path payload must respect SENTINEL. The open()
          // probe always needs a NUL — use a separate `ZBox` for it so
          // SENTINEL=false matched paths don't carry a spurious 0x00.
          const path = dupeMatched(pathWithoutSpecialSyntax);
          const pathz = zBoxFromBytes(pathWithoutSpecialSyntax);
          const held = SyscallAccessor.open(zBoxAsZstr(pathz));
          try {
            if (held instanceof ThrownSysErrorError) {
              const e = held.error;
              if (e.getErrno() !== SystemErrno.ENOTDIR) {
                // Doesn't exist
                if (e.getErrno() === SystemErrno.ENOENT) {
                  const next: IterState<A, Pinned<Dir>, SyscallDirIter> = { kind: IterStateKind.GetNext } as IterState<
                    A,
                    Pinned<Dir>,
                    SyscallDirIter
                  >;
                  dropIterStateSyscallAccessor(this.iterState);
                  this.iterState = next;
                  return true;
                }
                return new ThrownSysErrorError(e.withPath(path));
              }
            }
          } finally {
            if (!(held instanceof ThrownSysErrorError)) held.drop();
          }
          const next: IterState<A, Pinned<Dir>, SyscallDirIter> = { kind: IterStateKind.Matched, value: path } as IterState<
            A,
            Pinned<Dir>,
            SyscallDirIter
          >;
          dropIterStateSyscallAccessor(this.iterState);
          this.iterState = next;
          return true;
        }
      }
      rootWorkItem = WorkItem.new(kept(pathWithoutSpecialSyntax), this.walker.singleSet(startingComponentIdx), WorkItemKind.Directory);
    }
    let xLives = true;
    try {
      const rootPath = rootWorkItem.path;
      if (rootPath.length >= MAX_PATH_BYTES) return new ThrownSysErrorError(nameTooLong(rootPath));
      const self = pinned(GenericPath.fromU8(rootPath));
      const err = SyscallAccessor.open(self.asSlice());
      if (err instanceof ThrownSysErrorError) {
        const err2 = err.error;
        return new ThrownSysErrorError(err2.withPath(rootPath));
      }
      const fd = err;
      let errLives = true;
      let cwdFd: Pinned<Dir>;
      try {
        errLives = false;
        cwdFd = err;
      } finally {
        if (errLives) fd.drop();
      }
      const old = this.cwdFd;
      if (old !== null) old.drop();
      this.cwdFd = cwdFd;
      let trans: true | ThrownSysErrorError;
      if (wasAbsolute) {
        xLives = false;
        trans = this.transitionToDirIterStateDir(rootWorkItem, false);
      } else {
        xLives = false;
        trans = this.transitionToDirIterStateDir(rootWorkItem, true);
      }
      if (trans instanceof ThrownSysErrorError) {
        const err = trans.error;
        return new ThrownSysErrorError(err);
      }
      return true;
    } finally {
      if (xLives) dropWorkItemSyscallAccessor(rootWorkItem);
    }
  }

  transitionToDirIterState<ROOT extends Exact<boolean>>(
    this: Pinned<GlobWalkerIteratorDirEntryAccessorFalse<A, U, DirEntryHandle, DirEntryDirIter>>,
    workItem: Pinned<WorkItem<A, DirEntryHandle>>,
    root: ROOT,
  ): true | ThrownSysErrorError {
    // For SENTINEL=true, `MatchedPath`-derived WorkItem paths carry a trailing
    // NUL in their `.len()`; the logical path drops it (see `workItemLogicalPath`).
    const workItemPath = workItemLogicalPath(workItem.path);
    const dirPath = pinned(GenericPath.new());
    if (!root || this.walker.absolute) {
      if (workItemPath.length >= MAX_PATH_BYTES) return new ThrownSysErrorError(nameTooLong(workItemPath));
      dirPath.setHeapBackend(workItemPath);
    }
    let hadDotDot: boolean = false;
    // Single-index sets (the initial WorkItem) may point to Dot/DotBack
    // or collapsible `**` runs. Multi-index sets only arise mid-traversal
    // after `**/X` boundaries and are already past any Dots.
    let active: AutoBitSet;
    if (autoBitSetCount(workItem.active) === 1) {
      const single = autoBitSetFindFirstSet(workItem.active)!;
      let i: u32 | ThrownSysErrorError;
      try {
        const ref = new Ref<boolean>(hadDotDot);
        try {
          i = this.walker.skipSpecialComponents(single, dirPath, ref);
        } finally {
          hadDotDot = ref.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        i = e;
      }
      if (i instanceof ThrownSysErrorError) return new ThrownSysErrorError(i.error);
      if (i >= this.walker.patternComponents.length) {
        this.iterState = { kind: IterStateKind.GetNext } as IterState<A, DirEntryHandle, DirEntryDirIter>;
        return true;
      }
      active = this.walker.singleSet(i);
    } else {
      // Multi-index sets are already normalized by eval_dir.
      active = copyAutoBitSet(workItem.active);
    }
    const cwdFd = this.cwdFd!;
    const workItemOpened = workItem.fd;
    let opened: DirEntryHandle | null;
    if (workItemOpened === null && (!root || hadDotDot)) {
      const err = DirEntryAccessor.openat(cwdFd, dirPath.asSlice());
      if (err instanceof ThrownSysErrorError) {
        const err2 = err.error;
        return new ThrownSysErrorError(err2.withPath(dirPath.asSlice()));
      }
      opened = err;
    } else {
      opened = workItemOpened;
    }
    const fd = opened ?? cwdFd;
    // Literal-tail optimization: if the only active index is the last
    // component and it is a Literal, statat() instead of iterating.
    // Skip for multi-index masks since each index has different needs.
    if (autoBitSetCount(active) === 1) {
      const idx = autoBitSetFindFirstSet(active)!;
      if (
        idx === Math.max(this.walker.patternComponents.length - 1, 0) &&
        this.walker.patternComponents.room[idx].syntaxHint === SyntaxHint.Literal
      ) {
        const pathz = zBoxFromBytes(this.walker.patternComponents.room[idx].patternSlice(this.walker.pattern));
        const result = caught((): Pinned<Stat> => DirEntryAccessor.statat(fd, zBoxAsZstr(pathz)), ThrownSysErrorError);
        if (result instanceof ThrownSysErrorError) {
          const e_ = result.error;
          if (e_.getErrno() === SystemErrno.ENOENT) {
            this.iterState = { kind: IterStateKind.GetNext } as IterState<A, DirEntryHandle, DirEntryDirIter>;
            return true;
          }
          const fullPath = this.walker.join(dirPath.asSlice(), zBoxAsBytes(pathz));
          return new ThrownSysErrorError(e_.withPath(fullPath));
        }
        const stat = pinned(result.copy());
        const statResult = pinned(stat.copy());
        const mode = statResult.stMode;
        const matches = (ISDIR(mode) && !this.walker.onlyFiles) || ISREG(mode) || !this.walker.onlyFiles;
        if (matches) {
          const path = this.walker.prepareMatchedPath(zBoxAsBytes(pathz), dirPath.asSlice());
          if (path !== null) this.iterState = { kind: IterStateKind.Matched, value: path } as IterState<A, DirEntryHandle, DirEntryDirIter>;
          else this.iterState = { kind: IterStateKind.GetNext } as IterState<A, DirEntryHandle, DirEntryDirIter>;
        } else {
          this.iterState = { kind: IterStateKind.GetNext } as IterState<A, DirEntryHandle, DirEntryDirIter>;
        }
        return true;
      }
    }
    const iterator = pinned(DirEntryDirIter.iterate(fd));
    // computeNtFilter operates on a single pattern component.
    // When multiple indices are active (e.g. after `**`), the
    // kernel filter could hide entries needed by other indices,
    // so skip it. The filter is purely an optimization;
    // matchPatternImpl still runs for correctness.
    this.iterState = {
      kind: IterStateKind.Directory,
      value: new Directory<A, DirEntryHandle, DirEntryDirIter>(/* fd */ opened, iterator.moved(), dirPath.moved(), copyAutoBitSet(active)),
    } as IterState<A, DirEntryHandle, DirEntryDirIter>;
    return true;
  }

  transitionToDirIterStateDir<ROOT extends Exact<boolean>>(
    this: Pinned<GlobWalkerIteratorDirEntryAccessorFalse<A, U, Pinned<Dir>, SyscallDirIter>>,
    workItem: Pinned<WorkItem<A, Pinned<Dir>>>,
    root: ROOT,
  ): true | ThrownSysErrorError {
    let workItemPartLives = true;
    try {
      // For SENTINEL=true, `MatchedPath`-derived WorkItem paths carry a trailing
      // NUL in their `.len()`; the logical path drops it (see `workItemLogicalPath`).
      const workItemPath = workItemLogicalPath(workItem.path);
      const dirPath = pinned(GenericPath.new());
      if (!root || this.walker.absolute) {
        if (workItemPath.length >= MAX_PATH_BYTES) return new ThrownSysErrorError(nameTooLong(workItemPath));
        dirPath.setHeapBackend(workItemPath);
      }
      let hadDotDot: boolean = false;
      // Single-index sets (the initial WorkItem) may point to Dot/DotBack
      // or collapsible `**` runs. Multi-index sets only arise mid-traversal
      // after `**/X` boundaries and are already past any Dots.
      let active: AutoBitSet;
      if (autoBitSetCount(workItem.active) === 1) {
        const single = autoBitSetFindFirstSet(workItem.active)!;
        let i: u32 | ThrownSysErrorError;
        try {
          const ref = new Ref<boolean>(hadDotDot);
          try {
            i = this.walker.skipSpecialComponents(single, dirPath, ref);
          } finally {
            hadDotDot = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          i = e;
        }
        if (i instanceof ThrownSysErrorError) return new ThrownSysErrorError(i.error);
        if (i >= this.walker.patternComponents.length) {
          const next: IterState<A, Pinned<Dir>, SyscallDirIter> = { kind: IterStateKind.GetNext } as IterState<
            A,
            Pinned<Dir>,
            SyscallDirIter
          >;
          dropIterStateSyscallAccessor(this.iterState);
          this.iterState = next;
          return true;
        }
        active = this.walker.singleSet(i);
      } else {
        // Multi-index sets are already normalized by eval_dir.
        active = copyAutoBitSet(workItem.active);
      }
      const cwdFd = this.cwdFd!;
      const workItemOpened = workItem.fd;
      let opened: Pinned<Dir> | null;
      if (workItemOpened === null && (!root || hadDotDot)) {
        const fd = SyscallAccessor.openat(cwdFd, dirPath.asSlice());
        if (fd instanceof ThrownSysErrorError) {
          const err2 = fd.error;
          return new ThrownSysErrorError(err2.withPath(dirPath.asSlice()));
        }
        opened = fd;
      } else {
        workItemPartLives = false;
        opened = workItemOpened;
      }
      const opened2: Pinned<Dir> | null = opened;
      let openedLives = true;
      try {
        const fd = opened ?? cwdFd;
        // Literal-tail optimization: if the only active index is the last
        // component and it is a Literal, statat() instead of iterating.
        // Skip for multi-index masks since each index has different needs.
        if (autoBitSetCount(active) === 1) {
          const idx = autoBitSetFindFirstSet(active)!;
          if (
            idx === Math.max(this.walker.patternComponents.length - 1, 0) &&
            this.walker.patternComponents.room[idx].syntaxHint === SyntaxHint.Literal
          ) {
            const pathz = zBoxFromBytes(this.walker.patternComponents.room[idx].patternSlice(this.walker.pattern));
            const result = caught((): Pinned<Stat> => SyscallAccessor.statat(fd, zBoxAsZstr(pathz)), ThrownSysErrorError);
            if (result instanceof ThrownSysErrorError) {
              const e_ = result.error;
              if (e_.getErrno() === SystemErrno.ENOENT) {
                const next: IterState<A, Pinned<Dir>, SyscallDirIter> = { kind: IterStateKind.GetNext } as IterState<
                  A,
                  Pinned<Dir>,
                  SyscallDirIter
                >;
                dropIterStateSyscallAccessor(this.iterState);
                this.iterState = next;
                return true;
              }
              const fullPath = this.walker.join(dirPath.asSlice(), zBoxAsBytes(pathz));
              return new ThrownSysErrorError(e_.withPath(fullPath));
            }
            const stat = pinned(result.copy());
            const statResult = pinned(stat.copy());
            const mode = statResult.stMode;
            const matches = (ISDIR(mode) && !this.walker.onlyFiles) || ISREG(mode) || !this.walker.onlyFiles;
            if (matches) {
              const path = this.walker.prepareMatchedPath(zBoxAsBytes(pathz), dirPath.asSlice());
              if (path !== null) {
                const next: IterState<A, Pinned<Dir>, SyscallDirIter> = { kind: IterStateKind.Matched, value: path } as IterState<
                  A,
                  Pinned<Dir>,
                  SyscallDirIter
                >;
                dropIterStateSyscallAccessor(this.iterState);
                this.iterState = next;
              } else {
                const next: IterState<A, Pinned<Dir>, SyscallDirIter> = { kind: IterStateKind.GetNext } as IterState<
                  A,
                  Pinned<Dir>,
                  SyscallDirIter
                >;
                dropIterStateSyscallAccessor(this.iterState);
                this.iterState = next;
              }
            } else {
              const next: IterState<A, Pinned<Dir>, SyscallDirIter> = { kind: IterStateKind.GetNext } as IterState<
                A,
                Pinned<Dir>,
                SyscallDirIter
              >;
              dropIterStateSyscallAccessor(this.iterState);
              this.iterState = next;
            }
            return true;
          }
        }
        const iterator = pinned(SyscallDirIter.iterate(fd));
        // computeNtFilter operates on a single pattern component.
        // When multiple indices are active (e.g. after `**`), the
        // kernel filter could hide entries needed by other indices,
        // so skip it. The filter is purely an optimization;
        // matchPatternImpl still runs for correctness.
        openedLives = false;
        const next: IterState<A, Pinned<Dir>, SyscallDirIter> = {
          kind: IterStateKind.Directory,
          value: new Directory<A, Pinned<Dir>, SyscallDirIter>(/* fd */ opened, iterator.moved(), dirPath.moved(), copyAutoBitSet(active)),
        };
        dropIterStateSyscallAccessor(this.iterState);
        this.iterState = next;
        return true;
      } finally {
        if (openedLives) {
          if (opened2 !== null) opened2.drop();
        }
      }
    } finally {
      if (workItemPartLives) {
        if (workItem.fd !== null) workItem.fd.drop();
      }
    }
  }

  /** Whether the walk followed a symlink to reach the directory that contains the latest match. */
  followedLink(this: Pinned<GlobWalkerIteratorDirEntryAccessorFalse<A, U, V, W>>): boolean {
    return this.walker.followedLinks.length !== 0;
  }

  next(
    this: Pinned<GlobWalkerIteratorDirEntryAccessorFalse<DirEntryAccessor, U, DirEntryHandle, DirEntryDirIter>>,
  ): Bytes | null | ThrownSysErrorError {
    for (;;) {
      const iterState = this.iterState;
      switch (iterState.kind) {
        case IterStateKind.Matched: {
          const iterState = this.iterState;
          this.iterState = { kind: IterStateKind.GetNext } as IterState<DirEntryAccessor, DirEntryHandle, DirEntryDirIter>;
          if (iterState.kind !== IterStateKind.Matched) unreachable();
          const path = iterState.value;
          return path;
        }
        case IterStateKind.GetNext: {
          // Done
          if (this.walker.workbuf.length === 0) return null;
          const workItem = pinned(this.walker.workbuf.pop()) as Pinned<WorkItem<DirEntryAccessor, DirEntryHandle>>;
          // The workbuf is LIFO, so `followedLinksLen` restores the
          // exact followed-link ancestor chain of this work item.
          this.walker.followedLinks.truncate(workItem.followedLinksLen);
          const link = workItem.followedLink;
          workItem.followedLink = null as FollowedLink | null;
          if (link !== null) this.walker.followedLinks.push(link);
          if (workItem.kind === WorkItemKind.Directory) {
            const err = this.transitionToDirIterState(workItem, false);
            if (err instanceof ThrownSysErrorError) {
              const err2 = err.error;
              return new ThrownSysErrorError(err2);
            }
            continue;
          }
          // For SENTINEL=true the joined symlink path carries a trailing
          // NUL in `.len()`; drop it (see `workItemLogicalPath`) so the
          // NUL re-written at `[len]` below isn't left embedded in the path.
          const workItemPath = workItemLogicalPath(workItem.path);
          if (workItemPath.length >= MAX_PATH_BYTES) return new ThrownSysErrorError(nameTooLong(workItemPath));
          const symlinkFullPath = pinned(GenericPath.fromU8(workItemPath));
          const entryStart = workItem.entryStart;
          let hasDotDot: boolean = false;
          const walker = this.walker;
          let active: AutoBitSet;
          if (autoBitSetCount(workItem.active) === 1) {
            const single = autoBitSetFindFirstSet(workItem.active)!;
            let i: u32 | ThrownSysErrorError;
            try {
              const ref = new Ref<boolean>(hasDotDot);
              try {
                i = walker.skipSpecialComponents(single, symlinkFullPath, ref);
              } finally {
                hasDotDot = ref.value;
              }
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              i = e;
            }
            if (i instanceof ThrownSysErrorError) return new ThrownSysErrorError(i.error);
            if (i >= walker.patternComponents.length) {
              this.iterState = { kind: IterStateKind.GetNext } as IterState<DirEntryAccessor, DirEntryHandle, DirEntryDirIter>;
              continue;
            }
            active = walker.singleSet(i);
          } else {
            active = copyAutoBitSet(workItem.active);
          }
          const symlinkFullPathZ = symlinkFullPath.asSlice();
          const entryName = cut(symlinkFullPathZ, entryStart);
          this.iterState = { kind: IterStateKind.GetNext } as IterState<DirEntryAccessor, DirEntryHandle, DirEntryDirIter>;
          const cwdFd = this.cwdFd!;
          const err = DirEntryAccessor.openat(cwdFd, symlinkFullPathZ);
          let maybeDirFd: DirEntryHandle | null;
          if (err instanceof ThrownSysErrorError) {
            const err2 = err.error;
            if (err2.getErrno() === SystemErrno.ENOTDIR) {
              maybeDirFd = null;
            } else {
              if (this.walker.errorOnBrokenSymlinks) return new ThrownSysErrorError(err2.withPath(symlinkFullPathZ));
              if (!this.walker.onlyFiles && this.walker.evalFile(active, entryName)) {
                const p = this.walker.prepareMatchedPathSymlink(symlinkFullPathZ);
                if (p !== null) return p;
                continue;
              }
              continue;
            }
          } else {
            maybeDirFd = err;
          }
          if (maybeDirFd === null) {
            // Symlink target is a file
            if (this.walker.evalFile(active, entryName)) {
              const p = this.walker.prepareMatchedPathSymlink(symlinkFullPathZ);
              if (p !== null) return p;
              continue;
            }
            continue;
          }
          const dirFd = maybeDirFd;
          let addDir: boolean = false;
          const ref = new Ref<boolean>(addDir);
          const child = this.walker.evalDir(active, entryName, ref);
          addDir = ref.value;
          let followedLink: FollowedLink | null = null as FollowedLink | null;
          let descend = autoBitSetCount(child) !== 0;
          if (descend) {
            if (this.walker.followedLinks.length === 0) {
              // No followed ancestor exists, so this descent
              // cannot be a cycle: defer identifying the target
              // (record its logical path) so the walk performs
              // no stat unless a nested followed link needs it.
              followedLink = { kind: FollowedLinkKind.Pending, value: zStrToZbox(symlinkFullPathZ) } as FollowedLink | null;
              descend = true;
            } else {
              const statResult = caught((): Pinned<Stat> => DirEntryAccessor.statat(dirFd, Z), ThrownSysErrorError);
              if (!(statResult instanceof ThrownSysErrorError)) {
                const target = pinned(statResult.copy());
                this.walker.resolvePendingFollowedLinks(cwdFd, DirEntryAccessor);
                const link = this.walker.checkFollowedLink({
                  kind: FollowedLinkKind.Target,
                  value: target.copy(),
                });
                if (link !== null) {
                  followedLink = link as FollowedLink | null;
                  descend = true;
                } else {
                  descend = false;
                }
              } else {
                descend = true;
              }
            }
          }
          if (descend) this.walker.pushWorkItem(WorkItem.newWithFd(workItem.path, child, WorkItemKind.Directory, dirFd), followedLink);
          if (addDir && !this.walker.onlyFiles) {
            const p = this.walker.prepareMatchedPathSymlink(symlinkFullPathZ);
            if (p !== null) return p;
            continue;
          }
          continue;
        }
        case IterStateKind.Directory: {
          const dir = iterState.value;
          const result = caught(() => dir.iter.next(), ThrownSysErrorError);
          if (result instanceof ThrownSysErrorError) {
            const err = result.error;
            const err2 = err.withPath(dir.path.asSlice());
            this.iterState = { kind: IterStateKind.GetNext } as IterState<DirEntryAccessor, DirEntryHandle, DirEntryDirIter>;
            return new ThrownSysErrorError(err2);
          }
          const ent = result;
          if (ent === null) {
            this.iterState = { kind: IterStateKind.GetNext } as IterState<DirEntryAccessor, DirEntryHandle, DirEntryDirIter>;
            continue;
          }
          const entryName = ent.name;
          // A closure: an entry that does not match needs no bounds check.
          const active = autoBitSetClone(dir.active);
          switch (ent.kind) {
            case FileKind.File:
              if (this.walker.evalFile(active, entryName)) {
                const prepared = this.walker.prepareMatchedPath(entryName, dir.path.asSlice());
                if (prepared !== null) return prepared;
                continue;
              }
              continue;
            case FileKind.Directory: {
              let addDir: boolean = false;
              const ref = new Ref<boolean>(addDir);
              const child = this.walker.evalDir(active, entryName, ref);
              addDir = ref.value;
              if (autoBitSetCount(child) !== 0) {
                let followedLink: FollowedLink | null = null as FollowedLink | null;
                const ref = new Ref<FollowedLink | null>(followedLink);
                const shouldDescendResolvedDir = this.walker.shouldDescendResolvedDir(ent.symlinkTarget, ref, DirEntryAccessor);
                followedLink = ref.value;
                if (shouldDescendResolvedDir) {
                  const subdirEntryName = this.walker.join(dir.path.asSlice(), entryName);
                  this.walker.pushWorkItem(WorkItem.new(subdirEntryName, child, WorkItemKind.Directory), followedLink);
                }
              }
              if (addDir && !this.walker.onlyFiles) {
                const preparedPath = this.walker.prepareMatchedPath(entryName, dir.path.asSlice());
                if (preparedPath !== null) return preparedPath;
                continue;
              }
              continue;
            }
            case FileKind.SymLink: {
              // Follow the link when follow_symlinks is enabled, or
              // when the pattern names this segment literally. The
              // followSymlinks option governs wildcard traversal,
              // not explicitly-spelled path segments.
              let followActive: AutoBitSet | null;
              if (this.walker.followSymlinks) {
                followActive = this.walker.evalImpl(active, entryName) ? autoBitSetClone(active) : null;
              } else {
                const subset = this.walker.evalLiteralSubset(active, entryName);
                followActive = autoBitSetCount(subset) !== 0 ? copyAutoBitSet(subset) : null;
              }
              if (followActive !== null) {
                const followActive2 = copyAutoBitSet(followActive);
                this.walker.pushSymlinkWorkItem(dir.path.asSlice(), entryName, followActive2);
                continue;
              }
              if (this.walker.onlyFiles) continue;
              if (this.walker.evalFile(active, entryName)) {
                const preparedPath = this.walker.prepareMatchedPath(entryName, dir.path.asSlice());
                if (preparedPath !== null) return preparedPath;
                continue;
              }
              continue;
            }
            case FileKind.Unknown: {
              if (!this.walker.evalImpl(active, entryName)) continue;
              const nameZ = zBoxFromBytes(entryName);
              const dirFd = dir.fd ?? this.cwdFd;
              const statResult = caught((): Pinned<Stat> => DirEntryAccessor.lstatat(dirFd!, zBoxAsZstr(nameZ)), ThrownSysErrorError);
              if (statResult instanceof ThrownSysErrorError) continue;
              const st = pinned(statResult.copy());
              const realKind = kindFromMode(st.stMode);
              switch (realKind) {
                case FileKind.File:
                  if (this.walker.evalFile(active, entryName)) {
                    const prepared = this.walker.prepareMatchedPath(entryName, dir.path.asSlice());
                    if (prepared !== null) return prepared;
                    continue;
                  }
                  break;
                case FileKind.Directory: {
                  // `lstatat` never reports a symlinked directory as
                  // `Directory`, so no followed-link check is needed here.
                  let addDir: boolean = false;
                  const ref = new Ref<boolean>(addDir);
                  const child = this.walker.evalDir(active, entryName, ref);
                  addDir = ref.value;
                  if (autoBitSetCount(child) !== 0) {
                    const subdirEntryName = this.walker.join(dir.path.asSlice(), entryName);
                    this.walker.pushWorkItem(WorkItem.new(subdirEntryName, child, WorkItemKind.Directory), null);
                  }
                  if (addDir && !this.walker.onlyFiles) {
                    const preparedPath = this.walker.prepareMatchedPath(entryName, dir.path.asSlice());
                    if (preparedPath !== null) return preparedPath;
                    continue;
                  }
                  break;
                }
                case FileKind.SymLink: {
                  let followActive: AutoBitSet | null;
                  if (this.walker.followSymlinks) {
                    followActive = autoBitSetClone(active);
                  } else {
                    const subset = this.walker.evalLiteralSubset(active, entryName);
                    followActive = autoBitSetCount(subset) !== 0 ? copyAutoBitSet(subset) : null;
                  }
                  if (followActive !== null) {
                    const followActive2 = copyAutoBitSet(followActive);
                    this.walker.pushSymlinkWorkItem(dir.path.asSlice(), entryName, followActive2);
                  } else if (!this.walker.onlyFiles) {
                    if (this.walker.evalFile(active, entryName)) {
                      const preparedPath = this.walker.prepareMatchedPath(entryName, dir.path.asSlice());
                      if (preparedPath !== null) return preparedPath;
                      continue;
                    }
                  }
                  break;
                }
              }
              continue;
            }
            default:
              continue;
          }
          break;
        }
      }
    }
  }

  next_2(
    this: Pinned<GlobWalkerIteratorDirEntryAccessorFalse<SyscallAccessor, U, Pinned<Dir>, SyscallDirIter>>,
  ): Bytes | null | ThrownSysErrorError {
    for (;;) {
      const iterState = this.iterState;
      switch (iterState.kind) {
        case IterStateKind.Matched: {
          const held = this.iterState;
          this.iterState = { kind: IterStateKind.GetNext } as IterState<SyscallAccessor, Pinned<Dir>, SyscallDirIter>;
          try {
            const iterState = held;
            if (iterState.kind !== IterStateKind.Matched) unreachable();
            return iterState.value;
          } finally {
            dropIterStateSyscallAccessor(held);
          }
        }
        case IterStateKind.GetNext: {
          // Done
          if (this.walker.workbuf.length === 0) return null;
          const workItem = this.walker.workbuf.pop() as Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>;
          let workItemLives = true;
          try {
            // The workbuf is LIFO, so `followedLinksLen` restores the
            // exact followed-link ancestor chain of this work item.
            this.walker.followedLinks.truncate(workItem.followedLinksLen);
            const link = workItem.followedLink;
            workItem.followedLink = null as FollowedLink | null;
            if (link !== null) this.walker.followedLinks.push(link);
            if (workItem.kind === WorkItemKind.Directory) {
              workItemLives = false;
              const err = this.transitionToDirIterStateDir(workItem, false);
              if (err instanceof ThrownSysErrorError) {
                const err2 = err.error;
                return new ThrownSysErrorError(err2);
              }
              continue;
            }
            // For SENTINEL=true the joined symlink path carries a trailing
            // NUL in `.len()`; drop it (see `workItemLogicalPath`) so the
            // NUL re-written at `[len]` below isn't left embedded in the path.
            const workItemPath = workItemLogicalPath(workItem.path);
            if (workItemPath.length >= MAX_PATH_BYTES) return new ThrownSysErrorError(nameTooLong(workItemPath));
            const symlinkFullPath = pinned(GenericPath.fromU8(workItemPath));
            const entryStart = workItem.entryStart;
            let hasDotDot: boolean = false;
            const walker = this.walker;
            let active: AutoBitSet;
            if (autoBitSetCount(workItem.active) === 1) {
              const single = autoBitSetFindFirstSet(workItem.active)!;
              let i: u32 | ThrownSysErrorError;
              try {
                const ref = new Ref<boolean>(hasDotDot);
                try {
                  i = walker.skipSpecialComponents(single, symlinkFullPath, ref);
                } finally {
                  hasDotDot = ref.value;
                }
              } catch (e) {
                if (!(e instanceof ThrownSysErrorError)) throw e;
                i = e;
              }
              if (i instanceof ThrownSysErrorError) return new ThrownSysErrorError(i.error);
              if (i >= walker.patternComponents.length) {
                const next: IterState<SyscallAccessor, Pinned<Dir>, SyscallDirIter> = { kind: IterStateKind.GetNext } as IterState<
                  SyscallAccessor,
                  Pinned<Dir>,
                  SyscallDirIter
                >;
                dropIterStateSyscallAccessor(this.iterState);
                this.iterState = next;
                continue;
              }
              active = walker.singleSet(i);
            } else {
              active = copyAutoBitSet(workItem.active);
            }
            const symlinkFullPathZ = symlinkFullPath.asSlice();
            const entryName = cut(symlinkFullPathZ, entryStart);
            const next: IterState<SyscallAccessor, Pinned<Dir>, SyscallDirIter> = { kind: IterStateKind.GetNext } as IterState<
              SyscallAccessor,
              Pinned<Dir>,
              SyscallDirIter
            >;
            dropIterStateSyscallAccessor(this.iterState);
            this.iterState = next;
            const cwdFd = this.cwdFd!;
            const fd = SyscallAccessor.openat(cwdFd, symlinkFullPathZ);
            let maybeDirFd: Pinned<Dir> | null;
            if (fd instanceof ThrownSysErrorError) {
              const err2 = fd.error;
              if (err2.getErrno() === SystemErrno.ENOTDIR) {
                maybeDirFd = null;
              } else {
                if (this.walker.errorOnBrokenSymlinks) return new ThrownSysErrorError(err2.withPath(symlinkFullPathZ));
                if (!this.walker.onlyFiles && this.walker.evalFile(active, entryName)) {
                  const p = this.walker.prepareMatchedPathSymlink(symlinkFullPathZ);
                  if (p !== null) return p;
                  continue;
                }
                continue;
              }
            } else {
              maybeDirFd = fd;
            }
            const maybeDirFd2 = maybeDirFd;
            let maybeDirFdLives = true;
            try {
              if (maybeDirFd === null) {
                // Symlink target is a file
                if (this.walker.evalFile(active, entryName)) {
                  const p = this.walker.prepareMatchedPathSymlink(symlinkFullPathZ);
                  if (p !== null) return p;
                  continue;
                }
                continue;
              }
              const dirFd = maybeDirFd as Pinned<Dir>;
              maybeDirFdLives = false;
              let dirFd2Lives = true;
              try {
                let addDir: boolean = false;
                const ref = new Ref<boolean>(addDir);
                const child = this.walker.evalDir(active, entryName, ref);
                addDir = ref.value;
                let followedLink: FollowedLink | null = null as FollowedLink | null;
                let descend = autoBitSetCount(child) !== 0;
                if (descend) {
                  if (this.walker.followedLinks.length === 0) {
                    // No followed ancestor exists, so this descent
                    // cannot be a cycle: defer identifying the target
                    // (record its logical path) so the walk performs
                    // no stat unless a nested followed link needs it.
                    followedLink = { kind: FollowedLinkKind.Pending, value: zStrToZbox(symlinkFullPathZ) } as FollowedLink | null;
                    descend = true;
                  } else {
                    const statResult = caught((): Pinned<Stat> => SyscallAccessor.statat(dirFd, Z), ThrownSysErrorError);
                    if (!(statResult instanceof ThrownSysErrorError)) {
                      const target = pinned(statResult.copy());
                      this.walker.resolvePendingFollowedLinks(cwdFd, SyscallAccessor);
                      const link = this.walker.checkFollowedLink({
                        kind: FollowedLinkKind.Target,
                        value: target.copy(),
                      });
                      if (link !== null) {
                        followedLink = link as FollowedLink | null;
                        descend = true;
                      } else {
                        descend = false;
                      }
                    } else {
                      descend = true;
                    }
                  }
                }
                if (descend) {
                  const path = workItem.path;
                  const autoBitSet = copyAutoBitSet(child);
                  dirFd2Lives = false;
                  this.walker.pushWorkItemSyscallAccessor(
                    WorkItem.newWithFdSyscallAccessor(path, autoBitSet, WorkItemKind.Directory, dirFd),
                    followedLink,
                  );
                }
                if (addDir && !this.walker.onlyFiles) {
                  const p = this.walker.prepareMatchedPathSymlink(symlinkFullPathZ);
                  if (p !== null) return p;
                  continue;
                }
                continue;
              } finally {
                if (dirFd2Lives) dirFd.drop();
              }
            } finally {
              if (maybeDirFdLives) {
                if (maybeDirFd2 !== null) maybeDirFd2.drop();
              }
            }
          } finally {
            if (workItemLives) dropWorkItemSyscallAccessor(workItem);
          }
          unreachable();
        }
        case IterStateKind.Directory: {
          const dir = iterState.value;
          const result = caught(() => dir.iter.next(), ThrownSysErrorError);
          if (result instanceof ThrownSysErrorError) {
            const err = result.error;
            const err2 = err.withPath(dir.path.asSlice());
            const next: IterState<SyscallAccessor, Pinned<Dir>, SyscallDirIter> = { kind: IterStateKind.GetNext } as IterState<
              SyscallAccessor,
              Pinned<Dir>,
              SyscallDirIter
            >;
            const held = this.iterState;
            dropIterStateSyscallAccessor(held);
            this.iterState = next;
            return new ThrownSysErrorError(err2);
          }
          const ent = result as AccessorDirEntry | null;
          if (ent === null) {
            const next: IterState<SyscallAccessor, Pinned<Dir>, SyscallDirIter> = { kind: IterStateKind.GetNext } as IterState<
              SyscallAccessor,
              Pinned<Dir>,
              SyscallDirIter
            >;
            const held = this.iterState;
            dropIterStateSyscallAccessor(held);
            this.iterState = next;
            continue;
          }
          const entryName = ent.name;
          // A closure: an entry that does not match needs no bounds check.
          const active = autoBitSetClone(dir.active);
          switch (ent.kind) {
            case FileKind.File:
              if (this.walker.evalFile(active, entryName)) {
                const prepared = this.walker.prepareMatchedPath(entryName, dir.path.asSlice());
                if (prepared !== null) return prepared;
                continue;
              }
              continue;
            case FileKind.Directory: {
              let addDir: boolean = false;
              const ref = new Ref<boolean>(addDir);
              const child = this.walker.evalDir(active, entryName, ref);
              addDir = ref.value;
              if (autoBitSetCount(child) !== 0) {
                let followedLink: FollowedLink | null = null as FollowedLink | null;
                const ref = new Ref<FollowedLink | null>(followedLink);
                const shouldDescendResolvedDir = this.walker.shouldDescendResolvedDir(ent.symlinkTarget, ref, SyscallAccessor);
                followedLink = ref.value;
                if (shouldDescendResolvedDir) {
                  const subdirEntryName = this.walker.join(dir.path.asSlice(), entryName);
                  this.walker.pushWorkItemSyscallAccessor(WorkItem.new(subdirEntryName, child, WorkItemKind.Directory), followedLink);
                }
              }
              if (addDir && !this.walker.onlyFiles) {
                const preparedPath = this.walker.prepareMatchedPath(entryName, dir.path.asSlice());
                if (preparedPath !== null) return preparedPath;
                continue;
              }
              continue;
            }
            case FileKind.SymLink: {
              // Follow the link when follow_symlinks is enabled, or
              // when the pattern names this segment literally. The
              // followSymlinks option governs wildcard traversal,
              // not explicitly-spelled path segments.
              let followActive: AutoBitSet | null;
              if (this.walker.followSymlinks) {
                followActive = this.walker.evalImpl(active, entryName) ? autoBitSetClone(active) : null;
              } else {
                const subset = this.walker.evalLiteralSubset(active, entryName);
                followActive = autoBitSetCount(subset) !== 0 ? copyAutoBitSet(subset) : null;
              }
              if (followActive !== null) {
                const followActive2 = copyAutoBitSet(followActive);
                this.walker.pushSymlinkWorkItemSyscallAccessor(dir.path.asSlice(), entryName, followActive2);
                continue;
              }
              if (this.walker.onlyFiles) continue;
              if (this.walker.evalFile(active, entryName)) {
                const preparedPath = this.walker.prepareMatchedPath(entryName, dir.path.asSlice());
                if (preparedPath !== null) return preparedPath;
                continue;
              }
              continue;
            }
            case FileKind.Unknown: {
              if (!this.walker.evalImpl(active, entryName)) continue;
              const nameZ = zBoxFromBytes(entryName);
              const dirFd = dir.fd ?? this.cwdFd;
              const statResult = caught((): Pinned<Stat> => SyscallAccessor.lstatat(dirFd!, zBoxAsZstr(nameZ)), ThrownSysErrorError);
              if (statResult instanceof ThrownSysErrorError) continue;
              const st = pinned(statResult.copy());
              const realKind = kindFromMode(st.stMode);
              switch (realKind) {
                case FileKind.File:
                  if (this.walker.evalFile(active, entryName)) {
                    const prepared = this.walker.prepareMatchedPath(entryName, dir.path.asSlice());
                    if (prepared !== null) return prepared;
                    continue;
                  }
                  break;
                case FileKind.Directory: {
                  // `lstatat` never reports a symlinked directory as
                  // `Directory`, so no followed-link check is needed here.
                  let addDir: boolean = false;
                  const ref = new Ref<boolean>(addDir);
                  const child = this.walker.evalDir(active, entryName, ref);
                  addDir = ref.value;
                  if (autoBitSetCount(child) !== 0) {
                    const subdirEntryName = this.walker.join(dir.path.asSlice(), entryName);
                    this.walker.pushWorkItemSyscallAccessor(WorkItem.new(subdirEntryName, child, WorkItemKind.Directory), null);
                  }
                  if (addDir && !this.walker.onlyFiles) {
                    const preparedPath = this.walker.prepareMatchedPath(entryName, dir.path.asSlice());
                    if (preparedPath !== null) return preparedPath;
                    continue;
                  }
                  break;
                }
                case FileKind.SymLink: {
                  let followActive: AutoBitSet | null;
                  if (this.walker.followSymlinks) {
                    followActive = autoBitSetClone(active);
                  } else {
                    const subset = this.walker.evalLiteralSubset(active, entryName);
                    followActive = autoBitSetCount(subset) !== 0 ? copyAutoBitSet(subset) : null;
                  }
                  if (followActive !== null) {
                    const followActive2 = copyAutoBitSet(followActive);
                    this.walker.pushSymlinkWorkItemSyscallAccessor(dir.path.asSlice(), entryName, followActive2);
                  } else if (!this.walker.onlyFiles) {
                    if (this.walker.evalFile(active, entryName)) {
                      const preparedPath = this.walker.prepareMatchedPath(entryName, dir.path.asSlice());
                      if (preparedPath !== null) return preparedPath;
                      continue;
                    }
                  }
                  break;
                }
              }
              continue;
            }
            default:
              continue;
          }
          break;
        }
      }
    }
  }
}

const Z: Bytes = zStrFromSliceWithNul(letters(".\u0000"));

/**
 * Identity of a symlinked directory on the current work item's ancestor chain.
 * A walker only ever produces one variant (its accessor either stats followed
 * targets or caches their real paths), so the two never need to compare equal.
 */
const enum FollowedLinkKind {
  /**
   * Followed target not yet identified: the NUL-terminated logical path the
   * walker opened. Stat'd (once, in place) only if a nested followed link
   * later needs the ancestor comparison, so a followed link with no
   * followed-link descendant costs no extra syscall.
   */
  Pending,
  /** `(stDev, stIno)` of the followed target (Symlink work-item arm). */
  Target,
  /**
   * Accessor-cached real path of the followed target
   * (`AccessorDirEntry.symlinkTarget`).
   */
  RealPath,
}
type FollowedLink =
  | { readonly kind: FollowedLinkKind.Pending; readonly value: Bytes }
  | { readonly kind: FollowedLinkKind.Target; readonly value: Pinned<Stat> }
  | { readonly kind: FollowedLinkKind.RealPath; readonly value: Bytes };

/**
 * `Pending` entries are resolved to `Target` before any comparison; one
 * that cannot be resolved never matches (the descent proceeds).
 */
function followedLinkSameTarget(self: FollowedLink, other: FollowedLink): boolean {
  if (self.kind === FollowedLinkKind.Target && other.kind === FollowedLinkKind.Target) {
    const a = self.value;
    const b = other.value;
    return a.stDev === b.stDev && a.stIno === b.stIno;
  }
  if (self.kind === FollowedLinkKind.RealPath && other.kind === FollowedLinkKind.RealPath) return isSame(self.value, other.value);
  return false;
}

export class WorkItem<A, U> implements Value {
  constructor(
    public path: Bytes,
    /** Bitmask of active component indices. */
    public active: AutoBitSet,
    public kind: WorkItemKind,
    public entryStart: u32,
    public fd: U | null,
    /**
     * `followedLinks.len()` when this item was pushed: the length of its
     * followed-link ancestor chain, restored by truncation when it is popped.
     */
    public followedLinksLen: usize,
    /**
     * The followed link this item descends into, pushed onto `followedLinks`
     * (after the truncation above) when it is popped.
     */
    public followedLink: FollowedLink | null,
  ) {}

  moved(): WorkItem<A, U> {
    return new WorkItem<A, U>(
      this.path,
      copyAutoBitSet(this.active),
      this.kind,
      this.entryStart,
      this.fd,
      this.followedLinksLen,
      this.followedLink,
    );
  }

  become(this: Pinned<WorkItem<A, U>>, other: WorkItem<A, U>): void {
    this.path = other.path;
    this.active = copyAutoBitSet(other.active);
    this.kind = other.kind;
    this.entryStart = other.entryStart;
    this.fd = other.fd;
    this.followedLinksLen = other.followedLinksLen;
    this.followedLink = other.followedLink;
  }

  static new<A, U>(path: Bytes, active: AutoBitSet, kind: WorkItemKind): WorkItem<A, U> {
    "use inline";
    return new WorkItem<A, U>(
      path,
      copyAutoBitSet(active),
      kind,
      /* entryStart */ 0,
      /* fd */ null,
      /* followedLinksLen */ 0,
      /* followedLink */ null,
    );
  }

  static newWithFd(path: Bytes, active: AutoBitSet, kind: WorkItemKind, fd: DirEntryHandle): WorkItem<DirEntryAccessor, DirEntryHandle> {
    const base = pinned(WorkItem.new<DirEntryAccessor, DirEntryHandle>(path, active, kind));
    return new WorkItem<DirEntryAccessor, DirEntryHandle>(
      base.path,
      copyAutoBitSet(base.active),
      base.kind,
      base.entryStart,
      fd,
      base.followedLinksLen,
      base.followedLink,
    );
  }

  static newWithFdSyscallAccessor(
    path: Bytes,
    active: AutoBitSet,
    kind: WorkItemKind,
    fd: Pinned<Dir>,
  ): WorkItem<SyscallAccessor, Pinned<Dir>> {
    const base = pinned(WorkItem.new<SyscallAccessor, Pinned<Dir>>(path, active, kind));
    return new WorkItem<SyscallAccessor, Pinned<Dir>>(
      base.path,
      copyAutoBitSet(base.active),
      base.kind,
      base.entryStart,
      fd,
      base.followedLinksLen,
      base.followedLink,
    );
  }

  static newSymlink<A, U>(path: Bytes, active: AutoBitSet, entryStart: u32): WorkItem<A, U> {
    const base = pinned(WorkItem.new<A, U>(path, active, WorkItemKind.Symlink));
    return new WorkItem<A, U>(
      base.path,
      copyAutoBitSet(base.active),
      base.kind,
      entryStart,
      base.fd,
      base.followedLinksLen,
      base.followedLink,
    );
  }
}

const enum WorkItemKind {
  Directory,
  Symlink,
}

/**
 * A component is each part of a glob pattern, separated by directory
 * separator:
 * `src/** /*.ts` -> `src`, `**`, `*.ts`
 */
class Component implements Value {
  constructor(
    readonly start: u32,
    readonly len: u32,
    /** Position in `patternComponents`. */
    readonly index: u32,
    readonly syntaxHint: SyntaxHint,
    readonly trailingSep: boolean,
  ) {}

  withIndex(value: u32): Component {
    "use inline";
    return new Component(this.start, this.len, /* index */ value, this.syntaxHint, this.trailingSep);
  }

  withSyntaxHint(value: SyntaxHint): Component {
    "use inline";
    return new Component(this.start, this.len, this.index, /* syntaxHint */ value, this.trailingSep);
  }

  withTrailingSep(value: boolean): Component {
    "use inline";
    return new Component(this.start, this.len, this.index, this.syntaxHint, /* trailingSep */ value);
  }

  patternSlice(pattern: Bytes): Bytes {
    "use inline";
    const end = (((this.start + this.len) >>> 0) - bitOf(this.trailingSep)) >>> 0;
    return cut(pattern, this.start, end);
  }
}

const enum SyntaxHint {
  None,
  Single,
  Double,
  /** Uses special fast-path matching for components like: `*.ts` */
  WildcardFilepath,
  /**
   * Uses special fast-patch matching for literal components e.g.
   * "node_modules", becomes memcmp
   */
  Literal,
  /**
   * ./fixtures/*.ts
   * ^
   */
  Dot,
  /** ../ */
  DotBack,
}

function syntaxHintIsSpecialSyntax(self: SyntaxHint): boolean {
  return self !== SyntaxHint.Literal;
}

function globWalkerStartsWithDot(filepath: Bytes): boolean {
  "use inline";
  return filepath.length !== 0 && filepath[0] === ch(".");
}

const GLOB_WALKER_SYNTAX_TOKENS_DirEntryAccessorFalse: Bytes = bytesOf("*[{?!");

function globWalkerCheckSpecialSyntax(pattern: Bytes): boolean {
  "use inline";
  return indexOfAny(pattern, GLOB_WALKER_SYNTAX_TOKENS_DirEntryAccessorFalse) !== null || hasExtglobPrefix(pattern);
}

function globWalkerMakeComponent(pattern: Bytes, startByte: u32, endByte: u32): Component | null {
  let component: Component = new Component(
    startByte,
    /* len */ (endByte - startByte) >>> 0,
    /* index */ 0,
    SyntaxHint.None,
    /* trailingSep */ false,
  );
  if (component.len === 0) return null;
  block: {
    const compSlice = cut(pattern, component.start, (component.start + component.len) >>> 0);
    if (isText(compSlice, ".")) {
      component = component.withSyntaxHint(SyntaxHint.Dot);
      break block;
    }
    if (isText(compSlice, "..")) {
      component = component.withSyntaxHint(SyntaxHint.DotBack);
      break block;
    }
    if (!globWalkerCheckSpecialSyntax(compSlice)) {
      component = component.withSyntaxHint(SyntaxHint.Literal);
      break block;
    }
    if (component.len === 1) {
      if (pattern[component.start] === ch("*")) component = component.withSyntaxHint(SyntaxHint.Single);
      break block;
    }
    if (component.len === 2) {
      if (pattern[component.start] === ch("*") && pattern[(component.start + 1) >>> 0] === ch("*")) {
        component = component.withSyntaxHint(SyntaxHint.Double);
        break block;
      }
    }
    block2: {
      if (
        component.len > 1 &&
        pattern[component.start] === ch("*") &&
        pattern[(component.start + 1) >>> 0] === ch(".") &&
        (component.start + 2) >>> 0 < pattern.length
      ) {
        const from = (component.start + 2) >>> 0;
        for (let i = from; i < pattern.length; i++) {
          const c = pattern[i];
          switch (c) {
            case ch("["):
            case ch("{"):
            case ch("?"):
            case ch("*"):
            case ch("("):
              // The fast path checks that path[1..] == pattern[1..],
              // this will obviously not work if additional
              // glob syntax is present in the pattern, so we
              // must not apply this optimization if we see
              // special glob syntax.
              //
              // This is not a complete check, there can be
              // false negatives, but that's okay, it just
              // means we don't apply the optimization.
              //
              // We also don't need to look for the `!` token,
              // because that only applies negation if at the
              // beginning of the string.
              break block2;
          }
        }
        component = component.withSyntaxHint(SyntaxHint.WildcardFilepath);
        break block;
      }
    }
  }
  const lastIdx = Math.max(((component.start + component.len) >>> 0) - 1, 0);
  if (pattern[lastIdx] === ch("/")) component = component.withTrailingSep(true);
  return component;
}

function globWalkerBuildPatternComponents(
  patternComponents: Pinned<Vec<Component>>,
  pattern: Bytes,
  endByteOfBasenameExcludingSpecialSyntax: Ref<u32>,
  basenameExcludingSpecialSyntaxComponentIdx: Ref<u32>,
): void {
  let startByte: u32 = 0;
  const patternLen = pattern.length;
  let prevIsBackslash: boolean = false;
  let sawSpecial: boolean = false;
  let i: u32 = 0;
  let width: u32 = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    width = wtf8ByteSequenceLength(c);
    if (isSep(c)) {
      let endByte: u32 = i;
      // is last char
      if ((i + width) >>> 0 === pattern.length) endByte = (endByte + width) >>> 0;
      const component = globWalkerMakeComponent(pattern, startByte, endByte);
      if (component !== null) {
        sawSpecial = sawSpecial || syntaxHintIsSpecialSyntax(component.syntaxHint);
        if (!sawSpecial) {
          basenameExcludingSpecialSyntaxComponentIdx.value = patternComponents.length;
          endByteOfBasenameExcludingSpecialSyntax.value = Math.min((i + width) >>> 0, patternLen);
        }
        patternComponents.push(component);
      }
      startByte = (i + width) >>> 0;
    } else if (c === ch("\\")) {
      if (prevIsBackslash) {
        prevIsBackslash = false;
        i = (i + 1) >>> 0;
        continue;
      }
      prevIsBackslash = true;
    }
    // TODO: Support other escaping glob syntax
    i = (i + 1) >>> 0;
  }
  i = Math.max(i - 1, 0);
  const component = globWalkerMakeComponent(pattern, startByte, pattern.length);
  if (component !== null) {
    sawSpecial = sawSpecial || syntaxHintIsSpecialSyntax(component.syntaxHint);
    if (!sawSpecial) {
      basenameExcludingSpecialSyntaxComponentIdx.value = patternComponents.length;
      endByteOfBasenameExcludingSpecialSyntax.value = Math.min((i + width) >>> 0, patternLen);
    }
    patternComponents.push(component);
  } else if (!sawSpecial) {
    basenameExcludingSpecialSyntaxComponentIdx.value = patternComponents.length;
    endByteOfBasenameExcludingSpecialSyntax.value = Math.min((i + width) >>> 0, patternLen);
  }
}

function matchWildcardFilepath(glob: Bytes, path: Bytes): boolean {
  "use inline";
  const needle = cut(glob, 1);
  const needleLen = needle.length;
  if (path.length < needleLen) return false;
  return isSame(needle, cut(path, path.length - needleLen));
}

function matchWildcardLiteral(literal: Bytes, path: Bytes): boolean {
  return isSame(literal, path);
}

/**
 * Allocate a matched-path payload: when `SENTINEL` is true the box has a
 * trailing NUL at `len()-1`; when false it does not.
 */
function dupeMatched(s: Bytes): Bytes {
  return kept(s);
}

/**
 * The logical path stored in a `WorkItem`, excluding any trailing NUL.
 *
 * For `SENTINEL == true`, `MatchedPath` boxes produced by `GlobWalker.join`
 * carry a trailing NUL inside their `.len()`.
 * Root `WorkItem`s (and `SENTINEL == false` walks) instead hold a plain
 * path with no NUL. A real filesystem path can never contain (let alone end
 * in) a NUL byte, so a single trailing NUL is unambiguously the sentinel; we
 * strip it here to recover the logical length.
 * Without this, the NUL would be copied into the directory-path buffer and end
 * up *embedded* in every path joined onto it (e.g. `assets/*` matching as
 * `assets\0/file-1`, which truncates to `assets` when used as a C string).
 */
function workItemLogicalPath(path: Bytes): Bytes {
  "use inline";
  if (path.length > 0 && path[path.length - 1] === 0) return cut(path, 0, path.length - 1);
  return path;
}

// From src/glob/GlobWalker.rs:
// Portions of this file are derived from works under the MIT License:
//
// Copyright (c) 2023 Devon Govett
// Copyright (c) 2023 Stephen Gregoratto
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.
