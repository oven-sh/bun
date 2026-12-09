"use on demand";
import { fourBytes, oneByte, repeated, rotateBytes, twoBytes } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, kept } from "../../rust/bytes.ts";
import { holdsFor, unreachable } from "../../rust/core.ts";
import { divCeil } from "../../rust/integers.ts";
import { lastPositionFrom, positionFrom } from "../../rust/lists.ts";
import { pinned } from "../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { OF_TEXT_TABLE } from "../ahead.ts";
import { type CodeUnits, u8FromU8, u8Units } from "../bun-core/index.ts";
import { behaviorEq } from "../common/answers.ts";
import { topLevelDir } from "./index.ts";
import { eqAscii, toAsciiUpper } from "./path-char.ts";
import {
  Components,
  PathStyleStripPrefix,
  Root,
  Style,
  VolumeKind,
  commonPathPrefixLen,
  eqIgnoreCaseAndSep,
  eqPath,
  hasLeadingSep,
  hasTrailingSep,
  isAbsolute,
  isFullyQualified,
  isSep,
  lenWithoutTrailingSep,
  root,
  toNativeInPlace,
  toPortableInPlace,
  withoutLeadingSep,
  withoutTrailingSep,
} from "./path-style.ts";
import {
  PathUnitCountSlashes,
  PathUnitIndexOfUntidySlash,
  PathUnitLastIndexOfSlash,
  copyOrTranscode,
  maxLenFor,
  u8NUL,
} from "./path-unit.ts";

/** The most a result can outgrow its inputs: the `./` that `preventNewVolume` inserts. */
export const NORMALIZE_OVERHEAD: usize = 2;

export const NAMESPACE_OVERHEAD: usize = 8;

export const LONG_PATH_PREFIX: Bytes = bytesOf("\\\\?\\");

export const NT_PATH_PREFIX: Bytes = bytesOf("\\??\\");

/** A path's buffer during one edit. The capacity is already reserved. */
export class EditBuf implements Value {
  constructor(
    /** `data[..len]` is initialized. */
    public data: Bytes,
    public len: usize,
  ) {}

  /** SAFETY: `data[..len]` is initialized. */
  static new(data: Bytes, len: usize): EditBuf {
    return new EditBuf(data, len);
  }

  /** Returns the length without the NUL. */
  nulTerminate(this: Pinned<EditBuf>): usize {
    "use inline";
    const at = this.len;
    this.data[at] = u8NUL();
    return this.len;
  }

  asSlice(this: Pinned<EditBuf>): Bytes {
    return this.data.subarray(0, this.len);
  }

  asMutSlice(this: Pinned<EditBuf>): Bytes {
    return this.data.subarray(0, this.len);
  }

  truncate(this: Pinned<EditBuf>, len: usize): void {
    this.len = Math.min(this.len, len);
  }

  pushAscii(this: Pinned<EditBuf>, ascii: u8): void {
    "use inline";
    const at = this.len;
    this.data[at] = u8FromU8(ascii);
    this.len++;
  }

  extendFromSlice<U>(this: Pinned<EditBuf>, units: U, units2: (s: U) => CodeUnits): void {
    "use inline";
    const more = copyOrTranscode(units, this.data.subarray(this.len), units2);
    this.len += more;
  }

  /** Lets `f` read the path while it appends to the spare capacity. */
  appendWith(this: Pinned<EditBuf>, f: (a: Bytes, b: Pinned<EditBuf>) => [usize, usize, Root]): [usize, usize, Root] {
    "use inline";
    const at = this.len;
    const path = this.data.subarray(0, at);
    const spare = this.data.subarray(at);
    const appended = pinned(EditBuf.new(spare, 0));
    const result = f(path, appended);
    this.len += appended.len;
    return result;
  }

  splice(this: Pinned<EditBuf>, range: [usize, usize], with_: Bytes): void {
    "use inline";
    if (!(range[0] <= range[1] && range[1] <= this.len)) unreachable();
    const withEnd = range[0] + with_.length;
    this.data.copyWithin(withEnd, range[1], this.len);
    const from = range[0];
    this.data.set(with_, from);
    this.len = withEnd + (this.len - range[1]);
  }

