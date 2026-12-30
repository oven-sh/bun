// Finds where a program can be cut, at a twentieth of the cost of parsing it. It only follows brackets, strings, comments and patterns.

import { lastUpTo } from "./origins";

const DECLARATION = /(?:(?:async )?function|var|let|const|class|import(?! ?[.(])|export)(?![\w$])/y;
const AFTER_OPERATOR =
  /(?<=(?<![\w$.#])(?:return|typeof|case|in|void|delete|throw|new|else|do|instanceof|extends|default|yield|await)|[!%&(*,/:;<=>?[^{|~]|\}(?=\s*\n)|[\w$\]}]\s+of(?<!\b(?:return|typeof|case|void|throw|else|do|yield|await)\s+of)|(?<!\+)\+|(?<!-)-|\.\.\.|^)/y;
const AFTER_CONTROL = /(?<=(?<![\w$.#])(?:if|while|for|for await|with)\s*)/y;
const PATTERN = /\/(?:[^\\/[\n]|\\.|\[(?:[^\\\]\n]|\\.)*\])+\//y;
// Constants that are taken from a list would be loaded at each use.
const QUOTE = 34, DOLLAR = 36, APOSTROPHE = 39, CLOSE = 41, STAR = 42, SLASH = 47, SEMICOLON = 59; // prettier-ignore
const BACKSLASH = 92, BACKTICK = 96, BRACE = 123, END = 125; // prettier-ignore
const PLAIN = 0, SPACE = 1, OPENS = 2, CLOSES = 3, TEXT = 4, DIVIDES = 5; // prettier-ignore
const KINDS = new Uint8Array(0x10000);
[" \t\r\n", "([{", ")]}", "\"'`", "/"].forEach((text, n) => Buffer.from(text).forEach(c => (KINDS[c] = n + 1)));
const isAt = (pattern: RegExp, source: string, at: number) => ((pattern.lastIndex = at), pattern.test(source));

/** Behind a string, or a piece of a template. */
function endOfText(source: string, at: number, quote: number) {
  while (at < source.length) {
    const c = source.charCodeAt(at++);
    if (c === quote) break;
    if (c === BACKSLASH) at++;
    else if (c === DOLLAR && quote === BACKTICK && source.charCodeAt(at) === BRACE) return at + 1;
  }
  return at;
}
function endOfPlain(source: string, at: number, to: number) {
  const kinds = KINDS;
  while (at < to && kinds[source.charCodeAt(at)] <= SPACE) at++;
  return at;
}
/** From the start of a statement to that of the next top-level declaration, or else to the first code from `to` on. */
function skip(source: string, at: number, to: number, bounds?: number[]) {
  /** The position of each open bracket, which is negative in a template. */
  const open: number[] = [];
  for (let last = 0, opened = 0, from = at; at < to;) {
    if (open.length) {
      const start = at;
      at = endOfPlain(source, at, to);
      if (at === to) break;
      // Only a slash asks what came before.
      for (let end = source.charCodeAt(at) === SLASH ? at : 0; end > start && last < end; end--)
        if (KINDS[source.charCodeAt(end - 1)] === PLAIN) last = end;
    }
    const c = source.charCodeAt(at++);
    const kind = KINDS[c];
    if (kind === SPACE) continue;
    if (kind === PLAIN) {
      const before = open.length || last <= from ? 0 : source.charCodeAt(last - 1);
      if ((before === SEMICOLON || before === END) && isAt(DECLARATION, source, at - 1)) return at - 1;
    } else if (kind === OPENS) open.push(at - 1);
    else if (kind === TEXT || (kind === CLOSES && (opened = open.pop() ?? 0) < 0)) {
      bounds?.push(at - 1);
      at = endOfText(source, at, kind === TEXT ? c : BACKTICK);
      bounds?.push(at);
      if (c !== QUOTE && c !== APOSTROPHE && source.charCodeAt(at - 1) === BRACE) open.push(-1);
    } else if (kind === DIVIDES) {
      const next = source.charCodeAt(at);
      if (next === SLASH || next === STAR) {
        const ending = next === STAR ? "*/" : "\n";
        bounds?.push(at - 1);
        at = Math.min((source.indexOf(ending, at + 1) >>> 0) + ending.length, source.length);
        bounds?.push(at);
        continue;
      }
      const isPattern =
        source.charCodeAt(last - 1) === CLOSE
          ? isAt(AFTER_CONTROL, source, opened)
          : isAt(AFTER_OPERATOR, source, last);
      if (isPattern && isAt(PATTERN, source, at - 1)) {
        bounds?.push(at - 1, PATTERN.lastIndex);
        at = PATTERN.lastIndex;
      }
    }
    last = at;
  }
  return at;
}

/** 0, and where the later top-level declarations start. A slash can mislead it in text that Bun has not printed, so a parser has to confirm them. */
export function cutsOf(source: string) {
  const cuts = [0];
  for (let at = /^(#!.*)?/.exec(source)![0].length; (at = skip(source, at, source.length)) < source.length;)
    cuts.push(at);
  return cuts;
}
/** Tells whether a position is code. It reads the source once, for patterns that may match often. */
export function testForCode(source: string) {
  const bounds = [0];
  for (let at = /^(#!.*)?/.exec(source)![0].length; at < source.length;) at = skip(source, at, source.length, bounds);
  return (at: number) => lastUpTo(bounds, at) % 2 === 0;
}
/** For a pattern that seldom matches, and is global. */
export const findInCode = (source: string, pattern: RegExp) =>
  source.search(pattern) < 0 ? ([] as RegExpExecArray[]).values() : matchesInCode(source, cutsOf(source), pattern);
export const hasInCode = (source: string, pattern: RegExp) => findInCode(source, pattern).some(Boolean);
export const hasComment = (source: string, comment: string) => hasInCode(source, RegExp(RegExp.escape(comment), "g"));
/** Those that do not start in a string, a comment or a pattern. */
export const matchesInCode = (source: string, cuts: ArrayLike<number>, pattern: RegExp) =>
  source.matchAll(pattern).filter(({ index }) => skip(source, cuts[lastUpTo(cuts, index)], index) === index);
