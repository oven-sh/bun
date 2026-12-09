"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf } from "dough";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { fixerInsertAfter, fixerRemove } from "../../fix.ts";
import { optionsStr } from "../../options.ts";
import { getInnerExpression, isReferenceToGlobalVariable } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { TIMER_NAME_TABLE } from "./tables.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const TIMER_FUNCTION_NAMES: [string, string] = ["setTimeout", "setInterval"];
const ON_TABLE_11: Lasting<string[]> = [TIMER_FUNCTION_NAMES[0], TIMER_FUNCTION_NAMES[1]];
const ON_TABLE_11_BITS: Lasting<u32[]> = bitsOfNames(ON_TABLE_11);

/** Enforce or disallow explicit `delay` argument for `setTimeout()` and `setInterval()`. */
export class ExplicitTimerDelay implements Value {
  constructor(readonly isNever: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "explicit-timer-delay", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return EXPLICIT_TIMER_DELAY_ON;
  }

  static new(options: Lasting<Json[]>): ExplicitTimerDelay {
    "use inline";
    return new ExplicitTimerDelay(optionsStr(options, 0) === "never");
  }

  narrow(file: File): On {
    if (ON_TABLE_11_BITS.some(x => mentionsBit(file, x))) return EXPLICIT_TIMER_DELAY_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<ExplicitTimerDelay>>): void {
    const callExpr = e.asCall();
    if (callExpr === null) return;
    const arguments_ = callExpr.args();
    if (arguments_.getLen(Expr) !== 1 + bitOf(this.isNever) || callExpr.isOptional()) return;
    const firstArgument = arguments_.first(Expr);
    const lastArgument = arguments_.last(Expr);
    if (!(firstArgument !== null && lastArgument !== null)) return;
    if (this.isNever ? !isZeroDelay(lastArgument) : firstArgument.tag() === ExprTag.Spread) return;
    const callExprTimerName = timerName(callExpr);
    const name = callExprTimerName !== null ? callExprTimerName.bytes() : null;
    if (name === null) return;
    const endOfFirst = firstArgument.outerSpan().end;
    if (this.isNever) {
      const delay = lastArgument.outerSpan();
      cx.report(delay, REDUNDANT_DELAY)
        .data("name", name)
        .fix(fixer => pinned(fixerRemove(fixer, Span.new(endOfFirst, delay.end))))
        .drop();
      return;
    }
    cx.report(e, MISSING_DELAY)
      .data("name", name)
      .fix(fixer => pinned(fixerInsertAfter(fixer, Span.empty(endOfFirst), ", 0")))
      .drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const MISSING_DELAY: Message = Message.new("", "`{{name}}` should have an explicit delay argument.");
const REDUNDANT_DELAY: Message = Message.new("", "`{{name}}` should not have an explicit delay of `0`.");
const EXPLICIT_TIMER_DELAY_ON: Pinned<On> = On.new().callsNamed(ON_TABLE_11);

/** `setTimeout` or `window.setTimeout`, where the first name is a global variable. */
function timerName(callExpr: Call): Name | null {
  const callee = getInnerExpression(callExpr.callee());
  const kind = callee.kind();
  let name: Name;
  let global: Expr;
  if (kind.kind === ExprKindTag.Ident) {
    name = kind.value;
    global = callee;
  } else if (kind.kind === ExprKindTag.Dot && !callee.isPrivateMember() && !callee.isChainRoot()) {
    const { obj, name: name2 } = kind;
    const object = getInnerExpression(obj);
    const name3 = name2.name;
    const expr = object.asIdent()?.isAny(TIMER_NAME_TABLE) === true ? object : null;
    if (expr === null) return null;
    name = name3;
    global = expr;
  } else {
    return null;
  }
  return name.isAny(ON_TABLE_11) && isReferenceToGlobalVariable(global) ? name : null;
}

/** `0`, `-0`, `+(0)` */
function isZeroDelay(argument: Expr): boolean {
  let expression = argument;
  for (;;) {
    const kind = expression.kind();
    if (!(kind.kind === ExprKindTag.Unary && (kind.op === UnOp.Plus || kind.op === UnOp.Minus))) break;
    expression = kind.operand;
  }
  const kind = expression.kind();
  if (kind.kind === ExprKindTag.Number && kind.value === 0) return true;
  return false;
}
