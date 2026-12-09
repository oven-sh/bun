"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { asMemberExpression, getInnerExpression, plain, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, declarationNode, newDeclaration, variables } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag, UnOp, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const METHOD_NAMES: [string, string, string, string] = ["indexOf", "lastIndexOf", "findIndex", "findLastIndex"];
const START_TABLE_3: Lasting<string[]> = [METHOD_NAMES[0], METHOD_NAMES[1], METHOD_NAMES[2], METHOD_NAMES[3]];
const START_TABLE_3_BITS: Lasting<u32[]> = bitsOfNames(START_TABLE_3);

/**
 * Enforce consistent style for element existence checks with `indexOf()`, `lastIndexOf()`, `findIndex()`, and
 * `findLastIndex()`.
 */
export class ConsistentExistenceIndexCheck implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "consistent-existence-index-check", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.Lt, BinOp.Gt, BinOp.Ge]);
  }

  static new(given: Lasting<Json[]>): ConsistentExistenceIndexCheck {
    return new ConsistentExistenceIndexCheck();
  }

  start(file: File): true | null {
    "use inline";
    return START_TABLE_3_BITS.some(x => mentionsBit(file, x)) || null;
  }

  onBinary(e: Expr, cx: Pinned<Cx<ConsistentExistenceIndexCheck>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Binary) return;
    const { op, left, right } = kind;
    const left2 = getInnerExpression(left);
    const right2 = getInnerExpression(right);
    const kind2 = right2.kind();
    const isNumber02 = kind2.kind === ExprKindTag.Number && kind2.value === 0;
    let replacementOperator: string;
    let originalOperator: string;
    let originalValue: string;
    switch (op) {
      case BinOp.Lt:
        if (isNumber02) {
          replacementOperator = "===";
          originalOperator = "<";
          originalValue = "0";
          break;
        }
        return;
      case BinOp.Gt:
        if (isNegativeOne(right2)) {
          replacementOperator = "!==";
          originalOperator = ">";
          originalValue = "-1";
          break;
        }
        return;
      case BinOp.Ge:
        if (isNumber02) {
          replacementOperator = "!==";
          originalOperator = ">=";
          originalValue = "0";
          break;
        }
        return;
      default:
        return;
    }
    const replacementOperator2 = replacementOperator;
    if (left2.tag() === ExprTag.Ident) {
      const it = left2.symbol();
      let semanticDeclaration: Declaration | null;
      if (it !== null) {
        const file = it.file;
        const variable = it.variable();
        const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        const file2 = it.file;
        const variable2 = it.variable();
        const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
        let found: Declaration | null = null;
        for (const decl of decls) {
          found = newDeclaration(file2, decl);
          break;
        }
        semanticDeclaration = found;
      } else {
        semanticDeclaration = null;
      }
      const node2 = semanticDeclaration !== null ? declarationNode(semanticDeclaration) : null;
      if (node2 !== null && node2.kind === NodeKind.VarDecl) {
        const declarator = node2.value;
        if (declarator.varKind() === VarKind.Const) {
          const init = declarator.init();
          const expr = init !== null ? plain(init) : null;
          const call = expr !== null ? expr.asCall() : null;
          if (call !== null) {
            const member = asMemberExpression(call.callee());
            const name = member !== null ? staticPropertyName(member) : null;
            if (name !== null && name.isAny(START_TABLE_3)) {
              const gone = pinned(
                cx
                  .report(e, CONSISTENT_EXISTENCE_INDEX_CHECK)
                  .data("replacement_operator", replacementOperator2)
                  .data("original_operator", originalOperator)
                  .data("original_value", originalValue)
                  .fix((fixer): [Pinned<Fix>, Pinned<Fix>] | null => {
                    const at = e.operatorSpan();
                    if (at === null) return null;
                    return [pinned(fixerReplace(fixer, at, replacementOperator2)), pinned(fixerReplace(fixer, right2, "-1"))];
                  }),
              );
              gone.drop();
            }
          }
        }
      }
    }
  }
}

const CONSISTENT_EXISTENCE_INDEX_CHECK: Message = Message.new(
  "",
  "Prefer `{{replacement_operator}} -1` over `{{original_operator}} {{original_value}}` to check non-existence.",
);

/** `-1`, written exactly like this. */
function isNegativeOne(expression: Expr): boolean {
  const kind = expression.kind();
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Minus) {
    const operand = kind.operand;
    if (getInnerExpression(operand).tag() === ExprTag.Number && isText(getInnerExpression(operand).text(), "1")) return true;
  }
  return false;
}
