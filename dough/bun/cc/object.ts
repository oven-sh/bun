// Made by tools/from-rust/cc.sh.
import { ch, i64, int, latin1, load16, load32, load64, u64, wrapI64 } from "dough";
import { NOTHING, isText, kept, startsWith, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { indexOfChar, memmem } from "../rust/buf.ts";
import { overwrite } from "../rust/lists.ts";
import { checkedMulU64, isPowerOfTwoU64, maxU64, usizeOf } from "../rust/integers.ts";
import { ASIDE, BSS, CODE, DATA } from "./constants.ts";
import {
  ET_REL,
  FIXED,
  G_DEFINED,
  G_FUNC,
  G_IMPORT,
  G_INIT,
  G_OF_OBJECT,
  G_OPTIMIZED,
  G_POINTED_TO,
  G_PROVISIONAL,
  G_WEAK,
  G_YIELDS,
  LARGEST_ALIGNMENT,
  LITERALS,
} from "./constants-2.ts";
import { MH_OBJECT } from "./constants-3.ts";
import { Arch, Archive, Binding } from "./records.ts";
import { Contents, DeclSectionKind, FileKind } from "./records-2.ts";
import type { DeclSection } from "./records-2.ts";
import { Link, ObjectFile } from "./records-4.ts";
import { ObjectPlaceKind, ObjectSection, ObjectState, ObjectSymbol, Provisional, RelocationKind, ResolvedKind } from "./records-5.ts";
import type { Resolved } from "./records-5.ts";
import { UnreadableKind } from "./records-7.ts";
import type { Unreadable } from "./records-7.ts";
import { ThrownUnreadable, Version } from "./records-8.ts";
import { BYTES__PERSONALITY } from "./literals-2.ts";
import { ARCHIVE_MAGIC } from "./tables.ts";
import { addToSet, hasRoomInSets, sectionOfObject } from "./object-sets.ts";
import { placeAssembled } from "./object-assembled.ts";
import { linkWithLibraryOfCompiler, linkWithWhatObjectsName } from "./library.ts";
import { defineAs, placeObject } from "./object-2.ts";
import { archiveHasConstructors, archiveOpen, archiveTakeMemberWith } from "./object-archive.ts";
import { wordWithAddress } from "./object-relocation.ts";
import { elfRead } from "./object-elf.ts";
import { directoryOf } from "./pp.ts";
import { writeBridgeFromWindows } from "./x64.ts";
import { targetName } from "./target.ts";
import { areaOf, fail, linkGlobal, linkName, linkReadFile, linkWrite, local, symbolAt } from "./link.ts";
import { alias, bump, defines, mayBeNull, placeCommon, want } from "./link-2.ts";

export function objectBytesPart(objectBytes: Bytes, at: u64, len: u64): Bytes | null {
  const from = usizeOf(at);
  if (!(from <= objectBytes.length)) return null;
  const to = usizeOf(len);
  return to <= objectBytes.length - from ? objectBytes.subarray(from, from + to) : null;
}

export function objectBytesArray(objectBytes: Bytes, at: u64): Bytes | null {
  const from = usizeOf(at);
  if (!(from <= objectBytes.length)) return null;
  return objectBytes.length - from >= 2 ? kept(objectBytes.subarray(from, from + 2)) : null;
}

export function objectBytesArray4(objectBytes: Bytes, at: u64): Bytes | null {
  const from = usizeOf(at);
  if (!(from <= objectBytes.length)) return null;
  return objectBytes.length - from >= 4 ? kept(objectBytes.subarray(from, from + 4)) : null;
}

export function objectBytesArray8(objectBytes: Bytes, at: u64): Bytes | null {
  const from = usizeOf(at);
  if (!(from <= objectBytes.length)) return null;
  return objectBytes.length - from >= 8 ? kept(objectBytes.subarray(from, from + 8)) : null;
}

export function objectBytesU8(objectBytes: Bytes, at: u64): u8 | null {
  const at6 = usizeOf(at);
  return at6 < objectBytes.length ? objectBytes[at6] : null;
}

export function objectBytesU16(objectBytes: Bytes, at: u64): u16 | null {
  const x: Bytes | null = objectBytesArray(objectBytes, at);
  return x !== null ? load16(x, 0) : null;
}

export function objectBytesU32(objectBytes: Bytes, at: u64): u32 | null {
  const x: Bytes | null = objectBytesArray4(objectBytes, at);
  return x !== null ? load32(x, 0) : null;
}

export function objectBytesU64(objectBytes: Bytes, at: u64): u64 | null {
  const x: Bytes | null = objectBytesArray8(objectBytes, at);
  return x !== null ? load64(x, 0) : null;
}

export function objectBytesString(objectBytes: Bytes, at: u64): Bytes | null {
  const from = usizeOf(at);
  if (!(from <= objectBytes.length)) return null;
  return upToZero(objectBytes.subarray(from));
}

export function objectBytesRecords(objectBytes: Bytes, at: u64, count: u64, size: u64): Gc<Bytes[]> | null {
  const x: u64 | null = checkedMulU64(count, size);
  if (x === null) return null;
  const x2: Bytes | null = objectBytesPart(objectBytes, at, x);
  if (x2 === null) return null;
  const size2 = usizeOf(size);
  const count2 = Math.trunc(x2.length / size2);
  const all: Gc<Bytes[]> = [];
  for (let i = 0; i < count2; i++) {
    all.push(x2.subarray(i * size2, i * size2 + size2));
  }
  return all;
}

export function upToZero(bytes: Bytes): Bytes {
  return bytes.subarray(0, indexOfChar(bytes, 0) ?? bytes.length);
}

/** With the name that is left. */
export function versionOf(name: Bytes): [Bytes, Version] {
  const at = indexOfChar(name, ch("@")) ?? name.length;
  const plain = name.subarray(0, at);
  const rest = name.subarray(at);
  const plain2 = plain;
  const rest2 = rest;
  if (rest2.length >= 2 && rest2[0] === ch("@")) {
    const next = rest2[1];
    if (next !== ch("@")) return [plain2, Version.Other];
  }
  return [plain2, Version.Default];
}

export function objectFileDefault(): ObjectFile {
  return new ObjectFile([], [], [], [], []);
}

export function unsupportedRelocation(number: u32): [RelocationKind, boolean] | null {
  throw new ThrownUnreadable({ kind: UnreadableKind.Unsupported, value: `relocation ${number}` });
}

export function unsupportedThreadLocal(): void {
  throw new ThrownUnreadable({ kind: UnreadableKind.Unsupported, value: "thread-local variables" });
}

export function unsupportedThreadLocalFor1(): [RelocationKind, boolean] | null {
  throw new ThrownUnreadable({ kind: UnreadableKind.Unsupported, value: "thread-local variables" });
}

export function objectKindOf(bytes: Bytes): FileKind {
  if (
    bytes.length >= 4 &&
    bytes[0] === 127 &&
    bytes[1] === ch("E") &&
    bytes[2] === ch("L") &&
    bytes[3] === ch("F") &&
    16 < bytes.length &&
    bytes[16] === ET_REL
  )
    return FileKind.Object;
  if (
    bytes.length >= 4 &&
    bytes[0] === 207 &&
    bytes[1] === 250 &&
    bytes[2] === 237 &&
    bytes[3] === 254 &&
    12 < bytes.length &&
    bytes[12] === MH_OBJECT
  )
    return FileKind.Object;
  if (
    (bytes.length >= 2 && bytes[0] === ch("d") && (bytes[1] === 134 || bytes[1] === 170)) ||
    (bytes.length >= 4 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 255 && bytes[3] === 255)
  )
    return FileKind.Object;
  if (
    (bytes.length >= 4 && bytes[0] === ch("B") && bytes[1] === ch("C") && bytes[2] === 192 && bytes[3] === 222) ||
    (bytes.length >= 4 && bytes[0] === 222 && bytes[1] === 192 && bytes[2] === 23 && bytes[3] === 11)
  )
    return FileKind.Object;
  if (bytes.length >= 4 && bytes[0] === 202 && bytes[1] === 254 && bytes[2] === 186 && bytes[3] === 190) return FileKind.Object;
  if (
    (bytes.length >= 4 && bytes[0] === 127 && bytes[1] === ch("E") && bytes[2] === ch("L") && bytes[3] === ch("F")) ||
    (bytes.length >= 4 && bytes[0] === 207 && bytes[1] === 250 && bytes[2] === 237 && bytes[3] === 254) ||
    (bytes.length >= 2 && bytes[0] === ch("M") && bytes[1] === ch("Z"))
  )
    return FileKind.SharedLibrary;
  if (startsWith(bytes, ARCHIVE_MAGIC)) return FileKind.Archive;
  return FileKind.Text;
}

export function objectRead(bytes: Bytes, target: Arch): ObjectFile {
  if (
    (bytes.length >= 4 && bytes[0] === ch("B") && bytes[1] === ch("C") && bytes[2] === 192 && bytes[3] === 222) ||
    (bytes.length >= 4 && bytes[0] === 222 && bytes[1] === 192 && bytes[2] === 23 && bytes[3] === 11)
  ) {
    throw new ThrownUnreadable({ kind: UnreadableKind.Unsupported, value: "code for -flto" });
  }
  return elfRead(bytes, target);
}

export function objectStateDefault(): ObjectState {
  return new ObjectState([], [], [], false, false, [], [], [], [], [], [], false, [], [], [], [], [], [], [], 0);
}

export function objectStateMayDefineMore(objectState: ObjectState): boolean {
  return (
    objectState.hasAny || !(objectState.archives.length === 0 && objectState.unopened.length === 0 && objectState.lastResort.length === 0)
  );
}

/** Those have to run at the start, by when it has to be known which members are needed. */
export function objectStateMayAddConstructors(objectState: ObjectState): boolean {
  return objectState.archives.some(x => archiveHasConstructors(x));
}

export function explain(link: Link, name: Bytes, problem: Unreadable): void {
  const name2 = latin1(name);
  let x: string;
  switch (problem.kind) {
    case UnreadableKind.Damaged: {
      x = `"${name2}" is damaged`;
      break;
    }
    case UnreadableKind.ForAnotherPlatform: {
      x = `"${name2}" is not for ${targetName(link.target)}`;
      break;
    }
    case UnreadableKind.Unsupported: {
      const what = problem.value;
      x = `unsupported: ${what} in "${name2}"`;
      break;
    }
  }
  fail(link, x);
}

export function addObject(link: Link, name: Bytes, path: Bytes, bytes: Bytes): void {
  const old = link.objects.hasAny;
  link.objects.hasAny = true;
  if (!old) link.objects.mayNeedLibraryOfCompiler = true;
  let result: true | ThrownUnreadable;
  try {
    const x = objectRead(bytes, link.target);
    placeObject(link, x, null);
    noteLibrariesOf(link, x, path);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUnreadable)) throw e;
    result = e;
  }
  if (result instanceof ThrownUnreadable) {
    const problem: Unreadable = result.error;
    explain(link, name, problem);
    return;
  }
}

