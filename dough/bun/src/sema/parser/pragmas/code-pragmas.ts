"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText } from "../../../../rust/bytes.ts";
import { at4, positionFrom, with4 } from "../../../../rust/lists.ts";
import { ch, letters } from "dough";
import {
  hasPrefixWithWordBoundary,
  immutableIndexOfSpaceOrNewlineOrNonAscii,
  indexOfAny,
  isAllWhitespace,
} from "../../../bun-core/string/immutable.ts";
import { endOfRun, isWhitespace } from "../../../bun-core/string/index.ts";
import { ATOM_NONE, type SemaAtom } from "../../atom.ts";
import { skipTrivia } from "../../check/spans.ts";
import { type Comment, ExprKindTag, JsxPragmas, PropKind, propIdFrom, typeNodeIdFrom } from "../../hir.ts";
import type { FileInGrowable } from "../../node.ts";
import { lineEndPos } from "../pragmas.ts";

export const CODE_PRAGMA_NAMES: [Bytes, Bytes, Bytes, Bytes] = [
  letters("jsx"),
  letters("jsxFrag"),
  letters("jsxRuntime"),
  letters("jsxImportSource"),
];

export const enum CommentMarkKind {
  Pure,
  Pragma,
}
export type CommentMark =
  { readonly kind: CommentMarkKind.Pure } | { readonly kind: CommentMarkKind.Pragma; readonly first: usize; readonly second: Bytes };

export function codeJsxPragmas(text: Bytes, file: FileInGrowable, intern: (a: Bytes) => SemaAtom): JsxPragmas {
  let arguments_: [Bytes, Bytes, Bytes, Bytes] = [NOTHING, NOTHING, NOTHING, NOTHING];
  for (const comment of file.comments.all()) {
    let isInTag: boolean | null = null;
    const isBlock = comment.isBlock;
    const closing = isBlock ? 2 : 0;
    const from = comment.pos + 2;
    const to = Math.max(comment.end - closing, 0);
    let rest: Bytes = from <= to && to <= text.length ? cut(text, from, to) : NOTHING;
    let isFirstSign: boolean = true;
    const next = (): CommentMark | null => {
      for (;;) {
        const sign = indexOfAny(rest, letters("@#"));
        if (sign === null) break;
        const mayBePure = isBlock || (isFirstSign && isAllWhitespace(cut(rest, 0, sign)));
        isFirstSign = false;
        rest = cut(rest, sign + 1);
        if (mayBePure && hasPrefixWithWordBoundary(rest, letters("__PURE__"))) return { kind: CommentMarkKind.Pure };
        const bytess: Lasting<Bytes[]> = [CODE_PRAGMA_NAMES[0], CODE_PRAGMA_NAMES[1], CODE_PRAGMA_NAMES[2], CODE_PRAGMA_NAMES[3]];
        const pragma = positionFrom(0, 4, i => hasPrefixWithWordBoundary(rest, bytess[i]));
        if (pragma !== null) {
          const nameLen = at4(CODE_PRAGMA_NAMES, pragma).length;
          const argument = codePragmaArgument(cut(rest, nameLen));
          if (argument !== null) {
            rest = cut(rest, nameLen + argument.length);
            return { kind: CommentMarkKind.Pragma, first: pragma, second: argument };
          }
        } else {
          const url = stripPrefix(rest, " sourceMappingURL=");
          if (url !== null) rest = cut(url, immutableIndexOfSpaceOrNewlineOrNonAscii(url, 0) ?? url.length);
        }
      }
      return null;
    };
    for (let mark = next(); mark !== null; mark = next()) {
      const commentMark = mark;
      if (commentMark.kind !== CommentMarkKind.Pragma) continue;
      const { first: pragma, second: argument } = commentMark;
      if (isInTag === null) isInTag = standsInTag(text, file, comment);
      if (isInTag) break;
      arguments_ = with4(arguments_, pragma, argument);
    }
  }
  const [factory, fragmentFactory, runtime, importSource]: [Bytes, Bytes, Bytes, Bytes] = arguments_;
  let classic: boolean | null;
  let isDevelopment: boolean | null;
  if (isText(runtime, "classic") || isText(runtime, "react")) {
    classic = true;
    isDevelopment = null;
  } else if (isText(runtime, "automatic")) {
    classic = false;
    isDevelopment = null;
  } else if (isText(runtime, "react-jsx")) {
    classic = false;
    isDevelopment = false;
  } else if (isText(runtime, "react-jsxdev")) {
    classic = false;
    isDevelopment = true;
  } else {
    classic = null;
    isDevelopment = null;
  }
  const argument = codeFactory(factory);
  const x = argument.length === 0 ? ATOM_NONE : intern(argument);
  const argument2 = codeFactory(fragmentFactory);
  const x2 = argument2.length === 0 ? ATOM_NONE : intern(argument2);
  const importSourceX = importSource.length === 0;
  return new JsxPragmas(
    classic,
    isDevelopment,
    /* factory */ x,
    /* fragmentFactory */ x2,
    importSourceX ? ATOM_NONE : intern(importSource),
  );
}

