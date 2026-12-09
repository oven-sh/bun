"use on demand";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failureOf, holdsFor, orderOf, unreachable, wrappingAdd } from "../../../rust/core.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { saturatingAddU64, usizeOf } from "../../../rust/integers.ts";
import { ThrownUsize, allFrom } from "../../../rust/lists.ts";
import { wrappingMulUsize } from "../../../rust/rare.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, chunkByList, madeTimes, only, partitionPoint, pinned, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { Relaxed, addressOfElement, bitOf, ch, i64, int, letters, subarray, u64, wrapU64 } from "dough";
import { type Shift, Work, workTogether_ReadExtraction, workTogether_ReadReading } from "../crew.ts";
import {
  type Failure,
  FailureKind,
  ThrownErrorFailure,
  failureFromErrorProblem,
  failureFromZipErrorError,
  viaErrorProblem,
} from "../error.ts";
import {
  DIRECTORY_LEN,
  DeferredSymlinks,
  Destination,
  MAX_DEPTH,
  type Verdict,
  destinationFolded,
  destinationOf,
  identity as extractDestinationIdentity,
  isExcluded,
  mostContentsOf,
  pathFor,
  selects,
  withPath,
} from "../extract/destination.ts";
import { type Input, type InputView, inputView, viewSize } from "../input.ts";
import { dropExtractDestinationDestination, dropReadQueue } from "../members.ts";
import { trimRight } from "../../bun-alloc/index.ts";
import {
  contains,
  containsChar,
  immutableCountChar,
  indexOfCharUsize,
  isNonEmptyField,
  isValidUtf8,
  splitAny,
} from "../../bun-core/string/immutable.ts";
import { ISLNK, MAX_PATH_BYTES, zStrFromSliceWithNul, zStrLen } from "../../bun-core/util.ts";
import { DynamicBitSet } from "../../collections/bit-set.ts";
import { trySortSliceUnstableBy } from "../../collections/index-sort.ts";
import { i32AndUsizeAndUsizeCmpOrd2, reverseU64AndUsizeCmpOrd2, usizeAndUsizeCmpOrd2 } from "../../common/answers.ts";
import { dropInputInput } from "../../common/members.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { ExtractIf } from "../../model/alloc/vec/extract-if.ts";
import { isOver } from "../../model/archive/crew.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { dirname } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import type { File } from "../../sys/file.ts";
import { GuardedBy2 } from "../../threading/guarded.ts";
import { Mutex, mutexGuardDrop } from "../../threading/mutex.ts";
import { hash as wyhashHash } from "../../wyhash/index.ts";
import { Archive, type Entry } from "../../zip/archive.ts";
import { Checksum, Contents, Progress, Reader } from "../../zip/contents.ts";
import { type Problem, ProblemKind, ThrownErrorProblem, ThrownZipErrorError } from "../../zip/error.ts";
import { METHOD_DEFLATE, STORE } from "../../zip/format.ts";
import { EntryKind } from "../../zip/header.ts";
import { decodeName } from "../../zip/text.ts";
import type { Modified } from "../../zip/time.ts";
import { isAscii } from "../../../rust/highway.ts";
import { EncryptionKind, copyEncryption, split, viaZipError } from "../../ahead.ts";
import type { AsRef } from "../../model/core/convert.ts";

export class ReadExtractionAsWork_2 extends Work {
  constructor(readonly it: Pinned<Extraction>) {
    super();
  }

  run(a: Shift): void {
    this.it.run(a);
  }
}

export class ReadReadingAsWork_2 extends Work {
  constructor(readonly it: Pinned<Reading>) {
    super();
  }

  run(a: Shift): void {
    this.it.run(a);
  }
}

function dropExtractIfReadChosenFn(extractIfs: Pinned<ExtractIf<Pinned<Chosen>, Lasting<Pinned<Chosen>[]>, Pinned<Chosen>>>): void {
  for (;;) {
    const left = extractIfs.rest;
    if (left.length === 0) break;
    extractIfs.rest = subarray(left, 1);
    const item = left[0];
    extractIfs.kept.push(item);
  }
}

function equalsClaimant(claimant: Claimant, claimant2: Claimant): boolean {
  switch (claimant.kind) {
    case ClaimantKind.FileOrSymlink:
      return claimant2.kind === ClaimantKind.FileOrSymlink;
    case ClaimantKind.Directory:
      return claimant2.kind === ClaimantKind.Directory;
    case ClaimantKind.Renamed:
      return claimant2.kind === ClaimantKind.Renamed;
    case ClaimantKind.Undecoded:
      return claimant2.kind === ClaimantKind.Undecoded;
    case ClaimantKind.Respelled:
      return claimant2.kind === ClaimantKind.Respelled && claimant.value === claimant2.value;
  }
}

const MIB: u64 = 0x100000n; // 0x400n * 0x400n

function gathered(items: [usize, usize]): Vec<usize> {
  const all = pinned(new Vec<usize>());
  all.reserve(Math.max(items[1] - items[0], 0));
  const [from, end] = items;
  for (let item = from; item < end; item++) all.push(item);
  return all.moved();
}

export class ReadOptions implements Value {
  constructor(
    readonly password: AsRef | null,
    /** For the names that the archive does not have in Unicode */
    readonly encoding: ((a: Bytes, b: Pinned<Buf>) => void) | null,
  ) {}

  static default(): ReadOptions {
    return new ReadOptions(null, null);
  }
}

function sortByKey<T, K>(items: Lasting<T[]>, key: (a: T) => K, cmp: (self: K, other: K) => int): void {
  trySortSliceUnstableBy<T>(items, (a, b) => cmp(key(a), key(b)));
}

function readerWith(password: AsRef | null): Pinned<Reader> {
  return Reader.new(password !== null ? password.asRef() : null);
}

function hash(bytes: Bytes): u64 {
  "use noinline";
  return wyhashHash(bytes);
}

function byHashAdd(self: Pinned<Vec<Wide>>, hash: u64, number: usize): void {
  "use inline";
  self.reserve(1);
  self.push(new Wide(hash, 0n).shl(64).or(new Wide(u64(number), 0n)));
}

/** A file up to this size is only created once it has turned out to be intact. */
const PIECE_LEN: usize = 1 << 20;

/** An entry that the filter lets through. */
export class Chosen implements Value {
  constructor(
    public index: usize,
    readonly contents: Inline<Pinned<Contents>>,
    public kind: EntryKind,
    readonly with_: Inline<Pinned<Target>>,
  ) {}
}

class Target implements Value {
  constructor(
    /** In what has the paths of all. */
    readonly path: [usize, usize],
    public perm: u32 | null,
    public modified: i64 | null,
    /** The same for paths that are `folded` to the same, and in their order. */
    public firstAlike: usize,
    /** In `Extraction.lanes`, of which a directory has a few. */
    public lane: u8,
    public isLeftOut: boolean,
  ) {}

  moved(): Target {
    return new Target(this.path, this.perm, this.modified, this.firstAlike, this.lane, this.isLeftOut);
  }

  static new(path: [usize, usize], perm: u32 | null): Pinned<Target> {
    "use inline";
    return new Target(path, perm, /* modified */ null, /* firstAlike */ path[0], /* lane */ 0, /* isLeftOut */ false);
  }

  pathIn(this: Pinned<Target>, paths: Bytes): Bytes {
    return paths.subarray(this.path[0], this.path[1]);
  }
}

function claimantCmp(self: Claimant, other: Claimant): int {
  "use inline";
  if (self.kind === ClaimantKind.Respelled && other.kind === ClaimantKind.Respelled) {
    const self0 = self.value;
    const arg10 = other.value;
    return orderOf(self0, arg10);
  }
  return orderOf(self.kind, other.kind);
}

const enum ClaimantKind {
  FileOrSymlink,
  Directory,
  /** It is extracted somewhere else, but not by those who pass over the extra fields. */
  Renamed,
  /** Nor by those who do not know the encoding either. */
  Undecoded,
  /** Nor by those who take one of the names in the local header. */
  Respelled,
}
type Claimant =
  | { readonly kind: ClaimantKind.FileOrSymlink }
  | { readonly kind: ClaimantKind.Directory }
  | { readonly kind: ClaimantKind.Renamed }
  | { readonly kind: ClaimantKind.Undecoded }
  | { readonly kind: ClaimantKind.Respelled; readonly value: usize };

