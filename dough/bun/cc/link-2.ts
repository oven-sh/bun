// Made by tools/from-rust/cc.sh.
import { bitOf, i64, int, latin1, load64, u64, wrapI64, wrapU64 } from "dough";
import { NOTHING, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { bytesOf64, indexOfNotChar } from "../rust/buf.ts";
import { chunkByList, drain, insert, sortPart } from "../rust/lists.ts";
import { maxU64, saturatingAddU32, saturatingAddU64 } from "../rust/integers.ts";
import { ASIDE, BSS, BYTES_OF_PROGRAM, CODE, CONSTANTS, DATA } from "./constants.ts";
import {
  FIXED,
  G_DEFINED,
  G_FUNC,
  G_HIDDEN,
  G_IMPORT,
  G_NAMED,
  G_OF_OBJECT,
  G_POINTED_TO,
  G_VISIBLE,
  G_WANTED,
  G_WEAK,
  LITERALS,
} from "./constants-2.ts";
import { MB, NESTED, SLOTS } from "./constants-3.ts";
import { UNUSED, WORDS } from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Holds, Link, LinkPiece, Notes } from "./records-4.ts";
import { AREAS } from "./tables-2.ts";
import { defineIfLinkerDoes } from "./object-sets.ts";
import { alignUp, uVecAddFor13, uVecFill } from "./util.ts";
import { linkWithWhatObjectsName } from "./library.ts";
import { defineAheadOfHost, defineAsLastResort, objectStateMayDefineMore } from "./object.ts";
import { x64WriteJumpThrough, x64WriteStub } from "./x64.ts";
import { arm64WriteJumpThrough, arm64WriteStub } from "./arm64.ts";
import {
  areaMeant,
  areaNear,
  areaOf,
  endOf,
  fail,
  hash,
  linkCopy,
  linkName,
  linkPatch,
  linkPiece,
  linkRead,
  linkStore,
  linkWrite,
  notesFirstFrom,
  placeBeside,
  readArray,
} from "./link.ts";

export function bump(link: Link, area: usize, size: u64, align: u64): u32 {
  "use inline";
  const at: u64 = alignUp(link.base + u64(link.top[area]), align) - link.base;
  if (saturatingAddU64(at, size) > endOf(link, area)) {
    fail(link, "the program is too large");
    return link.top[area] - 1;
  }
  link.top[area] = int((at + size) & 0xffffffffn);
  link.alignments[area] = Math.max(link.alignments[area], int(align & 0xffffffffn));
  return int(at & 0xffffffffn);
}

export function literalSpace(link: Link, size: u64, align: u64): u32 {
  return bump(link, LITERALS, size, align);
}

export function linkLiteral(link: Link, bytes: Bytes, align: u64): u32 {
  const at = bump(link, LITERALS, u64(bytes.length), align);
  linkWrite(link, at, bytes);
  return at;
}

export function holdsLiterals(link: Link, at: u32, size: u32): boolean {
  return at >= AREAS[LITERALS] && saturatingAddU32(at, size) <= link.top[LITERALS];
}

/** Stays where it is, however often a body is read. */
export function linkString(link: Link, bytes: Bytes, align: u64): u32 {
  if (link.strings.length * 2 > link.tableOfStrings.length) {
    const mask = link.tableOfStrings.length * 4 - 1;
    uVecFill(link.tableOfStrings, mask + 1, 0);
    const end = link.strings.length;
    for (let s = 1; s < end; s++) {
      let i: u32 = (link.strings[s][0] & mask) >>> 0;
      while (link.tableOfStrings[i] !== 0) {
        i = ((i + 1) & mask) >>> 0;
      }
      const at = i;
      link.tableOfStrings[at] = s;
    }
  }
  const h = hash(bytes);
  const mask = link.tableOfStrings.length - 1;
  let i: u32 = (h & mask) >>> 0;
  while (link.tableOfStrings[i] !== 0) {
    const x = link.strings[link.tableOfStrings[i]];
    const known = x[0];
    const at = x[1];
    const size = x[2];
    if (known === h && u64(at) % align === 0n && size === bytes.length && linkHolds(link, at, bytes)) {
      link.newString = null;
      return at;
    }
    i = ((i + 1) & mask) >>> 0;
  }
  const at = linkLiteral(link, bytes, align);
  const next = uVecAddFor13(link.strings, [h, at, bytes.length >>> 0]);
  const at6 = i;
  link.tableOfStrings[at6] = next;
  link.newString = i;
  return at;
}