export function noteLibrariesOf(link: Link, object: ObjectFile, path: Bytes): void {
  for (const item of object.libraries) {
    link.objects.libraries.push([item, Buf.of(directoryOf(path))]);
  }
}

export function addGivenObjects(link: Link): void {
  const old = link.objects.assembled;
  link.objects.assembled = [];
  for (const item of old) {
    const path = item[0];
    const it = item[1];
    const unitsAhead = item[2];
    link.objects.unitsAhead = unitsAhead;
    placeAssembled(link, path.bytes(), it, null);
  }
  const old2 = link.objects.given;
  link.objects.given = [];
  for (const item of old2) {
    const path = item[0][0];
    const bytes = item[0][1];
    const unitsAhead = item[1];
    link.objects.unitsAhead = unitsAhead;
    addObject(link, path.bytes(), path.bytes(), bytes.bytes());
  }
  linkWithWhatObjectsName(link);
}

export function openArchive(link: Link, path: Bytes, bytes: Buf): Archive | null {
  let result: Archive | ThrownUnreadable;
  try {
    result = archiveOpen(path, bytes, link.target);
  } catch (e) {
    if (!(e instanceof ThrownUnreadable)) throw e;
    result = e;
  }
  let result2: Archive | null;
  try {
    if (result instanceof ThrownUnreadable) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof ThrownUnreadable)) throw e;
    const it: Unreadable = e.error;
    explain(link, path, it);
    result2 = null;
  }
  return result2;
}