  /** Replaces the first `prefixLen` units with `count` times `../`. */
  replacePrefixWithDotdots(this: Pinned<EditBuf>, prefixLen: usize, count: usize): void {
    if (prefixLen > this.len) unreachable();
    const kept = this.len - prefixLen;
    this.data.copyWithin(3 * count, prefixLen, this.len);
    this.len = 0;
    for (let i = 0; i < count; i++) {
      this.pushAscii(ch("."));
      this.pushAscii(ch("."));
      this.pushAscii(ch("/"));
    }
    this.len += kept;
  }

  pushTrailingSep(this: Pinned<EditBuf>): void {
    "use inline";
    if (this.len > 0 && !hasTrailingSep(this.asSlice())) this.pushAscii(Style.SEP);
  }

  convertSeps(this: Pinned<EditBuf>, start: usize): void {
    "use inline";
    toNativeInPlace(this.asMutSlice().subarray(start));
  }

  /** Inserts `./` if collapsing exposed a volume: `a\..\C:\b` becomes `.\C:\b`. `\\` gets a third separator. */
  preventNewVolume(this: Pinned<EditBuf>, before: Root): void {
    "use inline";
    if (Style.WIN32 && before.kind === VolumeKind.None && Root.parse(this.asSlice()).kind !== VolumeKind.None) {
      const sep = u8FromU8(Style.SEP);
      const dot: u8 = 46;
      const bytes = this.asSlice();
      if (bytes.length >= 2) {
        const first = bytes[0];
        const second = bytes[1];
        if (isSep(first, Style) && isSep(second, Style)) {
          this.splice([2, 2], oneByte(sep));
          return;
        }
      }
      this.splice([before.len, before.len], twoBytes(dot, sep));
    }
  }

  push(this: Pinned<EditBuf>, part: TrimmedPart): void {
    "use inline";
    if (part.needsSep) this.pushAscii(Style.SEP);
    const start = this.len;
    this.extendFromSlice(part.text, u8Units);
    this.convertSeps(start);
    const root = part.rootToPreserve;
    if (root !== null) this.preventNewVolume(root);
  }

  pushAll(this: Pinned<EditBuf>, parts: Lasting<Bytes[]>): void {
    "use inline";
    for (const part of parts) this.push(TrimmedPart.new(this.asSlice(), part));
  }

  /** Applies `push` trimming to the text at `start..`. `oldLen` is the length before the separator. */
  trimAppendedPart(this: Pinned<EditBuf>, oldLen: usize, start: usize): void {
    const all = this.asSlice();
    const path = all.subarray(0, start);
    const part = all.subarray(start);
    const root = rootToPreserve(path.subarray(0, oldLen), part);
    const kept = trimmedRange(part, oldLen === 0);
    if (kept[0] >= kept[1]) {
      this.truncate(oldLen);
      return;
    }
    this.truncate(start + kept[1]);
    if (kept[0] > 0) this.splice([start, start + kept[0]], OF_TEXT_TABLE);
    this.convertSeps(start);
    if (root !== null) this.preventNewVolume(root);
  }

  /** First step of normalizing. Leaves `/` as the separator, none at the end, and returns the new root. */
  normalizeToSlashes(this: Pinned<EditBuf>, root: Root): Root {
    "use inline";
    const path = this.asMutSlice();
    const componentsStart = root.len;
    if (Style.WIN32) {
      toPortableInPlace(path);
      switch (root.kind) {
        case VolumeKind.None:
          break;
        case VolumeKind.Drive:
          path[0] = toAsciiUpper(path[0]);
          break;
        default:
          root = collapseVolumeSeps(path, root);
          break;
      }
    }
    const len = normalizeComponents(path, componentsStart, root.len, !root.isAbsolute());
    this.truncate(len);
    return root;
  }

  finishNormalize(this: Pinned<EditBuf>, root: Root, trailingSep: boolean): void {
    "use inline";
    if (this.len === root.len && !root.isAbsolute()) this.pushAscii(ch("."));
    const needsSep = this.len > root.len ? trailingSep : root.kind === VolumeKind.Unc && root.len === root.volumeLen;
    if (needsSep) this.pushAscii(ch("/"));
    this.convertSeps(0);
    this.preventNewVolume(root);
  }

