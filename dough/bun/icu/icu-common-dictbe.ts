// Made by tools/from-rust/bun.sh.
import { bitOf, load32, subarray } from "dough";
import { Ref, USIZE_MAX, wrappingSub } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import { Vec, pinned, reversePart } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { LOOKAHEAD, MAX_KATAKANA_GROUP_LENGTH, MAX_SNLP } from "./constants.ts";
import { MAX_WORD_SIZE, PREFIX_COMBINE_THRESHOLD, ROOT_COMBINE_THRESHOLD, THAI_MAIYAMOK, THAI_PAIYANNOI } from "./constants-2.ts";
import { UPROPS_LB_MASK, UPROPS_LB_SHIFT, U_GC_M_MASK, U_LB_COMPLEX_CONTEXT, U_MEMORY_ALLOCATION_ERROR } from "./constants-3.ts";
import { BestSplit } from "./records.ts";
import { CjkBreakEngine, CodePoints } from "./records-2.ts";
import { DictbeCursor } from "./records-3.ts";
import type { DictionaryMatcher } from "./records-3.ts";
import { Normalizer2, Normalizer2Impl, Opened } from "./records-7.ts";
import { PossibleWord, ReorderingBuffer } from "./records-8.ts";
import { UNormalization2Mode, UResOpenType } from "./records-10.ts";
import { ThrownUErrorCode, WordBreakEngine, WordScript } from "./records-11.ts";
import { BYTES_EXTENSIONS, BYTES_JA } from "./literals.ts";
import { BYTES_NFKC } from "./literals-2.ts";
import { U_ICUDATA_BRKITR } from "./tables-3.ts";
import { NFKC, POSSIBLE_WORD_EMPTY, PROPS_TRIE, PROPS_VECTORS, PROPS_VECTORS_TRIE } from "./tables-6.ts";
import { ToFirstOfLoaded, ToSecondOfLoaded } from "./behind.ts";
import { codePointsNext, getSupplementary, utf16Get } from "./icu-common-utf16.ts";
import { uresGetNextString } from "./icu-common-uresimp.ts";
import { normalizer2ImplLoad } from "./model-bun-icu-common.ts";
import { normalizer2ImplWithBuffer_UnitVecU16Fn } from "./icu-common-normalizer2impl.ts";
import { normalizer2ImplDecompose, normalizer2ImplHasCompBoundaryBeforeCp } from "./icu-common-normalizer2impl-2.ts";
import { normalizer2ImplCompose } from "./icu-common-normalizer2impl-3.ts";
import { onceBoxGetOrInitCachingErr_Normalizer2ImplFn, onceBoxInitialize_Normalizer2s2Fn } from "./icu-common-umutex.ts";
import { dictionaryMatcherMatches_Fn } from "./icu-common-dictionarydata.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKey } from "./icu-common-uresbund-3.ts";
import { normalizer2IsNormalized } from "./icu-common-normalizer2.ts";
import { ucharGet16, uscriptGetScript } from "./icu-common-uchar.ts";

/** Returns `current()` and moves past it. */
export function dictbeCursorNext(dictbeCursor: Pinned<DictbeCursor>): u32 {
  let index: usize = usizeOfInt(dictbeCursor.index);
  const at = index;
  let c: u32 = at < dictbeCursor.text.length ? dictbeCursor.text[at] : 0;
  index++;
  if ((c & 0xfffffc00) >>> 0 === 55296) {
    const at6 = index;
    if (at6 < dictbeCursor.text.length) {
      const c2 = dictbeCursor.text[at6];
      if ((c2 & 0xfffffc00) >>> 0 === 56320) {
        index++;
        c = getSupplementary(c, c2);
      }
    }
  }
  const c2 = c;
  dictbeCursor.index = index | 0;
  return c2;
}

/** Tests for `[[:Thai:]&[:LineBreak=SA:]]`, or the corresponding set of another script. */
export function wordScriptHandles(wordScript: WordScript, c: u32): boolean {
  let holds: boolean = uscriptGetScript(c) === wordScript.script;
  if (holds) {
    const to = Math.trunc(PROPS_VECTORS.length / 4);
    const at = ucharGet16(PROPS_VECTORS_TRIE, c) + 2;
    let x: u32;
    if (at < to) {
      const bytes = cut(PROPS_VECTORS, at * 4, at * 4 + 4);
      x = load32(bytes, 0);
    } else {
      x = 0;
    }
    holds = (x & UPROPS_LB_MASK) >> UPROPS_LB_SHIFT === U_LB_COMPLEX_CONTEXT;
  }
  return holds;
}

