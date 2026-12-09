"use on demand";
"use among threads";
import { Buf, utf8Of } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWithText, isAsciiAlphanumeric, isText, startsWithText } from "../../../../rust/bytes.ts";
import { holdsFor, orderOf } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { anyFrom, positionFrom } from "../../../../rust/lists.ts";
import { Records } from "../../../../rust/records.ts";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, subarray } from "dough";
import { TypeParam as AstDeclTypeParam } from "../../ast/decl.ts";
import { Expr as AstExprExpr } from "../../ast/expr.ts";
import { endOfTokenBefore, hasRareSyntax, isInJsdoc, slice } from "../../ast/index.ts";
import { exprInTree, typeInTree } from "../../ast/reach.ts";
import { Stmt as StmtStmt } from "../../ast/stmt.ts";
import { TypeNode as AstTyTypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import { Stage, SyntaxError, syntaxErrorOrder } from "./index.ts";
import { nameOfToken } from "./oxc.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { Span as LintSpanSpan } from "../../span.ts";
import { type TokensToken, skipTrivia, tokenBefore, tokenLen, tokensBefore } from "../../tokens/index.ts";
import { isStrictMode } from "../../utils/oxlint.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";
import { FnOwnerKind, ParentKind, scopeIdIsSome } from "../../../sema/bind/index.ts";
import {
  type Case,
  type CaseId,
  DIAGNOSTIC_NO_LENGTH,
  type Diagnostic,
  DiagnosticKind,
  EXPORT_ASSIGNMENT,
  type Expr as SemaHirExpr,
  ExprKindTag,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_CONST,
  FLAGS_DEFINITE,
  FLAGS_EXPORT,
  FLAGS_IN,
  FLAGS_OPTIONAL,
  FLAGS_OUT,
  FnBodyKind,
  FnKind,
  type Func,
  JSDOC_TYPE,
  JSDocTypeKind,
  type Member,
  type Modifier,
  ModifierKindTag,
  type Module,
  type ModuleName,
  ModuleNameKind,
  NESTED_MODULE_SYNTAX,
  ODD_LOOP_HEAD,
  type Param,
  type Pat,
  PatKindTag,
  type Span as HirSpan,
  type Stmt as SemaHirStmt,
  StmtKindTag,
  TYPE_PARAMETER_MODIFIER,
  TYPE_PREDICATE,
  TypeNodeKindTag,
  type VarDecl,
  VarKind,
  equalsModifierKind,
  exprIdIsNone,
  exprIdIsSome,
  modifierText,
  paramIdIsSome,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../../../sema/hir.ts";
import { format, message as semaMessagesMessage } from "../../../sema/messages.ts";

function spanOf(it: Pinned<Diagnostic>): LintSpanSpan {
  "use inline";
  if (it.end === 0xffffffff) return LintSpanSpan.empty(it.start);
  const end = it.end;
  return LintSpanSpan.new(it.start, end);
}

function oxcTypescriptTextOf(it: Pinned<Diagnostic>, index: usize): Cow<string, string> {
  "use inline";
  const text = index < it.args.length ? it.args[index] : NOTHING;
  return { kind: CowKind.Owned, value: asUtf8(text) };
}

/** Decodes an error that the parser recorded for oxc. */
export function decodeRecordedError(file: File, it: Pinned<Diagnostic>): Pinned<SyntaxError> | null {
  const kind = it.kind;
  let stage: Stage;
  switch (kind) {
    case DiagnosticKind.Oxc:
      stage = Stage.Parser;
      break;
    case DiagnosticKind.OxcFatal:
      stage = Stage.Fatal;
      break;
    case DiagnosticKind.OxcSemantic:
      stage = Stage.Semantic;
      break;
    case DiagnosticKind.Grammar:
      return translateGrammarError(file, it);
    default:
      return null;
  }
  const message = it.args.length > 0 ? pinned(Buf.of(it.args[0])) : pinned(new Buf());
  let error: Pinned<SyntaxError> = SyntaxError.oxcErrorBuf(spanOf(it), message)
    .code(it.code & 0xffff)
    .help(oxcTypescriptTextOf(it, 1))
    .labelText(oxcTypescriptTextOf(it, 2))
    .stage(stage);
  for (const item of it.related.all()) {
    error = item.args.length === 0 ? error.noticedAt(item.start) : error.and(spanOf(item), oxcTypescriptTextOf(item, 0));
  }
  return error;
}

/** The span from the `[` before `inside` to the matching `]`. */
function enclosingBrackets(file: File, inside: u32): LintSpanSpan {
  const text = file.hir.text;
  const open = Math.max(endOfTokenBefore(file, inside) - 1, 0);
  let at: u32 = inside;
  let depth: u32 = 1;
  while (depth > 0 && at < text.length) {
    switch (text[at]) {
      case ch("["):
      case ch("("):
      case ch("{"):
        depth = (depth + 1) >>> 0;
        break;
      case ch("]"):
      case ch(")"):
      case ch("}"):
        depth = (depth - 1) >>> 0;
        break;
    }
    const after = (at + (Math.max(tokenLen(cut(text, at)), 1) >>> 0)) >>> 0;
    at = depth === 0 ? after : skipTrivia(text, after);
  }
  return LintSpanSpan.new(open, at);
}

/**
 * Translates a grammar error that TypeScript's parser records for the checker, if oxc's parser has an error for the
 * same code. Every grammar error was tried. oxc accepts `let a: unique number` (1005), `A<T,>` (1009),
 * `import.source("a")` (18061) and `Array<?>` (8020).
 */
function translateGrammarError(file: File, it: Pinned<Diagnostic>): Pinned<SyntaxError> | null {
  if (isInJsdoc(file, it.start)) return null;
  const hir = file.hir;
  const text = file.hir.text;
  // An `end` of 0 means the token at `start`.
  let span: LintSpanSpan;
  if (it.end === 0) {
    const at = it.start;
    const rest = at <= text.length ? cut(text, at) : NOTHING;
    span = LintSpanSpan.new(at, (at + (tokenLen(rest) >>> 0)) >>> 0);
  } else {
    span = spanOf(it);
  }
  const isTypescript = !file.isJs;
  const comma: Cow<string, string> = { kind: CowKind.Borrowed, value: "Remove the trailing comma here" };
  switch (it.code) {
    case 1013: {
      const message = "A rest parameter or binding pattern may not have a trailing comma.";
      return error(0, span, message, Stage.Parser).help(comma);
    }
    case 0x401:
      if (isTypescript) {
        const message = "Index signature declarations may not have a trailing comma.";
        return error(0, span, message, Stage.Parser).help(comma);
      }
      break;
    case 1096: {
      if (it.end !== 0) {
        // `[]`
        const at = it.start;
        if (at < text.length && text[at] === ch("[")) {
          const at2 = skipTrivia(text, (it.start + 1) >>> 0);
          const rest = at2 <= text.length ? cut(text, at2) : NOTHING;
          return error(0, LintSpanSpan.new(at2, (at2 + (tokenLen(rest) >>> 0)) >>> 0), "Unexpected token", Stage.Fatal);
        }
        const at2 = it.start;
        const rest = at2 <= text.length ? cut(text, at2) : NOTHING;
        return error(0, LintSpanSpan.new(at2, (at2 + (tokenLen(rest) >>> 0)) >>> 0), "Unexpected token", Stage.Fatal);
      }
      const message = "An index signature must have exactly one parameter.";
      return error(1096, enclosingBrackets(file, it.start), message, Stage.Parser);
    }
    case 1097: {
      if (it.end === DIAGNOSTIC_NO_LENGTH) {
        // In a class head the diagnostic has no length. oxc's parser continues to the `{`, and after `extends` parses
        // it as an object literal.
        const at = skipTrivia(text, it.start);
        const rest = at <= text.length ? cut(text, at) : NOTHING;
        return error(0, LintSpanSpan.new(at, (at + (tokenLen(rest) >>> 0)) >>> 0), "Unexpected token", Stage.Fatal);
      }
      // The diagnostic is at the end of the keyword.
      const end = it.start;
      const keyword = LintSpanSpan.new(Math.max(end - 7, 0), end);
      return error(1097, keyword, "'extends' list cannot be empty.", Stage.Parser);
    }
    case 1113: {
      // oxc reports one error per `switch`, about its first two `default` clauses.
      const all = hir.cases;
      const index = positionFrom(0, all.length, i => all[i].pos === it.start);
      if (index === null) return null;
      const stmts = hir.stmts;
      let cases2: HirSpan<CaseId> | null = null;
      for (const stmt of stmts) {
        const kind = stmt.kind;
        let span: HirSpan<CaseId> | null = null;
        if (kind.kind === StmtKindTag.Switch) {
          const cases = kind.cases;
          const range = cases.range();
          if (index >= range[0] && index < range[1]) span = cases;
        }
        if (span !== null) {
          cases2 = span;
          break;
        }
      }
      if (cases2 === null) return null;
      const [from, to]: [usize, usize] = cases2.range();
      if (!(from <= to && to <= hir.cases.length)) return null;
      const cases = subarray(hir.cases, from, to);
      let left = cases;
      let case2: Case | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        if (!exprIdIsNone(item.test)) continue;
        case2 = item;
        break;
      }
      if (case2 === null) return null;
      let second: Case | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        if (!exprIdIsNone(item.test)) continue;
        second = item;
        break;
      }
      if (second === null) return null;
      if (second.pos !== it.start) return null;
      const message = "A 'default' clause cannot appear more than once in a 'switch' statement.";
      return error(1113, LintSpanSpan.new(case2.pos, case2.end), message, Stage.Parser)
        .labelText({ kind: CowKind.Borrowed, value: "First 'default' clause is here." })
        .and(LintSpanSpan.new(second.pos, second.end), { kind: CowKind.Borrowed, value: "Another 'default' clause cannot appear here." });
    }
    case 1358: {
      const message = "Tagged template expressions are not permitted in an optional chain";
      return error(0, span, message, Stage.Parser);
    }
    case 1183:
      // The body of an accessor in a type.
      return semicolonAfter(endOfTokenBefore(file, it.start));
    case 8020: {
      const at = it.start;
      if (at < text.length && text[at] === ch("*")) {
        const at2 = it.start;
        const rest = at2 <= text.length ? cut(text, at2) : NOTHING;
        return error(0, LintSpanSpan.new(at2, (at2 + (tokenLen(rest) >>> 0)) >>> 0), "Unexpected token", Stage.Fatal);
      }
      if (at < text.length && text[at] === ch(".")) {
        // `A.<B>`
        const at2 = (it.start + 1) >>> 0;
        const rest = at2 <= text.length ? cut(text, at2) : NOTHING;
        return error(0, LintSpanSpan.new(at2, (at2 + (tokenLen(rest) >>> 0)) >>> 0), "Unexpected token", Stage.Fatal);
      }
      return null;
    }
    case 17012: {
      // `import.a`. The `new.target` check reports `new.a`.
      const dot = endOfTokenBefore(file, it.start);
      if (dot < 1) return null;
      const keyword = endOfTokenBefore(file, dot - 1);
      if (keyword > text.length) return null;
      if (!endsWithText(cut(text, 0, keyword), "import")) return null;
      const message = "The only valid property accesses on import are `import.meta`, `import.source()`, and `import.defer()`";
      return error(0, LintSpanSpan.new((keyword - 6) >>> 0, span.end), message, Stage.Fatal);
    }
    case 1019:
    case 1098:
    case 1099:
    case 5085:
    case 5086:
    case 5087:
      if (isTypescript || it.code === 1099) {
        const message = pinned(new Buf());
        const category = semaMessagesMessage(it.code);
        if (category === null) return null;
        format(message, category[1], it.args);
        return SyntaxError.oxcErrorBuf(span, message)
          .code(it.code & 0xffff)
          .stage(Stage.Parser);
      }
      break;
    case 7061:
      // After a mapped type's single member.
      return expected(file, "`}`", it.start);
    case 1047:
    case 1051:
    case 1092:
    case 1235: {
      const message = pinned(new Buf());
      const category = semaMessagesMessage(it.code);
      if (category === null) return null;
      format(message, category[1], it.args);
      return SyntaxError.oxcErrorBuf(span, message).stage(Stage.Parser);
    }
  }
  return null;
}

