// Writes what has been linked as an executable or a shared library. A place in the file is also the address, counted from where it is
// loaded.
import { i64, int, latin1, load32, load64, store16, store32, store64, u64, wrapI64, wrapU64 } from "dough";
import { Buf } from "./buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import {
  aliased,
  Arch,
  areaNear,
  areaOf,
  AREAS,
  BSS,
  CODE,
  CONSTANTS,
  DATA,
  Depends,
  FIXED,
  G_DEFINED,
  G_FUNC,
  G_LOCAL,
  G_THREAD,
  Interface,
} from "../all.ts";
import { isOffered, Link, linkGlobal, linkName, LITERALS, mayBeNull, Options, ORIGIN, readArray } from "../all.ts";
import { SLOTS, STUBS, UNUSED, WORDS } from "../all.ts";
import { gnuHashOf, Libraries } from "./libraries.ts";
import { NAME_OF_PLACES, NAME_OF_TAKER, PrivateNames } from "./names.ts";

const PAGE = 4096;
const enum Relocation {
  Address,
  Relative,
  ModuleOfThreadLocal,
  OffsetInModule,
  OffsetFromThread,
  ResultOfCall,
}
const ON_X64 = [1, 8, 16, 17, 18, 37];
const ON_ARM64 = [257, 1027, 1028, 1029, 1030, 1032];
const alignUp = (n: int, to: int): int => 0 + Math.trunc((n + to - 1) / to) * to;

function pagesFurther(adrp: u32, by: int): u32 {
  const pages = (((adrp >>> 29) & 3) | ((adrp >>> 3) & 0x1ffffc)) + by;
  return ((adrp & 0x9f00001f) | ((pages & 3) << 29) | ((pages & 0x1ffffc) << 3)) >>> 0;
}

function hashOf(name: Bytes): u32 {
  let h: u32 = 0;
  for (const c of name) {
    h = ((h << 4) + c) >>> 0;
    h = (h ^ ((h >>> 24) & 0xf0)) & 0x0fffffff;
  }
  return h;
}

function addName(names: Buf, name: string): u32 {
  names.addText(name);
  names.push(0);
  return names.length - name.length - 1;
}

function addSymbol(table: Buf, name: u32, info: u8, section: u16, value: int, size: int): void {
  table.add32(name);
  table.add16(info);
  table.add16(section);
  table.add64(u64(value));
  table.add64(u64(size));
}

/** The symbols that the loader looks for elsewhere, then those that it can find here. */
class Dynamic {
  readonly symbols: u32[] = [0];
  readonly indexOf = new Map<u32, u32>();
  readonly names: Buf = Buf.ofText("\0");
  readonly versions = new Buf();
  readonly needs = new Buf();
  readonly needed: u32[] = [];
  librariesWithVersions = 0;

  add(g: u32): u32 {
    if (!this.indexOf.has(g)) {
      this.indexOf.set(g, this.symbols.length);
      this.symbols.push(g);
    }
    return this.indexOf.get(g)!;
  }

  /** Which library has to be loaded, and which version of a symbol is meant. */
  noteVersions(link: Link, libraries: Libraries, imported: int): void {
    const numbers = new Map<string, u16>();
    this.versions.add16(0);
    for (let i = 1; i < this.symbols.length; i++) {
      const name = latin1(linkName(link, this.symbols[i]));
      const library = i < imported ? libraries.definerOf(name) : null;
      const version = library?.versionOf(name, libraries.glibc) ?? "";
      if (library !== null) library.isNeeded = true;
      // Bun is linked with it, so what is loaded here counts on finding its functions by name.
      const math = libraries.isForHere && name === "dlsym" ? libraries.definerOf("feenableexcept") : null;
      if (math !== null) math.isNeeded = true;
      const key = `${library?.name ?? ""} ${version}`;
      if (version !== "" && !numbers.has(key)) numbers.set(key, numbers.size + 2);
      this.versions.add16(numbers.get(key) ?? 1);
    }
    let last = -1;
    for (const library of libraries.all) {
      if (!library.isNeeded) continue;
      this.needed.push(addName(this.names, library.name));
      const keys = [...numbers.keys()].filter(it => it.startsWith(library.name + " "));
      if (keys.length === 0) continue;
      if (last >= 0) store32(this.needs.room, last + 12, this.needs.length - last);
      last = this.needs.length;
      this.librariesWithVersions++;
      for (const word of [1 | (keys.length << 16), this.needed[this.needed.length - 1], 16, 0]) this.needs.add32(word);
      keys.forEach((key, i) => {
        const version = key.slice(library.name.length + 1);
        for (const word of [
          hashOf(Buf.ofText(version).bytes()),
          numbers.get(key)! * 65536,
          addName(this.names, version),
          i + 1 < keys.length ? 16 : 0,
        ])
          this.needs.add32(word);
      });
    }
  }