export function addArchive(link: Link, path: Bytes, bytes: Buf): void {
  const archive: Archive | null = openArchive(link, path, bytes);
  if (archive !== null) link.objects.archives.push(archive);
}

export function addArchiveAsLastResort(link: Link, path: Buf): void {
  link.objects.unopened.push(path);
}

/** Returns whether one has it. It may have told no more than the library that defines it. */
export function takeMember(link: Link, g: u32, from: (a: ObjectState) => Gc<Archive[]>): boolean {
  const result: Gc<Archive[]> = from(link.objects);
  const old = result.slice();
  overwrite(result, []);
  let found: [Bytes, [Buf, Bytes] | null] | null = null;
  for (const item of old) {
    const x: [Bytes, [Buf, Bytes] | null] | null = archiveTakeMemberWith(item, linkName(link, g));
    if (x !== null) {
      found = x;
      break;
    }
  }
  const isFound = found !== null;
  if (found !== null && found[1] !== null) {
    const path = found[0];
    const name = found[1][0];
    const bytes = found[1][1];
    addObject(link, name.bytes(), path, bytes);
  } else if (found !== null && !(found[1] !== null)) {
    const path = found[0];
    explain(link, path, { kind: UnreadableKind.Damaged });
  }
  placeCommon(link);
  overwrite(from(link.objects), old);
  return isFound;
}

