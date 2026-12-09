"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { FnBodyKind, type Func } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeEq } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import { StepKind } from "../../code-path/analyzer.ts";
import { type CodePath, EventKind, type Segment, stepsOfCodePath } from "../../code-path/index.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectHas, objectStrings, optionsObject } from "../../options.ts";
import { THEN_BIT } from "./tables.ts";
import { Kind, Message, Meta, NODE_TAGS_EMPTY, NODE_TAGS_FUNC, On, Plugin, nodeTagsBitor, nodeTagsFromHirExprTag } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { PROCESS_BIT } from "../../tables.ts";
import { BinOp, Chain, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require returning inside each `then()` to create readable and reusable Promise chains. */
export class AlwaysReturn implements Value {
  constructor(
    readonly ignoreLastCallback: boolean,
    readonly ignoreAssignmentVariable: Pinned<Vec<string>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Promise, "always-return", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["then"]);
  }

  static new(options: Lasting<Json[]>): AlwaysReturn {
    const options2 = optionsObject(options, 0);
    const ignoreLastCallback = objectBoolOr(options2, "ignoreLastCallback", false);
    const has2 = objectHas(options2, "ignoreAssignmentVariable");
    return new AlwaysReturn(
      ignoreLastCallback,
      has2
        ? mappedList<string, string>(objectStrings(options2, "ignoreAssignmentVariable").all(), item => item)
        : vecOf<string>(["globalThis"]),
    );
  }

  start(file: File): true | null {
    return mentionsBit(file, THEN_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<AlwaysReturn>>): void {
    const self = this;
    // `a.then(function () { .. })`, `a.then(() => { .. })`
    const callExpr = e.asCall();
    const call = callExpr !== null && isMemberCall(callExpr, ["then"]) ? callExpr : null;
    const it = call !== null ? call.args().first(Expr) : null;
    if (it === null) return;
    const func = it.asFn();
    const func2 = func !== null ? (!it.isParenthesized() && func.body().kind === FnBodyKind.Block ? func : null) : null;
    if (func2 === null) return;
    if ((self.ignoreLastCallback || self.hasIgnoredAssignment(func2)) && isLastCallback(e)) return;
    if (hasNoReturnCodePath(func2)) cx.report(func2.estreeSpan(), ALWAYS_RETURN).drop();
  }

  /** True if a statement of the function assigns to one of the variables or to something inside one. */
  hasIgnoredAssignment(func: Func): boolean {
    if (this.ignoreAssignmentVariable.length === 0) return false;
    const bodyStatements = func.bodyStatements();
    const all: Lasting<List<Stmt>[]> = bodyStatements !== null ? [bodyStatements] : [];
    let found: boolean = false;
    outer: for (const part of all) {
      for (const it of part.each(Stmt)) {
        const kind = it.kind();
        if (kind.kind === StmtKindTag.Expr && !kind.value.isParenthesized()) {
          const kind2 = kind.value.kind();
          if (kind2.kind === ExprKindTag.Assign) {
            const name = getRootObjectName(kind2.target);
            if (name !== null && this.ignoreAssignmentVariable.all().some(x => name.is(x))) {
              found = true;
              break outer;
            }
          }
        }
      }
    }
    return found;
  }
}

const ALWAYS_RETURN: Message = Message.new("", "Each then() should return a value or throw");

/** `a.name()`, where `a.name` isn't parenthesized and `name` isn't private. */
function isMemberCall(callExpr: Call, memberNames: Lasting<string[]>): boolean {
  const callee = callExpr.callee();
  return callee.memberName()?.name.isAny(memberNames) === true && !callee.isParenthesized() && !callee.isPrivateMember();
}

/** True if the result of `call`, a `then` call, is unused. */
function isLastCallback(call: Expr): boolean {
  let target = call;
  for (;;) {
    const targetParent = target.parent();
    if (targetParent.kind === NodeKind.Stmt) {
      const statement = targetParent.value;
      // `{ promise.then(() => value) }`
      return statement.tag() === StmtTag.Expr;
    }
    if (targetParent.kind !== NodeKind.Expr) return false;
    const parent = targetParent.value;
    const kind = parent.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.Unary:
        // `void promise.then(() => value)`
        // `(promise.then(() => value), expr)`
        return kind.op === UnOp.Void;
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Comma) {
          if (kind.left.eq2(target)) return true;
        }
        if (kind.op === BinOp.Comma) {
          expr = parent;
          break;
        }
        return false;
      case ExprKindTag.Await:
        expr = parent;
        break;
      case ExprKindTag.Dot:
        if (!parent.isPrivateMember() && !parent.isParenthesized() && !parent.isChainRoot()) {
          // `promise.then(() => value).catch(e => {})`
          const parent2 = parent.parent();
          done2: {
            if (parent2.kind === NodeKind.Expr) {
              const call = parent2.value;
              const callExpr = call.asCall();
              if (callExpr !== null && isMemberCall(callExpr, ["catch", "finally"])) {
                expr = call;
                break done2;
              }
            }
            return false;
          }
          break;
        }
        return false;
      default:
        return false;
    }
    target = expr;
  }
}