  /** Skips a leading `./`, except after a UNC or device prefix, where `.` can be the share. */
  appendPart(this: Pinned<EditBuf>, part: Bytes, kind: VolumeKind): void {
    "use inline";
    this.pushTrailingSep();
    if (part.length >= 2) {
      const dot = part[0];
      const sep = part[1];
      const rest = part.subarray(2);
      if (eqAscii(dot, ch(".")) && isSep(sep, Style) && (kind === VolumeKind.None || kind === VolumeKind.Drive)) part = rest;
    }
    this.extendFromSlice(part, u8Units);
  }

  /** Returns the root. Later parts can complete a volume but not start one. */
  concatParts(this: Pinned<EditBuf>, parts: Lasting<Bytes[]>): Root {
    "use inline";
    let left = parts;
    if (this.len === 0) {
      let first: Bytes | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const part = left2[0];
        if (part.length === 0) continue;
        first = part;
        break;
      }
      if (first !== null) this.extendFromSlice(first, u8Units);
    }
    const root = Root.parse(this.asSlice());
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const part = left2[0];
      if (part.length === 0) continue;
      this.appendPart(part, root.kind);
    }
    if (root.kind === VolumeKind.None) return root;
    return Root.parse(this.asSlice());
  }

  join(this: Pinned<EditBuf>, parts: Lasting<Bytes[]>): void {
    "use noinline";
    const root = this.concatParts(parts);
    const trailingSep = this.len > root.len && hasTrailingSep(this.asSlice());
    const root2 = this.normalizeToSlashes(root);
    this.finishNormalize(root2, trailingSep);
  }

  pushInside(this: Pinned<EditBuf>, part: Bytes): void {
    "use noinline";
    const oldLen = this.len;
    const root = rootToPreserve(this.asSlice(), part.subarray(0, 0));
    this.pushTrailingSep();
    const start = this.len;
    this.extendFromSlice(part, u8Units);
    const added = this.asMutSlice().subarray(start);
    toPortableInPlace(added);
    const addedLen = normalizeComponents(added, 0, 0, false);
    if (addedLen === 0) {
      this.truncate(oldLen);
      return;
    }
    this.truncate(start + addedLen);
    this.convertSeps(start);
    if (root !== null) this.preventNewVolume(root);
  }

  /** Drops the path if it is on another volume. Returns the length of `volume` in `U`s. */
  setVolume(this: Pinned<EditBuf>, currentVolumeLen: usize, volume: Bytes): usize {
    "use inline";
    const oldLen = this.len;
    this.extendFromSlice<Bytes>(volume, u8Units);
    const path: Bytes = this.asMutSlice();
    const volumeLen = path.length - oldLen;
    if (oldLen === 0 || currentVolumeLen === 0) {
      rotateBytes(path, 0, path.length, oldLen);
    } else if (eqIgnoreCaseAndSep(path.subarray(0, currentVolumeLen), path.subarray(oldLen))) {
      this.truncate(oldLen);
    } else {
      path.copyWithin(0, oldLen, path.length);
      this.truncate(volumeLen);
    }
    return volumeLen;
  }

  /** On POSIX, the caller has already skipped to `lastAbsolutePosixPart`. */
  concatForResolve(this: Pinned<EditBuf>, parts: Lasting<Bytes[]>): Root {
    "use inline";
    if (!Style.WIN32) return this.concatParts(parts);
    // Fast paths: only relative parts follow the one to start at.
    let lastRooted: [usize, Root] | null = null;
    for (let item = parts.length - 1; item >= 0; item--) {
      const root = Root.parse(parts[item]);
      if (root.len > 0) {
        lastRooted = [item, root];
        break;
      }
    }
    if (lastRooted !== null) {
      const [last, root] = lastRooted;
      if (root.isFullyQualified()) {
        this.truncate(0);
        return this.concatParts(subarray(parts, last));
      }
    }
    const current = Root.parse(this.asSlice());
    if (lastRooted === null && !isBareDrive(current, this.asSlice())) return this.concatParts(parts);
    const first = this.len === 0 ? positionFrom(0, parts.length, i => parts[i].length !== 0) : null;
    const base = pinned(ResolveBase.find(parts, first));
    const isAbsolute = base.isAbsolute || current.isAbsolute() || isBareDrive(current, this.asSlice());
    let kind: VolumeKind;
    let volumeLen: usize;
    if (base.volume.length === 0) {
      if (base.start !== null) this.truncate(current.volumeLen);
      kind = current.kind;
      volumeLen = current.volumeLen;
    } else {
      if (base.start !== null) this.truncate(0);
      kind = base.kind;
      volumeLen = this.setVolume(current.volumeLen, base.volume);
    }
    if (kind === VolumeKind.Drive && isAbsolute && !hasLeadingSep(this.asSlice().subarray(volumeLen)))
      this.splice([volumeLen, volumeLen], oneByte(u8FromU8(Style.SEP)));
    const from = base.start ?? 0;
    for (let i = from; i < parts.length; i++) {
      const part = parts[i];
      const at = Root.parse(part).volumeLen;
      const partVolume = part.subarray(0, at);
      const rest = part.subarray(at);
      const isOnOtherVolume = partVolume.length !== 0 && !eqIgnoreCaseAndSep(base.volume, partVolume);
      if (rest.length === 0 || isOnOtherVolume) continue;
      if (this.len === 0 || (kind === VolumeKind.Drive && this.len === volumeLen)) this.extendFromSlice(rest, u8Units);
      else this.appendPart(rest, kind);
    }
    if (kind === VolumeKind.None) return Root.withoutVolume(isAbsolute);
    return Root.parse(this.asSlice());
  }

  resolve(this: Pinned<EditBuf>, parts: Lasting<Bytes[]>): void {
    "use noinline";
    const root = this.concatForResolve(parts);
    const root2 = this.normalizeToSlashes(root);
    this.finishNormalize(root2, false);
  }

  writeRelative(this: Pinned<EditBuf>, relative: Relative): void {
    const end = relative.dotdots;
    for (let i = 0; i < end; i++) {
      this.pushTrailingSep();
      this.pushAscii(ch("."));
      this.pushAscii(ch("."));
    }
    if (relative.rest.length === 0) return;
    this.pushTrailingSep();
    this.extendFromSlice(relative.rest, u8Units);
    this.finishNormalize(relative.root, false);
  }

  writeResolved(this: Pinned<EditBuf>, operand: Unresolved): Root {
    "use noinline";
    this.extendFromSlice(operand.base, u8Units);
    const root = this.concatForResolve([operand.path]);
    return this.normalizeToSlashes(root);
  }

  /** Slow path: resolves both operands into the buffer, then compacts the result over them. */
  resolveAndWriteRelative(this: Pinned<EditBuf>, from: Unresolved, to: Unresolved): void {
    "use noinline";
    const fromRoot = this.writeResolved(from);
    const root2 = this.appendWith((from2, spare) => {
      const toRoot = spare.writeResolved(to);
      const relative = Relative.new(new Resolved(from2, fromRoot), new Resolved(spare.asSlice(), toRoot));
      return [relative.dotdots, relative.rest.length, relative.root];
    });
    const [dotdots, restLen, root] = root2;
    this.replacePrefixWithDotdots(this.len - restLen, dotdots);
    if (restLen === 0) this.truncate(Math.max(this.len - 1, 0));
    if (this.len > 0) this.finishNormalize(root, false);
  }

  /** Normalizes what gets `prefix`, because Win32 does not normalize what follows it. */
  addNamespacePrefix(this: Pinned<EditBuf>, prefix: Bytes): void {
    const root = Root.parse(this.asSlice());
    const isNt = isSame(prefix, NT_PATH_PREFIX);
    if (!isNt && root.kind === VolumeKind.Device && isSep(this.asSlice()[1], Style)) {
      this.convertSeps(0);
      return;
    }
    const root2 = this.normalizeToSlashes(root);
    this.finishNormalize(root2, false);
    const all: Bytes = kept(prefix);
    const prefix2: Bytes = fourBytes(all[0], all[1], all[2], all[3]);
    switch (root2.kind) {
      case VolumeKind.Drive:
        if (root2.isAbsolute()) {
          this.splice([0, 0], prefix2);
          return;
        }
        return;
      case VolumeKind.Unc:
        this.splice([0, 1], letters("UNC"));
        this.splice([0, 0], prefix2);
        return;
      case VolumeKind.Device: {
        const path: Bytes = this.asMutSlice();
        path.set(prefix2.subarray(0, 3));
        if (path.length >= 6 && eqAscii(path[5], ch(":"))) {
          path[4] = toAsciiUpper(path[4]);
          return;
        }
        return;
      }
      default:
        if (isNt && root2.isAbsolute()) {
          // Prefix `\a` too, so that NT fails the lookup instead of opening `\Device\..`.
          this.splice([0, 0], prefix2);
          return;
        }
        return;
    }
  }

  stripNtPrefix(this: Pinned<EditBuf>): void {
    const path: Bytes = this.asSlice();
    if (!Root.parse(path).hasNtPrefix(path)) return;
    const inner: Bytes = withoutLeadingSep(path.subarray(3));
    if (isAbsolute(inner)) {
      this.splice([0, path.length - inner.length], OF_TEXT_TABLE);
      return;
    }
    const share: Bytes | null = PathStyleStripPrefix(inner, letters("UNC"));
    if (share !== null) {
      const server: Bytes | null = Components.new(share).next();
      if (server !== null && !(server.length === 1 && (eqAscii(server[0], ch(".")) || eqAscii(server[0], ch("?"))))) {
        this.splice([0, path.length - share.length], repeated(u8FromU8(Style.SEP), 2));
      }
    }
  }
}

