"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { getMemberExpr, staticPropertyInfo } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import { isArrayOfOneSpread, isExpressionStatement } from "../unicorn.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefer using `Array#toReversed()` over `Array#reverse()`. */
export class NoArrayReverse implements Value {
  constructor(readonly allowExpressionStatement: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-array-reverse", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["reverse"]);
  }

  static new(options: Lasting<Json[]>): NoArrayReverse {
    "use inline";
    return new NoArrayReverse(objectBoolOr(optionsObject(options, 0), "allowExpressionStatement", true));
  }

  start(file: File): Name | null {
    return findName(file, "reverse");
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoArrayReverse, Name>>): void {
    const call = e.asCall();
    if (call === null) return;
    const memberName = call.callee().memberName();
    if ((memberName !== null && !memberName.name.eq2(cx.state)) || !call.args().isEmpty(Expr) || call.isOptional()) return;
    const member = getMemberExpr(call.callee());
    if (member === null) return;
    const propertyInfo = staticPropertyInfo(member);
    if (!(propertyInfo !== null && propertyInfo[1].is("reverse"))) return;
    const span = propertyInfo[0];
    if (this.allowExpressionStatement && isExpressionStatement(e)) {
      const memberObject = member.object();
      if (!(memberObject !== null && isArrayOfOneSpread(memberObject))) return;
    }
    cx.report(span, NO_ARRAY_REVERSE)
      .suggest(USE_TO_REVERSED, fixer => pinned(fixerReplace(fixer, span, "toReversed")))
      .drop();
  }
}

const NO_ARRAY_REVERSE: Message = Message.new("", "Use `Array#toReversed()` instead of `Array#reverse()`.");

const USE_TO_REVERSED: Message = Message.new(
  "",
  "`Array#reverse()` mutates the original array. Use `Array#toReversed()` to return a new reversed array without modifying the original.",
);