function error(code: u16, at: LintSpanSpan, message: string, stage: Stage): SyntaxError {
  "use inline";
  return SyntaxError.oxcError(at, message).code(code).stage(stage);
}

/**
 * A namespace, `declare module "m"` or `declare global` in a position where it isn't allowed, or with a required part
 * missing.
 */
function modules(file: File, all: Pinned<Records<SyntaxError>>): void {
  const { hir, bound } = file;
  for (const raw of hir.modules) {
    const parent = bound.parentOfStmt(raw.stmt);
    if (parent.kind === ParentKind.None) continue;
    const isAmbient = (raw.flags & FLAGS_AMBIENT) !== 0;
    if (raw.name.kind === ModuleNameKind.String) {
      const name = raw.namePos <= file.hir.text.length ? cut(file.hir.text, raw.namePos) : NOTHING;
      const name2 = LintSpanSpan.new(raw.namePos, (raw.namePos + (tokenLen(name) >>> 0)) >>> 0);
      const enclosing =
        parent.kind === ParentKind.Module ? (parent.value < hir.modules.length ? hir.modules[parent.value].name : null) : null;
      let syntaxError: Pinned<SyntaxError> | null;
      if (!isAmbient) {
        const message = "Only ambient modules can use quoted names.";
        syntaxError = error(1035, name2, message, Stage.Parser);
      } else if (
        (isAmbient && parent.kind === ParentKind.File) ||
        (isAmbient && enclosing !== null && enclosing.kind === ModuleNameKind.String)
      ) {
        syntaxError = null;
      } else if (isAmbient && parent.kind === ParentKind.Module) {
        const message = "Ambient modules cannot be nested in other modules or namespaces.";
        syntaxError = error(2435, StmtStmt.new(file, raw.stmt).spanWithoutExport(), message, Stage.Semantic).noticedAt(
          StmtStmt.new(file, raw.stmt).spanWithoutExport().end,
        );
      } else {
        const message = "An ambient module declaration is only allowed at the top level in a file.";
        syntaxError = error(1234, StmtStmt.new(file, raw.stmt).spanWithoutExport(), message, Stage.Semantic).noticedAt(
          StmtStmt.new(file, raw.stmt).spanWithoutExport().end,
        );
      }
      if (syntaxError !== null) all.push(syntaxError);
      if (hasRareSyntax(file, EXPORT_ASSIGNMENT))
        exportAssignmentsWithOtherExports(file, raw, StmtStmt.new(file, raw.stmt).spanWithoutExport().end, all);
      continue;
    }
    if (!(parent.kind === ParentKind.File || parent.kind === ParentKind.Module)) {
      const message = "A namespace declaration is only allowed at the top level of a namespace or module.";
      all.push(
        error(1235, StmtStmt.new(file, raw.stmt).spanWithoutExport(), message, Stage.Semantic).noticedAt(
          StmtStmt.new(file, raw.stmt).spanWithoutExport().end,
        ),
      );
    }
    if ((raw.name as ModuleName).kind === ModuleNameKind.Global && !isAmbient) {
      const message = "Augmentations for the global scope should have 'declare' modifier unless they appear in already ambient context.";
      const keyword = LintSpanSpan.new(raw.namePos, (raw.namePos + 6) >>> 0);
      all.push(error(2670, keyword, message, Stage.Semantic).noticedAt(StmtStmt.new(file, raw.stmt).spanWithoutExport().end));
    }
  }
}

/**
 * Type parameter modifiers. `in` and `out` are only for classes, interfaces and type aliases, and `const` is for
 * everything else.
 */
