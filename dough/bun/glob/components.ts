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

import { ch, latin1 } from "dough";
import { Vec8, isSame, isText, wtf8SequenceLength } from "../rust/bytes.ts";
import { Err, Ref } from "../rust/core.ts";
import { indexOfAny } from "../rust/search.ts";
import { Dots, matchPrepared } from "./matcher.ts";
import { Shape } from "./shape.ts";
import { BitSet, SetBits } from "../rust/bits.ts";
import { Status, SysError, nameTooLong } from "../sys/files.ts";
import { basenamePosixT } from "../path/parts.ts";
import { MAX_PATH_BYTES } from "../path/directory.ts";
import { hasTrailingSeparator, joined } from "../path/bytes.ts";
import { hasExtglobPrefix } from "./syntax.ts";

function dummyFilterFalse(val: Uint8Array): boolean {
  return false;
}

export class GlobWalker {
  constructor(
    /** not owned by this struct */
    readonly pattern: Uint8Array,
    public endByteOfBasenameExcludingSpecialSyntax: u32,
    public basenameExcludingSpecialSyntaxComponentIdx: u32,
    readonly patternComponents: Component[],
    /** `Shape::of` each component's pattern, so matching an entry doesn't parse the groups again. */
    readonly componentShapes: Shape[],
    readonly matchedPaths: Set<string>,
    readonly dot: boolean,
    readonly absolute: boolean,
    readonly cwd: Uint8Array,
    readonly followSymlinks: boolean,
    /** Without `follow_symlinks`: a link that a component other than `**` matches is followed, not only one that is named. */
    public followMatchedSymlinks: boolean,
    readonly errorOnBrokenSymlinks: boolean,
    readonly onlyFiles: boolean,
    readonly workbuf: WorkItem[],
    readonly followedLinks: FollowedLink[],
    readonly isIgnored: (a: Uint8Array) => boolean,
  ) {}

  static initWithCwd(
    pattern: Uint8Array,
    cwd: Uint8Array,
    dot: boolean,
    absolute: boolean,
    followSymlinks: boolean,
    errorOnBrokenSymlinks: boolean,
    onlyFiles: boolean,
    ignoreFilterFn: ((a: Uint8Array) => boolean) | null,
  ): GlobWalker {
    const this_ = new GlobWalker(
      pattern.slice(),
      0,
      0,
      [],
      [],
      new Set<string>(),
      dot,
      absolute,
      cwd.slice(),
      followSymlinks,
      false,
      errorOnBrokenSymlinks,
      onlyFiles,
      [],
      [],
      ignoreFilterFn !== null ? ignoreFilterFn : dummyFilterFalse,
    );
    const endByteOfBasenameExcludingSpecialSyntax = new Ref<u32>(this_.endByteOfBasenameExcludingSpecialSyntax);
    const basenameExcludingSpecialSyntaxComponentIdx = new Ref<u32>(this_.basenameExcludingSpecialSyntaxComponentIdx);
    GlobWalker.buildPatternComponents(
      this_.patternComponents,
      this_.pattern,
      endByteOfBasenameExcludingSpecialSyntax,
      basenameExcludingSpecialSyntaxComponentIdx,
    );
    this_.endByteOfBasenameExcludingSpecialSyntax = endByteOfBasenameExcludingSpecialSyntax.value;
    this_.basenameExcludingSpecialSyntaxComponentIdx = basenameExcludingSpecialSyntaxComponentIdx.value;
    for (let index = 0; index < this_.patternComponents.length; index++) {
      const component = this_.patternComponents[index];
      component.index = index >>> 0;
      this_.componentShapes.push(Shape.of(component.patternSlice(this_.pattern)));
    }
    return this_;
  }

  collapseDots(idx: u32, dirPath: Vec8, encounteredDotDot: Ref<boolean>): u32 | Err<SysError> {
    let componentIdx: u32 = idx;
    while (componentIdx < this.patternComponents.length) {
      const component = this.patternComponents[componentIdx];
      let dots: string;
      if (component.syntaxHint === SyntaxHint.Dot) {
        dots = "/.";
      } else if (component.syntaxHint === SyntaxHint.DotBack) {
        encounteredDotDot.value = true;
        dots = "/..";
      } else {
        break;
      }
      // On Windows `//.` starts a device path.
      const hasSep = this.absolute && hasTrailingSeparator(dirPath.view());
      const start = dirPath.length === 0 || hasSep ? 1 : 0;
      dirPath.addText(dots.slice(start));
      componentIdx++;
    }
    if (dirPath.length >= MAX_PATH_BYTES) return new Err<SysError>(nameTooLong(dirPath.view()));
    return componentIdx;
  }