/** With one for each of `Entry.localNames`. */
const CLAIMANT_COUNT: usize = 6;

/** Sorts like `(index, self)`. */
function claimantNumber(self: Claimant, index: usize): usize {
  const x = index * CLAIMANT_COUNT;
  let x2: usize;
  switch (self.kind) {
    case ClaimantKind.FileOrSymlink:
      x2 = 0;
      break;
    case ClaimantKind.Directory:
      x2 = 1;
      break;
    case ClaimantKind.Renamed:
      x2 = 2;
      break;
    case ClaimantKind.Undecoded:
      x2 = 3;
      break;
    case ClaimantKind.Respelled: {
      const nth = self.value;
      x2 = 4 + nth;
      break;
    }
  }
  return x + x2;
}

function claimantWithIndex(number: usize): [Claimant, usize] {
  const by2 = number % CLAIMANT_COUNT;
  let by: Claimant;
  switch (by2) {
    case 0:
      by = { kind: ClaimantKind.FileOrSymlink };
      break;
    case 1:
      by = { kind: ClaimantKind.Directory };
      break;
    case 2:
      by = { kind: ClaimantKind.Renamed };
      break;
    case 3:
      by = { kind: ClaimantKind.Undecoded };
      break;
    default:
      by = { kind: ClaimantKind.Respelled, value: by2 - 4 };
  }
  return [by, Math.trunc(number / CLAIMANT_COUNT)];
}

/** What those go by, as it is stored and in UTF-8 */
function claimantNamesOf(
  self: Claimant,
  entry: Pinned<Entry>,
  encoding: ((a: Bytes, b: Pinned<Buf>) => void) | null,
): [Bytes, Cow<Bytes, Pinned<Buf>>] {
  const central = entry.header.name;
  let rawName: Bytes;
  let lacksEncoding: boolean;
  switch (self.kind) {
    case ClaimantKind.FileOrSymlink:
    case ClaimantKind.Directory:
      return [central, viaErrorProblem(() => entry.header.getName())];
    case ClaimantKind.Renamed:
      rawName = central;
      lacksEncoding = entry.header.lacksEncodingOf(central);
      break;
    case ClaimantKind.Undecoded:
      rawName = central;
      lacksEncoding = false;
      break;
    case ClaimantKind.Respelled: {
      const nth = self.value;
      rawName = entry.localNames[nth];
      lacksEncoding = nth === 0 && entry.lacksLocalEncoding();
      break;
    }
  }
  const name = pinned(decodeForOthers(rawName, encoding !== null && lacksEncoding ? encoding : null));
  return [rawName, { kind: CowKind.Owned, value: name }];
}

/** One entry hides another only if it does so for everybody. An empty file makes way for a directory. */
function settleSharedPaths(
  archive: Archive,
  claims: Pinned<Vec<Wide>>,
  isPicked: Pinned<DynamicBitSet>,
  encoding: ((a: Bytes, b: Pinned<Buf>) => void) | null,
): void {
  "use noinline";
  sortPart(claims.room, 0, claims.length, (x, y) => (x.isBelow(y) ? -1 : bitOf(y.isBelow(x))));
  for (const item of chunkByList(claims.all(), (a, b) => a.shr(64).equals(b.shr(64)))) {
    if (item.length <= 1) continue;
    const entries = pinned(new Vec<[Pinned<Buf> | null, Claimant, usize, Pinned<Entry>]>());
    entries.reserve(item.length);
    for (const item2 of item) {
      const [by, index] = claimantWithIndex(usizeOf(item2.low));
      const entry = archive.entry(index);
      if (entry === null) continue;
      const name: Cow<Bytes, Pinned<Buf>> = claimantNamesOf(by, entry, encoding)[1];
      entries.push([destinationOf(cowDeref_U8s(name), false), by, index, entry]);
    }
    trySortSliceUnstableBy(entries.all(), (a, b) => {
      const x = a[2];
      const x2 = b[2];
      return orderOfOptions(a[0], b[0], (x, y) => orderOfBytes(x.bytes(), y.bytes())) || claimantCmp(a[1], b[1]) || orderOf(x, x2);
    });
    const bufs = chunkByList(entries.all(), (a, b) => {
      const buf = a[0];
      const buf2 = b[0];
      return buf === null || buf2 === null ? buf === null && buf2 === null : isSame(buf.bytes(), buf2.bytes());
    });
    for (const same of bufs) {
      const files = partitionPoint(same, 0, same.length, it => it[1].kind === ClaimantKind.FileOrSymlink);
      const files2 = subarray(same, 0, files);
      const others = subarray(same, files);
      if (files2.length === 0) continue;
      const first = files2[0][3];
      // To those who go by the local headers, the place can be free.
      let isFree: boolean = true;
      for (const [here, , , entry] of files2) {
        const names: [Bytes, Cow<Bytes, Pinned<Buf>>] = claimantNamesOf({ kind: ClaimantKind.Respelled, value: 0 }, entry, encoding);
        const local: Bytes = names[0];
        const name: Cow<Bytes, Pinned<Buf>> = names[1];
        let holds: boolean = isFree && local.length !== 0;
        if (holds) {
          const destination = destinationOf(cowDeref_U8s(name), false);
          holds = !(destination === null || here === null
            ? destination === null && here === null
            : isSame(destination.bytes(), here.bytes()));
        }
        isFree = holds;
      }
      const others2 = (): Lasting<[Pinned<Buf> | null, Claimant, usize, Pinned<Entry>][]> => {
        const vec: Pinned<Vec<[Pinned<Buf> | null, Claimant, usize, Pinned<Entry>]>> = new Vec<
          [Pinned<Buf> | null, Claimant, usize, Pinned<Entry>]
        >();
        for (const other of others) {
          if (!(!isFree || !equalsClaimant(other[1], { kind: ClaimantKind.Respelled, value: 0 }))) continue;
          vec.push(other);
        }
        return vec.all();
      };
      const others22: Gc<Ref<Lasting<[Pinned<Buf> | null, Claimant, usize, Pinned<Entry>][]>>> = new Ref<
        Lasting<[Pinned<Buf> | null, Claimant, usize, Pinned<Entry>][]>
      >(others2());
      let found: boolean = true;
      for (;;) {
        const left = others22.value;
        if (left.length === 0) break;
        others22.value = subarray(left, 1);
        if (left[0][1].kind !== ClaimantKind.Directory) {
          found = false;
          break;
        }
      }
      const makeWay = found && files2.every(x => x[3].isEmptyFile());
      let different: [Pinned<Buf> | null, Claimant, usize, Pinned<Entry>] | null = null;
      for (const item of files2) {
        const entry = item[3];
        if (!isSame(entry.header.name, first.header.name) || entry.kind() !== first.kind()) {
          different = item;
          break;
        }
      }
      let buf2: [Pinned<Buf> | null, Claimant, usize, Pinned<Entry>] | null;
      if (different !== null) {
        buf2 = different;
      } else {
        const others22: Gc<Ref<Lasting<[Pinned<Buf> | null, Claimant, usize, Pinned<Entry>][]>>> = new Ref<
          Lasting<[Pinned<Buf> | null, Claimant, usize, Pinned<Entry>][]>
        >(others2());
        const left = others22.value;
        if (left.length > 0) others22.value = subarray(left, 1);
        buf2 = left.length > 0 && !makeWay ? left[0] : null;
      }
      if (buf2 !== null) {
        const entry = buf2[3];
        throw new ThrownErrorFailure(failureFromZipErrorError(entry.error({ kind: ProblemKind.SharedPath })));
      }
      const others23: Gc<Ref<Lasting<[Pinned<Buf> | null, Claimant, usize, Pinned<Entry>][]>>> = new Ref<
        Lasting<[Pinned<Buf> | null, Claimant, usize, Pinned<Entry>][]>
      >(others2());
      const left = others23.value;
      if (left.length > 0) others23.value = subarray(left, 1);
      if (left.length > 0) {
        for (const item of files2) isPicked.unset(item[2]);
      }
    }
  }
}