export function linkHolds(link: Link, at: u32, bytes: Bytes): boolean {
  const old = link.spare;
  link.spare = new Buf();
  old.resize(bytes.length, 0);
  linkRead(link, at, old.bytes());
  link.spare = old;
  return isSame(link.spare.bytes(), bytes);
}

export function linkZero(link: Link, at: u32, size: usize): void {
  const piece: LinkPiece | null = linkPiece(link, at);
  if (piece !== null) {
    const from = at - piece.at;
    const count = Math.min(piece.bytes.length - from, size);
    for (let i = 0; i < count; i++) {
      piece.bytes.room[from + i] = 0;
    }
    return;
  }
}

export function dropString(link: Link, at: u32, size: u32): void {
  if (at + size === link.top[LITERALS]) {
    const old = link.newString;
    link.newString = null;
    if (old !== null) {
      link.tableOfStrings[old] = 0;
      link.strings.pop()!;
      linkZero(link, at, size);
      link.top[LITERALS] = at;
      return;
    }
  }
}

export function linkPlace(link: Link, g: u32, size: u64, align: u64, depth: u32, holds: Holds): void {
  const hasRoom = (area: usize): boolean => size + align + u64(MB) <= endOf(link, area) - u64(link.top[area]);
  let area: usize;
  matched: {
    switch (holds) {
      case Holds.PartOfSet: {
        area = ASIDE;
        break matched;
      }
    }
    if (depth !== 0) {
      area = NESTED;
      break matched;
    }
    switch (holds) {
      case Holds.Zeros: {
        if (size < 0x1000n && hasRoom(WORDS)) {
          area = WORDS;
          break;
        }
        area = BSS;
        break;
      }
      case Holds.ZerosSoFar: {
        if (size >= 0x1000n) {
          area = BSS;
          break;
        }
        if (size !== 0n && size < 0x1000n && hasRoom(NESTED)) {
          area = NESTED;
          break;
        }
        area = DATA;
        break;
      }
      case Holds.Variables: {
        if (size !== 0n && size < 0x1000n && hasRoom(NESTED)) {
          area = NESTED;
          break;
        }
        if (!hasRoom(DATA)) {
          area = BSS;
          break;
        }
        area = DATA;
        break;
      }
      case Holds.Constants: {
        area = CONSTANTS;
        break;
      }
      default: {
        area = FIXED;
        break;
      }
    }
  }
  placeIn(link, area, g, size, align);
}

export function placeIn(link: Link, area: usize, g: u32, size: u64, align: u64): u32 {
  const at = bump(link, area, size, maxU64(align, 1n));
  const s = link.syms[g];
  s.addr = link.base + u64(at);
  s.size = int(size & 0xffffffffn);
  s.fl = ((s.fl & ~(G_WEAK | G_FUNC)) | G_DEFINED) >>> 0;
  return at;
}

export function placeAside(link: Link, g: u32): void {
  placeIn(link, ASIDE, g, 0n, 8n);
}

/** An object is written up to there. */
export function noteEnd(link: Link, at: u32, size: i64): void {
  "use inline";
  if (at >= AREAS[ASIDE] && at < AREAS[ASIDE + 1]) {
    link.top[ASIDE] = Math.max(link.top[ASIDE], at + int(size & 0xffffffffn));
    return;
  }
}