export function defineAheadOfHost(link: Link, g: u32): void {
  if (defines(link, g) || link.syms[g].isNumber) return;
  let found: [u32, u32] | null = null;
  for (const item of link.objects.defaults) {
    if (item[0] === g) {
      found = item;
      break;
    }
  }
  if (found !== null) {
    const to = found[1];
    alias(link, g, to);
    return;
  }
  if (!mayBeNull(link, g) && takeMember(link, g, (it: ObjectState): Gc<Archive[]> => it.archives)) {
    linkWithWhatObjectsName(link);
    defineAheadOfHost(link, g);
    return;
  }
}

export function defineAsLastResort(link: Link, g: u32): boolean {
  let holds = !mayBeNull(link, g);
  if (holds) {
    const old = link.objects.mayNeedLibraryOfCompiler;
    link.objects.mayNeedLibraryOfCompiler = false;
    holds = old;
  }
  const hasMore = holds && linkWithLibraryOfCompiler(link);
  const old = link.objects.unopened;
  link.objects.unopened = [];
  for (const path of old) {
    const archive: Buf | null = linkReadFile(link, path.bytes());
    const archive2: Archive | null = archive !== null ? openArchive(link, path.bytes(), archive) : null;
    if (archive2 !== null) link.objects.lastResort.push(archive2);
  }
  let found: [u32, u32] | null = null;
  for (const item of link.objects.alternates) {
    if (item[0] === g) {
      found = item;
      break;
    }
  }
  if (found !== null) {
    const to = found[1];
    alias(link, g, to);
    return true;
  }
  return (!mayBeNull(link, g) && takeMember(link, g, (it: ObjectState): Gc<Archive[]> => it.lastResort)) || hasMore;
}

export function defineAt(link: Link, g: u32, at: u32, isCode: boolean): void {
  const s = link.syms[g];
  s.addr = link.base + u64(at);
  s.fl = ((s.fl & ~(G_WEAK | G_YIELDS | G_FUNC)) | G_DEFINED | G_INIT | G_OF_OBJECT | (isCode ? G_FUNC | G_OPTIMIZED : 0)) >>> 0;
}

export function defineAsBridgeFromWindows(link: Link, g: u32, to: u32): void {
  link.syms[to].fl = (link.syms[to].fl | G_POINTED_TO) >>> 0;
  want(link, to);
  const word = wordWithAddress(link, to, 0n);
  const align = link.syms[g].align;
  const at = writeBridgeFromWindows(link, word, align);
  defineAt(link, g, at, true);
}

