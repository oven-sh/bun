"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import {
  JestFnKindTag,
  JestGeneralFnKind,
  type PossibleCall,
  PossibleJestNode,
  Runner,
  VITEST,
  isTest,
  isTypeOfJestFnCall,
  jestFnKindFrom,
  mentionBits_5,
  mentionsAny,
  noteTurns,
  possibleJestNodes,
} from "../jest.ts";
import { EXPECT_BIT } from "../tables.ts";
import { getInnerExpression, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const CONCURRENT_BIT: u32 = bitOfName("concurrent");

const SNAPSHOT_METHODS: [string, string, string, string, string] = [
  "toMatchSnapshot",
  "toMatchInlineSnapshot",
  "toMatchFileSnapshot",
  "toThrowErrorMatchingSnapshot",
  "toThrowErrorMatchingInlineSnapshot",
];

const FINISH_TABLE_3: Lasting<string[]> = [
  SNAPSHOT_METHODS[0],
  SNAPSHOT_METHODS[1],
  SNAPSHOT_METHODS[2],
  SNAPSHOT_METHODS[3],
  SNAPSHOT_METHODS[4],
];

const SNAPSHOT_METHODS_BITS: [u32, u32, u32, u32, u32] = mentionBits_5(SNAPSHOT_METHODS);

const START_TABLE_35: Lasting<u32[]> = [
  SNAPSHOT_METHODS_BITS[0],
  SNAPSHOT_METHODS_BITS[1],
  SNAPSHOT_METHODS_BITS[2],
  SNAPSHOT_METHODS_BITS[3],
  SNAPSHOT_METHODS_BITS[4],
];

/** The rule is intended to ensure that concurrent snapshot tests are executed within a properly configured local test context. */
export class RequireLocalTestContextForConcurrentSnapshots implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Vitest, "require-local-test-context-for-concurrent-snapshots", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): RequireLocalTestContextForConcurrentSnapshots {
    return new RequireLocalTestContextForConcurrentSnapshots();
  }

  start(file: File): true | null {
    return (
      (mentionsBit(file, EXPECT_BIT) && mentionsBit(file, CONCURRENT_BIT) && mentionsAny(file, START_TABLE_35) && isTest(file, VITEST)) ||
      null
    );
  }

  finish(cx: Pinned<Cx<RequireLocalTestContextForConcurrentSnapshots>>): void {
    // Caches whether a node is inside a call to `it.concurrent` or similar.
    const inConcurrent = pinned(AncestorMemo.default<true>());
    const it = possibleJestNodes(cx.base.file, Runner.Vitest);
    const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
    const [originals, calls] = bytess;
    for (const call of calls) {
      const possibleJestNode = PossibleJestNode.of(cx.base.file, Runner.Vitest, originals, call);
      const node = possibleJestNode.node;
      const callee = node.callee();
      const member: Expr | null = callee !== null && !callee.isParenthesized() ? callee : null;
      const isSnapshot: Name | null = member !== null ? staticPropertyName(member) : null;
      if (
        isSnapshot !== null &&
        isSnapshot.isAny(FINISH_TABLE_3) &&
        isTypeOfJestFnCall(cx.base.file, possibleJestNode, [{ kind: JestFnKindTag.Expect }]) &&
        inConcurrent.find({ kind: NodeKind.Expr, value: node }, (given, parent) => isTestOrDescribeNode(parent) || null) !== null
      ) {
        noteTurns(cx.base.file, Runner.Vitest);
        cx.report(node, REQUIRE_LOCAL_TEST_CONTEXT_FOR_CONCURRENT_SNAPSHOTS).drop();
      }
    }
  }
}

const REQUIRE_LOCAL_TEST_CONTEXT_FOR_CONCURRENT_SNAPSHOTS: Message = Message.new(
  "",
  "Require local Test Context for concurrent snapshot tests",
);

/** Matches `it.concurrent(..)` and `describe["concurrent"](..)`. */
function isTestOrDescribeNode(node: Node): boolean {
  const expr = nodeAsExpr(node);
  const memberExpr = expr !== null ? expr.callee() : null;
  if (!(memberExpr !== null && !memberExpr.isParenthesized())) return false;
  const nodeExpr = nodeAsExpr(node);
  if (!(nodeExpr !== null && nodeExpr.tag() === ExprTag.Call && staticPropertyName(memberExpr)?.is("concurrent") === true)) return false;
  const memberExprObject = memberExpr.object();
  const expr2 = memberExprObject !== null ? getInnerExpression(memberExprObject) : null;
  const id = expr2 !== null ? expr2.asIdent() : null;
  if (id !== null) {
    const jestFnKind = jestFnKindFrom(id.bytes());
    return (
      jestFnKind.kind === JestFnKindTag.General &&
      (jestFnKind.value === JestGeneralFnKind.Describe || jestFnKind.value === JestGeneralFnKind.Test)
    );
  }
  return false;
}
