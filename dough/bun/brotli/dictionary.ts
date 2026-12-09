"use dough";
// RFC 7932, section 8 and appendices A and B
import { check, isInside, load, load64, simd128, store, store64, storeLatin1, withLatin1 } from "dough";
import words from "./dictionary.txt" with { type: "text" };

/** With 40 bytes behind the last */
export const WORDS: string = words;
export const INDEX_BITS: Inline<Uint8Array, 32> = new Uint8Array(32);
INDEX_BITS.set([10, 10, 11, 11, 10, 10, 10, 10, 10, 9, 9, 8, 7, 7, 8, 7, 7, 6, 6, 5, 5], 4);
export const OFFSETS: Inline<Uint32Array, 32> = new Uint32Array(32);
for (let length = 4; length < 24; length++) OFFSETS[length + 1] = OFFSETS[length] + (length << INDEX_BITS[length]);
export const TRANSFORMS = 121;
/** Enough for the longest, and for what is scribbled on behind it */
const ROOM = 64;

/** What is done to the word (a letter or a digit says how much is left out at the start or at the end), the prefix and the suffix */
const LIST =
  `=|~=| ~= | ~a|~A| ~=| the ~= |~=s | ~=| of ~A|~=| and ~b|~1|~=, | ~=|, ~A | ~=| in ~=| to ~=e | ~=|"~=|.~=|">~=|\n~3|~` +
  `=|]~=| for ~c|~2|~=| a ~=| that ~A |~=|. ~=.|~= |, ~d|~=| with ~=|'~=| from ~=| by ~e|~f|~= the |~4|~=|. The ~B|~=| on ~` +
  `=| as ~=| is ~7|~1|ing ~=|\n\t~=|:~= |. ~=|ed ~i|~g|~6|~=|(~A|, ~8|~=| at ~=|ly ~= the | of ~5|~9|~A |, ~A|"~=.|(~B| ~` +
  `A|">~=|="~= |.~=.com/|~= the | of the ~A|'~=|. This ~=|,~=.| ~A|(~A|.~=| not ~= |="~=|er ~B | ~=|al ~B |~=|='~B|"~A|. ~` +
  `= |(~=|ful ~A |. ~=|ive ~=|less ~B|'~=|est ~A |.~B|">~= |='~A|,~=|ize ~B|.~=\xc2\xa0|~= |,~A|="~B|="~=|ous ~B|, ~A|='~` +
  `A |,~B |="~B |, ~B|,~B|(~B|. ~B |.~B|='~B |. ~A |="~B |='~A |='`;

/** For each: prefix, suffix, how long they are, how much is skipped, how much is left out in all, and how many characters are put in upper case */
const transforms: Inline<Uint8Array, 4096> = new Uint8Array(4096);
let isPrepared = false;

function prepare(): void {
  isPrepared = true;
  for (const [i, it] of LIST.split("~").entries()) {
    const kind = it.charCodeAt(0);
    const [prefix, suffix] = it.slice(1).split("|");
    storeLatin1(transforms, 32 * i, prefix);
    storeLatin1(transforms, 32 * i + 8, suffix);
    const skipped = kind >= 97 ? kind - 96 : 0;
    transforms.set(
      [prefix.length, suffix.length, skipped, kind <= 57 ? kind - 48 : skipped, kind === 65 ? 1 : kind === 66 ? 24 : 0],
      32 * i + 16,
    );
  }
}

export function allTransforms(): View<Uint8Array> {
  if (!isPrepared) prepare();
  return transforms;
}

/** It says how long that is, or -1 if there is no such word. */
export function putWord(out: Uint8Array, length: int, address: int): Int<-1, 600> {
  "use cold";
  if (length < 4 || length > 24 || address < 0 || address >= TRANSFORMS << 11) return -1;
  const transform = address >> (INDEX_BITS[length] & 15),
    index = address & ((1 << (INDEX_BITS[length] & 15)) - 1);
  if (transform >= TRANSFORMS) return -1;
  if (!isPrepared) prepare();
  check(out.length >= ROOM);
  const at = 32 * transform;
  const start = transforms[at + 16] & 15;
  const left = Math.max(length - transforms[at + 19], 0);
  const from = OFFSETS[length] + length * (index & 2047) + transforms[at + 18];
  store64(out, 0, load64(transforms, at));
  withLatin1(WORDS, bytes => {
    check(isInside(from, bytes.length - 23));
    store(out, start, load(simd128(), bytes, from));
    store64(out, start + 16, load64(bytes, from + 16));
    return true;
  });
  for (let i = start, times = transforms[at + 20]; times > 0 && i < 48; times--) {
    const first = out[i];
    if (first >= 97 && first <= 122) out[i] = first - 32;
    else if (first >= 0xc0) out[i + (first < 0xe0 ? 1 : 2)] ^= first < 0xe0 ? 32 : 5;
    i += first < 0xc0 ? 1 : first < 0xe0 ? 2 : 3;
    if (i >= start + left) break;
  }
  store64(out, start + left, load64(transforms, at + 8));
  return start + left + transforms[at + 17];
}
