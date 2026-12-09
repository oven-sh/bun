"use on demand";
import { type Bytes, isSame } from "../../rust/bytes.ts";
import { allFrom, lastPositionFrom, positionFrom } from "../../rust/lists.ts";
import { pinned } from "../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { OF_TEXT_TABLE } from "../ahead.ts";
import { replaceCharInPlace } from "../bun-core/index.ts";
import { lastIndexOfCharT } from "../bun-core/string/immutable.ts";
import { behaviorEq } from "../common/answers.ts";
import { Successors } from "../model/core/iter/sources/successors.ts";
import { eqAscii, toAsciiUpper } from "./path-char.ts";
import { PathUnitCommonPrefixLength, PathUnitLastIndexOfSlash, driveLen } from "./path-unit.ts";

export class Style<WIN32_ extends boolean> implements Value {
  static get SEP(): 47 {
    return 47;
  }

  static get WIN32(): false {
    return false;
  }

  static get WIN32_2(): true {
    return true;
  }
}

export function isSep<SelfClass extends { readonly WIN32: false | true }>(unit: u8, classOfSelf: SelfClass): boolean {
  "use inline";
  return eqAscii(unit, ch("/")) || (classOfSelf.WIN32 && eqAscii(unit, ch("\\")));
}

export function toPortableInPlace(path: Bytes): void {
  "use inline";
  if (Style.WIN32) replaceCharInPlace(path, ch("\\"), ch("/"));
}

export function toNativeInPlace(path: Bytes): void {
  "use inline";
  if (Style.WIN32) replaceCharInPlace(path, ch("/"), ch("\\"));
}

export function hasLeadingSep(path: Bytes): boolean {
  return path.length > 0 && isSep(path[0], Style);
}

export function hasTrailingSep(path: Bytes): boolean {
  "use inline";
  return path.length > 0 && isSep(path[path.length - 1], Style);
}

export function withoutLeadingSep(path: Bytes): Bytes {
  "use inline";
  while (hasLeadingSep(path)) path = path.subarray(1);
  return path;
}

export function withoutLeadingDotSlash(path: Bytes): Bytes {
  "use inline";
  if (path.length >= 2) {
    const dot = path[0];
    const sep = path[1];
    const rest = path.subarray(2);
    if (eqAscii(dot, ch(".")) && isSep(sep, Style)) return rest;
  }
  return path;
}

export function withoutTrailingSep(path: Bytes): Bytes {
  if (!hasTrailingSep(path)) return path;
  const root = Root.parse(path);
  const minLen = root.kind === VolumeKind.Unc ? root.volumeLen : root.len;
  return path.subarray(0, lenWithoutTrailingSep(path, minLen));
}

export function root(path: Bytes): Bytes {
  return path.subarray(0, Root.parse(path).len);
}

export function volume(path: Bytes): Bytes {
  return path.subarray(0, Root.parse(path).volumeLen);
}

export function isAbsolute(path: Bytes): boolean {
  return hasLeadingSep(path) || (Style.WIN32 && Root.parse(path).isAbsolute());
}

export function isFullyQualified(path: Bytes): boolean {
  return Root.parse(path).isFullyQualified();
}

export function withoutNtPrefix(path: Bytes): Bytes {
  if (!Style.WIN32 || !Root.parse(path).hasNtPrefix(path)) return path;
  const inner = withoutLeadingSep(path.subarray(3));
  if (isAbsolute(inner)) return inner;
  return path;
}

export function dirname(path: Bytes): Bytes | null {
  const [root, last] = lastComponent(path);
  if (last[0] > root.len) return path.subarray(0, last[0] - 1);
  if (last[0] < last[1] && root.isAbsolute()) return path.subarray(0, root.len);
  return null;
}

export function dirnameOrRoot(path: Bytes): Bytes {
  return dirname(path) ?? root(path);
}

