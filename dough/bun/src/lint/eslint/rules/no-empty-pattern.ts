"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeFromPatPat } from "../../ast/node.ts";
import { type Pat, PatElem, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { isFunctionWithBody } from "../../utils/ast-utils.ts";
import { estreeSpan, isAssignmentTarget } from "../../utils/estree-compat.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow empty destructuring patterns. */
export class NoEmptyPattern implements Value {
  constructor(readonly allowsObjectPatternsAsParameters: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-empty-pattern", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withPats([PatTag.Object, PatTag.Array]).withExprs([ExprTag.Object, ExprTag.Array]);
  }

  static new(options: Lasting<Json[]>): NoEmptyPattern {
    "use inline";
    return new NoEmptyPattern(objectBoolOr(optionsObject(options, 0), "allowObjectPatternsAsParameters", false));
  }

  onPat(pat: Pat, cx: Pinned<Cx<NoEmptyPattern>>): void {
    const patKind = pat.kind();
    let kind: string;
    if (patKind.kind === PatKindTag.Object && patKind.value.isEmpty(PatProp)) {
      if (this.allowsObjectPatternsAsParameters && isAllowedParameter(pat)) return;
      kind = "object";
    } else if (patKind.kind === PatKindTag.Array && patKind.value.isEmpty(PatElem)) {
      kind = "array";
    } else {
      return;
    }
    const at = estreeSpan(nodeFromPatPat(pat));
    const parent = pat.parent();
    noEmptyPatternReport(at, kind, parent.kind === NodeKind.PatProp, cx);
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoEmptyPattern>>): void {
    const tag = e.tag();
    let kind: string;
    if (tag === ExprTag.Object && e.asObject()?.isEmpty(Prop) === true) kind = "object";
    else if (tag === ExprTag.Array && e.asArray()?.isEmpty(Expr) === true) kind = "array";
    else return;
    // oxlint only looks at declarations.
    if (!cx.base.file.language.isOxlint && isAssignmentTarget(e)) {
      const at = e.span();
      const parent = e.parent();
      noEmptyPatternReport(at, kind, parent.kind === NodeKind.Prop, cx);
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Unexpected empty {{type}} pattern.");

/** True for `{}` or `{} = {}` as a function parameter. */
function isAllowedParameter(pat: Pat): boolean {
  const parent = pat.parent();
  if (parent.kind !== NodeKind.Param) return false;
  const param = parent.value;
  if (param.isRest() || param.isParameterProperty()) return false;
  const func = param.func();
  if (!(func !== null && isFunctionWithBody(func))) return false;
  const expr = param.default();
  const exprKind = expr !== null ? expr.kind() : null;
  if (exprKind === null) return true;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Object) return exprKind.value.isEmpty(Prop);
  return false;
}

/** `isPropertyValue` means the pattern is a property's value, after the `:`. */
function noEmptyPatternReport(at: Span, kind: string, isPropertyValue: boolean, cx: Pinned<Cx<NoEmptyPattern>>): void {
  const report: Pinned<Report> = cx
    .report(at, UNEXPECTED)
    .data("type", kind)
    .hint(
      !isPropertyValue
        ? "Declares no variables."
        : isPropertyValue && kind === "array"
          ? "Declares no variables. For a default value, write = [], not : []."
          : "Declares no variables. For a default value, write = {}, not : {}.",
    );
  let reportLives = true;
  try {
    if (cx.base.file.language.isOxlint) {
      reportLives = false;
      const gone = pinned(
        report.helpString(
          kind === "array"
            ? "Passing non-iterable values (null, undefined, numbers, booleans, etc.) will result in a runtime error because these values are not iterable."
            : "Passing `null` or `undefined` will result in runtime error because `null` and `undefined` cannot be destructured.",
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