function typeParameters(file: File, all: Pinned<Records<SyntaxError>>): void {
  const { hir, bound } = file;
  const typeParams = hir.typeParams;
  for (let i = 0; i < typeParams.length; i++) {
    const raw = typeParams[i];
    if (raw.modifiers.isEmpty() || i >= bound.typeParamScope.length || !scopeIdIsSome(bound.typeParamScope[i])) continue;
    const parent = AstDeclTypeParam.fromRaw(file, i >>> 0).parent();
    let isType: boolean;
    if (parent.kind === NodeKind.Stmt) {
      const raw = parent.value.tryRaw();
      const stmtKind = raw !== null ? raw.kind : null;
      if (stmtKind !== null && (stmtKind.kind === StmtKindTag.Interface || stmtKind.kind === StmtKindTag.TypeAlias)) isType = true;
      else isType = false;
    } else {
      isType = false;
    }
    const hasVariance = isType || AstDeclTypeParam.fromRaw(file, i >>> 0).parent().kind === NodeKind.Class;
    const [from, to]: [usize, usize] = raw.modifiers.range();
    const ownModifiers: Lasting<Modifier[]> = from <= to && to <= hir.modifiers.length ? subarray(hir.modifiers, from, to) : [];
    for (let index = 0; index < ownModifiers.length; index++) {
      const it = ownModifiers[index];
      const kind = it.kind;
      if (kind.kind !== ModifierKindTag.Keyword) continue;
      const modifier = kind.value;
      // oxc remembers only the last position of each keyword.
      const from2 = index + 1;
      if (anyFrom(from2, ownModifiers.length, i2 => equalsModifierKind(ownModifiers[i2].kind, it.kind))) continue;
      const name = modifierText(modifier);
      const at = LintSpanSpan.new(it.pos, (it.pos + (name.length >>> 0)) >>> 0);
      let found: Pinned<SyntaxError>;
      if (((FLAGS_IN | FLAGS_OUT) & modifier) >>> 0 === modifier) {
        if (hasVariance) continue;
        const message = `'${name}' modifier can only appear on a type parameter of a class, interface or type alias.`;
        found = error(1274, at, message, Stage.Parser);
      } else if (modifier === FLAGS_CONST) {
        if (!isType) continue;
        const message = "'const' modifier can only appear on a type parameter of a function, method or class";
        // oxc reports it after the list.
        found = error(1277, LintSpanSpan.new(raw.start, raw.end), message, Stage.Parser).noticedAt((raw.end + 1) >>> 0);
      } else {
        const message = `'${name}' modifier cannot be used on a type parameter.`;
        found = error(1273, at, message, Stage.Parser);
      }
      // oxc reports it after the modifiers. The parser has already reported any errors about their order.
      all.push(found.oxcDetails.noticed !== null ? found : found.noticedAt(raw.pos));
    }
  }
}

/** `T?`, `?T`, `T!` and `!T` as the whole type after a `:`. oxc accepts them elsewhere. */
function jsdocTypes(file: File, all: Pinned<Records<SyntaxError>>): void {
  const types = file.hir.types;
  for (let i = 0; i < types.length; i++) {
    const raw = types[i];
    const rawKind = raw.kind;
    if (!(
      rawKind.kind === TypeNodeKindTag.JSDoc &&
      (rawKind.what === JSDocTypeKind.Nullable || rawKind.what === JSDocTypeKind.NonNullable)
    ))
      continue;
    const kind = rawKind.what;
    const isPostfix = rawKind.isPostfix;
    if (typeInTree(file, i) === null) continue;
    const node = AstTyTypeNode.fromRaw(file, i >>> 0);
    let isAnnotation = !node.isParenthesized();
    if (isAnnotation) {
      const parent = node.parent();
      switch (parent.kind) {
        case NodeKind.VarDecl:
        case NodeKind.Param:
        case NodeKind.Member:
        case NodeKind.Func:
          isAnnotation = true;
          break;
        case NodeKind.Type: {
          const parent2 = parent.value;
          const raw = parent2.tryRaw();
          const typeNodeKind = raw !== null ? raw.kind : null;
          if (typeNodeKind !== null && typeNodeKind.kind === TypeNodeKindTag.Predicate) isAnnotation = true;
          else isAnnotation = false;
          break;
        }
        default:
          isAnnotation = false;
      }
    }
    if (!isAnnotation) continue;
    const span = LintSpanSpan.new(raw.pos, raw.end);
    const inner = isPostfix ? LintSpanSpan.new(raw.pos, (raw.end - 1) >>> 0) : LintSpanSpan.new((raw.pos + 1) >>> 0, raw.end);
    let sign: u32;
    let more: string;
    if (kind === JSDocTypeKind.Nullable) {
      sign = ch("?");
      more = " | null | undefined";
    } else {
      sign = ch("!");
      more = "";
    }
    let code: u16;
    let side: string;
    if (isPostfix) {
      code = 17019;
      side = "end";
    } else {
      code = 17020;
      side = "start";
    }
    const message = `'${utf8Of(sign)}' at the ${side} of a type is not valid TypeScript syntax.`;
    const inner2 = slice(file, inner);
    const help = `Did you mean to write '${asUtf8(inner2)}${more}'?`;
    all.push(error(code, span, message, Stage.Semantic).help({ kind: CowKind.Owned, value: help }));
  }
}

/** A type predicate that isn't the return type of a function, method or call signature. */
function typePredicates(file: File, all: Pinned<Records<SyntaxError>>): void {
  const types = file.hir.types;
  for (let i = 0; i < types.length; i++) {
    const raw = types[i];
    if (raw.kind.kind !== TypeNodeKindTag.Predicate || typeInTree(file, i) === null) continue;
    const node = AstTyTypeNode.fromRaw(file, i >>> 0);
    let isAllowed2 = !node.isParenthesized();
    if (isAllowed2) {
      const parent = node.parent();
      if (parent.kind === NodeKind.Func) {
        const func = parent.value;
        const returnType = func.returnType();
        let holds: boolean = returnType !== null && returnType.id === node.id;
        if (holds) {
          switch (func.kind()) {
            case FnKind.Decl:
            case FnKind.Expr:
            case FnKind.Arrow:
            case FnKind.Method:
            case FnKind.FunctionType:
            case FnKind.CallSignature:
              holds = true;
              break;
            default:
              holds = false;
          }
        }
        isAllowed2 = holds;
      } else {
        isAllowed2 = false;
      }
    }
    if (!isAllowed2) {
      const message = "A type predicate is only allowed in return type position for functions and methods.";
      const span = LintSpanSpan.new(raw.pos, raw.end);
      all.push(error(1228, span, message, Stage.Semantic));
    }
  }
}

/** A declaration in a `for-in` or `for-of` head that has an initializer or a type annotation. */
function loopHeads(file: File, hasScopes: boolean, all: Pinned<Records<SyntaxError>>): void {
  const hir = file.hir;
  const stmts = hir.stmts;
  for (let i = 0; i < stmts.length; i++) {
    const raw = stmts[i];
    const kind = raw.kind;
    let left: u32;
    let word: string;
    if (kind.kind === StmtKindTag.ForIn) {
      left = kind.left;
      word = "in";
    } else if (kind.kind === StmtKindTag.ForOf) {
      left = kind.left;
      word = "of";
    } else {
      continue;
    }
    if (left >= hir.stmts.length) continue;
    const head = hir.stmts[left];
    const headKind = head.kind;
    if (headKind.kind !== StmtKindTag.Var) continue;
    // `declarationList` reports a head with more than one declaration.
    const [from, to]: [usize, usize] = headKind.value.range();
    if (!(from <= to && to <= hir.varDecls.length && to - from === 1)) continue;
    const only = hir.varDecls[from];
    const at = only.pat;
    if (at >= hir.pats.length) continue;
    const name = hir.pats[at];
    if (file.bound.parentOfStmt(i >>> 0).kind === ParentKind.None) continue;
    if (exprIdIsSome(only.init)) {
      const isLexical = only.kind !== VarKind.Var;
      // Annex B allows `for (var a = 1 in b)` in sloppy mode.
      const holds = word === "in" && !isLexical && name.kind.kind === PatKindTag.Ident;
      const isAccepted =
        holds && (!hasScopes || !isStrictMode(nodeScope({ kind: NodeKind.Stmt, value: StmtStmt.fromRaw(file, i >>> 0) }), file));
      if (!isAccepted) {
        const message = `for-${word} loop variable declaration may not have an initializer`;
        const stage = word === "in" && isLexical ? Stage.Parser : Stage.Semantic;
        all.push(error(0, LintSpanSpan.new(head.start, head.loc.end), message, stage));
      }
    }
    if (typeNodeIdIsSome(only.ty)) {
      const code = word === "in" ? 2404 : 2483;
      const message = `The left-hand side of a 'for...${word}' statement cannot use a type annotation.`;
      const help = "This iterator's type will be inferred from the iterable. You can safely remove the type annotation.";
      all.push(error(code, LintSpanSpan.new(name.pos, name.end), message, Stage.Semantic).help({ kind: CowKind.Borrowed, value: help }));
    }
  }
}

/**
 * `export = a` in the body of a `declare module "m" {}` that also exports something else. `end` is the end of the
 * declaration.
 */
