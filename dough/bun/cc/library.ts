// Made by tools/from-rust/cc.sh.
import { ch, latin1 } from "dough";
import { NOTHING, endsWithText, isAsciiDigit, isSame, isSameLowered, startsWith } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, chunkBy, concat } from "./own/buf.ts";
import { indexOfChar, memmem, stripPrefix } from "../rust/buf.ts";
import { orderOfLists, sortPart } from "../rust/lists.ts";
import { parseU32 } from "../rust/integers.ts";
import { Arch } from "./records.ts";
import { FileKind } from "./records-2.ts";
import { Link, Names } from "./records-4.ts";
import { Search } from "./records-5.ts";
import { ThrownBuf } from "./records-8.ts";
import {
  BYTES_2D_LINUX,
  BYTES_2E_2F,
  BYTES_2E_A,
  BYTES_2E_LIB,
  BYTES_2E_SO,
  BYTES_2F,
  BYTES_2F_USR_2F_LIB64_2F_GCC,
  BYTES_2F_USR_2F_LIB_2F_GCC,
  BYTES_2F_USR_2F_LIB_2F_GCC_2D_CROSS,
  BYTES_3A_LIBGCC__S_2E_SO_2E_1,
  BYTES_AARCH64_2D,
  BYTES_LIB,
  BYTES_LIBGCC_2E_A,
} from "./literals.ts";
import { BYTES_X86__64_2D } from "./literals-2.ts";
import { C_LIBRARIES_OF_MICROSOFT, LOOK_FOR_TABLE } from "./tables.ts";
import { isAssembly } from "./asm-unit.ts";
import { addArchive, addArchiveAsLastResort, objectKindOf } from "./object.ts";
import { fail, hash, linkReadFile, linkWithShared } from "./link.ts";

export function searchDefault(): Search {
  return new Search([], [], [], false, []);
}

export function withoutExtension(name: Bytes, extension: Bytes): Bytes | null {
  if (!(name.length >= extension.length)) return null;
  const at = name.length - extension.length;
  if (!(at <= name.length)) return null;
  const stem = name.subarray(0, at);
  const end = name.subarray(at);
  const stem2 = stem;
  const end2 = end;
  return isSameLowered(end2, extension) ? stem2 : null;
}

/** None if it can only be shared. */
export function namesOfFiles(name: Bytes): Names | null {
  const with_ = (start: Bytes, name2: Bytes, end: Bytes): Buf => concat(start, name2, end);
  const file: Bytes = stripPrefix(name, ":") ?? name;
  if (endsWithText(file, ".a") || endsWithText(file, ".o") || isAssembly(file)) {
    const shared = Buf.ofText("\n");
    const archives: Gc<Buf[]> = [Buf.of(file)];
    return new Names(shared, archives);
  }
  const extension = BYTES_2E_SO;
  return !endsWithText(name, ".framework") ? new Names(with_(BYTES_LIB, name, extension), [with_(BYTES_LIB, name, BYTES_2E_A)]) : null;
}

export function inside(directory: Bytes, file: Bytes): Buf {
  if (
    directory.length === 0 ||
    (file.length >= 1 && (file[0] === ch("/") || file[0] === ch("\\"))) ||
    (file.length >= 2 && file[1] === ch(":"))
  )
    return Buf.of(file);
  return concat(directory, BYTES_2F, file);
}

export function exists(link: Link, path: Bytes): boolean {
  return link.host.isSameFile(path, path);
}

export function linkFind(link: Link, files: Buf[], directories: Bytes[]): Buf | null {
  let found: Buf | null = null;
  outer: for (const part of directories) {
    for (const item of files) {
      const item2 = inside(part, item.bytes());
      if (exists(link, item2.bytes())) {
        found = item2;
        break outer;
      }
    }
  }
  return found;
}

export function linkFindBuf(link: Link, files: Buf[], directories: Buf[]): Buf | null {
  let found: Buf | null = null;
  outer: for (const part of directories) {
    for (const item of files) {
      const item2: Buf = inside(part.bytes(), item.bytes());
      if (exists(link, item2.bytes())) {
        found = item2;
        break outer;
      }
    }
  }
  return found;
}

/** Text comes back. */
export function addFile(link: Link, path: Bytes, bytes: Buf): void {
  const kind = objectKindOf(bytes.bytes());
  if (kind === FileKind.Object || kind === FileKind.Archive) link.objects.files.push([Buf.of(path), hash(bytes.bytes())]);
  switch (kind) {
    case FileKind.Object: {
      const unitsAhead = link.objects.unitsAhead;
      link.objects.given.push([[Buf.of(path), bytes], unitsAhead]);
      break;
    }
    case FileKind.Archive: {
      addArchive(link, path, bytes);
      break;
    }
    case FileKind.SharedLibrary: {
      const hasSlash = indexOfChar(path, ch("/")) !== null;
      const start: Bytes = hasSlash ? NOTHING : BYTES_2E_2F;
      if (!linkWithShared(link, concat(start, path).bytes(), [NOTHING])) {
        const path2 = latin1(path);
        fail(link, `could not load the library "${path2}"`);
      }
      break;
    }
    default: {
      throw new ThrownBuf(bytes);
    }
  }
}

export function addFileAt(link: Link, path: Bytes): boolean {
  if (isAssembly(path)) {
    link.objects.toAssemble.push(Buf.of(path));
    return true;
  }
  const bytes: Buf | null = linkReadFile(link, path);
  let holds: boolean;
  if (bytes !== null) {
    let result: true | ThrownBuf;
    try {
      addFile(link, path, bytes);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownBuf)) throw e;
      result = e;
    }
    holds = !(result instanceof ThrownBuf);
  } else {
    holds = false;
  }
  return holds;
}

