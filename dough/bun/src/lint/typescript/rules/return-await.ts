"use on demand";
"use among threads";
import { Ref, isSomeAnd, orderOf } from "../../../../rust/core.ts";
import { type Aim, aim, aimed, oneOf } from "../../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { FnBodyKind, type Func, Modifier } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAncestors, nodeAsFunc, nodeEnclosingFunction, nodeEq } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind, OfAstNodeNode } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerRemove } from "../../fix.ts";
import { optionsStr as lintOptionsOptionsStr } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { tokenAfter } from "../../tokens/index.ts";
import { Awaitable, needsToBeAwaited } from "../../types/utils/needs-to-be-awaited.ts";
import { FixOrSuggest, getAwaitTokenRemovalRange_SpanSpan, getFixOrSuggest } from "../../utils/ts-utils/nodes.ts";
import { isHigherPrecedenceThanAwait } from "../../utils/ts-utils/precedence.ts";
import { isStartOfArrowFunctionBodyNeedingParentheses } from "../../utils/ts-utils/statement-start.ts";
import "../../../model/rustc-hash.ts";
import { EntryKind, HashMap, entryAndModify_AstNodeNodeU32Fn } from "../../../model/std/collections/hash/map.ts";
import { FLAGS_ASYNC, FnKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce consistent awaiting of returned promises. */
export class ReturnAwait implements Value {
  constructor(
    readonly errorHandlingContext: WhetherToAwait,
    readonly ordinaryContext: WhetherToAwait,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("return-await", Kind.Problem)
      .withFixable(Fixable.Code)
      .getHasSuggestions()
      .withPresets(PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs().withStmts([StmtTag.Return]);
  }

  /**
   * `returned` is `node` itself or the expression `node` is a branch of. `affectsErrorHandling` caches the answer
   * for `returned`, which is the same for all of its branches.
   */
  test(
    node: Expr,
    returned: Expr,
    affectsErrorHandling: Ref<boolean | null>,
    cx: Pinned<Cx<ReturnAwait, Pinned<HashMap<Node, u32, typeof OfAstNodeNode>> | null>>,
  ): void {
    const kind = node.kind();
    let isAwait: boolean;
    let child: Expr;
    if (kind.kind === ExprKindTag.Await) {
      const argument = kind.value;
      isAwait = true;
      child = argument;
    } else {
      isAwait = false;
      child = node;
    }
    const certainty = needsToBeAwaited(node, child.ty());
    if (certainty !== Awaitable.Always) {
      if (isAwait && (certainty as Awaitable) === Awaitable.Never) {
        cx.report(node, NON_PROMISE_AWAIT)
          .fix((fixer: File): Pinned<Vec<Pinned<Fix>>> => removeAwait(fixer, node))
          .drop();
      }
      return;
    }
    // It's a thenable.
    if (affectsErrorHandling.value === null) {
      const file = cx.base.file;
      const isOxlint = file.language.isOxlint;
      if (cx.state === null) cx.state = resourcesOf(file);
      const resources = cx.state;
      affectsErrorHandling.value =
        affectsExplicitErrorHandling(returned, isOxlint) || affectsExplicitResourceManagement(returned, resources, isOxlint);
    }
    const affectsErrorHandling2 = affectsErrorHandling.value;
    let shouldAwaitInCurrentContext: WhetherToAwait;
    let fixOrSuggest: FixOrSuggest;
    if (affectsErrorHandling2) {
      shouldAwaitInCurrentContext = this.errorHandlingContext;
      fixOrSuggest = FixOrSuggest.Suggest;
    } else {
      shouldAwaitInCurrentContext = this.ordinaryContext;
      fixOrSuggest = FixOrSuggest.Fix;
    }
    if (shouldAwaitInCurrentContext === WhetherToAwait.Await && !isAwait) {
      // tsgolint also adds the `await` in a class static block, where it's a syntax error.
      const isInClassStaticBlock =
        cx.base.file.language.isOxlint &&
        isSomeAnd(
          nodeEnclosingFunction({ kind: NodeKind.Expr, value: node }),
          enclosingFunction2 => enclosingFunction2.kind() === FnKind.StaticBlock,
        );
      const fixOrSuggest2 = isInClassStaticBlock ? FixOrSuggest.None : fixOrSuggest;
      const gone = pinned(
        getFixOrSuggest(
          pinned(cx.report(node, REQUIRED_PROMISE_AWAIT)),
          fixOrSuggest2,
          REQUIRED_PROMISE_AWAIT_SUGGESTION,
          (fixer: File): Pinned<Vec<Pinned<Fix>>> => insertAwait(fixer, node),
        ),
      );
      gone.drop();
      return;
    }
    if (shouldAwaitInCurrentContext === WhetherToAwait.NoAwait && isAwait) {
      const gone = pinned(
        getFixOrSuggest(
          pinned(cx.report(node, DISALLOWED_PROMISE_AWAIT)),
          fixOrSuggest,
          DISALLOWED_PROMISE_AWAIT_SUGGESTION,
          (fixer: File): Pinned<Vec<Pinned<Fix>>> => removeAwait(fixer, node),
        ),
      );
      gone.drop();
    }
  }

  /** Upstream's `findPossiblyReturnedNodes`. */
  testPossiblyReturnedNodes(returned: Expr, cx: Pinned<Cx<ReturnAwait, Pinned<HashMap<Node, u32, typeof OfAstNodeNode>> | null>>): void {
    let affectsErrorHandling: boolean | null = null as boolean | null;
    const rest = pinned(new Vec<Expr>(96));
    rest.push(returned);
    while (rest.length > 0) {
      const node = rest.pop();
      const node2 = node.withJsdocCast();
      const kind = node2.kind();
      if (kind.kind === ExprKindTag.Cond) {
        const { yes, no } = kind;
        rest.pushAll(yes, no);
      } else {
        const ref = new Ref<boolean | null>(affectsErrorHandling);
        this.test(node2, returned, ref, cx);
        affectsErrorHandling = ref.value;
      }
    }
  }

  static new(options: Lasting<Json[]>): ReturnAwait {
    const optionsStr = lintOptionsOptionsStr(options, 0);
    let errorHandlingContext: WhetherToAwait;
    let ordinaryContext: WhetherToAwait;
    if (optionsStr !== null && optionsStr === "always") {
      errorHandlingContext = WhetherToAwait.Await;
      ordinaryContext = WhetherToAwait.Await;
    } else if (optionsStr !== null && optionsStr === "error-handling-correctness-only") {
      errorHandlingContext = WhetherToAwait.Await;
      ordinaryContext = WhetherToAwait.DontCare;
    } else if (optionsStr !== null && optionsStr === "never") {
      errorHandlingContext = WhetherToAwait.NoAwait;
      ordinaryContext = WhetherToAwait.NoAwait;
    } else {
      errorHandlingContext = WhetherToAwait.Await;
      ordinaryContext = WhetherToAwait.NoAwait;
    }
    return new ReturnAwait(errorHandlingContext, ordinaryContext);
  }

  start(given: File): Pinned<HashMap<Node, u32, typeof OfAstNodeNode>> | null | undefined {
    return null;
  }

  onFunc(func: Func, cx: Pinned<Cx<ReturnAwait, Pinned<HashMap<Node, u32, typeof OfAstNodeNode>> | null>>): void {
    if (func.isAsync()) {
      const body = func.body();
      if (body.kind === FnBodyKind.Expr) {
        const body2 = body.value;
        this.testPossiblyReturnedNodes(body2, cx);
      }
    }
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<ReturnAwait, Pinned<HashMap<Node, u32, typeof OfAstNodeNode>> | null>>): void {
    const kind = statement.kind();
    if (!(kind.kind === StmtKindTag.Return && kind.value !== null)) return;
    const argument = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    const left = pinned(nodeAncestors({ kind: NodeKind.Stmt, value: statement }));
    let found: Func | null = null;
    for (let next = left.next(); next !== null; next = left.next()) {
      const func = nodeAsFunc(next);
      if (func === null) continue;
      if (func.kind() !== FnKind.StaticBlock) {
        found = func;
        break;
      }
    }
    if (found !== null && (found.isAsync() || (isOxlint && hasAsyncModifier(found)))) this.testPossiblyReturnedNodes(argument, cx);
  }
}

const enum WhetherToAwait {
  DontCare,
  Await,
  NoAwait,
}

const DISALLOWED_PROMISE_AWAIT: Message = Message.new(
  "disallowedPromiseAwait",
  "Returning an awaited promise is not allowed in this context.",
);

const DISALLOWED_PROMISE_AWAIT_SUGGESTION: Message = Message.new(
  "disallowedPromiseAwaitSuggestion",
  "Remove `await` before the expression. Use caution as this may impact control flow.",
);

const NON_PROMISE_AWAIT: Message = Message.new("nonPromiseAwait", "Returning an awaited value that is not a promise is not allowed.");

const REQUIRED_PROMISE_AWAIT: Message = Message.new("requiredPromiseAwait", "Returning an awaited promise is required in this context.");

const REQUIRED_PROMISE_AWAIT_SUGGESTION: Message = Message.new(
  "requiredPromiseAwaitSuggestion",
  "Add `await` before the expression. Use caution as this may impact control flow.",
);

/** The end of `statement`'s first `using` declaration. */
function endOfFirstResource(statement: Stmt): u32 | null {
  const kind = statement.kind();
  if (kind.kind !== StmtKindTag.Var) return null;
  const declarations = kind.value;
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const declarator of declarations.each(VarDecl)) {
    const varKind = declarator.varKind();
    if (!(varKind === VarKind.Using || varKind === VarKind.AwaitUsing)) continue;
    const end = declarator.span().end;
    if (top === null || orderOf(end, top) < 0) {
      best = end;
      top = end;
    }
  }
  return best;
}

function resourcesOf(file: File): HashMap<Node, u32, typeof OfAstNodeNode> {
  const resources = pinned(HashMap.default2<Node, u32, typeof OfAstNodeNode>(OfAstNodeNode));
  for (const item of file.stmtsOf(StmtTag.Var)) {
    const statement = Stmt.fromRaw(file, item);
    const end = endOfFirstResource(statement);
    if (end === null) continue;
    const statementOwner = statement.parent();
    const owner = statementOwner.kind === NodeKind.Case ? statementOwner.value.parent() : statementOwner;
    const entry = entryAndModify_AstNodeNodeU32Fn(resources.entry(owner), first => {
      aim<u32>(first, Math.min(end, aimed<u32>(first)));
    });
    let x: Aim<u32>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      x = oneOf<u32>(it.rows.values.room, at);
    } else {
      const it = entry.value;
      const at = it.rows.add(it.hash, it.key, end);
      x = oneOf<u32>(it.rows.values.room, at);
    }
  }
  return resources.moved();
}

