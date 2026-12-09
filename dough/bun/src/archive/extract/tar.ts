"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isSame } from "../../../rust/bytes.ts";
import { caught, failureOf, orderOf, unreachable } from "../../../rust/core.ts";
import { saturatingMulI64 } from "../../../rust/integers.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, pinned, searchBy } from "../../../rust/vec.ts";
import { i64, u64 } from "dough";
import {
  type Failure,
  FailureKind,
  ReadDataErrorKind,
  ThrownErrorFailure,
  ThrownReadDataError,
  failureFromTarErrorError,
} from "../error.ts";
import {
  DIRECTORY_LEN,
  DeferredSymlinks,
  Destination,
  type Verdict,
  destinationOf,
  identity,
  isExcluded,
  mostContentsOf,
  pathFor,
  selects,
  withPath,
} from "./destination.ts";
import { WriteStrategy, displayPath, openMemory, readDataInto } from "../index.ts";
import { dropExtractDestinationDestination } from "../members.ts";
import { SEP } from "../../bun-alloc/index.ts";
import { FileKind, ISLNK } from "../../bun-core/util.ts";
import { trySortSliceUnstableBy } from "../../collections/index-sort.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { HashMapVecU8TarStateRandomState, intoIter } from "../../model/hashbrown/map.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import type { File } from "../../sys/file.ts";
import { TAG_open, fstat } from "../../sys/index.ts";
import type { MemoryDecoder } from "../../tar/decoder.ts";
import { ThrownTarErrorError } from "../../tar/error.ts";
import { Dialect } from "../../tar/reader.ts";

export const enum StateKind {
  /** Made for what is in it, and its own entry can still come. */
  Implied,
  /** Not selected, but what is in it can be. */
  PassedOver,
  /** With the time at which it was modified. */
  Settled,
}
export type State =
  | { readonly kind: StateKind.Implied }
  | { readonly kind: StateKind.PassedOver; readonly value: u32 }
  | { readonly kind: StateKind.Settled; readonly value: i64 | null };

/** An entry comes without notice of those behind it. */
class Directories implements Value {
  constructor(
    readonly byPath: Inline<Pinned<HashMapVecU8TarStateRandomState>>,
    public hasPassedOver: boolean,
    public diskLeft: u64,
    public memoryLeft: usize,
  ) {}

  static new(archiveLen: usize): Pinned<Directories> {
    // Names take next to nothing once they are compressed.
    return new Directories(
      /* byPath */ HashMapVecU8TarStateRandomState.default(),
      /* hasPassedOver */ false,
      /* diskLeft */ mostContentsOf(u64(archiveLen)),
      /* memoryLeft */ Math.max(archiveLen, 0x8000000),
    );
  }

  note(this: Pinned<Directories>, path: Bytes, state: State): void {
    "use noinline";
    const i = this.byPath.placeOf(path);
    if (i !== null) {
      this.byPath.values.room[i] = state;
      return;
    }
    const memory = 40 + path.length * 1;
    const left: [u64, usize] | null =
      this.diskLeft >= DIRECTORY_LEN && this.memoryLeft >= memory ? [this.diskLeft - DIRECTORY_LEN, this.memoryLeft - memory] : null;
    if (left === null) throw new ThrownErrorFailure({ kind: FailureKind.TooManyDirectories });
    const [lhs, leftLhs] = left;
    this.diskLeft = lhs;
    this.memoryLeft = leftLhs;
    const key = pinned(new Buf());
    key.reserveExactly(path.length);
    key.add(path);
    this.byPath.tryReserve(1);
    this.byPath.insert(key, state);
  }

  state(this: Pinned<Directories>, path: Bytes): State | null {
    return this.byPath.get(path);
  }

