"use on demand";
"use among threads";
import { holdsFor } from "../../../../rust/core.ts";
import type { Expr } from "../../ast/expr.ts";
import { nodeEq, nodeFromAstStmtStmt, nodeFromExprExpr, nodeSpan } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { ExprTag, FnKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `await` inside of loops. */
export class NoAwaitInLoop implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-await-in-loop", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Await]).withStmts([StmtTag.ForOf]).varDecls();
  }

  validate(awaitNode: Node, cx: Pinned<Cx<NoAwaitInLoop, Pinned<AncestorMemo<boolean>>>>): void {
    "use noinline";
    const isInLoop = cx.state.find(awaitNode, (node, parent) => {
      if (isBoundary(parent)) return false;
      return isLooped(node, parent) || null;
    });
    if (isInLoop === true) {
      const whole = nodeSpan(awaitNode);
      // oxlint reports at the keyword, which it assumes is four bytes after the start of a `for`.
      let reportSpan: Span;
      if (!cx.base.file.language.isOxlint) {
        reportSpan = whole;
      } else if (
        (cx.base.file.language.isOxlint as boolean) &&
        awaitNode.kind === NodeKind.Stmt &&
        awaitNode.value.tag() === StmtTag.ForOf
      ) {
        reportSpan = Span.new((whole.start + 4) >>> 0, (whole.start + 9) >>> 0);
      } else {
        reportSpan = Span.new(whole.start, (whole.start + 5) >>> 0);
      }
      cx.report(reportSpan, UNEXPECTED_AWAIT).drop();
    }
  }

  static new(given: Lasting<Json[]>): NoAwaitInLoop {
    return new NoAwaitInLoop();
  }

  start(file: File): Pinned<AncestorMemo<boolean>> | null {
    return file.hasStmts_5([StmtTag.For, StmtTag.ForIn, StmtTag.ForOf, StmtTag.While, StmtTag.DoWhile])
      ? AncestorMemo.default<boolean>()
      : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoAwaitInLoop, Pinned<AncestorMemo<boolean>>>>): void {
    "use inline";
    this.validate(nodeFromExprExpr(e), cx);
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoAwaitInLoop, Pinned<AncestorMemo<boolean>>>>): void {
    "use inline";
    const forOf = stmt.asForOf();
    if (forOf !== null && forOf[3]) this.validate(nodeFromAstStmtStmt(stmt), cx);
  }

  /** The statement is validated once, with its first declarator. */
  onVarDecl(declaration: VarDecl, cx: Pinned<Cx<NoAwaitInLoop, Pinned<AncestorMemo<boolean>>>>): void {
    if (declaration.varKind() === VarKind.AwaitUsing) {
      const parent = declaration.parent();
      if (parent.kind === NodeKind.Stmt) {
        const stmt = parent.value;
        const stmtVar = stmt.asVar();
        const varDecl2 = stmtVar !== null ? stmtVar.first(VarDecl) : null;
        if (varDecl2 !== null && varDecl2.eq(declaration)) this.validate(nodeFromAstStmtStmt(stmt), cx);
      }
    }
  }
}

const UNEXPECTED_AWAIT: Message = Message.new("unexpectedAwait", "Unexpected `await` inside a loop.");

function isAwaitUsing(stmt: Stmt): boolean {
  const stmtVar = stmt.asVar();
  const varDecl = stmtVar !== null ? stmtVar.first(VarDecl) : null;
  return varDecl !== null && varDecl.varKind() === VarKind.AwaitUsing;
}

/** ESLint's `isBoundary`. A `for await` iterates asynchronously on purpose. */
function isBoundary(node: Node): boolean {
  if (node.kind === NodeKind.Func) {
    const func = node.value;
    return func.kind() !== FnKind.StaticBlock;
  }
  if (node.kind === NodeKind.Stmt) {
    const stmt = node.value;
    const forOf = stmt.asForOf();
    return forOf !== null && forOf[3];
  }
  return false;
}

