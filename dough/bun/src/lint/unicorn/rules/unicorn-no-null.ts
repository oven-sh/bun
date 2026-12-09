"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { type Aim, aimed, oneOf } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { OfU32 } from "../../../common/manuals.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAncestors, nodeAsExpr, nodeAsStmt } from "../../ast/node.ts";
import { Case, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { getInnerExpression, isMethodCall, plain } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { EntryKind, HashMap } from "../../../model/std/collections/hash/map.ts";
import { BinOp, ExprTag, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow the use of the `null` literal, to encourage using `undefined` instead. */
export class NoNull implements Value {
  constructor(
    readonly checkStrictEquality: boolean,
    readonly checkArguments: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-null", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Null]);
  }

  static new(options: Lasting<Json[]>): NoNull {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoNull(objectBoolOr(options2, "checkStrictEquality", false), objectBoolOr(options2, "checkArguments", true));
  }

  start(given: File): Pinned<HashMap<u32, boolean, typeof OfU32>> | null {
    return HashMap.default2(OfU32);
  }

  onExpr(nullLiteral: Expr, cx: Pinned<Cx<NoNull, Pinned<HashMap<u32, boolean, typeof OfU32>>>>): void {
    const fixNull = (fixer: File): Pinned<Fix> | null => pinned(fixerReplace(fixer, nullLiteral, "undefined"));
    const iterator = nodeAncestors({ kind: NodeKind.Expr, value: nullLiteral });
    const iterator2 = pinned(nodeAncestors({ kind: NodeKind.Expr, value: nullLiteral }));
    let found: Node | null = null;
    for (let it = iterator2.next(); it !== null; it = iterator2.next()) {
      if (it.kind === NodeKind.Expr) {
        switch (it.value.tag()) {
          case ExprTag.As:
          case ExprTag.AsConst:
          case ExprTag.Satisfies:
          case ExprTag.NonNull:
          case ExprTag.Instantiation:
            continue;
        }
      }
      found = it;
      break;
    }
    const parent = found;
    if (parent !== null && parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      switch (kind.kind) {
        case ExprKindTag.Call: {
          const callExpr = kind.value;
          if (matchCallExpressionPassCase(nullLiteral, callExpr)) return;
          const call = kind.value;
          if (!this.checkArguments && !getInnerExpression(call.callee()).eq2(nullLiteral)) return;
          break;
        }
        case ExprKindTag.New: {
          const call = kind.value;
          if (!this.checkArguments && !getInnerExpression(call.callee()).eq2(nullLiteral)) return;
          break;
        }
        case ExprKindTag.Binary:
          if ((kind.op === BinOp.EqEqEq || kind.op === BinOp.NotEqEq) && !this.checkStrictEquality) return;
          break;
      }
    } else {
      if (parent !== null && parent.kind === NodeKind.VarDecl) {
        const declarator = parent.value;
        if (declarator.init()?.eq2(nullLiteral) === true && !nullLiteral.isParenthesized() && declarator.varKind() !== VarKind.Const) {
          // `let foo = null;`
          const span = Span.new(declarator.pat().span().end, nullLiteral.span().end);
          cx.report(nullLiteral, NO_NULL)
            .fixDangerously(fixer => pinned(fixerRemove(fixer, span)))
            .drop();
          // `foo === null`
          return;
        }
      }
      if (parent !== null && parent.kind === NodeKind.Stmt) {
        const statement = parent.value;
        if (statement.tag() === StmtTag.Return) {
          const gone = pinned(
            cx.report(nullLiteral, NO_NULL).fixDangerously(fixer => {
              // Including the outermost `as T` or `!`.
              const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: nullLiteral }));
              let sum: Expr | null = null;
              for (let next = iterator.next(); next !== null; next = iterator.next()) {
                const it = nodeAsExpr(next);
                if (it === null) break;
                const tag = it.tag();
                if (!(tag === ExprTag.As || tag === ExprTag.AsConst || tag === ExprTag.NonNull)) continue;
                sum = it;
              }
              return pinned(fixerRemove(fixer, sum ?? nullLiteral));
            }),
          );
          gone.drop();
          return;
        }
      }
      if (parent !== null && parent.kind === NodeKind.Case) {
        const case_ = parent.value;
        const gone = pinned(
          cx.report(nullLiteral, NO_NULL).fixDangerously((fixer): Pinned<Fix> | null => {
            const switch_ = nodeAsStmt(case_.parent());
            if (switch_ === null) return null;
            const kind = switch_.kind();
            if (kind.kind !== StmtKindTag.Switch) return null;
            const cases = kind.cases;
            const known = cx.state;
            const entry = known.entry(switch_.span().start);
            let x: Aim<boolean>;
            if (entry.kind === EntryKind.Occupied) {
              const it = entry.value;
              const at = it.at;
              x = oneOf<boolean>(it.rows.values.room, at);
            } else {
              const it = entry.value;
              const found = cases.some(Case, it => {
                const test = it.test();
                return test !== null && getInnerExpression(test).isIdent("undefined");
              });
              const at = it.rows.add(it.hash, it.key, found);
              x = oneOf<boolean>(it.rows.values.room, at);
            }
            const hasUndefined = aimed<boolean>(x);
            if (hasUndefined) return null;
            return fixNull(fixer);
          }),
        );
        gone.drop();
        return;
      }
    }
    cx.report(nullLiteral, NO_NULL).fixDangerously(fixNull).drop();
  }
}

const NO_NULL: Message = Message.new("", "Do not use `null` literals");

function matchCallExpressionPassCase(nullLiteral: Expr, callExpr: Call): boolean {
  if (callExpr.isOptional()) return false;
  const expr = plain(callExpr.callee());
  const isComputed = expr !== null && expr.tag() === ExprTag.Index;
  // `Object.create(null)`, `Object.create(null, foo)`
  // `useRef(null)`
  // `React.useRef(null)`
  // `foo.insertBefore(bar, null)`
  let holds: boolean = isMethodCall(callExpr, ["Object"], ["create"], 1, 2) && !isComputed;
  if (holds) {
    const args = callExpr.args().get(0, Expr);
    const expr = args !== null ? getInnerExpression(args) : null;
    holds = expr !== null && expr.eq2(nullLiteral);
  }
  if (
    holds ||
    (callExpr.args().getLen(Expr) === 1 && plain(callExpr.callee())?.isIdent("useRef") === true) ||
    isMethodCall(callExpr, ["React"], ["useRef"], 1, 1)
  )
    return true;
  let holds2: boolean = isMethodCall(callExpr, null, ["insertBefore"], 2, 2) && !isComputed;
  if (holds2) {
    const args = callExpr.args().get(1, Expr);
    const expr = args !== null ? getInnerExpression(args) : null;
    holds2 = expr !== null && expr.eq2(nullLiteral);
  }
  return holds2 && isSomeAnd(callExpr.args().first(Expr), args => args.tag() !== ExprTag.Spread);
}
