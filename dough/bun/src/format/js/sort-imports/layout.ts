"use on demand";
"use among threads";
import { trimAscii, trimAsciiStart } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Vec } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { immutableCountChar, indexOfAny } from "../../../bun-core/string/immutable.ts";
import type { Attached, Comment, Declaration, Model } from "./babel.ts";
import { type Piece, type PieceKind, PieceKindTag, equalsPieceKind } from "./generator.ts";
import { Prop } from "../../../lint/ast/decl.ts";
import { slice } from "../../../lint/ast/index.ts";
import { Span } from "../../../lint/span.ts";
import { tokenLen } from "../../../lint/tokens/index.ts";

/**
 * How the code on both sides of the whitespace `text[from..to]` is laid out: 0 for one line, 1 for two lines, 2 for an
 * empty line between. Returns `null` if it isn't all whitespace.
 */
function layoutGap(text: Bytes, from: u32, to: u32): u8 | null {
  if (!(from <= to && to <= text.length)) return null;
  const gap = cut(text, from, to);
  if (!gap.every(x => x === 32 || x === 9 || x === 10 || x === 13)) return null;
  const char = immutableCountChar(gap, 10);
  const all = " ";
  const count = gap.length - 1;
  const count2 = count + 1;
  const count3 = Math.min(gap.length, count2);
  let count4 = 0;
  for (let i = 0; i < count3; i++) {
    const item = gap[i];
    const item2 = i < count ? gap[1 + i] : all.charCodeAt(i - count);
    if (!(item === 13 && item2 !== 10)) continue;
    count4++;
  }
  const breaks = char + count4;
  return Math.min(breaks, 2);
}

/**
 * True if the imports `source` and `printed` have the same tokens, apart from a `,` before a `}` and a `;` at the
 * end. Neither contains comments.
 */
function hasSameTokens(source: Bytes, printed: Bytes): boolean {
  const source2 = trimAsciiStart(source);
  const printed2 = trimAsciiStart(printed);
  let source3 = source2;
  let printed3 = printed2;
  for (;;) {
    const x = source3;
    const x2 = printed3;
    if ((x.length === 0 && x2.length === 0) || (x.length === 0 && x2.length === 1 && x2[0] === ch(";"))) return true;
    if (x.length >= 1 && (x[0] === ch('"') || x[0] === ch("'")) && x2.length >= 1 && x[0] === x2[0]) {
      const len = tokenLen(source3);
      const bytes = len <= source3.length ? cut(source3, 0, len) : null;
      const bytes2 = len <= printed3.length ? cut(printed3, 0, len) : null;
      if (!(bytes === null || bytes2 === null ? bytes === null && bytes2 === null : isSame(bytes, bytes2))) return false;
      source3 = cut(source3, len);
      printed3 = cut(printed3, len);
    } else {
      done2: {
        if (x.length >= 1 && x2.length >= 1) {
          const a = x[0];
          const restSource = cut(x, 1);
          const b = x2[0];
          const restPrinted = cut(x2, 1);
          if (a === b) {
            source3 = restSource;
            printed3 = restPrinted;
            break done2;
          }
        }
        if (!(x.length >= 1 && x[0] === ch(",") && x2.length >= 1 && x2[0] === ch("}"))) return false;
        const rest = cut(x, 1);
        if (!startsWithText(trimAsciiStart(rest), "}")) return false;
        source3 = rest;
      }
    }
    const next = trimAsciiStart(printed3);
    source3 = trimAsciiStart(source3);
    printed3 = next;
  }
}

/**
 * True if formatting `newText` gives the same output as formatting `model`'s file.
 *
 * - The two are identical up to `from`.
 * - `pieces` are `newText`'s statements and comments from `newFrom` to `newRestStart`.
 * - From `newRestStart` on, `newText` is the file's text from `model.restStart`.
 */