export function fetchFromAside(link: Link, g: u32, size: u32, align: u64, notes: Notes): void {
  const from = int((link.syms[g].addr - link.base) & 0xffffffffn);
  const to = placeIn(link, NESTED, g, u64(Math.max(size, 1)), align);
  link.syms[g].size = size;
  if (link.error === null) {
    linkCopy(link, from, to, size);
    const all = notesIn(link, from, size, notes);
    for (const item of all) {
      const place = item[0];
      const note = item[1];
      moveNote(link, note, place - from + to);
    }
  }
  linkZero(link, from, size);
  link.top[ASIDE] = from;
}

export function emptyAside(link: Link): void {
  link.pieces[ASIDE].bytes = new Buf();
  link.top[ASIDE] = AREAS[ASIDE];
}

/** False if an earlier definition has given it a place that does not do. */
export function placeUnlessPlaced(link: Link, g: u32, size: u64, align: u64, depth: u32, holds: Holds): boolean {
  const s = link.syms[g].copy();
  if ((s.fl & G_DEFINED) !== 0) return u64(s.size) >= size && s.addr % maxU64(align, 1n) === 0n;
  linkPlace(link, g, size, align, depth, holds);
  return true;
}

/** Of an object that has just been placed and initialized. */
export function takeNoRoomForZeros(link: Link, g: u32, align: u64, since: [u32, u32, u32]): void {
  const at = int((link.syms[g].addr - link.base) & 0xffffffffn);
  const size = link.syms[g].size;
  const area = areaOf(at) === NESTED ? NESTED : DATA;
  let holds = at + size !== link.top[area];
  if (!holds) {
    const pair: [u32, u32, u32] = noted(link);
    holds = !(since[0] === pair[0] && since[1] === pair[1] && since[2] === pair[2]);
  }
  if (holds) return;
  const all = link.pieces[area].bytes;
  const from = at - link.pieces[area].at;
  const known: Bytes | null = from <= all.length ? all.room.subarray(from, all.length) : null;
  if (indexOfNotChar(known ?? NOTHING, 0) === null) {
    link.top[area] = at;
    linkPlace(link, g, u64(size), align, 0, Holds.Zeros);
    return;
  }
}

/** The largest of the definitions without an initializer counts, if there is no other. */
export function placeCommon(link: Link): void {
  const old = link.common;
  link.common = [];
  sortPart(old, 0, old.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    const x6 = x[2];
    const x7 = y[2];
    return (x2 < x3 ? -1 : bitOf(x2 > x3)) || (x4 < x5 ? -1 : bitOf(x4 > x5)) || (x6 < x7 ? -1 : bitOf(x6 > x7));
  });
  const all = chunkByList(old, (a: [u32, u64, u32], b: [u32, u64, u32]): boolean => a[0] === b[0]);
  for (const same of all) {
    const x = same[same.length - 1];
    const g = x[0];
    const size = x[1];
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (const item of same) {
      const item2 = item[2];
      if (top === null || (item2 < top ? -1 : bitOf(item2 > top)) >= 0) {
        best = item2;
        top = item2;
      }
    }
    const align = best ?? 1;
    if (!defines(link, g)) linkPlace(link, g, size, u64(align), 0, Holds.Zeros);
  }
}

export function extend(link: Link, g: u32, size: u64): void {
  link.syms[g].size = int(size & 0xffffffffn);
  const at = int((link.syms[g].addr - link.base) & 0xffffffffn);
  link.top[areaOf(at)] = at;
  bump(link, areaOf(at), maxU64(size, 1n), 1n);
}

export function aliased(link: Link, g: u32): u32 {
  while (link.syms[g].alias !== 0) {
    g = link.syms[g].alias;
  }
  return g;
}

export function defines(link: Link, g: u32): boolean {
  const s = link.syms[aliased(link, g)];
  return (s.fl & G_DEFINED) !== 0 || s.body !== 0;
}

