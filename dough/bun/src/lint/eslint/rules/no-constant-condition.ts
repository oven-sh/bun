"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { subarray } from "dough";
import { Expr } from "../../ast/expr.ts";
import { nodeEnclosingFunction } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectGet, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { isConstant } from "../../utils/ast-utils.ts";
import { EMPTY_ID_LIST, ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonAsBool, jsonAsStr } from "../../../sema/json.ts";

/** Disallow constant expressions in conditions. */
export class NoConstantCondition implements Value {
  constructor(readonly checkLoops: CheckLoops) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-constant-condition", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Cond]).withStmts([StmtTag.If, StmtTag.While, StmtTag.DoWhile, StmtTag.For]);
  }

  static report(test: Expr, cx: Pinned<Cx<NoConstantCondition>>): void {
    "use noinline";
    cx.report(reportSpan(test), UNEXPECTED).drop();
  }

  checkLoop(statement: Stmt, cx: Pinned<Cx<NoConstantCondition>>): void {
    "use noinline";
    // A `yield` in the `init` of a `for` is evaluated once, before the loop.
    let test: Expr;
    const kind = statement.kind();
    let from: u32;
    switch (kind.kind) {
      case StmtKindTag.While: {
        const test2 = kind.test;
        // For oxlint `(true)` is a ParenthesizedExpression, not the BooleanLiteral it exempts.
        if (
          this.checkLoops === CheckLoops.AllExceptWhileTrue &&
          test2.tag() === ExprTag.True &&
          !(cx.base.file.language.isOxlint && test2.isParenthesized())
        )
          return;
        test = test2;
        from = statement.span().start;
        break;
      }
      case StmtKindTag.DoWhile:
        test = kind.test;
        from = statement.span().start;
        break;
      case StmtKindTag.For:
        if (kind.test !== null) {
          const test2 = kind.test;
          test = test2;
          from = test2.span().start;
          break;
        }
        return;
      default:
        return;
    }
    // oxlint only looks for a `yield` with the default option.
    const looksForYield = !cx.base.file.language.isOxlint || this.checkLoops === CheckLoops.AllExceptWhileTrue;
    if (isConstant(test, true) && !(looksForYield && hasYieldFrom(statement, from))) cx.report(reportSpan(test), UNEXPECTED).drop();
  }

  static new(options: Lasting<Json[]>): NoConstantCondition {
    const checkLoops = objectGet(optionsObject(options, 0), "checkLoops");
    const bytes: [boolean | null, Bytes | null] | null = checkLoops !== null ? [jsonAsBool(checkLoops), jsonAsStr(checkLoops)] : null;
    return new NoConstantCondition(
      bytes !== null && ((bytes[0] !== null && bytes[0]) || (bytes[1] !== null && isText(bytes[1], "all")))
        ? CheckLoops.All
        : bytes !== null && ((bytes[0] !== null && !bytes[0]) || (bytes[1] !== null && isText(bytes[1], "none")))
          ? CheckLoops.None
          : CheckLoops.AllExceptWhileTrue,
    );
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new().withExprs([ExprTag.Cond]).withStmts([StmtTag.If]);
    if (this.checkLoops !== CheckLoops.None) on = on.withStmts([StmtTag.While, StmtTag.DoWhile, StmtTag.For]);
    return on.copy();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoConstantCondition>>): void {
    "use inline";
    const cond = e.asCond();
    if (cond !== null) {
      const test = cond[0];
      if (isConstant(test, true)) NoConstantCondition.report(test, cx);
    }
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoConstantCondition>>): void {
    "use inline";
    const statementIf = statement.asIf();
    if (statementIf !== null) {
      const test = statementIf[0];
      if (isConstant(test, true)) {
        NoConstantCondition.report(test, cx);
        return;
      }
    }
    if (statementIf !== null) return;
    this.checkLoop(statement, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const enum CheckLoops {
  All,
  AllExceptWhileTrue,
  None,
}

const UNEXPECTED: Message = Message.new("unexpected", "Unexpected constant condition.");

/** True if the generator that contains `statement` can be suspended between `from` and the end of `statement`. */
function hasYieldFrom(statement: Stmt, from: u32): boolean {
  const within = Span.new(from, statement.span().end);
  const func = nodeEnclosingFunction({ kind: NodeKind.Stmt, value: statement });
  const func2 = func !== null && func.isGenerator() ? func : null;
  let holds: boolean;
  if (func2 !== null) {
    const { file, id: at } = func2;
    const [from2, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].yields : EMPTY_ID_LIST).range();
    const ids: Lasting<u32[]> = from2 <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from2, to) : [];
    holds = ids.some(x => {
      return within.contains(Expr.new(file, x).span());
    });
  } else {
    holds = false;
  }
  return holds;
}

/** For oxlint the parentheses around a test are part of it. */
function reportSpan(test: Expr): Span {
  if (test.file.language.isOxlint) return test.outerSpan();
  return test.span();
}
