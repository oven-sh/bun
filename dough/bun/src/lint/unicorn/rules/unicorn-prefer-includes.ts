"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { callExprMethodCalleeInfo, getInnerExpression, isMethodCall } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const INDEX_OF_BIT: u32 = bitOfName("indexOf");

/** Prefer `includes()` over `indexOf()` when checking for existence/non-existence. */
export class PreferIncludes implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-includes", Kind.Suggestion).getHasSuggestions().withWithTypes("prefer-includes");
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.NotEqEq, BinOp.NotEq, BinOp.Gt, BinOp.EqEqEq, BinOp.EqEq, BinOp.Ge, BinOp.Lt]);
  }

  static new(given: Lasting<Json[]>): PreferIncludes {
    return new PreferIncludes();
  }

  start(file: File): true | null {
    return mentionsBit(file, INDEX_OF_BIT) || null;
  }

  onBinary(e: Expr, cx: Pinned<Cx<PreferIncludes>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Binary) return;
    const { op, left, right } = kind;
    const call = left.asCall();
    if (call === null) return;
    let comparisonKind: ComparisonKind;
    matched: {
      switch (op) {
        case BinOp.NotEqEq:
        case BinOp.NotEq:
          if (isNegativeOne(right)) {
            comparisonKind = ComparisonKind.ExistsOrUndefined;
            break matched;
          }
          break;
        case BinOp.Gt:
          if (isNegativeOne(right)) {
            comparisonKind = ComparisonKind.ExistsOnly;
            break matched;
          }
          break;
        case BinOp.EqEqEq:
        case BinOp.EqEq:
          if (isNegativeOne(right)) {
            comparisonKind = ComparisonKind.NotExistsOnly;
            break matched;
          }
          break;
        case BinOp.Ge:
          if (isRawNumber(right, letters("0"))) {
            comparisonKind = ComparisonKind.ExistsOnly;
            break matched;
          }
          break;
        case BinOp.Lt:
          if (isRawNumber(right, letters("0"))) {
            comparisonKind = ComparisonKind.NotExistsOnly;
            break matched;
          }
          break;
      }
      return;
    }
    const comparisonKind22 = comparisonKind;
    if (!isMethodCall(call, null, ["indexOf"], null, 2)) return;
    const exprMethodCalleeInfo = callExprMethodCalleeInfo(call);
    if (exprMethodCalleeInfo === null) return;
    const calleeSpan = exprMethodCalleeInfo[0];
    const gone = pinned(
      cx
        .report(calleeSpan, PREFER_INCLUDES)
        .unlessClaimed(e)
        .suggest(PREFER_INCLUDES, (fixer: File): Pinned<Fix> | null => {
          const member = getInnerExpression(call.callee());
          const hasOptionalChain = call.isOptional() || member.isOptional();
          const replacement = pinned(new Buf());
          if (!hasOptionalChain && comparisonKind22 === ComparisonKind.NotExistsOnly) replacement.push(ch("!"));
          const memberObject = member.object();
          if (memberObject === null) return null;
          replacement.add(slice(fixer, memberObject.outerSpan()));
          const method = member.isOptional() ? letters("?.includes") : letters(".includes");
          const open = call.isOptional() ? letters("?.(") : letters("(");
          replacement.add(method);
          replacement.add(open);
          let count = 0;
          for (const argument of call.args().each(Expr)) {
            const i = count++;
            if (i !== 0) replacement.addShort(0x202cn, 2);
            replacement.add(slice(fixer, argument.outerSpan()));
          }
          replacement.push(ch(")"));
          if (hasOptionalChain) {
            let comparison: string;
            switch (comparisonKind22) {
              case ComparisonKind.ExistsOrUndefined:
                comparison = " !== false";
                break;
              case ComparisonKind.ExistsOnly:
                comparison = " === true";
                break;
              default:
                comparison = " === false";
                break;
            }
            replacement.addText(comparison);
          }
          return fixerReplace<Expr, Pinned<Buf>>(fixer, e, replacement);
        }),
    );
    gone.drop();
  }
}

const PREFER_INCLUDES: Message = Message.new("", "Prefer `includes()` over `indexOf()` when checking for existence or non-existence.");

const enum ComparisonKind {
  /** `indexOf(...) != -1`, `!== -1` */
  ExistsOrUndefined,
  /** `indexOf(...) > -1`, `>= 0` */
  ExistsOnly,
  /** `indexOf(...) == -1`, `=== -1`, `< 0` */
  NotExistsOnly,
}

function isRawNumber(e: Expr, raw: Bytes): boolean {
  return e.tag() === ExprTag.Number && isSame(e.text(), raw);
}

function isNegativeOne(e: Expr): boolean {
  "use inline";
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Minus && isRawNumber(kind.operand, letters("1"))) return true;
  return false;
}
