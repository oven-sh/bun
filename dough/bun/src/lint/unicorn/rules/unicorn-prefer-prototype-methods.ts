"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { getMemberExpr, isMethodCall, staticPropertyNameOrRegex } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, findName } from "../../source.ts";
import { padFixWithTokenBoundary } from "../unicorn.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS: [string, string, string] = ["apply", "bind", "call"];
const START_TABLE_10: Lasting<string[]> = [METHODS[0], METHODS[1], METHODS[2]];

/** This rule prefers borrowing methods from the prototype instead of the instance. */
export class PreferPrototypeMethods implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-prototype-methods", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["apply", "bind", "call"]);
  }

  static new(given: Lasting<Json[]>): PreferPrototypeMethods {
    return new PreferPrototypeMethods();
  }

  start(file: File): [Name, Name, Name] | null {
    return START_TABLE_10.some(x => findName(file, x) !== null)
      ? [fileNameOf(file, METHODS[0]), fileNameOf(file, METHODS[1]), fileNameOf(file, METHODS[2])]
      : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferPrototypeMethods, [Name, Name, Name]>>): void {
    const callExpr = e.asCall();
    if (callExpr === null) return;
    // `a.b`, `a.#b`. oxlint treats a whole optional chain, which is parenthesized here, as something else.
    const callee = callExpr.callee();
    const memberName = callee.memberName();
    const holds =
      memberName !== null && holdsFor(memberName.name, name => name.eq2(cx.state[0]) || name.eq2(cx.state[1]) || name.eq2(cx.state[2]));
    if (!holds || callExpr.isOptional() || callee.isOptional() || callee.isChainRoot()) return;
    let methodExpr: Expr | null;
    if (isMethodCall(callExpr, ["Reflect"], ["apply"], 1, null)) {
      // `Reflect.apply([].foo, …)`, `Reflect.apply({}.foo, …)`
      const args = callExpr.args().first(Expr);
      methodExpr = args !== null && args.tag() !== ExprTag.Spread ? args : null;
    } else if (isMethodCall(callExpr, null, ["apply", "bind", "call"], null, null)) {
      // `[].foo.{apply,bind,call}(…)`, `({}).foo.{apply,bind,call}(…)`
      const memberExpr = getMemberExpr(callee);
      methodExpr = memberExpr !== null ? memberExpr.object() : null;
    } else {
      methodExpr = null;
    }
    if (methodExpr === null) return;
    const tag = methodExpr.tag();
    const expr2 = (tag === ExprTag.Dot || tag === ExprTag.Index) && !methodExpr.isChainRoot() ? methodExpr : null;
    if (expr2 === null) return;
    const objectExpr = expr2.object();
    if (objectExpr === null) return;
    const kind = objectExpr.kind();
    let constructorName: string;
    if (kind.kind === ExprKindTag.Array && kind.value.isEmpty(Expr)) constructorName = "Array";
    else if (kind.kind === ExprKindTag.Object && kind.value.isEmpty(Prop)) constructorName = "Object";
    else return;
    const constructorName2 = constructorName;
    const methodName = staticPropertyNameOrRegex(expr2);
    const report =
      methodName !== null
        ? pinned(cx.report(expr2, KNOWN_METHOD).data("method_name", methodName))
        : pinned(cx.report(expr2, UNKNOWN_METHOD));
    const gone = pinned(
      report.data("obj_name", constructorName2).fix((fixer: File): Pinned<Fix> => {
        const replacement = pinned(Buf.ofText([constructorName2, ".prototype"].join("")));
        padFixWithTokenBoundary(fixer.hir.text, objectExpr.span(), replacement);
        return fixerReplace<Expr, Pinned<Buf>>(fixer, objectExpr, replacement);
      }),
    );
    gone.drop();
  }
}

const KNOWN_METHOD: Message = Message.new("", "Prefer using `{{obj_name}}.prototype.{{method_name}}`.");
const UNKNOWN_METHOD: Message = Message.new("", "Prefer using method from `{{obj_name}}.prototype`.");