function exportAssignmentsWithOtherExports(file: File, module: Module, end: u32, all: Pinned<Records<SyntaxError>>): void {
  const hir = file.hir;
  const [from, to]: [usize, usize] = module.body.range();
  const body: Lasting<u32[]> = from <= to && to <= hir.ids.length ? subarray(hir.ids, from, to) : [];
  let found: boolean = false;
  for (const item of body) {
    const f = (given: u32): [u32, SemaHirStmt] | null => {
      if (given >= hir.stmts.length) return null;
      return [given, hir.stmts[given]];
    };
    const stmt = f(item);
    if (stmt === null) continue;
    const id = stmt[0];
    const kind = stmt[1].kind;
    let holds: boolean;
    switch (kind.kind) {
      case StmtKindTag.ExportAssign:
      case StmtKindTag.ExportAsNamespace:
        holds = false;
        break;
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        holds = export_ < hir.exports.length && !hir.exports[export_].items.isEmpty();
        break;
      }
      case StmtKindTag.ExportStar:
      case StmtKindTag.ExportDefault:
        holds = true;
        break;
      default: {
        const ownModifiers = hir.stmtModifiers(id);
        const [from2, to]: [usize, usize] = ownModifiers.range();
        const ownModifiers2: Lasting<Modifier[]> = from2 <= to && to <= hir.modifiers.length ? subarray(hir.modifiers, from2, to) : [];
        holds = ownModifiers2.some(x => equalsModifierKind(x.kind, { kind: ModifierKindTag.Keyword, value: FLAGS_EXPORT }));
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  if (!found) return;
  for (const it of body) {
    const f = (given: u32): [u32, SemaHirStmt] | null => {
      if (given >= hir.stmts.length) return null;
      return [given, hir.stmts[given]];
    };
    const stmt = f(it);
    if (stmt === null) continue;
    const stmtIt = stmt[1];
    if (stmtIt.kind.kind !== StmtKindTag.ExportAssign) continue;
    const message = "An export assignment cannot be used in a module with other exported elements";
    const help =
      "If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.";
    all.push(
      error(2309, LintSpanSpan.new(stmtIt.start, stmtIt.loc.end), message, Stage.Semantic)
        .help({ kind: CowKind.Borrowed, value: help })
        .noticedAt(end),
    );
  }
}

/** An `import` or `export` in a JavaScript file that isn't a top-level statement. oxc accepts it in TypeScript. */
function nestedModuleSyntax(file: File, all: Pinned<Records<SyntaxError>>): void {
  const hir = file.hir;
  const stmts = hir.stmts;
  for (let i = 0; i < stmts.length; i++) {
    const raw = stmts[i];
    const ownModifiers = hir.stmtModifiers(i >>> 0);
    const [from, to]: [usize, usize] = ownModifiers.range();
    const ownModifiers2: Lasting<Modifier[]> = from <= to && to <= hir.modifiers.length ? subarray(hir.modifiers, from, to) : [];
    const kind = raw.kind;
    let at: u32;
    let what: string;
    if (kind.kind === StmtKindTag.Import) {
      at = raw.start;
      what = "import";
    } else if (kind.kind === StmtKindTag.ExportNamed || kind.kind === StmtKindTag.ExportStar || kind.kind === StmtKindTag.ExportDefault) {
      at = raw.start;
      what = "export";
    } else {
      const keyword =
        ownModifiers2.find(item => equalsModifierKind(item.kind, { kind: ModifierKindTag.Keyword, value: FLAGS_EXPORT })) ?? null;
      if (keyword !== null) {
        at = keyword.pos;
        what = "export";
      } else {
        continue;
      }
    }
    const parentOfStmt = file.bound.parentOfStmt(i >>> 0);
    if (parentOfStmt.kind === ParentKind.None || parentOfStmt.kind === ParentKind.File) continue;
    const message = `'${what} statement' declaration can only be used at the top level of a module`;
    all.push(error(0, LintSpanSpan.new(at, (at + 6) >>> 0), message, Stage.Parser));
  }
}

function tokenAt(file: File, at: u32): LintSpanSpan {
  "use inline";
  const rest = at <= file.hir.text.length ? cut(file.hir.text, at) : NOTHING;
  return LintSpanSpan.new(at, (at + (tokenLen(rest) >>> 0)) >>> 0);
}

/** The token after `token`. */
function tokenAfter(file: File, token: LintSpanSpan): LintSpanSpan {
  return tokenAt(file, skipTrivia(file.hir.text, token.end));
}

function wordBefore(file: File, at: u32): Bytes {
  const before = tokenBefore(file, LintSpanSpan.empty(at));
  return before !== null ? before.text() : NOTHING;
}

function unexpectedAt(file: File, at: u32): SyntaxError {
  return error(0, tokenAt(file, at), "Unexpected token", Stage.Fatal);
}

/** oxc's parser gives up at the token at `at`. `wanted` is what it expects there, including the backticks. */
function expected(file: File, wanted: string, at: u32): SyntaxError {
  const here = tokenAt(file, at);
  return SyntaxError.expected(here, wanted, bytesNear(nameOfToken(slice(file, here)))).stage(Stage.Fatal);
}

/** oxc parsed the code ending at `at` as a statement and gives up at whatever follows on the same line. */
function semicolonAfter(at: u32): SyntaxError {
  return SyntaxError.semicolonAfter(at);
}

/** The last unclosed `open` bracket before `at`. */
function opener(file: File, at: u32, given: [u8, u8]): LintSpanSpan | null {
  const [open, close] = given;
  let depth: i32 = 0;
  const iterator = pinned(tokensBefore(file, LintSpanSpan.empty(at)));
  let found: LintSpanSpan | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const f = (it: TokensToken): LintSpanSpan | null => {
      const text = it.text();
      if (text.length === 1) {
        const byte = text[0];
        if (byte === close) {
          depth = (depth + 1) | 0;
          return null;
        }
      }
      if (text.length === 1) {
        const byte = text[0];
        if (byte === open && depth === 0) return it.span();
      }
      if (text.length === 1) {
        const byte = text[0];
        if (byte === open) depth = (depth - 1) | 0;
      }
      return null;
    };
    const span = f(next);
    if (span !== null) {
      found = span;
      break;
    }
  }
  return found;
}

/** oxc gives up at the token at `at`, after an element of a list in `brackets`. */
function inList(file: File, at: u32, brackets: [u8, u8]): SyntaxError {
  const wanted = `\`,\` or \`${utf8Of(brackets[1])}\``;
  const found = pinned(expected(file, wanted, at).noticedAt(at));
  const opened = opener(file, at, brackets);
  if (opened !== null) return found.andString(opened, "Opened here");
  return found.moved();
}

/** The context of the expression before a token. */
const enum ExprContextKind {
  /** After the `?` of a conditional expression, before its `:`. */
  Conditional,
  /** A substitution of a template. */
  Substitution,
  /** The head of a `for`. */
  For,
  /** The parentheses of an `if`, `while`, `switch` or `with`. Holds the span of the `(`. */
  Condition,
  /** A list in these brackets. */
  List,
  /** The brackets of `a[b]` or of a computed name. */
  Index,
  /** A class field's initializer. */
  Field,
  /** After the `@` of a decorator. */
  Decorator,
  Statement,
}
type ExprContext =
  | { readonly kind: ExprContextKind.Conditional; readonly value: LintSpanSpan }
  | { readonly kind: ExprContextKind.Substitution }
  | { readonly kind: ExprContextKind.For }
  | { readonly kind: ExprContextKind.Condition; readonly value: LintSpanSpan }
  | { readonly kind: ExprContextKind.List; readonly value: [u8, u8] }
  | { readonly kind: ExprContextKind.Index }
  | { readonly kind: ExprContextKind.Field }
  | { readonly kind: ExprContextKind.Decorator }
  | { readonly kind: ExprContextKind.Statement };

function exprContext(file: File, at: u32): ExprContext {
  let depth: u32 = 0;
  let colons: u32 = 0;
  // True while the tokens seen so far only form a path like `a.b(c)`.
  let isPath: boolean = true;
  const iterator = pinned(tokensBefore(file, LintSpanSpan.empty(at)));
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    const opened = it.span();
    if (depth === 0) {
      const text = it.text();
      const holds =
        (text.length === 1 && text[0] === ch(".")) ||
        (text.length === 1 && text[0] === ch(")")) ||
        (text.length === 1 && text[0] === ch("@")) ||
        it.text().every(x => isAsciiAlphanumeric(x) || x === 95 || x === 36 || x >= 128);
      isPath &&= holds;
    }
    const text = it.text();
    if ((text.length >= 2 && text[0] === ch("}")) || (text.length >= 2 && text[0] === ch("`"))) {
      // A template chunk closes a substitution, opens one, or does both.
      if (endsWithText(it.text(), "${")) {
        if (depth === 0) {
          return { kind: ExprContextKind.Substitution };
        }
        depth = (depth - 1) >>> 0;
      }
      depth = (depth + bitOf(startsWithText(it.text(), "}"))) >>> 0;
    } else if (
      (text.length === 1 && text[0] === ch(")")) ||
      (text.length === 1 && text[0] === ch("]")) ||
      (text.length === 1 && text[0] === ch("}"))
    ) {
      depth = (depth + 1) >>> 0;
    } else if (
      ((text.length === 1 && text[0] === ch("(")) ||
        (text.length === 1 && text[0] === ch("[")) ||
        (text.length === 1 && text[0] === ch("{"))) &&
      depth > 0
    ) {
      depth = (depth - 1) >>> 0;
    } else {
      if (text.length === 1 && text[0] === ch("(")) {
        const before: Bytes = wordBefore(file, opened.start);
        if (isText(before, "for") || isText(before, "await")) {
          return { kind: ExprContextKind.For };
        }
        if (isText(before, "if") || isText(before, "while") || isText(before, "switch") || isText(before, "with")) {
          return { kind: ExprContextKind.Condition, value: opened };
        }
        return { kind: ExprContextKind.List, value: [ch("("), ch(")")] };
      }
      if (text.length === 1 && text[0] === ch("[")) {
        const open = opened.start;
        if (file.hir.exprs.some(item => item.pos === open && item.kind.kind === ExprKindTag.Array)) {
          return { kind: ExprContextKind.List, value: [ch("["), ch("]")] };
        }
      }
      if (text.length === 1 && text[0] === ch("[")) {
        return { kind: ExprContextKind.Index };
      }
      if (text.length === 1 && text[0] === ch("{")) {
        const open = opened.start;
        if (file.hir.exprs.some(item => item.pos === open && item.kind.kind === ExprKindTag.Object)) {
          return { kind: ExprContextKind.List, value: [ch("{"), ch("}")] };
        }
      }
      if (((text.length === 1 && text[0] === ch("{")) || (text.length === 1 && text[0] === ch(";"))) && depth === 0) {
        const at = tokenAfter(file, opened).start;
        if (file.hir.members.some(x => x.start === at)) {
          return { kind: ExprContextKind.Field };
        }
        return { kind: ExprContextKind.Statement };
      }
      if (text.length === 1 && text[0] === ch("@") && depth === 0 && isPath) {
        return { kind: ExprContextKind.Decorator };
      }
      if (!(depth > 0)) {
        if (text.length === 1 && text[0] === ch(":")) {
          colons = (colons + 1) >>> 0;
        } else {
          if (text.length === 1 && text[0] === ch("?") && colons === 0) {
            return { kind: ExprContextKind.Conditional, value: opened };
          }
          if (text.length === 1 && text[0] === ch("?")) colons = (colons - 1) >>> 0;
        }
      }
    }
  }
  return { kind: ExprContextKind.Statement };
}