  passOver(this: Pinned<Directories>, disk: Pinned<Destination>, path: Pinned<GenericPath<Pinned<HeapBackend>>>, perm: u32): void {
    const state = this.state(path.asSlice());
    if (state === null) {
      this.hasPassedOver = true;
      this.note(path.asSlice(), { kind: StateKind.PassedOver, value: perm });
      return;
    }
    if (state !== null && state.kind === StateKind.Implied) {
      try {
        disk.takePermissions(path, perm);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
      }
      this.note(path.asSlice(), { kind: StateKind.Settled, value: null });
    }
  }

  make(
    this: Pinned<Directories>,
    disk: Pinned<Destination>,
    path: Pinned<GenericPath<Pinned<HeapBackend>>>,
    perm: u32,
    modified: i64 | null,
  ): void {
    const state = this.state(path.asSlice());
    const made =
      state !== null && state.kind === StateKind.Implied
        ? failureOf(() => disk.takePermissions(path, perm), ThrownSysErrorError)
        : failureOf(() => disk.makeDirectory(path, perm), ThrownSysErrorError);
    try {
      if (made instanceof ThrownSysErrorError) throw made;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
    }
    this.note(path.asSlice(), { kind: StateKind.Settled, value: modified });
  }

  /** Whatever is wrong with one of them comes up later. */
  makeFolderOf(this: Pinned<Directories>, disk: Pinned<Destination>, path: Pinned<GenericPath<Pinned<HeapBackend>>>): void {
    const folder = path.dirname();
    if (folder === null) return;
    const state = this.state(folder);
    if (state !== null && (state.kind === StateKind.Implied || state.kind === StateKind.Settled)) return;
    if (this.hasPassedOver) {
      const all = path.asSlice();
      for (let i = 0; i < all.length; i++) {
        const it = all[i];
        if (it !== SEP) continue;
        const state = this.state(path.asSlice().subarray(0, i));
        if (state !== null && state.kind === StateKind.PassedOver) {
          const perm = state.value;
          const outer = pinned(GenericPath.fromU8(path.asSlice().subarray(0, i)));
          this.implyFolderOf(disk, outer);
          failureOf(() => disk.makeDirectory(outer, perm), ThrownSysErrorError);
          this.note(outer.asSlice(), { kind: StateKind.Settled, value: null });
        }
      }
    }
    this.implyFolderOf(disk, path);
  }

  implyFolderOf(this: Pinned<Directories>, disk: Pinned<Destination>, path: Pinned<GenericPath<Pinned<HeapBackend>>>): void {
    let noted: true | ThrownErrorFailure = true;
    disk.makeFolderOf(path, made => {
      if (!(noted instanceof ThrownErrorFailure) && this.state(made) === null) {
        noted = failureOf(() => this.note(made, { kind: StateKind.Implied }), ThrownErrorFailure);
        return;
      }
    });
    const result = noted as true | ThrownErrorFailure;
    if (result instanceof ThrownErrorFailure) throw result;
  }
}

/** The symlinks that were in the destination. No others are made before the last entry. */
class Detours implements Value {
  constructor(
    public hasFollowed: boolean,
    readonly lastFolder: Inline<Pinned<GenericPath<Pinned<HeapBackend>>>>,
    public lastReal: Pinned<Buf> | ThrownSysErrorError | null,
  ) {}

  static default(): Pinned<Detours> {
    return new Detours(false, GenericPath.default(), null);
  }

  /** Whether they lead `path` to one that is excluded. */
  leadAstray(
    this: Pinned<Detours>,
    disk: Pinned<Destination>,
    path: Pinned<GenericPath<Pinned<HeapBackend>>>,
    kind: FileKind,
    filter: ((a: Bytes) => Verdict) | null,
  ): boolean {
    if (this.hasFollowed && filter === null) return false;
    const folder = kind === FileKind.Directory ? path.asSlice() : (path.dirname() ?? NOTHING);
    if (!isSame(folder, this.lastFolder.asSlice())) {
      this.lastFolder.setHeapBackend(folder);
      this.lastReal = disk.whereSymlinksLead(folder);
      this.hasFollowed ||= this.lastReal !== null;
    }
    const real = this.lastReal;
    if (filter === null || real === null) return false;
    if (filter !== null && real !== null && !(real instanceof ThrownSysErrorError)) {
      const self = pinned(GenericPath.fromU8(path.asSlice().subarray(folder.length)));
      const real2 = pinned(GenericPath.join([real.bytes(), self.asSlice()]));
      return isExcluded(filter, real2.asSlice(), kind === FileKind.File);
    }
    if (real !== null && real instanceof ThrownSysErrorError && kind === FileKind.SymLink) return true;
    if (!(real !== null && real instanceof ThrownSysErrorError)) unreachable();
    const err = real.error;
    throw new ThrownErrorFailure({ kind: FailureKind.Write, value: withPath(err, path) });
  }
}

