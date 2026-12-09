// Made by tools/from-rust/cc.sh.
import { bitOf, i64, int, load64, u64, wrapI64, wrapU64 } from "dough";
import { bytesOf } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { indexOfNotChar } from "../rust/buf.ts";
import { chunkByList, dedup, sortPart } from "../rust/lists.ts";
import { BSS, CODE } from "./constants.ts";
import { FOLLOWS } from "./constants-2.ts";
import { ORIGIN } from "./constants-3.ts";
import { UNUSED, VERSION } from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Interface, Link } from "./records-4.ts";
import { Role } from "./records-5.ts";
import { RELOCATABLE_MAGIC } from "./tables.ts";
import { AREAS } from "./tables-2.ts";
import { x } from "./x64-2.ts";
import { targetName } from "./target.ts";
import { addToWord, areaNear, linkName, namedCode, readArray } from "./link.ts";
import { mayBeNull } from "./link-2.ts";

export function writerWithHeader(target: Arch, role: Role, index: u32): Buf {
  const out = Buf.of(RELOCATABLE_MAGIC);
  writerWord(out, VERSION);
  writerBytes(out, bytesOf(targetName(target)));
  writerWord(out, role);
  writerWord(out, index);
  return out;
}

export function writerWord(writer: Buf, word: u32): void {
  writer.add32(word);
}

export function writerBytes(writer: Buf, bytes: Bytes): void {
  writerWord(writer, bytes.length >>> 0);
  writer.add(bytes);
}

export function writerWords(writer: Buf, words: u32[]): void {
  writerWord(writer, words.length >>> 0);
  for (const item of words) {
    writerWord(writer, item);
  }
}

/** By their first words. */
export function writerGroups(writer: Buf, pairs: Gc<[u32, u32][]>): void {
  sortPart(pairs, 0, pairs.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return (x2 < x3 ? -1 : bitOf(x2 > x3)) || (x4 < x5 ? -1 : bitOf(x4 > x5));
  });
  dedup(pairs, (x, y) => x[0] === y[0] && x[1] === y[1]);
  const all = chunkByList(pairs, (a: [u32, u32], b: [u32, u32]): boolean => a[0] === b[0]);
  writerWord(writer, all.length >>> 0);
  const all2 = chunkByList(pairs, (a: [u32, u32], b: [u32, u32]): boolean => a[0] === b[0]);
  for (const group of all2) {
    writerWord(writer, group[0][0]);
    const all3: Gc<u32[]> = [];
    for (const item of group) {
      all3.push(item[1]);
    }
    writerWords(writer, all3);
  }
}

export function writeSymbols(out: Buf, link: Link, keepsNames: boolean): void {
  const all = namedCode(link);
  const all2: Gc<[u32, u32][]> = [];
  for (const item of all) {
    if (!keepsNames) continue;
    all2.push([int((link.syms[item].addr - link.base) & 0xffffffffn), item]);
  }
  sortPart(all2, 0, all2.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return (x2 < x3 ? -1 : bitOf(x2 > x3)) || (x4 < x5 ? -1 : bitOf(x4 > x5));
  });
  writerWord(out, all2.length);
  for (let i = 0; i < all2.length; i++) {
    const x = all2[i];
    const at = x[0];
    const g = x[1];
    let found: [u32, u32] | null = null;
    for (let i2 = i; i2 < all2.length; i2++) {
      const item = all2[i2];
      if (item[0] !== at) {
        found = item;
        break;
      }
    }
    writerWord(out, at);
    writerWord(out, (found !== null ? found[0] : link.top[CODE]) - at);
    writerBytes(out, linkName(link, g));
  }
}

