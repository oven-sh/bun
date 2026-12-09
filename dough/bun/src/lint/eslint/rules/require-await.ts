"use on demand";
"use among threads";
import { upper } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, filled, pinned, searchBy, vecOf } from "../../../../rust/vec.ts";
import { Func, type Key, KeyKindTag } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { nodeAsFunc, nodeFromAstStmtStmt, nodeFromExprExpr, nodeFromStmtVarDecl } from "../../ast/node.ts";
import { type Stmt, StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { type TokensToken, tokenAfter, tokensAfter, tokensIn } from "../../tokens/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import {
  canContinueExpressionInClassBody,
  getFunctionHeadLoc,
  getFunctionNameWithKind,
  isEmptyFunction,
  isFunctionWithBody,
  isStartOfExpressionStatement_AstNodeNode,
  needsPrecedingSemicolon_AstNodeNode,
} from "../../utils/ast-utils.ts";
import { isOpeningParenToken } from "../../utils/eslint-utils/token-predicate.ts";
import { ExprTag, FnKind, PropKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow async functions which have no `await` expression. */
export class RequireAwait implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("require-await", Kind.Suggestion).getHasSuggestions().reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Await]).withStmts([StmtTag.ForOf]).varDecls().finish();
  }

  static new(given: Lasting<Json[]>): RequireAwait {
    return new RequireAwait();
  }

  start(file: File): Pinned<State> | null {
    return State.new(file, false);
  }

  onExpr(e: Expr, cx: Pinned<Cx<RequireAwait, Pinned<State>>>): void {
    // oxlint's rule doesn't look into types, where oxc parses `{ [await (a)]: T }` as an `await`.
    let isKeyInType = cx.base.file.language.isOxlint;
    if (isKeyInType) {
      const parent = e.parent();
      isKeyInType = parent.kind === NodeKind.Member && parent.value.parent().kind !== NodeKind.Class;
    }
    if (!isKeyInType) markEnclosingFunction(nodeFromExprExpr(e), cx);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<RequireAwait, Pinned<State>>>): void {
    "use inline";
    const forOf = statement.asForOf();
    if (forOf !== null && forOf[3]) markEnclosingFunction(nodeFromAstStmtStmt(statement), cx);
  }

  onVarDecl(declaration: VarDecl, cx: Pinned<Cx<RequireAwait, Pinned<State>>>): void {
    "use inline";
    if (declaration.varKind() === VarKind.AwaitUsing) markEnclosingFunction(nodeFromStmtVarDecl(declaration), cx);
  }

  finish(cx: Pinned<Cx<RequireAwait, Pinned<State>>>): void {
    const hasAwait = pinned(cx.state.hasAwait.taken());
    const all = cx.state.candidates.taken().all();
    const hasAwaitAll = hasAwait.all();
    const count = Math.min(all.length, hasAwaitAll.length);
    for (let i = 0; i < count; i++) {
      const func = all[i];
      const hasAwait = hasAwaitAll[i];
      if (!hasAwait) report(func, cx);
    }
  }
}

export const MISSING_AWAIT: Message = Message.new("missingAwait", "{{name}} has no 'await' expression.");
export const REMOVE_ASYNC: Message = Message.new("removeAsync", "Remove 'async'.");

export class State implements Value {
  constructor(
    /** The async functions that can be reported, in the order of `File.funcs`. */
    readonly candidates: Inline<Pinned<Vec<Func>>>,
    /** For each candidate: true if something is awaited directly in it. */
    readonly hasAwait: Inline<Pinned<Vec<boolean>>>,
    /** Maps a node to its innermost enclosing function. */
    readonly functions: Inline<Pinned<AncestorMemo<Func>>>,
  ) {}

  moved(): State {
    return new State(this.candidates.moved(), this.hasAwait.moved(), this.functions.moved());
  }

  /** Returns `null` if the file has no non-empty async function. */
  static new(file: File, withGenerators: boolean): Pinned<State> | null {
    const end = file.hir.fns.length;
    const candidates = pinned(new Vec<Func>());
    for (let i = 0; i < end; i++) {
      const func = Func.fromRaw(file, i >>> 0);
      if (!func.isInTree()) continue;
      if (!(func.isAsync() && (withGenerators || !func.isGenerator()) && isFunctionWithBody(func) && !isEmptyFunction(func))) continue;
      candidates.push(func);
    }
    return candidates.length !== 0 ? new State(candidates.moved(), vecOf(filled(candidates.length, false)), AncestorMemo.default()) : null;
  }
}

