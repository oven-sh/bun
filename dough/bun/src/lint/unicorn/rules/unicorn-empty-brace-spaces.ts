"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { type Class, FnBodyKind, type Func, Member, Prop } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { Stmt, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { commentsIn } from "../../tokens/index.ts";
import { ExprTag, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce no spaces between braces. */
export class EmptyBraceSpaces implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "empty-brace-spaces", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Object]).funcs().classes().withStmts([StmtTag.Block]);
  }

  static new(given: Lasting<Json[]>): EmptyBraceSpaces {
    return new EmptyBraceSpaces();
  }

  onExpr(e: Expr, cx: Pinned<Cx<EmptyBraceSpaces>>): void {
    // Not a pattern, nor the attributes of an import.
    if (e.asObject()?.isEmpty(Prop) === true && e.span().len() > 2 && e.parent().kind !== NodeKind.File && !e.isAssignmentTarget()) {
      unicornEmptyBraceSpacesCheck(e.span(), e.span(), "{}", cx);
    }
  }

  onFunc(func: Func, cx: Pinned<Cx<EmptyBraceSpaces>>): void {
    const body = func.body();
    if (body.kind === FnBodyKind.Block && body.value.isEmpty(Stmt)) {
      const braces = func.bodySpan();
      if (braces !== null) {
        if (func.kind() === FnKind.StaticBlock) {
          unicornEmptyBraceSpacesCheck(braces, func.span(), "static {}", cx);
          return;
        }
        unicornEmptyBraceSpacesCheck(braces, braces, "{}", cx);
      }
    }
  }

  onClass(class_: Class, cx: Pinned<Cx<EmptyBraceSpaces>>): void {
    if (class_.members().isEmpty(Member)) unicornEmptyBraceSpacesCheck(class_.bodySpan(), class_.bodySpan(), "{}", cx);
  }

  onStmt(block: Stmt, cx: Pinned<Cx<EmptyBraceSpaces>>): void {
    if (block.asBlock()?.isEmpty(Stmt) === true) unicornEmptyBraceSpacesCheck(block.span(), block.span(), "{}", cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const EMPTY_BRACE_SPACES: Message = Message.new("", "No spaces inside empty pair of braces allowed");

/** `braces` spans from the `{` to the `}`, with only whitespace and comments in between. `span` is what's reported. */
function unicornEmptyBraceSpacesCheck(braces: Span, span: Span, replacement: string, cx: Pinned<Cx<EmptyBraceSpaces>>): void {
  "use noinline";
  if (braces.len() > 2 && commentsIn(cx.base.file, span).next() === null) {
    cx.report(span, EMPTY_BRACE_SPACES)
      .fix(fixer => pinned(fixerReplace(fixer, span, replacement)))
      .drop();
  }
}