/** oxc's error at the token at `at`, which can't follow the expression before it. */
function afterExpression(file: File, at: u32): SyntaxError {
  const context = exprContext(file, at);
  switch (context.kind) {
    case ExprContextKind.Conditional: {
      const question = context.value;
      return expected(file, "`:`", at).noticedAt(at).andString(question, "Conditional starts here");
    }
    case ExprContextKind.Substitution:
      return expected(file, "`}`", at);
    case ExprContextKind.For:
      return expected(file, "`;`", at);
    case ExprContextKind.Condition: {
      const opened = context.value;
      return expected(file, "`)`", at).noticedAt(at).andString(opened, "Opened here");
    }
    case ExprContextKind.List: {
      const brackets = context.value;
      return inList(file, at, brackets);
    }
    case ExprContextKind.Index:
      return expected(file, "`]`", at);
    case ExprContextKind.Field:
      return expected(file, "`;`", at);
    case ExprContextKind.Decorator:
      return unexpectedAt(file, at);
    case ExprContextKind.Statement:
      return semicolonAfter(endOfTokenBefore(file, at));
  }
}

/** The end of the brackets that open at `open`. */
function endOfBrackets(text: Bytes, open: u32): u32 {
  let at: u32 = open;
  let depth: u32 = 0;
  while (at <= text.length && at !== text.length) {
    const rest = cut(text, at);
    switch (rest[0]) {
      case ch("["):
      case ch("("):
      case ch("{"):
        depth = (depth + 1) >>> 0;
        break;
      case ch("]"):
      case ch(")"):
      case ch("}"):
        depth = Math.max(depth - 1, 0);
        break;
    }
    const more = Math.max(tokenLen(rest), 1) >>> 0;
    at = (at + more) >>> 0;
    if (depth === 0) break;
    at = skipTrivia(text, at);
  }
  return at;
}

/** The `:` of the annotation whose type starts at `at`. The type may be parenthesized. */
function colonBefore(file: File, at: u32): u32 {
  for (;;) {
    const token = tokenBefore(file, LintSpanSpan.empty(at));
    if (token === null) break;
    at = token.span().start;
    if (!isText(token.text(), "(")) break;
  }
  return at;
}

/** A function that has no `{` after the `)` that ends at `end`. */
function withoutBody(file: File, func: Func, end: u32): SyntaxError {
  let start: u32 = func.anchor;
  if (func.kind === FnKind.Decl) {
    start = func.start;
    for (;;) {
      const bytes = slice(file, tokenAt(file, start));
      if (!(isText(bytes, "export") || isText(bytes, "default"))) break;
      start = tokenAfter(file, tokenAt(file, start)).start;
    }
  }
  return error(0, LintSpanSpan.new(start, end), "Expected function body", Stage.Fatal)
    .help({ kind: CowKind.Borrowed, value: "Add a function body (`{}`)." })
    .noticedAt(end);
}

/** A variable with a `:` or a `!` at `at`, after its name. */
function variableWithType(file: File, it: VarDecl, at: u32, all: Pinned<Records<SyntaxError>>): void {
  const at2 = it.pat;
  if (at2 >= file.hir.pats.length) return;
  const name = file.hir.pats[at2];
  const span = opener(file, name.pos, [ch("("), ch(")")]);
  const head = span !== null ? wordBefore(file, span.start) : null;
  if (head !== null && isText(head, "catch")) {
    all.push(expected(file, "`)`", at));
    return;
  }
  if (head !== null && (isText(head, "for") || isText(head, "await"))) {
    all.push(expected(file, "`;`", at));
    return;
  }
  // The declaration ends with the name.
  const kind = it.kind;
  const nameKind = name.kind;
  const message =
    kind === VarKind.Using || kind === VarKind.AwaitUsing
      ? "Using declarations must have an initializer."
      : nameKind.kind === PatKindTag.Object || nameKind.kind === PatKindTag.Array
        ? "Missing initializer in destructuring declaration"
        : kind === VarKind.Const
          ? "Missing initializer in const declaration"
          : "";
  if (message !== "") {
    const help = "Add an initializer (e.g. ` = undefined`) here";
    all.push(error(0, LintSpanSpan.new(name.pos, name.end), message, Stage.Parser).help({ kind: CowKind.Borrowed, value: help }));
  }
  all.push(semicolonAfter(name.end));
}

/**
 * The error for the keyword at `keyword` of a TypeScript-only declaration. oxc reads it as an identifier, which isn't
 * valid after `export`.
 */
function declarationKeyword(file: File, keyword: LintSpanSpan): SyntaxError {
  if (isText(wordBefore(file, keyword.start), "export")) return error(0, keyword, "Unexpected token", Stage.Fatal);
  return semicolonAfter(keyword.end);
}