/**
 * True if a `using` declaration before `node` is in scope, looking no further than the function. tsgolint doesn't
 * treat a class static block as a function.
 */
function affectsExplicitResourceManagement(
  node: Expr,
  resources: Pinned<HashMap<Node, u32, typeof OfAstNodeNode>>,
  isOxlint: boolean,
): boolean {
  if (resources.rows.keys.length === 0) return false;
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: node }));
  for (;;) {
    const ancestor = iterator.next();
    if (ancestor === null) break;
    let hasScope: boolean;
    if (ancestor.kind === NodeKind.Func) {
      hasScope = true;
    } else if (ancestor.kind === NodeKind.Stmt) {
      const statement = ancestor.value;
      switch (statement.tag()) {
        case StmtTag.Block:
        case StmtTag.Switch:
        case StmtTag.For:
        case StmtTag.ForIn:
        case StmtTag.ForOf:
          hasScope = true;
          break;
        default:
          hasScope = false;
      }
    } else {
      hasScope = false;
    }
    if (hasScope) {
      const resourcesEq = resources.lookUp(ancestor);
      if (resourcesEq !== undefined && resourcesEq < node.span().start) return true;
    }
    if (ancestor.kind === NodeKind.Func) {
      const func = ancestor.value;
      if (!(isOxlint && func.kind() === FnKind.StaticBlock)) return false;
    }
  }
  return false;
}