function standsInTag(text: Bytes, file: FileInGrowable, comment: Comment): boolean {
  if (comment.prevTokenEnd === 0) return false;
  let innermost: [u32, boolean] = [0, false];
  for (const expr of file.exprs.all()) {
    const kind = expr.kind;
    if (kind.kind !== ExprKindTag.Jsx) continue;
    const element = kind.value;
    const jsx = file.jsx.room[element];
    const open = expr.pos;
    const close = Math.max(jsx.openingEnd - 1, 0);
    if (innermost[0] <= open && open < comment.pos && comment.end <= close) innermost = [open, true];
    if (jsx.closePos !== 0xffffffff) {
      const open = jsx.closePos;
      const close = Math.max(jsx.end - 1, 0);
      if (innermost[0] <= open && open < comment.pos && comment.end <= close) innermost = [open, true];
    }
    const [from, to]: [usize, usize] = jsx.typeArgs.range();
    if (from < to) {
      const last = typeNodeIdFrom(file.ids.room[to - 1 - 0]);
      const open = skipTrivia(text, file.exprs.room[jsx.tag].end);
      let close: usize = skipTrivia(text, file.types.room[last].end);
      for (;;) {
        if (!(close < text.length && (text[close] === 41 || text[close] === 44))) break;
        close = skipTrivia(text, close + 1);
      }
      const open2 = open >>> 0;
      const close2 = close >>> 0;
      if (innermost[0] <= open2 && open2 < comment.pos && comment.end <= close2) innermost = [open2, false];
    }
    const fromStart = jsx.attrs.start;
    const end = (jsx.attrs.start + jsx.attrs.len) >>> 0;
    for (let i = fromStart; i < end; i++) {
      const attribute = file.props.room[propIdFrom(i)];
      if (attribute.kind === PropKind.Spread) {
        const open = attribute.start;
        const close = Math.max(attribute.end - 1, 0);
        if (innermost[0] <= open && open < comment.pos && comment.end <= close) innermost = [open, false];
      }
    }
  }
  const all = file.jsxExpressions.all();
  for (const [, open, end] of all) {
    const close = Math.max(end - 1, 0);
    if (innermost[0] <= open && open < comment.pos && comment.end <= close) innermost = [open, false];
  }
  return innermost[1];
}

export function codePragmaArgument(rest: Bytes): Bytes | null {
  const start = endOfRun(rest, 0, isWhitespace);
  if (start === 0) return null;
  const end = endOfRun(rest, start, c => !isWhitespace(c));
  return cut(rest, start, end);
}

function codeFactory(argument: Bytes): Bytes {
  "use inline";
  const name = cut(argument, 0, lineEndPos(argument, 0));
  if (name.every(x => x === ch("."))) return NOTHING;
  return name;
}