export function isUnchanged(
  model: Pinned<Model>,
  from: u32,
  newText: Bytes,
  newFrom: u32,
  pieces: Lasting<Piece[]>,
  newRestStart: u32,
): boolean {
  if (!model.isContiguous) return false;
  const text = model.text;
  const found = pieces.some(item => {
    const kind = item.kind;
    return kind.kind === PieceKindTag.Comment && isText(trimAscii(model.commentValue(kind.value)), "prettier-ignore");
  });
  // The file's pieces, in order.
  const interpreter = model.interpreter;
  const all: Lasting<[Span, Attached][]> = interpreter !== null ? [interpreter] : [];
  const directives = model.directives.all();
  const declarations = model.declarations.all();
  const vec: Pinned<Vec<[PieceKind, Span]>> = new Vec<[PieceKind, Span]>();
  for (const item of all) {
    const pieceKind: PieceKind = { kind: PieceKindTag.Interpreter };
    const item2 = item[0];
    if (item2.start < from) continue;
    vec.push([pieceKind, item2]);
  }
  for (let i = 0; i < directives.length; i++) {
    const pieceKind: PieceKind = { kind: PieceKindTag.Directive, value: i >>> 0 };
    const span = directives[i].span;
    if (span.start < from) continue;
    vec.push([pieceKind, span]);
  }
  for (let item = 0; item < declarations.length; item++) {
    const f = (given: [usize, Pinned<Declaration>]): [PieceKind, Span] | null => {
      const index = given[0];
      const span = given[1].span;
      if (span === null) return null;
      return [{ kind: PieceKindTag.Import, value: index >>> 0 }, span];
    };
    const pieceKind = f([item, declarations[item]]);
    if (pieceKind === null) continue;
    if (pieceKind[1].start < from) continue;
    vec.push(pieceKind);
  }
  let statements = vec.all();
  const modelComments = model.comments.all();
  const vec2: Pinned<Vec<[usize, Comment]>> = new Vec<[usize, Comment]>();
  for (let item = 0; item < modelComments.length; item++) {
    const modelComment = modelComments[item];
    if (modelComment.span.start < from) continue;
    vec2.push([item, modelComment]);
  }
  let comments = vec2.all();
  let end: u32 = from;
  let newEnd: u32 = newFrom;
  let isFirst: boolean = from === model.textStart();
  for (const piece of pieces) {
    const left = comments;
    const nextComment: u32 | null = left.length > 0 ? left[0][1].span.start : null;
    let kind: PieceKind;
    let span: Span;
    done: {
      if (statements.length > 0) {
        const statement = statements[0];
        if (nextComment === null || statement[1].start < nextComment) {
          // A comment inside a statement.
          if (nextComment !== null && nextComment < statement[1].end) return false;
          if (statements.length > 0) statements = subarray(statements, 1);
          kind = statement[0];
          span = statement[1];
          break done;
        }
      }
      const left = comments;
      if (left.length > 0) comments = subarray(left, 1);
      if (left.length > 0) {
        const id = left[0][0];
        const comment = left[0][1];
        kind = { kind: PieceKindTag.Comment, value: id >>> 0 };
        span = comment.span;
      } else {
        return false;
      }
    }
    if (!equalsPieceKind(kind, piece.kind)) return false;
    const gap = layoutGap(text, end, span.start);
    const newGap = layoutGap(newText, newEnd, piece.start);
    if (gap === null || newGap === null || (gap !== newGap && !isFirst)) return false;
    isFirst = false;
    const source = slice(model.file, span);
    const printed = piece.start <= piece.end && piece.end <= newText.length ? cut(newText, piece.start, piece.end) : NOTHING;
    let isSame2: boolean;
    switch (kind.kind) {
      case PieceKindTag.Import: {
        const index = kind.value;
        const attributes = model.declarations.room[index].import_.attributes();
        let isBroken: boolean;
        if (attributes !== null) {
          const entries = attributes.entries().first(Prop);
          const first = entries !== null ? entries.span().start : attributes.bracesSpan().end;
          isBroken = indexOfAny(slice(model.file, Span.new(attributes.bracesSpan().start, first)), letters("\n\r")) !== null;
        } else {
          isBroken = false;
        }
        isSame2 = isSame(source, printed) || (!found && !isBroken && hasSameTokens(source, printed));
        break;
      }
      case PieceKindTag.Directive:
        isSame2 = isSame(source, printed) || (!found && hasSameTokens(source, printed));
        break;
      case PieceKindTag.Interpreter:
      case PieceKindTag.Comment:
        isSame2 = isSame(source, printed);
        break;
    }
    if (!isSame2) return false;
    const next = piece.end;
    end = span.end;
    newEnd = next;
  }
  const left = statements;
  if (left.length > 0) statements = subarray(left, 1);
  if (left.length > 0) return false;
  const left2 = comments;
  if (left2.length > 0) comments = subarray(left2, 1);
  if (left2.length > 0) return false;
  const gap = layoutGap(text, end, model.restStart);
  const newGap = layoutGap(newText, newEnd, newRestStart);
  return gap !== null && newGap !== null && (gap === newGap || model.restStart >= text.length);
}
