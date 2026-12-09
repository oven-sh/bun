"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, subarray } from "dough";
import { immutableLastIndexOfChar } from "../../../bun-core/string/immutable.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { type SemaAtom, empty, use_strict } from "../../atom.ts";
import { DiagnosticClass } from "../../check/aot/diagnostic-class.ts";
import {
  Chain,
  DIRECTIVE_IN_FUNCTION,
  Diagnostic,
  DiagnosticKind,
  EXPR_ID_NONE,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_ASYNC,
  type FnBody,
  type Modifier,
  ModifierKindTag,
  type StmtId,
  StmtKindTag,
  equalsModifierKind,
  exprIdIsSome,
  fileInIsExportDeclaration,
} from "../../hir.ts";
import {
  EXPR_FLAGS_OPTIONAL_CHAIN_LINK,
  EXPR_FLAGS_PARENTHESIZED,
  EXPR_FLAGS_PRIVATE_NAME,
  EXPR_FLAGS_TEMPLATE_LITERAL,
  type ExprFlags,
  TemplatePart,
  fileInAddFlags,
  fileInExprFlags_Growable,
  fileInSkipTypeAssertions_Growable,
  kindFlags,
} from "../../hir/expr-flags.ts";
import {
  fileInHasUseStrictDirective,
  fileInIsErasedStatement_Growable,
  fileInSetStrictBySyntax,
  findTranspiledMark,
} from "../../hir/runtime-syntax.ts";
import type { Options } from "../index.ts";
import type { Parser } from "./expr.ts";
import { STRICT, TOP_LEVEL, atom, hasContext, hasFailed } from "./index.ts";
import { TokenT } from "../token.ts";
import { sharedSortUnstableByKey } from "../../util.ts";

export const enum Prologue {
  Directives,
  None,
  NoneInModuleBlock,
}

const EMPTY_TEMPLATE_PART: TemplatePart = new TemplatePart(empty, empty);

export function classInComment(kind: DiagnosticKind): DiagnosticClass {
  "use inline";
  if (kind === DiagnosticKind.Checker) return DiagnosticClass.Semantic;
  return DiagnosticClass.TypeScriptGrammar;
}

export function pragmaErrorKind(options: Pinned<Options>, isCompiledJavascript: boolean): DiagnosticKind | null {
  "use inline";
  if (isCompiledJavascript) return DiagnosticKind.JsDoc;
  if (!isCompiledJavascript && options.recovers) return DiagnosticKind.Parse;
  return null;
}

export function parserFlagsOf<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: ExprKind,
): ExprFlags {
  "use inline";
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    if (call < self.f.calls.length && self.f.calls.room[call].chain === Chain.Start) return EXPR_FLAGS_OPTIONAL_CHAIN_LINK;
  }
  return kindFlags(kind);
}

export function notePrivateName<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  dot: ExprId,
  namePos: u32,
): void {
  "use inline";
  if (namePos < self.lx.src.length && self.lx.src[namePos] === ch("#")) fileInAddFlags(self.f, dot, EXPR_FLAGS_PRIVATE_NAME);
}

export function noteParentheses<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  expression: ExprId,
): void {
  "use inline";
  if (exprIdIsSome(expression)) fileInAddFlags(self.f, expression, EXPR_FLAGS_PARENTHESIZED);
}

export function regexKind<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprKind {
  if (self.lx.token !== TokenT.Regex) return { kind: ExprKindTag.Regex, pattern: empty, flags: empty };
  const text = self.lx.text();
  const start = self.lx.start;
  const at = immutableLastIndexOfChar(text, ch("/"));
  const close = at !== null && at > 0 ? at : text.length;
  const isWellFormed = isUtf8(text);
  const pattern = self.lx.atomOfWritten(start + 1, start + close, isWellFormed);
  const from = close + 1;
  let flags: SemaAtom;
  done: {
    if (from <= text.length) {
      const flags2 = cut(text, from);
      if (flags2.length !== 0) {
        flags = atom(self, flags2);
        break done;
      }
    }
    flags = empty;
  }
  return { kind: ExprKindTag.Regex, pattern, flags };
}

export function pushTemplatePart<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  if (hasFailed(self)) {
    pushMissingTemplatePart(self);
    return;
  }
  const cooked = !self.lx.hasEscape ? self.lx.atom : null;
  const raw = self.lx.templateRaw();
  self.s.templateParts.push(new TemplatePart(cooked, raw));
}

export function pushMissingTemplatePart<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  self.s.templateParts.push(EMPTY_TEMPLATE_PART);
}

export function takeTemplateParts<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, base: usize): void {
  const first = self.f.templateParts.length;
  const parts: Lasting<TemplatePart[]> =
    base <= self.s.templateParts.length ? subarray(self.s.templateParts.room, base, self.s.templateParts.length) : [];
  self.f.templateParts.add(parts);
  self.s.templateParts.truncate(base);
  const template = self.f.exprs.length;
  self.f.templatePartStarts.push([template, first]);
}

export function takeDirective<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  statement: StmtId,
): boolean {
  const isOfFile = hasContext(self, TOP_LEVEL);
  const stmt = statement < self.f.stmts.length ? self.f.stmts.room[statement] : null;
  if (!(stmt !== null && stmt.kind.kind === StmtKindTag.Expr))
    return (isOfFile || self.options.compiles) && !self.f.isJs && fileInIsErasedStatement_Growable(self.f, statement);
  const expr = stmt.kind.value;
  const start = stmt.start;
  const isTranspiled = self.options.compiles && findTranspiledMark(self.lx.src) === null;
  // As the bundler reads it: the string is the first token, and types may follow it.
  const text = isTranspiled ? fileInSkipTypeAssertions_Growable(self.f, expr) : expr;
  if (text >= self.f.exprs.length || self.f.exprs.room[text].pos !== start) return false;
  const raw = textOfDirective(self, text);
  if (raw === null) return false;
  if (statement < self.f.stmts.length) {
    self.f.stmts.room[statement] = self.f.stmts.room[statement].withKind({ kind: StmtKindTag.Directive, expr, raw });
  }
  if (!isOfFile && self.options.compiles) self.f.rareSyntax = (self.f.rareSyntax | DIRECTIVE_IN_FUNCTION) >>> 0;
  if (raw === use_strict && (isOfFile || self.options.compiles)) self.context = (self.context | STRICT) >>> 0;
  return true;
}