/** Returns whether the candidate is below the threshold. */
export function possibleWordMoveAfter(possibleWord: Pinned<PossibleWord>, candidate: usize, text: Pinned<DictbeCursor>): boolean {
  let x: [i32, boolean];
  if (candidate < 20) {
    const value = possibleWord.lengths[candidate];
    x = value;
  } else {
    x = [0, false];
  }
  const length = x[0];
  const isShort = x[1];
  text.index = (possibleWord.offset + length) | 0;
  return isShort;
}

/** Selects the longest candidate, moves `text` after it and returns the number of candidates. */
export function possibleWordCandidates(
  possibleWord: Pinned<PossibleWord>,
  text: Pinned<DictbeCursor>,
  dictionary: DictionaryMatcher,
  rangeEnd: i32,
): usize {
  const start = text.index;
  if (start !== possibleWord.offset) {
    possibleWord.offset = start;
    possibleWord.count = 0;
    const from = usizeOfInt(start);
    const to = usizeOfInt(rangeEnd);
    let x: Lasting<u16[]>;
    if (from <= to && to <= text.text.length) {
      const value: Lasting<u16[]> = subarray(text.text, from, to);
      x = value;
    } else {
      x = [];
    }
    const rest: Lasting<u16[]> = x;
    possibleWord.prefix = dictionaryMatcherMatches_Fn(dictionary, rest, USIZE_MAX, (length: usize, cpLength: usize, given: i32): void => {
      const at = possibleWord.count;
      if (at < 20) {
        possibleWord.lengths[at] = [length | 0, cpLength < ROOT_COMBINE_THRESHOLD];
        possibleWord.count++;
        return;
      }
    });
  }
  possibleWord.current = Math.max(possibleWord.count - 1, 0);
  possibleWord.mark = possibleWord.current;
  if (possibleWord.count > 0) possibleWordMoveAfter(possibleWord, possibleWord.current, text);
  return possibleWord.count;
}

export function possibleWordBackUp(possibleWord: Pinned<PossibleWord>, text: Pinned<DictbeCursor>): boolean {
  "use inline";
  const hasPrevious = possibleWord.current > 0;
  if (hasPrevious) {
    possibleWord.current--;
    possibleWordMoveAfter(possibleWord, possibleWord.current, text);
  }
  return hasPrevious;
}

/** Marks the candidate for word `number` that is followed by the most dictionary words, up to two. */
export function wordBreakEngineMarkBestCandidate(
  wordBreakEngine: Pinned<WordBreakEngine>,
  words: Ref<[Pinned<PossibleWord>, Pinned<PossibleWord>, Pinned<PossibleWord>]>,
  number: usize,
  text: Pinned<DictbeCursor>,
  rangeEnd: i32,
): void {
  if (text.index >= rangeEnd) return;
  for (;;) {
    const x = words.value;
    const a = x[0];
    const b = x[1];
    const c = x[2];
    const x3 = (number + 1) % LOOKAHEAD;
    if (possibleWordCandidates(x3 === 0 ? a : x3 === 1 ? b : c, text, wordBreakEngine.dictionary, rangeEnd) > 0) {
      const x2 = words.value;
      const a2 = x2[0];
      const b2 = x2[1];
      const c2 = x2[2];
      const x5 = number % LOOKAHEAD;
      (x5 === 0 ? a2 : x5 === 1 ? b2 : c2).mark = (x5 === 0 ? a2 : x5 === 1 ? b2 : c2).current;
      if (text.index >= rangeEnd) return;
      for (;;) {
        const x4 = words.value;
        const a3 = x4[0];
        const b3 = x4[1];
        const c3 = x4[2];
        const x7 = (number + 2) % LOOKAHEAD;
        if (possibleWordCandidates(x7 === 0 ? a3 : x7 === 1 ? b3 : c3, text, wordBreakEngine.dictionary, rangeEnd) > 0) return;
        const x6 = words.value;
        const a4 = x6[0];
        const b4 = x6[1];
        const c4 = x6[2];
        const x9 = (number + 1) % LOOKAHEAD;
        if (!possibleWordBackUp(x9 === 0 ? a4 : x9 === 1 ? b4 : c4, text)) break;
      }
    }
    const x2 = words.value;
    const a2 = x2[0];
    const b2 = x2[1];
    const c2 = x2[2];
    const x5 = number % LOOKAHEAD;
    if (!possibleWordBackUp(x5 === 0 ? a2 : x5 === 1 ? b2 : c2, text)) return;
  }
}