export function PathStyleBasename(path: Bytes): Bytes {
  const root = Root.parse(path);
  const rootPath = root.kind === VolumeKind.Drive ? path.subarray(root.volumeLen) : path;
  return Components.new(rootPath).nextBack() ?? OF_TEXT_TABLE;
}

export function extension(path: Bytes): Bytes {
  "use inline";
  const basename = PathStyleBasename(path);
  return basename.subarray(stemLen(basename));
}

export function stem(path: Bytes): Bytes {
  "use inline";
  const basename = PathStyleBasename(path);
  return basename.subarray(0, stemLen(basename));
}

export function PathStyleStripPrefix(path: Bytes, dir: Bytes): Bytes | null {
  const root = Root.parse(path);
  if (dir.length === 0) return root.len === 0 ? path : null;
  const dir2 = dir.subarray(0, lenWithoutTrailingSep(dir, 0));
  const at = dir2.length;
  if (at > path.length) return null;
  const start = path.subarray(0, at);
  const rest = path.subarray(at);
  const isBoundary = hasLeadingSep(rest) || (rest.length === 0 && dir2.length !== 0);
  if (isBoundary && dir2.length >= root.volumeLen && eqPath(start, dir2)) return withoutLeadingSep(rest);
  return null;
}

export function components(path: Bytes): Components {
  "use inline";
  return Components.new(path.subarray(Root.parse(path).len));
}

export function ancestors(path: Bytes): Successors<Bytes> {
  const root = Root.parse(path);
  const first = path.length !== 0 ? path.subarray(0, lenWithoutTrailingSep(path.subarray(0), root.len)) : null;
  return new Successors<Bytes>(first, last => {
    const sep = lastIndexOfSep(last.subarray(root.len));
    if (sep !== null) return path.subarray(0, lenWithoutTrailingSep(path.subarray(0, root.len + sep), root.len));
    return last.length > root.len && root.isAbsolute()
      ? path.subarray(0, lenWithoutTrailingSep(path.subarray(0, root.len), root.len))
      : null;
  });
}

export function climbsOut(path: Bytes): boolean {
  if (root(path).length !== 0) return true;
  const iterator = pinned(components(path));
  let sum: usize | null = 0;
  for (let component = iterator.next(); component !== null; component = iterator.next()) {
    if (sum === null) break;
    const soFar: usize = sum;
    if (component.length === 1) {
      const dot = component[0];
      if (eqAscii(dot, ch("."))) {
        sum = soFar;
        continue;
      }
    }
    if (isSame(component, letters(".."))) sum = soFar >= 1 ? soFar - 1 : null;
    else sum = soFar + 1;
  }
  return sum === null;
}

export function commonAncestor(paths: Lasting<Bytes[]>): Bytes | null {
  const left = paths;
  if (left.length > 0) paths = subarray(left, 1);
  if (left.length === 0) return null;
  const first = left[0];
  let sum: Bytes | null = first;
  for (;;) {
    const left = paths;
    if (left.length === 0) break;
    paths = subarray(left, 1);
    const path = left[0];
    if (sum === null) break;
    const iterator: Pinned<Successors<Bytes>> = ancestors(sum);
    let found: Bytes | null = null;
    for (let next: Bytes | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (PathStyleStripPrefix(path, next) !== null) {
        found = next;
        break;
      }
    }
    sum = found;
  }
  return sum;
}

export const enum VolumeKind {
  None,
  /** `C:` */
  Drive,
  /** `\\server\share` */
  Unc,
  /** `\\?\C:`, `\\.\pipe`, `\??\UNC\server\share` */
  Device,
}

/** The leading part that `..` cannot climb out of. */
export class Root implements Value {
  constructor(
    readonly kind: VolumeKind,
    readonly volumeLen: usize,
    /** `volumeLen` plus the separator after it, if any. */
    readonly len: usize,
  ) {}

