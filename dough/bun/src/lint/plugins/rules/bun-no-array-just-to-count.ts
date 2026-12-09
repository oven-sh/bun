"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { staticString } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { getBinaryOperatorPrecedence, getPrecedence, isSpecificMemberAccess } from "../../utils/ast-utils.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const SPLIT_BIT: u32 = bitOfName("split");

/** Disallow `.split(separator).length` with a one-character separator, which builds an array only to count. */
export class NoArrayJustToCount implements Value {
  constructor(
    /** `countFunction`: `countFunction(string, separator)` returns how often the separator occurs. */
    readonly countFunction: Bytes | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "no-array-just-to-count", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot]);
  }

  static new(options: Lasting<Json[]>): NoArrayJustToCount {
    "use inline";
    const str2 = objectStr(optionsObject(options, 0), "countFunction");
    return new NoArrayJustToCount(str2 !== null ? bytesNear(str2) : null);
  }

  start(file: File): true | null {
    "use inline";
    if (!mentionsBit(file, SPLIT_BIT)) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoArrayJustToCount>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Dot) return;
    const obj = kind.obj;
    if (!kind.name.name.is("length")) return;
    const parts = splitByCharacter(obj);
    if (parts === null) return;
    const [string_, separator] = parts;
    // `.length - 1` is exactly the number of separators.
    const parent = nodeAsExpr(e.parent());
    let expr2: Expr | null;
    if (parent !== null) {
      const kind = parent.kind();
      let holds: boolean = false;
      if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Sub) {
        const { left, right } = kind;
        if (left.eq2(e) && !e.isParenthesized()) {
          const kind = right.kind();
          if (kind.kind === ExprKindTag.Number && kind.value === 1) holds = true;
        }
      }
      expr2 = holds ? parent : null;
    } else {
      expr2 = null;
    }
    const minusOne = expr2;
    const reported = minusOne ?? e;
    const report = pinned(cx.report(reported, ARRAY_TO_COUNT));
    let reportLives = true;
    try {
      // The function has to be in scope, and `a?.split(..)` can be `undefined`.
      const countFunction = this.countFunction;
      if (countFunction !== null) {
        if (
          !e.isInOptionalChain() &&
          string_.binaryOp() !== BinOp.Comma &&
          nodeScope({ kind: NodeKind.Expr, value: e }).resolveBytes(countFunction) !== null
        ) {
          reportLives = false;
          const gone = pinned(
            report.fix((fixer: File): Pinned<Fix> => {
              const call = pinned(concat(countFunction, letters("("), string_.text(), letters(", "), separator.text(), letters(")")));
              const tighterThanAddition = bindsTighterThanAddition(e);
              const text =
                minusOne !== null
                  ? call
                  : minusOne === null && tighterThanAddition
                    ? pinned(concat(letters("("), call.bytes(), letters(" + 1)")))
                    : pinned(concat(call.bytes(), letters(" + 1")));
              return fixerReplace<Expr, Pinned<Buf>>(fixer, reported, text);
            }),
          );
          gone.drop();
          return;
        }
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }
}

const ARRAY_TO_COUNT: Message = Message.new(
  "arrayToCount",
  "`split()` builds an array only to read its length. Count the separators instead.",
);

/** The string and the separator of `string.split(separator)`, if the separator is a one-character literal. */
function splitByCharacter(e: Expr): [Expr, Expr] | null {
  const call = e.asCall();
  if (call === null) return null;
  const separator = call.args().first(Expr);
  if (!(separator !== null && call.args().getLen(Expr) === 1)) return null;
  const name = staticString(separator);
  if (name === null) return null;
  let iterator = wtf8Codepoints(name.bytes());
  let count = 0;
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    count++;
  }
  const isOneCharacter = count === 1;
  const isSplit = isSpecificMemberAccess(call.callee(), null, "split");
  const callObject = call.callee().object();
  return callObject !== null && isOneCharacter && isSplit ? [callObject, separator] : null;
}

/** True if `a + b` would need parentheses in `e`'s position. */
function bindsTighterThanAddition(e: Expr): boolean {
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr && !e.isParenthesized()) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    switch (kind.kind) {
      case ExprKindTag.Call:
        return kind.value.callee().eq2(e);
      case ExprKindTag.New:
        return kind.value.callee().eq2(e);
      case ExprKindTag.Index:
        return kind.obj.eq2(e);
      case ExprKindTag.Template:
      case ExprKindTag.Array:
      case ExprKindTag.Spread:
      case ExprKindTag.Jsx:
        return false;
      default: {
        const precedence = getPrecedence(parent2);
        return precedence < 0 || precedence >= getBinaryOperatorPrecedence(BinOp.Add);
      }
    }
  } else {
    return false;
  }
}