/** Moves `text` by one character or more, to a plausible word boundary. */
export function wordBreakEngineResynchronize(
  wordBreakEngine: Pinned<WordBreakEngine>,
  next: Pinned<PossibleWord>,
  text: Pinned<DictbeCursor>,
  rangeEnd: i32,
): void {
  for (;;) {
    const before = dictbeCursorNext(text);
    const index = text.index;
    if (index >= rangeEnd) return;
    if (
      wordBreakEngine.script.beginsWord(utf16Get(text.text, usizeOfInt(text.index))) &&
      wordBreakEngine.script.endsWord(before) &&
      possibleWordCandidates(next, text, wordBreakEngine.dictionary, rangeEnd) > 0
    ) {
      text.index = index;
      return;
    }
  }
}

/** Moves `text` past the suffix characters that extend the Thai word before it. */
export function wordBreakEngineSkipSuffixes(
  wordBreakEngine: Pinned<WordBreakEngine>,
  next: Pinned<PossibleWord>,
  text: Pinned<DictbeCursor>,
  rangeEnd: i32,
): void {
  const wordEnd = text.index;
  if (possibleWordCandidates(next, text, wordBreakEngine.dictionary, rangeEnd) > 0) {
    text.index = wordEnd;
    return;
  }
  let holds: boolean = utf16Get(text.text, usizeOfInt(text.index)) === THAI_PAIYANNOI;
  if (holds) {
    let at: usize = usizeOfInt(text.index);
    at = Math.max(at - 1, 0);
    const at6 = at;
    let c: u32 = at6 < text.text.length ? text.text[at6] : 0;
    if ((c & 0xfffffc00) >>> 0 === 56320) {
      const at7 = wrappingSub(at, 1);
      if (at7 < text.text.length) {
        const c2 = text.text[at7];
        if ((c2 & 0xfffffc00) >>> 0 === 55296) {
          at--;
          c = getSupplementary(c2, c);
        }
      }
    }
    holds = !(c === THAI_PAIYANNOI || c === THAI_MAIYAMOK);
  }
  if (holds) dictbeCursorNext(text);
  let holds2: boolean = utf16Get(text.text, usizeOfInt(text.index)) === THAI_MAIYAMOK;
  if (holds2) {
    let at: usize = usizeOfInt(text.index);
    at = Math.max(at - 1, 0);
    const at6 = at;
    let c: u32 = at6 < text.text.length ? text.text[at6] : 0;
    if ((c & 0xfffffc00) >>> 0 === 56320) {
      const at7 = wrappingSub(at, 1);
      if (at7 < text.text.length) {
        const c2 = text.text[at7];
        if ((c2 & 0xfffffc00) >>> 0 === 55296) {
          at--;
          c = getSupplementary(c2, c);
        }
      }
    }
    holds2 = c !== THAI_MAIYAMOK;
  }
  if (holds2) {
    dictbeCursorNext(text);
    return;
  }
}