export function maxJoinedLen(parts: Lasting<Bytes[]>): usize {
  "use inline";
  let sum: usize = 0;
  for (const part of parts) sum += 1 + maxLenFor(part, u8Units);
  return sum + NORMALIZE_OVERHEAD;
}

/** A trimmed `push` argument, measured once for reserving and for writing. */
export class TrimmedPart implements Value {
  constructor(
    readonly text: Bytes,
    readonly needsSep: boolean,
    readonly rootToPreserve: Root | null,
  ) {}

  static new(path: Bytes, part: Bytes): TrimmedPart {
    "use inline";
    const rest = trimmedRange(part, path.length === 0);
    const text = part.subarray(rest[0], rest[1]);
    return new TrimmedPart(text, text.length !== 0 && path.length !== 0 && !hasTrailingSep(path), rootToPreserve(path, part));
  }

  maxLen(): usize {
    "use inline";
    const overhead = this.rootToPreserve !== null ? NORMALIZE_OVERHEAD : 0;
    return bitOf(this.needsSep) + maxLenFor(this.text, u8Units) + overhead;
  }
}

function trimmedRange(part: Bytes, isFirst: boolean): [usize, usize] {
  "use inline";
  // Fast path: no outer separator and no leading `./`.
  if (part.length >= 3) {
    const first = part[0];
    const second = part[1];
    const last = part[part.length - 1];
    if (!isSep(first, Style) && !isSep(second, Style) && !isSep(last, Style)) return [0, part.length];
  }
  return trimmedRangeSlow(part, isFirst);
}

