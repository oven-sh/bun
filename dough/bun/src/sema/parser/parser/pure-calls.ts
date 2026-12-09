"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { ThrownUsize, at4, positionFrom } from "../../../../rust/lists.ts";
import { Vec, filled, pinned, searchBy, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import {
  hasPrefixWithWordBoundary,
  immutableIndexOfSpaceOrNewlineOrNonAscii,
  indexOfAny,
  isAllWhitespace,
} from "../../../bun-core/string/immutable.ts";
import {
  type CallId,
  type Comment,
  EXPR_ID_NONE,
  type Expr,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  exprIdIsNone,
  exprIdIsSome,
  parenthesesAround_Growable,
} from "../../hir.ts";
import { EXPR_FLAGS_PARENTHESIZED, fileInExprFlags_Growable, fileInSkipTypeAssertions_Growable } from "../../hir/expr-flags.ts";
import type { FileInGrowable } from "../../node.ts";
import { CODE_PRAGMA_NAMES, type CommentMark, CommentMarkKind, codePragmaArgument } from "../pragmas/code-pragmas.ts";

function hasAnnotation(comment: Comment, text: Bytes): boolean {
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
      const all: Lasting<Bytes[]> = [CODE_PRAGMA_NAMES[0], CODE_PRAGMA_NAMES[1], CODE_PRAGMA_NAMES[2], CODE_PRAGMA_NAMES[3]];
      const pragma = positionFrom(0, 4, i => hasPrefixWithWordBoundary(rest, all[i]));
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
  let found: boolean = false;
  for (let item = next(); item !== null; item = next()) {
    if (item.kind === CommentMarkKind.Pure) {
      found = true;
      break;
    }
  }
  return found;
}

function annotatedTokenStarts(comments: Lasting<Comment[]>, text: Bytes): Vec<u32> {
  const starts = pinned(new Vec<u32>());
  for (const comment of comments) {
    const token = comment.nextTokenStart;
    if (!(starts.length > 0 && starts.room[starts.length - 1] === token) && hasAnnotation(comment, text)) starts.push(token);
  }
  return starts.moved();
}

function isChainLink(kind: ExprKind): boolean {
  "use inline";
  switch (kind.kind) {
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
    case ExprKindTag.Call:
    case ExprKindTag.New:
    case ExprKindTag.TaggedTemplate:
    case ExprKindTag.NonNull:
    case ExprKindTag.Instantiation:
      return true;
    default:
      return false;
  }
}

function previousLink(file: FileInGrowable, link: ExprId): ExprId | null {
  if (link >= file.exprs.length) return null;
  const kind = file.exprs.room[link].kind;
  let previous: ExprId;
  matched: {
    let call: CallId;
    switch (kind.kind) {
      case ExprKindTag.Call:
        call = kind.value;
        break;
      case ExprKindTag.New:
        call = kind.value;
        break;
      case ExprKindTag.TaggedTemplate:
        call = kind.value;
        break;
      case ExprKindTag.Dot:
        previous = kind.obj;
        break matched;
      case ExprKindTag.Index:
        previous = kind.obj;
        break matched;
      case ExprKindTag.NonNull:
        previous = kind.value;
        break matched;
      case ExprKindTag.Instantiation:
        previous = kind.expr;
        break matched;
      default:
        return null;
    }
    if (call >= file.calls.length) return null;
    previous = file.calls.room[call].callee;
  }
  const isInParentheses = (fileInExprFlags_Growable(file, previous) & EXPR_FLAGS_PARENTHESIZED) !== 0;
  return exprIdIsSome(previous) && !isInParentheses ? previous : null;
}

function markChain(file: FileInGrowable, chainEnd: ExprId): void {
  let link: ExprId = chainEnd;
  for (;;) {
    const exprKind = link < file.exprs.length ? file.exprs.room[link].kind : null;
    if (!(exprKind !== null && (exprKind.kind === ExprKindTag.NonNull || exprKind.kind === ExprKindTag.Instantiation))) break;
    const inner =
      exprKind.kind === ExprKindTag.NonNull ? exprKind.value : exprKind.kind === ExprKindTag.Instantiation ? exprKind.expr : unreachable();
    link = inner;
  }
  const exprKind = link < file.exprs.length ? file.exprs.room[link].kind : null;
  if (!(exprKind !== null && (exprKind.kind === ExprKindTag.Call || exprKind.kind === ExprKindTag.New))) return;
  for (;;) {
    const exprKind = link < file.exprs.length ? file.exprs.room[link].kind : null;
    if (exprKind !== null && (exprKind.kind === ExprKindTag.Call || exprKind.kind === ExprKindTag.New)) {
      const call = exprKind.value;
      if (call < file.calls.length) file.calls.room[call] = file.calls.room[call].withIsPure(true);
    }
    const previous = previousLink(file, link);
    if (previous !== null) link = previous;
    else return;
  }
}

function startWithParentheses(file: FileInGrowable, e: ExprId): u32 {
  const all = parenthesesAround_Growable(file, e);
  if (all.length > 0) {
    const outermost = all[all.length - 1];
    return outermost[1];
  }
  return e < file.exprs.length ? file.exprs.room[e].pos : 0;
}

function operandOfLeadingCast(file: FileInGrowable, text: Bytes, cast: Expr): ExprId | null {
  const kind = cast.kind;
  if (!(kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.AsConst)) return null;
  const operand = kind.kind === ExprKindTag.As ? kind.expr : kind.kind === ExprKindTag.AsConst ? kind.value : unreachable();
  const at = cast.pos;
  const isLeading = at < text.length && text[at] === ch("<") && cast.pos < startWithParentheses(file, operand);
  return isLeading ? operand : null;
}

export function markPureCalls(file: FileInGrowable, text: Bytes): void {
  if (file.calls.length === 0) return;
  const starts = pinned(annotatedTokenStarts(file.comments.all(), text));
  if (starts.length === 0) return;
  const chainEnds = pinned(vecOf(filled<u32>(starts.length, EXPR_ID_NONE)));
  const startsBehindCasts = pinned(new Vec<u32>());
  const all = file.exprs.all();
  for (let index = 0; index < all.length; index++) {
    const expr = all[index];
    if (isChainLink(expr.kind)) {
      const at = searchBy(starts.all(), x => orderOf(x, expr.pos));
      if (!(at instanceof ThrownUsize)) chainEnds.room[at] = index >>> 0;
    } else {
      const operand = operandOfLeadingCast(file, text, expr);
      if (operand !== null) {
        startsBehindCasts.push(startWithParentheses(file, operand));
        const at = searchBy(starts.all(), x => orderOf(x, expr.pos));
        if (!(at instanceof ThrownUsize)) chainEnds.room[at] = fileInSkipTypeAssertions_Growable(file, operand);
      }
    }
  }
  const fileAll = file.parens.all();
  for (const [inner, open] of fileAll) {
    const at = searchBy(starts.all(), x => orderOf(x, open));
    if (!(at instanceof ThrownUsize) && exprIdIsNone(chainEnds.room[at]))
      chainEnds.room[at] = fileInSkipTypeAssertions_Growable(file, inner);
  }
  for (const start of startsBehindCasts.all()) {
    const at = searchBy(starts.all(), x => orderOf(x, start));
    if (!(at instanceof ThrownUsize)) chainEnds.room[at] = EXPR_ID_NONE;
  }
  for (const chainEnd of chainEnds.all()) markChain(file, chainEnd);
}