  static parse(path: Bytes): Root {
    "use inline";
    if (Style.WIN32) return Root.parseWindows(path);
    return Root.withoutVolume(hasLeadingSep(path));
  }

  static withoutVolume(isAbsolute: boolean): Root {
    return new Root(VolumeKind.None, 0, bitOf(isAbsolute));
  }

  static parseWindows(path: Bytes): Root {
    const at = 0 as usize;
    if (!(at < path.length && isSep(path[at], Style))) {
      const volumeLen = driveLen(path);
      if (volumeLen === 0) return Root.withoutVolume(false);
      return new Root(VolumeKind.Drive, volumeLen, volumeLen + bitOf(volumeLen < path.length && isSep(path[volumeLen], Style)));
    }
    const at2 = 1 as usize;
    if (at2 < path.length && isSep(path[at2], Style) && path.length > 2) {
      const at = 2 as usize;
      if (!(at < path.length && isSep(path[at], Style))) {
        const at2 = 2 as usize;
        const ascii: u8 = ch(".") as u8;
        let holds: boolean = at2 < path.length && eqAscii(path[at2], ascii);
        if (!holds) {
          const at = 2 as usize;
          const ascii2: u8 = ch("?") as u8;
          holds = at < path.length && eqAscii(path[at], ascii2);
        }
        if (holds) {
          let pathHolds: boolean = path.length === 3;
          if (!pathHolds) {
            const at = 3 as usize;
            pathHolds = at < path.length && isSep(path[at], Style);
          }
          if (pathHolds) return Root.parseUncOrDevice(path, VolumeKind.Device, 3);
        }
        return Root.parseUncOrDevice(path, VolumeKind.Unc, 2);
      }
    }
    // `\??\` is only recognized with backslashes.
    const at3 = 0 as usize;
    const ascii: u8 = ch("\\") as u8;
    if (at3 < path.length && eqAscii(path[at3], ascii)) {
      const at = 1 as usize;
      const ascii2: u8 = ch("?") as u8;
      if (at < path.length && eqAscii(path[at], ascii2)) {
        const at2 = 2 as usize;
        const ascii22: u8 = ch("?") as u8;
        if (at2 < path.length && eqAscii(path[at2], ascii22)) {
          let holds: boolean = path.length === 3;
          if (!holds) {
            const at = 3 as usize;
            const ascii2: u8 = ch("\\") as u8;
            holds = at < path.length && eqAscii(path[at], ascii2);
          }
          if (holds) return Root.parseUncOrDevice(path, VolumeKind.Device, 3);
        }
      }
    }
    return Root.withoutVolume(true);
  }

  static parseUncOrDevice(path: Bytes, kind: VolumeKind, prefixLen: usize): Root {
    "use cold";
    const components = pinned(Components.new(path.subarray(prefixLen)));
    let volumeLen: usize = prefixLen;
    const f = (): Bytes | null => {
      const component: Bytes | null = components.next();
      if (component === null) return null;
      volumeLen = path.length - components.rest.length;
      return component;
    };
    const first: Bytes | null = f();
    if (kind === VolumeKind.Unc) {
      const f2 = (): Bytes | null => {
        const component: Bytes | null = components.next();
        if (component === null) return null;
        volumeLen = path.length - components.rest.length;
        return component;
      };
      f2();
    } else if (first !== null && eqIgnoreCaseAndSep(first, letters("UNC"))) {
      const f2 = (): Bytes | null => {
        const component: Bytes | null = components.next();
        if (component === null) return null;
        volumeLen = path.length - components.rest.length;
        return component;
      };
      f2();
      const f3 = (): Bytes | null => {
        const component: Bytes | null = components.next();
        if (component === null) return null;
        volumeLen = path.length - components.rest.length;
        return component;
      };
      f3();
    }
    return new Root(kind, volumeLen, volumeLen + bitOf(volumeLen < path.length));
  }

  isAbsolute(): boolean {
    "use inline";
    return this.len > this.volumeLen || this.kind === VolumeKind.Unc || this.kind === VolumeKind.Device;
  }