function trimmedRangeSlow(part: Bytes, isFirst: boolean): [usize, usize] {
  "use noinline";
  const rootLen = isFirst ? root(part).length : 0;
  const end = lenWithoutTrailingSep(part, rootLen);
  if (rootLen > 0) return [0, end];
  const rest = skipLeadingSepsAndDots(part.subarray(0, end));
  if (isFirst && rest.length === 0) return [0, Math.min(end, 1)];
  return [end - rest.length, end];
}

function skipLeadingSepsAndDots(path: Bytes): Bytes {
  "use inline";
  for (;;) {
    path = withoutLeadingSep(path);
    if (path.length === 1) {
      const dot = path[0];
      if (eqAscii(dot, ch("."))) return OF_TEXT_TABLE;
    }
    if (path.length >= 2) {
      const dot = path[0];
      const sep = path[1];
      const rest = path.subarray(2);
      if (eqAscii(dot, ch(".")) && isSep(sep, Style)) {
        path = rest;
        continue;
      }
    }
    return path;
  }
}

/** `part` can only form a volume if `path` is empty, or one or two separators. */
function rootToPreserve(path: Bytes, part: Bytes): Root | null {
  "use inline";
  if (!Style.WIN32) return null;
  if (path.length === 0) return Root.parse(part);
  if ((path.length === 1 || path.length === 2) && path.every(x => isSep(x, Style))) return Root.withoutVolume(true);
  return null;
}