/** `type a` in the braces of an `import` or `export`, where oxc reads `type` as the name. */
function typeInSpecifier(file: File, keyword: LintSpanSpan): SyntaxError {
  const next = tokenAfter(file, keyword);
  if (!isText(slice(file, next), "as")) {
    return inList(file, next.start, [ch("{"), ch("}")]);
  }
  const name = tokenAfter(file, next);
  const bytes = slice(file, name);
  if ((bytes.length === 1 && bytes[0] === ch("}")) || (bytes.length === 1 && bytes[0] === ch(","))) return unexpectedAt(file, name.start);
  return inList(file, tokenAfter(file, name).start, [ch("{"), ch("}")]);
}

/**
 * `a ? (b): T => c : d` in a JavaScript file, where TypeScript parses `(b): T => c` as `arrow`. For oxc the `:`
 * belongs to the conditional expression, and an expression follows it.
 */
function typeAsExpression(file: File, arrow: Func): SyntaxError {
  const hir = file.hir;
  const text = file.hir.text;
  const at = arrow.ret;
  if (at >= hir.types.length) return unexpectedAt(file, arrow.anchor);
  let ty = hir.types[at];
  const isWord =
    tokenAt(file, ty.pos).end === ty.end &&
    holdsFor(ty.kind, kind => kind.kind === TypeNodeKindTag.Ref || kind.kind === TypeNodeKindTag.Keyword);
  // `void` is an operator without an operand.
  const kind = ty.kind;
  if (isText(slice(file, LintSpanSpan.new(ty.pos, ty.end)), "void")) return unexpectedAt(file, arrow.anchor);
  if (isWord) return afterArrowFunction(file, arrow);
  switch (kind.kind) {
    case TypeNodeKindTag.Fn:
      // oxc parses an arrow function's parameter, or a whole arrow function. Only the end of the statement can follow
      // that.
      // `T < U >`
      return afterArrowFunction(file, arrow);
    case TypeNodeKindTag.Ref:
      if (!kind.args.isEmpty()) return unexpectedAt(file, arrow.anchor);
      break;
    case TypeNodeKindTag.Array:
      // `T[` without an index.
      for (;;) {
        const kind = ty.kind;
        if (kind.kind !== TypeNodeKindTag.Array) break;
        const element = kind.value;
        if (element >= hir.types.length) break;
        const element2 = hir.types[element];
        if (element2.kind.kind !== TypeNodeKindTag.Array) break;
        ty = element2;
      }
      return unexpectedAt(file, Math.max(ty.end - 1, 0));
  }
  // An expression that `=>` can't follow.
  return semicolonAfter(endOfTokenBefore(file, skipTrivia(text, ty.end)));
}

/** oxc's error at the token after the arrow function `arrow`. */
function afterArrowFunction(file: File, arrow: Func): SyntaxError {
  const hir = file.hir;
  const found =
    hir.exprs.find(item => {
      const kind = item.kind;
      return kind.kind === ExprKindTag.Fn && kind.value < hir.fns.length && hir.fns[kind.value].anchor === arrow.anchor;
    }) ?? null;
  const end = found !== null ? found.end : arrow.anchor;
  return afterExpression(file, skipTrivia(file.hir.text, end));
}

/**
 * `export default interface A {}` in a JavaScript file, with its name at `name`. oxc accepts it, except for type
 * parameters and the types of properties and parameters.
 */
function defaultInterface(file: File, name: u32, all: Pinned<Records<SyntaxError>>): void {
  const hir = file.hir;
  const text = file.hir.text;
  const it = hir.interfaces.find(item => item.namePos === name) ?? null;
  if (it === null) return;
  const list = it.typeParams;
  const at = list.start;
  const first = at < hir.typeParams.length && !list.isEmpty() ? hir.typeParams[at] : null;
  const x: u32 | null = first !== null ? Math.max(endOfTokenBefore(file, first.start) - 1, 0) : null;
  const syntaxError: Pinned<SyntaxError> | null = x !== null ? expected(file, "`{`", x) : null;
  if (syntaxError !== null) all.push(syntaxError);
  const [from, to]: [usize, usize] = it.extends_.range();
  const all2: Lasting<u32[]> = from <= to && to <= hir.ids.length ? subarray(hir.ids, from, to) : [];
  for (const extended of all2) {
    if (extended >= hir.types.length) continue;
    const extended2 = hir.types[extended];
    let token = tokenAt(file, extended2.pos);
    while (token.end < extended2.end && !isText(slice(file, token), "<")) {
      token = tokenAfter(file, token);
    }
    if (isText(slice(file, token), "<") && extended2.kind.kind === TypeNodeKindTag.Ref) {
      const at = LintSpanSpan.new(token.start, extended2.end);
      const message = "Type arguments can only be used in TypeScript files.";
      all.push(error(8011, at, message, Stage.Parser).noticedAt(at.end));
    }
  }
  const [from2, to2]: [usize, usize] = it.members.range();
  const members: Lasting<Member[]> = from2 <= to2 && to2 <= hir.members.length ? subarray(hir.members, from2, to2) : [];
  for (const member of members) {
    const at = member.func;
    if (at >= hir.fns.length) {
      const ty = member.ty;
      const x = ty < hir.types.length ? colonBefore(file, hir.types[ty].pos) : null;
      const syntaxError: Pinned<SyntaxError> | null = x !== null ? semicolonAfter(endOfTokenBefore(file, x)) : null;
      if (syntaxError !== null) all.push(syntaxError);
      continue;
    }
    const func = hir.fns[at];
    const [from2, to]: [usize, usize] = func.params.range();
    const params: Lasting<Param[]> = from2 <= to && to <= hir.params.length ? subarray(hir.params, from2, to) : [];
    if (func.kind === FnKind.IndexSignature) {
      let key: Pat | null;
      if (params.length > 0) {
        const at = params[0].pat;
        key = at < hir.pats.length ? hir.pats[at] : null;
      } else {
        key = null;
      }
      const syntaxError: Pinned<SyntaxError> | null = key !== null ? unexpectedAt(file, skipTrivia(text, key.end)) : null;
      if (syntaxError !== null) all.push(syntaxError);
      continue;
    }
    const list = func.typeParams;
    const listAt = list.start;
    const first = listAt < hir.typeParams.length && !list.isEmpty() ? hir.typeParams[listAt] : null;
    const x: u32 | null = first !== null ? Math.max(endOfTokenBefore(file, first.start) - 1, 0) : null;
    const syntaxError: Pinned<SyntaxError> | null = x !== null ? expected(file, "`(`", x) : null;
    if (syntaxError !== null) all.push(syntaxError);
    for (const param of params) {
      const ty = param.ty;
      const at = ty < hir.types.length ? colonBefore(file, hir.types[ty].pos) : null;
      if (at === null) continue;
      all.push(inList(file, at, [ch("("), ch(")")]));
    }
  }
}

/**
 * oxc's parser error for a diagnostic that TypeScript's parser recorded in a JavaScript file. Our parser reports the
 * ones about modifiers and decorators itself.
 */