export function alias(link: Link, g: u32, to: u32): void {
  if (aliased(link, to) === g) {
    fail(link, `"${latin1(linkName(link, g))}" is an alias of itself`);
    return;
  }
  link.syms[g].alias = to;
  link.syms[to].fl = (link.syms[to].fl | G_POINTED_TO) >>> 0;
  want(link, g);
  want(link, to);
}

export function setBody(link: Link, g: u32, body: u32, soft: boolean): void {
  const s = link.syms[g];
  if (soft && ((s.fl & G_DEFINED) !== 0 || s.body !== 0)) return;
  s.body = body;
  s.fl = ((s.fl & ~G_WEAK) | G_FUNC) >>> 0;
}

export function mayBeNull(link: Link, g: u32): boolean {
  return (link.syms[g].fl & G_WEAK) !== 0;
}

export function linkAddress(link: Link, g: u32): u64 {
  "use inline";
  return link.syms[g].addr;
}

/** Notes that the address has to be found by the time of linking. */
export function want(link: Link, g: u32): void {
  "use inline";
  link.syms[g].fl = (link.syms[g].fl | G_NAMED) >>> 0;
  wantForOptimizer(link, g);
}

export function wantForOptimizer(link: Link, g: u32): void {
  if ((link.syms[g].fl & G_WANTED) === 0) {
    link.syms[g].fl = (link.syms[g].fl | G_WANTED) >>> 0;
    link.wanted.push(g);
    if (link.syms[g].alias !== 0) {
      want(link, link.syms[g].alias);
      return;
    }
    return;
  }
}

export function linkSlot(link: Link, g: u32): u32 {
  if (link.syms[g].slot === 0) {
    const next = bump(link, SLOTS, 16n, 8n);
    link.syms[g].slot = next;
    want(link, g);
  }
  return link.syms[g].slot;
}

export function writeJumpTo(link: Link, g: u32, area: usize): u32 {
  const slot = linkSlot(link, g);
  return linkWriteJumpThrough(link, area, slot);
}

export function linkWriteJumpThrough(link: Link, area: usize, slot: u32): u32 {
  const x = link.target;
  if (x === Arch.X64) return x64WriteJumpThrough(link, area, slot);
  return arm64WriteJumpThrough(link, area, slot);
}

/** The slot through which a function is called. At first it leads to the compiler. */
export function callSlot(link: Link, g: u32): u32 {
  if (link.syms[g].stub === 0) stub(link, g);
  return link.syms[g].slot;
}

export function stub(link: Link, g: u32): u32 {
  if (link.syms[g].stub !== 0) return link.syms[g].stub;
  const slot = bump(link, SLOTS, 16n, 8n);
  const x = link.target;
  const at = x === Arch.X64 ? x64WriteStub(link, slot, g) : arm64WriteStub(link, slot, g);
  const s = link.syms[g];
  s.slot = slot;
  s.stub = at;
  link.stubbed.push(g);
  return at;
}

export function linkPointer(link: Link, at: u32, g: u32, addend: i64): void {
  link.syms[g].fl = (link.syms[g].fl | G_POINTED_TO) >>> 0;
  const s = link.syms[g].copy();
  let holds = s.addr !== 0n && (s.fl & G_IMPORT) === 0 && !(link.indirect && (s.fl & G_FUNC) !== 0);
  if (holds) {
    const x2 = link.memory !== null;
    holds = x2 ? areaOf(int((s.addr - link.base) & 0xffffffffn)) !== ASIDE : placeBeside(link, g, addend) !== null;
  }
  const known = holds;
  const value: i64 = wrapI64(addend + (known ? wrapI64(s.addr) : i64(0)));
  linkWrite(link, at, bytesOf64(wrapU64(value)));
  if (known) {
    link.absolute.push(at);
    return;
  }
  link.pending.push([at, g]);
  want(link, g);
}

/** How many addresses have been noted, which spares a look at those of other objects. */
export function noted(link: Link): [u32, u32, u32] {
  return [link.absolute.length, link.pending.length, link.labels.length];
}

