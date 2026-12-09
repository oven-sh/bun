"use on demand";
"use among threads";
import { Ref } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type List, body } from "../../ast/index.ts";
import { nodeEq } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isDirective, isTopLevelExpressionStatement } from "../../utils/ast-utils.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unused expressions. */
export class NoUnusedExpressions implements Value {
  constructor(readonly config: Config) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-unused-expressions", Kind.Suggestion).hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Expr]);
  }

  static new(options: Lasting<Json[]>): NoUnusedExpressions {
    return new NoUnusedExpressions(Config.new(options));
  }

  start(given: File): [Node, u32] | null | undefined {
    return null;
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoUnusedExpressions, [Node, u32] | null>>): void {
    if (isObviouslyUsed(statement)) return;
    const old = cx.state;
    cx.state = null as [Node, u32] | null;
    let prologue = old;
    const ref = new Ref<[Node, u32] | null>(prologue);
    noUnusedExpressionsCheck(this.config, statement, ref, cx);
    prologue = ref.value;
    cx.state = prologue;
  }
}

const UNUSED_EXPRESSION: Message = Message.new(
  "unusedExpression",
  "Expected an assignment or function call and instead saw an expression.",
);

export class Config implements Value {
  constructor(
    readonly allowShortCircuit: boolean,
    readonly allowTernary: boolean,
    readonly allowTaggedTemplates: boolean,
    readonly enforceForJsx: boolean,
    readonly ignoreDirectives: boolean,
  ) {}

  static new(options: Lasting<Json[]>): Config {
    const options2 = optionsObject(options, 0);
    return new Config(
      /* allowShortCircuit */ objectBoolOr(options2, "allowShortCircuit", false),
      /* allowTernary */ objectBoolOr(options2, "allowTernary", false),
      /* allowTaggedTemplates */ objectBoolOr(options2, "allowTaggedTemplates", false),
      /* enforceForJsx */ objectBoolOr(options2, "enforceForJSX", false),
      /* ignoreDirectives */ objectBoolOr(options2, "ignoreDirectives", false),
    );
  }

  /** True if evaluating `e` has no side effects. An unknown kind of expression counts as having some. */
  isDisallowed(e: Expr): boolean {
    const parts = pinned(new Vec<Expr>(64));
    parts.push(e);
    // `e` is disallowed if one of these is.
    while (parts.length > 0) {
      const e = parts.pop();
      const kind = e.kind();
      let isDisallowed2: boolean;
      switch (kind.kind) {
        case ExprKindTag.Array:
        case ExprKindTag.Fn:
        case ExprKindTag.Class:
        case ExprKindTag.Ident:
        case ExprKindTag.String:
        case ExprKindTag.Number:
        case ExprKindTag.BigInt:
        case ExprKindTag.Regex:
        case ExprKindTag.True:
        case ExprKindTag.False:
        case ExprKindTag.Null:
        case ExprKindTag.Dot:
        case ExprKindTag.Index:
        case ExprKindTag.ImportMeta:
        case ExprKindTag.NewTarget:
        case ExprKindTag.Object:
        case ExprKindTag.Template:
        case ExprKindTag.This:
          isDisallowed2 = true;
          break;
        case ExprKindTag.Binary:
          if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
            const right = kind.right;
            parts.push(right);
            isDisallowed2 = !this.allowShortCircuit;
            break;
          }
          isDisallowed2 = true;
          break;
        case ExprKindTag.Cond: {
          const { yes, no } = kind;
          parts.pushAll(yes, no);
          isDisallowed2 = !this.allowTernary;
          break;
        }
        case ExprKindTag.Jsx:
          isDisallowed2 = this.enforceForJsx;
          break;
        case ExprKindTag.TaggedTemplate:
          isDisallowed2 = !this.allowTaggedTemplates;
          break;
        case ExprKindTag.Unary:
          switch (kind.op) {
            case UnOp.Plus:
            case UnOp.Minus:
            case UnOp.BitNot:
            case UnOp.Not:
            case UnOp.Typeof:
              isDisallowed2 = true;
              break;
            default:
              isDisallowed2 = false;
          }
          break;
        case ExprKindTag.As: {
          const expr = kind.expr;
          parts.push(expr);
          isDisallowed2 = false;
          break;
        }
        case ExprKindTag.AsConst: {
          const expr = kind.value;
          parts.push(expr);
          isDisallowed2 = false;
          break;
        }
        case ExprKindTag.NonNull: {
          const expr = kind.value;
          parts.push(expr);
          isDisallowed2 = false;
          break;
        }
        case ExprKindTag.Instantiation: {
          const expr = kind.expr;
          parts.push(expr);
          isDisallowed2 = false;
          break;
        }
        default:
          isDisallowed2 = false;
      }
      if (isDisallowed2) return true;
    }
    return false;
  }
}

function looksLikeDirective(statement: Stmt): boolean {
  "use inline";
  const expr = statement.asExpr();
  return expr !== null && expr.asString() !== null;
}

/** True if `statement` is where a directive can be, even if the parser doesn't mark it as one, as with ES3. */
function isInDirectivePrologue(statement: Stmt, known: Ref<[Node, u32] | null>): boolean {
  if (!looksLikeDirective(statement) || !isTopLevelExpressionStatement(statement)) return false;
  const parent = statement.parent();
  const node = known.value;
  if (node !== null && nodeEq(node[0], parent)) {
    const end = node[1];
    return statement.span().start < end;
  }
  const siblings = bodyWithDirectives(parent);
  if (siblings === null) return false;
  const result = siblings.find(Stmt, sibling => !looksLikeDirective(sibling));
  const end = result !== null ? result.span().start : 0xffffffff;
  known.value = [parent, end];
  return statement.span().start < end;
}

/** Returns the body of a program, function or namespace, which are the bodies that can start with directives. */
function bodyWithDirectives(parent: Node): List<Stmt> | null {
  switch (parent.kind) {
    case NodeKind.File: {
      const file = parent.value;
      return body(file);
    }
    case NodeKind.Func:
      return parent.value.bodyStatements();
    case NodeKind.Stmt: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === StmtKindTag.Module) return kind.value.innermost().body();
      return null;
    }
    default:
      return null;
  }
}

/** Fast path: true if `statement` is a call, an assignment or an `await`, like most. `check` never reports those. */
export function isObviouslyUsed(statement: Stmt): boolean {
  "use inline";
  const expr = statement.asExpr();
  if (expr === null) return false;
  const tag = expr.tag();
  return tag === ExprTag.Call || tag === ExprTag.Assign || tag === ExprTag.Await;
}

/** The whole rule, for an expression statement. typescript-eslint's rule of the same name behaves the same. */
export function noUnusedExpressionsCheck<R>(
  config: Config,
  statement: Stmt,
  prologue: Ref<[Node, u32] | null>,
  cx: Pinned<Cx<R, [Node, u32] | null>>,
): void {
  "use noinline";
  const e = statement.asExpr();
  if (
    e !== null &&
    config.isDisallowed(e) &&
    !isDirective(statement) &&
    !(config.ignoreDirectives && isInDirectivePrologue(statement, prologue))
  ) {
    const report = pinned(cx.report(statement, UNUSED_EXPRESSION));
    const kind = e.kind();
    const gone = pinned(
      report.hint(
        kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Dot
          ? "The value is unused. Did you mean to call it?"
          : kind.kind === ExprKindTag.Binary && (kind.op === BinOp.EqEq || kind.op === BinOp.EqEqEq)
            ? "The result is unused. Did you mean =?"
            : "The value is unused, so this does nothing.",
      ),
    );
    gone.drop();
  }
}
