"use on demand";
"use among threads";
import { type Bytes, bytesOf, isAsciiDigit, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { floatIn } from "../../../rust/rare.ts";
import { filled, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, latin1, u64, wrapU64 } from "dough";
import { NAME_CLASS_ALL, NAME_CLASS_COUNT, NameClass, nameClassWords } from "../../codegen/aot-schema-builtins.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { numberToString } from "../../sema/atom.ts";

const NAME_CLASS_ALL_AT_HAND: Inline<Lasting<NameClass[]>, 13> = NAME_CLASS_ALL.slice();
const CLASSIFIED_WORDS: Lasting<[Bytes, NameClass][]> = collectClassifiedWords();
const CLASSIFIED_WORDS_AT_HAND: Inline<Lasting<[Bytes, NameClass][]>, 20> = CLASSIFIED_WORDS.slice();
const MAX_EXACT_INTEGER_DIGITS: usize = 15;
const MAX_CANONICAL_NUMERIC_STRING_LENGTH: usize = 32;
const CLASSIFIED_WORD_COUNT: usize = countClassifiedWords();
const MAX_WORD_LENGTH: usize = longestWordLength();

export function classifyName(text: Bytes): NameClass {
  if (text.length === 0) return NameClass.Ordinary;
  if (text.length === 1 && text[0] === ch("0")) return NameClass.Index;
  if (isText(text, "-0") || isText(text, "Infinity") || isText(text, "-Infinity") || isText(text, "NaN"))
    return NameClass.CanonicalNumericString;
  if (text.length >= 1 && ((text[0] >= ch("0") && text[0] <= ch("9")) || text[0] === ch("-"))) {
    const exactInteger = parseExactInteger(text);
    if (exactInteger !== null && exactInteger <= 0xfffffffen) return NameClass.Index;
    if (exactInteger !== null) return NameClass.CanonicalNumericString;
    if (exactInteger === null && isCanonicalNumericString(text)) return NameClass.CanonicalNumericString;
    return NameClass.Ordinary;
  }
  return classifyWord(text);
}

function parseExactInteger(text: Bytes): u64 | null {
  const isExactInteger = text.length <= MAX_EXACT_INTEGER_DIGITS && !startsWithText(text, "0") && text.every(x => isAsciiDigit(x));
  if (isExactInteger) {
    let sum: u64 = 0n;
    for (const item of text) sum = wrapU64(wrapU64(sum * 10n) + u64((item - ch("0")) & 255));
    return sum;
  }
  return null;
}

function isCanonicalNumericString(text: Bytes): boolean {
  if (text.length > MAX_CANONICAL_NUMERIC_STRING_LENGTH) return false;
  const number = isUtf8(text) ? floatIn(latin1(text)) : null;
  if (number === null) return false;
  const buffer = pinned(numberToString(number));
  return isSame(buffer.bytes(), text);
}

function classifyWord(text: Bytes): NameClass {
  if (text.length > MAX_WORD_LENGTH) return NameClass.Ordinary;
  let found: [Bytes, NameClass] | null = null;
  for (const item of CLASSIFIED_WORDS) {
    const word = item[0];
    if (isSame(word, text)) {
      found = item;
      break;
    }
  }
  if (found !== null) {
    const class_ = found[1];
    return class_;
  }
  return NameClass.Ordinary;
}

function splitFirstWord(words: Bytes): [Bytes, Bytes] | null {
  let start: usize = 0;
  while (start < words.length && words[start] === ch(" ")) start++;
  let end: usize = start;
  while (end < words.length && words[end] !== ch(" ")) end++;
  if (start === end) return null;
  const throughWord = words.subarray(0, end);
  const rest = words.subarray(end);
  const word = throughWord.subarray(start);
  return [word, rest];
}

function countClassifiedWords(): usize {
  let count: usize = 0;
  let classIndex: usize = 0;
  while (classIndex < NAME_CLASS_COUNT) {
    let words = bytesOf(nameClassWords(NAME_CLASS_ALL_AT_HAND[classIndex]));
    for (;;) {
      const parts = splitFirstWord(words);
      if (parts === null) break;
      const rest = parts[1];
      count++;
      words = rest;
    }
    classIndex++;
  }
  return count;
}

function collectClassifiedWords(): Lasting<[Bytes, NameClass][]> {
  const classified = filled<[Bytes, NameClass]>(20, [OF_TEXT_TABLE, NameClass.Ordinary]);
  let count: usize = 0;
  let classIndex: usize = 0;
  while (classIndex < NAME_CLASS_COUNT) {
    const class_ = NAME_CLASS_ALL_AT_HAND[classIndex];
    let words = bytesOf(nameClassWords(class_));
    for (;;) {
      const parts = splitFirstWord(words);
      if (parts === null) break;
      const [text, rest] = parts;
      classified[count] = [text, class_];
      count++;
      words = rest;
    }
    classIndex++;
  }
  return classified.slice();
}

function longestWordLength(): usize {
  "use inline";
  let longest: usize = 0;
  let index: usize = 0;
  while (index < CLASSIFIED_WORD_COUNT) {
    const length = CLASSIFIED_WORDS_AT_HAND[index][0].length;
    if (length > longest) longest = length;
    index++;
  }
  return longest;
}
