"use dough";
"use on demand";
// What a function is only depends on the text from its parameters on and on a few bits.
// So a part of a text can be skimmed without what precedes it.
import { load64, u64 } from "dough";
import { mix } from "../bun/hash/wyhash.ts";
import { F } from "./ast.ts";
import { Ctx } from "./parser-base.ts";
import { Guess } from "./parser-func.ts";
import { Parser, skimAll } from "./parser.ts";
import { JsxOptions, KNOWN_NAMES, mixed, Offers, S, Syntax, Text } from "./text.ts";

/**
 * `summaries` are in the order of the text. From `KNOWN_NAMES` on, the `free` names are numbers in `names`,
 * which has the place and the length of each, or -1 and the number in `odd`. `patterns` has where each begins and ends.
 */
export type Part = {
  number: number;
  summaries: Int32Array;
  free: Int32Array;
  names: Int32Array;
  odd: string[];
  patterns: Int32Array;
  directives: Int32Array;
  hasTags: boolean;
};

/** Beside `Uses` */
const IS_NAMED = 256;
const BEYOND = 1 << 16;
const NO_METHODS = new Set<string>("if for while switch catch return with typeof throw await yield super delete void".split(" "));

const isInName = (c: int): boolean =>
  (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || c === 36 || (c >= 48 && c <= 57) || c >= 128;

function endOfName(bytes: Uint8Array, from: int): int {
  let at = from;
  while (at < bytes.length && isInName(bytes[at])) at++;
  return at;
}

/** What may begin with the word from `at` to `end`, or -1. */
function likelyAt(text: Text, at: int, end: int, beginsLine: boolean): int {
  const size = end - at, src = text.units.flat.text;
  if (size === 8 && src.startsWith("function", at)) return at >= 6 && src.startsWith("async ", at - 6) ? -1 : Guess.Function;
  if (size === 5 && src.startsWith("class", at)) return Guess.Class;
  if (size === 5 && src.startsWith("async function", at)) return Guess.Function;
  if (!beginsLine) return -1;
  const word = src.slice(at, end);
  if (word === "const" || word === "let" || word === "var" || word === "export") return Guess.Statement;
  const next = text.bytes[end];
  const isPrefix = next === 32 && (word === "get" || word === "set" || word === "async");
  return isPrefix || (next === 40 && !NO_METHODS.has(word)) ? Guess.Method : -1;
}

/** Of those from `from` on, which have `size` numbers each */
function keepBefore(list: i32[], from: int, size: int, end: int): void {
  let kept = from;
  for (let i = from; i < list.length; i += size) for (let k = 0; k < size && list[i] < end; k++) list[kept++] = list[i + k];
  list.length = kept;
}

function notePatterns(text: Text, parser: Parser): Gc<i32[]> {
  const patterns: Gc<i32[]> = [];
  text.checkPattern = () => {
    patterns.push(parser.lx.start, (parser.lx.pos - 1) | 0);
    return null;
  };
  return patterns;
}

/** Of a module or the body of a function. Null if it is not that. */
export function skimFile(text: Text): Part | null {
  const parser = new Parser(text);
  const patterns = notePatterns(text, parser);
  text.stopsAt = text.length;
  const isWhole = skimAll(text, parser, parser.isModule ? 0 : Ctx.InFunction | Ctx.NewTarget | Ctx.NoAwait);
  return isWhole && !text.hasBrokenOctal ? written(text, 0, patterns) : null;
}

/** `top`: the context outside all functions */
export function skimPart(text: Text, number: int, from: int, to: int, top: i32): Part {
  const parser = new Parser(text);
  const patterns = notePatterns(text, parser);
  text.stopsAt = (to + BEYOND) | 0;
  let [at, beginsLine, column, wasted] = [endOfName(text.bytes, from), false, 0, 0];
  while (at < to) {
    const c = text.bytes[at];
    if (!isInName(c)) {
      column = c === 10 ? 0 : column + 1;
      beginsLine = c === 10 || (beginsLine && (c === 32 || c === 9));
      at++;
      continue;
    }
    const [end, had, seen, noted] = [endOfName(text.bytes, at), text.summaries.length, patterns.length, text.directives.length];
    const what = at > 0 && text.bytes[at - 1] === 46 ? -1 : likelyAt(text, at, end, beginsLine);
    const inside = (top & Ctx.Strict) | Ctx.InFunction | Ctx.NewTarget;
    const isWhole = what >= 0 && parser.guess(at | 0, what as Guess, column === 0 ? top : inside);
    if (text.hasBrokenOctal) forget(text, had);
    text.hasBrokenOctal = false;
    const last = text.summaries.length > had ? text.summaries[text.summaries.length - S.Size + S.End] : end;
    if (what >= 0 && !isWhole) wasted += parser.lx.start - last;
    at = isWhole ? parser.lx.prevEnd : wasted > 2 * (to - from) ? to : last;
    keepBefore(patterns, seen, 2, at);
    keepBefore(text.directives, noted, 1, at);
    [beginsLine, column] = [false, 1];
  }
  return written(text, number, patterns);
}

function forget(text: Text, from: int): void {
  for (let at = from; at < text.summaries.length; at += S.Size) text.summaryAt.delete(text.summaries[at + S.Start]);
  text.summaries.length = from;
}

function written(text: Text, number: int, patterns: i32[]): Part {
  const starts = [...text.summaryAt.keys()].sort((a, b) => a - b);
  const [places, named] = [text.names.places(), new Set<i32>(text.named)];
  const numbers = new Int32Array(places.length), free = new Int32Array(text.free.length);
  const summaries = new Int32Array(starts.length * S.Size);
  const names: i32[] = [], odd: string[] = [];
  for (let i = 0; i < free.length; i++) {
    const id = text.free[i];
    if (id >= KNOWN_NAMES && numbers[id] === 0) {
      numbers[id] = KNOWN_NAMES + (names.length >> 1);
      names.push(places[id], places[id] >= 0 ? text.names.texts[id].length | 0 : (odd.push(text.names.texts[id]) - 1) | 0);
    }
    free[i] = id < KNOWN_NAMES ? id | 0 : numbers[id];
  }
  for (let i = 0; i < starts.length; i++) {
    const at = text.summaryAt.get(starts[i])!;
    for (let k = 0; k < S.Size; k++) summaries[i * S.Size + k] = text.summaries[at + k];
    if (named.has(starts[i])) summaries[i * S.Size + S.Uses] |= IS_NAMED;
  }
  const directives = new Int32Array(text.directives), hasTags = text.hasTags;
  return { number, summaries, free, names: new Int32Array(names), odd, patterns: new Int32Array(patterns), directives, hasTags };
}

const GIVEN = F.Async | F.Star | F.Getter | F.Setter | F.Ctor | F.Derived | F.Static | F.Method | F.Arrow;

/** A part, with the numbers that its names have got in the text that it is offered to */
export class Offer extends Offers {
  private readonly ids: Int32Array;

  constructor(
    private readonly part: Part,
    private readonly text: Text,
  ) {
    super();
    this.ids = new Int32Array(this.part.names.length >> 1);
  }

  private find(start: i32): int {
    const all = this.part.summaries;
    let [low, high] = [0, Math.trunc(all.length / S.Size)];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (all[middle * S.Size] < start) low = middle + 1;
      else high = middle;
    }
    return low * S.Size < all.length && all[low * S.Size] === start ? low * S.Size : -1;
  }

  private idOf(n: i32): u32 {
    if (n < KNOWN_NAMES) return n >>> 0;
    const i = n - KNOWN_NAMES, text = this.text;
    if (this.ids[i] !== 0) return this.ids[i] >>> 0;
    const [from, size] = [this.part.names[2 * i], this.part.names[2 * i + 1]];
    let hash = 0;
    for (let k = 0; from >= 0 && k < size; k++) hash = mixed(hash, text.bytes[from + k]);
    const id = from < 0 ? text.names.of(this.part.odd[size]) : text.names.at(text, from, (from + size) | 0, hash);
    this.ids[i] = id | 0;
    return id;
  }

  private hasWrongPattern(start: i32, end: i32): boolean {
    const all = this.part.patterns;
    for (let i = 0; i < all.length; i += 2) {
      if (all[i] < start || all[i] >= end) continue;
      const literal = this.text.units.slice(all[i] + 1, all[i + 1] + 1), slash = literal.lastIndexOf("/");
      if (this.text.checkPattern(literal.slice(0, slash), literal.slice(slash + 1)) !== null) return true;
    }
    return false;
  }

  accept(start: i32, context: i32, flags: i32, ownName: i32): boolean {
    const first = this.find(start), all = this.part.summaries, text = this.text;
    if (first < 0 || all[first + S.Context] !== context || (ownName < 0 && (all[first + S.Uses] & IS_NAMED) !== 0)) return false;
    if ((all[first + S.Flags] & (flags === F.Arrow ? F.Arrow : GIVEN)) !== flags) return false;
    const end = all[first + S.End];
    if (this.hasWrongPattern(start, end)) return false;
    for (let at = first; at < all.length && all[at] < end; at += S.Size) {
      const from = text.free.length;
      for (let i = all[at + S.FirstFree]; i < all[at + S.EndOfFree]; i++) {
        const id = this.idOf(this.part.free[i]);
        if (at !== first || id !== ownName) text.free.push(id);
      }
      text.summaryAt.set(all[at], text.summaries.length);
      for (let k = 0; k < S.Uses; k++) text.summaries.push(all[at + k]);
      text.summaries.push(all[at + S.Uses] & ~IS_NAMED, from, text.free.length);
    }
    const directives = this.part.directives;
    for (let i = 0; i < directives.length; i++) if (directives[i] >= start && directives[i] < end) text.directives.push(directives[i]);
    text.hasTags ||= this.part.hasTags;
    return true;
  }
}