  collapseSuccessiveDoubleWildcards(idx: u32): u32 {
    let componentIdx: u32 = idx;
    // Collapse successive double wildcards
    while (componentIdx + 1 < this.patternComponents.length && this.patternComponents[componentIdx + 1].syntaxHint === SyntaxHint.Double)
      componentIdx++;
    return componentIdx;
  }

  skipSpecialComponents(workItemIdx: u32, dirPath: Vec8, encounteredDotDot: Ref<boolean>): u32 | Err<SysError> {
    const patternComponents = this.patternComponents;
    let componentIdx: u32 = workItemIdx;
    if (componentIdx < patternComponents.length) {
      // Skip `.` and `..` while also appending them to `dir_path`
      if (
        patternComponents[componentIdx].syntaxHint === SyntaxHint.Dot ||
        patternComponents[componentIdx].syntaxHint === SyntaxHint.DotBack
      ) {
        const found = this.collapseDots(componentIdx, dirPath, encounteredDotDot);
        if (found instanceof Err) return found;
        componentIdx = found;
      }
    }
    if (componentIdx < patternComponents.length) {
      // Skip to the last `**` if there is a chain of them
      if (patternComponents[componentIdx].syntaxHint === SyntaxHint.Double)
        componentIdx = this.collapseSuccessiveDoubleWildcards(componentIdx);
    }
    return componentIdx;
  }

