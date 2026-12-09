"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { Cx } from "../../context.ts";
import {
  Ctx,
  JestFnKindTag,
  JestGeneralFnKind,
  type PossibleJestNode,
  isTest,
  meta,
  parseGeneralJestFnCall,
  runOnJestNodes,
  runnerOf,
} from "../jest.ts";
import { Kind, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Json } from "../../../sema/json.ts";

const TODO_BIT: u32 = bitOfName("todo");

/** This rule warns about usage of `.todo` in `describe`, `it`, or `test` functions. */
export class WarnTodo<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "warn-todo", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): WarnTodo<RUNNER> {
    return new WarnTodo<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, TODO_BIT) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<WarnTodo<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, run);
  }
}

const WARN_TODO: Message = Message.new("", "The use of `.todo` is not recommended.");

function run(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const parsedViFnCall = parseGeneralJestFnCall(ctx.file, possibleJestNode);
  if (parsedViFnCall !== null) {
    const kind = parsedViFnCall.kind;
    if (kind.kind === JestFnKindTag.General && (kind.value === JestGeneralFnKind.Describe || kind.value === JestGeneralFnKind.Test)) {
      const modifier = parsedViFnCall.members.all().find(item => item.isNameEqual("todo")) ?? null;
      if (modifier !== null) ctx.withReport(modifier.span, WARN_TODO).drop();
    }
  }
}