/** Some let such a `..` undo the name in front of it, and some drop it. */
function turnsBack(name: Bytes): boolean {
  const iterator = splitAny(name, letters("/\\"));
  if (!contains(name, letters(".."))) return false;
  let found: boolean = false;
  let skips = true;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    if (!isNonEmptyField(it)) continue;
    if (skips && ((it.length === 1 && it[0] === ch(".")) || isText(it, ".."))) continue;
    skips = false;
    if (isText(it, "..")) {
      found = true;
      break;
    }
  }
  return found;
}

/** To those who know the encoding, or else do not take a backslash for half of a character. */
function decodeForOthers(rawName: Bytes, encoding: ((a: Bytes, b: Pinned<Buf>) => void) | null): Buf {
  if (encoding !== null) {
    const decoded = pinned(new Buf());
    const result = failureOf(() => encoding(rawName, decoded), ThrownErrorProblem);
    if (!(result instanceof ThrownErrorProblem && result.error.kind === ProblemKind.OtherEncoding)) {
      let buf: Pinned<Buf>;
      try {
        if (result instanceof ThrownErrorProblem) throw result;
        buf = decoded;
      } catch (e) {
        if (!(e instanceof ThrownErrorProblem)) throw e;
        throw new ThrownErrorFailure(failureFromErrorProblem(e.error));
      }
      return buf.moved();
    }
  }
  const all = pinned(new Buf());
  all.reserveExactly(rawName.length);
  for (const item of rawName) all.push(item === ch("\\") ? ch("/") : item);
  const x = viaErrorProblem(() => decodeName(all.bytes()));
  const buf = x.kind === CowKind.Owned ? x.value : all;
  return buf.moved();
}

/** Wherever anybody extracts it, as whatever. */
function maySelect(filter: (a: Bytes) => Verdict, name: Bytes): boolean {
  const dropped = pinned(new Buf());
  dropped.reserveExactly(name.length + 3);
  const iterator = splitAny(name, letters("/\\"));
  for (let part = iterator.next(); part !== null; part = iterator.next()) {
    if (!isNonEmptyField(part)) continue;
    if (isText(part, "..")) continue;
    dropped.add(part);
    dropped.push(ch("/"));
  }
  const len = dropped.length;
  // unzip makes underscores of them.
  const iterator2 = splitAny(name, letters("/\\"));
  let sum: Bytes | null = null;
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    if (!isNonEmptyField(next)) continue;
    sum = next;
  }
  if (sum !== null && ((sum.length === 1 && sum[0] === ch(".")) || isText(sum, ".."))) {
    for (const item of sum) dropped.push(ch("_"));
  }
  if (destinationOf(dropped.bytes(), true) === null) return true;
  const all: Lasting<Bytes[]> = [name, dropped.room.subarray(0, len), dropped.bytes()];
  for (const name of all) {
    const directory = destinationOf(name, true);
    if (directory !== null && (selects(filter, directory.bytes()) || selects(filter, directory.room.subarray(0, directory.length - 1))))
      return true;
  }
  return false;
}

function claim(claims: Pinned<Vec<Wide>>, destination: Bytes, index: usize, by: Claimant): void {
  byHashAdd(claims, hash(trimRight(destination, letters("/"))), claimantNumber(by, index));
}

/** Unless that leads to `destination`. */
function claimForOthers(
  claims: Pinned<Vec<Wide>>,
  given: [Pinned<Entry>, usize],
  by: Claimant,
  destination: Bytes | null,
  encoding: ((a: Bytes, b: Pinned<Buf>) => void) | null,
): void {
  const entry = given[0];
  const index = given[1];
  const names: [Bytes, Cow<Bytes, Pinned<Buf>>] = claimantNamesOf(by, entry, encoding);
  const rawName: Bytes = names[0];
  const name: Cow<Bytes, Pinned<Buf>> = names[1];
  if (turnsBack(rawName)) {
    throw new ThrownErrorFailure(failureFromZipErrorError(entry.error({ kind: ProblemKind.NameTurnsBack })));
  }
  const other = destinationOf(cowDeref_U8s(name), entry.kind() === EntryKind.Directory);
  if (other !== null && !(destination !== null && isSame(destination, other.bytes()))) {
    claim(claims, other.bytes(), index, by);
  }
}

/** Where an entry goes, and whether it is selected. Of those that are not, only the directories are of interest. */
function placeOf(
  entry: Pinned<Entry>,
  index: usize,
  filter: ((a: Bytes) => Verdict) | null,
  encoding: ((a: Bytes, b: Pinned<Buf>) => void) | null,
  claims: Pinned<Vec<Wide>>,
): [Pinned<Buf>, boolean] | null {
  "use noinline";
  const name = viaErrorProblem(() => entry.header.getName());
  const rawName = entry.header.name;
  if (containsChar(cowDeref_U8s(name), 0)) {
    throw new ThrownErrorFailure(failureFromZipErrorError(entry.error({ kind: ProblemKind.NulInName })));
  }
  if (!entry.header.hasOneName() || !entry.header.hasSimilarNames()) {
    throw new ThrownErrorFailure(failureFromZipErrorError(entry.error({ kind: ProblemKind.AmbiguousName })));
  }
  // 4.4.17.1: it was read from standard input.
  const isNameless = cowDeref_U8s(name).length === 0 && entry.kind() === EntryKind.File;
  // unzip keeps to the name in front of it.
  if (rawName.length === 0 && index !== 0) {
    throw new ThrownErrorFailure(failureFromZipErrorError(entry.error({ kind: ProblemKind.AmbiguousName })));
  }
  const x = turnsBack(cowDeref_U8s(name)) || turnsBack(rawName);
  const problem: Problem | null = x
    ? { kind: ProblemKind.NameTurnsBack }
    : entry.hasContentsWithoutFile() && !isNameless
      ? { kind: ProblemKind.ContentsWithoutFile }
      : null;
  if (problem !== null) {
    if (
      filter !== null &&
      !maySelect(filter, cowDeref_U8s(name)) &&
      !maySelect(filter, cowDeref_U8s(claimantNamesOf({ kind: ClaimantKind.Renamed }, entry, encoding)[1])) &&
      !maySelect(filter, cowDeref_U8s(claimantNamesOf({ kind: ClaimantKind.Undecoded }, entry, encoding)[1]))
    )
      return null;
    throw new ThrownErrorFailure(failureFromZipErrorError(entry.error(problem)));
  }
  const isDirectory = entry.kind() === EntryKind.Directory;
  const destination: Pinned<Buf> | null = isNameless ? new Buf() : destinationOf(cowDeref_U8s(name), isDirectory);
  if (!isSame(cowDeref_U8s(name), rawName)) {
    const destination2: Bytes | null = destination !== null ? destination.bytes() : null;
    claimForOthers(claims, [entry, index], { kind: ClaimantKind.Renamed }, destination2, encoding);
    // Otherwise, the bytes are those of no name in Unicode.
    if (encoding !== null && isValidUtf8(rawName)) {
      claimForOthers(claims, [entry, index], { kind: ClaimantKind.Undecoded }, destination2, encoding);
    }
  }
  if (destination === null) return null;
  const isSelected = filter === null || selects(filter, destination.bytes());
  if (isDirectory) claim(claims, destination.bytes(), index, { kind: ClaimantKind.Directory });
  else if (!isDirectory && isSelected) claim(claims, destination.bytes(), index, { kind: ClaimantKind.FileOrSymlink });
  else return null;
  return [destination, isSelected];
}

function claimForLocalNames(archive: Archive, encoding: ((a: Bytes, b: Pinned<Buf>) => void) | null, claims: Pinned<Vec<Wide>>): void {
  "use noinline";
  const all = archive.places.all();
  let count = 0;
  for (const index of all) {
    const entry = archive.entryAt(index);
    if (entry === null) continue;
    const i = count++;
    for (let i2 = 0; i2 < 2; i2++) {
      const name = entry.localNames[i2];
      if (name.length === 0) continue;
      const isDirectory = entry.kind() === EntryKind.Directory;
      const destination = destinationOf(cowDeref_U8s(viaErrorProblem(() => entry.header.getName())), isDirectory);
      const by: Claimant = { kind: ClaimantKind.Respelled, value: i2 } as Claimant;
      const destination2: Bytes | null = destination !== null ? destination.bytes() : null;
      claimForOthers(claims, [entry, i], by, destination2, encoding);
    }
  }
}