/** The place of one that has been noted in these bytes, and the symbol that is yet to be added. `u32::MAX` stands for a label. */
export function addressAmong(link: Link, at: u32, size: u32): [u32, u32] | null {
  const all: Gc<[u32, u32][]> = [];
  for (const item of link.absolute) {
    all.push([item, 0]);
  }
  for (const item of link.pending) {
    all.push([item[0], item[1]]);
  }
  const all2 = all;
  const all3: Gc<[u32, u32][]> = [];
  for (const item of all2) {
    all3.push(item);
  }
  for (const item of link.labels) {
    all3.push([item[0], 0xffffffff]);
  }
  const all4 = all3;
  let found: [u32, u32] | null = null;
  for (const item of all4) {
    if (item[0] < at + size && at < item[0] + 8) {
      found = item;
      break;
    }
  }
  return found;
}

export function placeOfNote(link: Link, given: [u8, u32]): u32 {
  const list = given[0];
  const index = given[1];
  if (list === 0) return link.absolute[index];
  if (list === 1) return link.pending[index][0];
  return link.labels[index][0];
}

export function moveNote(link: Link, given: [u8, u32], place: u32): void {
  const list = given[0];
  const index = given[1];
  if (list === 0) {
    link.absolute[index] = place;
    return;
  }
  if (list === 1) {
    link.pending[index] = [place, link.pending[index][1]];
    return;
  }
  link.labels[index] = [place, link.labels[index][1], link.labels[index][2]];
}

export function notesIn(link: Link, at: u32, size: usize, notes: Notes): Gc<[u32, [u8, u32]][]> {
  const old = notes.lookedAt;
  notes.lookedAt = noted(link);
  const all: u32[] = [old[0], old[1], old[2]];
  const all2: u32[] = [notes.lookedAt[0], notes.lookedAt[1], notes.lookedAt[2]];
  for (let i = 0; i < 3; i++) {
    const first = all[i];
    const end = all2[i];
    for (let index = first; index < end; index++) {
      const place = placeOfNote(link, [i, index]);
      if (place >= notes.part[0] && place < notes.part[1]) {
        const at6 = notesFirstFrom(notes, place + 1);
        insert(notes.byPlace, at6, [place, [i, index]]);
      }
    }
  }
  return notes.byPlace.slice(notesFirstFrom(notes, at), notesFirstFrom(notes, at + (size >>> 0)));
}

export function replicate(link: Link, from: u32, to: u32, size: usize, notes: Notes): void {
  linkCopy(link, from, to, size);
  const all = notesIn(link, from, size, notes);
  for (const item of all) {
    const place = item[0];
    const list = item[1][0];
    const index = item[1][1];
    const at = place - from + to;
    if (list === 0) {
      link.absolute.push(at);
    } else if (list === 1) {
      link.pending.push([at, link.pending[index][1]]);
    } else {
      const x = link.labels[index];
      const label = x[1];
      const other = x[2];
      link.labels.push([at, label, other]);
    }
  }
}

export function linkClear(link: Link, at: u32, size: usize, notes: Notes): void {
  linkZero(link, at, size);
  const all = notesIn(link, at, size, notes);
  for (const item of all) {
    const note = item[1];
    moveNote(link, note, UNUSED);
  }
  const first = notesFirstFrom(notes, at);
  const end = notesFirstFrom(notes, at + (size >>> 0));
  drain(notes.byPlace, first, end);
}

export function askHostFor(link: Link, g: u32): u64 {
  return link.host.symbol(linkName(link, g));
}

export function needsNoHost(link: Link, g: u32): boolean {
  return defines(link, g) || link.syms[g].alias !== 0 || link.syms[g].isNumber;
}

export function noteImport(link: Link, at: u32, g: u32): void {
  const g2 = aliased(link, g);
  if (!link.syms[g2].isNumber) {
    link.imports.push([at, g2]);
    return;
  }
}

