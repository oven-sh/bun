"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, startsWithText } from "../../rust/bytes.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar, immutableLastIndexOfChar, indexOfAny, indexOfCharPos, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { startsWithLineBreak } from "../bun-core/string/index.ts";

/** `path.posix.dirname(path)` of any text. */
function posixDirname(path: Bytes): Bytes {
  const hasRoot = startsWithText(path, "/");
  let isAfterName: boolean = false;
  const end = path.length;
  for (let at = end - 1; at >= 1; at--) {
    if (path[at] !== ch("/")) {
      isAfterName = true;
    } else if (isAfterName) {
      if (hasRoot && at === 1) return letters("//");
      return cut(path, 0, at);
    }
  }
  if (hasRoot) return letters("/");
  return letters(".");
}

/** Where a byte is next. What was found serves every later question that starts before it, so `{{{{..\}` is linear. */
class Next implements Value {
  constructor(
    public byte: u8,
    /** From where it was last looked for, and where it was found. */
    public last: [usize, usize | null] | null,
  ) {}

  static new(byte: u8): Next {
    return new Next(byte, null);
  }

  indexFrom(this: Pinned<Next>, text: Bytes, from: usize): usize | null {
    const x = this.last;
    if (x !== null) {
      const [lookedFrom, found] = x;
      if (from >= lookedFrom && (found === null || found >= from)) return found;
    }
    const found = indexOfCharPos(text, this.byte, from);
    this.last = [from, found];
    return found;
  }
}

/** Where the line ends that `from` is in. */
function endOfLine(text: Bytes, from: usize): usize {
  let at: usize = from;
  while (at < text.length && !startsWithLineBreak(cut(text, at))) at++;
  return at;
}

/** The package `is-extglob` 2.1.1: `/(\\).|([@?!+*]\(.*\))/` */
function isExtglob(text: Bytes): boolean {
  const closes = pinned(Next.new(ch(")")));
  // Where the line ends in which a `)` was last looked for.
  let lineEnd: usize | null = null as usize | null;
  let at: usize = 0;
  for (;;) {
    if (at >= text.length) break;
    const byte = text[at];
    const from = at + 1;
    const after = from <= text.length ? cut(text, from) : NOTHING;
    switch (byte) {
      case ch("\\"):
        if (after.length >= 1 && !startsWithLineBreak(after)) {
          // `.` does not match a line terminator.
          at += 2;
          continue;
        }
        break;
      case ch("@"):
      case ch("?"):
      case ch("!"):
      case ch("+"):
      case ch("*"):
        if (after.length >= 1 && after[0] === ch("(")) {
          const inside = at + 2;
          const end = lineEnd !== null && lineEnd >= inside ? lineEnd : endOfLine(text, inside);
          lineEnd = end;
          const indexFrom = closes.indexFrom(text, inside);
          if (indexFrom !== null && indexFrom < end) return true;
          at++;
          continue;
        }
        break;
    }
    at++;
  }
  return false;
}

