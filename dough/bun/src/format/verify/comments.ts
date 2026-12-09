"use on demand";
"use among threads";
import { Buf, stripPrefix, stripSuffix, trimAsciiEnd, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiAlphanumeric, isSame, startsWithText } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { isAsciiCode } from "../../../rust/formatting.ts";
import { allFrom } from "../../../rust/lists.ts";
import { Vec, isSameList, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, indexOf, indexOfAny } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { sortSlice_VecU8AndU32 } from "../../collections/index-sort.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { Difference, ThrownVerifyDifference } from "../verify.ts";
import { isModule } from "../../lint/ast/index.ts";
import type { File } from "../../lint/runner.ts";
import { type TokensToken, comments } from "../../lint/tokens/index.ts";
import { Split } from "../../model/core/slice/iter.ts";
import type { Comment } from "../../sema/hir.ts";

function commentsTextOf(text: Bytes, comment: Comment): Bytes {
  "use inline";
  return comment.pos <= comment.end && comment.end <= text.length ? cut(text, comment.pos, comment.end) : NOTHING;
}

function commentsIsSame(before: Bytes, after: Bytes): boolean {
  if (isSame(before, after)) return true;
  let rest: Bytes | null = before;
  const next = (): Bytes | null => {
    const text = rest;
    if (text === null) return null;
    const at = indexOfAny(text, letters("\n\r"));
    if (at === null) {
      rest = null;
      return text;
    }
    const len = startsWithText(cut(text, at), "\r\n") ? 2 : 1;
    rest = cut(text, at + len);
    return cut(text, 0, at);
  };
  let rest2: Bytes | null = after;
  const next2 = (): Bytes | null => {
    const text = rest2;
    if (text === null) return null;
    const at = indexOfAny(text, letters("\n\r"));
    if (at === null) {
      rest2 = null;
      return text;
    }
    const len = startsWithText(cut(text, at), "\r\n") ? 2 : 1;
    rest2 = cut(text, at + len);
    return cut(text, 0, at);
  };
  const all = pinned(new Vec<Bytes>());
  for (let item = next(); item !== null; item = next()) all.push(trimJsWhitespace(item));
  const vec = pinned(new Vec<Bytes>());
  for (let item = next2(); item !== null; item = next2()) vec.push(trimJsWhitespace(item));
  return isSameList<Bytes>(all.all(), vec.all(), (x, y) => isSame(x, y));
}

/** Compares the comments regardless of order, because their order may change. */
function compareInAnyOrder(before: [Bytes, Lasting<Comment[]>], after: [Bytes, Lasting<Comment[]>]): void {
  "use cold";
  const [text, comments] = before;
  const all = pinned(new Vec<[Pinned<Buf>, u32]>());
  all.reserve(comments.length);
  for (const comment of comments) {
    let rest: Bytes | null = commentsTextOf(text, comment);
    const next = (): Bytes | null => {
      const text = rest;
      if (text === null) return null;
      const at = indexOfAny(text, letters("\n\r"));
      if (at === null) {
        rest = null;
        return text;
      }
      const len = startsWithText(cut(text, at), "\r\n") ? 2 : 1;
      rest = cut(text, at + len);
      return cut(text, 0, at);
    };
    const out = pinned(new Buf());
    let count = 0;
    for (let i = next(); i !== null; i = next()) {
      const i2 = count++;
      const it = trimJsWhitespace(i);
      if (i2 > 0) out.push(ch("\n"));
      out.add(it);
    }
    all.push([out, comment.pos]);
  }
  sortSlice_VecU8AndU32(all.all());
  const [afterText, afterComments] = after;
  const vec = pinned(new Vec<[Pinned<Buf>, u32]>());
  vec.reserve(afterComments.length);
  for (const afterComment of afterComments) {
    let rest: Bytes | null = commentsTextOf(afterText, afterComment);
    const next = (): Bytes | null => {
      const text = rest;
      if (text === null) return null;
      const at = indexOfAny(text, letters("\n\r"));
      if (at === null) {
        rest = null;
        return text;
      }
      const len = startsWithText(cut(text, at), "\r\n") ? 2 : 1;
      rest = cut(text, at + len);
      return cut(text, 0, at);
    };
    const out = pinned(new Buf());
    let count = 0;
    for (let i = next(); i !== null; i = next()) {
      const i2 = count++;
      const it = trimJsWhitespace(i);
      if (i2 > 0) out.push(ch("\n"));
      out.add(it);
    }
    vec.push([out, afterComment.pos]);
  }
  sortSlice_VecU8AndU32(vec.all());
  const bufs = all.all();
  const vecBufs = vec.all();
  const count = Math.min(bufs.length, vecBufs.length);
  let found: [[Pinned<Buf>, u32], [Pinned<Buf>, u32]] | null = null;
  for (let i = 0; i < count; i++) {
    const buf = bufs[i];
    const y = vecBufs[i];
    if (!isSame(buf[0].bytes(), y[0].bytes())) {
      found = [buf, y];
      break;
    }
  }
  const different: [u32, u32] | null = found !== null ? [found[0][1], found[1][1]] : null;
  const shorter = Math.min(all.length, vec.length);
  if (different !== null) {
    const [x, y] = different;
    throw new ThrownVerifyDifference(Difference.new("a comment", [before[0], x], [after[0], y]));
  }
  if (different === null && all.length === vec.length) return;
  const bytes = before[0];
  const allBufs = all.all();
  const beforeText = before[0];
  const x = shorter < allBufs.length ? allBufs[shorter][1] : beforeText.length >>> 0;
  const afterBytes = after[0];
  const bufs2 = vec.all();
  const text2 = after[0];
  throw new ThrownVerifyDifference(
    Difference.new("the number of comments", [bytes, x], [afterBytes, shorter < bufs2.length ? bufs2[shorter][1] : text2.length >>> 0]),
  );
}