/** Appends the boundaries inside the range. ICU4C: dictbe.cpp, ThaiBreakEngine::divideUpDictionaryRange */
export function wordBreakEngineDivideUp(
  wordBreakEngine: Pinned<WordBreakEngine>,
  text: Lasting<u16[]>,
  rangeStart: i32,
  rangeEnd: i32,
  foundBreaks: Pinned<Vec<i32>>,
): void {
  if (((rangeEnd - rangeStart) | 0) < wordBreakEngine.script.minRunLength) return;
  const room = pinned(new DictbeCursor(text, rangeStart));
  let wordsFound: usize = 0;
  const first = pinned(POSSIBLE_WORD_EMPTY.copy());
  let words: [Pinned<PossibleWord>, Pinned<PossibleWord>, Pinned<PossibleWord>] = [first, pinned(first.copy()), pinned(first.copy())];
  for (;;) {
    const start = room.index;
    let canCombine: boolean = true as boolean;
    const x = words;
    const a = x[0];
    const b = x[1];
    const c = x[2];
    const x3 = wordsFound % LOOKAHEAD;
    const candidates = possibleWordCandidates(x3 === 0 ? a : x3 === 1 ? b : c, room, wordBreakEngine.dictionary, rangeEnd);
    if (candidates > 1) {
      const lent = new Ref<[Pinned<PossibleWord>, Pinned<PossibleWord>, Pinned<PossibleWord>]>(words);
      wordBreakEngineMarkBestCandidate(wordBreakEngine, lent, wordsFound, room, rangeEnd);
      words = lent.value;
    }
    if (candidates > 0) {
      const x2 = words;
      const a2 = x2[0];
      const b2 = x2[1];
      const c2 = x2[2];
      const x5 = wordsFound % LOOKAHEAD;
      const word = x5 === 0 ? a2 : x5 === 1 ? b2 : c2;
      canCombine = possibleWordMoveAfter(word, word.mark, room);
      wordsFound++;
    }
    if (room.index < rangeEnd && canCombine) {
      const x2 = words;
      const a2 = x2[0];
      const b2 = x2[1];
      const c2 = x2[2];
      const x5 = wordsFound % LOOKAHEAD;
      const next = x5 === 0 ? a2 : x5 === 1 ? b2 : c2;
      const wordEnd = room.index;
      if (
        possibleWordCandidates(next, room, wordBreakEngine.dictionary, rangeEnd) === 0 &&
        (wordEnd === start || next.prefix < PREFIX_COMBINE_THRESHOLD)
      ) {
        const x4 = words;
        const a3 = x4[0];
        const b3 = x4[1];
        const c3 = x4[2];
        const x7 = (wordsFound + 1) % LOOKAHEAD;
        wordBreakEngineResynchronize(wordBreakEngine, x7 === 0 ? a3 : x7 === 1 ? b3 : c3, room, rangeEnd);
        wordsFound += bitOf(wordEnd === start);
      } else {
        room.index = wordEnd;
      }
    }
    while (
      room.index < rangeEnd &&
      ((1 << (ucharGet16(PROPS_TRIE, utf16Get(room.text, usizeOfInt(room.index))) & 31)) & U_GC_M_MASK) !== 0
    ) {
      dictbeCursorNext(room);
    }
    if (wordBreakEngine.script.hasSuffixes && room.index < rangeEnd) {
      const x2 = words;
      const a2 = x2[0];
      const b2 = x2[1];
      const c2 = x2[2];
      const x5 = wordsFound % LOOKAHEAD;
      wordBreakEngineSkipSuffixes(wordBreakEngine, x5 === 0 ? a2 : x5 === 1 ? b2 : c2, room, rangeEnd);
    }
    if (room.index >= rangeEnd) return;
    foundBreaks.push(room.index);
  }
}

export function katakanaCost(wordLength: usize): u32 {
  "use inline";
  const all: Lasting<u32[]> = [0x2000, 984, 408, 240, 204, 252, 300, 372, 480];
  return wordLength < 9 ? all[wordLength] : 0x2000;
}

export function bestSplitDefault(): BestSplit {
  "use inline";
  return new BestSplit(0, 0);
}

export function newCjkBreakEngine(dictionary: DictionaryMatcher): CjkBreakEngine {
  const x: Gc<Ref<[Normalizer2, Normalizer2]>> | null = NFKC.second;
  const x2: [Normalizer2, Normalizer2] =
    x !== null
      ? x.value
      : onceBoxInitialize_Normalizer2s2Fn(new ToSecondOfLoaded(NFKC), (): [Normalizer2, Normalizer2] => {
          const x3 = onceBoxGetOrInitCachingErr_Normalizer2ImplFn(new ToFirstOfLoaded(NFKC), (): Pinned<Normalizer2Impl> =>
            pinned(normalizer2ImplLoad(BYTES_NFKC)),
          );
          return [new Normalizer2(x3, UNormalization2Mode.Compose), new Normalizer2(x3, UNormalization2Mode.Decompose)];
        });
  const nfkc = x2[0];
  return new CjkBreakEngine(dictionary, nfkc);
}