/** `process.exit(0)`, `process.abort()` */
function isNodejsTerminalStatement(statement: Stmt): boolean {
  const e = statement.asExpr();
  if (e === null) return false;
  if (!(!e.isParenthesized() && e.chain() === Chain.No)) return false;
  const callExpr = e.asCall();
  return (
    callExpr !== null &&
    isMemberCall(callExpr, ["exit", "abort"]) &&
    isSomeAnd(callExpr.callee().object(), it => it.isIdent("process") && !it.isParenthesized())
  );
}

/** True if the end of the function is reachable, other than after a `process.exit()` in the same code path segment. */
function hasNoReturnCodePath(func: Func): boolean {
  if (!func.isEndReachable()) return false;
  if (!mentionsBit(func.file, PROCESS_BIT)) return true;
  const root: Node = { kind: NodeKind.Func, value: func };
  let codePath: CodePath | null = null;
  // The segments that have started but not ended, and those that contain a `process.exit()`.
  const currentSegments = pinned(new Vec<Segment>(64));
  const terminatedSegments = pinned(new Vec<Segment>(64));
  const iterator = pinned(stepsOfCodePath(root, NODE_TAGS_EMPTY, nodeTagsBitor(NODE_TAGS_FUNC, nodeTagsFromHirExprTag(ExprTag.Dot))));
  for (let step = iterator.next(); step !== null; step = iterator.next()) {
    switch (step.kind) {
      case StepKind.Event: {
        const x = step.value;
        switch (x.kind) {
          case EventKind.CodePathStart: {
            const { first: path, second: node } = x;
            if (nodeEq(node, root)) {
              codePath = path;
              continue;
            }
            break;
          }
          case EventKind.SegmentStart: {
            const segment = x.first;
            if (codePath !== null && codePath.eq(segment.codePath())) {
              currentSegments.push(segment);
              continue;
            }
            break;
          }
          case EventKind.SegmentEnd: {
            const segment = x.first;
            if (codePath !== null && codePath.eq(segment.codePath())) {
              if (currentSegments.length > 0) currentSegments.pop();
              continue;
            }
            break;
          }
        }
        break;
      }
      case StepKind.Exit: {
        if (step.value.kind === NodeKind.Expr) {
          const callee = step.value.value;
          const parent = callee.parent();
          if (parent.kind === NodeKind.Expr) {
            const call = parent.value;
            const callParent = call.parent();
            if (callParent.kind === NodeKind.Stmt) {
              const statement = callParent.value;
              if (call.callee()?.eq2(callee) === true && isNodejsTerminalStatement(statement)) {
                if (currentSegments.length > 0) terminatedSegments.push(currentSegments.room[currentSegments.length - 1]);
              }
            }
          }
          continue;
        }
        const node = step.value as Node;
        if (nodeEq(node, root)) return currentSegments.all().some(x => !terminatedSegments.all().some(other => other.eq(x)));
        break;
      }
    }
  }
  return false;
}

/** Returns the `a` in `a`, `a.b`, `a[b].c`. */
function getRootObjectName(assignmentTarget: Expr): Name | null {
  let at = assignmentTarget;
  for (;;) {
    const kind = at.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.Ident:
        return kind.value;
      case ExprKindTag.Dot: {
        const obj = kind.obj;
        if (!at.isPrivateMember() && !obj.isParenthesized()) {
          expr = obj;
          break;
        }
        return null;
      }
      case ExprKindTag.Index: {
        const obj = kind.obj;
        if (!at.isPrivateMember() && !obj.isParenthesized()) {
          expr = obj;
          break;
        }
        return null;
      }
      default:
        return null;
    }
    at = expr;
  }
}