function contentsOf(entry: Pinned<Entry>): [Pinned<Contents>, EntryKind] {
  "use noinline";
  const kind = entry.kind();
  const contents: Pinned<Contents> | ThrownErrorProblem =
    kind === EntryKind.Directory
      ? caught(() => entry.contents(), ThrownErrorProblem)
      : caught(() => entry.contentsToDecrypt(), ThrownErrorProblem);
  // There is nobody to count on the size.
  let contents2: Pinned<Contents>;
  try {
    try {
      if (contents instanceof ThrownErrorProblem) throw contents;
      contents2 = contents;
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownZipErrorError(entry.error(e.error));
    }
  } catch (e) {
    if (!(e instanceof ThrownZipErrorError)) throw e;
    throw new ThrownErrorFailure(failureFromZipErrorError(e.error));
  }
  const contents3 = pinned(
    new Contents(
      contents2.method,
      contents2.flags,
      contents2.crc32,
      contents2.size,
      entry.sizeStep() * u64(bitOf(entry.place.size > u64(PIECE_LEN))),
      contents2.compressedSize,
      contents2.offset,
      contents2.encryption === null ? null : copyEncryption(contents2.encryption),
    ),
  );
  if (!entry.hasOneType()) {
    throw new ThrownErrorFailure(failureFromZipErrorError(entry.error({ kind: ProblemKind.AmbiguousType })));
  }
  if ((kind as EntryKind) !== EntryKind.Directory) {
    try {
      try {
        contents3.check();
      } catch (e) {
        if (!(e instanceof ThrownErrorProblem)) throw e;
        throw new ThrownZipErrorError(entry.error(e.error));
      }
    } catch (e) {
      if (!(e instanceof ThrownZipErrorError)) throw e;
      throw new ThrownErrorFailure(failureFromZipErrorError(e.error));
    }
  }
  return [contents3.copy(), kind];
}

/** A slip of the finger should come up as that, and before anything is written. */
function tryPassword(archive: Archive, input: InputView, chosen: Lasting<Pinned<Chosen>[]>, password: AsRef | null): void {
  "use noinline";
  // The traditional kind checks one byte.
  let count = 0;
  for (const entry of chosen) {
    if (!(count < 3)) break;
    if (entry.contents.encryption === null) continue;
    count++;
    let checked: true | ThrownErrorFailure;
    try {
      readerWith(password).checkPassword(input, entry.contents);
      checked = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorFailure)) throw e;
      checked = e;
    }
    try {
      if (checked instanceof ThrownErrorFailure) throw checked;
    } catch (e) {
      if (!(e instanceof ThrownErrorFailure)) throw e;
      throw new ThrownErrorFailure(withName(e.error, archive, entry.index));
    }
    const encryption = entry.contents.encryption;
    if (encryption !== null && encryption.kind === EncryptionKind.Aes) break;
  }
}

/** Fails for all that can be told from the headers, before anything is decompressed. `pick` gets the destination. The directories that are not selected come second. */
function choose(
  archive: Archive,
  input: InputView,
  filter: ((a: Bytes) => Verdict) | null,
  options: ReadOptions,
  pick: (a: Pinned<Entry>, b: Pinned<Buf>) => Pinned<Target> | null,
): [Pinned<Vec<Pinned<Chosen>>>, Pinned<Vec<Pinned<Target>>>] {
  "use noinline";
  const encoding = options.encoding;
  if (encoding !== null) {
    viaZipError(() => archive.decodeNames(encoding));
  }
  const picked = pinned(new Vec<[usize, Pinned<Target>]>());
  const claims = pinned(new Vec<Wide>());
  let total: u64 = 0n;
  const passedOver = pinned(new Vec<Pinned<Target>>());
  const isPicked = pinned(DynamicBitSet.initEmpty(archive.entryCount()));
  const all = archive.places.all();
  let count = 0;
  for (const index of all) {
    const entry = archive.entryAt(index);
    if (entry === null) continue;
    const i = count++;
    const place = placeOf(entry, i, filter, encoding, claims);
    if (place === null) continue;
    const [destination, isSelected] = place;
    if (!isSelected) {
      const with_ = caught(() => pick(entry, destination), ThrownErrorFailure);
      if (!(with_ instanceof ThrownErrorFailure) && with_ !== null) {
        passedOver.reserve(1);
        passedOver.push(with_);
      }
      continue;
    }
    const directories = u64(immutableCountChar(destination.bytes(), ch("/")));
    const with_ = pick(entry, destination);
    if (with_ !== null) {
      total = wrapU64(total + directories * DIRECTORY_LEN);
      picked.reserve(1);
      picked.push([i, with_]);
      isPicked.set(i);
    }
  }
  archive.locate(input, index => isPicked.isSet(index));
  claimForLocalNames(archive, encoding, claims);
  settleSharedPaths(archive, claims, isPicked, encoding);
  const limit = mostContentsOf(viewSize(input));
  const chosen = pinned(new Vec<Pinned<Chosen>>());
  chosen.reserve(picked.length);
  const targets = picked.all();
  for (const [index, with_] of targets) {
    const entry = archive.entry(index);
    if (!(entry !== null && isPicked.isSet(index))) continue;
    const entryContentsOf = contentsOf(entry);
    const contents = pinned(entryContentsOf[0].copy());
    const kind = entryContentsOf[1];
    if (kind !== EntryKind.Directory) total = saturatingAddU64(total, contents.size);
    chosen.push(new Chosen(index, contents.copy(), kind, with_.moved()));
  }
  // DEFLATE keeps to the limit by itself, but leaves nothing of it for others then.
  if (!chosen.all().every(x => x.contents.method === STORE || x.contents.method === METHOD_DEFLATE)) {
    for (const item of chosen.all()) item.contents.sizeStep = 0n;
  }
  if (total > limit) {
    throw new ThrownErrorFailure(failureFromErrorProblem({ kind: ProblemKind.ContentsTooLarge, value: limit }));
  }
  tryPassword(archive, input, chosen.all(), options.password);
  return [chosen, passedOver];
}

function withName(error: Failure, archive: Archive, index: usize): Failure {
  const entry = archive.entry(index);
  if (error.kind === FailureKind.Zip && entry !== null) {
    const error2 = error.value;
    return failureFromZipErrorError(entry.error(error2.problem));
  }
  return error;
}

export class Queue implements Value {
  readonly nextBatchAt: Inline<Lasting<usize[]>, 1>;

  get nextBatch(): usize {
    return this.nextBatchAt[0];
  }

  set nextBatch(x: usize) {
    this.nextBatchAt[0] = x;
  }

  readonly firstFailureAt: Inline<Lasting<usize[]>, 1>;

  get firstFailure(): usize {
    return this.firstFailureAt[0];
  }

  set firstFailure(x: usize) {
    this.firstFailureAt[0] = x;
  }

  constructor(
    readonly input: Input,
    readonly password: AsRef | null,
    readonly files: Inline<Pinned<Vec<Pinned<Chosen>>>>,
    /** Of `files`. One thread takes all of it, in order. */
    readonly batches: Inline<Pinned<Vec<[usize, usize]>>>,
    nextBatch: usize,
    /** The index of the first entry that failed. Those in front of it go on, so it is the same one every time. */
    firstFailure: usize,
    readonly failure: Inline<Pinned<GuardedBy2<Failure | null>>>,
  ) {
    this.nextBatchAt = [nextBatch];
    this.firstFailureAt = [firstFailure];
  }

  moved(): Queue {
    return new Queue(
      this.input,
      this.password,
      this.files.moved(),
      this.batches.moved(),
      this.nextBatch,
      this.firstFailure,
      this.failure.moved(),
    );
  }

