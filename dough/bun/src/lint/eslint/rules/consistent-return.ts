"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { Vec, pinned, reversePart } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import type { Func } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeFromAstFile, nodeFromDeclFunc } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind, nodeForEachChild } from "../../ast/walk.ts";
import { isEndReachable } from "../../code-path/index.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { nextToken } from "../../tokens/index.ts";
import { getFunctionNameWithKind, isEs5Constructor, isSpecificId } from "../../utils/ast-utils.ts";
import { upperCaseFirst } from "../../utils/text.ts";
import { CowKind } from "../../../model/alloc/borrow.ts";
import { EMPTY_ID_LIST, FnKind, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require `return` statements to either always or never specify values. */
export class ConsistentReturn implements Value {
  constructor(readonly treatUndefinedAsUnspecified: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("consistent-return", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().funcs().finish();
  }

  check(node: Node, cx: Pinned<Cx<ConsistentReturn>>): void {
    "use inline";
    consistentReturnCheck(node, cx, statement => {
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Return) {
        const argument = kind.value;
        return hasReturnValue(argument, this.treatUndefinedAsUnspecified);
      }
      return null;
    });
  }

  static new(options: Lasting<Json[]>): ConsistentReturn {
    "use inline";
    return new ConsistentReturn(objectBoolOr(optionsObject(options, 0), "treatUndefinedAsUnspecified", false));
  }

  start(file: File): true | null {
    return isRelevant(file) || null;
  }

  onFunc(func: Func, cx: Pinned<Cx<ConsistentReturn>>): void {
    this.check(nodeFromDeclFunc(func), cx);
  }

  finish(cx: Pinned<Cx<ConsistentReturn>>): void {
    this.check(nodeFromAstFile(cx.base.file), cx);
  }
}

const MISSING_RETURN: Message = Message.new("missingReturn", "Expected to return a value at the end of {{name}}.");

export const MISSING_RETURN_VALUE: Message = Message.new("missingReturnValue", "{{name}} expected a return value.");

export const UNEXPECTED_RETURN_VALUE: Message = Message.new("unexpectedReturnValue", "{{name}} expected no return value.");

/** True if `file` could have anything to report. */
export function isRelevant(file: File): boolean {
  return file.hasStmts([StmtTag.Return]);
}

/** True if `return argument;` specifies a value. */
export function hasReturnValue(argument: Expr | null, treatUndefinedAsUnspecified: boolean): boolean {
  if (argument === null) return false;
  if (!treatUndefinedAsUnspecified) return true;
  if (!!isSpecificId(argument, "undefined")) return false;
  const kind = argument.kind();
  return !(kind.kind === ExprKindTag.Unary && kind.op === UnOp.Void);
}

/** Calls `visit` with the `return` statements of a function or of the file, in source order, skipping nested functions. */
function forEachReturn(node: Node, visit: (a: Stmt) => void): void {
  if (node.kind === NodeKind.Func) {
    const func = node.value;
    const { file, id: at } = func;
    const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
    const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
    for (const id of ids) visit(Stmt.new(file, id));
    return;
  }
  // A stack of nodes still to visit, with the first one on top.
  const pending = pinned(new Vec<Node>(256));
  pending.push(node);
  while (pending.length > 0) {
    const node = pending.pop();
    if (node.kind === NodeKind.Stmt) {
      const statement = node.value;
      if (statement.tag() === StmtTag.Return) {
        visit(statement);
        continue;
      }
    }
    const first = pending.length;
    nodeForEachChild(node, child => {
      if (child.kind === NodeKind.Stmt || child.kind === NodeKind.Case) {
        pending.push(child);
        return;
      }
    });
    if (first <= pending.length) {
      const children = subarray(pending.room, first, pending.length);
      reversePart(children, 0, children.length);
    }
  }
}

/** Where to report a function that doesn't end with a `return`. */
function locationOf(func: Func): Span {
  const file = func.file;
  const owner = func.owner();
  const kind = func.kind();
  let key: Span | null;
  if (kind === FnKind.Arrow) {
    key = func.arrowSpan();
  } else if (owner.kind === NodeKind.Member) {
    const member = owner.value;
    const memberKey = member.key();
    if (memberKey !== null) {
      key = memberKey.innerSpan(file);
    } else {
      const constructorKeyword = member.constructorKeyword();
      key = constructorKeyword !== null ? constructorKeyword.span() : null;
    }
  } else if (owner.kind === NodeKind.Expr && kind === FnKind.Method) {
    const parent = owner.value.parent();
    if (parent.kind === NodeKind.Prop) {
      const property = parent.value;
      const propertyKey = property.key();
      key = propertyKey !== null ? propertyKey.innerSpan(file) : null;
    } else {
      key = null;
    }
  } else {
    const name = func.getName();
    key = name !== null ? name.span() : null;
  }
  return key ?? nextToken(file.hir.text, func.estreeSpan().start);
}

/**
 * Checks a function or the file.
 *
 * `classify` returns whether a `return` statement specifies a value, or `null` to ignore the statement.
 */
export function consistentReturnCheck<R>(node: Node, cx: Pinned<Cx<R>>, classify: (a: Stmt) => boolean | null): void {
  // Set to whether the first `return` specifies a value.
  let expected: boolean | null = null as boolean | null;
  forEachReturn(node, statement => {
    const hasReturnValue = classify(statement);
    if (hasReturnValue === null) return;
    if (expected === null) expected = hasReturnValue as boolean | null;
    if (expected! === hasReturnValue) return;
    let name: Pinned<Buf>;
    if (node.kind === NodeKind.Func) {
      const func = node.value;
      const caseFirst = upperCaseFirst(getFunctionNameWithKind(func).bytes());
      const buf: Pinned<Buf> = caseFirst.kind === CowKind.Borrowed ? Buf.of(caseFirst.value) : caseFirst.value;
      name = buf;
    } else {
      name = Buf.ofText("Program");
    }
    const message = hasReturnValue ? UNEXPECTED_RETURN_VALUE : MISSING_RETURN_VALUE;
    cx.report(statement, message).data<Pinned<Buf>>("name", name).drop();
  });
  if (expected !== true) return;
  if (node.kind !== NodeKind.Func) {
    if (isEndReachable(cx.base.file)) cx.reportAt(0, MISSING_RETURN).data("name", "program").drop();
    return;
  }
  const func = node.value;
  if (!func.isEndReachable()) return;
  const owner = func.owner();
  const isClassConstructor = owner.kind === NodeKind.Member && owner.value.isConstructor();
  if (!isEs5Constructor(func) && !isClassConstructor) {
    cx.report(locationOf(func), MISSING_RETURN).data<Pinned<Buf>>("name", getFunctionNameWithKind(func)).drop();
  }
}