/** Fails without the list of Japanese extensions. The linked data have it, unless `--trim` has removed the language. */
export function cjkBreakEngineForChineseJapanese(dictionary: DictionaryMatcher): CjkBreakEngine {
  const engine = newCjkBreakEngine(dictionary);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const list = pinned(
    uResourceBundleGetByKey(pinned(openWithType(U_ICUDATA_BRKITR, BYTES_JA, UResOpenType.LocaleDefaultRoot, lent)), BYTES_EXTENSIONS),
  );
  while (list.next < list.size) {
    uresGetNextString(list);
  }
  return engine;
}

/** Returns the NFKC form of `text` and, for each of its units, the offset in `text` of the fragment that it comes from. */
export function cjkBreakEngineNormalize(cjkBreakEngine: CjkBreakEngine, text: Lasting<u16[]>): [Pinned<Vec<u16>>, Pinned<Vec<i32>>] {
  const units = pinned(new Vec<u16>());
  const map = pinned(new Vec<i32>());
  const normalizedFragment = pinned(new Vec<u16>());
  let start: usize = 0;
  while (start < text.length) {
    let limit: usize = start;
    const at = limit;
    let c: u32 = at < text.length ? text[at] : 0;
    limit++;
    if ((c & 0xfffffc00) >>> 0 === 55296) {
      const at6 = limit;
      if (at6 < text.length) {
        const c2 = text[at6];
        if ((c2 & 0xfffffc00) >>> 0 === 56320) {
          limit++;
          c = getSupplementary(c, c2);
        }
      }
    }
    let x: Lasting<u16[]>;
    if (limit <= text.length) {
      const value: Lasting<u16[]> = subarray(text, limit);
      x = value;
    } else {
      x = [];
    }
    let iterator: CodePoints = new CodePoints(x);
    let sum: usize = 0;
    for (;;) {
      const lent = new Ref<CodePoints>(iterator);
      const result = codePointsNext(lent);
      iterator = lent.value;
      if (result === null) break;
      if (normalizer2ImplHasCompBoundaryBeforeCp(cjkBreakEngine.nfkc.impl_, result)) break;
      sum = sum + (result <= 0xffff ? 1 : 2);
    }
    limit += sum;
    let x2: Lasting<u16[]>;
    if (start <= limit && limit <= text.length) {
      const value: Lasting<u16[]> = subarray(text, start, limit);
      x2 = value;
    } else {
      x2 = [];
    }
    const x22: Lasting<u16[]> = x2;
    normalizedFragment.truncate(0);
    const impl_ = cjkBreakEngine.nfkc.impl_;
    normalizer2ImplWithBuffer_UnitVecU16Fn(impl_, normalizedFragment, x22.length, (buffer: Pinned<ReorderingBuffer>): void => {
      const x3 = cjkBreakEngine.nfkc.mode;
      if (x3 === UNormalization2Mode.Compose) {
        normalizer2ImplCompose(impl_, x22, 0, true, buffer);
        return;
      }
      normalizer2ImplDecompose(impl_, x22, 0, buffer);
    });
    units.add(normalizedFragment.all());
    if (units.length >= 0x10000000) throw new ThrownUErrorCode(U_MEMORY_ALLOCATION_ERROR);
    const x3 = start | 0;
    const count = normalizedFragment.length;
    for (let i = 0; i < count; i++) {
      map.push(x3);
    }
    start = limit;
  }
  return [units, map];
}