/** Who does not know the keys cannot make two texts that agree. */
export function hashOf(text: Text, key: u64, other: u64): u64 {
  const bytes = text.bytes.subarray(0, text.length);
  let a = other, b = key, i = 0;
  for (; i + 32 <= bytes.length; i += 32) {
    a = mix(load64(bytes, i) ^ key, load64(bytes, i + 8) ^ a);
    b = mix(load64(bytes, i + 16) ^ other, load64(bytes, i + 24) ^ b);
  }
  for (; i < bytes.length; i++) a = mix(u64(bytes[i]) ^ key, a ^ other);
  for (const unit of text.units.above) b = mix(u64(unit) ^ other, b ^ key);
  return mix(a ^ key, b ^ u64(bytes.length));
}

/** Those that decide which names are used */
export const optionsOf = (jsx: JsxOptions): string => [jsx.isClassic, jsx.isDevelopment, jsx.factory, jsx.fragment].join(" ");

export function setOptions(jsx: JsxOptions, options: string): void {
  const all = options.split(" ");
  [jsx.isClassic, jsx.isDevelopment, jsx.factory, jsx.fragment] = [all[0] === "true", all[1] === "true", all[2], all[3]];
}

/** JSX is left to who knows the options. */
export const syntaxToGuess = (syntax: u16): u16 => syntax & ~Syntax.Jsx;
