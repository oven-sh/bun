"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, isAsciiUpper, isSame } from "../../../../../rust/bytes.ts";
import { holdsFor } from "../../../../../rust/core.ts";
import { ch } from "dough";
import { immutableLastIndexOfChar } from "../../../../bun-core/string/immutable.ts";
import { DedentMode, TagKind } from "../../../ir/element.ts";
import { FormatElementKind, formatElementWillBreak } from "../../../ir/formatter.ts";
import { assignmentLike } from "./assignment.ts";
import { binary, conditionalLike, isBinaryish, sequence } from "./binary.ts";
import type { Emitter } from "./call.ts";
import { emitterClass } from "./class.ts";
import {
  type ExprOptions,
  ExprOptionsKind,
  arrowFunction,
  emitterFunction,
  exprOptionsOfArrow,
  exprOptionsOfFunction,
  typeArguments,
} from "./function.ts";
import { emitterKind, emitterNode, emitterTextOf, giveUp, hasNewline, list, shortcut, slice } from "./index.ts";
import { jsxElement } from "./jsx.ts";
import { array, arrayPattern, objectLike, objectPattern } from "./object.ts";
import { leftEdgeEnd, needsParentheses as parenthesesNeedsParentheses } from "./parentheses.ts";
import {
  align,
  boundary,
  capture,
  dedent,
  emitterElement,
  emitterText,
  emitterToken,
  group,
  groupIf,
  intern,
  isFlat,
  keyword,
  softBlockIndent,
  source,
  sourceOf,
  space,
  tokenIf,
  unbreakable,
  wideSource,
  withoutSoftLines,
} from "./sink.ts";
import { inParenthesesIfBreaks } from "./statement.ts";
import { emitterTy } from "./types.ts";
import { T } from "../lexer.ts";
import { hasPreferredQuotes } from "../parser/index.ts";
import { ESCAPE, K, NONE, PREFIX, STAR, TARGET, kCmp } from "../tree.ts";
import { formatTrimmedNumber } from "../../utils/number.ts";
import { cowDeref_U8s } from "../../../../model/alloc/borrow.ts";
import { isSafeToRecurse } from "../../../../model/core/util.ts";

export function expr(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  switch (node.kind) {
    case K.Ident:
      if (node.op === T.Ident) {
        source(self, node.start, node.end);
        return;
      }
      break;
    case K.This:
    case K.Null:
    case K.Bool:
    case K.Super:
    case K.PrivateName:
    case K.Meta:
      source(self, node.start, node.end);
      return;
    case K.Str:
      emitterString(self, id);
      return;
  }
  compoundExpr(self, id);
}

function compoundExpr(self: Pinned<Emitter>, id: u32): void {
  const needsParentheses = parenthesesNeedsParentheses(self, id);
  tokenIf(self, needsParentheses, "(");
  shortcut(self, id, e => {
    bareExpr(e, id, { kind: ExprOptionsKind.None });
  });
  tokenIf(self, needsParentheses, ")");
}

/** For an expression whose line breaks may belong to the group around it, or whose label matters. */
export function exprWithoutShortcut(self: Pinned<Emitter>, id: u32): void {
  exprWith(self, id, { kind: ExprOptionsKind.None });
}

export function exprWith(self: Pinned<Emitter>, id: u32, options: ExprOptions): void {
  const needsParentheses = parenthesesNeedsParentheses(self, id);
  tokenIf(self, needsParentheses, "(");
  bareExpr(self, id, options);
  tokenIf(self, needsParentheses, ")");
}

