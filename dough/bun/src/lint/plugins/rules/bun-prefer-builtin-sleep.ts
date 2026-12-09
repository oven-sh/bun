"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { holdsFor, unreachable } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { FnBodyKind, type Func, Param } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { Stmt, StmtKindTag, getValueOfStmtKind_2, getValueOfStmtKind_4 } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { isGlobalReference } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { SemanticSymbol } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { SET_TIMEOUT_BIT } from "../../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefer `Bun.sleep()` to a hand-written promise that only waits for a timer. */
export class PreferBuiltinSleep implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "prefer-builtin-sleep", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): PreferBuiltinSleep {
    return new PreferBuiltinSleep();
  }

  start(file: File): true | null {
    "use inline";
    if (!mentionsBit(file, SET_TIMEOUT_BIT)) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferBuiltinSleep>>): void {
    const delay = delayOf(e);
    if (delay !== undefined) {
      const gone = pinned(
        cx.report(e, HANDMADE_SLEEP).suggest(USE_BUN_SLEEP, (fixer): Pinned<Fix> => {
          const delay2 = delay !== null ? slice(e.file, delay.outerSpan()) : letters("0");
          return fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(letters("Bun.sleep("), delay2, letters(")")));
        }),
      );
      gone.drop();
    }
  }
}

const HANDMADE_SLEEP: Message = Message.new(
  "handmadeSleep",
  "This promise only waits. Use `Bun.sleep(ms)` or `setTimeout(ms)` from `node:timers/promises`.",
);

const USE_BUN_SLEEP: Message = Message.new("useBunSleep", "Replace it with `Bun.sleep()`.");

/** Returns the expression if `func` is just one expression: its body, or the only statement in its body. */
function onlyExpression(func: Func): Expr | null {
  const body = func.body();
  if (body.kind === FnBodyKind.Expr) return body.value;
  if (body.kind === FnBodyKind.Block) {
    const statements = body.value;
    if (statements.getLen(Stmt) === 1) {
      const stmt = statements.first(Stmt);
      if (stmt === null) return null;
      const kind = stmt.kind();
      if (kind.kind === StmtKindTag.Expr || (kind.kind === StmtKindTag.Return && kind.value !== null)) {
        return kind.kind === StmtKindTag.Expr
          ? getValueOfStmtKind_2(kind)
          : kind.kind === StmtKindTag.Return && kind.value !== null
            ? getValueOfStmtKind_4(kind)!
            : unreachable();
      }
      return null;
    }
  }
  return null;
}

function isPlainFunction(func: Func): boolean {
  return !func.isAsync() && !func.isGenerator();
}

/** `resolve`, `() => resolve()`, `function () { resolve(); }` */
function onlyResolves(callback: Expr, resolve: SemanticSymbol): boolean {
  const func = callback.asFn();
  if (func === null) return callback.tag() === ExprTag.Ident && callback.symbol()?.eq(resolve) === true;
  const expression = onlyExpression(func);
  const call = expression !== null ? expression.asCall() : null;
  const holds =
    isPlainFunction(func) &&
    func.params().isEmpty(Param) &&
    call !== null &&
    call.args().isEmpty(Expr) &&
    !call.isOptional() &&
    holdsFor(call.callee(), e => e.tag() === ExprTag.Ident && e.symbol()?.eq(resolve) === true);
  return holds;
}

/** Returns the `ms` in `new Promise(done => setTimeout(done, ms))`, or `Some(None)` if there's no delay argument. */
function delayOf(e: Expr): Expr | null | undefined {
  const kind = e.kind();
  if (kind.kind !== ExprKindTag.New) return undefined;
  const construction = kind.value;
  const args = construction.args().first(Expr);
  if (!(args !== null && construction.args().getLen(Expr) === 1)) return undefined;
  const executor = args.asFn();
  if (executor === null) return undefined;
  const it = executor.params().first(Param);
  if (!(it !== null && it.default() === null && !it.isRest())) return undefined;
  const resolve = it.pat().symbol();
  if (resolve === null) return undefined;
  const expression = onlyExpression(executor);
  if (expression === null) return undefined;
  const timer = expression.asCall();
  if (timer === null) return undefined;
  const callback = timer.args().first(Expr);
  if (callback === null) return undefined;
  const delay = timer.args().get(1, Expr);
  let holds: boolean = isPlainFunction(executor) && timer.args().getLen(Expr) <= 2;
  if (holds) {
    const all: Lasting<[Expr, string][]> = [
      [construction.callee(), "Promise"],
      [timer.callee(), "setTimeout"],
    ];
    holds = all.every(([callee, name]) => {
      return callee.isIdent(name) && isGlobalReference(callee);
    });
  }
  const isSleep = holds && (delay === null || delay.tag() !== ExprTag.Spread) && onlyResolves(callback, resolve);
  return isSleep ? delay : undefined;
}