/**
 * True if `node` is in a `try` statement of its function where an exception affects the control flow: in a `try`
 * block, or in a `catch` block followed by a `finally`.
 */
function affectsExplicitErrorHandling(node: Expr, isOxlint: boolean): boolean {
  let child: Node = { kind: NodeKind.Expr, value: node } as Node;
  const iterator = pinned(nodeAncestors(child));
  for (let ancestor = iterator.next(); ancestor !== null; ancestor = iterator.next()) {
    if (ancestor.kind === NodeKind.Func) {
      const func = ancestor.value;
      if (!(isOxlint && func.kind() === FnKind.StaticBlock)) return false;
    }
    if (ancestor.kind === NodeKind.Stmt) {
      const statement = ancestor.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Try) {
        const block = kind.block;
        const handler = kind.handler;
        const finalizer = kind.finalizer;
        if (
          nodeEq(child, { kind: NodeKind.Stmt, value: block }) ||
          (finalizer !== null && handler !== null && nodeEq({ kind: NodeKind.Stmt, value: handler }, child))
        )
          return true;
      }
    }
    child = ancestor;
  }
  // tsgolint stops at `ast.IsFunctionLike`, which doesn't include a class static block.
  return false;
}

function removeAwait(fixer: File, node: Expr): Vec<Pinned<Fix>> {
  const kind = node.kind();
  if (kind.kind !== ExprKindTag.Await) return new Vec<Pinned<Fix>>();
  const argument = kind.value;
  const start = node.span().start;
  const awaitToken = Span.new(start, (start + ("await".length >>> 0)) >>> 0);
  const awaitRemovalFix = pinned(fixerRemove(fixer, getAwaitTokenRemovalRange_SpanSpan(fixer, awaitToken)));
  const firstToken2 = tokenAfter(fixer, awaitToken);
  const needsParentheses = firstToken2 !== null && isStartOfArrowFunctionBodyNeedingParentheses(node, firstToken2);
  if (needsParentheses)
    return vecOf<Pinned<Fix>>([
      awaitRemovalFix,
      pinned(fixerInsertBefore(fixer, argument, "(")),
      pinned(fixerInsertAfter(fixer, argument, ")")),
    ]);
  return vecOf<Pinned<Fix>>([awaitRemovalFix]);
}

