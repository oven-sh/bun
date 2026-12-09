"use on demand";
"use among threads";
import { type Bytes, isText, startsWithText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { type Func, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import {
  Arguments,
  Ctx,
  JestFnKindTag,
  JestGeneralFnKind,
  type PossibleCall,
  PossibleJestNode,
  Runner,
  isFor,
  mentionsAny,
  mentionsTest,
  meta,
  parseGeneralJestFnCall,
  possibleJestNodes,
  runnerOf,
} from "../jest.ts";
import { START_TABLE_27 } from "./tables.ts";
import { asObjectExpression } from "../../oxlint/ast-util.ts";
import { Kind, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag, FnKind, PropKind, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Requires every test to have a timeout specified, either as a numeric third argument, a `{ timeout }` option, or via
 * `vi.setConfig({ testTimeout: ... })`.
 */
export class RequireTestTimeout<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "require-test-timeout", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): RequireTestTimeout<RUNNER> {
    return new RequireTestTimeout<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (isFor(file, this.runner) && (mentionsTest(file) || mentionsAny(file, START_TABLE_27))) || null;
  }

  finish(cx: Pinned<Cx<RequireTestTimeout<RUNNER>>>): void {
    vitestRequireTestTimeoutRunOnce(new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message))));
  }
}

const TEST_MISSING_TIMEOUT: Message = Message.new("", "Test is missing a timeout.");
const CONFIG_MISSING_TIMEOUT_OBJECT: Message = Message.new("", "`vi.setConfig()` is missing a `testTimeout` property.");
const TEST_OPTIONS_MISSING_TIMEOUT_PROPERTY: Message = Message.new("", "Test options object is missing a `timeout` property.");
const TIMEOUT_MUST_BE_A_NUMBER: Message = Message.new("", "Timeout must be a number.");
const TIMEOUT_MUST_BE_NON_NEGATIVE: Message = Message.new("", "Timeout must not be negative.");

function valueOf(properties: List<Prop>, name: string): Expr | null {
  let found: Prop | null = null;
  for (const it of properties.each(Prop)) {
    if (it.kind() !== PropKind.Spread) {
      const key = it.key();
      if (key !== null && !key.isPrivate() && key.is(name)) {
        found = it;
        break;
      }
    }
  }
  if (found === null) return null;
  return found.value();
}