/** `node` awaits something, so this marks its innermost enclosing function as having an `await`. */
export function markEnclosingFunction<R>(node: Node, cx: Pinned<Cx<R, Pinned<State>>>): void {
  "use noinline";
  const function_ = cx.state.functions.find(node, (given, parent) => {
    const func = nodeAsFunc(parent);
    return func !== null && func.kind() !== FnKind.StaticBlock ? func : null;
  });
  if (function_ !== null) {
    const at = searchBy(cx.state.candidates.all(), x => orderOf(x.id, function_.id));
    if (!(at instanceof ThrownUsize) && at < cx.state.hasAwait.length) cx.state.hasAwait.room[at] = true;
  }
}

/** Returns the method that has `func` as its value, because that's where the `async` is, or else the function. */
export function nodeWithAsyncKeyword(func: Func): Node {
  const owner = func.owner();
  if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    const parent = e.parent();
    if (parent.kind === NodeKind.Prop) {
      const prop = parent.value;
      if (prop.kind() === PropKind.Method && prop.value()?.eq2(e) === true) return { kind: NodeKind.Prop, value: prop };
    }
    return { kind: NodeKind.Expr, value: e };
  }
  return owner;
}

/**
 * Returns the span oxlint points at: the function's name, or the key of the property or method that has it as its
 * value if that key is an identifier, or else the function.
 */
function oxlintReportSpan(func: Func, file: File): Span {
  if (func.isArrow()) return func.estreeSpan();
  const owner = func.owner();
  let key: Key | null | undefined;
  switch (owner.kind) {
    case NodeKind.Member: {
      const member = owner.value;
      if (member.key() === null) {
        // `static async constructor() {}`
        const constructorKeyword = member.constructorKeyword();
        return constructorKeyword !== null ? constructorKeyword.span() : func.estreeSpan();
      }
      key = owner.value.key();
      break;
    }
    case NodeKind.Expr: {
      const e = owner.value;
      const parent = e.parent();
      if (parent.kind === NodeKind.Prop && parent.value.value()?.eq2(e) === true && !parent.value.isJsxAttribute()) {
        key = parent.value.key();
      } else {
        key = undefined;
      }
      break;
    }
    default:
      key = undefined;
  }
  let name: Span | null;
  if (key !== undefined) {
    const key2 = key;
    const key3 = key2 !== null ? (key2.kind.kind === KeyKindTag.Ident ? key2 : null) : null;
    name = key3 !== null ? key3.span(file) : null;
  } else {
    const funcName = func.getName();
    name = funcName !== null ? funcName.span() : null;
  }
  return name ?? func.estreeSpan();
}

function report(func: Func, cx: Pinned<Cx<RequireAwait, Pinned<State>>>): void {
  const name = pinned(getFunctionNameWithKind(func));
  if (name.length > 0) name.room[0] = upper(name.room[0]);
  const location = cx.base.file.language.isOxlint ? oxlintReportSpan(func, cx.base.file) : getFunctionHeadLoc(func);
  const gone = pinned(
    cx
      .report(location, MISSING_AWAIT)
      .calledWith(func)
      .unlessClaimed(func)
      .data("name", name)
      .suggestBehaviorChange(REMOVE_ASYNC, [], (fixer: File): Pinned<Fix> | null => {
        const node = nodeWithAsyncKeyword(func);
        const iterator = pinned(tokensIn(fixer, node));
        let asyncToken: TokensToken | null = null;
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          if (next.is("async")) {
            asyncToken = next;
            break;
          }
        }
        if (asyncToken === null) return null;
        const after = tokensAfter(fixer, asyncToken).withComments().next();
        if (after === null) return null;
        const nextToken = tokenAfter(fixer, asyncToken);
        if (nextToken === null) return null;
        // Without the `async`, the next token could continue the previous line.
        const addsSemicolon =
          ((isOpeningParenToken(nextToken) && isStartOfExpressionStatement_AstNodeNode(node)) ||
            (node.kind === NodeKind.Member && canContinueExpressionInClassBody(nextToken))) &&
          needsPrecedingSemicolon_AstNodeNode(node);
        return pinned(fixerReplace(fixer, Span.new(asyncToken.raw.start, after.raw.start), addsSemicolon ? ";" : ""));
      }),
  );
  gone.drop();
}