/** Node's `normalizeString` in place: compacts `path[read..]` to `start` and returns the new length. */
function normalizeComponents(path: Bytes, read: usize, start: usize, allowAboveRoot: boolean): usize {
  "use noinline";
  const slash: u8 = 47;
  const dot: u8 = 46;
  const end = lenWithoutTrailingSep(path, read);
  const path2 = path.subarray(0, end);
  let write: usize = start;
  // End of the leading run of `..`, which a later `..` must not pop.
  let floor: usize = write;
  while (read < end) {
    if (behaviorEq(path2[read], slash)) {
      read++;
      continue;
    }
    if (behaviorEq(path2[read], dot)) {
      if (read + 1 === end || behaviorEq(path2[read + 1], slash)) {
        read += 2;
        continue;
      }
      if (behaviorEq(path2[read + 1], dot) && (read + 2 === end || behaviorEq(path2[read + 2], slash))) {
        read += 3;
        if (write > floor) {
          write = floor + (PathUnitLastIndexOfSlash(path2.subarray(floor, write)) ?? 0);
        } else if (allowAboveRoot) {
          if (write > start) {
            path2[write] = slash;
            write++;
          }
          const to = write + 2;
          path2.fill(dot, write, to);
          write += 2;
          floor = write;
        }
        continue;
      }
    }
    const rest = path2.subarray(read);
    const len = PathUnitIndexOfUntidySlash(rest) ?? rest.length;
    if (write > start) {
      path2[write] = slash;
      write++;
    }
    if (write !== read) path2.copyWithin(write, read, read + len);
    write += len;
    read += len + 1;
  }
  return write;
}

function collapseVolumeSeps(path: Bytes, root: Root): Root {
  "use cold";
  // The first three units (`\\s`, `\\?`, `\??`) are never collapsed.
  let write: usize = START;
  const end = root.len;
  for (let read = START; read < end; read++) {
    if (!(eqAscii(path[read], ch("/")) && eqAscii(path[write - 1], ch("/")))) {
      path[write] = path[read];
      write++;
    }
  }
  return new Root(root.kind, write - (root.len - root.volumeLen), write);
}

const START: usize = 3;

/** POSIX only: the parts before it need not be copied or reserved. */
export function lastAbsolutePosixPart(parts: Lasting<Bytes[]>): usize | null {
  "use inline";
  if (Style.WIN32) return null;
  return lastPositionFrom(0, parts.length, i => isAbsolute(parts[i]));
}

/** A bare `C:` counts as `C:\`: it is usually a trimmed root, not a drive-relative path. */
function isBareDrive(root: Root, path: Bytes): boolean {
  "use inline";
  return root.kind === VolumeKind.Drive && root.volumeLen === path.length;
}

/** What `path.win32.resolve` finds when it scans the parts from last to first. */
class ResolveBase implements Value {
  constructor(
    /** The last volume. Empty if no part has one. */
    public volume: Bytes,
    public kind: VolumeKind,
    /** The last absolute part that is not on another volume. */
    public start: usize | null,
    public isAbsolute: boolean,
  ) {}

  moved(): ResolveBase {
    return new ResolveBase(this.volume, this.kind, this.start, this.isAbsolute);
  }

  static find(parts: Lasting<Bytes[]>, first: usize | null): ResolveBase {
    "use inline";
    const base = pinned(new ResolveBase(/* volume */ OF_TEXT_TABLE, VolumeKind.None, /* start */ null, /* isAbsolute */ false));
    for (let i = parts.length - 1; i >= 0; i--) {
      const part = parts[i];
      const root = Root.parse(part);
      const isAbsolute = root.isAbsolute() || (first === i && isBareDrive(root, part));
      base.isAbsolute ||= isAbsolute;
      if (root.kind !== VolumeKind.None) {
        if (base.volume.length === 0) {
          base.volume = part.subarray(0, root.volumeLen);
          base.kind = root.kind as VolumeKind;
        } else if (!eqIgnoreCaseAndSep(base.volume, part.subarray(0, root.volumeLen))) {
          continue;
        }
      }
      if (isAbsolute && base.start === null) base.start = i as usize | null;
      if (base.start !== null && base.volume.length !== 0) break;
    }
    return base.moved();
  }
}

