import { endOfCluster } from "../../bun/text/graphemes.ts";
import { $chosen, $localeIn } from "./intl-options.ts";

type Segment = $Placed<{ segment: string; index: number; input: string; isWordLike?: boolean }>;

const enum Kind {
  Other,
  Letter,
  Digit,
  /** What may stand between letters */
  InWord,
  InNumber,
  InBoth,
  Joiner,
  Blank,
}

function isLetter(c: int): boolean {
  if (c < 128) return (c | 32) >= 97 && (c | 32) <= 122;
  if (c < 0x250) return c === 0xaa || c === 0xb5 || c === 0xba || (c >= 0xc0 && c !== 0xd7 && c !== 0xf7);
  return (c >= 0x388 && c <= 0x3ff && c !== 0x38b && c !== 0x38d && c !== 0x3a2 && c !== 0x3f6) || c === 0x386 || (c >= 0x400 && c <= 0x481) || (c >= 0x48a && c <= 0x52f) || (c >= 0x1e00 && c <= 0x1eff);
}

/** It traps on scripts for which it takes a dictionary, or which it does not know. */
function kindOf(c: int): Kind {
  if (isLetter(c)) return Kind.Letter;
  if (c >= 48 && c <= 57) return Kind.Digit;
  if (c === 0xb7 || c === 0x2027 || c === 0x387) return Kind.InWord;
  if (c === 44 || c === 59 || c === 0x2044 || c === 0x37e) return Kind.InNumber;
  if (c === 46 || c === 39 || c === 0x2018 || c === 0x2019 || c === 0x2024) return Kind.InBoth;
  if (c === 95 || c === 0x202f || c === 0x203f || c === 0x2040 || c === 0x2054) return Kind.Joiner;
  if (isBlank(c)) return Kind.Blank;
  check((c < 0x250 && c !== 0xad) || (c >= 0x2007 && c <= 0x205e && (c < 0x200b || c > 0x200f) && (c < 0x202a || c > 0x202e)) || (c >= 0x20a0 && c <= 0x20bf) || (c >= 0x2190 && c < 0x2460) || (c >= 0x2500 && c < 0x2c00) || (c >= 0x1f1e6 && c < 0x1f200) || (c >= 0x1f300 && c < 0x1fb00));
  return Kind.Other;
}

function isBlank(c: int): boolean {
  return c === 32 || (c >= 0x2000 && c <= 0x200a && c !== 0x2007) || c === 0x205f || c === 0x3000;
}

function kindAt(text: string, at: int): Kind {
  return at < text.length ? kindOf(text.codePointAt(at)!) : Kind.Other;
}

function isOfWords(kind: Kind): boolean {
  return kind === Kind.Letter || kind === Kind.Digit || kind === Kind.Joiner;
}

function endOfWord(text: string, from: int): int {
  let kind = kindAt(text, from), at = endOfCluster(text, from);
  while (at < text.length) {
    const next = kindAt(text, at), after = endOfCluster(text, at);
    if (kind === Kind.Blank ? next === Kind.Blank && isBlank(text.charCodeAt(at - 1)) : isOfWords(kind) && isOfWords(next)) (kind = next), (at = after);
    else if ((kind === Kind.Letter || kind === Kind.Digit) && (next === Kind.InBoth || next === (kind === Kind.Letter ? Kind.InWord : Kind.InNumber)) && kindAt(text, after) === kind) at = endOfCluster(text, after);
    else break;
  }
  return at;
}

const CLOSERS = "\"'()[]{}«»‘’‚‛“”„‟‹›〈〉《》「」『』【】〔〕（）［］｛｝", ENDS = "!?‼‽⁇⁈⁉。！？｡।॥؟۔", GOES_ON = ",-:;–—、，－：；､،";