function translateJsDiagnostic(file: File, it: Pinned<Diagnostic>, all: Pinned<Records<SyntaxError>>): void {
  if (isInJsdoc(file, it.start)) return;
  const hir = file.hir;
  const text = file.hir.text;
  const argument = it.args.length > 0 ? it.args[0] : NOTHING;
  const first = tokenAt(file, it.start);
  let found: Pinned<SyntaxError>;
  switch (it.code) {
    case 8010: {
      const colon = colonBefore(file, it.start);
      const beforeColon = endOfTokenBefore(file, colon);
      const varDecl =
        hir.varDecls.find(item => {
          const ty = item.ty;
          const ty2 = ty < hir.types.length ? hir.types[ty] : null;
          return ty2 !== null && ty2.pos === it.start && ty2.end === it.end;
        }) ?? null;
      if (varDecl !== null) {
        variableWithType(file, varDecl, colon, all);
        return;
      }
      const params = hir.params;
      const index = positionFrom(0, params.length, i => {
        const ty = params[i].ty;
        const ty2 = ty < hir.types.length ? hir.types[ty] : null;
        return ty2 !== null && ty2.pos === it.start && ty2.end === it.end;
      });
      if (index !== null) {
        let left = hir.fns;
        let holds: boolean = false;
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const item = left2[0];
          if (item.kind !== FnKind.IndexSignature) continue;
          const range = item.params.range();
          if (index >= range[0] && index < range[1]) {
            holds = true;
            break;
          }
        }
        if (holds) {
          found = unexpectedAt(file, colon);
        } else {
          found = inList(file, colon, [ch("("), ch(")")]);
        }
      } else {
        const member =
          hir.members.find(item => {
            const ty = item.ty;
            const ty2 = ty < hir.types.length ? hir.types[ty] : null;
            return ty2 !== null && ty2.pos === it.start && ty2.end === it.end;
          }) ?? null;
        if (member !== null) {
          if ((member.flags & FLAGS_ACCESSOR) !== 0) {
            found = semicolonAfter(beforeColon);
          } else {
            found = expected(file, "`;`", colon);
          }
        } else {
          const arrow =
            hir.fns.find(item => {
              const ty = item.ret;
              const ty2 = ty < hir.types.length ? hir.types[ty] : null;
              return ty2 !== null && ty2.pos === it.start && ty2.end === it.end;
            }) ?? null;
          if (arrow !== null) {
            const open = endOfTokenBefore(file, Math.max(beforeColon - 1, 0));
            switch (arrow.kind) {
              case FnKind.Expr:
                found = expected(file, "`{`", colon);
                break;
              case FnKind.Arrow: {
                const at = (open - 1) >>> 0;
                if (at < text.length && text[at] === ch("(")) {
                  const message = "Empty parenthesized expression";
                  found = error(0, LintSpanSpan.new((open - 1) >>> 0, beforeColon), message, Stage.Fatal);
                  break;
                }
                if (exprContext(file, colon).kind === ExprContextKind.Conditional) {
                  // The `:` belongs to the conditional expression, and the type is an arrow function's parameter.
                  found = typeAsExpression(file, arrow);
                  break;
                }
                found = afterExpression(file, colon);
                break;
              }
              default:
                found = withoutBody(file, arrow, beforeColon);
            }
          } else {
            found = unexpectedAt(file, colon);
          }
        }
      }
      break;
    }
    case 8017: {
      // A function without a body. The diagnostic covers the whole function.
      const fns = hir.fns;
      let best: Func | null = null;
      let top: u32 | null = null;
      for (const fn of fns) {
        if (!(fn.body.kind === FnBodyKind.None && fn.anchor >= it.start && fn.anchor < it.end)) continue;
        const key = fn.anchor;
        if (top === null || orderOf(key, top) < 0) {
          best = fn;
          top = key;
        }
      }
      if (best === null) {
        all.push(unexpectedAt(file, it.start));
        return;
      }
      const at = best.params.start;
      const key = at < hir.params.length ? hir.params[at] : null;
      const key2 = key !== null ? (key.pat < hir.pats.length ? hir.pats[key.pat] : null) : null;
      if (best.kind === FnKind.IndexSignature && key2 !== null) {
        // `[a` starts a computed name.
        found = unexpectedAt(file, skipTrivia(text, key2.end));
      } else {
        const at = best.anchor;
        if (!(at < text.length && text[at] === ch("("))) return;
        found = withoutBody(file, best, endOfBrackets(text, best.anchor));
      }
      break;
    }
    case 8004: {
      // Type parameters. The diagnostic starts after the `<`.
      const lessThan = Math.max(endOfTokenBefore(file, it.start) - 1, 0);
      const name = tokenBefore(file, LintSpanSpan.empty(lessThan));
      const isClass = name !== null && (isText(name.text(), "class") || isText(wordBefore(file, name.span().start), "class"));
      if (isClass) {
        found = expected(file, "`{`", lessThan);
      } else {
        found = expected(file, "`(`", lessThan);
      }
      break;
    }
    case 8009:
      if (isText(argument, "?")) {
        const params = hir.params;
        let index: usize | null = null;
        let count = 0;
        for (const param of params) {
          if ((param.flags & FLAGS_OPTIONAL) !== 0) {
            const pat = param.pat;
            const name = pat < hir.pats.length ? hir.pats[pat] : null;
            if (name !== null && skipTrivia(text, name.end) === it.start) {
              index = count;
              break;
            }
          }
          count++;
        }
        if (index === null) return;
        const fns = hir.fns;
        let holds: boolean = false;
        for (const fn of fns) {
          if (fn.kind === FnKind.Arrow) {
            const range = fn.params.range();
            if (index >= range[0] && index < range[1]) {
              let holds2: boolean = fn.params.start !== index || paramIdIsSome(fn.thisParam);
              if (!holds2) {
                let holds: boolean;
                if (index < hir.params.length) {
                  // oxc only recognizes parentheses as an arrow function's head by what follows the first name. Otherwise
                  // it's parsing an expression when it fails.
                  const at = hir.params[index].pat;
                  const name = at < hir.pats.length ? hir.pats[at] : null;
                  holds = name !== null && name.kind.kind === PatKindTag.Ident;
                } else {
                  holds = false;
                }
                holds2 = !holds;
              }
              if (holds2) {
                holds = true;
                break;
              }
            }
          }
        }
        if (holds) {
          found = unexpectedAt(file, tokenAfter(file, first).start);
        } else {
          found = inList(file, it.start, [ch("("), ch(")")]);
        }
        break;
      }
      // The parameters are missing, which TypeScript's parser has already reported.
      // oxc accepts it after a class member's name.
      return;
    case 8012:
    case 1042:
    case 1206:
    case 8038:
      return;
    case 8011: {
      const lessThan = Math.max(endOfTokenBefore(file, it.start) - 1, 0);
      let last: u32;
      if (it.end === 0xffffffff) {
        last = it.start;
      } else {
        const end = it.end;
        last = end;
      }
      const at = LintSpanSpan.new(lessThan, (skipTrivia(text, last) + 1) >>> 0);
      const message = "Type arguments can only be used in TypeScript files.";
      found = error(8011, at, message, Stage.Parser).noticedAt(at.end);
      break;
    }
    case 8005: {
      const message = "'implements' clauses can only be used in TypeScript files.";
      found = error(8005, first, message, Stage.Parser);
      break;
    }
    case 8016:
    case 8037: {
      const exprs = hir.exprs;
      let best: SemaHirExpr | null = null;
      let top: u32 | null = null;
      for (const expr of exprs) {
        if (expr.end !== it.end) continue;
        const kind = expr.kind;
        if (!(kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.AsConst || kind.kind === ExprKindTag.Satisfies)) continue;
        const key = expr.pos;
        if (top === null || orderOf(key, top) < 0) {
          best = expr;
          top = key;
        }
      }
      if (best === null) {
        all.push(unexpectedAt(file, it.start));
        return;
      }
      const message =
        it.code === 8016
          ? "Type assertion expressions can only be used in TypeScript files."
          : "Type satisfaction expressions can only be used in TypeScript files.";
      const whole = LintSpanSpan.new(best.pos, best.end);
      found = error(it.code & 0xffff, whole, message, Stage.Parser).noticedAt(best.end);
      break;
    }
    case 8013:
      if (isText(slice(file, first), "let") && tokenAfter(file, first).end === it.end) {
        const before = wordBefore(file, it.start);
        if (
          !((before.length === 1 && before[0] === ch(")")) || isText(before, "else") || isText(before, "do")) &&
          file.hir.stmts.some(x => x.start === it.start)
        ) {
          // `let !a` at the start of a statement, where oxc expects a variable name. As the body of another statement,
          // `let` is an identifier.
          found = unexpectedAt(file, Math.max(it.end - 1, 0));
          break;
        }
      }
      // `a!`
      found = afterExpression(file, Math.max(it.end - 1, 0));
      break;
    case 8006:
      if (isText(argument, "enum")) return;
      if (isText(argument, "import type")) {
        const name = tokenAfter(file, tokenAfter(file, first));
        if (isText(slice(file, name), "from")) {
          found = unexpectedAt(file, tokenAfter(file, name).start);
        } else {
          found = expected(file, "`from`", name.start);
        }
      } else if (isText(argument, "export type") || isText(argument, "export as namespace")) {
        found = unexpectedAt(file, tokenAfter(file, first).start);
      } else if (isText(argument, "import...type") || isText(argument, "export...type")) {
        found = typeInSpecifier(file, first);
      } else if (isText(argument, "module") && isText(slice(file, first), "export")) {
        // The diagnostic is at the statement, because the module's name isn't a word.
        found = unexpectedAt(file, tokenAfter(file, first).start);
      } else {
        done5: {
          if (isText(argument, "module")) {
            const bytes = slice(file, first);
            if (isText(bytes, "module") || isText(bytes, "declare")) {
              found = semicolonAfter(first.end);
              break done5;
            }
          }
          // The diagnostic is at the name.
          const keyword = tokenBefore(file, first);
          if (keyword !== null) {
            if (isText(wordBefore(file, keyword.span().start), "default")) {
              // oxc accepts `export default interface A {}` in every file.
              defaultInterface(file, it.start, all);
              // The `b` in `namespace a.b`.
              return;
            }
          }
          if (keyword !== null && isText(keyword.text(), ".")) return;
          if (keyword !== null) {
            found = declarationKeyword(file, keyword.span());
          } else {
            found = unexpectedAt(file, it.start);
          }
        }
      }
      break;
    case 8008: {
      // A type alias. The diagnostic is at its name.
      const keyword = tokenBefore(file, first);
      if (keyword !== null) {
        found = declarationKeyword(file, keyword.span());
      } else {
        found = unexpectedAt(file, it.start);
      }
      break;
    }
    case 8002: {
      const keyword = isText(slice(file, first), "export") ? tokenAfter(file, first) : first;
      const name = tokenAfter(file, keyword);
      const afterName = tokenAfter(file, name);
      if (isText(slice(file, name), "type") && !isText(slice(file, afterName), "=")) {
        all.push(expected(file, "`from`", afterName.start));
        return;
      }
      const message = "'import ... =' can only be used in TypeScript files.";
      const help = "TypeScript transforms 'import ... =' to 'const ... ='";
      found = error(8002, LintSpanSpan.new(keyword.start, it.end), message, Stage.Parser).help({ kind: CowKind.Borrowed, value: help });
      break;
    }
    case 8003:
      found = unexpectedAt(file, tokenAfter(file, first).start);
      break;
    case 1255: {
      // The `!` after a name. The parser itself reports the one after a property.
      const varDecls = hir.varDecls;
      let varDecl: VarDecl | null = null;
      for (const varDecl2 of varDecls) {
        if ((varDecl2.flags & FLAGS_DEFINITE) !== 0) {
          const pat = varDecl2.pat;
          const name = pat < hir.pats.length ? hir.pats[pat] : null;
          if (name !== null && skipTrivia(text, name.end) === it.start) {
            varDecl = varDecl2;
            break;
          }
        }
      }
      if (varDecl !== null) {
        variableWithType(file, varDecl, it.start, all);
        return;
      }
      return;
    }
    case 1003: {
      // A parameter `this`.
      const fns = hir.fns;
      let func: Func | null = null;
      for (const fn of fns) {
        const at = fn.thisParam;
        const first = at < hir.params.length ? hir.params[at] : null;
        const [from, to]: [usize, usize] = fn.params.range();
        const others: Lasting<Param[]> = from <= to && to <= hir.params.length ? subarray(hir.params, from, to) : [];
        const params: Lasting<Param[]> = first !== null ? [first] : [];
        if (fn.kind === FnKind.Arrow) {
          let holds: boolean = false;
          outer2: {
            for (const param of params) {
              if (param.pos === it.start) {
                holds = true;
                break outer2;
              }
            }
            for (const other of others) {
              if (other.pos === it.start) {
                holds = true;
                break outer2;
              }
            }
          }
          if (holds) {
            func = fn;
            break;
          }
        }
      }
      if (func !== null) {
        // In parentheses, `this` is an expression.
        found = afterExpression(file, func.anchor);
      } else {
        const message = "Identifier expected. 'this' is a reserved word that cannot be used here.";
        found = error(0, first, message, Stage.Fatal);
      }
      break;
    }
    default:
      found = unexpectedAt(file, it.start);
  }
  all.push(found);
}

