"use on demand";
import { Buf, concat, indexOfChar, orderOfBytes, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, isSame, startsWith } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { both } from "../../../rust/lists.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, only, partitionPoint, pinned, sortPart } from "../../../rust/vec.ts";
import { addressOfElement, ch, letters, load32, subarray } from "dough";
import { split } from "../../bun-core/string/immutable.ts";
import type { CompiledProgram } from "../../resolver/compiled-program.ts";

function readerTake(self: Ref<Bytes>, count: usize): Bytes {
  "use inline";
  const taken = self.value.subarray(0, count);
  const rest = self.value.subarray(count);
  self.value = rest;
  return taken;
}

function readerNumber(self: Ref<Bytes>): usize {
  return load32(readerTake(self, 4), 0);
}

function readerText(self: Ref<Bytes>): Bytes {
  const size = readerNumber(self);
  return readerTake(self, size);
}

/** The paths that begin so, with their records */
function unitsFrom(it: Pinned<CompiledProgram>, start: Bytes): Lasting<[Bytes, Bytes][]> {
  if (UNITS[0] === null) {
    const turn = beginOnce(addressOfElement(UNITS, 0));
    try {
      if (UNITS[0] === null) {
        UNITS[0] = null;
        let index = it.image.subarray(64);
        for (let item = 0; item < 2; item++) {
          const ref = new Ref<Bytes>(index);
          readerText(ref);
          index = ref.value;
        }
        const ref = new Ref<Bytes>(index);
        const result = readerNumber(ref);
        index = ref.value;
        const all = pinned(new Vec<[Bytes, Bytes]>());
        all.reserve(result);
        for (let i = 0; i < result; i++) {
          const ref = new Ref<Bytes>(index);
          const refText = readerText(ref);
          index = ref.value;
          const ref2 = new Ref<Bytes>(index);
          const text2 = readerText(ref2);
          index = ref2.value;
          all.push([refText, text2]);
        }
        sortPart(all.room, 0, all.length, (x, y) => orderOfBytes(x[0], y[0]));
        UNITS[0] = all;
      }
    } finally {
      endOnce(turn);
    }
  }
  const all = UNITS[0]!;
  const rest = subarray(
    all.room,
    partitionPoint(all.room, 0, all.length, unit => orderOfBytes(unit[0], start) < 0),
    all.length,
  );
  return subarray(
    rest,
    0,
    partitionPoint(rest, 0, rest.length, unit => startsWith(unit[0], start)),
  );
}

const UNITS: Lasting<(Pinned<Vec<[Bytes, Bytes]>> | null)[]> = only<Pinned<Vec<[Bytes, Bytes]>> | null>(null);

export function holds(it: Pinned<CompiledProgram>, path: Bytes): boolean {
  "use inline";
  const all = unitsFrom(it, path);
  return all.length > 0 && isSame(all[0][0], path);
}

function lookUp(it: Pinned<CompiledProgram>, path: Bytes): Bytes | null {
  const isHeld = holds(it, path) || unitsFrom(it, concat(path, letters("?")).bytes()).length !== 0 || it.findRefusedData(path) !== null;
  if (isHeld) {
    const buffer = pinned(Buf.of(path));
    return buffer.bytes();
  }
  return null;
}

export function searchImage<U extends V, V>(it: Pinned<CompiledProgram>, search: (a: (a: Bytes) => Bytes | null) => U): V {
  "use inline";
  return search(path => lookUp(it, path));
}

export function forEachModuleStartingWith(it: Pinned<CompiledProgram>, start: Pinned<Buf>, each: (a: Bytes) => boolean): void {
  "use inline";
  unitsFrom(it, start.bytes()).every(x => {
    return each(split(x[0], letters("?")).next() ?? x[0]);
  });
}

export function mayHoldModuleAtOrBelow(it: Pinned<CompiledProgram>, pathAndSlash: Bytes): boolean | null {
  "use inline";
  const path = stripSuffix(pathAndSlash, "/");
  if (path === null) return null;
  return unitsFrom(it, pathAndSlash).length !== 0 || it.holdsRefusedDataStartingWith(pathAndSlash) || lookUp(it, path) !== null;
}

export function leavesOutside(it: Pinned<CompiledProgram>, folder: Bytes, name: Bytes): boolean {
  const folder2 = stripSuffix(folder, "/") ?? folder;
  const isHere = (unit: [Bytes, Bytes]): boolean => {
    return indexOfChar(unit[0].subarray(folder2.length + 1), ch("/")) === null;
  };
  const all = unitsFrom(it, concat(folder2, letters("/")).bytes());
  let found: boolean = false;
  for (const item of all) {
    if (!isHere(item)) continue;
    let record = item[1].subarray(12);
    for (let item = 0; item < 4; item++) {
      const ref = new Ref<Bytes>(record);
      readerText(ref);
      record = ref.value;
    }
    const ref = new Ref<Bytes>(record);
    readerTake(ref, 8);
    record = ref.value;
    const ref2 = new Ref<Bytes>(record);
    readerText(ref2);
    record = ref2.value;
    const ref3 = new Ref<Bytes>(record);
    const number2 = readerNumber(ref3);
    record = ref3.value;
    const ref4: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, number2]);
    const from = ref4.value[0];
    const end = ref4.value[1];
    let holds: boolean = false;
    for (let item = from; item < end; item++) {
      const ref = new Ref<Bytes>(record);
      const refText = readerText(ref);
      record = ref.value;
      const same = isSame(refText.subarray(1), name);
      const ref2 = new Ref<Bytes>(record);
      const text2 = readerText(ref2);
      record = ref2.value;
      if (both(same, text2.length === 0)) {
        holds = true;
        break;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}