  static new(input: Input, password: AsRef | null, files: Pinned<Vec<Pinned<Chosen>>>): Pinned<Queue> {
    let inputLives = true;
    try {
      const weighed = pinned(new Vec<[u64, [usize, usize]]>());
      let start: usize = 0;
      let weight: u64 = 0n;
      const all = files.all();
      for (let at = 0; at < all.length; at++) {
        const file = all[at];
        weight = wrapU64(weight + wrapU64(OVERHEAD + file.contents.size));
        const at2 = at + 1;
        if (at2 >= files.length || (weight >= FULL_BATCH && file.with_.firstAlike !== files.room[at2].with_.firstAlike)) {
          weighed.reserve(1);
          weighed.push([weight, [start, at + 1]]);
          start = at + 1;
          weight = 0n;
        }
      }
      // What takes long begins first.
      sortByKey(
        weighed.all(),
        ([weight, batch]: [u64, [usize, usize]]): [u64, usize] => {
          return [weight / MIB, batch[0]];
        },
        reverseU64AndUsizeCmpOrd2,
      );
      inputLives = false;
      const weighedAll = weighed.all();
      const vec = pinned(new Vec<[usize, usize]>());
      vec.reserve(weighedAll.length);
      for (const item of weighedAll) vec.push(item[1]);
      return new Queue(
        input,
        password,
        files.moved(),
        /* batches */ vec.moved(),
        /* nextBatch */ 0,
        /* firstFailure */ USIZE_MAX,
        GuardedBy2.init<Failure | null>(null).moved(),
      );
    } finally {
      if (inputLives) dropInputInput(input);
    }
  }

  reader(this: Pinned<Queue>): Pinned<Reader> {
    return readerWith(this.password);
  }

  helpers(this: Pinned<Queue>): usize {
    return Math.max(this.batches.length - 1, 0);
  }

  /** `read` gets a place in `files`. */
  workOff(this: Pinned<Queue>, shift: Shift, read: (a: usize) => void): void {
    const take = (): [usize, usize] | null => {
      let was: usize = this.nextBatchAt[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(this.nextBatchAt, 0, was, was + 1);
        isDone = old === was;
        was = old;
      }
      return was < this.batches.length ? this.batches.room[was] : null;
    };
    while (!isOver(shift)) {
      const batch = take();
      if (batch === null) break;
      const [from, end] = batch;
      for (let at = from; at < end; at++) {
        const index = this.files.room[at].index;
        if (index > this.firstFailureAt[0]) continue;
        let result: true | ThrownErrorFailure;
        try {
          read(at);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownErrorFailure)) throw e;
          result = e;
        }
        if (result instanceof ThrownErrorFailure) {
          const error = result.error;
          using failure = this.failure.lock();
          let was: usize = this.firstFailureAt[0];
          let isDone = false;
          while (!isDone) {
            const old = Relaxed.compareExchange(this.firstFailureAt, 0, was, Math.min(was, index));
            isDone = old === was;
            was = old;
          }
          if (index < was) failure.unsynchronizedValue = error;
        }
      }
    }
  }

  finish(this: Pinned<Queue>, archive: Archive): Vec<Pinned<Chosen>> {
    try {
      const error = this.failure.unsynchronizedValue;
      this.failure.unsynchronizedValue = null;
      if (error !== null) throw new ThrownErrorFailure(withName(error, archive, this.firstFailureAt[0]));
      return this.files.moved();
    } finally {
      dropReadQueue(this);
    }
  }
}

const FULL_BATCH: u64 = 0x40000n; // 0x100n * 0x400n

/** What any file weighs, in bytes. */
const OVERHEAD: u64 = 0x4000n;

export class Extraction implements Value {
  constructor(
    readonly queue: Inline<Pinned<Queue>>,
    readonly paths: Inline<Pinned<Buf>>,
    readonly disk: Inline<Pinned<Destination>>,
    /** A directory takes one new file at a time, and the threads that wait for it in the kernel spin. */
    readonly lanes: Lasting<Pinned<Mutex>[]>,
  ) {}

  extract(
    this: Pinned<Extraction>,
    file: Pinned<Chosen>,
    path: Pinned<GenericPath<Pinned<HeapBackend>>>,
    reader: Pinned<Reader>,
    buffer: Pinned<Buf>,
  ): void {
    const input = inputView(this.queue.input);
    const read = (reader: Pinned<Reader>, buffer: Pinned<Buf>): Progress => {
      buffer.length = 0;
      return reader.read(input, buffer, PIECE_LEN);
    };
    let progress = read(reader, buffer);
    // Only the end tells for sure that it is the right password.
    if (progress === Progress.More && file.contents.encryption !== null && this.disk.has(path)) {
      while (read(reader, buffer) === Progress.More) {}
      viaErrorProblem(() => reader.start(file.contents.copy(), Checksum.Verify));
      progress = read(reader, buffer);
    }
    const turn = this.lanes[file.with_.lane].lockGuard();
    let turnLives = true;
    try {
      let output: Pinned<File>;
      try {
        output = this.disk.createFile(path, file.with_.perm);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
      }
      let resultLives = true;
      try {
        turnLives = false;
        mutexGuardDrop(turn);
        let result: true | ThrownErrorFailure;
        for (;;) {
          let result2: true | ThrownSysErrorError;
          try {
            output.writeAll(buffer.bytes());
            result2 = true;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result2 = e;
          }
          if (result2 instanceof ThrownSysErrorError) {
            const err = result2.error;
            result = new ThrownErrorFailure({ kind: FailureKind.Write, value: withPath(err, path) });
            break;
          }
          if ((progress as Progress) === Progress.Done) {
            result = true;
            break;
          }
          const result3 = caught(() => read(reader, buffer), ThrownErrorFailure);
          if (!(result3 instanceof ThrownErrorFailure)) {
            progress = result3;
          } else {
            const err = result3.error;
            result = new ThrownErrorFailure(err);
            break;
          }
        }
        this.disk.setModified(output.handle, file.with_.modified);
        resultLives = false;
        output.drop();
        try {
          if (result instanceof ThrownErrorFailure) throw result;
        } catch (e) {
          if (!(e instanceof ThrownErrorFailure)) throw e;
          failureOf(() => this.disk.removeFile(path), ThrownSysErrorError);
          throw new ThrownErrorFailure(e.error);
        }
        return;
      } finally {
        if (resultLives) output.drop();
      }
    } finally {
      if (turnLives) mutexGuardDrop(turn);
    }
  }

  run(this: Pinned<Extraction>, shift: Shift): void {
    const reader = this.queue.reader();
    const buffer = pinned(new Buf());
    const path = pinned(GenericPath.new());
    this.queue.workOff(shift, at => {
      const file = this.queue.files.room[at];
      path.setHeapBackend(file.with_.pathIn(this.paths.bytes()));
      viaErrorProblem(() => reader.start(file.contents.copy(), Checksum.Verify));
      this.extract(file, path, reader, buffer);
    });
  }
}

/** For each of `hashes`, where it occurs first. */
function firstOfEach(hashes: Lasting<u64[]>): Vec<usize> {
  const byHash = pinned(new Vec<Wide>());
  byHash.reserve(hashes.length);
  for (let item = 0; item < hashes.length; item++) {
    const hash = hashes[item];
    byHashAdd(byHash, hash, item);
  }
  const first = pinned(gathered([0, hashes.length]));
  sortPart(byHash.room, 0, byHash.length, (x, y) => (x.isBelow(y) ? -1 : bitOf(y.isBelow(x))));
  for (const item of chunkByList(byHash.all(), (a, b) => a.shr(64).equals(b.shr(64)))) {
    const vec = pinned(new Vec<usize>());
    vec.reserve(item.length);
    for (const item2 of item) vec.push(usizeOf(item2.low));
    let places = vec.all();
    const left = places;
    if (left.length > 0) places = subarray(left, 1);
    if (left.length > 0) {
      const head = left[0];
      for (const place of places) first.room[place] = head;
    }
  }
  return first.moved();
}

