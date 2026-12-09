"use on demand";
import { Buf, zeros } from "../../rust/buf.ts";
import { type Bytes, bytesOf, endsWith, isSame, isText, startsWith, storeWtf8 } from "../../rust/bytes.ts";
import { isAsciiCode } from "../../rust/formatting.ts";
import { isAscii } from "../../rust/highway.ts";
import { allFrom, positionFrom } from "../../rust/lists.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, latin1, letters } from "dough";
import { trimRight } from "../bun-alloc/index.ts";
import { containsChar, immutableLastIndexOfChar, isValidUtf8, split, splitAny } from "../bun-core/string/immutable.ts";
import { type Cow, CowKind } from "../model/alloc/borrow.ts";
import { Split } from "../model/core/slice/iter.ts";
import { UTF8 } from "./format.ts";
import { CODE_PAGE_USUAL, codePageCharacter } from "../ahead.ts";

/** Whether a name with these `flags` is one for a `Decode`, even if it could be UTF-8: short ones in GBK often can. */
export function lacksEncoding(name: Bytes, flags: u16): boolean {
  "use inline";
  return !isAscii(name) && ((flags & UTF8) === 0 || !isValidUtf8(name));
}

/** No byte becomes more than so many, in either conversion. */
const GROWTH: usize = 3;

function push(out: Pinned<Buf>, character: u32): void {
  "use inline";
  const room = zeros(4);
  const length = storeWtf8(room, character);
  out.addText(latin1(room.subarray(0, length)));
}

/** `bytes` if they are UTF-8, which many writers do not flag. */
function unlessUtf8(bytes: Bytes, convert: (a: Bytes, b: Pinned<Buf>) => void): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  if (isValidUtf8(bytes)) return { kind: CowKind.Borrowed, value: bytes };
  const out = pinned(new Buf());
  out.reserveExactly(GROWTH * bytes.length);
  convert(bytes, out);
  return { kind: CowKind.Owned, value: out };
}

/** As UTF-8. What a header says about it is not needed if it is UTF-8, and not true if it is not. */
export function decode(bytes: Bytes): Cow<Bytes, Pinned<Buf>> {
  return unlessUtf8(bytes, (bytes2, out) => {
    for (const item of bytes2) push(out, codePageCharacter(CODE_PAGE_USUAL, item));
  });
}

/** Of a name with contents, which makes it likely that a backslash at the end is half of a character. */
export function lastPart(name: Bytes): Bytes {
  if (
    name.length >= 2 &&
    name[name.length - 2] >= 129 &&
    name[name.length - 2] <= 254 &&
    name[name.length - 1] === ch("\\") &&
    !isValidUtf8(name)
  )
    return name;
  const all = "/\\";
  let sum = name;
  for (let i = 0; i < 2; i++) {
    const slash = all.charCodeAt(i);
    const lastIndex = immutableLastIndexOfChar(sum, slash);
    const bytes = lastIndex !== null ? sum.subarray(lastIndex + 1) : sum;
    sum = bytes;
  }
  return sum;
}