function vitestRequireTestTimeoutRunOnce(ctx: Ctx): void {
  const isBun = ctx.runner === Runner.Bun;
  // The end of the earliest `vi.setConfig({ testTimeout: .. })`. In Bun, `setDefaultTimeout(..)` or
  // `jest.setTimeout(..)`.
  let configPosition: u32 | null = null;
  const runner = ctx.runner;
  const it = possibleJestNodes(ctx.file, runner);
  const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
  const [originals, calls] = bytess;
  for (const call of calls) {
    const possibleJestNode = PossibleJestNode.of(ctx.file, runner, originals, call);
    const node = possibleJestNode.node;
    const nodeCall = node.asCall();
    if (nodeCall === null) continue;
    const arguments_ = nodeCall.args();
    if (isBun && possibleJestNode.original !== null && isText(possibleJestNode.original, "setDefaultTimeout")) {
      const callee = node.callee();
      if (callee !== null && callee.tag() === ExprTag.Ident) {
        const expr = arguments_.first(Expr);
        const all: Lasting<Expr[]> = expr !== null ? [expr] : [];
        for (const item of all) {
          const end = node.span().end;
          configPosition = configPosition !== null ? Math.min(configPosition, end) : end;
          parseTimeoutValue(item, ctx);
        }
        continue;
      }
    }
    const viNode = parseGeneralJestFnCall(ctx.file, possibleJestNode);
    if (viNode === null) continue;
    const kind = viNode.kind;
    switch (kind.kind) {
      case JestFnKindTag.General:
        switch (kind.value) {
          case JestGeneralFnKind.Jest:
            if (isBun) {
              if (viNode.members.length > 0 && viNode.members.room[0].isNameEqual("setTimeout")) {
                const expr = arguments_.first(Expr);
                const all: Lasting<Expr[]> = expr !== null ? [expr] : [];
                for (const item of all) {
                  const end = node.span().end;
                  configPosition = configPosition !== null ? Math.min(configPosition, end) : end;
                  parseTimeoutValue(item, ctx);
                }
              }
              continue;
            }
            break;
          case JestGeneralFnKind.Vitest:
            if (!isBun) {
              if (!(viNode.members.length > 0 && viNode.members.room[0].isNameEqual("setConfig"))) continue;
              const expr = arguments_.first(Expr);
              const testConfig: List<Prop> | null = expr !== null ? asObjectExpression(expr) : null;
              if (testConfig === null) {
                ctx.withReport(node, CONFIG_MISSING_TIMEOUT_OBJECT).drop();
                continue;
              }
              const value = valueOf(testConfig, "testTimeout");
              if (value !== null) {
                const end = node.span().end;
                configPosition = configPosition !== null ? Math.min(configPosition, end) : end;
                parseTimeoutValue(value, ctx);
              }
              continue;
            }
            break;
          case JestGeneralFnKind.Test: {
            const all = viNode.members.all();
            const holds =
              all.some(x => x.isNameEqual("todo") || x.isNameEqual("skip")) ||
              startsWithText(viNode.name, "x") ||
              !arguments_.some(Expr, it => it.tag() === ExprTag.Fn && !it.isParenthesized());
            if (holds) continue;
            // The options are the second argument, or the timeout is the third. In Bun, either is the argument that
            // isn't a function.
            let options: Expr | null;
            let timeout: Expr | null;
            if (isBun) {
              const options2 = Arguments.of(arguments_, ctx.runner).options;
              options = options2;
              timeout = options2;
            } else {
              options = arguments_.get(1, Expr);
              timeout = arguments_.get(2, Expr);
            }
            done: {
              if (options !== null) {
                const testConfig = asObjectExpression(options);
                if (testConfig !== null) {
                  const value = valueOf(testConfig, "timeout");
                  if (value !== null) parseTimeoutValue(value, ctx);
                  else ctx.withReport(options, TEST_OPTIONS_MISSING_TIMEOUT_PROPERTY).drop();
                  break done;
                }
              }
              if (timeout !== null) {
                if (timeout.tag() !== ExprTag.Spread) parseTimeoutValue(timeout, ctx);
              } else {
                if (!(configPosition !== null && configPosition < node.span().start)) {
                  const report = pinned(ctx.withReport(node, TEST_MISSING_TIMEOUT));
                  let reportLives = true;
                  try {
                    if (isBun) {
                      reportLives = false;
                      report
                        .helpString(
                          "Add a numeric third argument, a `{ timeout }` option object, or call `setDefaultTimeout(..)` before this test.",
                        )
                        .drop();
                    }
                  } finally {
                    if (reportLives) report.drop();
                  }
                }
              }
            }
            continue;
          }
        }
        break;
    }
  }
}

function parseTimeoutValue(expression: Expr, ctx: Ctx): void {
  const kind = expression.kind();
  if (expression.tag() === ExprTag.Number && !expression.isParenthesized()) return;
  let message: Message;
  if (
    kind.kind === ExprKindTag.Unary &&
    (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec)
  ) {
    message = TIMEOUT_MUST_BE_A_NUMBER;
  } else {
    if (
      kind.kind === ExprKindTag.Unary &&
      !expression.isParenthesized() &&
      kind.operand.tag() === ExprTag.Number &&
      !kind.operand.isParenthesized()
    ) {
      if (kind.op === UnOp.Plus) return;
      message = TIMEOUT_MUST_BE_NON_NEGATIVE;
    } else {
      message = TIMEOUT_MUST_BE_A_NUMBER;
    }
  }
  // A method's function node starts at its parameters.
  const it = expression.asFn();
  let method: Func | null;
  if (it !== null) {
    const kind = it.kind();
    method = kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter ? it : null;
  } else {
    method = null;
  }
  ctx.withReport(method !== null ? method.spanFromParams() : expression.outerSpan(), message).drop();
}