/** Returns one entry for each code unit and one for the end. */
export function cjkBreakEngineBestSplits(cjkBreakEngine: CjkBreakEngine, text: Lasting<u16[]>): Vec<BestSplit> {
  const all = pinned(new Vec<BestSplit>());
  all.resize(text.length + 1, new BestSplit(0xffffffff, 0));
  const value = bestSplitDefault();
  if (0 < all.length) all.room[0] = value;
  let isPrevKatakana: boolean = false as boolean;
  for (let i = 0; i < text.length; i++) {
    const unit = text[i];
    let x: BestSplit;
    if (i < all.length) {
      const value2 = all.room[i];
      x = value2;
    } else {
      x = bestSplitDefault();
    }
    const snlp = x.snlp;
    if (snlp === 0xffffffff) continue;
    const consider = (length: usize, value2: u32): void => {
      const snlp2 = (snlp + value2) >>> 0;
      const at = i + length;
      let x2: BestSplit;
      if (at < all.length) {
        const value3 = all.room[at];
        x2 = value3;
      } else {
        x2 = bestSplitDefault();
      }
      const x22: BestSplit = x2;
      if (snlp2 < x22.snlp) {
        const value3 = new BestSplit(snlp2, length >>> 0);
        const at6 = i + length;
        if (at6 < all.length) all.room[at6] = value3;
        return;
      }
    };
    let x2: Lasting<u16[]>;
    if (i <= text.length) {
      const value2: Lasting<u16[]> = subarray(text, i);
      x2 = value2;
    } else {
      x2 = [];
    }
    const x22: Lasting<u16[]> = x2;
    const rest: Lasting<u16[]> = x22;
    let hasOneCharacterWord: boolean = false as boolean;
    dictionaryMatcherMatches_Fn(cjkBreakEngine.dictionary, rest, MAX_WORD_SIZE, (length: usize, cpLength: usize, value2: i32): void => {
      hasOneCharacterWord ||= cpLength === 1;
      consider(length, value2 >>> 0);
    });
    if (!hasOneCharacterWord && !(unit >= 44032 && unit <= 55203)) consider(utf16Get(text, i) <= 0xffff ? 1 : 2, MAX_SNLP);
    const isCurrentKatakana = (unit >= 12449 && unit <= 12538) || (unit >= 12540 && unit <= 12542) || (unit >= 65382 && unit <= 65439);
    if (!isPrevKatakana && isCurrentKatakana) {
      const count = Math.min(rest.length, MAX_KATAKANA_GROUP_LENGTH);
      let count2 = 0;
      for (let i2 = 0; i2 < count; i2++) {
        const item = rest[i2];
        if (!((item >= 12449 && item <= 12538) || (item >= 12540 && item <= 12542) || (item >= 65382 && item <= 65439))) break;
        count2++;
      }
      if (count2 < MAX_KATAKANA_GROUP_LENGTH) consider(count2, katakanaCost(count2));
    }
    isPrevKatakana = isCurrentKatakana;
  }
  return all.moved();
}

/** Appends the boundaries inside `run`. ICU4C: dictbe.cpp, CjkBreakEngine::divideUpDictionaryRange */
export function cjkBreakEngineDivideUp(
  cjkBreakEngine: CjkBreakEngine,
  run: Lasting<u16[]>,
  runStart: i32,
  foundBreaks: Pinned<Vec<i32>>,
): void {
  let result: boolean | ThrownUErrorCode;
  try {
    result = normalizer2IsNormalized(cjkBreakEngine.nfkc, run);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  const x: boolean | ThrownUErrorCode = result;
  const y = true as boolean | ThrownUErrorCode;
  const normalized: [Pinned<Vec<u16>>, Pinned<Vec<i32>>] | null = (
    x instanceof ThrownUErrorCode ? y instanceof ThrownUErrorCode && x.error === y.error : !(y instanceof ThrownUErrorCode) && x === y
  )
    ? null
    : cjkBreakEngineNormalize(cjkBreakEngine, run);
  let x2: Lasting<u16[]>;
  if (normalized !== null) {
    const units = normalized[0];
    x2 = units.all();
  } else {
    x2 = run;
  }
  const best = pinned(cjkBreakEngineBestSplits(cjkBreakEngine, x2));
  const before = foundBreaks.length;
  const i = best.length - 1;
  let i2: usize = i as usize;
  let last: i32 = 0x7fffffff as i32;
  while (i2 > 0) {
    const at = i2;
    let x4: BestSplit;
    if (at < best.length) {
      const value = best.room[at];
      x4 = value;
    } else {
      x4 = bestSplitDefault();
    }
    const length = x4.length;
    i2 -= length === 0 ? i2 : length;
    let x3: i32;
    if (normalized !== null) {
      const map = normalized[1];
      const at6 = i2;
      let x5: i32;
      if (at6 < map.length) {
        const value = map.room[at6];
        x5 = value;
      } else {
        x5 = 0;
      }
      x3 = x5;
    } else {
      x3 = i2 | 0;
    }
    if (0 < x3 && x3 < last) {
      foundBreaks.push((runStart + x3) | 0);
      last = x3;
    }
  }
  let x3: Lasting<i32[]>;
  if (before <= foundBreaks.length) {
    const value: Lasting<i32[]> = subarray(foundBreaks.room, before, foundBreaks.length);
    x3 = value;
  } else {
    x3 = [];
  }
  reversePart(x3, 0, x3.length);
}