export function placeSection(link: Link, section: ObjectSection): u32 {
  const align: u64 = maxU64(section.align, 1n);
  if (!isPowerOfTwoU64(align) || align > LARGEST_ALIGNMENT) {
    throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
  }
  const hasAddresses = (): boolean => section.relocations.some(x => x.kind === RelocationKind.Address64);
  const purpose: DeclSection = sectionOfObject(link, section.name.bytes(), section.contents);
  let set: u16 | null;
  done: {
    if (purpose.kind === DeclSectionKind.OfSet) {
      const set2 = purpose.value;
      if (hasRoomInSets(link, section.size, align)) {
        set = set2;
        break done;
      }
    }
    set = null;
  }
  const x = section.contents;
  let area: usize;
  matched: {
    if (set !== null) {
      area = ASIDE;
      break matched;
    }
    switch (x) {
      case Contents.Code: {
        area = CODE;
        break matched;
      }
      case Contents.Constants:
      case Contents.Frames: {
        if (link.memory === null && hasAddresses()) {
          area = FIXED;
          break matched;
        }
        area = LITERALS;
        break matched;
      }
      case Contents.Functions: {
        area = LITERALS;
        break matched;
      }
    }
    if (link.memory === null && startsWithText(section.name.bytes(), ".data.rel.ro")) {
      area = FIXED;
      break matched;
    }
    if (section.bytes.length === 0 && section.relocations.length === 0) {
      area = BSS;
      break matched;
    }
    area = DATA;
  }
  const at = bump(link, area, section.size, align);
  if (link.error !== null) return at;
  linkWrite(link, at, section.bytes);
  if (set !== null) {
    const set2 = set;
    addToSet(link, set2, at, int(section.size & 0xffffffffn), int(align & 0xffffffffn));
  }
  let list: [u16, usize] | null;
  switch (purpose.kind) {
    case DeclSectionKind.Other:
    case DeclSectionKind.OfSet: {
      list = null;
      break;
    }
    case DeclSectionKind.OfConstructors: {
      const priority = purpose.value;
      list = [priority, 0];
      break;
    }
    case DeclSectionKind.OfDestructors: {
      const priority = purpose.value;
      list = [priority, 1];
      break;
    }
    case DeclSectionKind.OfCallbacksForThreads: {
      const order = purpose.value;
      list = [order, 2];
      break;
    }
  }
  if (list !== null) {
    const priority = list[0];
    const list2 = list[1];
    const g = local(link, NOTHING, false);
    defineAt(link, g, at, false);
    link.syms[g].size = int(section.size & 0xffffffffn);
    [link.ctors, link.dtors, link.callbacksForThreads][list2].push([priority, g]);
  }
  if (section.contents === Contents.Functions) {
    link.objects.functions.push([at, int(section.size & 0xffffffffn)]);
  } else if (section.contents === Contents.Frames) {
    bump(link, area, 4n, 1n);
    link.objects.frames.push(at);
  }
  return at;
}

