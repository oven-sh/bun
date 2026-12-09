"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { floatOf, rawEquals } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { isThenableType, unionConstituents } from "../../types/tsutils.ts";
import { TYPE_FLAGS_NEVER, TYPE_FLAGS_UNDEFINED, TYPE_FLAGS_VOID } from "../../../sema/check/services/vocabulary.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow the `void` operator except when used to discard a value. */
export class NoMeaninglessVoidOperator implements Value {
  constructor(readonly checkNever: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-meaningless-void-operator", Kind.Suggestion)
      .withFixable(Fixable.Code)
      .getHasSuggestions()
      .withPresets(PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Unary]);
  }

  static new(options: Lasting<Json[]>): NoMeaninglessVoidOperator {
    "use inline";
    return new NoMeaninglessVoidOperator(objectBoolOr(optionsObject(options, 0), "checkNever", false));
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoMeaninglessVoidOperator>>): void {
    const kind = node.kind();
    if (!(kind.kind === ExprKindTag.Unary && kind.op === UnOp.Void)) return;
    const argument = kind.operand;
    const kind2 = unwrapVoidArgument(argument).kind();
    matched: {
      switch (kind2.kind) {
        case ExprKindTag.Assign:
          // `() => void (x = 1)` discards the value of the assignment.
          // tsgolint 7.0 only goes by the type, whatever the operand is.
          // `void 0` is a common way to write `undefined`.
          return;
      }
      if (cx.base.file.language.isOxlint) break matched;
      switch (kind2.kind) {
        case ExprKindTag.Call:
          break matched;
        case ExprKindTag.Number:
          if (rawEquals(kind2.value, floatOf(0x0n))) return;
          break;
      }
      const argType = argument.ty();
      // `void promise` is what `no-floating-promises` asks for.
      if (argType.isUnresolved() || isThenableType(argument, argType)) return;
      const parent = node.parent();
      const isStatement = parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Expr;
      cx.report(node, MEANINGLESS_VOID_ON_NON_CALL)
        .fix((fixer: File): Pinned<Fix> | null => (isStatement ? fix(fixer, node) : null))
        .drop();
      return;
    }
    const argType = argument.ty();
    const flags = TYPE_FLAGS_VOID | TYPE_FLAGS_UNDEFINED;
    const iterator = pinned(unionConstituents(argType).iter());
    let found: boolean = true;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!next.hasFlags(flags)) {
        found = false;
        break;
      }
    }
    if (found) {
      cx.report(node, MEANINGLESS_VOID_OPERATOR)
        .data<Pinned<Buf>>("type", argType.toText())
        .fix((fixer: File): Pinned<Fix> => fix(fixer, node))
        .drop();
      return;
    }
    if (this.checkNever) {
      const flags = TYPE_FLAGS_VOID | TYPE_FLAGS_UNDEFINED | TYPE_FLAGS_NEVER;
      const iterator = pinned(unionConstituents(argType).iter());
      let holds: boolean = true;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (!next.hasFlags(flags)) {
          holds = false;
          break;
        }
      }
      if (holds) {
        const gone = pinned(
          cx
            .report(node, MEANINGLESS_VOID_OPERATOR)
            .data<Pinned<Buf>>("type", argType.toText())
            .suggest(REMOVE_VOID, (fixer: File): Pinned<Fix> => fix(fixer, node)),
        );
        gone.drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const MEANINGLESS_VOID_ON_NON_CALL: Message = Message.new(
  "meaninglessVoidOnNonCall",
  "void operator is useless here; it should only discard a call's return value",
);

const MEANINGLESS_VOID_OPERATOR: Message = Message.new(
  "meaninglessVoidOperator",
  "void operator shouldn't be used on {{type}}; it should convey that a return value is being ignored",
);

const REMOVE_VOID: Message = Message.new("removeVoid", "Remove 'void'");

function unwrapVoidArgument(node: Expr): Expr {
  let current = node;
  for (;;) {
    const kind = current.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.As:
        expr = kind.expr;
        break;
      case ExprKindTag.AsConst:
        expr = kind.value;
        break;
      case ExprKindTag.NonNull:
        expr = kind.value;
        break;
      case ExprKindTag.Satisfies:
        expr = kind.expr;
        break;
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Comma) {
          // The last expression of the sequence.
          expr = kind.right;
          break;
        }
        return current;
      default:
        return current;
    }
    current = expr;
  }
}

/** Removes the `void` at the start of `node` and the trivia before the next token. tsgolint 7.0 keeps the trivia. */
function fix(fixer: File, node: Expr): Fix {
  const start = node.span().start;
  const end = fixer.language.isOxlint ? (start + 4) >>> 0 : skipTrivia(fixer.hir.text, (start + 4) >>> 0);
  return fixerRemove(fixer, Span.new(start, end));
}
