// Made by tools/from-rust/cc.sh.
import { bitOf, i64, int, load32, u64, wrapI64, wrapU64 } from "dough";
import { append } from "../rust/core.ts";
import { NOTHING, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { bytesOf64, orderOfBytes } from "../rust/buf.ts";
import { ThrownUsize, allFrom, dedup, insert, orderOfLists, partitionPoint, searchBy, sortPart } from "../rust/lists.ts";
import { saturatingAddU64, usizeOf } from "../rust/integers.ts";
import { G_DEFINED, G_FUNC, G_IMPORT, G_YIELDS } from "./constants-2.ts";
import { SLOTS } from "./constants-3.ts";
import { Arch } from "./records.ts";
import { Contents } from "./records-2.ts";
import { Link, ObjectFile } from "./records-4.ts";
import { ObjectPlaceKind, ObjectSection, Pending, Relocation, RelocationKind, ResolvedKind } from "./records-5.ts";
import type { Resolved } from "./records-5.ts";
import { UnreadableKind } from "./records-7.ts";
import { ThrownUnreadable } from "./records-8.ts";
import { BYTES___DEREGISTER__FRAME, BYTES___REGISTER__FRAME } from "./literals-2.ts";
import { defineAt, linkResolve, placeSection, unsupportedThreadLocal } from "./object.ts";
import { relocationKindBytes } from "./object-relocation.ts";
import { x64WriteJumpWithArgument } from "./x64.ts";
import { x } from "./x64-2.ts";
import { arm64WriteJumpWithArgument } from "./arm64.ts";
import { areaNear, linkGlobal, linkWrite, local, readArray4, symbolAt } from "./link.ts";
import { alias, aliased, bump, defines, linkPointer, linkSlot, want } from "./link-2.ts";

/** Unless something else defines it. */
export function defineAs(link: Link, g: u32, what: Resolved, isCode: boolean): void {
  {
    if (defines(link, g) || (link.syms[g].fl & G_IMPORT) !== 0) return;
    switch (what.kind) {
      case ResolvedKind.At: {
        if (what.first === 0) {
          const at = what.second;
          defineAt(link, g, int(at & 0xffffffffn), isCode);
          link.syms[g].fl = (link.syms[g].fl | G_YIELDS) >>> 0;
          return;
        }
        if (what.second === 0n) {
          const to = what.first;
          alias(link, g, to);
          return;
        }
        let to: u32 = what.first;
        const offset = what.second;
        let found: [u32, u32] | null = null;
        for (const item of link.objects.defaults) {
          if (item[0] === to) {
            found = item;
            break;
          }
        }
        if (found !== null) {
          const other = found[1];
          to = other;
        }
        to = aliased(link, to);
        if ((link.syms[to].fl & (G_DEFINED | G_FUNC)) === G_DEFINED) {
          const at: u64 = wrapU64(link.syms[to].addr - link.base + wrapU64(offset));
          defineAt(link, g, int(at & 0xffffffffn), false);
          link.syms[to].hasNeighbours = true;
          return;
        }
        return;
      }
      case ResolvedKind.Number: {
        const number = what.value;
        const s = link.syms[g];
        s.addr = number;
        s.fl = (s.fl | G_IMPORT) >>> 0;
        s.isNumber = true;
        return;
      }
    }
    return;
  }
}

/** The first section may have its place. */
export function placeObject(link: Link, object: ObjectFile, first: u32 | null): void {
  const knownGroups = link.objects.groups.length;
  const firstStart = link.objects.startsOfCode.length;
  const places: Gc<(u32 | null)[]> = [];
  for (const section of object.sections) {
    const isKnown = (all: Buf[], it: Bytes): boolean =>
      !(searchBy(all, (known: Buf): int => orderOfBytes(known.bytes(), it)) instanceof ThrownUsize);
    const x2 = section.contents;
    let holds = !(x2 === Contents.Ignored || x2 === Contents.ForEachThread);
    if (holds) {
      const x: Bytes | null = section.group;
      holds = x === null || !isKnown(link.objects.groups.slice(0, knownGroups), x);
    }
    const isKept = holds;
    if (isKept) {
      const group = section.group;
      if (group !== null) link.objects.groups.push(Buf.of(group));
    }
    const old = first;
    first = null;
    const place: u32 | null = old === null ? (isKept ? placeSection(link, section) : null) : old;
    if (section.contents === Contents.Code) {
      if (place !== null) link.objects.startsOfCode.push(place);
    }
    places.push(place);
  }
  if (knownGroups !== link.objects.groups.length)
    sortPart(link.objects.groups, 0, link.objects.groups.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
  if (link.error !== null) return;
  const resolved: Gc<Resolved[]> = [];
  for (const it of object.symbols) {
    resolved.push(linkResolve(link, object, places, resolved, it));
  }
  for (const item of object.knownAs) {
    const symbol = item[0];
    const g = item[1];
    const x = object.symbols[symbol].place;
    let isCode: boolean;
    done: {
      if (x.kind === ObjectPlaceKind.In) {
        const section = x.section;
        if (object.sections[section].contents === Contents.Code) {
          isCode = true;
          break done;
        }
      }
      isCode = false;
    }
    defineAs(link, g, resolved[symbol], isCode);
  }
  const starts = link.objects.startsOfCode;
  sortPart(starts, firstStart, starts.length, (x, y) => (x < y ? -1 : bitOf(x > y)));
  const from = Math.max(firstStart - 1, 0);
  if (!allFrom(from + 1, starts.length, i => starts[i - 1] <= starts[i]))
    sortPart(starts, 0, starts.length, (x, y) => (x < y ? -1 : bitOf(x > y)));
  for (const item of object.alternates) {
    const name = item[0];
    const to = item[1];
    const pair = linkGlobal(link, name, false);
    const pair2 = linkGlobal(link, to, false);
    link.objects.alternates.push([pair, pair2]);
  }
  const kept2 = (): Gc<[ObjectSection, u32][]> => {
    const count = Math.min(object.sections.length, places.length);
    const all: Gc<[ObjectSection, u32][]> = [];
    for (let i = 0; i < count; i++) {
      const f = (given: [ObjectSection, u32 | null]): [ObjectSection, u32] | null => {
        const section = given[0];
        const place = given[1];
        if (place === null) return null;
        return [section, place];
      };
      const item: [ObjectSection, u32] | null = f([object.sections[i], places[i]]);
      if (item === null) continue;
      all.push(item);
    }
    return all;
  };
  const all = (): Gc<Pending[]> => {
    const all = kept2();
    const all2: Gc<Pending[]> = [];
    for (const part of all) {
      const all3 = part[0].relocations;
      for (const item of all3) {
        all2.push(item);
      }
    }
    return all2;
  };
  const all2 = all();
  const all3: Gc<usize[]> = [];
  for (const item of all2) {
    if (!item.isIndirect) continue;
    all3.push(item.symbol);
  }
  sortPart(all3, 0, all3.length, (x, y) => (x < y ? -1 : bitOf(x > y)));
  dedup(all3, (x, y) => x === y);
  const all4 = all();
  const startsAPage = all4.some(x => x.kind === RelocationKind.OffsetInTable);
  const align: u64 = startsAPage ? 0x1000n : 8n;
  const table = bump(link, SLOTS, u64(all3.length) * 8n, align);
  for (let i = 0; i < all3.length; i++) {
    const symbol = all3[i];
    const word = table + (i >>> 0) * 8;
    if (!(symbol < resolved.length)) {
      throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
    }
    const x = resolved[symbol];
    switch (x.kind) {
      case ResolvedKind.At: {
        const g = x.first;
        const addend = x.second;
        pointerForObject(link, word, g, addend);
        break;
      }
      case ResolvedKind.Number: {
        const number = x.value;
        linkWrite(link, word, bytesOf64(number));
        break;
      }
      case ResolvedKind.Dropped: {
        break;
      }
      case ResolvedKind.ForEachThread: {
        unsupportedThreadLocal();
        return;
      }
    }
  }
  const all5 = kept2();
  for (const item of all5) {
    const section = item[0];
    const start = item[1];
    for (const it of section.relocations) {
      if (saturatingAddU64(it.offset, relocationKindBytes(it.kind)) > section.size) {
        throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
      }
      const at = start + int(it.offset & 0xffffffffn);
      let kind: RelocationKind = it.kind;
      const at6 = it.symbol;
      if (!(at6 < resolved.length)) {
        throw new ThrownUnreadable({ kind: UnreadableKind.Damaged });
      }
      let to: Resolved = resolved[at6];
      if (it.isIndirect) {
        const index: i64 = i64(partitionPoint(all3, 0, all3.length, (given: usize): boolean => given < it.symbol));
        const from2 = kind === RelocationKind.OffsetInTable ? 0 : table;
        to = { kind: ResolvedKind.At, first: 0, second: i64(from2) + index * 8n };
      } else if (isText(object.symbols[it.symbol].name, "_GLOBAL_OFFSET_TABLE_")) {
        to = { kind: ResolvedKind.At, first: 0, second: i64(table) };
      }
      if (kind === RelocationKind.Distance32 && section.contents === Contents.Code) kind = RelocationKind.Operand32;
      const x = to;
      if (x.kind === ResolvedKind.At && x.first === 0) {
        const place = x.second;
        if (!(areaNear(place) === areaNear(wrapI64(place + it.addend)))) {
          to = { kind: ResolvedKind.At, first: symbolAt(link, int(place & 0xffffffffn)), second: 0n };
        }
      }
      const x2 = to;
      switch (x2.kind) {
        case ResolvedKind.At: {
          const g = x2.first;
          const more = x2.second;
          if (kind === RelocationKind.Address64) {
            pointerForObject(link, at, g, wrapI64(it.addend + more));
            break;
          }
          const symbol = x2.first;
          const more2 = x2.second;
          want(link, symbol);
          link.objects.relocations.push(new Relocation(at, kind, symbol, wrapI64(it.addend + more2)));
          break;
        }
        case ResolvedKind.Number: {
          const number = x2.value;
          if (kind === RelocationKind.Address32 || kind === RelocationKind.Address64) {
            const bytes: Bytes = bytesOf64(wrapU64(number + wrapU64(it.addend)));
            linkWrite(link, at, bytes.subarray(0, usizeOf(relocationKindBytes(kind))));
            break;
          }
          throw new ThrownUnreadable({ kind: UnreadableKind.Unsupported, value: "absolute symbols" });
        }
        case ResolvedKind.Dropped: {
          break;
        }
        case ResolvedKind.ForEachThread: {
          unsupportedThreadLocal();
          return;
        }
      }
    }
  }
}

/** Another object may yet take the place of a definition. */
export function pointerForObject(link: Link, at: u32, g: u32, addend: i64): void {
  if (g === 0) {
    linkPointer(link, at, g, addend);
    return;
  }
  linkWrite(link, at, bytesOf64(wrapU64(addend)));
  link.pending.push([at, g]);
  want(link, g);
}

/** Adds constructors and destructors that tell the library that unwinds the stack. */
export function registerFramesOfObjects(link: Link): void {
  if (!link.objects.handlesExceptions || link.objects.frames.length === 0) return;
  const all: Bytes[] = [BYTES___REGISTER__FRAME, BYTES___DEREGISTER__FRAME];
  for (let i = 0; i < 2; i++) {
    const name = all[i];
    const function_ = linkGlobal(link, name, true);
    const slot = linkSlot(link, function_);
    const end = link.objects.frames.length;
    for (let j = 0; j < end; j++) {
      const frames = link.objects.frames[j];
      const x = link.target;
      const at = x === Arch.X64 ? x64WriteJumpWithArgument(link, frames, slot) : arm64WriteJumpWithArgument(link, frames, slot);
      const g = local(link, NOTHING, true);
      defineAt(link, g, at, true);
      const list = [link.ctors, link.dtors][i];
      insert(list, 0, [0, g]);
    }
  }
}

/** Once all has been relocated. */
export function describeFunctionsOfObjects(link: Link): void {
  if (link.objects.functions.length === 0) return;
  const old = link.objects.functions;
  link.objects.functions = [];
  for (const item of old) {
    const at = item[0];
    const size = item[1];
    const end = at + (0 + Math.trunc(size / 4)) * 4;
    for (let word = at; word < end; word += 4) {
      const word2 = load32(readArray4(link, word), 0);
      link.functions.push(word2);
    }
  }
  const wordsOfEach = link.target === Arch.X64 ? 3 : 2;
  const count = Math.trunc(link.functions.length / wordsOfEach);
  const all: Gc<Gc<u32[]>[]> = [];
  for (let i = 0; i < count; i++) {
    all.push(link.functions.slice(i * wordsOfEach, i * wordsOfEach + wordsOfEach));
  }
  sortPart(all, 0, all.length, (x, y) => orderOfLists(x, y));
  const all2: Gc<u32[]> = [];
  for (const item of all) {
    append(all2, item);
  }
  link.functions = all2;
}
