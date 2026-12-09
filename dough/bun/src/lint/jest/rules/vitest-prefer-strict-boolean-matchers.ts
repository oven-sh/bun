"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { trim } from "../../../bun-alloc/index.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import {
  Ctx,
  type KnownMemberExpressionProperty,
  type PossibleJestNode,
  Runner,
  isTest,
  mentionBits,
  mentionsAny,
  metaWithRiskyFix,
  parseExpectAndTypeofVitestFnCall,
  runOnJestNodes,
  runnerOf,
} from "../jest.ts";
import { START_TABLE_23 } from "../tables.ts";
import { Kind, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const TO_BE_TRUTHY_OR_TO_BE_FALSY_BITS: [u32, u32] = mentionBits(["toBeTruthy", "toBeFalsy"]);
const START_TABLE_24: Lasting<u32[]> = [TO_BE_TRUTHY_OR_TO_BE_FALSY_BITS[0], TO_BE_TRUTHY_OR_TO_BE_FALSY_BITS[1]];

/** Enforce using `toBe(true)` and `toBe(false)` over matchers that coerce types to boolean. */
export class PreferStrictBooleanMatchers<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return metaWithRiskyFix(runner, "prefer-strict-boolean-matchers", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferStrictBooleanMatchers<RUNNER> {
    return new PreferStrictBooleanMatchers<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsAny(file, START_TABLE_23) && mentionsAny(file, START_TABLE_24) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<PreferStrictBooleanMatchers<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, run);
  }
}

const PREFER_STRICT_BOOLEAN_MATCHERS: Message = Message.new("", "Use `toBe({{value}})` instead of `{{matcher_name}}`.");
const USE: Message = Message.new("", "Use `{{code}}`");

function run(possibleVitestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const vitestExpectFnCall = parseExpectAndTypeofVitestFnCall(ctx.file, possibleVitestNode);
  if (vitestExpectFnCall === null) return;
  const matcher = vitestExpectFnCall.matcher();
  if (matcher === null) return;
  const name = matcher.getName();
  let matcherName: string;
  let value: string;
  if (name !== null && isText(name, "toBeTruthy")) {
    matcherName = "toBeTruthy";
    value = "true";
  } else if (name !== null && isText(name, "toBeFalsy")) {
    matcherName = "toBeFalsy";
    value = "false";
  } else {
    return;
  }
  const parent = matcher.parent;
  if (parent === null) return;
  const span = Span.new(matcher.span.start, possibleVitestNode.node.span().end);
  // `.not.toBe(true)` would pass for everything but `true`.
  if (ctx.runner === Runner.Bun) {
    const all = vitestExpectFnCall.modifierIndices.all();
    let not: KnownMemberExpressionProperty | null = null;
    for (const item of all) {
      if (item >= vitestExpectFnCall.members.length) continue;
      const member = vitestExpectFnCall.members.room[item];
      if (member.isNameEqual("not")) {
        not = member;
        break;
      }
    }
    if (not !== null) {
      let matcherName: string;
      let value2: string;
      if (value === "true") {
        matcherName = "not.toBeTruthy";
        value2 = "false";
      } else {
        matcherName = "not.toBeFalsy";
        value2 = "true";
      }
      const report = pinned(ctx.withReport(span, PREFER_STRICT_BOOLEAN_MATCHERS).data("value", value2).data("matcher_name", matcherName));
      let reportLives = true;
      try {
        if (isText(trim(slice(ctx.file, not.span.between(matcher.span)), letters(" \t\r\n")), ".")) {
          reportLives = false;
          ctx.riskyFix(report, USE, not.span.to(span), `toBe(${value2})`);
        }
        return;
      } finally {
        if (reportLives) report.drop();
      }
    }
  }
  const report = pinned(ctx.withReport(span, PREFER_STRICT_BOOLEAN_MATCHERS).data("value", value).data("matcher_name", matcherName));
  let reportLives = true;
  try {
    const callName = parent.tag() === ExprTag.Index ? '"toBe"]' : "toBe";
    reportLives = false;
    ctx.riskyFix(report, USE, span, `${callName}(${value})`);
    return;
  } finally {
    if (reportLives) report.drop();
  }
}