/** False if there is none. It may not be needed. */
export function linkWith(link: Link, library: Bytes, beside: Bytes | null): boolean {
  let found: [Buf, boolean] | null = null;
  for (const item of link.search.known) {
    if (isSame(item[0].bytes(), library)) {
      found = item;
      break;
    }
  }
  if (found !== null) return found[1];
  const old = link.search;
  link.search = searchDefault();
  const isFound = lookFor(link, library, beside, old);
  link.search = old;
  link.search.known.push([Buf.of(library), isFound]);
  return isFound;
}

export function lookFor(link: Link, library: Bytes, beside: Bytes | null, search: Search): boolean {
  if (LOOK_FOR_TABLE.some(other => isSame(other, library))) return true;
  const x = endsWithText(library, ".framework");
  const first: Gc<Buf[]> = x ? search.ofFrameworks : search.first;
  const all = beside !== null ? [beside] : [];
  const all2: Gc<Bytes[]> = [];
  for (const item of first) {
    all2.push(item.bytes());
  }
  for (const item of all) {
    all2.push(item);
  }
  const all3 = all2;
  const x2: Names | null = namesOfFiles(library);
  if (x2 === null) return linkWithShared(link, library, all3);
  const shared = x2.shared;
  const archives: Gc<Buf[]> = x2.archives;
  for (const directory of all3) {
    if (!search.prefersArchives && exists(link, inside(directory, shared.bytes()).bytes())) return linkWithShared(link, library, all3);
    const path: Buf | null = linkFind(link, archives, [directory]);
    if (path !== null) return addFileAt(link, path.bytes());
  }
  const ofSystem: Buf | null = linkFindBuf(link, archives, search.ofSystem);
  if (ofSystem === null) return linkWithShared(link, library, all3);
  if (!search.prefersArchives && linkFindBuf(link, [shared], search.ofSystem) !== null) return linkWithShared(link, library, all3);
  return addFileAt(link, ofSystem.bytes());
}

/** With their paths. */
export function namesIn(link: Link, directory: Bytes): Gc<[Buf, Buf][]> {
  const all = link.host.namesIn(directory);
  const all2: Gc<[Buf, Buf][]> = [];
  for (const item of all) {
    all2.push([inside(directory, item.bytes()), item]);
  }
  return all2;
}

export function libraryOfGcc(link: Link): Buf | null {
  const x2 = link.target;
  const arch = x2 === Arch.X64 ? BYTES_X86__64_2D : BYTES_AARCH64_2D;
  const isForTarget = (name: Bytes): boolean =>
    startsWith(name, arch) && memmem(name, BYTES_2D_LINUX) !== null && endsWithText(name, "musl") === false;
  const found: Gc<[Buf, Buf][]> = [];
  const all: Bytes[] = [BYTES_2F_USR_2F_LIB_2F_GCC, BYTES_2F_USR_2F_LIB64_2F_GCC, BYTES_2F_USR_2F_LIB_2F_GCC_2D_CROSS];
  for (const root of all) {
    const all2 = namesIn(link, root);
    for (const item of all2) {
      if (!isForTarget(item[1].bytes())) continue;
      const path = item[0];
      const all3 = namesIn(link, path.bytes());
      for (const item2 of all3) {
        found.push(item2);
      }
    }
  }
  return inLatest(link, found, BYTES_LIBGCC_2E_A);
}

/** Among directories that are named for versions. */
export function inLatest(link: Link, all: Gc<[Buf, Buf][]>, file: Bytes): Buf | null {
  sortPart(all, 0, all.length, (x, y) => {
    const version = x[1];
    const runs: Gc<Bytes[]> = chunkBy(version.bytes(), (a: u8, b: u8): boolean => isAsciiDigit(a) === isAsciiDigit(b));
    const all2: Gc<u32[]> = [];
    for (const item of runs) {
      const item2: u32 | null = parseU32(latin1(item), 10);
      if (item2 === null) continue;
      all2.push(item2);
    }
    const version2 = y[1];
    const runs2: Gc<Bytes[]> = chunkBy(version2.bytes(), (a: u8, b: u8): boolean => isAsciiDigit(a) === isAsciiDigit(b));
    const all3: Gc<u32[]> = [];
    for (const item of runs2) {
      const item2: u32 | null = parseU32(latin1(item), 10);
      if (item2 === null) continue;
      all3.push(item2);
    }
    return orderOfLists(all2, all3);
  });
  let found: Buf | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const x = all[i];
    const path = x[0];
    const item = inside(path.bytes(), file);
    if (exists(link, item.bytes())) {
      found = item;
      break;
    }
  }
  return found;
}

/** False if the host has nothing more to offer for it. */
export function linkWithLibraryOfCompiler(link: Link): boolean {
  const path: Buf | null = libraryOfGcc(link);
  if (path !== null) addArchiveAsLastResort(link, path);
  linkWithShared(link, BYTES_3A_LIBGCC__S_2E_SO_2E_1, []);
  return true;
}

export function linkWithWhatObjectsName(link: Link): void {
  const old = link.objects.libraries;
  link.objects.libraries = [];
  for (const item of old) {
    const name = item[0];
    const beside = item[1];
    const stem: Bytes = withoutExtension(name.bytes(), BYTES_2E_LIB) ?? name.bytes();
    if (!C_LIBRARIES_OF_MICROSOFT.some(x => isSameLowered(x, stem))) linkWith(link, name.bytes(), beside.bytes());
  }
}
