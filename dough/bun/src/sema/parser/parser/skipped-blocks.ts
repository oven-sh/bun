"use on demand";
"use among threads";
import { fourBytes, indexOfChar, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiAlphanumeric, isText } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { lastPositionFrom } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { indexOf, indexOfAny } from "../../../bun-core/string/immutable.ts";

const enum Before {
  Operand,
  Operator,
  Either,
}

function isKeywordBeforeAnExpression(name: Bytes): boolean {
  if (
    isText(name, "return") ||
    isText(name, "typeof") ||
    isText(name, "instanceof") ||
    isText(name, "in") ||
    isText(name, "of") ||
    isText(name, "new") ||
    isText(name, "delete") ||
    isText(name, "void") ||
    isText(name, "throw") ||
    isText(name, "case") ||
    isText(name, "do") ||
    isText(name, "else") ||
    isText(name, "yield") ||
    isText(name, "await")
  )
    return true;
  return false;
}

function isNameByte(byte: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(byte) || byte === 95 || byte === 36 || byte === 92 || byte >= 128;
}

function isLineEnd(byte: u8): boolean {
  "use inline";
  if (byte === 10 || byte === 13) return true;
  return false;
}

function findWhatStandsBefore(code: Bytes): Before {
  const count = code.length;
  let last: usize | null = null;
  for (let item = count - 1; item >= 0; item--) {
    const byte = code[item];
    let holds: boolean;
    switch (byte) {
      case 32:
      case 9:
      case 10:
      case 13:
      case 11:
      case 12:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (!holds) {
      last = item;
      break;
    }
  }
  if (last === null) return Before.Either;
  const code2 = cut(code, 0, last + 1);
  const byte = code2[last];
  switch (byte) {
    case ch(")"):
    case ch("}"):
    case ch("/"):
      return Before.Either;
    case ch("+"):
    case ch("-"):
      if (last > 0 && code2[last - 1] === code2[last]) return Before.Either;
      break;
    case ch("]"):
    case ch("'"):
    case ch('"'):
    case ch("`"):
      return Before.Operand;
  }
  if (isNameByte(byte)) {
    const lastPosition: usize | null = lastPositionFrom(0, code2.length, i => !isNameByte(code2[i]));
    const start = lastPosition !== null ? lastPosition + 1 : 0;
    const isMember = start > 0 && holdsFor(code2[start - 1], c => c === 46 || c === 35);
    if (!isMember && isKeywordBeforeAnExpression(cut(code2, start))) return Before.Operator;
    return Before.Operand;
  }
  return Before.Operator;
}

function holdsWord(text: Bytes, word: Bytes, starts: Bytes | null): boolean {
  "use noinline";
  let from: usize = 0;
  for (;;) {
    const found = indexOf(cut(text, from), word);
    if (found === null) break;
    const start = from + found;
    const end = from + found + word.length;
    const beginsAName = start === 0 || !(isNameByte(text[start - 1]) || holdsFor(text[start - 1], c => c === 46 || c === 35));
    const isWhole = !(end < text.length && isNameByte(text[end]));
    const rest = cut(text, end);
    let holds: boolean = beginsAName && isWhole;
    if (holds) {
      if (starts !== null && starts.length === 0) {
        holds = true;
      } else if (starts !== null) {
        const all = withoutBlanksInFront(rest);
        holds = all.length > 0 && indexOfChar(starts, all[0]) !== null;
      } else {
        holds = mayExportFromAFile(rest);
      }
    }
    if (holds) return true;
    from = end;
  }
  return false;
}

function namesWhatLoadsModules(block: Bytes): boolean {
  "use inline";
  return holdsWord(block, letters("import"), NOTHING) || holdsWord(block, letters("require"), NOTHING);
}

function withoutBlanksInFront(text: Bytes): Bytes {
  "use inline";
  let count = 0;
  for (const item of text) {
    if (!(item === 32 || item === 9 || item === 10 || item === 13)) break;
    count++;
  }
  return cut(text, count);
}

export function mayExportFromAFile(rest: Bytes): boolean {
  const rest2 = stripPrefix(rest, " ");
  if (rest2 === null) return true;
  let count = 0;
  for (const item of rest2) {
    if (!isNameByte(item)) break;
    count++;
  }
  const word = cut(rest2, 0, count);
  const rest3 = cut(rest2, count);
  if (word.length === 0 && rest3.length >= 1 && rest3[0] === ch("{")) {
    const names = cut(rest3, 1);
    const close = indexOfAny(names, letters("}'\"/"));
    if (close !== null && names[close] === ch("}")) {
      const bytes = withoutBlanksInFront(cut(names, close + 1));
      if (bytes.length >= 1 && (bytes[0] === ch("f") || bytes[0] === ch("/"))) return true;
      return false;
    }
    return true;
  }
  if (word.length === 0 || isText(word, "import") || isText(word, "as")) return true;
  if (isText(word, "type")) {
    return !(rest3.length >= 2 && rest3[0] === ch(" ") && isNameByte(rest3[1]));
  }
  return false;
}

export function mayReachBeyondTheModule(text: Bytes): boolean {
  "use inline";
  return (
    namesWhatLoadsModulesInStatements(text) ||
    holdsWord(text, letters("module"), letters("'\"/")) ||
    holdsWord(text, letters("global"), letters("{/")) ||
    holdsWord(text, letters("export"), null)
  );
}

function namesWhatLoadsModulesInStatements(text: Bytes): boolean {
  "use inline";
  return holdsWord(text, letters("import"), NOTHING) || holdsWord(text, letters("require"), letters("(/"));
}

function skipString(text: Bytes, at: usize): usize | null {
  const ends = fourBytes(text[at], ch("\\"), 10, 13);
  let at2: usize = at + 1;
  for (;;) {
    if (at2 > text.length) return null;
    const index = indexOfAny(cut(text, at2), ends);
    if (index === null) return null;
    at2 += index;
    const byte = text[at2];
    if (byte === ch("\\")) {
      at2 += 2;
    } else {
      if (isLineEnd(byte)) return null;
      return at2 + 1;
    }
  }
}

function skipTemplateText(text: Bytes, at: usize): [usize, boolean] | null {
  for (;;) {
    if (at > text.length) return null;
    const index: usize | null = indexOfAny(cut(text, at), letters("`\\$"));
    if (index === null) return null;
    at += index;
    const c = text[at];
    if (c === ch("\\")) {
      at += 2;
    } else {
      if (c === ch("`")) return [at + 1, false];
      const at2 = at + 1;
      if (at2 < text.length && text[at2] === ch("{")) return [at + 2, true];
      at++;
    }
  }
}

function skipRegularExpression(text: Bytes, at: usize): usize | null {
  let at2: usize = at + 1;
  let isInClass: boolean = false;
  outer: for (;;) {
    if (at2 >= text.length) return null;
    const byte = text[at2];
    matched: {
      switch (byte) {
        case ch("\\"):
          at2++;
          break matched;
        case ch("["):
          isInClass = true;
          break matched;
        case ch("]"):
          isInClass = false;
          break matched;
        case ch("/"):
          if (!isInClass) break outer;
          break;
      }
      if (isLineEnd(byte)) return null;
    }
    at2++;
  }
  at2++;
  for (;;) {
    if (!(at2 < text.length && isNameByte(text[at2]))) break;
    at2++;
  }
  return at2;
}

export function findEndOfBlock(text: Bytes, open: usize): usize | null {
  let at: usize = open + 1;
  let depth: u32 = 1;
  const depthsAroundHoles = pinned(new Vec<u32>());
  let endOfLastComment: usize = at;
  for (;;) {
    if (at > text.length) return null;
    const index: usize | null = indexOfAny(cut(text, at), letters("{}'\"`/"));
    if (index === null) return null;
    at += index;
    switch (text[at]) {
      case ch("{"):
        depth = (depth + 1) >>> 0;
        at++;
        break;
      case ch("}"): {
        depth = (depth - 1) >>> 0;
        at++;
        if (depth > 0) continue;
        const depthAround: u32 | null = depthsAroundHoles.length > 0 ? depthsAroundHoles.pop() : null;
        if (depthAround === null) {
          const close = at - 1;
          return !namesWhatLoadsModules(cut(text, open, close)) ? close : null;
        }
        const templateText: [usize, boolean] | null = skipTemplateText(text, at);
        if (templateText === null) return null;
        const [end, opensHole] = templateText;
        at = end;
        depth = depthAround;
        if (opensHole) {
          depthsAroundHoles.push(depthAround);
          depth = 1;
        }
        break;
      }
      case ch("'"):
      case ch('"'): {
        const textSkipString: usize | null = skipString(text, at);
        if (textSkipString === null) return null;
        at = textSkipString;
        break;
      }
      case ch("`"): {
        const x = skipTemplateText(text, at + 1);
        if (x === null) return null;
        const [end, opensHole] = x;
        at = end;
        if (opensHole) {
          depthsAroundHoles.push(depth);
          depth = 1;
        }
        break;
      }
      default: {
        const at2 = at + 1;
        if (at2 < text.length && text[at2] === ch("/")) {
          const x = indexOfAny(cut(text, at + 2), letters("\n\r"));
          if (x === null) return null;
          at += 2 + x;
          endOfLastComment = at;
        } else if (at2 < text.length && text[at2] === ch("*")) {
          const x = indexOf(cut(text, at + 2), letters("*/"));
          if (x === null) return null;
          at += 4 + x;
          endOfLastComment = at;
        } else {
          switch (findWhatStandsBefore(cut(text, endOfLastComment, at))) {
            case Before.Operand:
              at++;
              break;
            case Before.Operator: {
              const regularExpression = skipRegularExpression(text, at);
              if (regularExpression === null) return null;
              at = regularExpression;
              break;
            }
            default:
              return null;
          }
        }
      }
    }
  }
}
