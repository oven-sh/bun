"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { getMemberExpr, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS: [string, string, string, string] = ["toString", "toFixed", "toExponential", "toPrecision"];
const ON_TABLE_10: Lasting<string[]> = [METHODS[0], METHODS[1], METHODS[2], METHODS[3]];
const ON_TABLE_10_BITS: Lasting<u32[]> = bitsOfNames(ON_TABLE_10);

/** Checks whether the radix or precision arguments of number-related functions exceed the limit. */
export class NumberArgOutOfRange implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "number-arg-out-of-range", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(ON_TABLE_10);
  }

  static new(given: Lasting<Json[]>): NumberArgOutOfRange {
    return new NumberArgOutOfRange();
  }

  start(file: File): true | null {
    "use inline";
    return ON_TABLE_10_BITS.some(x => mentionsBit(file, x)) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NumberArgOutOfRange>>): void {
    const call = e.asCall();
    if (call === null) return;
    const it = call.args().first(Expr);
    if (!(it !== null && it.tag() === ExprTag.Number && !it.isParenthesized())) return;
    const kind = it.kind();
    const member = getMemberExpr(call.callee());
    const name = member !== null ? staticPropertyName(member) : null;
    if (!(kind.kind === ExprKindTag.Number && name !== null)) return;
    const value = kind.value;
    const bytes = name.bytes();
    let min: u8;
    let max: u8;
    if (isText(bytes, "toString")) {
      min = 2;
      max = 36;
    } else if (isText(bytes, "toFixed") || isText(bytes, "toExponential")) {
      min = 0;
      max = 20;
    } else if (isText(bytes, "toPrecision")) {
      min = 1;
      max = 21;
    } else {
      return;
    }
    if (!(value >= min && value <= max)) {
      cx.report(e, NUMBER_ARG_OUT_OF_RANGE).data("method_name", name).data<u8>("min", min).data<u8>("max", max).drop();
    }
  }
}

const NUMBER_ARG_OUT_OF_RANGE: Message = Message.new(
  "",
  "Radix or precision arguments of number-related functions should not exceed the limit",
);