/** The `#!` line of `text`. */
function hashbang(text: Bytes): Bytes {
  if (!startsWithText(text, "#!")) return OF_TEXT_TABLE;
  // U+2028 and U+2029 also end the line.
  const to = indexOfAny(text, letters("\n\r")) ?? text.length;
  const line = to <= text.length ? cut(text, 0, to) : text;
  let best: usize | null = null;
  let top: usize | null = null;
  for (const item of [letters("\xe2\x80\xa8"), letters("\xe2\x80\xa9")] as const) {
    const index = indexOf(line, item);
    if (index === null) continue;
    if (top === null || orderOf(index, top) < 0) {
      best = index;
      top = index;
    }
  }
  const to2 = best ?? line.length;
  return trimAsciiEnd(to2 <= line.length ? cut(line, 0, to2) : line);
}

/**
 * The tree doesn't list HTML-style comments, `<!-- a` and `--> a`. Each one in `file` has to
 * appear somewhere in `after`.
 */
function findHtmlComments(file: File, after: Bytes): void {
  const text = file.hir.text;
  if (!file.isJs || isModule(file) || !(contains(text, letters("<!--")) || contains(text, letters("-->")))) return;
  const iterator = pinned(comments(file));
  let found: TokensToken | null = null;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    if (startsWithText(it.text(), "<!--") || startsWithText(it.text(), "-->")) {
      const comment = trimAsciiEnd(it.text());
      let holds: boolean;
      block: {
        // It only counts at the end of a line.
        let rest = after;
        for (;;) {
          const at = indexOf(rest, comment);
          if (at === null) break;
          const from = at + comment.length;
          rest = from <= rest.length ? cut(rest, from) : NOTHING;
          const len = trimAsciiStart(rest).length;
          if (len === 0 || indexOfAny(cut(rest, 0, rest.length - len), letters("\r\n")) !== null) {
            holds = true;
            break block;
          }
        }
        holds = false;
      }
      if (!holds) {
        found = it;
        break;
      }
    }
  }
  if (found !== null) throw new ThrownVerifyDifference(Difference.new("a comment", [text, found.raw.start], [after, after.length >>> 0]));
}

/** The text between `/**` and `* /`, if `comment` is a JSDoc comment. */
function jsdoc(comment: Bytes): Bytes | null {
  "use inline";
  const rest = stripPrefix(comment, "/**");
  if (rest === null) return null;
  const inner = stripSuffix(rest, "*/");
  return inner !== null && !inner.every(x => x === ch("*")) ? inner : null;
}