/** Returns whether symlinks that are there lead to any of `chosen`, and leaves out what they lead to a path that is excluded. */
function followSymlinks(
  chosen: Pinned<Vec<Pinned<Chosen>>>,
  passedOver: Pinned<Vec<Pinned<Target>>>,
  paths: Bytes,
  disk: Pinned<Destination>,
  filter: ((a: Bytes) => Verdict) | null,
): boolean {
  const folder = (entry: Pinned<Chosen>): Bytes => {
    if (entry.kind === EntryKind.Directory) return entry.with_.pathIn(paths);
    return dirname(entry.with_.pathIn(paths)) ?? NOTHING;
  };
  const all = chosen.all();
  const end = chosen.length;
  const count = Math.min(all.length, end);
  const vec = pinned(new Vec<[Bytes, usize]>());
  vec.reserve(count);
  for (let i = 0; i < count; i++) vec.push([folder(all[i]), i]);
  trySortSliceUnstableBy<[Bytes, usize]>(vec.all(), (a, b) => {
    const x = a[1];
    const x2 = b[1];
    return orderOfBytes(a[0], b[0]) || orderOf(x, x2);
  });
  let hasFollowed: boolean = false;
  for (const same of chunkByList(vec.all(), (a, b) => isSame(a[0], b[0]))) {
    const folder = same[0][0];
    const real = disk.whereSymlinksLead(folder);
    if (real === null) continue;
    hasFollowed = true;
    if (filter === null) break;
    for (const [, at] of same) {
      const item = chosen.room[at];
      const with_ = item.with_;
      const path = pinned(GenericPath.fromU8(with_.pathIn(paths)));
      let isLeftOut: boolean;
      if (!(real instanceof ThrownSysErrorError)) {
        const name = pinned(GenericPath.fromU8(path.asSlice().subarray(folder.length)));
        const self = pinned(GenericPath.join([real.bytes(), name.asSlice()]));
        isLeftOut = isExcluded(filter, self.asSlice(), item.kind === EntryKind.File);
      } else if (real instanceof ThrownSysErrorError && item.kind === EntryKind.Symlink) {
        isLeftOut = true;
      } else {
        if (!(real instanceof ThrownSysErrorError)) unreachable();
        const err = real.error;
        throw new ThrownErrorFailure({ kind: FailureKind.Write, value: withPath(err, path) });
      }
      with_.isLeftOut = isLeftOut;
    }
  }
  const list = pinned(vecOf(chosen.taken().all()));
  const leftOut = pinned(
    new ExtractIf<Pinned<Chosen>, Lasting<Pinned<Chosen>[]>, Pinned<Chosen>>(chosen, list.all(), entry => entry.with_.isLeftOut),
  );
  try {
    for (let directory = leftOut.next_2(); directory !== null; directory = leftOut.next_2()) {
      if (directory.kind !== EntryKind.Directory) continue;
      passedOver.reserve(1);
      passedOver.push(directory.with_.moved());
    }
  } finally {
    dropExtractIfReadChosenFn(leftOut);
  }
  return hasFollowed;
}

/** Sorted */
function identities(files: Lasting<Pinned<Chosen>[]>, paths: Bytes, disk: Pinned<Destination>): Vec<[u64, u64]> {
  const all = pinned(new Vec<[u64, u64]>());
  const path = pinned(GenericPath.new());
  all.reserve(files.length);
  for (const file of files) {
    path.setHeapBackend(file.with_.pathIn(paths));
    const identityOf = disk.identityOf(path);
    if (identityOf !== null) all.push(identityOf);
  }
  trySortSliceUnstableBy<[u64, u64]>(all.all(), (a: [u64, u64], b: [u64, u64]) => {
    const x = a[0];
    const x2 = b[0];
    const x3 = a[1];
    const x4 = b[1];
    return orderOf(x, x2) || orderOf(x3, x4);
  });
  return all.moved();
}

/** Those with more than ASCII in them, in whatever folder: the way to one can lead through symlinks. */
class Names implements Value {
  constructor(
    /** Sorted */
    readonly hashes: Pinned<Vec<u64>>,
    /** Whether any is stored in another encoding */
    readonly areMixed: boolean,
  ) {}

  static of(archive: Archive): Names {
    const hashes = pinned(new Vec<u64>());
    let areMixed: boolean = false;
    for (const place of archive.places.all()) {
      const entryAt = archive.entryAt(place);
      if (entryAt === null) continue;
      const header = entryAt.header;
      const stored = header.name;
      const path = viaErrorProblem(() => header.getName());
      areMixed ||= !isAscii(stored) && !isSame(cowDeref_U8s(path), stored);
      const iterator = splitAny(cowDeref_U8s(path), letters("/\\"));
      for (let name: Bytes | null = iterator.next(); name !== null; name = iterator.next()) {
        if (!isNonEmptyField(name)) continue;
        if (isAscii(name)) continue;
        hashes.reserve(1);
        hashes.push(hash(name));
      }
    }
    sortPart(hashes.room, 0, hashes.length, (x, y) => orderOf(x, y));
    return new Names(hashes, areMixed);
  }

  /** For a target that can be UTF-8 as well as what it is `decoded` from */
  speakFor(target: Bytes, decoded: Bytes): boolean {
    const self = this;
    const isKnown = (name: Bytes): boolean => {
      const key = hash(name);
      return !(searchBy(self.hashes.all(), x => orderOf(x, key)) instanceof ThrownUsize);
    };
    const iterator = split(target, letters("/"));
    let count = 0;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (!isKnown(next)) continue;
      count++;
    }
    const iterator2 = split(decoded, letters("/"));
    let count2 = 0;
    for (let next = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) {
      if (!isKnown(next)) continue;
      count2++;
    }
    return count >= count2 && (count > 0 || !self.areMixed);
  }
}

/** Name by name, each of which need not be in `encoding` */
function decodeTarget(target: Bytes, encoding: ((a: Bytes, b: Pinned<Buf>) => void) | null): Buf {
  // Where there are symlinks, a backslash is no slash. `decodeName` goes by whether there is one.
  const withSlash = pinned(GenericPath.fromU8(target));
  withSlash.extendFromSlice(letters("/"));
  const usual = viaErrorProblem(() => decodeName(withSlash.asSlice()));
  const decoded = pinned(new Buf());
  const other = pinned(new Buf());
  const iterator = split(target, letters("/"));
  const iterator2 = split(cowDeref_U8s(usual), letters("/"));
  const all: Pinned<Vec<Bytes>> = new Vec<Bytes>();
  for (let next = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) {
    all.push(next);
  }
  const bytess = all.all();
  let count = 0;
  for (;;) {
    const stored = iterator.iteratorNext();
    if (stored === null) break;
    if (!(count < bytess.length)) break;
    const i = count++;
    const usual = bytess[i];
    other.length = 0;
    let name: Bytes;
    if (encoding !== null && !isAscii(stored)) {
      const result = failureOf(() => encoding(stored, other), ThrownErrorProblem);
      if (result instanceof ThrownErrorProblem && result.error.kind === ProblemKind.OtherEncoding) {
        name = usual;
      } else {
        try {
          if (result instanceof ThrownErrorProblem) throw result;
          name = other.bytes();
        } catch (e) {
          if (!(e instanceof ThrownErrorProblem)) throw e;
          throw new ThrownErrorFailure(failureFromErrorProblem(e.error));
        }
      }
    } else {
      name = usual;
    }
    decoded.reserve(name.length + 1);
    decoded.add(name);
    decoded.push(ch("/"));
  }
  decoded.length > 0 ? decoded.pop() : null;
  return decoded.moved();
}

/** Those of `directories` that have one of `taken` in them, outer ones first. */
function onTheWay(directories: Pinned<Vec<Pinned<Target>>>, paths: Bytes, taken: Lasting<Bytes[]>): Vec<Pinned<Target>> {
  if (directories.all().every(x => x.perm === null)) return new Vec<Pinned<Target>>();
  const sorted = pinned(new Vec<Bytes>());
  for (const path of taken) {
    sorted.reserve(1);
    sorted.push(path);
  }
  trySortSliceUnstableBy<Bytes>(sorted.all(), (a, b) => {
    return orderOfBytes(a, b);
  });
  directories.retain(directory => {
    const slash = 47;
    const inside = (): Lasting<u8[]> => {
      const pathIn = directory.pathIn(paths);
      const vec = pinned(new Vec<u8>());
      for (const item of pathIn) vec.push(item);
      for (const item of [slash] as const) vec.push(item);
      return vec.all();
    };
    const first = partitionPoint(sorted.room, 0, sorted.length, it => {
      const buf = pinned(new Buf());
      buf.reserve(it.length);
      for (const item of it) buf.push(item);
      const left = inside();
      const buf2 = pinned(new Buf());
      buf2.reserve(left.length);
      for (const item of left) buf2.push(item);
      return orderOfBytes(buf.bytes(), buf2.bytes()) < 0;
    });
    if (first >= sorted.length) return false;
    const item = sorted.room[first];
    const count = Math.min(item.length, Math.max(directory.path[1] - directory.path[0], 0) + 1);
    const left = inside();
    return count === left.length && allFrom(0, count, i => item[i] === left[i]);
  });
  sortByKey(
    directories.all(),
    (it: Pinned<Target>): [usize, usize] => [Math.max(it.path[1] - it.path[0], 0), it.path[0]],
    usizeAndUsizeCmpOrd2,
  );
  return directories.moved();
}

