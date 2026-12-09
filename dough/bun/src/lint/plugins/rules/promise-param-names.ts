"use on demand";
"use among threads";
import { Param } from "../../ast/decl.ts";
import { Expr } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { objectRegex, objectStr, optionsObject } from "../../options.ts";
import { isPromiseConstructor } from "../oxlint/promise.ts";
import type { Regex } from "../../regex/index.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { PROMISE_BIT } from "../../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce standard parameter names for Promise constructors. */
export class ParamNames implements Value {
  constructor(
    readonly resolvePattern: Pattern | null,
    readonly rejectPattern: Pattern | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Promise, "param-names", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(options: Lasting<Json[]>): ParamNames {
    const options2 = optionsObject(options, 0);
    const f = (key: string): Pattern | null => {
      const regex2 = objectRegex(options2, key, "");
      if (regex2 === null) return null;
      const text = objectStr(options2, key);
      if (text === null) return null;
      return new Pattern(regex2, text);
    };
    const resolvePattern = f("resolvePattern");
    const f2 = (key: string): Pattern | null => {
      const regex2 = objectRegex(options2, key, "");
      if (regex2 === null) return null;
      const text = objectStr(options2, key);
      if (text === null) return null;
      return new Pattern(regex2, text);
    };
    return new ParamNames(resolvePattern, f2("rejectPattern"));
  }

  start(file: File): true | null {
    return mentionsBit(file, PROMISE_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<ParamNames>>): void {
    const newExpr = e.asNew();
    if (newExpr === null) return;
    if (newExpr.args().getLen(Expr) !== 1 || !isPromiseConstructor(newExpr)) return;
    const args = newExpr.args().first(Expr);
    const expr2 = args !== null && !args.isParenthesized() ? args : null;
    const executor = expr2 !== null ? expr2.asFn() : null;
    if (executor === null) return;
    const expected: [[Pattern | null, [string, string], string], [Pattern | null, [string, string], string]] = [
      [this.resolvePattern, ["_resolve", "resolve"], "^_?resolve$"],
      [this.rejectPattern, ["_reject", "reject"], "^_?reject$"],
    ];
    const iterator: Pinned<Iter<Param>> = executor.params().iter();
    const all: Lasting<[Pattern | null, [string, string], string][]> = [expected[0], expected[1]];
    let count = 0;
    for (let param: Param | null = iterator.next(Param); param !== null; param = iterator.next(Param)) {
      if (param.isRest()) continue;
      if (count >= 2) break;
      const i = count++;
      const [pattern, names, defaultPattern] = all[i];
      const name = param.pat().asIdent();
      if (name === null) continue;
      if (pattern !== null && !pattern.regex.test(name.bytes())) {
        cx.report(param.pat(), PARAM_NAMES).data("pattern", pattern.text).drop();
      } else if (pattern === null && !name.isAny([names[0], names[1]])) {
        cx.report(param.pat(), PARAM_NAMES).data("pattern", defaultPattern).drop();
      }
    }
  }
}

class Pattern implements Value {
  constructor(
    readonly regex: Pinned<Regex>,
    /** The pattern as written in the config. */
    readonly text: string,
  ) {}
}

const PARAM_NAMES: Message = Message.new("", "Promise constructor parameters must be named to match `{{pattern}}`");