function write(
  reader: Pinned<MemoryDecoder>,
  file: Pinned<File>,
  path: Pinned<GenericPath<Pinned<HeapBackend>>>,
  strategy: Pinned<WriteStrategy>,
): Pinned<File> {
  let fileLives = true;
  try {
    try {
      fileLives = false;
      return readDataInto(reader, file, strategy);
    } catch (e) {
      if (!(e instanceof ThrownReadDataError)) throw e;
      const error = e.error;
      const failure: Failure =
        error.kind === ReadDataErrorKind.Archive
          ? failureFromTarErrorError(error.value)
          : { kind: FailureKind.Write, value: withPath(error.value, path) };
      throw new ThrownErrorFailure(failure);
    }
  } finally {
    if (fileLives) file.drop();
  }
}

/** Returns how many files, directories and symlinks there are now. */
export function tarball(data: Bytes, root: Bytes, filter: ((a: Bytes) => Verdict) | null, restoresTimes: boolean): u32 {
  const reader = openMemory(data, Dialect.General);
  let e: ThrownTarErrorError;
  if (reader instanceof ThrownTarErrorError) {
    e = reader;
    throw new ThrownErrorFailure(failureFromTarErrorError(e.error));
  }
  let result: Pinned<Destination>;
  try {
    result = Destination.make(root);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
  }
  const disk = result;
  let diskLives = true;
  try {
    const wasEmpty = disk.isEmpty();
    const directories = Directories.new(data.length);
    const detours = Detours.default();
    const symlinks = DeferredSymlinks.default();
    const extracted = pinned(new Vec<[u64, u64]>());
    const strategy = WriteStrategy.default();
    let count: u32 = 0;
    for (;;) {
      const nextEntry = reader.nextEntry();
      let e: ThrownTarErrorError;
      if (nextEntry instanceof ThrownTarErrorError) {
        e = nextEntry;
        throw new ThrownErrorFailure(failureFromTarErrorError(e.error));
      }
      if (nextEntry === null) break;
      const kind = nextEntry.kind();
      const isDirectory = kind === FileKind.Directory;
      if (!isDirectory && (kind as FileKind) !== FileKind.File && (kind as FileKind) !== FileKind.SymLink) continue;
      const name = displayPath(nextEntry);
      const destination = destinationOf(cowDeref_U8s(name), isDirectory);
      if (destination === null) continue;
      // Also what a writer leaves in a field that it has not been told to fill.
      const entryPerm = nextEntry.perm() & 0x1ff;
      const perm = entryPerm === 0 ? 0x180 : entryPerm;
      const modified = restoresTimes ? saturatingMulI64(nextEntry.getMtime(), 1000n) : null;
      const isSelected = filter === null || selects(filter, destination.bytes());
      const path = caught(() => pathFor(destination.bytes()), ThrownSysErrorError);
      if (path instanceof ThrownSysErrorError) {
        if (path instanceof ThrownSysErrorError && !isSelected) continue;
        if (!(path instanceof ThrownSysErrorError)) unreachable();
        const err = path.error;
        throw new ThrownErrorFailure({ kind: FailureKind.Write, value: err });
      }
      if (!isSelected || (!wasEmpty && detours.leadAstray(disk, path, kind, filter))) {
        if (isDirectory) directories.passOver(disk, path, perm);
        continue;
      }
      if (kind === FileKind.SymLink) {
        const target = nextEntry.symlink() ?? NOTHING;
        if (symlinks.add(path, target, modified, filter)) directories.makeFolderOf(disk, path);
        continue;
      }
      // Behind a damaged extended header, the slash does not make it a directory.
      if (!isDirectory && endsWithText(cowDeref_U8s(name), "/")) {
        const err = SysErrorError.fromCode(SystemErrno.EISDIR, TAG_open);
        throw new ThrownErrorFailure({ kind: FailureKind.Write, value: withPath(err, path) });
      }
      directories.makeFolderOf(disk, path);
      count = (count + 1) >>> 0;
      if (isDirectory) {
        directories.make(disk, path, perm, modified);
        continue;
      }
      let file2: Pinned<File>;
      try {
        file2 = disk.createFile(path, perm);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
      }
      const file = file2;
      let result3Lives = true;
      try {
        // A hard link can state the size of its file.
        let written: Pinned<File> | ThrownErrorFailure;
        if (nextEntry.size >= 1n) {
          try {
            result3Lives = false;
            written = write(reader, file2, path, strategy);
          } catch (e) {
            if (!(e instanceof ThrownErrorFailure)) throw e;
            written = e;
          }
        } else {
          result3Lives = false;
          written = file2;
        }
        const written2 = written;
        let writtenLives = true;
        try {
          let file: Pinned<File>;
          try {
            writtenLives = false;
            if (written instanceof ThrownErrorFailure) throw written;
            file = written;
          } catch (e) {
            if (!(e instanceof ThrownErrorFailure)) throw e;
            failureOf(() => disk.removeFile(path), ThrownSysErrorError);
            throw new ThrownErrorFailure(e.error);
          }
          using file2: Pinned<File> = file;
          disk.setModified(file.handle, modified);
          if (!wasEmpty) {
            let stat2: Pinned<Stat> | ThrownSysErrorError;
            try {
              stat2 = fstat(file.handle);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              stat2 = e;
            }
            if (!(stat2 instanceof ThrownSysErrorError)) {
              const stat = pinned(stat2.copy());
              extracted.reserve(1);
              const statIdentity = identity(stat);
              if (statIdentity !== null) extracted.push(statIdentity);
            }
          }
        } finally {
          if (writtenLives && !(written2 instanceof ThrownErrorFailure)) written2.drop();
        }
      } finally {
        if (result3Lives) file.drop();
      }
    }
    trySortSliceUnstableBy(extracted.all(), (a, b) => {
      const x = a[0];
      const x2 = b[0];
      const x3 = a[1];
      const x4 = b[1];
      return orderOf(x, x2) || orderOf(x3, x4);
    });
    const isKept = (stat: Pinned<Stat>): boolean => {
      if (ISLNK(stat.stMode)) return detours.hasFollowed;
      let holds = wasEmpty;
      if (!holds) {
        const statIdentity = identity(stat);
        holds =
          statIdentity === null ||
          !(
            searchBy(extracted.all(), x => {
              const x2 = x[0];
              const statIdentityX = statIdentity[0];
              const x3 = x[1];
              const x4 = statIdentity[1];
              return orderOf(x2, statIdentityX) || orderOf(x3, x4);
            }) instanceof ThrownUsize
          );
      }
      return holds;
    };
    let result: u32;
    try {
      result = symlinks.create(disk, isKept, filter);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
    }
    count = (count + result) >>> 0;
    const path = pinned(GenericPath.new());
    const iterator = pinned(intoIter<Pinned<Buf>, State, HashMapVecU8TarStateRandomState>(directories.byPath));
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const [noted, state] = next;
      if (state.kind === StateKind.Settled && state.value !== null) {
        const modified = state.value;
        path.setHeapBackend(noted.bytes());
        disk.setModifiedOfDirectory(path, modified);
      }
    }
    return count;
  } finally {
    if (diskLives) dropExtractDestinationDestination(disk);
  }
}
