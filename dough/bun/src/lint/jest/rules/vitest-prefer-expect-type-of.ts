"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1, letters } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import {
  Ctx,
  MemberExpressionElementKind,
  type PossibleJestNode,
  Runner,
  isTest,
  meta,
  parseExpectJestFnCall,
  runOnJestNodes,
  runnerOf,
} from "../jest.ts";
import { EXPECT_BIT } from "../tables.ts";
import { Fixable, Kind, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce using `toBeTypeOf` instead of `expect(typeof ...).toBe(...)`. */
export class PreferExpectTypeOf<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "prefer-expect-type-of", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferExpectTypeOf<RUNNER> {
    return new PreferExpectTypeOf<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_BIT) && isTest(file, this.runner) && file.hasExprs([ExprTag.Unary])) || null;
  }

  finish(cx: Pinned<Cx<PreferExpectTypeOf<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, run);
  }
}

const PREFER_EXPECT_TYPE_OF: Message = Message.new("", "Type assertions should be done using `toBeTypeOf`.");

/** Bun's version. Its `help` omits the link to Vitest's docs. */
const PREFER_EXPECT_TYPE_OF_IN_BUN: Message = Message.new("", "Type assertions should be done using `toBeTypeOf()`.");

function run(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const expectCall = parseExpectJestFnCall(ctx.file, possibleJestNode);
  if (expectCall === null) return;
  const expectArguments = expectCall.expectArguments;
  const typeofExpression = expectArguments !== null ? expectArguments.first(Expr) : null;
  if (typeofExpression !== null) {
    const kind = typeofExpression.kind();
    if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof) {
      const operand = kind.operand;
      if (!typeofExpression.isParenthesized()) {
        const it = expectCall.matcher();
        if (it !== null && (it.isNameEqual("toBe") || it.isNameEqual("toEqual"))) {
          const matcherArguments = expectCall.matcherArguments;
          const typeExpected = matcherArguments !== null ? matcherArguments.first(Expr) : null;
          if (typeExpected !== null && typeExpected.tag() !== ExprTag.Spread) {
            const file = ctx.file;
            const [expect, rest] = expectCall.expectPrefixAndSuffix(ctx.runner);
            const code = pinned(concat(expect, letters("("), slice(file, operand.outerSpan()), rest));
            for (const modifier of expectCall.modifierIndices.all()) {
              if (modifier >= expectCall.members.length) continue;
              const expectCallModifier = expectCall.members.room[modifier];
              let open: string;
              let close: string;
              if (expectCallModifier.element.kind === MemberExpressionElementKind.IdentName) {
                open = ".";
                close = "";
              } else {
                open = "[";
                close = "]";
              }
              code.addText(open);
              code.add(slice(file, expectCallModifier.span));
              code.addText(close);
            }
            code.addText(".toBeTypeOf(");
            code.add(slice(file, typeExpected.outerSpan()));
            code.push(ch(")"));
            const report =
              ctx.runner === Runner.Bun
                ? pinned(
                    ctx.withReport(possibleJestNode.node, PREFER_EXPECT_TYPE_OF_IN_BUN).helpWith(() => {
                      const bytes = code.bytes();
                      return `Substitute the assertion with \`${isUtf8(bytes) ? latin1(bytes) : ""}\`.`;
                    }),
                  )
                : pinned(ctx.withReport(possibleJestNode.node, PREFER_EXPECT_TYPE_OF).data<Pinned<Buf>>("code", code.clone()));
            report.fix((fixer: File): Pinned<Fix> => fixerReplace<Expr, Pinned<Buf>>(fixer, possibleJestNode.node, code)).drop();
          }
        }
      }
    }
  }
}
