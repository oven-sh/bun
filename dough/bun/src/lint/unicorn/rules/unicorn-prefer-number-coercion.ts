"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { isReferenceToGlobalVariable, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, findName } from "../../source.ts";
import { unicornConcat } from "../unicorn.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const FUNCTIONS: [string, string] = ["parseFloat", "parseInt"];
const START_TABLE_9: Lasting<string[]> = [FUNCTIONS[0], FUNCTIONS[1]];

/** Prefer `Number()` over `parseFloat()` and base-10 `parseInt()`. */
export class PreferNumberCoercion implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-number-coercion", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().callsNamed(["parseFloat", "parseInt"]);
  }

  static new(given: Lasting<Json[]>): PreferNumberCoercion {
    return new PreferNumberCoercion();
  }

  start(file: File): [Name, Name] | null {
    return START_TABLE_9.some(x => findName(file, x) !== null) ? [fileNameOf(file, FUNCTIONS[0]), fileNameOf(file, FUNCTIONS[1])] : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferNumberCoercion, [Name, Name]>>): void {
    const callExpr = e.asCall();
    if (callExpr === null) return;
    const callee = callExpr.callee();
    const ident = callee.asIdent();
    let name: Name | null;
    if (ident !== null) {
      name = ident;
    } else {
      const memberName = callee.memberName();
      name = memberName !== null ? memberName.name : null;
    }
    if ((name !== null && !(name.eq2(cx.state[0]) || name.eq2(cx.state[1]))) || callExpr.isOptional()) return;
    const isParseInt = parseTarget(callExpr.callee());
    if (isParseInt === null) return;
    const args = callExpr.args();
    if (args.getLen(Expr) !== (isParseInt ? 2 : 1)) return;
    if (isParseInt) {
      const it = args.get(1, Expr);
      if (it === null) return;
      const kind = it.kind();
      if (!(kind.kind === ExprKindTag.Number && kind.value === 10 && !it.isParenthesized())) return;
    }
    const firstArgument = args.first(Expr);
    if (!(firstArgument !== null && firstArgument.tag() !== ExprTag.Spread)) return;
    const firstArgumentText = slice(cx.base.file, firstArgument.outerSpan());
    const replacementText = isParseInt
      ? pinned(unicornConcat([letters("Math.trunc(Number("), firstArgumentText, letters("))")]))
      : pinned(unicornConcat([letters("Number("), firstArgumentText, letters(")")]));
    const gone = pinned(
      cx
        .report(e, PREFER_NUMBER_COERCION)
        .data<Pinned<Buf>>("replacement", replacementText.clone())
        .suggestWith(REPLACE, [["replacement", replacementText.bytes()]], (fixer): Pinned<Fix> =>
          fixerReplace<Expr, Bytes>(fixer, e, replacementText.bytes()),
        ),
    );
    gone.drop();
  }
}

const PREFER_NUMBER_COERCION: Message = Message.new("", "Prefer `{{replacement}}`.");
const REPLACE: Message = Message.new("", "Replace this call with `{{replacement}}`.");

/**
 * Returns `true` for a call of `parseInt` and `false` for `parseFloat`, either the global function
 * or the global `Number`'s method.
 */
function parseTarget(callee: Expr): boolean | null {
  const kind = callee.kind();
  let name: Name;
  let global: Expr;
  switch (kind.kind) {
    case ExprKindTag.Ident:
      name = kind.value;
      global = callee;
      break;
    case ExprKindTag.Dot: {
      const obj = kind.obj;
      if (!callee.isChainRoot()) {
        const propertyName = staticPropertyName(callee);
        if (propertyName === null) return null;
        if (!(obj.isIdent("Number") && !obj.isParenthesized())) return null;
        name = propertyName;
        global = obj;
        break;
      }
      return null;
    }
    case ExprKindTag.Index: {
      const obj = kind.obj;
      if (!callee.isChainRoot()) {
        const propertyName = staticPropertyName(callee);
        if (propertyName === null) return null;
        if (!(obj.isIdent("Number") && !obj.isParenthesized())) return null;
        name = propertyName;
        global = obj;
        break;
      }
      return null;
    }
    default:
      return null;
  }
  const bytes = name.bytes();
  let isParseInt: boolean;
  if (isText(bytes, "parseInt")) isParseInt = true;
  else if (isText(bytes, "parseFloat")) isParseInt = false;
  else return null;
  return isReferenceToGlobalVariable(global) ? isParseInt : null;
}