/** What it takes to start the program. */
export function table(link: Link, addresses: Gc<[u32, u32][]>, interface_: Interface): Buf {
  const out = new Buf();
  writerGroups(out, addresses);
  writerWord(out, link.libraries.length);
  for (const item of link.libraries) {
    writerBytes(out, item.bytes());
  }
  const imports = (): Gc<[u32, u32][]> => {
    const all: Gc<[u32, u32][]> = [];
    for (const item of link.imports) {
      if (item[0] === UNUSED) continue;
      all.push(item);
    }
    return all;
  };
  const all = imports();
  writerWord(out, all.length >>> 0);
  const all2 = imports();
  for (const item of all2) {
    const at = item[0];
    const symbol = item[1];
    writerWord(out, at);
    writerWord(out, bitOf(mayBeNull(link, symbol)));
    writerBytes(out, linkName(link, symbol));
  }
  const all3: Gc<u64[]>[] = [interface_.constructors, interface_.destructors, interface_.callbacksForThreads];
  for (const functions of all3) {
    const all4: Gc<u32[]> = [];
    for (const item of functions) {
      all4.push(int((item - link.base) & 0xffffffffn));
    }
    writerWords(out, all4);
  }
  writerWord(out, interface_.exports.length);
  for (const export_ of interface_.exports) {
    writerBytes(out, export_.name.bytes());
    writerWord(out, int((export_.address - link.base) & 0xffffffffn));
    writerWord(out, bitOf(export_.signature.isVariadic));
    writerWord(out, export_.signature.result);
    const all4: Gc<u32[]> = [];
    for (const item of export_.signature.parameters) {
      all4.push(item);
    }
    writerWords(out, all4);
  }
  return out;
}

export function relocatableWrite(link: Link, role: Role, interface_: Interface, keepsNames: boolean): Buf {
  const base = link.base;
  const addresses: Gc<[u32, u32][]> = [];
  const end = link.absolute.length;
  for (let i = 0; i < end; i++) {
    const at = link.absolute[i];
    const place: i64 = wrapI64(wrapU64(load64(readArray(link, at), 0) - base));
    if (at !== UNUSED) addresses.push([(areaNear(place) ?? ORIGIN) >>> 0, at]);
  }
  for (const item of link.astray) {
    if (item[0] === UNUSED) continue;
    addresses.push([item[1], item[0]]);
  }
  sortPart(addresses, 0, addresses.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return (x2 < x3 ? -1 : bitOf(x2 > x3)) || (x4 < x5 ? -1 : bitOf(x4 > x5));
  });
  dedup(addresses, (x, y) => x[0] === y[0] && x[1] === y[1]);
  for (const item of addresses) {
    const at = item[1];
    addToWord(link, at, wrapU64(0n - base));
  }
  const end2 = link.imports.length;
  for (let i = 0; i < end2; i++) {
    const x = link.imports[i];
    const at = x[0];
    const symbol = x[1];
    addToWord(link, at, wrapU64(0n - link.syms[symbol].addr));
  }
  for (const item of link.large) {
    const piece = item[0];
    const end3 = item[1];
    const size = Math.min(piece.bytes.length, end3 - piece.at);
    if (indexOfNotChar(piece.bytes.room.subarray(0, size), 0) === null) continue;
    const at = piece.at - AREAS[BSS];
    const area = link.pieces[BSS].bytes;
    area.resize(Math.max(area.length, at + size), 0);
    area.room.set(piece.bytes.room.subarray(0, size), at);
  }
  const out = writerWithHeader(link.target, role, FOLLOWS);
  for (let area = 0; area < 11; area++) {
    const piece = link.pieces[area];
    const size = link.top[area] - piece.at;
    let used: Bytes = piece.bytes.room.subarray(0, Math.min(piece.bytes.length, size));
    for (;;) {
      const x = used;
      if (!(x.length >= 1 && x[x.length - 1] === 0)) break;
      const rest: Bytes = x.subarray(0, x.length - 1);
      used = rest;
    }
    writerWord(out, size);
    writerWord(out, link.alignments[area]);
    writerBytes(out, used);
  }
  const old = link.dependent;
  link.dependent = [];
  writerGroups(out, old);
  writerWords(out, link.functions.slice());
  writeSymbols(out, link, keepsNames);
  writerBytes(out, table(link, addresses, interface_).bytes());
  return out;
}
