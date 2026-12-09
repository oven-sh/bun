// Made by tools/from-rust/cc.sh.
import { ch, i64, int, latin1, u64, wrapU64 } from "dough";
import { filled } from "../rust/core.ts";
import { isAsciiAlphanumeric, isAsciiDigit, isSame, isText, startsWith, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { orderOfBytes } from "../rust/buf.ts";
import { anyFrom, chunkByList, partitionPoint, positionFrom, sortPart } from "../rust/lists.ts";
import { maxI64, saturatingAddU64 } from "../rust/integers.ts";
import { ASIDE, BSS, DATA } from "./constants.ts";
import { G_DEFINED, G_FUNC, G_IMPORT, G_LOCAL, G_OF_OBJECT, LITERALS } from "./constants-2.ts";
import { MOST_NAMES_LOOKED_FOR } from "./constants-3.ts";
import { Assembled } from "./records.ts";
import { Contents, DeclSectionKind } from "./records-2.ts";
import type { DeclSection } from "./records-2.ts";
import { Link } from "./records-4.ts";
import { Sets, SetsMember } from "./records-5.ts";
import { AREAS } from "./tables-2.ts";
import { BOUNDS_IN_ELF } from "./tables-3.ts";
import { isMentioned } from "./util.ts";
import { defineAheadOfHost, defineAt, objectStateMayDefineMore } from "./object.ts";
import { archiveMentions } from "./object-archive.ts";
import { declSectionNamed } from "./decl.ts";
import { areaOf, fail, linkCopy, linkGlobal, linkName, roomAt } from "./link.ts";
import { aliased, bump, defines, emptyAside } from "./link-2.ts";

export function setsDefault(): Sets {
  return new Sets([], [], [], false);
}

export function isIdentifier(name: Bytes): boolean {
  const isPart = (c: u8): boolean => isAsciiAlphanumeric(c) || c === ch("_");
  return name.length > 0 && !isAsciiDigit(name[0]) && name.every(x => isPart(x));
}

export function nameOfSet(link: Link, section: Bytes): Buf | null {
  return isIdentifier(section) ? Buf.of(section) : null;
}

export function sectionNamed(link: Link, name: Bytes): DeclSection {
  const section: DeclSection = declSectionNamed(name);
  const set: Buf | null = nameOfSet(link, name);
  if (!(section.kind === DeclSectionKind.Other && set !== null && !link.sets.areGathered)) return section;
  const names = link.sets.names;
  const known: usize | null = positionFrom(0, names.length, i => isSame(names[i].bytes(), set.bytes()));
  let x: usize;
  if (known !== null) {
    x = known;
  } else {
    names.push(set);
    x = names.length - 1;
  }
  return x <= 0xffff ? { kind: DeclSectionKind.OfSet, value: x } : section;
}

/** But for Linux, compilers give such names to all that they make. */
export function isSetInObject(link: Link, name: Bytes, contents: Contents): boolean {
  const isKnown = (set: Buf): boolean => {
    const isSame2 = (it: Buf): boolean => isSame(it.bytes(), set.bytes());
    return true;
  };
  let holds = contents === Contents.Constants || contents === Contents.Data;
  if (holds) {
    const x: Buf | null = nameOfSet(link, name);
    holds = x !== null && isKnown(x);
  }
  return holds;
}

export function sectionOfObject(link: Link, name: Bytes, contents: Contents): DeclSection {
  const x = isSetInObject(link, name, contents);
  if (x) return sectionNamed(link, name);
  return declSectionNamed(name);
}

export function wouldAddToSet(link: Link, code: Assembled): boolean {
  return code.sections.some(x => isSetInObject(link, x.name.bytes(), x.contents));
}

/** For an object that is about to be defined. */
export function canJoin(link: Link, g: u32, set: u16, size: i64, align: u32): boolean {
  const can = !defines(link, g) && hasRoomInSets(link, wrapU64(maxI64(size, 0n)), u64(align));
  if (!can && !link.sets.areGathered && placeAsideOf(link, g) === null) link.sets.leftOut.push([set, g]);
  return can;
}

export function placeAsideOf(link: Link, g: u32): u32 | null {
  const x = wrapU64(link.syms[g].addr - link.base);
  const at: u32 | null = x <= 0xffffffffn ? int(x) : null;
  return at !== null && at >= AREAS[ASIDE] && at < AREAS[ASIDE + 1] ? at : null;
}

export function hasRoomInSets(link: Link, size: u64, align: u64): boolean {
  return !link.sets.areGathered && saturatingAddU64(size, align) < wrapU64(roomAt(link, link.base + u64(link.top[ASIDE])));
}

/** It is the latest in `ASIDE`. */
export function addToSet(link: Link, set: u16, at: u32, size: u32, align: u32): void {
  bump(link, ASIDE, 1n, 1n);
  link.sets.members.push(new SetsMember(set, at, size, align));
}

/** None if members serve for that. */
export function prefixesOfBounds(link: Link): [Bytes, Bytes] | null {
  return BOUNDS_IN_ELF;
}

/** As far as the text of the program, objects and archives tell. `<pthread.h>` has a `__start_routine`. */
export function mayWalkThroughSets(link: Link, text: Bytes): boolean {
  const x: [Bytes, Bytes] | null = prefixesOfBounds(link);
  if (x === null) return link.sets.names.length !== 0;
  const start: Bytes = x[0];
  const end: Bytes = x[1];
  const mentions = (it: Bytes): boolean => isMentioned(text, it);
  const isBound = (g: u32): boolean => {
    const all: Bytes[] = [start, end];
    return all.some(x2 => startsWith(linkName(link, g), x2));
  };
  const isKnown = (name: Buf): boolean => mentions(concat(start, name.bytes()).bytes());
  let holds = mentions(end);
  if (!holds) {
    const count = Math.min(link.sets.names.length, MOST_NAMES_LOOKED_FOR);
    holds = anyFrom(0, count, i => isKnown(link.sets.names[i]));
  }
  let holds2 = holds;
  if (!holds2) {
    let holds3 = link.objects.hasAny;
    if (holds3) {
      const end2 = link.syms.length;
      holds3 = anyFrom(1, end2, i => isBound(i));
    }
    holds2 = holds3;
  }
  return holds2 || link.objects.archives.some(x2 => archiveMentions(x2, end));
}

export function takeMembersForWhatHasBeenNamed(link: Link): void {
  let g: u32 = 1;
  while (g < link.syms.length && link.objects.archives.length !== 0) {
    if ((link.syms[g].fl & G_LOCAL) === 0 && link.syms[g].alias === 0) defineAheadOfHost(link, g);
    g++;
  }
}

export function gatherSets(link: Link): void {
  link.sets.areGathered = true;
  const old = link.sets.names;
  link.sets.names = [];
  const old2 = link.sets.members;
  link.sets.members = [];
  const old3 = link.sets.leftOut;
  link.sets.leftOut = [];
  for (const item of old3) {
    const set = item[0];
    const g = item[1];
    const firstUnused = link.syms.length;
    const all = old[set];
    const name = all.bytes();
    const prefixes: [Bytes, Bytes] | null = prefixesOfBounds(link);
    const isNamed = (it: Bytes): boolean => linkGlobal(link, concat(it, name).bytes(), false) < firstUnused;
    let holds: boolean;
    if (prefixes !== null) {
      const all2: Bytes[] = [prefixes[0], prefixes[1]];
      holds = all2.some(x => isNamed(x));
    } else {
      holds = true;
    }
    if (holds) {
      const name2 = latin1(linkName(link, g));
      fail(link, `unsupported: "${name2}" is too large for its section, or has first been defined without it`);
    }
  }
  if (old2.length === 0 || link.error !== null) return;
  const name = (i: usize): Bytes => old[old2[i].set].bytes();
  const end = old2.length;
  const all: Gc<usize[]> = [];
  for (let item = 0; item < end; item++) {
    all.push(item);
  }
  sortPart(all, 0, all.length, (x, y) => orderOfBytes(name(x), name(y)));
  const places: Gc<u32[]> = filled<u32>(old2.length, 0);
  const all2 = chunkByList(all, (given: usize, given2: usize): boolean => isSame(name(given), name(given2)));
  for (const set of all2) {
    let sum: u32 = 8;
    for (const item of set) {
      sum = Math.max(old2[item].align, sum);
    }
    bump(link, DATA, 0n, u64(sum));
    for (const item of set) {
      const it = old2[item];
      const next = bump(link, DATA, u64(it.size), u64(it.align));
      places[item] = next;
      if (link.error !== null) return;
      linkCopy(link, it.at, places[item], it.size);
    }
    const x: [Bytes, Bytes] | null = prefixesOfBounds(link);
    const all3 = x !== null ? [x] : [];
    const all4: u32[] = [places[set[0]], link.top[DATA]];
    const all5: Gc<Bytes[]> = [];
    for (const part of all3) {
      const all6: Bytes[] = [part[0], part[1]];
      for (const item of [part[0], part[1]] as const) {
        all5.push(item);
      }
    }
    const all6 = all5;
    const count = Math.min(all6.length, 2);
    for (let i = 0; i < count; i++) {
      const bound = all6[i];
      const at = all4[i];
      const g = linkGlobal(link, concat(bound, name(set[0])).bytes(), false);
      defineAsBound(link, g, at);
    }
  }
  bump(link, DATA, 1n, 1n);
  const moved = (at: u32): u32 | null => {
    const x = areaOf(at);
    if (x === ASIDE) {
      const i = partitionPoint(old2, 0, old2.length, (it: SetsMember): boolean => it.at <= at) - 1;
      return at - old2[i].at + places[i];
    }
    return null;
  };
  const end2 = link.syms.length;
  for (let g = 1; g < end2; g++) {
    const x: u32 | null = placeAsideOf(link, g);
    const to: u32 | null = x !== null ? moved(x) : null;
    if (to !== null) {
      link.syms[g].addr = link.base + u64(to);
      link.syms[g].hasNeighbours = true;
    }
  }
  {
    {
      for (let i = 0; i < link.absolute.length; i++) {
        const next = moved(link.absolute[i]) ?? link.absolute[i];
        link.absolute[i] = next;
      }
      for (let i = 0; i < link.pending.length; i++) {
        const next = moved(link.pending[i][0]) ?? link.pending[i][0];
        link.pending[i] = [next, link.pending[i][1]];
      }
    }
    for (const item of link.objects.relocations) {
      item.at = moved(item.at) ?? item.at;
    }
  }
  emptyAside(link);
}

export function defineAsBound(link: Link, g: u32, at: u32): void {
  if (!defines(link, g)) {
    defineAt(link, g, at, false);
    link.syms[g].hasNeighbours = true;
    return;
  }
}

export function leadsToNeighbours(link: Link, g: u32): boolean {
  if ((link.syms[g].fl & (G_DEFINED | G_FUNC | G_IMPORT)) === 0 && g !== 0) defineIfLinkerDoes(link, g);
  const s = link.syms[aliased(link, g)];
  const mayBeOfObject =
    (s.fl & G_DEFINED) === 0 && g !== 0 && objectStateMayDefineMore(link.objects) && !startsWithText(linkName(link, g), "__hole");
  return s.hasNeighbours || s.isNumber || ((s.fl & G_FUNC) === 0 && ((s.fl & G_OF_OBJECT) !== 0 || mayBeOfObject));
}

/** Those by which a program tells itself from others, and finds all of its variables. */
export function defineIfLinkerDoes(link: Link, g: u32): void {
  const name: Bytes = linkName(link, g);
  if (defines(link, g) || link.syms[g].alias !== 0) return;
  let at: u32;
  if (isText(name, "__executable_start")) {
    at = AREAS[LITERALS];
  } else if (
    isText(name, "etext") ||
    isText(name, "_etext") ||
    isText(name, "__etext") ||
    isText(name, "data_start") ||
    isText(name, "__data_start")
  ) {
    at = AREAS[DATA];
  } else if (isText(name, "edata") || isText(name, "_edata") || isText(name, "__bss_start")) {
    at = AREAS[BSS];
  } else if (isText(name, "end") || isText(name, "_end")) {
    at = link.top[BSS];
  } else {
    return;
  }
  defineAsBound(link, g, at);
}