  /** As GNU has it. The filter spares the loader looking for what is not here. It puts those that are in the order of their buckets. */
  hashTable(link: Link, imported: int): Buf {
    const here = this.symbols.splice(imported).map((g): [u32, u32] => [gnuHashOf(linkName(link, g)), g]);
    const [filter, buckets] = [1 << (32 - Math.clz32(here.length >> 2)), (here.length >> 1) + 1];
    here.sort((a, b) => (a[0] % buckets) - (b[0] % buckets) || a[1] - b[1]);
    const words = new Uint32Array(4 + 2 * filter + buckets + here.length);
    words.set([buckets, imported, filter, 26]);
    here.forEach(([hash, g], i) => {
      this.indexOf.set(g, this.symbols.length);
      this.symbols.push(g);
      for (const bit of [hash & 63, hash >>> 26]) words[4 + 2 * ((hash >>> 6) % filter) + (bit >> 5)] |= 1 << (bit & 31);
      words[4 + 2 * filter + (hash % buckets)] ||= imported + i;
      words[4 + 2 * filter + buckets + i] =
        ((hash & ~1) | Number(i + 1 === here.length || here[i + 1][0] % buckets !== hash % buckets)) >>> 0;
    });
    const table = new Buf(words.length * 4);
    for (const word of words) table.add32(word);
    return table;
  }
}

class Image {
  at = 0;
  /** By how much the areas move. */
  readonly by: int[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  readonly relocations = new Buf();
  bytes: Bytes = new Uint8Array(0);

  constructor(readonly link: Link) {}

  take(size: int, alignment: int = 8): int {
    this.at = alignUp(this.at, alignment) + size;
    return this.at - size;
  }

  place(area: int): void {
    // arm64 names a page and a place in it.
    const alignment = Math.max(this.link.alignments[area], this.link.target === Arch.X64 ? 1 : PAGE);
    const start = alignUp(this.at, alignment) + (AREAS[area] % alignment);
    this.by[area] = start - AREAS[area];
    if (this.link.top[area] !== AREAS[area]) this.at = this.link.top[area] + this.by[area];
  }

  moved(at: u32): int {
    return at + this.by[areaOf(at)];
  }

  addressOf(address: u64): int {
    const at = int(address - this.link.base);
    return at + this.by[areaNear(i64(at)) ?? ORIGIN];
  }

  get64(at: int): u64 {
    "use noinline";
    return load64(this.bytes, at);
  }

  set16(at: int, half: u16): void {
    "use noinline";
    store16(this.bytes, at, half);
  }

  set32(at: int, word: u32): void {
    "use noinline";
    store32(this.bytes, at, word);
  }

  set64(at: int, word: u64): void {
    "use noinline";
    store64(this.bytes, at, word);
  }

  relocate(at: int, kind: Relocation, symbol: u32, addend: u64): void {
    this.relocations.add64(u64(at));
    this.relocations.add32((this.link.target === Arch.X64 ? ON_X64 : ON_ARM64)[kind]);
    this.relocations.add32(symbol);
    this.relocations.add64(addend);
  }

  copyAreas(): void {
    const link = this.link;
    link.pieces.forEach((it, area) => {
      const size = Math.min(it.bytes.length, link.top[area] - it.at);
      if (size > 0) this.bytes.set(it.bytes.room.subarray(0, size), it.at + this.by[area]);
    });
    for (const [it, end] of link.large)
      this.bytes.set(it.bytes.room.subarray(0, Math.min(it.bytes.length, end - it.at)), it.at + this.by[BSS]);
    link.dependent.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    link.dependent.forEach(([tag, at], i) => {
      if (i > 0 && link.dependent[i - 1][0] === tag && link.dependent[i - 1][1] === at) return;
      const [how, by, to] = [tag & 255, this.by[tag >>> 8], this.moved(at)];
      const change = how <= Depends.Page21 ? by - this.by[areaOf(at)] : how <= Depends.Add64 ? by : 0 - by;
      if (how === Depends.Page21) store32(this.bytes, to, pagesFurther(load32(this.bytes, to), Math.trunc(change / PAGE)));
      else if (how === Depends.Distance32 || how === Depends.Add32 || how === Depends.Subtract32)
        store32(this.bytes, to, (load32(this.bytes, to) + change) >>> 0);
      else store64(this.bytes, to, wrapU64(load64(this.bytes, to) + wrapU64(i64(change))));
    });
  }
}

/** The places of the words that hold addresses in the program, with the areas to which these belong. */
function addressesIn(link: Link): [u32, u32][] {
  const all = link.astray.filter(it => it[0] !== UNUSED);
  for (const at of link.absolute)
    if (at !== UNUSED) all.push([at, areaNear(wrapI64(load64(readArray(link, at), 0) - link.base)) ?? ORIGIN]);
  all.sort((a, b) => a[0] - b[0]);
  return all.filter((it, i) => i === 0 || all[i - 1][0] !== it[0]);
}

/** See module.ts. */
export class Both {
  /** Of `addresses`, in the file */
  places: int[] = [];
  endOfName = 0;

