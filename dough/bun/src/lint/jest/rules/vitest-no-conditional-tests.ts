"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { NodeKind, nodeAsStmt } from "../../../ahead.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import {
  Ctx,
  type JestFnKind,
  JestFnKindTag,
  JestGeneralFnKind,
  type PossibleCall,
  PossibleJestNode,
  isTest,
  isTypeOfJestFnCall,
  meta,
  possibleJestNodes,
  runnerOf,
} from "../jest.ts";
import { Kind, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * The rule disallows the use of conditional statements within test cases to ensure that tests are deterministic and clearly
 * readable.
 */
export class NoConditionalTests<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "no-conditional-tests", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): NoConditionalTests<RUNNER> {
    return new NoConditionalTests<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (isTest(file, this.runner) && file.hasStmts([StmtTag.If])) || null;
  }

  finish(cx: Pinned<Cx<NoConditionalTests<RUNNER>>>): void {
    vitestNoConditionalTestsRunOnce(new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message))));
  }
}

const NO_CONDITIONAL_TESTS: Message = Message.new("", "Avoid having conditionals in tests");

function vitestNoConditionalTestsRunOnce(ctx: Ctx): void {
  // Caches the innermost `if` around a node.
  const ifStatements = pinned(AncestorMemo.default<Stmt>());
  const kinds: JestFnKind = { kind: JestFnKindTag.General, value: JestGeneralFnKind.Describe };
  const kinds2: JestFnKind = { kind: JestFnKindTag.General, value: JestGeneralFnKind.Test };
  const runner = ctx.runner;
  const it = possibleJestNodes(ctx.file, runner);
  const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
  const [originals, calls] = bytess;
  for (const call of calls) {
    const possibleJestNode = PossibleJestNode.of(ctx.file, runner, originals, call);
    if (isTypeOfJestFnCall(ctx.file, possibleJestNode, [kinds, kinds2])) {
      const ifStatement = ifStatements.find({ kind: NodeKind.Expr, value: possibleJestNode.node }, (given, parent) => {
        const stmt = nodeAsStmt(parent);
        return stmt !== null && stmt.tag() === StmtTag.If ? stmt : null;
      });
      if (ifStatement !== null) ctx.withReport(ifStatement, NO_CONDITIONAL_TESTS).drop();
    }
  }
}