/** Returns how many files, directories and symlinks there are now. With `toMs`, they have the times of their entries. */
export function extract(
  input: Input,
  root: Bytes,
  filter: ((a: Bytes) => Verdict) | null,
  toMs: ((a: Modified) => i64) | null,
  options: ReadOptions,
): u32 {
  let inputLives = true;
  try {
    const archive = Archive.open(inputView(input));
    const paths = pinned(new Buf());
    const pick = (entry: Pinned<Entry>, destination: Pinned<Buf>): Pinned<Target> | null => {
      if (destination.length === 0) {
        if (entry.hasContentsWithoutFile()) {
          throw new ThrownErrorFailure(failureFromZipErrorError(entry.error({ kind: ProblemKind.ContentsWithoutFile })));
        }
        return null;
      }
      let result: Pinned<GenericPath<Pinned<HeapBackend>>>;
      try {
        result = pathFor(destination.bytes());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
      }
      const path: Pinned<GenericPath<Pinned<HeapBackend>>> = result;
      // To Windows, it means something else for a directory.
      const mode = entry.header.unixMode();
      const perm =
        mode === 0 && entry.kind() === EntryKind.Directory ? null : mode === 0 ? (entry.header.isReadOnly() ? 292 : null) : mode & 0x1ff;
      const start = paths.length;
      paths.reserve(zStrLen(path.asSlice()));
      paths.add(path.asSlice());
      return Target.new([start, paths.length], perm);
    };
    const [chosen, others]: [Pinned<Vec<Pinned<Chosen>>>, Pinned<Vec<Pinned<Target>>>] = choose(
      archive,
      inputView(input),
      filter,
      options,
      pick,
    );
    if (toMs !== null) {
      for (const item of chosen.all()) {
        const with_ = item.with_;
        const entry = archive.entry(item.index);
        with_.modified = entry !== null ? toMs(entry.modified()) : null;
      }
    }
    let result: Pinned<Destination>;
    try {
      result = Destination.make(root);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
    }
    const disk2 = result;
    const disk = disk2;
    let result2Lives = true;
    try {
      const hasLinks = chosen.all().some(x => x.kind === EntryKind.Symlink);
      const hasFollowed = (hasLinks || filter !== null) && !disk2.isEmpty() && followSymlinks(chosen, others, paths.bytes(), disk2, filter);
      // Otherwise a directory that is listed behind what it contains would not get its permissions.
      sortByKey(
        chosen.all(),
        (entry: Pinned<Chosen>): [i32, usize, usize] => {
          switch (entry.kind) {
            case EntryKind.File:
              return [0, 0, entry.index];
            case EntryKind.Directory:
              return [1, Math.max(entry.with_.path[1] - entry.with_.path[0], 0), entry.index];
            default:
              return [2, 0, entry.index];
          }
        },
        i32AndUsizeAndUsizeCmpOrd2,
      );
      const count = partitionPoint(chosen.room, 0, chosen.length, (it): boolean => it.kind !== EntryKind.Symlink);
      const fileCount = partitionPoint(chosen.room, 0, chosen.length, (it): boolean => (it.kind as EntryKind) === EntryKind.File);
      const path = pinned(GenericPath.new());
      const symlinks = DeferredSymlinks.default();
      const target = pinned(new Buf());
      const reader = readerWith(options.password);
      let names: Names | null = null;
      for (let i = count; i < chosen.length; i++) {
        const link = chosen.room[i];
        if (!(link.contents.size < u64(MAX_PATH_BYTES))) continue;
        target.length = 0;
        const result = failureOf(() => reader.readAll(inputView(input), link.contents.copy(), Checksum.Verify, target), ThrownErrorFailure);
        try {
          if (result instanceof ThrownErrorFailure) throw result;
        } catch (e) {
          if (!(e instanceof ThrownErrorFailure)) throw e;
          throw new ThrownErrorFailure(withName(e.error, archive, link.index));
        }
        const entry = archive.entry(link.index);
        const inHeader = entry !== null ? entry.linkTarget() : null;
        if (inHeader !== null && target.length !== 0 && !isSame(inHeader, target.bytes())) {
          throw new ThrownErrorFailure(withName(failureFromErrorProblem({ kind: ProblemKind.AmbiguousType }), archive, link.index));
        }
        let target2: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: inHeader ?? target.bytes() } as Cow<Bytes, Pinned<Buf>>;
        if (
          entry !== null &&
          entry.header.lacksEncodingOf(cowDeref_U8s(target2)) &&
          immutableCountChar(cowDeref_U8s(target2), ch("/")) < MAX_DEPTH
        ) {
          const decoded = pinned(decodeTarget(cowDeref_U8s(target2), options.encoding));
          // A symlink whose own name is ASCII has no reason to be flagged.
          let isUtf82: boolean = !isSame(decoded.bytes(), cowDeref_U8s(target2)) && isValidUtf8(cowDeref_U8s(target2));
          if (isUtf82) {
            const names2 = names;
            let names3: Names;
            if (names2 !== null) {
              names3 = names2;
            } else {
              names = Names.of(archive);
              names3 = names!;
            }
            isUtf82 = names3.speakFor(cowDeref_U8s(target2), decoded.bytes());
          }
          if (!isUtf82) {
            target2 = { kind: CowKind.Owned, value: decoded } as Cow<Bytes, Pinned<Buf>>;
          }
        }
        path.setHeapBackend(link.with_.pathIn(paths.bytes()));
        symlinks.add(path, cowDeref_U8s(target2), link.with_.modified, filter);
      }
      let rest: Bytes = symlinks.all.bytes();
      const take = (): Bytes | null => {
        const bytes = rest;
        const index = indexOfCharUsize(rest, 0);
        if (index === null) return null;
        const at = index + 1;
        const lhs = bytes.subarray(0, at);
        const bytesLhs = bytes.subarray(at);
        const first: Bytes = lhs;
        rest = bytesLhs;
        return zStrFromSliceWithNul(first);
      };
      const next = (): [Bytes, Bytes] | null => {
        const bytes = take();
        if (bytes === null) return null;
        const bytes2 = take();
        if (bytes2 === null) return null;
        return [bytes, bytes2];
      };
      const vec: Pinned<Vec<Bytes>> = new Vec<Bytes>();
      for (let i = 0; i < count; i++) {
        vec.push(chosen.room[i].with_.pathIn(paths.bytes()));
      }
      for (let item = next(); item !== null; item = next()) {
        vec.push(item[0]);
      }
      const theWay = pinned(onTheWay(others, paths.bytes(), vec.all()));
      let onTheWay2: Lasting<Pinned<Target>[]> = theWay.all();
      // Whatever is wrong with one of them comes up later.
      const makeUpTo = (len: usize, path: Pinned<GenericPath<Pinned<HeapBackend>>>): void => {
        for (;;) {
          const left = onTheWay2;
          const holds: boolean = left.length > 0 && holdsFor(left[0].path, range => Math.max(range[1] - range[0], 0) < len);
          let target: Pinned<Target> | null;
          if (holds) {
            onTheWay2 = subarray(left, 1);
            target = left[0];
          } else {
            target = null;
          }
          const target2: Pinned<Target> | null = target;
          if (target2 === null) break;
          const directory = target2 as Pinned<Target>;
          path.setHeapBackend(directory.pathIn(paths.bytes()));
          failureOf(() => disk2.makeDirectory(path, directory.perm), ThrownSysErrorError);
        }
      };
      for (let i = fileCount; i < count; i++) {
        const directory = chosen.room[i];
        makeUpTo(Math.max(directory.with_.path[1] - directory.with_.path[0], 0), path);
        path.setHeapBackend(directory.with_.pathIn(paths.bytes()));
        try {
          disk2.makeDirectory(path, directory.with_.perm);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
        }
      }
      makeUpTo(USIZE_MAX, path);
      const drain = pinned(chosen.drain(fileCount, count)).all();
      const vec2 = pinned(new Vec<Pinned<Target>>());
      vec2.reserve(drain.length);
      for (const item of drain) {
        vec2.push(item.with_.moved());
      }
      chosen.truncate(fileCount);
      const chosens = chosen.all();
      const vec3 = pinned(new Vec<u64>());
      vec3.reserve(chosens.length);
      for (const chosen of chosens) {
        const folder: Bytes | null = dirname(chosen.with_.pathIn(paths.bytes()));
        vec3.push(hash(folder ?? NOTHING));
      }
      const firstOfEach2 = pinned(firstOfEach(vec3.all())).all();
      for (let at = 0; at < firstOfEach2.length; at++) {
        const first = firstOfEach2[at];
        if (at === first) {
          path.setHeapBackend(chosen.room[at].with_.pathIn(paths.bytes()));
          disk2.makeFolderOf(path, given => {});
        }
        // With fewer, the directory is idle while a thread wakes up.
        chosen.room[at].with_.lane = wrappingAdd(wrappingMulUsize(usizeOf(vec3.room[at]), 3), (0 + Math.trunc(at / 16)) % 3) & 255;
      }
      const chosens2 = chosen.all();
      const vec4 = pinned(new Vec<u64>());
      vec4.reserve(chosens2.length);
      for (const item of chosens2) {
        path.setHeapBackend(item.with_.pathIn(paths.bytes()));
        const self = pinned(GenericPath.fromU8(path.asSlice()).intoPortable());
        const self2 = destinationFolded(self.asSlice());
        vec4.push(hash(self2.asSlice()));
      }
      const chosens3 = chosen.all();
      const firstOfEach3 = pinned(firstOfEach(vec4.all())).all();
      const count2 = Math.min(chosens3.length, firstOfEach3.length);
      for (let i = 0; i < count2; i++) {
        const file = chosens3[i];
        const first = firstOfEach3[i];
        file.with_.firstAlike = first;
      }
      sortByKey(chosen.all(), (file: Pinned<Chosen>): [usize, usize] => [file.with_.firstAlike, file.index], usizeAndUsizeCmpOrd2);
      inputLives = false;
      const queue = Queue.new(input, options.password, chosen);
      let queueLives = true;
      try {
        const helpers = queue.helpers();
        queueLives = false;
        result2Lives = false;
        const extraction = pinned(
          new Extraction(
            queue.moved(),
            paths.moved(),
            disk2.moved(),
            /* lanes */ madeTimes<Pinned<Mutex>>(256, (): Pinned<Mutex> => Mutex.new()),
          ),
        );
        const together = workTogether_ReadExtraction(extraction, helpers);
        const { queue: queue2, paths: paths2, disk } = together;
        let queue2Lives = true;
        try {
          try {
            queue2Lives = false;
            const files = pinned(queue2.finish(archive));
            const extracted = symlinks.mayReplace(disk)
              ? pinned(identities(files.all(), paths2.bytes(), disk))
              : pinned(new Vec<[u64, u64]>());
            const isExtracted = (identity: [u64, u64]): boolean =>
              !(
                searchBy(extracted.all(), x => {
                  const x2 = x[0];
                  const identityX = identity[0];
                  const x3 = x[1];
                  const x4 = identity[1];
                  return orderOf(x2, identityX) || orderOf(x3, x4);
                }) instanceof ThrownUsize
              );
            const isKept = (stat: Pinned<Stat>): boolean => {
              if (ISLNK(stat.stMode)) return hasFollowed;
              const statIdentity = extractDestinationIdentity(stat);
              return statIdentity === null || isExtracted(statIdentity);
            };
            let result: u32;
            try {
              result = symlinks.create(disk, isKept, filter);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
            }
            const created: u32 = result;
            for (const directory of vec2.all()) {
              path.setHeapBackend(directory.pathIn(paths2.bytes()));
              disk.setModifiedOfDirectory(path, directory.modified);
            }
            return ((count >>> 0) + created) >>> 0;
          } finally {
            dropExtractDestinationDestination(disk);
          }
        } finally {
          if (queue2Lives) dropReadQueue(queue2);
        }
      } finally {
        if (queueLives) dropReadQueue(queue);
      }
      unreachable();
    } finally {
      if (result2Lives) dropExtractDestinationDestination(disk);
    }
    unreachable();
  } finally {
    if (inputLives) dropInputInput(input);
  }
  unreachable();
}