/** Whether `fallback` can be `path` in a code page. All have ASCII, so there is no need for another name. */
export function mayStandFor(fallback: Bytes, path: Bytes): boolean {
  if (isAscii(path)) {
    const count = fallback.length;
    return (
      count === path.length &&
      allFrom(0, count, i => {
        const byte = fallback[i];
        const pathByte = path[i];
        return (byte === ch("\\") ? ch("/") : byte) === (pathByte === ch("\\") ? ch("/") : pathByte);
      })
    );
  }
  const fallback2 = trimRight(fallback, letters("/\\"));
  const path2 = trimRight(path, letters("/\\"));
  // By the byte in front of a backslash, and by whether that comes first if all characters outside of ASCII have two.
  // Windows makes one of the slashes of those that the code page does not have.
  const slashes = "\xef\xbc\x8f";
  const slashes2 = "\xe2\x88\x95";
  const slashes3 = "\xe2\x81\x84";
  const slashes4 = "\xef\xbc\xbc";
  const slashes5 = "\xe2\x88\x96";
  const slashes6 = "\xc2\xa5";
  const slashes7 = "\xe2\x82\xa9";
  const hasPartsAlike = (isHalf: (a: u8, b: boolean) => boolean, slash: string): boolean => {
    let before: u8 = 0 as u8;
    let isFirst: boolean = false;
    const others = pinned(
      new Split<u8, Bytes>(
        fallback2,
        given => {
          const isHalf2 = isHalf(before, isFirst);
          before = given;
          isFirst = !isFirst && given > 128;
          return given === ch("/") || (given === ch("\\") && !isHalf2);
        },
        false,
      ),
    );
    const iterator = splitAny(path2, letters("/\\"));
    let found: boolean = true;
    outer: for (let next: Bytes | null = iterator.next(); next !== null; next = iterator.next()) {
      const iterator2 = split(next, bytesOf(slash));
      for (let name = iterator2.iteratorNext(); name !== null; name = iterator2.iteratorNext()) {
        const fallback = others.next_2();
        if (!(fallback !== null && isAlike(fallback, name))) {
          found = false;
          break outer;
        }
      }
    }
    return found && others.next_2() === null;
  };
  const all: Lasting<((a: u8, b: boolean) => boolean)[]> = [
    (given, given2) => false,
    (before, given) => before > 128,
    (given, isFirst) => isFirst,
  ];
  return all.some(x => {
    const all2: Lasting<string[]> = ["/", slashes, slashes2, slashes3, slashes4, slashes5, slashes6, slashes7];
    return all2.some(x2 => hasPartsAlike(x, x2));
  });
}

/** The last letter in front of something else than ASCII can be a part of it. */
function isAlike(fallback: Bytes, name: Bytes): boolean {
  let count = 0;
  for (const item of name) {
    if (!isAsciiCode(item)) break;
    count++;
  }
  if (count === name.length) return isSame(fallback, name);
  let count2 = 0;
  for (let i = name.length - 1; i >= 0; i--) {
    if (!isAsciiCode(name[i])) break;
    count2++;
  }
  let holds: boolean =
    startsWith(fallback, name.subarray(0, Math.max(count - 1, 0))) &&
    endsWith(fallback, name.subarray(name.length - count2)) &&
    fallback.length !== 0;
  if (holds) {
    const iterator = split(fallback, letters("\\"));
    let found: boolean = false;
    for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
      if ((it.length === 1 && it[0] === ch(".")) || isText(it, "..")) {
        found = true;
        break;
      }
    }
    holds = !found;
  }
  return holds && containsChar(fallback, 0) === containsChar(name, 0);
}

/** Like `decode`, part by part, so that a folder has the same name whatever is in it. */
export function decodeName(name: Bytes): Cow<Bytes, Pinned<Buf>> {
  return unlessUtf8(name, (name2, out) => {
    const hasSlashes = containsChar(name2, ch("/"));
    const firstLen = (name: Bytes): usize => {
      let mayBeUtf8: boolean = true;
      const endsPart = ([len, byte]: [usize, u8]): boolean => {
        const part = name.subarray(0, len);
        const isHalf = byte === ch("\\") && hasSlashes && part.length >= 1 && part[part.length - 1] >= 129 && part[part.length - 1] <= 254;
        mayBeUtf8 = mayBeUtf8 && (!isHalf || isValidUtf8(part));
        return (byte === 47 || byte === 92) && (mayBeUtf8 || !isHalf);
      };
      return positionFrom(0, name.length, i => endsPart([i, name[i]])) ?? name.length;
    };
    let rest: Bytes | null = name2;
    const next = (): [Bytes, u8 | null] | null => {
      const it = rest;
      let bytes: [Bytes, Bytes] | null;
      if (it !== null) {
        const at = firstLen(it);
        bytes = [it.subarray(0, at), it.subarray(at)];
      } else {
        bytes = null;
      }
      if (bytes === null) return null;
      const [part, behind] = bytes;
      rest = 1 <= behind.length ? behind.subarray(1) : null;
      return [part, behind.length > 0 ? behind[0] : null];
    };
    for (let i = next(); i !== null; i = next()) {
      const [part, slash] = i;
      if (isValidUtf8(part)) {
        out.add(part);
      } else {
        for (const item of part) {
          if (item === ch("\\")) push(out, 65340);
          else push(out, codePageCharacter(CODE_PAGE_USUAL, item));
        }
      }
      if (slash !== null) out.push(slash);
    }
  });
}