  matchPatternDir(
    pattern: Component,
    nextPattern: Component | null,
    entryName: Uint8Array,
    componentIdx: u32,
    isLast: boolean,
    add: Ref<boolean>,
  ): u32 | null {
    if (this.isIgnored(entryName)) return null;
    const hidden = !this.dot && GlobWalker.startsWithDot(entryName);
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
        if (componentIdx + 1 === this.patternComponents.length - 1) {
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
  matchPatternFile(entryName: Uint8Array, componentIdx: u32, isLast: boolean, pattern: Component, nextPattern: Component | null): boolean {
    if (pattern.trailingSep) return false;
    // Handle case b)
    if (!isLast)
      return (
        pattern.syntaxHint === SyntaxHint.Double &&
        componentIdx + 1 === Math.max(this.patternComponents.length - 1, 0) &&
        nextPattern!.syntaxHint !== SyntaxHint.Double &&
        this.matchPatternImpl(nextPattern!, entryName)
      );
    // Handle case a)
    return this.matchPatternImpl(pattern, entryName);
  }

  matchPatternImpl(patternComponent: Component, filepath: Uint8Array): boolean {
    // A pattern segment that itself starts with a literal `.` opts into
    // matching dotfiles for that segment, regardless of the `dot` flag.
    if (!this.dot && GlobWalker.startsWithDot(filepath) && !GlobWalker.startsWithDot(patternComponent.patternSlice(this.pattern)))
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

  matchPatternSlow(patternComponent: Component, filepath: Uint8Array): boolean {
    return matchPrepared(patternComponent.patternSlice(this.pattern), this.componentShapes[patternComponent.index], filepath, Dots.Match)
      .matches;
  }

  /** Create an empty ComponentSet sized for this pattern. */
  makeSet(): BitSet {
    return new BitSet(this.patternComponents.length);
  }

  singleSet(idx: u32): BitSet {
    const s = this.makeSet();
    s.set(idx);
    return s;
  }

  /**
   * Evaluate a directory entry against all active component indices.
   * Returns the child's active set (union of all recursion targets).
   * Sets `add` if any index says the directory itself is a match.
   */
  evalDir(active: BitSet, entryName: Uint8Array, add: Ref<boolean>): BitSet {
    const child = this.makeSet();
    const comps = this.patternComponents;
    const len = comps.length;
    const hidden = !this.dot && GlobWalker.startsWithDot(entryName);
    const it = new SetBits(active);
    for (;;) {
      const i = it.next();
      if (i < 0) break;
      const idx = i;
      const pattern = comps[idx];
      const nextPattern = idx + 1 < len ? comps[idx + 1] : null;
      const isLast = idx === len - 1;
      const addThis = new Ref<boolean>(false);
      const bump = this.matchPatternDir(pattern, nextPattern, entryName, idx, isLast, addThis);
      if (bump !== null) {
        child.set(this.normalizeIdx(idx + bump));
        // At `**/X` boundaries, keep the outer `**` alive unless
        // idx+2 is itself `**` (whose recursion already covers it)
        // or the entry is hidden (a `**` must not traverse dotdirs).
        if (bump === 2 && !hidden && comps[idx + 2].syntaxHint !== SyntaxHint.Double) child.set(idx);
      }
      if (addThis.value) add.value = true;
    }
    return child;
  }

  evalFile(active: BitSet, entryName: Uint8Array): boolean {
    const comps = this.patternComponents;
    const len = comps.length;
    const it = new SetBits(active);
    for (;;) {
      const i = it.next();
      if (i < 0) break;
      const idx = i;
      const pattern = comps[idx];
      const nextPattern = idx + 1 < len ? comps[idx + 1] : null;
      const isLast = idx === len - 1;
      if (this.matchPatternFile(entryName, idx, isLast, pattern, nextPattern)) return true;
    }
    return false;
  }

  evalImpl(active: BitSet, entryName: Uint8Array): boolean {
    const comps = this.patternComponents;
    const it = new SetBits(active);
    for (;;) {
      const idx = it.next();
      if (idx < 0) break;
      const comp = comps[idx];
      if (this.matchPatternImpl(comp, entryName)) return true;
      // Mirror match_pattern_dir's `**/X` peek so the SymLink/Unknown
      // pre-filter doesn't drop entries eval_dir would accept.
      if (comp.syntaxHint === SyntaxHint.Double && idx + 1 < comps.length && this.matchPatternImpl(comps[idx + 1], entryName)) return true;
    }
    return false;
  }

  /**
   * Subset of `active` whose components are non-wildcard literals that
   * match `entry_name`. Used to descend into a symlinked directory that the
   * pattern names explicitly even when `follow_symlinks` is off.
   */
  evalLiteralSubset(active: BitSet, entryName: Uint8Array): BitSet {
    const subset = this.makeSet();
    const it = new SetBits(active);
    for (;;) {
      const idx = it.next();
      if (idx < 0) break;
      const comp = this.patternComponents[idx];
      const mayFollow = comp.syntaxHint === SyntaxHint.Literal || (comp.syntaxHint !== SyntaxHint.Double && this.followMatchedSymlinks);
      if (mayFollow && this.matchPatternImpl(comp, entryName)) subset.set(idx);
    }
    return subset;
  }

  normalizeIdx(idx: u32): u32 {
    if (idx < this.patternComponents.length && this.patternComponents[idx].syntaxHint === SyntaxHint.Double)
      return this.collapseSuccessiveDoubleWildcards(idx);
    return idx;
  }

  prepareMatchedPathSymlink(symlinkFullPath: Uint8Array): void {
    this.matchedPaths.add(latin1(symlinkFullPath));
  }

  prepareMatchedPath(entryName: Uint8Array, dirName: Uint8Array): void {
    this.matchedPaths.add(latin1(this.join(dirName, entryName)));
  }

  join(dir: Uint8Array, name: Uint8Array): Uint8Array {
    if (this.absolute) {
      return joined(dir, name);
    }
    // Both stay as the pattern spells them: `name` can be `.`.
    const start = dir.length + (name.length !== 0 && dir.length !== 0 && dir[dir.length - 1] !== ch("/") ? 1 : 0);
    const path = new Uint8Array(start + name.length);
    path.set(dir);
    if (start > dir.length) path[dir.length] = ch("/");
    path.set(name, start);
    return path;
  }

  pushSymlinkWorkItem(dirPath: Uint8Array, entryName: Uint8Array, active: BitSet): void {
    const subdirEntryName = this.join(dirPath, entryName);
    const joined =
      subdirEntryName.length > 0 && subdirEntryName[subdirEntryName.length - 1] === 0
        ? subdirEntryName.subarray(0, subdirEntryName.length - 1)
        : subdirEntryName;
    const entryStart = joined.length - basenamePosixT(joined, null).length;
    this.pushWorkItem(WorkItem.newSymlink(subdirEntryName, active, entryStart), null);
  }

  /**
   * Single push site: snapshots the followed-link ancestor chain (and the
   * link `item` itself descends into) so the pop site can restore it.
   */
  pushWorkItem(item: Own<WorkItem>, followedLink: Own<FollowedLink | null>): void {
    item.followedLinksLen = this.followedLinks.length;
    item.followedLink = followedLink;
    this.workbuf.push(item);
  }

  /**
   * `followed_links` holds exactly the ancestor chain of the work item
   * being processed, so a match means descending re-enters it.
   */
  isFollowedLinkCycle(target: FollowedLink): boolean {
    return this.followedLinks.some(followed => followedLinkSameTarget(followed, target));
  }

  /**
   * Returns the record to attach to the descent's work item, or `None` when
   * `target` is already on the followed-link ancestor chain (a cycle).
   */
  checkFollowedLink(target: Own<FollowedLink>): FollowedLink | null {
    if (this.isFollowedLinkCycle(target)) return null;
    return target;
  }

  static startsWithDot(filepath: Uint8Array): boolean {
    return filepath.length !== 0 && filepath[0] === ch(".");
  }

  static checkSpecialSyntax(pattern: Uint8Array): boolean {
    return indexOfAny(pattern, GLOB_WALKER_SYNTAX_TOKENS) >= 0 || hasExtglobPrefix(pattern);
  }

  static makeComponent(pattern: Uint8Array, startByte: u32, endByte: u32): Component | null {
    const component = new Component(startByte, endByte - startByte, 0, SyntaxHint.None, false);
    if (component.len === 0) return null;
    out: {
      const compSlice = pattern.subarray(component.start, component.start + component.len);
      if (isText(compSlice, ".")) {
        component.syntaxHint = SyntaxHint.Dot;
        break out;
      }
      if (isText(compSlice, "..")) {
        component.syntaxHint = SyntaxHint.DotBack;
        break out;
      }
      if (!GlobWalker.checkSpecialSyntax(compSlice)) {
        component.syntaxHint = SyntaxHint.Literal;
        break out;
      }
      if (component.len === 1) {
        if (pattern[component.start] === ch("*")) component.syntaxHint = SyntaxHint.Single;
        break out;
      }
      if (component.len === 2) {
        if (pattern[component.start] === ch("*") && pattern[component.start + 1] === ch("*")) {
          component.syntaxHint = SyntaxHint.Double;
          break out;
        }
      }
      outOfCheckWildcardFilepath: {
        if (
          component.len > 1 &&
          pattern[component.start] === ch("*") &&
          pattern[component.start + 1] === ch(".") &&
          component.start + 2 < pattern.length
        ) {
          const items = pattern.subarray(component.start + 2);
          for (const c of items)
            if (c === ch("[") || c === ch("{") || c === ch("?") || c === ch("*") || c === ch("(")) break outOfCheckWildcardFilepath;
          component.syntaxHint = SyntaxHint.WildcardFilepath;
          break out;
        }
      }
    }
    const lastIdx = Math.max(component.start + component.len - 1, 0);
    if (pattern[lastIdx] === ch("/")) component.trailingSep = true;
    return component;
  }

  static buildPatternComponents(
    patternComponents: Component[],
    pattern: Uint8Array,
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
      width = wtf8SequenceLength(c);
      if (c === ch("/")) {
        let endByte: u32 = i;
        // is last char
        if (i + width === pattern.length) endByte += width;
        const component = GlobWalker.makeComponent(pattern, startByte, endByte);
        if (component !== null) {
          sawSpecial = sawSpecial || syntaxHintIsSpecialSyntax(component.syntaxHint);
          if (!sawSpecial) {
            basenameExcludingSpecialSyntaxComponentIdx.value = patternComponents.length;
            endByteOfBasenameExcludingSpecialSyntax.value = Math.min(i + width, patternLen);
          }
          patternComponents.push(component.copy());
        }
        startByte = i + width;
      } else if (c === ch("\\")) {
        if (prevIsBackslash) {
          prevIsBackslash = false;
          i++;
          continue;
        }
        prevIsBackslash = true;
      }
      i++;
    }
    i = Math.max(i - 1, 0);
    const component = GlobWalker.makeComponent(pattern, startByte, pattern.length);
    if (component !== null) {
      sawSpecial = sawSpecial || syntaxHintIsSpecialSyntax(component.syntaxHint);
      if (!sawSpecial) {
        basenameExcludingSpecialSyntaxComponentIdx.value = patternComponents.length;
        endByteOfBasenameExcludingSpecialSyntax.value = Math.min(i + width, patternLen);
      }
      patternComponents.push(component.copy());
    } else if (!sawSpecial) {
      basenameExcludingSpecialSyntaxComponentIdx.value = patternComponents.length;
      endByteOfBasenameExcludingSpecialSyntax.value = Math.min(i + width, patternLen);
    }
  }
}

/**
 * Identity of a symlinked directory on the current work item's ancestor chain.
 * A walker only ever produces one variant (its accessor either stats followed
 * targets or caches their real paths), so the two never need to compare equal.
 */
export const enum FollowedLinkKind {
  /**
   * Followed target not yet identified: the NUL-terminated logical path the
   * walker opened. Stat'd (once, in place) only if a nested followed link
   * later needs the ancestor comparison, so a followed link with no
   * followed-link descendant costs no extra syscall.
   */
  Pending,
  /** `(st_dev, st_ino)` of the followed target (Symlink work-item arm). */
  Target,
  /**
   * Accessor-cached real path of the followed target
   * ([`AccessorDirEntry::symlink_target`]).
   */
  RealPath,
}
export type FollowedLink =
  | { readonly kind: FollowedLinkKind.Pending; readonly value: Uint8Array }
  | { readonly kind: FollowedLinkKind.Target; readonly value: Status }
  | { readonly kind: FollowedLinkKind.RealPath; readonly value: Uint8Array };

/**
 * `Pending` entries are resolved to `Target` before any comparison; one
 * that cannot be resolved never matches (the descent proceeds).
 */
function followedLinkSameTarget(followedLink: FollowedLink, other: FollowedLink): boolean {
  if (followedLink.kind === FollowedLinkKind.Target && other.kind === FollowedLinkKind.Target) {
    const a = followedLink.value;
    const b = other.value;
    return a.stDev === b.stDev && a.stIno === b.stIno;
  }
  if (followedLink.kind === FollowedLinkKind.RealPath && other.kind === FollowedLinkKind.RealPath) {
    const a2 = followedLink.value;
    const b2 = other.value;
    return isSame(a2, b2);
  }
  return false;
}

export class WorkItem implements Value {
  constructor(
    readonly path: Uint8Array,
    /** Bitmask of active component indices. */
    readonly active: BitSet,
    readonly kind: WorkItemKind,
    readonly entryStart: u32,
    /**
     * `followed_links.len()` when this item was pushed: the length of its
     * followed-link ancestor chain, restored by truncation when it is popped.
     */
    public followedLinksLen: usize,
    /**
     * The followed link this item descends into, pushed onto `followed_links`
     * (after the truncation above) when it is popped.
     */
    public followedLink: FollowedLink | null,
  ) {}

  static create(path: Own<Uint8Array>, active: BitSet, kind: WorkItemKind): WorkItem {
    return new WorkItem(path, active, kind, 0, 0, null);
  }

  static newSymlink(path: Own<Uint8Array>, active: BitSet, entryStart: u32): WorkItem {
    const it = WorkItem.create(path, active, WorkItemKind.Symlink);
    return new WorkItem(it.path, it.active, it.kind, entryStart, it.followedLinksLen, it.followedLink);
  }
}

export const enum WorkItemKind {
  Directory,
  Symlink,
}

/**
 * A component is each part of a glob pattern, separated by directory
 * separator:
 * `src/** /*.ts` -> `src`, `**`, `*.ts`
 */
export class Component implements Value {
  constructor(
    readonly start: u32,
    readonly len: u32,
    /** Position in `pattern_components`. */
    public index: u32,
    public syntaxHint: SyntaxHint,
    public trailingSep: boolean,
  ) {}

  patternSlice(pattern: Uint8Array): View<Uint8Array> {
    const end = this.start + this.len - (this.trailingSep ? 1 : 0);
    return pattern.subarray(this.start, end);
  }

  copy(): Component {
    return new Component(this.start, this.len, this.index, this.syntaxHint, this.trailingSep);
  }
}

export const enum SyntaxHint {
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

function syntaxHintIsSpecialSyntax(syntaxHint: SyntaxHint): boolean {
  return syntaxHint !== SyntaxHint.Literal;
}

const GLOB_WALKER_SYNTAX_TOKENS = "*[{?!";

function matchWildcardFilepath(glob: Uint8Array, path: Uint8Array): boolean {
  const needle = glob.subarray(1);
  const needleLen = needle.length;
  if (path.length < needleLen) return false;
  return isSame(needle, path.subarray(path.length - needleLen));
}

function matchWildcardLiteral(literal: Uint8Array, path: Uint8Array): boolean {
  return isSame(literal, path);
}