function textOfDirective<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  expr: ExprId,
): SemaAtom | null {
  if (expr >= self.f.exprs.length) return null;
  const expr2 = self.f.exprs.room[expr];
  if (expr2.kind.kind !== ExprKindTag.String) return null;
  const { pos, end } = expr2;
  const notDirective = EXPR_FLAGS_PARENTHESIZED | EXPR_FLAGS_TEMPLATE_LITERAL;
  if ((fileInExprFlags_Growable(self.f, expr) & notDirective) !== 0) return null;
  const src = self.lx.src;
  const from = pos + 1;
  const to = Math.max(end - 1, 0);
  const text = from <= to && to <= src.length ? cut(src, from, to) : null;
  return atom(self, text ?? NOTHING);
}

export function isStrictBody<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, body: FnBody): boolean {
  "use inline";
  return (
    hasContext(self, STRICT) ||
    (self.options.compiles && (self.f.rareSyntax & DIRECTIVE_IN_FUNCTION) !== 0 && fileInHasUseStrictDirective(self.f, body))
  );
}

export function isModuleDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  statement: StmtId,
): boolean {
  const holds =
    fileInIsExportDeclaration(self.f, statement) ||
    (self.f.isJs && statement < self.f.stmts.length && self.f.stmts.room[statement].kind.kind === StmtKindTag.Import);
  return holds;
}

export function setFileStrictness<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  hasModuleDeclaration: boolean,
): void {
  "use inline";
  if (hasModuleDeclaration) {
    fileInSetStrictBySyntax(self.f);
    return;
  }
  const isStrict = hasContext(self, STRICT);
  self.f.isStrict = isStrict;
  self.f.isStrictBySyntax = isStrict;
}

export function sortRuntimeSideTables<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  if (
    !allFrom(1, self.f.templatePartStarts.length, i => {
      return orderOf(self.f.templatePartStarts.room[i - 1][0], self.f.templatePartStarts.room[i][0]) <= 0;
    })
  ) {
    sharedSortUnstableByKey(self.f.templatePartStarts.all(), it => it[0], u32Cmp);
  }
  if (
    !allFrom(1, self.f.jsxAttributeTexts.length, i => {
      return orderOf(self.f.jsxAttributeTexts.room[i - 1][0], self.f.jsxAttributeTexts.room[i][0]) <= 0;
    })
  ) {
    sharedSortUnstableByKey(self.f.jsxAttributeTexts.all(), it => it[0], u32Cmp);
  }
  if (
    !allFrom(1, self.f.exportStarAttributes.length, i => {
      return orderOf(self.f.exportStarAttributes.room[i - 1][0], self.f.exportStarAttributes.room[i][0]) <= 0;
    })
  ) {
    sharedSortUnstableByKey(self.f.exportStarAttributes.all(), it => it[0], u32Cmp);
  }
  if (
    !allFrom(1, self.f.bigintNames.length, i => {
      return orderOf(self.f.bigintNames.room[i - 1][0], self.f.bigintNames.room[i][0]) <= 0;
    })
  ) {
    sharedSortUnstableByKey(self.f.bigintNames.all(), it => it[0], u32Cmp);
  }
  self.f.bigintNames.dedup((x, y) => x[0] === y[0]);
}

export function textStartAfterModifiers<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  base: usize,
): u32 {
  const written: Lasting<Modifier[]> =
    base <= self.s.modifiers.length ? subarray(self.s.modifiers.room, base, self.s.modifiers.length) : [];
  let found: Modifier | null = null;
  for (let i = written.length - 1; i >= 0; i--) {
    const item = written[i];
    if (equalsModifierKind(item.kind, { kind: ModifierKindTag.Keyword, value: FLAGS_ASYNC })) {
      found = item;
      break;
    }
  }
  return found !== null ? found.pos : self.lx.start;
}

export function attributesSince<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, base: usize): ExprId {
  "use inline";
  const parsed: Lasting<[u32, ExprId][]> =
    base <= self.f.importAttributes.length ? subarray(self.f.importAttributes.room, base, self.f.importAttributes.length) : [];
  return parsed.length > 0 ? parsed[parsed.length - 1][1] : EXPR_ID_NONE;
}

export function flagEarlyError<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  code: u32,
  at: [u32, u32],
  args: Lasting<Bytes[]>,
): void {
  "use cold";
  const error = pinned(Diagnostic.new(DiagnosticKind.Grammar, at, code, args));
  self.f.diagnostics.push(error.withClass(DiagnosticClass.EarlyError));
}

export function flagWithClass<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: DiagnosticKind,
  class_: DiagnosticClass,
  code: u32,
  at: [u32, u32],
): void {
  "use cold";
  const error = pinned(Diagnostic.new(kind, at, code, []));
  self.f.diagnostics.push(error.withClass(class_));
}

export function enterTypescriptDialect<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  const outer = self.isEcmascript;
  self.isEcmascript = false;
  self.lx.isEcmascript = false;
  return outer;
}

export function leaveTypescriptDialect<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  outer: boolean,
): void {
  "use inline";
  self.isEcmascript = outer;
  self.lx.isEcmascript = outer;
}