function bareExpr(self: Pinned<Emitter>, id: u32, options: ExprOptions): void {
  if (!isSafeToRecurse(self.stack)) {
    giveUp(self);
    return;
  }
  const node = emitterNode(self, id);
  switch (node.kind) {
    case K.Dot:
    case K.Index:
      self.memberExpression(id);
      return;
    case K.Call:
      self.callExpression(id);
      return;
    case K.Ident:
    case K.This:
    case K.Null:
    case K.Bool:
    case K.Super:
    case K.PrivateName:
    case K.Meta:
      source(self, node.start, node.end);
      return;
    case K.Str:
      emitterString(self, id);
      return;
    case K.Num:
      emitterNumber(self, id);
      return;
    case K.Object:
      if (node.has(TARGET)) {
        objectPattern(self, id);
        return;
      }
      objectLike(self, id);
      return;
    case K.Array:
      if (node.has(TARGET)) {
        arrayPattern(self, id);
        return;
      }
      array(self, id);
      return;
    case K.Arrow:
      arrowFunction(self, id, exprOptionsOfArrow(options));
      return;
    case K.Fn:
      emitterFunction(self, id, exprOptionsOfFunction(options));
      return;
    case K.Binary:
    case K.Logical:
      binary(self, id);
      return;
    case K.Unary: {
      const op = node.op;
      const len = op === T.Typeof || op === T.Delete ? 6 : op === T.Void ? 4 : 1;
      source(self, node.start, (node.start + len) >>> 0);
      if (len > 1) space(self);
      expr(self, node.a);
      return;
    }
    case K.Update: {
      const operator = node.op === T.PlusPlus ? "++" : "--";
      tokenIf(self, node.has(PREFIX), operator);
      expr(self, node.a);
      tokenIf(self, !node.has(PREFIX), operator);
      return;
    }
    case K.Assign:
      if (node.has(TARGET)) {
        expr(self, node.a);
        space(self);
        keyword(self, "=");
        expr(self, node.b);
        return;
      }
      assignmentLike(self, id);
      return;
    case K.Cond:
      conditionalLike(self, id, false);
      return;
    case K.Await:
      awaitExpression(self, id);
      return;
    case K.Template:
      templateLiteral(self, id);
      return;
    case K.New:
      self.newExpression(id);
      return;
    case K.As:
    case K.Satisfies:
      asOrSatisfies(self, id);
      return;
    case K.NonNull:
      expr(self, node.a);
      emitterToken(self, "!");
      return;
    case K.Spread:
      emitterToken(self, "...");
      expr(self, node.a);
      return;
    case K.Jsx:
      jsxElement(self, id);
      return;
    case K.Regex:
      wideSource(self, node.start, node.end);
      return;
    case K.BigInt:
      if (emitterTextOf(self, id).some(x => isAsciiUpper(x))) {
        giveUp(self);
        return;
      }
      source(self, node.start, node.end);
      return;
    case K.Tagged:
      expr(self, node.a);
      typeArguments(self, node.b);
      boundary(self);
      expr(self, node.c);
      return;
    case K.Class:
      emitterClass(self, id);
      return;
    case K.Seq:
      sequence(self, id);
      return;
    case K.Yield:
      emitterToken(self, "yield");
      tokenIf(self, node.has(STAR), "*");
      if (node.a !== NONE) {
        space(self);
        if (isBinaryish(self, node.a) && self.isOxfmt) {
          inParenthesesIfBreaks(self, node.a);
          return;
        }
        expr(self, node.a);
        return;
      }
      return;
    case K.ImportCall:
      self.importExpression(id);
      return;
    default:
      giveUp(self);
      return;
  }
}

export function emitterString(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const at = node.start;
  const isPlain2 = at < self.src.length && self.src[at] === self.quote && !node.has(ESCAPE);
  if (!isPlain2 && !hasPreferredQuotes(emitterTextOf(self, id), self.quote)) {
    giveUp(self);
    return;
  }
  wideSource(self, node.start, node.end);
}

export function emitterNumber(self: Pinned<Emitter>, id: u32): void {
  const text = emitterTextOf(self, id);
  if (isSame(cowDeref_U8s(formatTrimmedNumber(text)), text)) {
    sourceOf(self, id);
    return;
  }
  giveUp(self);
}

function awaitExpression(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const inner = (e: Pinned<Emitter>): void => {
    keyword(e, "await");
    expr(e, node.a);
  };
  const parent = emitterNode(self, node.parent);
  const isCalleeOrObject =
    parent.a === id &&
    holdsFor(parent.kind, kind2 => kind2 === K.Dot || kind2 === K.Index || kind2 === K.Call || (kind2 === K.New && self.isOxfmt));
  if (!isCalleeOrObject) {
    inner(self);
    return;
  }
  const isInAwait = emitterKind(self, leftEdgeEnd(self, id)[1]) === K.Await;
  groupIf(self, !isInAwait, e => {
    softBlockIndent(e, inner);
  });
}

function asOrSatisfies(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const inner = (e: Pinned<Emitter>): void => {
    expr(e, node.a);
    space(e);
    keyword(e, node.kind === K.As ? "as" : "satisfies");
    emitterTy(e, node.b);
  };
  const parent = emitterNode(self, node.parent);
  const isCalleeOrObject =
    parent.a === id &&
    holdsFor(parent.kind, kind => kind === K.Dot || kind === K.Index || kind === K.Call || (kind === K.New && !self.isOxfmt));
  if (isCalleeOrObject) {
    group(self, e => {
      softBlockIndent(e, inner);
    });
    return;
  }
  inner(self);
}

function templateLiteral(self: Pinned<Emitter>, id: u32): void {
  "use inline";
  if (self.mayHaveEmbeddedLanguage(id)) {
    giveUp(self);
    return;
  }
  templateLike(self, id);
}