export function linkResolve(link: Link, object: ObjectFile, places: (u32 | null)[], ahead: Resolved[], symbol: ObjectSymbol): Resolved {
  const isLocal = symbol.binding === Binding.Local;
  const isWeak = symbol.binding === Binding.Weak;
  let section: usize;
  let offset: u64;
  const place = symbol.place;
  matched: {
    switch (place.kind) {
      case ObjectPlaceKind.Absolute: {
        const number = place.value;
        if (!isLocal) {
          const g = linkGlobal(link, symbol.name, false);
          defineAs(link, g, { kind: ResolvedKind.Number, value: number }, false);
        }
        return { kind: ResolvedKind.Number, value: number };
      }
      case ObjectPlaceKind.Undefined: {
        if (isLocal) {
          return { kind: ResolvedKind.Dropped };
        }
        const x2 = symbol.name;
        if (isText(x2, "__ImageBase") || isText(x2, "__dso_handle")) {
          return { kind: ResolvedKind.At, first: symbolAt(link, 0), second: 0n };
        }
        break;
      }
      case ObjectPlaceKind.InProgram: {
        const g = place.first;
        const offset2 = place.second;
        return { kind: ResolvedKind.At, first: g, second: i64(offset2) };
      }
      case ObjectPlaceKind.SameAs: {
        const other = place.first;
        const more = place.second;
        const what2 = ahead[other];
        let what: Resolved;
        if (what2.kind === ResolvedKind.At) {
          const to = what2.first;
          const offset2 = what2.second;
          what = { kind: ResolvedKind.At, first: to, second: wrapI64(offset2 + more) };
        } else {
          what = what2;
        }
        if (!isLocal) {
          const g = linkGlobal(link, symbol.name, false);
          defineAs(link, g, what, false);
        }
        return what;
      }
      case ObjectPlaceKind.In: {
        const section2 = place.section;
        const offset2 = place.offset;
        section = section2;
        offset = offset2;
        break matched;
      }
    }
    const firstUnused = link.syms.length;
    const g = linkGlobal(link, symbol.name, false);
    let orElse: ObjectSymbol | null;
    if (place.kind === ObjectPlaceKind.OrElse) {
      const other = place.value;
      if (!(other < object.symbols.length)) {
        throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
      }
      orElse = object.symbols[other];
    } else {
      orElse = null;
    }
    let x: boolean;
    if (orElse !== null) {
      const it = orElse;
      const x3 = it.place;
      x = x3.kind === ObjectPlaceKind.Absolute && x3.value === 0n;
    } else {
      x = isWeak;
    }
    link.objects.handlesExceptions ||= startsWithText(symbol.name, "_Unwind_") || memmem(symbol.name, BYTES__PERSONALITY) !== null;
    if (place.kind === ObjectPlaceKind.Common) {
      const size = place.size;
      const align = place.align;
      link.common.push([g, size, Math.max(align, 1)]);
    } else {
      done2: {
        if (orElse !== null) {
          const other = orElse;
          if (!x) {
            const to = linkGlobal(link, other.name, false);
            link.objects.defaults.push([g, to]);
            break done2;
          }
        }
        if (!x) {
          link.syms[g].fl = (link.syms[g].fl & ~G_WEAK) >>> 0;
        } else if (g === firstUnused) {
          link.syms[g].fl = (link.syms[g].fl | G_WEAK) >>> 0;
        }
      }
    }
    return { kind: ResolvedKind.At, first: g, second: 0n };
  }
  if (!(section < object.sections.length)) {
    throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
  }
  const within = object.sections[section];
  if (within.contents === Contents.ForEachThread) {
    return { kind: ResolvedKind.ForEachThread };
  }
  if (offset > within.size) {
    throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
  }
  const isCode = within.contents === Contents.Code;
  const x: u32 | null = places[section];
  const at: u32 | null = x !== null ? x + int(offset & 0xffffffffn) : null;
  if (isCode) {
    if (at !== null) link.objects.startsOfCode.push(at);
  }
  if (isLocal) {
    return at !== null && areaOf(at) === ASIDE
      ? { kind: ResolvedKind.At, first: symbolAt(link, at), second: 0n }
      : at !== null
        ? { kind: ResolvedKind.At, first: 0, second: i64(at) }
        : { kind: ResolvedKind.Dropped };
  }
  const g = linkGlobal(link, symbol.name, isCode);
  const yields = isWeak || within.group !== null;
  const fl = link.syms[g].fl;
  const isAhead = (it: Provisional): boolean => it.of === g && it.tu < link.objects.unitsAhead;
  const comesLate = yields && (fl & G_PROVISIONAL) !== 0 && link.provisional.some(x2 => isAhead(x2));
  if (at !== null && !comesLate) {
    if (!defines(link, g) || ((fl & G_YIELDS) !== 0 && !yields && !link.sealed)) {
      if ((fl & G_IMPORT) === 0) {
        defineAt(link, g, at, isCode);
        link.syms[g].fl = (link.syms[g].fl | (yields ? G_YIELDS : 0)) >>> 0;
      }
    } else if (!yields && (fl & (G_YIELDS | G_INIT)) === G_INIT) {
      fail(link, `"${latin1(symbol.name)}" is defined twice`);
    }
  }
  return { kind: ResolvedKind.At, first: g, second: 0n };
}