/** A letter for each class that UAX 29 has for sentences */
function inSentence(c: int): string {
  const text = String.fromCodePoint(c);
  if (c === 10 || c === 13 || c === 0x85 || c === 0x2028 || c === 0x2029) return "p";
  if (c === 46 || c === 0x2024 || c === 0xff0e) return ".";
  if (isBlank(c) || (c >= 9 && c <= 12) || c === 0xa0 || c === 0x2007 || c === 0x202f) return " ";
  if (c < 0x10000 && (CLOSERS + ENDS + GOES_ON).includes(text)) return CLOSERS.includes(text) ? ")" : ENDS.includes(text) ? "!" : ",";
  if ((c >= 0x3041 && c <= 0x3096) || (c >= 0x30a1 && c <= 0x30fa) || c === 0x30fc || c === 0x3005 || (c >= 0x4e00 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7a3)) return "o";
  const kind = kindOf(c);
  check(c < 0x180 || c >= 0x250);
  return kind === Kind.Digit ? "0" : kind !== Kind.Letter ? "x" : text.toLowerCase() !== text ? "A" : "a";
}

function endOfSentence(text: string, from: int): int {
  const classAt = (at: int): string => (at < text.length ? inSentence(text.codePointAt(at)!) : "");
  for (let at = from, before = ""; at < text.length; ) {
    const it = classAt(at);
    at = endOfCluster(text, at);
    if (it === "p") return at;
    const staysInside = it === "." && (classAt(at) === "0" || (classAt(at) === "A" && (before === "a" || before === "A")));
    before = it;
    if ((it !== "." && it !== "!") || staysInside) continue;
    while (classAt(at) === ")") (at = endOfCluster(text, at)), (before = ")");
    while (classAt(at) === " ") (at = endOfCluster(text, at)), (before = " ");
    if (classAt(at) === "p") return endOfCluster(text, at);
    let ahead = at;
    while (it === "." && ahead < text.length && !"oAap.!".includes(classAt(ahead))) ahead = endOfCluster(text, ahead);
    if (at === text.length || !(",.!".includes(classAt(at)) || (it === "." && classAt(ahead) === "a"))) return at;
  }
  return text.length;
}

class Segments {
  constructor(
    private readonly input: string,
    private readonly granularity: string,
  ) {}

  private from(index: int): Segment {
    const input = this.input;
    if (this.granularity === "grapheme") return { segment: input.slice(index, endOfCluster(input, index)), index, input };
    if (this.granularity === "sentence" && $mentions("sentence()")) return { segment: input.slice(index, endOfSentence(input, index)), index, input };
    const segment = input.slice(index, endOfWord(input, index)), kind = kindAt(input, index);
    return { segment, index, input, isWordLike: kind === Kind.Letter || kind === Kind.Digit || (kind === Kind.Joiner && endOfCluster(segment, 0) < segment.length) };
  }

  containing(index: int = 0): Segment | undefined {
    if (index < 0) return undefined;
    for (const each of this) if (index < each.index + each.segment.length) return each;
    return undefined;
  }

  $iter(): Generator<Segment> {
    return this.all();
  }

  [Symbol.iterator](): Generator<Segment> {
    return this.all();
  }

  private *all(): Generator<Segment> {
    for (let at = 0; at < this.input.length; ) {
      const each = this.from(at);
      at += each.segment.length;
      yield each;
    }
  }

  private $hasMore(): void {}
}

export class $$Segmenter {
  private readonly locale: string;
  private readonly granularity: string;

  constructor(locale?, options?) {
    this.locale = $localeIn(locale);
    this.granularity = $chosen(options, "granularity", "grapheme word sentence", "grapheme");
    check(this.granularity === "grapheme" || (this.granularity === "sentence" && $mentions("sentence()") && !this.locale.startsWith("el")) || (this.granularity === "word" && !this.locale.startsWith("sv") && !this.locale.startsWith("fi") && !this.locale.endsWith("POSIX")));
  }

  segment(input: string): Segments {
    return new Segments(input, this.granularity);
  }

  resolvedOptions(): $Placed<{ locale: string; granularity: string }> {
    return { locale: this.locale, granularity: this.granularity };
  }
}
