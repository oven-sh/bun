"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { getMemberExpr, isImportSymbol, staticPropertyInfo } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { EFFECT_BIT } from "./tables.ts";
import { isArrayOfOneSpread, isExpressionStatement } from "../unicorn.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const SORT_BIT: u32 = bitOfName("sort");

/** Prefer using `Array#toSorted()` over `Array#sort()`. */
export class NoArraySort implements Value {
  constructor(
    readonly allowExpressionStatement: boolean,
    readonly allowAfterSpread: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-array-sort", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return NO_ARRAY_SORT_ON;
  }

  static new(options: Lasting<Json[]>): NoArraySort {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoArraySort(objectBoolOr(options2, "allowExpressionStatement", true), objectBoolOr(options2, "allowAfterSpread", false));
  }

  narrow(file: File): On {
    if (mentionsBit(file, SORT_BIT)) return NO_ARRAY_SORT_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoArraySort>>): void {
    const it = e.asCall();
    if (!(it !== null && it.args().getLen(Expr) <= 1 && !it.isOptional())) return;
    const member = getMemberExpr(it.callee());
    if (member === null) return;
    const propertyInfo = staticPropertyInfo(member);
    const object = member.object();
    if (!(propertyInfo !== null && object !== null)) return;
    const [span, name] = propertyInfo;
    if (!name.is("sort")) return;
    const args = it.args().first(Expr);
    if (args !== null && (args.tag() === ExprTag.Spread || isNonCompareFnArgument(args))) return;
    const isAllowed = isArrayOfOneSpread(object) ? this.allowAfterSpread : this.allowExpressionStatement && isExpressionStatement(e);
    if (isAllowed) return;
    if (mentionsBit(cx.base.file, EFFECT_BIT)) {
      const ident = leftmostIdentifierReference(object);
      if (ident !== null && isImportSymbol(ident, "effect", "Chunk")) return;
    }
    cx.report(span, NO_ARRAY_SORT)
      .suggest(USE_TO_SORTED, fixer => pinned(fixerReplace(fixer, span, "toSorted")))
      .drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_ARRAY_SORT: Message = Message.new("", "Use `Array#toSorted()` instead of `Array#sort()`.");

const USE_TO_SORTED: Message = Message.new(
  "",
  "`Array#sort()` mutates the original array. Use `Array#toSorted()` to return a new sorted array without modifying the original.",
);

/**
 * True for an argument that can't be `Array#sort()`'s compare function. The method then belongs to something else,
 * such as a query.
 */
function isNonCompareFnArgument(argument: Expr): boolean {
  const kind = argument.kind();
  switch (kind.kind) {
    case ExprKindTag.Object:
    case ExprKindTag.String:
    case ExprKindTag.Template:
    case ExprKindTag.Number:
    case ExprKindTag.Array:
      return true;
    case ExprKindTag.Unary:
      if (kind.op === UnOp.Plus || kind.op === UnOp.Minus) {
        const tag = kind.operand.tag();
        if (tag === ExprTag.Number || tag === ExprTag.BigInt) return true;
        return false;
      }
      break;
  }
  return false;
}

/** The `a` in `a.b[c].d`. */
function leftmostIdentifierReference(e: Expr): Expr | null {
  let at = e;
  while (!at.isParenthesized()) {
    const object = at.object();
    if (object !== null) at = object;
    else return at.tag() === ExprTag.Ident ? at : null;
  }
  return null;
}

const NO_ARRAY_SORT_ON: Pinned<On> = On.new().methodCalls(["sort"]);
