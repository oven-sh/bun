"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import type { Expr } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import {
  type AstKind,
  AstKindTag,
  type PossibleCall,
  PossibleJestNode,
  Runner,
  VITEST,
  astKindAsCall,
  astKindInnermostExpr,
  astKindIsMemberExpressionKind,
  astKindParent,
  isTest,
  mentionBits,
  mentionsAny,
  noteTurns,
  parseExpectAndTypeofVitestFnCall,
  possibleJestNodes,
} from "../jest.ts";
import { START_TABLE_23 } from "../tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const POLL_OR_ELEMENT_BITS: [u32, u32] = mentionBits(["poll", "element"]);
const START_TABLE_34: Lasting<u32[]> = [POLL_OR_ELEMENT_BITS[0], POLL_OR_ELEMENT_BITS[1]];

/** This rule ensures that promises returned by `expect.poll` and `expect.element` calls are handled properly. */
export class RequireAwaitedExpectPoll implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Vitest, "require-awaited-expect-poll", Kind.Problem).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): RequireAwaitedExpectPoll {
    return new RequireAwaitedExpectPoll();
  }

  start(file: File): true | null {
    return (mentionsAny(file, START_TABLE_23) && mentionsAny(file, START_TABLE_34) && isTest(file, VITEST)) || null;
  }

  finish(cx: Pinned<Cx<RequireAwaitedExpectPoll>>): void {
    const it = possibleJestNodes(cx.base.file, Runner.Vitest);
    const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
    const [originals, calls] = bytess;
    for (const call of calls) {
      const node = PossibleJestNode.of(cx.base.file, Runner.Vitest, originals, call);
      run(node, cx);
    }
  }
}

const REQUIRE_AWAITED_EXPECT_POLL: Message = Message.new("", "`expect.{{member_name}}` must be awaited or returned");

function run(possibleJestNode: Pinned<PossibleJestNode>, cx: Pinned<Cx<RequireAwaitedExpectPoll>>): void {
  const node = possibleJestNode.node;
  const expect = parseExpectAndTypeofVitestFnCall(cx.base.file, possibleJestNode);
  if (expect === null) return;
  const memberName = expect.members.length > 0 ? expect.members.room[0].getName() : null;
  if (!(memberName !== null && (isText(memberName, "poll") || isText(memberName, "element")))) return;
  const astKind = astKindParent(skipSequenceExpressions(skipMatchersAndModifiers(node)));
  const isReturnedOrAwaited =
    astKind.kind === AstKindTag.Stmt
      ? astKind.value.tag() === StmtTag.Return
      : astKind.kind === AstKindTag.Expr
        ? astKind.value.tag() === ExprTag.Await
        : false;
  if (!isReturnedOrAwaited) {
    noteTurns(cx.base.file, Runner.Vitest);
    cx.report(node, REQUIRE_AWAITED_EXPECT_POLL).data("member_name", memberName).drop();
  }
}

/** Climbs out of enclosing parentheses and of sequence expressions that end with `node`. */
function skipSequenceExpressions(node: AstKind): AstKind {
  let currentNode = node;
  for (;;) {
    const parent = astKindParent(currentNode);
    if (parent.kind === AstKindTag.ParenthesizedExpression) {
    } else if (parent.kind === AstKindTag.Expr) {
      const sequence = parent.value;
      if (sequence.binaryOp() !== BinOp.Comma) return currentNode;
      const right = sequence.right();
      const expr = astKindInnermostExpr(currentNode);
      if (!(right === null || expr === null ? right === null && expr === null : right.eq2(expr))) return currentNode;
    } else {
      return currentNode;
    }
    currentNode = parent as AstKind;
  }
}

function skipMatchersAndModifiers(node: Expr): AstKind {
  "use inline";
  let currentNode: AstKind = { kind: AstKindTag.Expr, value: node };
  for (;;) {
    const parent = astKindParent(currentNode);
    if (!astKindIsMemberExpressionKind(parent) && astKindAsCall(parent) === null) return currentNode;
    currentNode = parent;
  }
}