/** True if the JSDoc comment has more than a single tag name. One that doesn't can be dropped. */
function hasContent(inner: Bytes): boolean {
  const left = pinned(new Split<u8, Bytes>(inner, it => !(isAsciiAlphanumeric(it) || !isAsciiCode(it)) && it !== ch("@"), false));
  let first: Bytes | null = null;
  for (let next = left.next_2(); next !== null; next = left.next_2()) {
    if (next.length === 0) continue;
    first = next;
    break;
  }
  if (first !== null && first.length >= 1 && first[0] === ch("@")) {
    let bytes: Bytes | null = null;
    for (let next = left.next_2(); next !== null; next = left.next_2()) {
      if (next.length === 0) continue;
      bytes = next;
      break;
    }
    return bytes !== null;
  }
  return first !== null;
}

/** The identifier or keyword right after the comment, or empty if something else follows. */
function wordAfter(text: Bytes, comment: Comment): Bytes {
  const rest = comment.nextTokenStart <= text.length ? cut(text, comment.nextTokenStart) : NOTHING;
  let count = 0;
  for (const item of rest) {
    if (!(isAsciiAlphanumeric(item) || item === 95 || item === 36)) break;
    count++;
  }
  return count <= rest.length ? cut(rest, 0, count) : NOTHING;
}

/**
 * Used when JSDoc comments are formatted. Their content may change, and those without content may
 * be dropped. If none is dropped, each must still precede the same word.
 */
function compareWithoutJsdoc(before: [Bytes, Lasting<Comment[]>], after: [Bytes, Lasting<Comment[]>]): void {
  // The comments that aren't JSDoc, and those that are.
  const [text, comments] = before;
  const yes = pinned(new Vec<Comment>());
  const no = pinned(new Vec<Comment>());
  for (const comment of comments) {
    if (jsdoc(commentsTextOf(text, comment)) === null) yes.push(comment);
    else no.push(comment);
  }
  const [afterText, afterComments] = after;
  const yes2 = pinned(new Vec<Comment>());
  const no2 = pinned(new Vec<Comment>());
  for (const afterComment of afterComments) {
    if (jsdoc(commentsTextOf(afterText, afterComment)) === null) yes2.push(afterComment);
    else no2.push(afterComment);
  }
  const all = no.all();
  let count = 0;
  for (const item of all) {
    const inner = jsdoc(commentsTextOf(before[0], item));
    if (!!(inner !== null && hasContent(inner))) continue;
    count++;
  }
  if (no.length < no2.length || no.length - no2.length > count)
    throw new ThrownVerifyDifference(
      Difference.new("the number of JSDoc comments", [before[0], before[0].length >>> 0], [after[0], after[0].length >>> 0]),
    );
  const noComments = no.all();
  const comments2 = no2.all();
  const count2 = Math.min(noComments.length, comments2.length);
  for (let i = 0; i < count2; i++) {
    const p = noComments[i];
    const q = comments2[i];
    if (no.length !== no2.length) continue;
    const word = wordAfter(before[0], p);
    const word2 = wordAfter(after[0], q);
    if (!isSame(word, word2) && word.length !== 0 && word2.length !== 0)
      throw new ThrownVerifyDifference(Difference.new("what follows a JSDoc comment", [before[0], p.pos], [after[0], q.pos]));
  }
  compareInAnyOrder([before[0], yes.all()], [after[0], yes2.all()]);
}

/** `file` is the program before formatting. `formatsJsdoc` means the `jsdoc` option is set. */
export function compare(file: File, before: [Bytes, Lasting<Comment[]>], after: [Bytes, Lasting<Comment[]>], formatsJsdoc: boolean): void {
  if (!isSame(hashbang(before[0]), hashbang(after[0])))
    throw new ThrownVerifyDifference(Difference.new("the `#!` line", [before[0], 0], [after[0], 0]));
  findHtmlComments(file, after[0]);
  if (formatsJsdoc) {
    compareWithoutJsdoc(before, after);
    return;
  }
  let isSameInOrder = before[1].length === after[1].length;
  if (isSameInOrder) {
    const comments = before[1];
    const afterComments = after[1];
    const count = Math.min(comments.length, afterComments.length);
    isSameInOrder = allFrom(0, count, i =>
      commentsIsSame(commentsTextOf(before[0], comments[i]), commentsTextOf(after[0], afterComments[i])),
    );
  }
  if (isSameInOrder) return;
  compareInAnyOrder(before, after);
}
