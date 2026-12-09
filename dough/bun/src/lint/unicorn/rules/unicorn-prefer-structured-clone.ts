"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { bytesNear } from "../../../../rust/bytes.ts";
import { isCharBoundary } from "../../../../rust/texts.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { type Call, Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectHas, objectStrings, optionsObject } from "../../options.ts";
import { getInnerExpression, isMethodCall } from "../../oxlint/ast-util.ts";
import { Codegen } from "../../oxlint/codegen.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefer using `structuredClone` to create a deep clone. */
export class PreferStructuredClone implements Value {
  constructor(
    /** `a.b` is `("a", Some("b"))`. */
    readonly functions: Pinned<Vec<[string, string | null]>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-structured-clone", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(options: Lasting<Json[]>): PreferStructuredClone {
    const options2 = optionsObject(options, 0);
    const functions = objectHas(options2, "functions")
      ? pinned(objectStrings(options2, "functions"))
      : pinned(vecOf(["cloneDeep", "utils.clone"]));
    const all = functions.all();
    const vec = pinned(new Vec<[string, string | null]>());
    vec.reserve(all.length);
    for (const item of all) {
      const dot = indexOfCharUsize(bytesNear(item), ch("."));
      let x: [string, string] | null;
      if (dot !== null) {
        const from = dot + 1;
        const to = item.length;
        x =
          0 <= dot &&
          isCharBoundary(item, 0) &&
          isCharBoundary(item, dot) &&
          from <= to &&
          isCharBoundary(item, from) &&
          isCharBoundary(item, to)
            ? [item.slice(0, dot), item.slice(from, to)]
            : null;
      } else {
        x = null;
      }
      let x2: [string, string | null];
      if (x !== null) {
        const [object, method] = x;
        x2 = [object, method];
      } else {
        x2 = [item, null];
      }
      vec.push(x2);
    }
    return new PreferStructuredClone(vec);
  }

  start(file: File): true | null {
    const mentionsJson = findName(file, "stringify") !== null && findName(file, "parse") !== null && findName(file, "JSON") !== null;
    let holds = mentionsJson;
    if (!holds) {
      holds = this.functions.all().some(([function_, method]) => {
        return findName(file, function_) !== null && (method === null || findName(file, method) !== null);
      });
    }
    return holds ? true : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferStructuredClone>>): void {
    const call = e.asCall();
    if (call === null) return;
    const firstArgument = onlyArgument(call);
    if (firstArgument === null) return;
    if (isMethodCall(call, ["JSON"], ["parse"], 1, 1)) {
      const innerCall = firstArgument.asCall();
      if (innerCall !== null && !firstArgument.isChainRoot()) {
        const firstArgument2 = onlyArgument(innerCall);
        if (firstArgument2 !== null && isMethodCall(innerCall, ["JSON"], ["stringify"], 1, 1)) report(e, firstArgument2, cx);
      }
      return;
    }
    const all = this.functions.all();
    for (const [function_, method] of all) {
      const isFunction =
        method !== null
          ? isMethodCall(call, [function_], [method], null, null)
          : isMethodCall(call, null, [function_], null, null) ||
            isMethodCall(call, [function_], null, null, null) ||
            getInnerExpression(call.callee()).isIdent(function_);
      if (isFunction) report(e, firstArgument, cx);
    }
  }
}

const PREFER_STRUCTURED_CLONE: Message = Message.new("", "Use `structuredClone(\xe2\x80\xa6)` to create a deep clone.");
const SWITCH_TO_STRUCTURED_CLONE: Message = Message.new("", "Switch to `structuredClone(\xe2\x80\xa6)`.");

function report(e: Expr, firstArgument: Expr, cx: Pinned<Cx<PreferStructuredClone>>): void {
  const gone = pinned(
    cx.report(e, PREFER_STRUCTURED_CLONE).suggest(SWITCH_TO_STRUCTURED_CLONE, (fixer: File): Pinned<Fix> => {
      const codegen = pinned(Codegen.default());
      codegen.code.addText("structuredClone(");
      codegen.printExpression(firstArgument);
      codegen.code.push(ch(")"));
      return fixerReplace<Expr, Pinned<Buf>>(fixer, e, codegen.code);
    }),
  );
  gone.drop();
}

/** `call`'s only argument, unless it's `...a`. */
function onlyArgument(call: Call): Expr | null {
  const args = call.args().first(Expr);
  return args !== null && call.args().getLen(Expr) === 1 && !call.isOptional() && args.tag() !== ExprTag.Spread ? args : null;
}