export class ReadFile implements Value {
  constructor(
    readonly name: Pinned<Buf>,
    readonly modified: Modified,
    readonly data: Pinned<Buf>,
  ) {}
}

export class Reading implements Value {
  constructor(
    readonly queue: Inline<Pinned<Queue>>,
    readonly data: Inline<Pinned<Vec<Pinned<Buf> | null>>>,
  ) {}

  run(this: Pinned<Reading>, shift: Shift): void {
    const reader = this.queue.reader();
    const input = inputView(this.queue.input);
    this.queue.workOff(shift, at => {
      const data = pinned(new Buf());
      const contents = pinned(this.queue.files.room[at].contents.copy());
      reader.readAll(input, contents, Checksum.Verify, data);
      let isSet = false;
      const turn = beginOnce(addressOfElement(this.data.room, at));
      try {
        if (this.data.room[at] === null) {
          this.data.room[at] = data as Pinned<Buf> | null;
          isSet = true;
        }
      } finally {
        endOnce(turn);
      }
    });
  }
}

/** Only regular files, each named by its `destinationOf`. */
export function readFiles(input: Input, filter: ((a: Bytes) => Verdict) | null, options: ReadOptions): Vec<ReadFile> {
  let inputLives = true;
  try {
    const archive = Archive.open(inputView(input));
    const names = pinned(new Vec<Pinned<Buf>>());
    const pick = (entry: Pinned<Entry>, destination: Pinned<Buf>): Pinned<Target> | null => {
      if (entry.kind() !== EntryKind.File && !entry.isFileToSome()) return null;
      names.reserve(1);
      names.push(destination);
      return Target.new([names.length - 1, names.length], null);
    };
    const files = choose(archive, inputView(input), filter, options, pick)[0];
    files.retain(it => it.kind === EntryKind.File);
    const all = files.all();
    const vec = pinned(new Vec<Pinned<Buf> | null>());
    vec.reserve(all.length);
    for (const item of all) vec.push(null);
    inputLives = false;
    const queue = Queue.new(input, options.password, files);
    let queueLives = true;
    try {
      const helpers = queue.helpers();
      queueLives = false;
      const together = workTogether_ReadReading(new Reading(queue.moved(), vec.moved()), helpers);
      const { queue: queue2, data } = together;
      const files = pinned(queue2.finish(archive));
      const read = pinned(new Vec<ReadFile>());
      read.reserve(files.length);
      const chosens = files.all();
      const bufs = data.all();
      const count = Math.min(chosens.length, bufs.length);
      for (let i = 0; i < count; i++) {
        const file = chosens[i];
        const data = only(bufs[i]);
        const entry = archive.entry(file.index);
        const data2 = data[0];
        if (entry !== null && data2 !== null) {
          const at = file.with_.path[0];
          const old = pinned(names.room[at].moved());
          names.room[at].become(new Buf());
          read.push(new ReadFile(old, entry.modified(), data2));
        }
      }
      return read.moved();
    } finally {
      if (queueLives) dropReadQueue(queue);
    }
  } finally {
    if (inputLives) dropInputInput(input);
  }
  unreachable();
}

/** See `Archive.isEmbedded`. */
export function isEmbedded(input: InputView): boolean {
  return Archive.open(input).isEmbedded;
}

/** Only regular files. */
export function countFiles(input: InputView): usize {
  const archive = Archive.open(input);
  const all = archive.places.all();
  let count = 0;
  for (const item of all) {
    const entryAt = archive.entryAt(item);
    if (entryAt === null) continue;
    if (entryAt.kind() !== EntryKind.File) continue;
    count++;
  }
  return count;
}
