// Made by tools/from-rust/cc.sh.
import { bitOf, ch, int, latin1, u64 } from "dough";
import { isSame, isText, startsWith, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { indexOfChar, memmem, stripPrefix, stripSuffix, trimAscii, trimAsciiEnd } from "../rust/buf.ts";
import { ThrownUsize, insert, partitionPoint, searchBy, sortPart } from "../rust/lists.ts";
import { checkedAddU64, checkedAddUsize, checkedMulUsize, nextMultipleOf, parseUsize, usizeOf } from "../rust/integers.ts";
import { BYTES_OF_HEADER } from "./constants.ts";
import { Arch, Archive, ArchiveEntry, ArchiveMember } from "./records.ts";
import { UnreadableKind } from "./records-7.ts";
import { ThrownUnreadable, Version } from "./records-8.ts";
import { BYTES_28, BYTES_29 } from "./literals.ts";
import { ARCHIVE_MAGIC, HAS_CONSTRUCTORS_TABLE } from "./tables.ts";
import { objectBytesRecords, objectBytesString, objectBytesU32, objectBytesU64, upToZero, versionOf } from "./object.ts";
import { hash } from "./link.ts";

export function archiveNumber(text: Bytes): usize | null {
  return parseUsize(latin1(trimAscii(text)), 10);
}

export function archiveMemberAt(bytes: Bytes, at: usize): ArchiveMember | null {
  if (!(at <= bytes.length)) return null;
  if (!(bytes.length - at >= 60)) return null;
  const header: Bytes = bytes.subarray(at, at + 60);
  const start = at + BYTES_OF_HEADER;
  const x: usize | null = archiveNumber(header.subarray(48, 58));
  if (x === null) return null;
  const x2: usize | null = checkedAddUsize(start, x);
  if (x2 === null) return null;
  const pair: [usize, usize] = [start, x2];
  const from = pair[0];
  const to = pair[1];
  if (!(from <= to && to <= bytes.length)) return null;
  const name: Bytes = trimAsciiEnd(header.subarray(0, 16));
  const all = bytes.subarray(from, to);
  const all2 = all;
  const len: Bytes | null = stripPrefix(name, "#1/");
  if (len === null) return new ArchiveMember(name, [start, x2]);
  const x3: usize | null = archiveNumber(len);
  if (x3 === null) return null;
  if (!(x3 <= all2.length)) return null;
  return new ArchiveMember(upToZero(all2.subarray(0, x3)), [start + x3, x2]);
}

/** The number of symbols, their members, their names. `width` bytes make a number. */
export function readIndexOfSystemV(bytes: Bytes, within: [usize, usize], width: usize): Gc<ArchiveEntry[]> | null {
  const number = (at: usize): usize | null => {
    const to = within[1];
    if (!(at <= to)) return null;
    if (!(width <= to - at)) return null;
    const to2 = at + width;
    let sum: usize = 0;
    for (let i = at; i < to2; i++) {
      sum = int(u64(sum * 0x100) | u64(bytes[i]));
    }
    return sum;
  };
  const x: usize | null = number(within[0]);
  if (x === null) return null;
  const x2: usize | null = checkedAddUsize(x, 1);
  if (x2 === null) return null;
  const x3: usize | null = checkedMulUsize(x2, width);
  if (x3 === null) return null;
  let name: usize = x3;
  const x4: usize | null = checkedAddUsize(name, within[0]);
  if (x4 === null) return null;
  name = x4;
  const end = x + 1;
  const all: Gc<ArchiveEntry[]> = [];
  let found: boolean = true;
  for (let i = 1; i < end; i++) {
    const f = (i2: usize): ArchiveEntry | null => {
      const to = within[1];
      if (!(name <= to)) return null;
      const text: Bytes = upToZero(bytes.subarray(name, to));
      const start = name;
      name += text.length + 1;
      const x6 = hash(text);
      const to2 = start + text.length;
      const x5: usize | null = number(within[0] + i2 * width);
      if (x5 === null) return null;
      return new ArchiveEntry(x6, [start, to2], x5);
    };
    const x5: ArchiveEntry | null = f(i);
    if (x5 !== null) all.push(x5);
    if (x5 === null) {
      found = false;
      break;
    }
  }
  return found ? all : null;
}

/** The size of the pairs of name and member, the pairs, the size of the names, the names. */
export function readIndexOfBsd(bytes: Bytes, within: [usize, usize], width: u64): Gc<ArchiveEntry[]> | null {
  const table: Bytes = bytes.subarray(within[0], within[1]);
  const number = (from: Bytes, at: u64): u64 | null => {
    if (width === 4n) {
      const x: u32 | null = objectBytesU32(from, at);
      return x !== null ? u64(x) : null;
    }
    return objectBytesU64(from, at);
  };
  const x: u64 | null = number(table, 0n);
  if (x === null) return null;
  const x2: u64 | null = checkedAddU64(x, 2n * width);
  if (x2 === null) return null;
  const x3: Gc<Bytes[]> | null = objectBytesRecords(table, width, x / (2n * width), 2n * width);
  if (x3 === null) return null;
  const all: Gc<ArchiveEntry[]> = [];
  let found: boolean = true;
  for (const item of x3) {
    const f = (pair: Bytes): ArchiveEntry | null => {
      const x4: u64 | null = number(pair, 0n);
      if (x4 === null) return null;
      const x5: u64 | null = checkedAddU64(x2, x4);
      if (x5 === null) return null;
      const x6: Bytes | null = objectBytesString(table, x5);
      if (x6 === null) return null;
      const skipped = bitOf(startsWithText(x6, "_"));
      const start = within[0] + usizeOf(x5);
      const x8 = hash(x6.subarray(skipped));
      const from = start + skipped;
      const to = start + x6.length;
      const x7: u64 | null = number(pair, width);
      if (x7 === null) return null;
      return new ArchiveEntry(x8, [from, to], usizeOf(x7));
    };
    const x4: ArchiveEntry | null = f(item);
    if (x4 !== null) all.push(x4);
    if (x4 === null) {
      found = false;
      break;
    }
  }
  return found ? all : null;
}

export function archiveOpen(path: Bytes, bytes: Buf, target: Arch): Archive {
  if (!startsWith(bytes.bytes(), ARCHIVE_MAGIC)) {
    throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
  }
  const at = ARCHIVE_MAGIC.length;
  let index: Gc<ArchiveEntry[]> | null = null;
  let longNames: [usize, usize] = [0, 0];
  let at6: usize = at;
  while (at6 < bytes.length) {
    const x: ArchiveMember | null = archiveMemberAt(bytes.bytes(), at6);
    if (x === null) {
      throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
    }
    const name: Bytes = x.name;
    let contents: [usize, usize] = x.contents;
    at6 = nextMultipleOf(contents[1], 2);
    if (name.length === 1 && name[0] === ch("/") && index !== null) continue;
    let found: Gc<ArchiveEntry[]> | null;
    if (name.length === 1 && name[0] === ch("/")) {
      found = readIndexOfSystemV(bytes.bytes(), contents, 4);
    } else if (isText(name, "/SYM64/")) {
      found = readIndexOfSystemV(bytes.bytes(), contents, 8);
    } else if (isText(name, "__.SYMDEF") || isText(name, "__.SYMDEF SORTED")) {
      found = readIndexOfBsd(bytes.bytes(), contents, 4n);
    } else if (isText(name, "__.SYMDEF_64") || isText(name, "__.SYMDEF_64 SORTED")) {
      found = readIndexOfBsd(bytes.bytes(), contents, 8n);
    } else {
      if (isText(name, "//")) {
        longNames = contents;
        continue;
      }
      if (name.length >= 2 && name[0] === ch("/") && name[1] === ch("<")) continue;
      if (index !== null) break;
      throw new ThrownUnreadable({ kind: UnreadableKind.Unsupported, value: "no index of symbols" });
    }
    if (found === null) {
      throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
    }
    index = found;
  }
  const x: Gc<ArchiveEntry[]> | null = index;
  const index2: Gc<ArchiveEntry[]> = x !== null ? x : [];
  for (const it of index2) {
    if (false) continue;
    const x2: [Bytes, Version] = versionOf(bytes.room.subarray(it.name[0], it.name[1]));
    if (x2[1] === Version.Default) {
      const plain: Bytes = x2[0];
      it.hash = hash(plain);
      it.name = [it.name[0], it.name[0] + plain.length];
    }
  }
  sortPart(index2, 0, index2.length, (x2, y) => (x2.hash < y.hash ? -1 : bitOf(x2.hash > y.hash)));
  return new Archive(Buf.of(path), bytes, longNames, index2, []);
}

export function archiveHasConstructors(archive: Archive): boolean {
  return HAS_CONSTRUCTORS_TABLE.some(x => archiveMentions(archive, x));
}

export function archiveMentions(archive: Archive, name: Bytes): boolean {
  return memmem(archive.bytes.bytes(), name) !== null;
}

export function archiveDescribe(archive: Archive, name: Bytes): Buf {
  const x: Bytes | null = stripPrefix(name, "/");
  const x2: usize | null = x !== null ? archiveNumber(x) : null;
  let x3: Bytes | null;
  if (x2 !== null) {
    const f = (at: usize): Bytes | null => {
      const from = archive.longNames[0];
      const to = archive.longNames[1];
      if (!(at <= to - from)) return null;
      const rest: Bytes = upToZero(archive.bytes.room.subarray(from + at, to));
      return rest.subarray(0, indexOfChar(rest, 10) ?? rest.length);
    };
    x3 = f(x2);
  } else {
    x3 = null;
  }
  const name2: Bytes = x3 ?? name;
  const name3: Bytes = stripSuffix(name2, "/") ?? name2;
  return concat(archive.path.bytes(), BYTES_28, name3, BYTES_29);
}

/** The path of the archive and, unless it is damaged, what to call the member and its contents. */
export function archiveTakeMemberWith(archive: Archive, symbol: Bytes): [Bytes, [Buf, Bytes] | null] | null {
  const hash2 = hash(symbol);
  const first = partitionPoint(archive.index, 0, archive.index.length, (it: ArchiveEntry): boolean => it.hash < hash2);
  let found: ArchiveEntry | null = null;
  for (let i = first; i < archive.index.length; i++) {
    const item = archive.index[i];
    if (item.hash !== hash2) break;
    if (isSame(archive.bytes.room.subarray(item.name[0], item.name[1]), symbol)) {
      found = item;
      break;
    }
  }
  if (found === null) return null;
  const at = found.member;
  const result = searchBy(archive.taken, x => x - at);
  if (!(result instanceof ThrownUsize)) return null;
  const place = result.error;
  insert(archive.taken, place, at);
  const member: ArchiveMember | null = archiveMemberAt(archive.bytes.bytes(), at);
  const member2: [Buf, Bytes] | null =
    member !== null ? [archiveDescribe(archive, member.name), archive.bytes.room.subarray(member.contents[0], member.contents[1])] : null;
  return [archive.path.bytes(), member2];
}