  constructor(
    readonly name: string,
    readonly returnsNothing: boolean,
    readonly addresses: u64[],
  ) {}
}

export const NAME_OF_LISTS = "__places_of_lists";

export function elfOf(
  link: Link,
  options: Options,
  offers: Interface,
  libraries: Libraries,
  entry: u64,
  pageOfCode: int,
  both: Both | null = null,
): Bytes {
  const isProgram = entry !== 0n && both === null;
  const [isX64, loader] = [link.target === Arch.X64, libraries.places.loader + "\0"];
  const pageOfData = isX64 ? PAGE : pageOfCode;
  const isHere = (g: u32): boolean => (link.syms[aliased(link, g)].fl & G_DEFINED) !== 0 && link.syms[aliased(link, g)].addr >= link.base;
  const imports = link.imports.filter(it => it[0] !== UNUSED);
  const dynamic = new Dynamic();
  for (const it of imports) dynamic.add(it[1]);
  for (const it of link.threadLocals) link.syms[aliased(link, it[0])].fl |= G_THREAD;
  for (const it of link.threadLocals) if (!isHere(it[0])) dynamic.add(aliased(link, it[0]));
  const imported = dynamic.symbols.length;
  const named: u32[] = [];
  const kept: u32[] = [];
  const takes = link.host.keepsNames && !isProgram;
  const ofThreads = new Map<u32, int>();
  let [bytesOfThreads, alignmentOfThreads] = [0, 8];
  for (let g = 1; g < link.syms.length; g++) {
    if (!isHere(g)) continue;
    if (link.syms[g].len > 0) named.push(g);
    const isKept = link.host.keepsNames && isProgram && (link.syms[aliased(link, g)].fl & G_THREAD) === 0;
    if (options.offers && both === null && (link.syms[g].fl & G_LOCAL) === 0 && isOffered(link, g, options.hides))
      void (isKept ? kept.push(g) : dynamic.add(g));
    if ((link.syms[g].fl & G_THREAD) === 0 || link.syms[g].alias !== 0) continue;
    const alignment = Math.max(link.syms[g].align, 16);
    ofThreads.set(g, alignUp(bytesOfThreads, alignment));
    bytesOfThreads = alignUp(bytesOfThreads, alignment) + link.syms[g].size;
    alignmentOfThreads = Math.max(alignmentOfThreads, alignment);
  }
  const secret = kept.length === 0 ? null : new PrivateNames(link, kept);
  if (secret !== null) named.push(dynamic.symbols[dynamic.add(secret.symbol)]);
  const hashes = dynamic.hashTable(link, imported);
  dynamic.noteVersions(link, libraries, imported);
  const nameAt = dynamic.symbols.map(g => (g === 0 ? 0 : addName(dynamic.names, latin1(linkName(link, g)))));
  const ownName = both === null ? 0 : addName(dynamic.names, both.name);
  const addresses = addressesIn(link);
  const variableWith = (at: u32): u32 =>
    [...ofThreads.keys()].find(
      g => u64(at) + link.base >= link.syms[g].addr && u64(at) + link.base < link.syms[g].addr + u64(link.syms[g].size),
    ) ?? 0;
  const bound = [...addresses.map(it => it[0]), ...imports.map(it => it[0])];
  const twice = ofThreads.size === 0 ? 0 : bound.filter(at => variableWith(at) !== 0).length;
  const lists = [offers.constructors, offers.destructors];
  const mostRelocations = bound.length + twice + link.threadLocals.length * 2 + lists[0].length + lists[1].length + 1;
  const isBound = (area: int): boolean => bound.some(at => areaOf(at) === area);

  const image = new Image(link);
  const headers = image.take(64 + 10 * 56) + 64;
  const parts = [Buf.ofText(loader), dynamic.names, dynamic.versions, dynamic.needs];
  const [interpreter, names, versions, needs] = parts.map(it => image.take(it.length));
  let hashTable = takes ? 0 : image.take(hashes.length);
  const symbols = image.take(dynamic.symbols.length * 24);
  image.take((mostRelocations - addresses.length) * 24); // for those that tools/fix-address.ts leaves
  for (const area of [LITERALS, CONSTANTS]) if (!isBound(area)) image.place(area);
  const relocations = image.take(mostRelocations * 24);
  const code = image.take(0, pageOfCode);
  image.place(STUBS);
  image.place(CODE);
  const endOfCode = image.take(1);
  const fixed = image.take(0, pageOfCode);
  const threads = image.take(bytesOfThreads, alignmentOfThreads);
  for (const area of [LITERALS, CONSTANTS, FIXED, SLOTS]) if (area >= FIXED || isBound(area)) image.place(area);
  hashTable ||= image.take(hashes.length);
  const listed = lists.map(it => image.take(it.length * 8));
  const table = image.take((dynamic.needed.length + 24) * 16);
  const data = image.take(0, pageOfData);
  for (const area of [DATA, DATA + 1, DATA + 2]) image.place(area);
  let endOfData = image.at;
  for (const area of [WORDS, BSS]) image.place(area);
  if (link.pieces[WORDS].bytes.length > 0) endOfData = image.moved(link.pieces[WORDS].at) + link.pieces[WORDS].bytes.length;
  for (const [it, end] of link.large) endOfData = Math.max(endOfData, Math.min(it.at + it.bytes.length, end) + image.by[BSS]);
  for (const at of bound) endOfData = Math.max(endOfData, image.moved(at) + 8);
  const endOfZeros = isX64 ? image.at : image.take(0, pageOfData);

  const [all, allNames] = [Buf.filled(24, 0), Buf.ofText("\0")];
  const describe = (to: Buf, g: u32, name: u32, binding: u8): void => {
    const s = link.syms[aliased(link, g)];
    const offset = ofThreads.get(aliased(link, g));
    const kind = offset !== undefined ? 6 : (s.fl & G_FUNC) !== 0 ? 2 : 1;
    addSymbol(
      to,
      name,
      binding * 16 + kind,
      kind === 2 ? 1 : 2,
      offset ?? image.addressOf(s.addr),
      kind === 2 ? (sizes.get(s.addr) ?? 0) : s.size,
    );
  };
  const starts = [...named.map(g => link.syms[aliased(link, g)].addr), link.base + u64(link.top[CODE])].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const sizes = new Map<u64, int>();
  for (let i = 1; i < starts.length; i++) if (starts[i] !== starts[i - 1]) sizes.set(starts[i - 1], int(starts[i] - starts[i - 1]));
  for (const g of named) {
    const name = latin1(linkName(link, g));
    if (!link.host.dropsOwnNames || !name.endsWith(".aside")) describe(all, g, addName(allNames, name), 0);
  }
  const sectionNames = Buf.ofText("\0.text\0.data\0.symtab\0.strtab\0.shstrtab\0.dynsym\0.dynstr\0.dynamic\0");
  image.at = endOfData;
  const [allAt, allNamesAt, sectionNamesAt] = [all, allNames, sectionNames].map(it => image.take(it.length));
  const sections = image.take(9 * 64);

  const bytes: Bytes = new Uint8Array(image.at);
  image.bytes = bytes;
  image.copyAreas();
  const alsoForThreads = (at: u32, kind: Relocation, symbol: u32, addend: u64): void => {
    image.relocate(image.moved(at), kind, symbol, addend);
    const g = twice === 0 ? 0 : variableWith(at);
    if (g !== 0) image.relocate(threads + ofThreads.get(g)! + int(u64(at) + link.base - link.syms[g].addr), kind, symbol, addend);
  };
  for (const [at, area] of addresses)
    alsoForThreads(at, Relocation.Relative, 0, wrapU64(image.get64(image.moved(at)) - link.base + wrapU64(i64(image.by[area]))));
  lists.forEach((list, k) => list.forEach((f, i) => image.relocate(listed[k] + i * 8, Relocation.Relative, 0, u64(image.addressOf(f)))));
  const relative = image.relocations.length;
  for (const [at, g] of imports)
    alsoForThreads(at, Relocation.Address, dynamic.add(g), wrapU64(image.get64(image.moved(at)) - link.syms[g].addr));
  for (const [g, offset] of ofThreads) {
    const from = image.addressOf(link.syms[g].addr);
    bytes.copyWithin(threads + offset, from, Math.min(from + link.syms[g].size, Math.max(endOfData, from)));
  }
  for (const [g, word] of link.threadLocals) {
    const offset = ofThreads.get(aliased(link, g));
    if (options.asksForThreadLocals) {
      const symbol = offset === undefined ? dynamic.add(aliased(link, g)) : 0;
      image.relocate(image.moved(word), Relocation.ModuleOfThreadLocal, symbol, 0n);
      image.relocate(image.moved(word) + 8, Relocation.OffsetInModule, symbol, u64(offset ?? 0));
    } else if (offset === undefined) image.relocate(image.moved(word), Relocation.OffsetFromThread, dynamic.add(aliased(link, g)), 0n);
    else if (isProgram)
      image.set64(
        image.moved(word),
        wrapU64(i64(offset + (isX64 ? 0 - alignUp(bytesOfThreads, alignmentOfThreads) : alignUp(16, alignmentOfThreads)))),
      );
    else image.relocate(image.moved(word), Relocation.OffsetFromThread, 0, u64(offset));
  }
  const placeOf = (g: u32): int => image.addressOf(link.syms[aliased(link, g)].addr);
  if (secret !== null) {
    const from = placeOf(secret.symbol);
    image.set32(from, secret.spread);
    for (const [at, hash, g] of secret.rows) {
      image.set64(from + at, hash);
      image.set32(from + at + 8, (placeOf(g) - from) >>> 0);
    }
  }
  if (takes) {
    const [taker, from] = [NAME_OF_TAKER, NAME_OF_PLACES].map(it => placeOf(linkGlobal(link, Buf.ofText(it).bytes(), false)));
    [relocations + relative, relocations + image.relocations.length, symbols, names, hashTable].forEach((at, i) =>
      image.set64(from + 8 + i * 8, wrapU64(i64(at - from))),
    );
    image.relocate(from, Relocation.ResultOfCall, 0, u64(taker));
  }
  if (both !== null) {
    const from = placeOf(linkGlobal(link, Buf.ofText(NAME_OF_LISTS).bytes(), false));
    const words = [listed[0] - from, lists[0].length, listed[1] - from, lists[1].length, both.returnsNothing ? 1 : 0];
    [...words, image.addressOf(link.base) - from].forEach((word, i) => image.set64(from + i * 8, wrapU64(i64(word))));
    both.endOfName = names + ownName + both.name.length;
    both.places = both.addresses.map(it => image.addressOf(it));
  }
  const seen = Buf.filled(24, 0);
  dynamic.symbols.forEach((g, i) => {
    if (i >= imported) return describe(seen, g, nameAt[i], 1);
    if (i === 0) return;
    const [isWeak, isOfThreads] = [mayBeNull(link, g), (link.syms[g].fl & G_THREAD) !== 0];
    const isTaken = takes && !isWeak && !isOfThreads && libraries.definerOf(latin1(linkName(link, g))) === null;
    addSymbol(seen, nameAt[i], (isWeak || isTaken ? 32 : 16) + (isOfThreads ? 6 : 0), 0, 0, isTaken ? 1 : 0);
  });
  [...parts, hashes, seen, image.relocations, all, allNames, sectionNames].forEach((it, i) =>
    bytes.set(it.bytes(), [interpreter, names, versions, needs, hashTable, symbols, relocations, allAt, allNamesAt, sectionNamesAt][i]),
  );

  const entries: int[] = [];
  for (const name of dynamic.needed) entries.push(1, name);
  entries.push(
    0x6ffffef5,
    hashTable,
    5,
    names,
    6,
    symbols,
    10,
    dynamic.names.length,
    11,
    24,
    7,
    relocations,
    8,
    image.relocations.length,
    9,
    24,
  );
  entries.push(0x6ffffff9, Math.trunc(relative / 24));
  if (both === null) entries.push(25, listed[0], 27, lists[0].length * 8, 26, listed[1], 28, lists[1].length * 8);
  else entries.push(14, ownName);
  entries.push(30, isProgram ? 8 : 8 + 16 + 2, 0x6ffffffb, isProgram ? 0x8000001 : 1);
  if (entry !== 0n) entries.push(21, 0);
  if (dynamic.needs.length > 0) entries.push(0x6ffffff0, versions, 0x6ffffffe, needs, 0x6fffffff, dynamic.librariesWithVersions);
  entries.forEach((word, i) => image.set64(table + i * 8, u64(word)));

  let count = 0;
  const segment = (kind: u32, flags: u32, from: int, to: int, toInMemory: int, alignment: int): void => {
    const at = headers + 56 * count++;
    image.set32(at, kind);
    image.set32(at + 4, flags);
    [from, from, from, to - from, toInMemory - from, alignment].forEach((word, i) => image.set64(at + 8 + i * 8, u64(word)));
  };
  const alignment = link.alignments.reduce((a: int, b) => Math.max(a, b), pageOfCode);
  segment(6, 4, headers, headers + 10 * 56, headers + 10 * 56, 8);
  if (entry !== 0n) segment(3, 4, interpreter, interpreter + loader.length, interpreter + loader.length, 1);
  segment(1, 4, 0, code, code, alignment);
  segment(1, 5, code, fixed, fixed, pageOfCode);
  segment(1, 6, fixed, Math.max(endOfData, data), Math.max(endOfZeros, data), pageOfData);
  segment(2, 6, table, table + entries.length * 8 + 16, table + entries.length * 8 + 16, 8);
  segment(0x6474e551, 6, 0, 0, 0, 16);
  segment(0x6474e552, 4, fixed, data, data, 1);
  if (bytesOfThreads > 0) segment(7, 4, threads, threads + bytesOfThreads, threads + bytesOfThreads, alignmentOfThreads);

  const section = (
    index: int,
    name: string,
    kind: u32,
    flags: int,
    from: int,
    size: int,
    other: u32,
    info: u32,
    sizeOfEntry: int,
  ): void => {
    const at = sections + index * 64;
    image.set32(at, latin1(sectionNames.bytes()).indexOf(`\0${name}\0`) + 1);
    image.set32(at + 4, kind);
    [flags, flags === 0 ? 0 : from, from, size].forEach((word, i) => image.set64(at + 8 + i * 8, u64(word)));
    image.set32(at + 40, other);
    image.set32(at + 44, info);
    image.set64(at + 48, 8n);
    image.set64(at + 56, u64(sizeOfEntry));
  };
  section(1, ".text", 1, 6, code, endOfCode - code, 0, 0, 0);
  section(2, ".data", 1, 3, data, Math.max(endOfData - data, 0), 0, 0, 0);
  section(3, ".symtab", 2, 0, allAt, all.length, 4, (all.length / 24) | 0, 24);
  section(4, ".strtab", 3, 0, allNamesAt, allNames.length, 0, 0, 0);
  section(5, ".shstrtab", 3, 0, sectionNamesAt, sectionNames.length, 0, 0, 0);
  section(6, ".dynsym", 11, 2, symbols, seen.length, 7, 1, 24);
  section(7, ".dynstr", 3, 2, names, dynamic.names.length, 0, 0, 0);
  section(8, ".dynamic", 6, 3, table, entries.length * 8 + 16, 7, 0, 16);

  bytes.set(Buf.ofText("\x7fELF\x02\x01\x01").bytes());
  [3, isX64 ? 62 : 183, 1].forEach((half, i) => image.set16(16 + i * 2, half));
  [entry !== 0n ? image.addressOf(entry) : 0, headers, sections].forEach((word, i) => image.set64(24 + i * 8, u64(word)));
  [64, 56, count, 64, 9, 5].forEach((half, i) => image.set16(52 + i * 2, half));
  return bytes;
}
