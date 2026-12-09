// Made by tools/from-rust/cc.sh.
import { i64, int, latin1, load64, u64, wrapI64, wrapU64 } from "dough";
import { NOTHING, isAsciiGraphic, isSame, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { bytesOf64, zeros } from "../rust/buf.ts";
import { drain, partitionPoint } from "../rust/lists.ts";
import { nextMultipleOf, rotateLeftU64 } from "../rust/integers.ts";
import { Host, Region } from "./own/host.ts";
import { ASIDE, BASE_ELSEWHERE, BSS, BYTES_OF_CODE_HELD_BACK, BYTES_OF_PROGRAM, CODE, DATA } from "./constants.ts";
import { G_DEFINED, G_FUNC, G_LOCAL, G_POINTED_TO, LINK_MARGIN } from "./constants-2.ts";
import { NO_MEMORY, ORIGIN, REACH_OF_CALL, SLOTS, STUBS } from "./constants-3.ts";
import { Arch } from "./records.ts";
import { Depends } from "./records-2.ts";
import { GSym } from "./records-3.ts";
import { Link, LinkPiece, Notes } from "./records-4.ts";
import { AREAS, AREA_OF_8_MB, EXECUTABLE } from "./tables-2.ts";
import { setsDefault } from "./object-sets.ts";
import { uVecAdd, uVecFill, uVecWithFirstFor1 } from "./util.ts";
import { searchDefault } from "./library.ts";
import { objectStateDefault } from "./object.ts";
import { encoderDefault, patternsDefault } from "./asm-pattern.ts";
import { x64Patch } from "./x64.ts";
import { arm64Patch } from "./arm64.ts";
import { aliased, bump, defines, finalAddress } from "./link-2.ts";

export function linkPieceDefault(): LinkPiece {
  return new LinkPiece(0, new Buf());
}

/** False if there is not enough memory. */
export function linkPieceFlush(linkPiece: LinkPiece, top: u32, memory: Region): boolean {
  if (linkPiece.at !== top) {
    if (!memory.provide([linkPiece.at, top])) return false;
    const size = Math.min(linkPiece.bytes.length, top - linkPiece.at);
    memory.write(linkPiece.at, linkPiece.bytes.room.subarray(0, size));
    linkPiece.at = top;
    linkPiece.bytes.length = 0;
  }
  return true;
}

export function linkPieceGrow(linkPiece: LinkPiece, at: usize, bytes: Bytes): void {
  "use cold";
  if (bytes.some(x => x > 0)) linkPiece.bytes.resize(nextMultipleOf(at + bytes.length, 0x1000), 0);
  const room: Bytes = at <= linkPiece.bytes.length ? linkPiece.bytes.room.subarray(at, linkPiece.bytes.length) : NOTHING;
  const n = Math.min(room.length, bytes.length);
  room.set(bytes.subarray(0, n));
}

export function notesDefault(): Notes {
  return new Notes([0, 0], [0, 0, 0], []);
}

export function newNotes(part: [u32, u32], since: [u32, u32, u32]): Notes {
  return new Notes(part, since, []);
}

export function notesFirstFrom(notes: Notes, place: u32): usize {
  return partitionPoint(notes.byPlace, 0, notes.byPlace.length, (it: [u32, [u8, u32]]): boolean => it[0] < place);
}

export function linkDefault(): Link {
  return new Link(
    new Host(),
    Arch.X64,
    null,
    0n,
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [
      linkPieceDefault(),
      linkPieceDefault(),
      linkPieceDefault(),
      linkPieceDefault(),
      linkPieceDefault(),
      linkPieceDefault(),
      linkPieceDefault(),
      linkPieceDefault(),
      linkPieceDefault(),
      linkPieceDefault(),
      linkPieceDefault(),
    ],
    [],
    null,
    0,
    new Buf(),
    [],
    [],
    [],
    [],
    [],
    [],
    [],
    [],
    [],
    [],
    [],
    0,
    [],
    [],
    setsDefault(),
    [],
    [],
    [],
    [],
    null,
    [],
    [],
    [],
    [],
    [0, 0],
    [],
    objectStateDefault(),
    [],
    patternsDefault(),
    encoderDefault(),
    [],
    searchDefault(),
    "",
    new Buf(),
    new Buf(),
    false,
    false,
    false,
    [],
    0,
    0,
  );
}

export function couldNotLoad(library: Bytes): string {
  return `; could not load the library "${latin1(library)}"`;
}

export function hash(s: Bytes): u32 {
  const h: u64 = u64(s.length);
  let h2: u64 = h;
  let at: usize = 0;
  while (at + 8 <= s.length) {
    h2 = rotateLeftU64(wrapU64((h2 ^ load64(s, at)) * 0x9e3779b97f4a7c15n), 29);
    at += 8;
  }
  const from = at;
  for (let i = from; i < s.length; i++) {
    const b = s[i];
    h2 = wrapU64((h2 ^ u64(b)) * 0x100000001b3n);
  }
  return int((h2 ^ (h2 >> 32n)) & 0xffffffffn);
}

export function areaOf(at: u32): usize {
  "use inline";
  return Math.min(AREA_OF_8_MB[at >>> 23], CODE);
}

export function areaNear(at: i64): usize | null {
  const isInside = at >= 1n && at < i64(BYTES_OF_PROGRAM - LINK_MARGIN);
  return isInside ? areaOf(int(at & 0xffffffffn) + LINK_MARGIN) : null;
}

export function newLink(host: Host, target: Arch, memory: Region | null): Link {
  const x: u64 = memory !== null ? memory.base() : BASE_ELSEWHERE;
  const all: Gc<u32[]> = [];
  for (let i = 0; i < 11; i++) {
    all.push(64);
  }
  const all2: Gc<LinkPiece[]> = [];
  for (let i = 0; i < 11; i++) {
    all2.push(new LinkPiece(AREAS[i], new Buf()));
  }
  const base = linkDefault();
  const l = new Link(
    host,
    target,
    memory,
    x,
    AREAS.slice(),
    all,
    all2,
    base.large,
    base.error,
    base.originOfError,
    new Buf(0x1000),
    base.syms,
    base.table,
    [],
    base.astray,
    base.dependent,
    base.pending,
    base.labels,
    base.wanted,
    base.considered,
    base.stubbed,
    base.threadLocals,
    base.threadLocalsWithSize,
    base.paths,
    base.tableOfPaths,
    base.sets,
    base.provisional,
    base.common,
    uVecWithFirstFor1(0x100, [0, 0, 0]),
    base.tableOfStrings,
    base.newString,
    base.ctors,
    base.dtors,
    base.callbacksForThreads,
    base.functions,
    base.waysToHandlers,
    base.libraries,
    base.objects,
    base.statements,
    base.patterns,
    base.encoder,
    base.statementsPlaced,
    base.search,
    base.missingLibraries,
    base.strbuf,
    base.spare,
    base.indirect,
    base.callsFar,
    base.sealed,
    base.imports,
    base.firstCall,
    base.counterRanOut,
  );
  uVecFill(l.table, 0x400, 0);
  uVecFill(l.tableOfStrings, 0x400, 0);
  local(l, NOTHING, false);
  l.syms[0].addr = l.base;
  l.syms[0].fl = G_DEFINED;
  return l;
}

export function fail(link: Link, message: string): void {
  "use cold";
  if (link.error === null) link.error = message;
}

/** An object in `BSS` is about to be initialized. */
export function back(link: Link, at: u32, size: u32): void {
  if (areaOf(at) === BSS && linkPiece(link, at) === null) {
    const bytes = new Buf();
    link.large.push([new LinkPiece(at, bytes), at + size]);
    return;
  }
}

export function linkPiece(link: Link, at: u32): LinkPiece | null {
  "use inline";
  const area = areaOf(at);
  if (area === BSS) {
    let found: [LinkPiece, u32] | null = null;
    for (let i = link.large.length - 1; i >= 0; i--) {
      const it = link.large[i];
      if (at >= it[0].at && at < it[1]) {
        found = link.large[i];
        break;
      }
    }
    return found !== null ? found[0] : null;
  }
  return at >= link.pieces[area].at ? link.pieces[area] : null;
}

export function linkWrite(link: Link, at: u32, bytes: Bytes): void {
  "use inline";
  const piece: LinkPiece | null = linkPiece(link, at);
  if (piece === null) {
    writeToMemory(link, at, bytes);
    return;
  }
  const at6 = at - piece.at;
  const to = at6 + bytes.length;
  if (at6 <= to && to <= piece.bytes.length) {
    const room: Bytes = piece.bytes.room.subarray(at6, to);
    room.set(bytes);
    return;
  }
  linkPieceGrow(piece, at6, bytes);
}

export function writeToMemory(link: Link, at: u32, bytes: Bytes): void {
  "use cold";
  const memory = link.memory;
  if (memory !== null && link.error === null) {
    memory.write(at, bytes);
    return;
  }
}

export function linkRead(link: Link, at: u32, into: Bytes): void {
  const area = areaOf(at);
  let piece: LinkPiece | null;
  if (area === BSS) {
    let found: [LinkPiece, u32] | null = null;
    for (let i = link.large.length - 1; i >= 0; i--) {
      const item = link.large[i];
      if (at >= item[0].at && at < item[1]) {
        found = item;
        break;
      }
    }
    piece = found !== null ? found[0] : null;
  } else {
    piece = at >= link.pieces[area].at ? link.pieces[area] : null;
  }
  if (piece !== null) {
    const piece2 = piece;
    const from = at - piece2.at;
    const known: Bytes = from <= piece2.bytes.length ? piece2.bytes.room.subarray(from, piece2.bytes.length) : NOTHING;
    const n = Math.min(known.length, into.length);
    into.set(known.subarray(0, n));
    into.fill(0, n, into.length);
    return;
  }
  const memory = link.memory;
  if (memory !== null) {
    memory.read(at, into);
    return;
  }
  into.fill(0);
}

export function readArray(link: Link, at: u32): Bytes {
  const bytes: Bytes = zeros(8);
  linkRead(link, at, bytes);
  return kept(bytes);
}

export function readArray1(link: Link, at: u32): Bytes {
  const bytes: Bytes = zeros(1);
  linkRead(link, at, bytes);
  return kept(bytes);
}

export function readArray16(link: Link, at: u32): Bytes {
  const bytes: Bytes = zeros(16);
  linkRead(link, at, bytes);
  return kept(bytes);
}

export function readArray30(link: Link, at: u32): Bytes {
  const bytes: Bytes = zeros(30);
  linkRead(link, at, bytes);
  return kept(bytes);
}

export function readArray4(link: Link, at: u32): Bytes {
  const bytes: Bytes = zeros(4);
  linkRead(link, at, bytes);
  return kept(bytes);
}

export function linkCopy(link: Link, from: u32, to: u32, size: usize): void {
  const old = link.spare;
  link.spare = new Buf();
  old.resize(size, 0);
  linkRead(link, from, old.bytes());
  linkWrite(link, to, old.bytes());
  link.spare = old;
}

export function addToWord(link: Link, at: u32, value: u64): void {
  const word: u64 = load64(readArray(link, at), 0);
  linkWrite(link, at, bytesOf64(wrapU64(word + value)));
}

/** A word that running code may look at. */
export function linkStore(link: Link, at: u32, word: u64): void {
  if (at >= link.pieces[SLOTS].at) {
    linkWrite(link, at, bytesOf64(word));
    return;
  }
  const memory = link.memory;
  if (memory !== null) {
    memory.store(at, word);
    return;
  }
}

export function flush(link: Link): void {
  const memory = link.memory;
  if (memory === null) return;
  for (let i = 0; i < 11; i++) {
    const piece = link.pieces[i];
    const top = link.top[i];
    if (!linkPieceFlush(piece, top, memory)) {
      fail(link, NO_MEMORY);
      return;
    }
  }
  const all = drain(link.large, 0, link.large.length);
  for (const item of all) {
    const piece = item[0];
    const end = item[1];
    const size = Math.min(piece.bytes.length, end - piece.at);
    memory.write(piece.at, piece.bytes.room.subarray(0, size));
  }
  for (let area = DATA; area < STUBS; area++) {
    link.top[area] = nextMultipleOf(link.top[area], 0x1000);
    link.pieces[area].at = link.top[area];
  }
  link.absolute.length = 0;
  link.imports.length = 0;
  link.newString = null;
}

/** Fills in a chain of instructions that wait for an address. */
export function linkPatch(link: Link, at: u32, target: u32): void {
  const x = link.target;
  if (x === Arch.X64) {
    x64Patch(link, at, target);
    return;
  }
  arm64Patch(link, at, target);
}

export function writeAddressesOfLabels(link: Link, placeOf: (a: u32) => u32): void {
  const end = link.labels.length;
  for (let i = 0; i < end; i++) {
    const x = link.labels[i];
    const at = x[0];
    const label = x[1];
    const other = x[2];
    if (other === 0) {
      const address: u64 = link.base + u64(placeOf(label));
      linkWrite(link, at, bytesOf64(address));
      link.absolute.push(at);
    } else {
      const distance = (placeOf(label) - placeOf(other & 0xffffff)) >>> 0;
      const bytes: Bytes = bytesOf64(wrapU64(i64(distance | 0)));
      linkWrite(link, at, bytes.subarray(0, other >>> 24));
    }
  }
  link.labels.length = 0;
}

export function note(link: Link, at: u32, how: Depends, area: usize): void {
  const isDistance = how === Depends.Distance32 || how === Depends.Distance64 || how === Depends.Page21;
  if (link.memory === null && !(isDistance && area === areaOf(at))) {
    link.dependent.push([(how | (area << 8)) >>> 0, at]);
    return;
  }
}

export function linkNoteDistance(link: Link, at: u32, how: Depends, to: u32): void {
  note(link, at, how, areaOf(to + LINK_MARGIN));
}

/** To which an address belongs that is written as a symbol and an addend. */
export function areaMeant(link: Link, g: u32, offsetOfSymbol: u64, addend: i64): usize {
  if (g === 0) return areaNear(addend) ?? ORIGIN;
  if (offsetOfSymbol === 0n) return ORIGIN;
  return areaOf(int(offsetOfSymbol & 0xffffffffn));
}

/** None if it cannot be told from the place that it belongs to the symbol, which lies in the program. */
export function placeBeside(link: Link, g: u32, addend: i64): u32 | null {
  "use inline";
  const at: u64 = wrapU64(link.syms[g].addr - link.base);
  const place: i64 = wrapI64(addend + wrapI64(at));
  const x: usize | null = areaNear(place);
  if (x === null) return null;
  const isNear = at !== 0n && x === areaOf(int(at & 0xffffffffn)) && x !== ASIDE;
  return g === 0 || isNear ? int(place & 0xffffffffn) : null;
}

export function symbolAt(link: Link, place: u32): u32 {
  const g = local(link, NOTHING, false);
  link.syms[g].addr = link.base + u64(place);
  link.syms[g].fl = (link.syms[g].fl | (G_DEFINED | G_POINTED_TO)) >>> 0;
  return g;
}

export function canGrow(link: Link): boolean {
  const memory = link.memory;
  if (memory !== null) return memory.canGrow();
  return false;
}

export function goOnWithCodeAt(link: Link, at: u32): void {
  link.top[CODE] = at;
  link.pieces[CODE].at = at;
}

export function linkReadFile(link: Link, path: Bytes): Buf | null {
  const bytes = new Buf();
  return link.host.readFile(path, bytes) ? bytes : null;
}

/** False if it cannot be loaded. It may not be needed. */
export function linkWithShared(link: Link, library: Bytes, directories: Bytes[]): boolean {
  link.libraries.push(Buf.of(library));
  const isMissing = !link.host.linkWith(library, directories);
  if (isMissing) link.missingLibraries += couldNotLoad(library);
  return !isMissing;
}

export function noteCodeOf(link: Link, g: u32): void {
  if (link.error !== null) return;
  const old = link.syms[g].fix;
  link.syms[g].fix = 0;
  linkPatch(link, old, int((link.syms[g].addr - link.base) & 0xffffffffn));
  const memory = link.memory;
  if (
    memory !== null &&
    link.pieces[CODE].bytes.length > BYTES_OF_CODE_HELD_BACK &&
    !linkPieceFlush(link.pieces[CODE], link.top[CODE], memory)
  ) {
    fail(link, NO_MEMORY);
    return;
  }
}

export function endOf(link: Link, area: usize): u64 {
  "use inline";
  const x = link.target;
  const endOfCode = x === Arch.Arm64 && !link.callsFar ? AREAS[CODE] + REACH_OF_CALL : EXECUTABLE[1][1] >>> 0;
  const at = area + 1;
  return u64((at < 11 ? AREAS[at] : endOfCode) - 2 * LINK_MARGIN);
}

/** To the end of the area. */
export function roomAt(link: Link, address: u64): i64 {
  const at: u64 = address - link.base;
  return wrapI64(endOf(link, areaOf(int(at & 0xffffffffn)))) - wrapI64(at);
}

export function endFunction(link: Link, end: usize): void {
  bump(link, CODE, u64(end) - u64(link.top[CODE]), 1n);
}

/** The word that is going to hold the distance of a thread-local variable from the thread pointer, or two for who finds it. */
export function descriptionOfThreadLocal(link: Link, g: u32): u32 {
  let found: [u32, u32] | null = null;
  for (const item of link.threadLocals) {
    if (item[0] === g) {
      found = item;
      break;
    }
  }
  if (found !== null) return found[1];
  const words = bump(link, SLOTS, 16n, 8n);
  link.threadLocals.push([g, words]);
  return words;
}

export function writeSizesOfThreadLocals(link: Link): void {
  const end = link.threadLocals.length;
  for (let i = link.threadLocalsWithSize; i < end; i++) {
    const x = link.threadLocals[i];
    const g = x[0];
    const words = x[1];
    if (link.memory === null) {
      finalAddress(link, g);
      continue;
    }
    if (!defines(link, g)) {
      const name = latin1(linkName(link, g));
      fail(link, `undefined thread-local variable "${name}"`);
    }
    linkStore(link, words, u64(i));
    linkStore(link, words + 8, u64(link.syms[aliased(link, g)].size));
  }
}

export function linkName(link: Link, g: u32): Bytes {
  return link.names.room.subarray(link.syms[g].name, link.syms[g].name + link.syms[g].len);
}

export function namedCode(link: Link): Gc<u32[]> {
  const end = link.syms.length;
  const all: Gc<u32[]> = [];
  for (let item = 1; item < end; item++) {
    const name: Bytes = linkName(link, item);
    const s = link.syms[item];
    if (!(
      (s.fl & (G_DEFINED | G_FUNC)) === (G_DEFINED | G_FUNC) &&
      s.alias === 0 &&
      s.addr >= link.base + u64(AREAS[CODE]) &&
      name.length !== 0 &&
      name.every(x => isAsciiGraphic(x))
    ))
      continue;
    all.push(item);
  }
  return all;
}

export function local(link: Link, name: Bytes, isFn: boolean): u32 {
  link.names.add(name);
  return uVecAdd(
    link.syms,
    new GSym(
      (link.names.length - name.length) >>> 0,
      name.length >>> 0,
      0n,
      G_LOCAL | (isFn ? G_FUNC : 0),
      false,
      false,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
    ),
  );
}

export function linkGlobal(link: Link, name: Bytes, isFn: boolean): u32 {
  const h = hash(name);
  let mask: u32 = link.table.length - 1;
  let i: u32 = (h & mask) >>> 0;
  for (;;) {
    const g = link.table[i];
    if (g === 0) break;
    if (link.syms[g].hash === h && isSame(linkName(link, g), name)) return g;
    i = ((i + 1) & mask) >>> 0;
  }
  const g = local(link, name, isFn);
  link.syms[g].fl = (link.syms[g].fl & ~G_LOCAL) >>> 0;
  link.syms[g].hash = h;
  const at = i;
  link.table[at] = g;
  if (g * 2 > mask) {
    mask = mask * 4 + 3;
    uVecFill(link.table, mask + 1, 0);
    const end = g + 1;
    for (let g2 = 1; g2 < end; g2++) {
      if ((link.syms[g2].fl & G_LOCAL) === 0) {
        let i2: u32 = (link.syms[g2].hash & mask) >>> 0;
        while (link.table[i2] !== 0) {
          i2 = ((i2 + 1) & mask) >>> 0;
        }
        const at7 = i2;
        link.table[at7] = g2;
      }
    }
  }
  return g;
}