  isFullyQualified(): boolean {
    "use inline";
    return this.isAbsolute() && (!Style.WIN32 || this.kind !== VolumeKind.None);
  }

  /** `\\?\` or `\??\`, but not `\\.\`. */
  hasNtPrefix(path: Bytes): boolean {
    "use inline";
    return this.kind === VolumeKind.Device && eqAscii(path[2], ch("?"));
  }
}

export function lenWithoutTrailingSep(path: Bytes, minLen: usize): usize {
  "use inline";
  let len: usize = path.length;
  while (len > minLen && isSep(path[len - 1], Style)) len--;
  return len;
}

export function lastIndexOfSep(path: Bytes): usize | null {
  "use inline";
  if (Style.WIN32) return lastPositionFrom(0, path.length, i => isSep(path[i], Style));
  return PathUnitLastIndexOfSlash(path);
}

/** The range is empty if `path` has no component after its root. */
export function lastComponent(path: Bytes): [Root, [usize, usize]] {
  "use inline";
  const root = Root.parse(path);
  const end = lenWithoutTrailingSep(path, root.len);
  const sep = lastIndexOfSep(path.subarray(root.len, end));
  return [root, [sep !== null ? root.len + sep + 1 : root.len, end]];
}

export function stemLen(basename: Bytes): usize {
  "use inline";
  const dot = lastIndexOfCharT(basename, 46);
  if (dot !== null && dot > 0 && !isSame(basename, letters(".."))) return dot;
  return basename.length;
}

function foldCaseAndSep(unit: u8): u8 {
  "use inline";
  if (eqAscii(unit, ch("\\"))) return 47;
  return toAsciiUpper(unit);
}

export function eqIgnoreCaseAndSep(a: Bytes, b: Bytes): boolean {
  if (a.length !== b.length) return false;
  const count = Math.min(a.length, b.length);
  return allFrom(0, count, i => behaviorEq(foldCaseAndSep(a[i]), foldCaseAndSep(b[i])));
}

/** In units, under the style's rules for case and separators. */
export function commonPathPrefixLen(a: Bytes, b: Bytes): usize {
  const identical = PathUnitCommonPrefixLength(a, b);
  if (!Style.WIN32) return identical;
  const count = Math.min(a.length - identical, b.length - identical);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const unit = a[identical + i];
    const item = b[identical + i];
    if (!behaviorEq(foldCaseAndSep(unit), foldCaseAndSep(item))) break;
    count2++;
  }
  return identical + count2;
}

export function eqPath(a: Bytes, b: Bytes): boolean {
  "use inline";
  return isSame(a, b) || (Style.WIN32 && eqIgnoreCaseAndSep(a, b));
}

/** See `components`. */
export class Components implements Value {
  constructor(public rest: Bytes) {}

  static new(pathAfterRoot: Bytes): Components {
    return new Components(pathAfterRoot);
  }

  next(this: Pinned<Components>): Bytes | null {
    const rest = withoutLeadingSep(this.rest);
    if (rest.length === 0) return null;
    const len = positionFrom(0, rest.length, i => isSep(rest[i], Style));
    const at = len ?? rest.length;
    const component = rest.subarray(0, at);
    const rest2 = rest.subarray(at);
    this.rest = rest2;
    return component;
  }

  nextBack(this: Pinned<Components>): Bytes | null {
    const rest = this.rest.subarray(0, lenWithoutTrailingSep(this.rest, 0));
    if (rest.length === 0) return null;
    const sep = lastIndexOfSep(rest);
    const at = sep !== null ? sep + 1 : 0;
    const rest2 = rest.subarray(0, at);
    const component = rest.subarray(at);
    this.rest = rest2;
    return component;
  }
}

export class OfStyleTrue {
  static get WIN32(): true {
    "use inline";
    return Style.WIN32_2;
  }
}