/** Returns what the host has, unless objects define it. */
export function searchFor(link: Link, g: u32): u64 | null {
  if (objectStateMayDefineMore(link.objects)) defineAheadOfHost(link, g);
  defineIfLinkerDoes(link, g);
  if (needsNoHost(link, g)) return null;
  const a: u64 = askHostFor(link, g);
  if (a === 0n && defineAsLastResort(link, g)) {
    linkWithWhatObjectsName(link);
    return !needsNoHost(link, g) ? askHostFor(link, g) : null;
  }
  return a;
}

export function linkImport(link: Link, g: u32): u64 {
  const a: u64 | null = searchFor(link, g);
  if (a === null) return finalAddress(link, g);
  if (a === 0n && (link.syms[g].fl & G_WEAK) === 0) {
    const name = latin1(linkName(link, g));
    const missing = link.missingLibraries;
    fail(link, `undefined symbol "${name}"${missing}`);
  }
  link.syms[g].fl = (link.syms[g].fl | G_IMPORT) >>> 0;
  link.syms[g].addr = a;
  return a;
}

/** To other programs and libraries. */
export function isOffered(link: Link, g: u32, hides: boolean): boolean {
  const fl = link.syms[g].fl;
  return ((fl & G_VISIBLE) !== 0 || ((fl & G_HIDDEN) === 0 && !hides)) && link.host.isListed(linkName(link, g));
}

/** To find out may add code, which has to wait for the end of the function that is being generated. */
export function hasAddressToCome(link: Link, g: u32): boolean {
  return !link.sealed || (!defines(link, g) && (link.syms[aliased(link, g)].fl & G_IMPORT) === 0);
}

/** The address that a program sees. */
export function finalAddress(link: Link, g: u32): u64 {
  const g2 = aliased(link, g);
  const s = link.syms[g2].copy();
  if (link.indirect && (s.fl & (G_FUNC | G_OF_OBJECT)) === G_FUNC && (s.body !== 0 || (s.fl & G_DEFINED) !== 0))
    return link.base + u64(stub(link, g2));
  if (s.addr !== 0n || (s.fl & G_IMPORT) !== 0) return s.addr;
  if (defines(link, g2)) {
    fail(link, `undefined symbol "${latin1(linkName(link, g2))}"`);
    return 0n;
  }
  return linkImport(link, g2);
}

/** From now on any thread may run the code. */
export function publish(link: Link, g: u32, code: u64): void {
  linkStore(link, link.syms[g].slot, code);
}

export function fillInWhatWaitsFor(link: Link, g: u32): void {
  const s = link.syms[g].copy();
  if (s.stub !== 0 || (s.slot === 0 && s.fix === 0)) return;
  const a: u64 = finalAddress(link, g);
  const foreign = wrapU64(a - link.base) >= u64(BYTES_OF_PROGRAM);
  if (s.fix !== 0) {
    let target: u32 = int((a - (foreign ? a : link.base)) & 0xffffffffn);
    if (foreign) target = writeJumpTo(link, g, CODE);
    linkPatch(link, s.fix, target);
    link.syms[g].fix = 0;
  }
  const slot = link.syms[g].slot;
  if (slot !== 0 && link.syms[g].stub === 0) {
    linkStore(link, slot, a);
    if (foreign) {
      noteImport(link, slot, g);
      return;
    }
    noteAddress(link, slot, g, a);
    return;
  }
}

/** Of a word to which the address of a symbol has been added. */
export function noteAddress(link: Link, at: u32, g: u32, address: u64): void {
  if (link.memory === null) {
    const place: i64 = wrapI64(wrapU64(load64(readArray(link, at), 0) - link.base));
    const area = areaMeant(link, g, address - link.base, place);
    if (areaNear(place) !== area) {
      link.astray.push([at, area >>> 0]);
      return;
    }
  }
  link.absolute.push(at);
}
