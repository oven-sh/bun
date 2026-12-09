"use on demand";
"use among threads";
import { endsWithText } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf } from "dough";
import { ExprExpr as Expr, Param } from "../../../ahead.ts";
import type { Cx } from "../../context.ts";
import {
  Arguments,
  Ctx,
  JestFnKindTag,
  JestGeneralFnKind,
  type PossibleJestNode,
  Runner,
  getNodeNameVec,
  isTest,
  meta,
  parseGeneralJestFnCall,
  runOnJestNodes,
  runnerOf,
} from "../jest.ts";
import { Kind, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * This rule checks the function parameter of hooks & tests for use of the done argument, suggesting you return a promise
 * instead.
 */
export class NoDoneCallback<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "no-done-callback", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): NoDoneCallback<RUNNER> {
    return new NoDoneCallback<RUNNER>(runner);
  }

  start(file: File): true | null {
    return isTest(file, this.runner) || null;
  }

  finish(cx: Pinned<Cx<NoDoneCallback<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, run);
  }
}

const NO_DONE_CALLBACK: Message = Message.new("", "Function parameter(s) use the `done` argument");

function run(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const callExpr = possibleJestNode.node.asCall();
  if (callExpr === null) return;
  const jestFnCall = parseGeneralJestFnCall(ctx.file, possibleJestNode);
  if (jestFnCall === null) return;
  const kind = jestFnCall.kind;
  if (!(kind.kind === JestFnKindTag.General && (kind.value === JestGeneralFnKind.Test || kind.value === JestGeneralFnKind.Hook))) return;
  // In Bun, other modifiers can follow `.each`: `test.each(a).if(b)(..)`.
  const runner = ctx.runner;
  const isJestEach =
    runner === Runner.Bun
      ? jestFnCall.members.all().some(x => x.isNameEqual("each"))
      : holdsFor(pinned(getNodeNameVec(callExpr.callee())), list => list.length > 0 && endsWithText(list.room[list.length - 1], "each"));
  const arguments_ = callExpr.args();
  const jestFnCallKind = jestFnCall.kind;
  let callback: Expr | null;
  matched: {
    arm: {
      switch (jestFnCallKind.kind) {
        case JestFnKindTag.General:
          switch (jestFnCallKind.value) {
            case JestGeneralFnKind.Test:
              if (isJestEach) break arm;
              callback = Arguments.of(arguments_, ctx.runner).callback;
              break matched;
            case JestGeneralFnKind.Hook:
              if (isJestEach) break arm;
              if (ctx.runner !== Runner.Bun) {
                callback = arguments_.first(Expr);
                break matched;
              }
              callback = Arguments.of(arguments_, ctx.runner).callback;
              break matched;
          }
          break;
      }
      return;
    }
    // Only the tagged-template form of `.each` is checked. Its callback gets one object before `done`.
    if (callExpr.callee().tag() !== ExprTag.TaggedTemplate) return;
    callback = Arguments.of(arguments_, ctx.runner).callback;
  }
  if (callback !== null && !callback.isParenthesized()) {
    const func = callback.asFn();
    if (func !== null && func.params().getLen(Param) === 1 + bitOf(isJestEach)) {
      const firstParameter = func.params().first(Param);
      if (firstParameter !== null) {
        const withReport = pinned(ctx.withReport(firstParameter, NO_DONE_CALLBACK));
        withReport
          .helpString(
            func.isAsync()
              ? "Use await instead of callback in async functions"
              : "Return a Promise instead of relying on callback parameter",
          )
          .drop();
      }
    }
  }
}
