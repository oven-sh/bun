"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Expr, type ExprKind, ExprKindTag, getTargetOfExprKind } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { TypeKindTag } from "../../ast/ty.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { mentionBits_4, mentionsAny } from "../jest.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const MOCK_TYPES: [string, string, string, string] = ["Mock", "MockedFunction", "MockedClass", "MockedObject"];
const EXPR_TABLE_5: Lasting<string[]> = [MOCK_TYPES[0], MOCK_TYPES[1], MOCK_TYPES[2], MOCK_TYPES[3]];
const MOCK_TYPES_BITS: [u32, u32, u32, u32] = mentionBits_4(MOCK_TYPES);
const START_TABLE_30: Lasting<u32[]> = [MOCK_TYPES_BITS[0], MOCK_TYPES_BITS[1], MOCK_TYPES_BITS[2], MOCK_TYPES_BITS[3]];

/** Prefer the `jest.mocked()` helper over type assertions for typing mocked functions. */
export class PreferJestMocked implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Jest, "prefer-jest-mocked", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.As]);
  }

  static new(given: Lasting<Json[]>): PreferJestMocked {
    return new PreferJestMocked();
  }

  start(file: File): true | null {
    return mentionsAny(file, START_TABLE_30) || null;
  }

  onExpr(node: Expr, cx: Pinned<Cx<PreferJestMocked>>): void {
    // `jest.Mock`, with or without type arguments
    const kind = node.kind();
    if (kind.kind === ExprKindTag.As) {
      const { expr, ty } = kind;
      const tyKind = ty.kind();
      if (tyKind.kind === TypeKindTag.Ref) {
        const name = tyKind.name;
        if (!ty.isParenthesized() && name.len() === 2) {
          const ident = name.first();
          if (
            ident !== null &&
            eqIgnoreAsciiCase(ident.bytes(), letters("jest")) &&
            name.last()?.name.isAny(EXPR_TABLE_5) === true &&
            (node.isAngleBracketAssertion() || !isOperandOfAs(node))
          ) {
            const report = pinned(cx.report(node, USE_JEST_MOCKED));
            let reportLives = true;
            try {
              if (canFix(node)) {
                reportLives = false;
                const gone = pinned(
                  report.fix((fixer: File): Pinned<Fix> =>
                    fixerReplace<Expr, Pinned<Buf>>(
                      fixer,
                      node,
                      concat(letters("jest.mocked("), getInnerExpression(expr).text(), letters(")")),
                    ),
                  ),
                );
                gone.drop();
                return;
              }
              return;
            } finally {
              if (reportLives) report.drop();
            }
          }
        }
      }
    }
  }
}

const USE_JEST_MOCKED: Message = Message.new("", "Prefer `jest.mocked()` over `fn as jest.Mock`.");

/** True for the `node` in `node as T`, if `node` isn't parenthesized. */
function isOperandOfAs(node: Expr): boolean {
  if (!!node.isParenthesized()) return false;
  const parent = nodeAsExpr(node.parent());
  return (
    parent !== null && holdsFor(parent.tag(), tag => (tag === ExprTag.As || tag === ExprTag.AsConst) && !parent.isAngleBracketAssertion())
  );
}

/** False if `node` is an assignment target or part of `a[b]` or `a.#b`. */
function canFix(node: Expr): boolean {
  const parent = nodeAsExpr(node.parent());
  const expr: [Expr, ExprKind] | null = parent !== null ? [parent, parent.kind()] : null;
  if (expr !== null && expr[1].kind === ExprKindTag.Assign) {
    const target = getTargetOfExprKind(expr[1]);
    return !target.eq2(node);
  }
  if (expr !== null && expr[1].kind === ExprKindTag.Index) return false;
  if (expr !== null && expr[1].kind === ExprKindTag.Dot) {
    const parent = expr[0];
    return !parent.isPrivateMember();
  }
  return true;
}
