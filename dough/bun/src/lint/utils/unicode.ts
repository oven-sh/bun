"use on demand";
"use among threads";
import { zeros } from "../../../rust/buf.ts";
import { bytesNear, storeWtf8 } from "../../../rust/bytes.ts";
import { fromU32 } from "../../../rust/integers.ts";
import { pinned } from "../../../rust/vec.ts";
import { latin1 } from "dough";
import { Regex } from "../regex/index.ts";
import { LazyLock } from "../../model/std/sync/lazy-lock.ts";

const COMBINING: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () => pinned(Regex.literal("/^\\p{M}$/u")));

/** ESLint's `isCombiningCharacter`. */
export function isCombiningCharacter(c: u32): boolean {
  "use inline";
  return c >= 0x300 && matchesCodePoint(COMBINING.deref(), c);
}

/** ESLint's `isEmojiModifier`. */
export function isEmojiModifier(c: u32): boolean {
  "use inline";
  switch (c) {
    case 0x1f3fb:
    case 0x1f3fc:
    case 0x1f3fd:
    case 0x1f3fe:
    case 0x1f3ff:
      return true;
    default:
      return false;
  }
}

/** ESLint's `isRegionalIndicatorSymbol`. */
export function isRegionalIndicatorSymbol(c: u32): boolean {
  "use inline";
  switch (c) {
    case 0x1f1e6:
    case 0x1f1e7:
    case 0x1f1e8:
    case 0x1f1e9:
    case 0x1f1ea:
    case 0x1f1eb:
    case 0x1f1ec:
    case 0x1f1ed:
    case 0x1f1ee:
    case 0x1f1ef:
    case 0x1f1f0:
    case 0x1f1f1:
    case 0x1f1f2:
    case 0x1f1f3:
    case 0x1f1f4:
    case 0x1f1f5:
    case 0x1f1f6:
    case 0x1f1f7:
    case 0x1f1f8:
    case 0x1f1f9:
    case 0x1f1fa:
    case 0x1f1fb:
    case 0x1f1fc:
    case 0x1f1fd:
    case 0x1f1fe:
    case 0x1f1ff:
      return true;
    default:
      return false;
  }
}

/** ESLint's `isSurrogatePair`. `lead` and `tail` are UTF-16 code units. */
export function isSurrogatePair(lead: u32, tail: u32): boolean {
  "use inline";
  return lead >= 55296 && lead <= 56319 && tail >= 56320 && tail <= 57343;
}

/** `regex.test(String.fromCodePoint(c))`, where a lone surrogate never matches. */
export function matchesCodePoint(regex: Pinned<Regex>, c: u32): boolean {
  const c2 = fromU32(c);
  if (c2 === null) return false;
  const room = zeros(4);
  const length = storeWtf8(room, c2);
  return regex.test(bytesNear(latin1(room.subarray(0, length))));
}