/** The package `is-glob` 4.0.3, strict. */
export function isGlob(text: Bytes): boolean {
  if (text.length === 0) return false;
  if (isExtglob(text) || text[0] === ch("!")) return true;
  // `null`: not looked for yet. `Some(None)`: there is none.
  let pipe: usize | null | undefined = undefined;
  let closeSquare: usize | null | undefined = undefined;
  let closeCurly: usize | null | undefined = undefined;
  let closeParen: usize | null | undefined = undefined;
  let backslash: usize | null | undefined = undefined;
  const squares = pinned(Next.new(ch("]")));
  const curlies = pinned(Next.new(ch("}")));
  const parens = pinned(Next.new(ch(")")));
  const pipes = pinned(Next.new(ch("|")));
  const backslashes = pinned(Next.new(ch("\\")));
  let index: usize = 0;
  while (index < text.length) {
    const byte = text[index];
    if (byte === ch("*")) return true;
    const at = index + 1;
    if (at < text.length && text[at] === ch("?") && (byte === 93 || byte === 46 || byte === 43 || byte === 41)) return true;
    if (!(closeSquare !== undefined && closeSquare === null) && byte === ch("[")) {
      const at = index + 1;
      if (!(at < text.length && text[at] === ch("]"))) {
        const x: usize | null | undefined = closeSquare;
        const x2: usize | null = x !== undefined ? x : null;
        if (x2 === null || x2 < index) closeSquare = squares.indexFrom(text, index);
        if (closeSquare !== undefined && closeSquare !== null && closeSquare > index) {
          if (backslash !== undefined && backslash === null) return true;
          const x: usize | null | undefined = backslash;
          const x2: usize | null = x !== undefined ? x : null;
          if (x2 !== null && x2 > closeSquare) return true;
          backslash = backslashes.indexFrom(text, index);
          const x3: usize | null | undefined = backslash;
          const backslash2: usize | null = x3 !== undefined ? x3 : null;
          if (backslash2 === null || backslash2 > closeSquare) return true;
        }
      }
    }
    if (!(closeCurly !== undefined && closeCurly === null) && byte === ch("{")) {
      const at = index + 1;
      if (!(at < text.length && text[at] === ch("}"))) {
        closeCurly = curlies.indexFrom(text, index);
        const close: usize | null | undefined = closeCurly;
        if (close !== undefined && close !== null && close > index) {
          backslash = backslashes.indexFrom(text, index);
          const x: usize | null | undefined = backslash;
          const backslash2: usize | null = x !== undefined ? x : null;
          if (backslash2 === null || backslash2 > close) return true;
        }
      }
    }
    if (!(closeParen !== undefined && closeParen === null) && byte === ch("(")) {
      const at = index + 1;
      if (at < text.length && text[at] === ch("?")) {
        const at2 = index + 2;
        if (at2 < text.length && (text[at2] === 58 || text[at2] === 33 || text[at2] === 61)) {
          const at = index + 3;
          if (!(at < text.length && text[at] === ch(")"))) {
            closeParen = parens.indexFrom(text, index);
            const close: usize | null | undefined = closeParen;
            if (close !== undefined && close !== null && close > index) {
              backslash = backslashes.indexFrom(text, index);
              const x: usize | null | undefined = backslash;
              const backslash2: usize | null = x !== undefined ? x : null;
              if (backslash2 === null || backslash2 > close) return true;
            }
          }
        }
      }
    }
    if (!(pipe !== undefined && pipe === null) && byte === ch("(")) {
      const at = index + 1;
      if (!(at < text.length && text[at] === ch("|"))) {
        const x: usize | null | undefined = pipe;
        const x2: usize | null = x !== undefined ? x : null;
        if (x2 === null || x2 < index) pipe = pipes.indexFrom(text, index);
        if (pipe !== undefined && pipe !== null) {
          const at = pipe + 1;
          if (!(at < text.length && text[at] === ch(")"))) {
            closeParen = parens.indexFrom(text, pipe);
            const close: usize | null | undefined = closeParen;
            if (close !== undefined && close !== null && close > pipe) {
              backslash = backslashes.indexFrom(text, pipe);
              const x: usize | null | undefined = backslash;
              const backslash2: usize | null = x !== undefined ? x : null;
              if (backslash2 === null || backslash2 > close) return true;
            }
          }
        }
      }
    }
    if (byte === ch("\\")) {
      const at = index + 1;
      const closes =
        at < text.length && text[at] === ch("{")
          ? curlies
          : at < text.length && text[at] === ch("(")
            ? parens
            : at < text.length && text[at] === ch("[")
              ? squares
              : null;
      // The `\\` and one UTF-16 unit.
      const at2 = index + 1;
      index +=
        at2 >= text.length || (at2 < text.length && text[at2] < 192) ? 2 : at2 < text.length && text[at2] >= 224 && text[at2] < 240 ? 4 : 3;
      const found = closes !== null ? closes.indexFrom(text, index) : null;
      if (found !== null) index = found + 1;
      if (index < text.length && text[index] === ch("!")) return true;
    } else {
      index++;
    }
  }
  return false;
}

/** `isGlobby` of the package `glob-parent`. */
function isGlobby(text: Bytes): boolean {
  // `/\([^()]+$/`
  const open = immutableLastIndexOfChar(text, ch("("));
  if (open !== null && open + 1 < text.length && !containsChar(cut(text, open), ch(")"))) return true;
  if (text.length > 0 && (text[0] === 123 || text[0] === 91)) return true;
  // `/[^\\][{[]/`
  let from: usize = 1;
  while (from <= text.length) {
    const rest = cut(text, from);
    const index = indexOfAny(rest, letters("{["));
    if (index === null) break;
    if (text[from + index - 1] !== ch("\\")) return true;
    from += index + 1;
  }
  return isGlob(text);
}

/** The package `glob-parent` 6.0.2: the directory that everything a pattern matches is in. `.` if there is none. */
export function globParent(pattern: Bytes): Buf {
  const text = pinned(Buf.of(pattern));
  // `isEnclosure`
  const open =
    text.length > 0 && text.room[text.length - 1] === ch("}")
      ? indexOfCharUsize(text.bytes(), ch("{"))
      : text.length > 0 && text.room[text.length - 1] === ch("]")
        ? indexOfCharUsize(text.bytes(), ch("["))
        : null;
  if (open !== null && containsChar(cut(text.room, open + 1, text.length - 1), ch("/"))) text.push(ch("/"));
  text.push(ch("a"));
  let parent = text.bytes();
  for (;;) {
    parent = posixDirname(parent);
    if (!isGlobby(parent)) break;
  }
  // `/\\([!*?|[\](){}])/g`
  const out = pinned(new Buf(parent.length));
  let at: usize = 0;
  while (at < parent.length) {
    if (parent[at] === ch("\\")) {
      const at2 = at + 1;
      if (at2 < parent.length && containsChar(letters("!*?|[](){}"), parent[at2])) at++;
    }
    out.push(parent[at]);
    at++;
  }
  return out.moved();
}