/** An absolute, normalized operand of `relative`. */
export class Resolved implements Value {
  constructor(
    readonly path: Bytes,
    readonly root: Root,
  ) {}

  /** `Some` if `path` is already absolute and normalized. */
  static tryBorrow(path: Bytes): Resolved | null {
    "use inline";
    let win32 = !Style.WIN32;
    if (win32) {
      if (path.length === 0) return null;
      win32 = eqAscii(path[0], ch("/"));
    }
    const isNormalized = win32 && PathUnitIndexOfUntidySlash(path) === null;
    return isNormalized ? new Resolved(withoutTrailingSep(path), Root.withoutVolume(true)) : null;
  }

  volume(): Bytes {
    return this.path.subarray(0, this.root.volumeLen);
  }
}

/** An operand of `relative` that must first be resolved against `base`. */
export class Unresolved implements Value {
  constructor(
    readonly base: Bytes,
    readonly path: Bytes,
  ) {}

  /** Reads the top-level directory once, because `process.chdir()` on another thread changes it. */
  static pair(from: Bytes, to: Bytes): [Unresolved, Unresolved] {
    "use inline";
    let topLevelDir2: Bytes | null = null;
    const fullyQualified = isFullyQualified(from);
    let base: Bytes;
    if (fullyQualified) {
      base = NOTHING;
    } else {
      if (topLevelDir2 === null) topLevelDir2 = topLevelDir();
      base = topLevelDir2!;
    }
    const unresolved = new Unresolved(base, from);
    const toIsFullyQualified = isFullyQualified(to);
    let bytes: Bytes;
    if (toIsFullyQualified) {
      bytes = NOTHING;
    } else {
      if (topLevelDir2 === null) topLevelDir2 = topLevelDir();
      bytes = topLevelDir2!;
    }
    return [unresolved, new Unresolved(bytes, to)];
  }

  maxLen(): usize {
    "use inline";
    return maxLenFor<Bytes>(this.base, u8Units) + 1 + this.path.length + NORMALIZE_OVERHEAD;
  }
}

/** Worst case: every `/a` in `from` becomes `../`. */
export function maxRelativeLen(from: Unresolved, to: Unresolved): usize {
  "use inline";
  return 3 * divCeil(from.maxLen(), 2) + to.maxLen() + NORMALIZE_OVERHEAD;
}

/** `dotdots` times `..`, then `rest`. */
export class Relative implements Value {
  constructor(
    readonly dotdots: usize,
    readonly rest: Bytes,
    readonly root: Root,
  ) {}

  static new(from: Resolved, to: Resolved): Relative {
    if (from.root.isAbsolute() !== to.root.isAbsolute() || (Style.WIN32 && !eqPath(from.volume(), to.volume())))
      return new Relative(0, to.path, to.root);
    const from2 = from.path.subarray(from.root.len);
    const to2 = to.path.subarray(to.root.len);
    let common: usize = commonPathPrefixLen(from2, to2);
    const at = common;
    const holds =
      (at >= from2.length || eqAscii(from2[at], ch("/"))) && holdsFor(common, at => !(at < to2.length) || eqAscii(to2[at], ch("/")));
    if (!holds) common = PathUnitLastIndexOfSlash(from2.subarray(0, common)) ?? 0;
    const fromRest = withoutLeadingSep(from2.subarray(common));
    return new Relative(
      fromRest.length === 0 ? 0 : 1 + PathUnitCountSlashes(fromRest),
      withoutLeadingSep(to2.subarray(common)),
      Root.withoutVolume(false),
    );
  }

  maxLen(): usize {
    "use inline";
    const overhead = Style.WIN32 ? NORMALIZE_OVERHEAD : 0;
    return 3 * this.dotdots + this.rest.length + overhead;
  }
}
