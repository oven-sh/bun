"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { FnBodyKind } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { Stmt } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { isExpressionVoid, voidPrependFixer } from "./array-callback-return.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { PROMISE_BIT } from "../../tables.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { isGlobalReference } from "../../utils/ast-utils.ts";
import { EMPTY_ID_LIST, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow returning values from Promise executor functions. */
export class NoPromiseExecutorReturn implements Value {
  constructor(readonly allowVoid: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-promise-executor-return", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(options: Lasting<Json[]>): NoPromiseExecutorReturn {
    "use inline";
    return new NoPromiseExecutorReturn(objectBoolOr(optionsObject(options, 0), "allowVoid", false));
  }

  start(file: File): true | null {
    return mentionsBit(file, PROMISE_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoPromiseExecutorReturn>>): void {
    const call = e.asNew();
    if (call === null) return;
    const callee = call.callee();
    if (!callee.isIdent("Promise")) return;
    const executor = call.args().first(Expr);
    if (executor === null) return;
    const func = executor.asFn();
    if (func === null) return;
    if (!isGlobalReference(callee)) return;
    const allowVoid = this.allowVoid;
    const body = func.body();
    const arrow = func.arrowSpan();
    if (body.kind === FnBodyKind.Expr && arrow !== null) {
      const body2 = body.value;
      if (allowVoid && isExpressionVoid(body2)) return;
      // In braces, a function or a class without a name would be invalid syntax.
      const kind = body2.kind();
      const canWrap =
        kind.kind === ExprKindTag.Fn
          ? kind.value.isArrow() || kind.value.getName() !== null
          : kind.kind === ExprKindTag.Class
            ? kind.value.getName() !== null
            : true;
      // oxlint includes the parentheses in the body.
      const gone = pinned(
        cx
          .report(cx.base.file.language.isOxlint ? body2.outerSpan() : body2.span(), RETURNS_VALUE)
          .suggest(PREPEND_VOID, fixer => (allowVoid ? voidPrependFixer(fixer, body2, arrow, false) : null))
          .suggest(WRAP_BRACES, fixer => (canWrap ? curlyWrapFixer(fixer, executor, arrow) : null)),
      );
      gone.drop();
      return;
    }
    const { file, id: at } = func;
    const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
    const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
    for (const id of ids) {
      const statement = Stmt.new(file, id);
      const argument = statement.asReturn();
      if (!(argument !== undefined && argument !== null)) continue;
      if (allowVoid && isExpressionVoid(argument)) continue;
      const start = statement.span().start;
      const keyword = Span.new(start, (start + ("return".length >>> 0)) >>> 0);
      const gone = pinned(
        cx
          .report(statement, RETURNS_VALUE)
          .suggest(PREPEND_VOID, fixer => (allowVoid ? voidPrependFixer(fixer, argument, keyword, true) : null)),
      );
      gone.drop();
    }
  }
}

const RETURNS_VALUE: Message = Message.new("returnsValue", "Return values from promise executor functions cannot be read.");

const PREPEND_VOID: Message = Message.new("prependVoid", "Prepend `void` to the expression.");

const WRAP_BRACES: Message = Message.new("wrapBraces", "Wrap the expression in `{}`.");

/** ESLint's `curlyWrapFixer`. `arrow` is the `=>` of `function`. */
function curlyWrapFixer(fixer: File, function_: Expr, arrow: Span): [Pinned<Fix>, Pinned<Fix>] {
  const firstToken = skipTrivia(fixer.hir.text, arrow.end);
  return [pinned(fixerInsertBefore(fixer, Span.empty(firstToken), "{")), pinned(fixerInsertAfter(fixer, function_, "}"))];
}