/** `<T>a` and `<T>() => a` in a `.mts` or `.cts` file, where they could be JSX. */
function reservedInMtsAndCts(file: File, all: Pinned<Records<SyntaxError>>): void {
  const hir = file.hir;
  const exprs = hir.exprs;
  for (let i = 0; i < exprs.length; i++) {
    const raw = exprs[i];
    const kind = raw.kind;
    const isCast = kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.AsConst;
    if (!isCast || exprInTree(file, i) === null) continue;
    const cast = AstExprExpr.fromRaw(file, i >>> 0);
    if (cast.isAngleBracketAssertion()) {
      const message = "This syntax is reserved in files with the .mts or .cts extension. Use an `as` expression instead.";
      all.push(error(7059, cast.span(), message, Stage.Parser).noticedAt(cast.span().end));
    }
  }
  const fns = hir.fns;
  for (let i = 0; i < fns.length; i++) {
    const raw = fns[i];
    const isInTree = i < file.bound.fns.length && file.bound.fns[i].owner.kind !== FnOwnerKind.None;
    if (raw.kind !== FnKind.Arrow || raw.typeParams.len !== 1 || !isInTree) continue;
    const at = raw.typeParams.start;
    if (at >= hir.typeParams.length) continue;
    const only = hir.typeParams[at];
    const after = skipTrivia(file.hir.text, only.end);
    if (typeNodeIdIsNone(only.constraint) && !(after < file.hir.text.length && file.hir.text[after] === ch(","))) {
      const name = only.pos <= file.hir.text.length ? cut(file.hir.text, only.pos) : NOTHING;
      const name2 = LintSpanSpan.new(only.pos, (only.pos + (tokenLen(name) >>> 0)) >>> 0);
      const message = "This syntax is reserved in files with the .mts or .cts extension. Add a trailing comma or explicit constraint.";
      all.push(error(7060, name2, message, Stage.Parser));
    }
  }
}

/**
 * The errors the parser recorded for oxc, plus the parser's own diagnostics that oxc also reports. This doesn't use
 * the scopes or a node's surroundings, so it works on a tree with holes.
 *
 * `stop` is the index of the diagnostic where oxc's parser gives up. oxc's parser never reaches the code behind later
 * diagnostics, unless oxc notices the error before the `stop` offset. That happens because our parser checks a
 * member's modifiers only once it has the whole member. Diagnostics about TypeScript syntax in JavaScript are appended
 * after parsing, so they get the same offset test.
 */
export function recordedErrors(file: File, stop: usize | null): Records<SyntaxError> {
  const diagnostics = file.hir.diagnostics;
  const diagnostic = stop !== null ? (stop < diagnostics.length ? diagnostics[stop] : null) : null;
  const givesUpAt = diagnostic !== null ? diagnostic.start : null;
  const all = pinned(new Records<SyntaxError>());
  const found = pinned(new Records<SyntaxError>());
  for (let diagnosticIndex = 0; diagnosticIndex < diagnostics.length; diagnosticIndex++) {
    const it = diagnostics[diagnosticIndex];
    if (it.kind === DiagnosticKind.Js) {
      translateJsDiagnostic(file, it, found);
    } else {
      const recordedError = decodeRecordedError(file, it);
      if (recordedError !== null) found.push(recordedError);
    }
    const isAfterStop = it.kind === DiagnosticKind.Js || (stop !== null && diagnosticIndex > stop);
    for (const item of found.drainFrom(0)) {
      if (!(!isAfterStop || givesUpAt === null || syntaxErrorOrder(item) < givesUpAt)) continue;
      all.push(item);
    }
  }
  return all.moved();
}

/**
 * `has_scopes` is false for oxfmt, whose file has no symbols. Only the semantic pass's errors need them, and oxfmt
 * doesn't run that pass.
 */
export function errors(file: File, hasScopes: boolean): Records<SyntaxError> {
  const all = pinned(recordedErrors(file, null));
  if (file.isJs) {
    if (hasRareSyntax(file, NESTED_MODULE_SYNTAX)) nestedModuleSyntax(file, all);
    return all.moved();
  }
  modules(file, all);
  const path = file.path;
  if (
    path.length >= 4 &&
    path[path.length - 4] === ch(".") &&
    (path[path.length - 3] === ch("m") || path[path.length - 3] === ch("c")) &&
    path[path.length - 2] === ch("t") &&
    path[path.length - 1] === ch("s")
  )
    reservedInMtsAndCts(file, all);
  if (hasRareSyntax(file, TYPE_PARAMETER_MODIFIER)) typeParameters(file, all);
  if (hasRareSyntax(file, JSDOC_TYPE)) jsdocTypes(file, all);
  if (hasRareSyntax(file, TYPE_PREDICATE)) typePredicates(file, all);
  if (hasRareSyntax(file, ODD_LOOP_HEAD)) loopHeads(file, hasScopes, all);
  return all.moved();
}