export function templateLike(self: Pinned<Emitter>, id: u32): void {
  boundary(self);
  emitterToken(self, "`");
  const parts: Lasting<u32[]> = list(self, id);
  const width = Math.max(self.f.options().indentWidth, 1);
  let indentation: u32 = 0;
  for (let i = 0; i < parts.length; i += 2) {
    const quasi = emitterNode(self, parts[i]);
    const at = i + 1;
    const substitution: u32 | null = at < parts.length ? parts[at] : null;
    const end = (quasi.end - (substitution !== null ? 2 : 1)) >>> 0;
    const raw: Bytes = slice(self, (quasi.start + 1) >>> 0, end);
    const at2 = i + 2;
    if (!(substitution !== null && at2 < parts.length)) {
      emitterQuasi(self, (quasi.start + 1) >>> 0, end);
      break;
    }
    const next = parts[at2];
    emitterQuasi(self, (quasi.start + 1) >>> 0, end);
    if (self.flat.isOn) {
      flatSubstitution(self, substitution);
      continue;
    }
    const lineBreak: usize | null = immutableLastIndexOfChar(raw, 10);
    if (lineBreak !== null) {
      indentation = 0;
      const from = lineBreak + 1;
      for (const byte of from <= raw.length ? cut(raw, from) : NOTHING) {
        if (byte === 9) {
          indentation = (indentation + ((width - (indentation % width)) >>> 0)) >>> 0;
        } else if (byte === ch(" ")) {
          indentation = (indentation + 1) >>> 0;
        } else {
          break;
        }
      }
    }
    const isAtStartOfLine = indentation === 0 && raw.length > 0 && raw[raw.length - 1] === 10;
    const hasLineBreak = hasNewline(self, quasi.end, emitterNode(self, next).start);
    emitterSubstitution(self, substitution, hasLineBreak, isAtStartOfLine, indentation);
  }
  emitterToken(self, "`");
}

function emitterQuasi(self: Pinned<Emitter>, start: u32, end: u32): void {
  const flat = isFlat(self);
  if (flat && self.flat.isFollowing) {
    emitterText(self, slice(self, start, end));
    return;
  }
  if (flat) {
    source(self, start, end);
    return;
  }
  emitterText(self, slice(self, start, end));
}

function substitutionContent(self: Pinned<Emitter>, id: u32): void {
  if (kCmp(emitterKind(self, id), K.TypeKeyword) >= 0) {
    emitterTy(self, id);
    return;
  }
  expr(self, id);
}

function flatSubstitution(self: Pinned<Emitter>, id: u32): void {
  group(self, e => {
    emitterToken(e, "${");
    unbreakable(e, e2 => {
      substitutionContent(e2, id);
    });
    emitterToken(e, "}");
  });
}

function emitterSubstitution(self: Pinned<Emitter>, id: u32, hasLineBreak: boolean, startsLine: boolean, indentation: u32): void {
  const content = intern(self, e => {
    substitutionContent(e, id);
  });
  const breaks = hasLineBreak || (content !== null && formatElementWillBreak(content, self.f));
  const inner = (e: Pinned<Emitter>): void => {
    if (!breaks) {
      const content2 = capture(e, e2 => {
        emitterElement(e2, content);
      });
      withoutSoftLines(e, content2);
      return;
    }
    let stripped: u32 = id;
    while (emitterKind(e, stripped) === K.NonNull) stripped = emitterNode(e, stripped).a;
    const kind2 = emitterKind(e, stripped);
    let isIndented: boolean = kind2 === K.Dot || kind2 === K.Index;
    if (!isIndented) {
      switch (emitterKind(e, id)) {
        case K.Cond:
        case K.Seq:
        case K.As:
        case K.Satisfies:
        case K.Binary:
        case K.Logical:
        case K.Ident:
          isIndented = true;
          break;
        default:
          isIndented = false;
      }
    }
    if (isIndented) {
      softBlockIndent(e, e2 => {
        emitterElement(e2, content);
      });
      return;
    }
    emitterElement(e, content);
  };
  const width = Math.max(self.f.options().indentWidth, 1);
  group(self, e => {
    emitterToken(e, "${");
    if (startsLine) {
      dedent(e, DedentMode.Root, inner);
    } else if (indentation === 0) {
      inner(e);
    } else {
      dedent(e, DedentMode.Root, e2 => {
        align(e2, indentation % width, e => {
          const end = Math.trunc(indentation / width);
          for (let i = 0; i < end; i++) e.f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndent } });
          inner(e);
          const end2 = Math.trunc(indentation / width);
          for (let i = 0; i < end2; i++) e.f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndent } });
        });
      });
    }
    boundary(e);
    emitterToken(e, "}");
  });
}
