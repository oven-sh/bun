"use on demand";
"use among threads";
import { orderOfTextAndBytes } from "../../../../rust/buf.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { searchBy } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { ARGUMENTS_BIT } from "../../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** This rule applies when an array method is called on the arguments object itself. */
export class BadArrayMethodOnArguments implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "bad-array-method-on-arguments", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().membersNamed(ARRAY_METHODS).withExprs([ExprTag.Index]);
  }

  static new(given: Lasting<Json[]>): BadArrayMethodOnArguments {
    return new BadArrayMethodOnArguments();
  }

  start(file: File): true | null {
    "use inline";
    if (!mentionsBit(file, ARGUMENTS_BIT)) return null;
    return true;
  }

  onExpr(member: Expr, cx: Pinned<Cx<BadArrayMethodOnArguments>>): void {
    const memberObject = member.object();
    if (!(memberObject !== null && getInnerExpression(memberObject).isIdent("arguments"))) return;
    // It has to be the callee or an argument. In oxlint's AST parentheses and an optional chain are nodes in
    // between.
    const parent = member.parent();
    if (!(parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Call) || member.isParenthesized() || member.isChainRoot()) return;
    const name = staticPropertyName(member);
    if (name !== null && !(searchBy(ARRAY_METHODS, it => orderOfTextAndBytes(it, name.bytes())) instanceof ThrownUsize)) {
      cx.report(member, BAD_ARRAY_METHOD_ON_ARGUMENTS).data("method_name", name).drop();
    }
  }
}

const BAD_ARRAY_METHOD_ON_ARGUMENTS: Message = Message.new("", "Bad array method on `arguments`.");

/** Sorted. */
const ARRAY_METHODS: Lasting<string[]> = [
  "@@iterator",
  "at",
  "concat",
  "copyWithin",
  "entries",
  "every",
  "fill",
  "filter",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "flat",
  "flatMap",
  "forEach",
  "groupBy",
  "includes",
  "indexOf",
  "join",
  "keys",
  "lastIndexOf",
  "map",
  "pop",
  "push",
  "reduce",
  "reduceRight",
  "reverse",
  "shift",
  "slice",
  "some",
  "sort",
  "splice",
  "toReversed",
  "toSorted",
  "toSpliced",
  "unshift",
  "values",
  "with",
];