/** ESLint's `isLooped` */
function isLooped(node: Node, parent: Node): boolean {
  if (parent.kind !== NodeKind.Stmt) return false;
  const parent2 = parent.value;
  if (!parent2.isLoop()) return false;
  // oxlint only recognizes a body that's a block or an expression, and misses a test that's a member access or is
  // wrapped in a type.
  const isOxlint = parent2.file.language.isOxlint;
  const kind = parent2.kind();
  let left: Stmt;
  let body: Stmt;
  let test: Expr;
  let body2: Stmt;
  arm2: {
    switch (kind.kind) {
      case StmtKindTag.For: {
        const test = kind.test;
        const update = kind.update;
        const body = kind.body;
        let holds: boolean;
        if (test !== null) {
          holds = nodeEq({ kind: NodeKind.Expr, value: test }, node);
          if (holds) {
            const tags: Lasting<ExprTag[]> = [
              ExprTag.Dot,
              ExprTag.Index,
              ExprTag.As,
              ExprTag.AsConst,
              ExprTag.Satisfies,
              ExprTag.NonNull,
              ExprTag.Instantiation,
              ExprTag.Jsx,
            ];
            const it =
              !isOxlint ||
              test.isParenthesized() ||
              test.isChainRoot() ||
              holdsFor(
                test.tag(),
                tag =>
                  !(
                    tag === tags[0] ||
                    tag === tags[1] ||
                    tag === tags[2] ||
                    tag === tags[3] ||
                    tag === tags[4] ||
                    tag === tags[5] ||
                    tag === tags[6] ||
                    tag === tags[7]
                  ),
              );
            holds = it;
          }
        } else {
          holds = false;
        }
        let holds2 = holds;
        if (!holds2) {
          if (update !== null) {
            holds2 = nodeEq({ kind: NodeKind.Expr, value: update }, node);
            if (holds2) {
              const tags: Lasting<ExprTag[]> = [
                ExprTag.Dot,
                ExprTag.Index,
                ExprTag.As,
                ExprTag.AsConst,
                ExprTag.Satisfies,
                ExprTag.NonNull,
                ExprTag.Instantiation,
                ExprTag.Jsx,
              ];
              const it =
                !isOxlint ||
                update.isParenthesized() ||
                update.isChainRoot() ||
                holdsFor(
                  update.tag(),
                  tag =>
                    !(
                      tag === tags[0] ||
                      tag === tags[1] ||
                      tag === tags[2] ||
                      tag === tags[3] ||
                      tag === tags[4] ||
                      tag === tags[5] ||
                      tag === tags[6] ||
                      tag === tags[7]
                    ),
                );
              holds2 = it;
            }
          } else {
            holds2 = false;
          }
        }
        return (
          holds2 ||
          (nodeEq({ kind: NodeKind.Stmt, value: body }, node) && (!isOxlint || body.asBlock() !== null || body.tag() === StmtTag.Expr))
        );
      }
      case StmtKindTag.ForOf: {
        const { left: left2, body: body2 } = kind;
        left = left2;
        body = body2;
        break;
      }
      case StmtKindTag.ForIn: {
        const { left: left2, body: body2 } = kind;
        left = left2;
        body = body2;
        break;
      }
      case StmtKindTag.While: {
        const { test: test2, body } = kind;
        test = test2;
        body2 = body;
        break arm2;
      }
      case StmtKindTag.DoWhile: {
        const body = kind.body;
        test = kind.test;
        body2 = body;
        break arm2;
      }
      default:
        return false;
    }
    return (
      (nodeEq({ kind: NodeKind.Stmt, value: body }, node) && (!isOxlint || body.asBlock() !== null || body.tag() === StmtTag.Expr)) ||
      (nodeEq({ kind: NodeKind.Stmt, value: left }, node) && isAwaitUsing(left))
    );
  }
  const e: Expr | null = test;
  let holds: boolean;
  if (e !== null) {
    holds = nodeEq({ kind: NodeKind.Expr, value: e }, node);
    if (holds) {
      const tags: Lasting<ExprTag[]> = [
        ExprTag.Dot,
        ExprTag.Index,
        ExprTag.As,
        ExprTag.AsConst,
        ExprTag.Satisfies,
        ExprTag.NonNull,
        ExprTag.Instantiation,
        ExprTag.Jsx,
      ];
      const it =
        !isOxlint ||
        e.isParenthesized() ||
        e.isChainRoot() ||
        holdsFor(
          e.tag(),
          tag =>
            !(
              tag === tags[0] ||
              tag === tags[1] ||
              tag === tags[2] ||
              tag === tags[3] ||
              tag === tags[4] ||
              tag === tags[5] ||
              tag === tags[6] ||
              tag === tags[7]
            ),
        );
      holds = it;
    }
  } else {
    holds = false;
  }
  return (
    holds ||
    (nodeEq({ kind: NodeKind.Stmt, value: body2 }, node) && (!isOxlint || body2.asBlock() !== null || body2.tag() === StmtTag.Expr))
  );
}