function insertAwait(fixer: File, node: Expr): Vec<Pinned<Fix>> {
  // tsgolint uses typescript-go's precedences, where `f<T>` is a member expression.
  const isInstantiation = node.file.language.isOxlint && node.kind().kind === ExprKindTag.Instantiation;
  if (isInstantiation || isHigherPrecedenceThanAwait(node)) return vecOf<Pinned<Fix>>([pinned(fixerInsertBefore(fixer, node, "await "))]);
  return vecOf<Pinned<Fix>>([pinned(fixerInsertBefore(fixer, node, "await (")), pinned(fixerInsertAfter(fixer, node, ")"))]);
}

/** tsgolint's `hasAsync` is the written modifier. The HIR doesn't keep it on an accessor's function. */
function hasAsyncModifier(func: Func): boolean {
  const kind = func.kind();
  if (!(kind === FnKind.Getter || kind === FnKind.Setter)) return false;
  const owner = func.owner();
  if (owner.kind === NodeKind.Member) {
    const member = owner.value;
    return member.modifiers().some(Modifier, modifier => modifier.flag() === FLAGS_ASYNC);
  }
  if (owner.kind === NodeKind.Expr) {
    const parent = owner.value.parent();
    if (parent.kind === NodeKind.Prop) {
      const prop = parent.value;
      if (prop.modifiers().some(Modifier, modifier => modifier.flag() === FLAGS_ASYNC)) return true;
    }
    return false;
  }
  return false;
}
