"use on demand";
"use among threads";
import { type Bytes, cut } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, isSameList, pinned, reversePart, vecCopied, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, ch, rawEquals, subarray } from "dough";
import { type Func, KeyKindTag } from "../ast/decl.ts";
import { Expr as AstExprExpr, ExprKindTag as ExprExprKindTag, getOpOfExprKind_2, getOpOfExprKind_3 } from "../ast/expr.ts";
import { nodeAsStmt, nodeEq, nodeFile, nodeParent } from "../ast/node.ts";
import { type Pat, PatTag } from "../ast/pat.ts";
import { Case, STMT_TAG_ALL, Stmt, StmtKindTag, StmtTag, getTestOfStmtKind, getTestOfStmtKind_2 } from "../ast/stmt.ts";
import { TypeKindTag } from "../ast/ty.ts";
import { type Node, NodeKind, nodeChildren, nodeForEachChild } from "../ast/walk.ts";
import { CodePath, type Event, EventKind, Segment } from "./index.ts";
import { Matters } from "./matters.ts";
import type { Reach } from "./reach.ts";
import { ChoiceKind, Cx, LoopKind, State, Store } from "./state.ts";
import { NODE_TAGS_CASE, NODE_TAGS_EMPTY, nodeTagsBitor, nodeTagsContains, nodeTagsFromStmtStmtTag } from "../rule.ts";
import type { File } from "../runner.ts";
import { isPropertyDefinition } from "../utils/ast-utils.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import {
  BinOp,
  Chain,
  ExprKindTag as HirExprKindTag,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FnKind,
  MemberKind,
  PropKind,
} from "../../sema/hir.ts";

/** Facts about a node that has been entered. */
type Is = u16;

class Frame implements Value {
  constructor(
    readonly node: Node,
    readonly is: Is,
  ) {}
}

/** ESLint's `CodePathAnalyzer`. */
export class Builder implements Value {
  constructor(
    readonly file: File,
    /** Where the graphs are built. */
    readonly store: Pinned<Store>,
    /** The states of the code paths that have started but not ended. */
    readonly states: Inline<Pinned<Records<State>>>,
    /** States of ended code paths, kept for reuse. */
    readonly spareStates: Inline<Pinned<Records<State>>>,
    /** The nodes that have been entered but not left. */
    readonly ancestors: Inline<Pinned<Vec<Frame>>>,
    /** True if every segment change so far has been emitted to the rules. */
    public isSettled: boolean,
  ) {}

  static new(file: File, store: Pinned<Store>): Builder {
    "use inline";
    return new Builder(
      file,
      store,
      new Records<State>(),
      /* spareStates */ new Records<State>(),
      /* ancestors */ new Vec<Frame>(),
      /* isSettled */ false,
    );
  }

  /** `forwardCurrentToHead` */
  forwardCurrentToHead(this: Pinned<Builder>, cx: Pinned<Cx>): void {
    const last = this.states.length - 1;
    if (this.states.length === 0) return;
    const state = this.states.room[last];
    const head = state.headSegments();
    let isCurrent: boolean;
    if (state.currentSegments.length === 1 && head.length === 1) {
      const current = state.currentSegments.room[0];
      const head2 = head[0];
      isCurrent = current === head2;
    } else {
      const current = state.currentSegments.all();
      isCurrent = isSameList(current, head, (x, y) => x === y);
    }
    if (!isCurrent) Builder.forward(state, cx);
    this.isSettled = true;
  }

  static forward(state: Pinned<State>, cx: Pinned<Cx>): void {
    "use cold";
    const { file, store } = cx;
    const node = cx.eventNode();
    const head = pinned(vecCopied(state.headSegments(), 64));
    const current = pinned(state.currentSegments.moved());
    state.currentSegments.become(head.clone());
    const all = current.all();
    for (let i = 0; i < all.length; i++) {
      const id = all[i];
      if (!(i < head.length && head.room[i] === id)) {
        const segment = Segment.new(file, id);
        cx.emit(
          store.isReachable(id)
            ? { kind: EventKind.SegmentEnd, first: segment, second: node }
            : { kind: EventKind.UnreachableSegmentEnd, first: segment, second: node },
        );
      }
    }
    const headAll = head.all();
    for (let i = 0; i < headAll.length; i++) {
      const id = headAll[i];
      if (!(i < current.length && current.room[i] === id)) {
        store.markUsed(id);
        const segment = Segment.new(file, id);
        cx.emit(
          store.isReachable(id)
            ? { kind: EventKind.SegmentStart, first: segment, second: node }
            : { kind: EventKind.UnreachableSegmentStart, first: segment, second: node },
        );
      }
    }
  }

  startCodePath(this: Pinned<Builder>, cx: Pinned<Cx>): void {
    this.forwardCurrentToHead(cx);
    const store = cx.store;
    const path = store.newCodePath();
    const state2: Pinned<State> | null = this.spareStates.length > 0 ? this.spareStates.pop() : null;
    const state = state2 ?? pinned(State.new());
    state.reset(store, path);
    this.states.push(state);
    this.isSettled = false;
    const node = cx.eventNode();
    cx.emit({ kind: EventKind.CodePathStart, first: CodePath.new(cx.file, path), second: node });
  }

  endCodePath(this: Pinned<Builder>, cx: Pinned<Cx>): void {
    const state: Pinned<State> | null = this.states.length > 0 ? this.states.pop() : null;
    if (state === null) return;
    const store = cx.store;
    const node = cx.eventNode();
    this.isSettled = false;
    state.makeFinal(store);
    // `leaveFromCurrentSegment`
    for (const id of state.currentSegments.drainFrom(0)) {
      const segment = Segment.new(cx.file, id);
      cx.emit(
        store.isReachable(id)
          ? { kind: EventKind.SegmentEnd, first: segment, second: node }
          : { kind: EventKind.UnreachableSegmentEnd, first: segment, second: node },
      );
    }
    cx.emit({ kind: EventKind.CodePathEnd, first: CodePath.new(cx.file, state.path), second: node });
    this.spareStates.push(state);
  }

  /** True if the last node entered started a code path other than the outermost. */
  hasStartedInnerCodePath(this: Pinned<Builder>): boolean {
    return (
      this.states.length > 1 &&
      this.ancestors.length > 0 &&
      (this.ancestors.room[this.ancestors.length - 1].is & (IS_HAS_CODE_PATH | IS_FIELD_INITIALIZER)) !== 0
    );
  }

  isBeforeFirstThrowable(this: Pinned<Builder>): boolean {
    "use inline";
    if (this.states.length > 0) {
      const state = this.states.room[this.states.length - 1];
      if (state.isBeforeFirstThrowable(this.store)) return true;
    }
    return false;
  }

  /**
   * Called when leaving a node that may throw. If it's an ESTree `Identifier` that passes
   * `isIdentifierReference`, the resulting segment changes are emitted with the next node.
   */
  leaveThrowable(this: Pinned<Builder>, cx: Pinned<Cx>): void {
    "use inline";
    this.isSettled = false;
    const last = this.states.length - 1;
    if (this.states.length > 0) {
      const state = this.states.room[last];
      state.makeFirstThrowablePathInTryOrCatchBlock(cx.store);
    }
  }

  /** `preprocess`: updates the state based on which child of `parent` the node `cx.node` is. */
  preprocess(this: Pinned<Builder>, parent: Frame, cx: Pinned<Cx>): void {
    const { store, node } = cx;
    const last = this.states.length - 1;
    if (this.states.length === 0) return;
    const state = this.states.room[last];
    const parentNode = parent.node;
    switch (parentNode.kind) {
      case NodeKind.Expr: {
        const parentExpr = parentNode.value;
        const kind = parentExpr.kind();
        switch (kind.kind) {
          case ExprExprKindTag.Call: {
            const call = kind.value;
            if (call.isOptional()) {
              const args = call.args().first(AstExprExpr);
              if (args !== null && nodeEq(node, { kind: NodeKind.Expr, value: args })) {
                state.makeOptionalRight(store);
                return;
              }
            }
            return;
          }
          case ExprExprKindTag.Index:
            if (kind.chain === Chain.Start) {
              if (nodeEq(node, { kind: NodeKind.Expr, value: kind.index })) {
                state.makeOptionalRight(store);
                return;
              }
              return;
            }
            break;
          case ExprExprKindTag.Binary: {
            const op = kind.op;
            const right = kind.right;
            if (choiceKind(op) !== null && nodeEq(node, { kind: NodeKind.Expr, value: right })) {
              state.makeLogicalRight(store);
              return;
            }
            return;
          }
          case ExprExprKindTag.Assign:
            if (kind.op !== 255) {
              const op = kind.op as BinOp;
              const value = kind.value;
              if (choiceKind(op) !== null && nodeEq(node, { kind: NodeKind.Expr, value })) {
                state.makeLogicalRight(store);
                return;
              }
              return;
            }
            if (kind.op === 255) {
              const value = kind.value;
              if ((parent.is & IS_PATTERN) === IS_PATTERN && nodeEq(node, { kind: NodeKind.Expr, value })) {
                state.pushForkContext();
                state.forkBypassPath(store);
                state.forkPath(store);
                return;
              }
              return;
            }
            break;
          case ExprExprKindTag.Cond: {
            const { yes, no } = kind;
            if (nodeEq(node, { kind: NodeKind.Expr, value: yes })) {
              state.makeIfConsequent(store);
              return;
            }
            if (nodeEq(node, { kind: NodeKind.Expr, value: no })) {
              state.makeIfAlternate(store);
              return;
            }
            return;
          }
        }
        return;
      }
      case NodeKind.Stmt: {
        const parentStmt = parentNode.value;
        const kind = parentStmt.kind();
        let left: Stmt;
        let expr: AstExprExpr;
        let body: Stmt;
        switch (kind.kind) {
          case StmtKindTag.If: {
            const yes = kind.yes;
            const no = kind.no;
            if (nodeEq(node, { kind: NodeKind.Stmt, value: yes })) {
              state.makeIfConsequent(store);
              return;
            }
            if (no !== null && nodeEq(node, { kind: NodeKind.Stmt, value: no })) {
              state.makeIfAlternate(store);
              return;
            }
            return;
          }
          case StmtKindTag.Try: {
            const param = kind.param;
            const handler = kind.handler;
            const finalizer = kind.finalizer;
            const startsCatchClause =
              param !== null
                ? nodeEq(node, { kind: NodeKind.VarDecl, value: param })
                : handler !== null && nodeEq(node, { kind: NodeKind.Stmt, value: handler });
            if (startsCatchClause) {
              state.makeCatchBlock(store);
              if (handler !== null) {
                cx.node = { kind: NodeKind.Stmt, value: handler } as Node;
                this.forwardCurrentToHead(cx);
                cx.node = node;
                return;
              }
              return;
            }
            if (finalizer !== null && nodeEq(node, { kind: NodeKind.Stmt, value: finalizer })) {
              state.makeFinallyBlock(store);
              return;
            }
            return;
          }
          case StmtKindTag.While: {
            const { test, body } = kind;
            if (nodeEq(node, { kind: NodeKind.Expr, value: test })) {
              state.makeWhileTest(store, booleanValueIfSimpleConstant(test));
              return;
            }
            if (nodeEq(node, { kind: NodeKind.Stmt, value: body })) {
              state.makeWhileBody(store);
              return;
            }
            return;
          }
          case StmtKindTag.DoWhile: {
            const { body, test } = kind;
            if (nodeEq(node, { kind: NodeKind.Stmt, value: body })) {
              state.makeDoWhileBody(store);
              return;
            }
            if (nodeEq(node, { kind: NodeKind.Expr, value: test })) {
              state.makeDoWhileTest(store, booleanValueIfSimpleConstant(test));
              return;
            }
            return;
          }
          case StmtKindTag.For: {
            const test = kind.test;
            const update = kind.update;
            const body = kind.body;
            if (test !== null && nodeEq(node, { kind: NodeKind.Expr, value: test })) {
              state.makeForTest(store, booleanValueIfSimpleConstant(test));
              return;
            }
            if (update !== null && nodeEq(node, { kind: NodeKind.Expr, value: update })) {
              state.makeForUpdate(store);
              return;
            }
            if (nodeEq(node, { kind: NodeKind.Stmt, value: body })) {
              state.makeForBody(cx);
              return;
            }
            return;
          }
          case StmtKindTag.ForIn: {
            const { left: left2, expr: expr2, body: body2 } = kind;
            left = left2;
            expr = expr2;
            body = body2;
            break;
          }
          case StmtKindTag.ForOf: {
            const { left: left2, expr: expr2, body: body2 } = kind;
            left = left2;
            expr = expr2;
            body = body2;
            break;
          }
          default:
            return;
        }
        let holds = nodeEq(node, { kind: NodeKind.Stmt, value: left });
        if (!holds) {
          const kind = left.kind();
          holds = kind.kind === StmtKindTag.Expr && nodeEq(node, { kind: NodeKind.Expr, value: kind.value });
        }
        if (holds) {
          state.makeForInOfLeft(store);
          return;
        }
        if (nodeEq(node, { kind: NodeKind.Expr, value: expr })) {
          state.makeForInOfRight(store);
          return;
        }
        if (nodeEq(node, { kind: NodeKind.Stmt, value: body })) {
          state.makeForInOfBody(cx);
          return;
        }
        return;
        break;
      }
      case NodeKind.Case: {
        const case_ = parentNode.value;
        const body = case_.body().first(Stmt);
        if (body !== null && nodeEq(node, { kind: NodeKind.Stmt, value: body })) {
          state.makeSwitchCaseBody(store, false, case_.isDefault());
          return;
        }
        return;
      }
      case NodeKind.Param: {
        const param = parentNode.value;
        const expr = param.default();
        if (expr !== null && nodeEq(node, { kind: NodeKind.Expr, value: expr })) {
          state.pushForkContext();
          state.forkBypassPath(store);
          state.forkPath(store);
          return;
        }
        return;
      }
      case NodeKind.PatElem: {
        const element = parentNode.value;
        const expr = element.default();
        if (expr !== null && nodeEq(node, { kind: NodeKind.Expr, value: expr })) {
          state.pushForkContext();
          state.forkBypassPath(store);
          state.forkPath(store);
          return;
        }
        return;
      }
      case NodeKind.PatProp: {
        const prop = parentNode.value;
        const expr = prop.default();
        if (expr !== null && nodeEq(node, { kind: NodeKind.Expr, value: expr })) {
          state.pushForkContext();
          state.forkBypassPath(store);
          state.forkPath(store);
          return;
        }
        if (nodeEq(node, { kind: NodeKind.Pat, value: prop.value() })) {
          // The `AssignmentPattern` is entered here, after the key.
          cx.node = parent.node;
          this.forwardCurrentToHead(cx);
          cx.node = node;
          return;
        }
        return;
      }
      default:
        return;
    }
  }

  /**
   * `processCodePathToEnter`, without the last step. `is` has the flags derived from the parent.
   * Returns the additional flags.
   */
  enterExpr(this: Pinned<Builder>, e: AstExprExpr, is: Is, parent: Node | null, cx: Pinned<Cx>): Is {
    if ((is & IS_FIELD_INITIALIZER) === IS_FIELD_INITIALIZER) {
      cx.keepsFunctionExpression = true;
      this.startCodePath(cx);
      this.forwardCurrentToHead(cx);
      cx.keepsFunctionExpression = false;
    }
    // Whether it may throw only matters in a `try` statement, and a `try` can't start inside an
    // expression.
    let mayThrow: Is = 0;
    if (this.states.length > 0) {
      const state = this.states.room[this.states.length - 1];
      if (state.isInTry()) mayThrow = IS_HAS_EXIT;
    }
    const tag = e.tag();
    let is2: Is;
    switch (tag) {
      case ExprTag.Fn: {
        const func = e.asFn();
        if (func !== null && hasCodePath(func)) {
          this.startCodePath(cx);
          return IS_HAS_CODE_PATH | IS_HAS_POSTPROCESS;
        }
        return 0;
      }
      case ExprTag.Ident:
      case ExprTag.New:
      case ExprTag.ImportCall:
      case ExprTag.NewTarget:
      case ExprTag.ImportMeta:
      case ExprTag.AsConst:
        return mayThrow;
      case ExprTag.Yield:
        return IS_HAS_EXIT;
      case ExprTag.Dot:
      case ExprTag.Index:
      case ExprTag.Call: {
        const chain = e.chain();
        if (chain === Chain.No && (is & IS_JSX_NAME) !== 0) return IS_CHILD_POSITION_MATTERS;
        if (chain === Chain.No) return mayThrow;
        is2 = IS_IN_CHAIN | IS_HAS_EXIT | IS_CHILD_POSITION_MATTERS;
        break;
      }
      case ExprTag.NonNull:
        if ((is & IS_CONTINUES_CHAIN) === IS_CONTINUES_CHAIN || isNonNullAfterChain(e)) {
          is2 = IS_IN_CHAIN | IS_CHILD_POSITION_MATTERS;
          break;
        }
        return 0;
      case ExprTag.Array:
      case ExprTag.Spread:
      case ExprTag.Object:
        if ((is & IS_PATTERN) === IS_PATTERN) return IS_CHILD_POSITION_MATTERS;
        return 0;
      case ExprTag.Jsx:
        return IS_CHILD_POSITION_MATTERS;
      case ExprTag.Binary:
      case ExprTag.Assign:
      case ExprTag.Cond:
        is2 = 0;
        break;
      default:
        return 0;
    }
    let more: Is = is2;
    if ((more & IS_IN_CHAIN) === IS_IN_CHAIN && (is & IS_CONTINUES_CHAIN) !== IS_CONTINUES_CHAIN) {
      // Enter the `ChainExpression`.
      more |= IS_CHAIN_ROOT | IS_HAS_POSTPROCESS;
      const last = this.states.length - 1;
      if (this.states.length > 0) {
        const state = this.states.room[last];
        state.pushChainContext();
      }
      this.forwardCurrentToHead(cx);
    }
    const last = this.states.length - 1;
    if (this.states.length === 0) return more;
    const state = this.states.room[last];
    const kind = e.kind();
    matched2: {
      let chain: Chain;
      switch (kind.kind) {
        case ExprExprKindTag.Call: {
          const call = kind.value;
          if (call.isOptional()) {
            state.makeOptionalNode();
            if (call.args().isEmpty(AstExprExpr)) more |= IS_HAS_POSTPROCESS;
          }
          break matched2;
        }
        case ExprExprKindTag.Dot:
          chain = kind.chain;
          break;
        case ExprExprKindTag.Index:
          chain = kind.chain;
          break;
        case ExprExprKindTag.Binary: {
          const op = kind.op;
          const opKind = choiceKind(op);
          if (opKind !== null) {
            state.pushChoiceContext(opKind, isForkingByTrueOrFalse(e, parent));
            more |= IS_HAS_EXIT | IS_CHILD_POSITION_MATTERS;
          } else if (op === BinOp.Comma) {
            more |= IS_CHILD_POSITION_MATTERS;
          }
          break matched2;
        }
        case ExprExprKindTag.Assign: {
          const op: BinOp | null = kind.op !== 255 ? (kind.op as BinOp) : null;
          more = more | IS_CHILD_POSITION_MATTERS;
          const kind2 = op !== null ? choiceKind(op) : null;
          if (kind2 !== null) {
            state.pushChoiceContext(kind2, isForkingByTrueOrFalse(e, parent));
            more = more | IS_HAS_EXIT;
          } else if (op === null && (is & IS_PATTERN) !== 0) {
            more = more | IS_HAS_EXIT;
          }
          break matched2;
        }
        case ExprExprKindTag.Cond:
          state.pushChoiceContext(ChoiceKind.Test, false);
          more = more | (IS_HAS_EXIT | IS_CHILD_POSITION_MATTERS);
          break matched2;
        default:
          break matched2;
      }
      if (chain === Chain.Start) state.makeOptionalNode();
    }
    return more;
  }

  /** `processCodePathToEnter`, without the last step. Returns the flags for `stmt`. */
  enterStmt(this: Pinned<Builder>, stmt: Stmt, parent: Node | null, cx: Pinned<Cx>): Is {
    if (stmt.tag() === StmtTag.Fn) {
      const kind = stmt.kind();
      if (kind.kind === StmtKindTag.Fn) {
        const func = kind.value;
        if (!hasCodePath(func)) return 0;
        this.startCodePath(cx);
        return IS_HAS_CODE_PATH | IS_HAS_POSTPROCESS;
      }
    }
    const last = this.states.length - 1;
    if (this.states.length === 0) return 0;
    const state = this.states.room[last];
    const tag = stmt.tag();
    let kind: LoopKind;
    switch (tag) {
      case StmtTag.Break:
      case StmtTag.Continue:
      case StmtTag.Return:
      case StmtTag.Throw:
        return IS_HAS_EXIT;
      case StmtTag.If:
        state.pushChoiceContext(ChoiceKind.Test, false);
        return IS_HAS_EXIT | IS_CHILD_POSITION_MATTERS;
      case StmtTag.While:
        kind = LoopKind.While;
        break;
      case StmtTag.DoWhile:
        kind = LoopKind.DoWhile;
        break;
      case StmtTag.For:
        kind = LoopKind.For;
        break;
      case StmtTag.ForIn:
        kind = LoopKind.ForIn;
        break;
      case StmtTag.ForOf:
        kind = LoopKind.ForOf;
        break;
      case StmtTag.Switch:
      case StmtTag.Try:
      case StmtTag.Labeled: {
        const kind = stmt.kind();
        switch (kind.kind) {
          case StmtKindTag.Switch:
            state.pushSwitchContext(
              kind.cases.some(Case, case2 => !case2.isDefault()),
              labelOf(parent),
            );
            return IS_HAS_EXIT;
          case StmtKindTag.Try: {
            const finalizer = kind.finalizer;
            state.pushTryContext(finalizer !== null);
            return IS_HAS_EXIT | IS_CHILD_POSITION_MATTERS;
          }
          case StmtKindTag.Labeled: {
            const label = kind.label;
            if (!isBreakable(kind.body)) {
              state.pushBreakContext(false, label.atom);
              return IS_HAS_EXIT;
            }
            break;
          }
        }
        return 0;
      }
      default:
        return 0;
    }
    state.pushLoopContext(kind, labelOf(parent));
    return IS_HAS_EXIT | IS_CHILD_POSITION_MATTERS;
  }

  /** `enterNode`, up to where it calls the node's listeners. */
  enter(this: Pinned<Builder>, node: Node, emit: (a: Event) => void): void {
    let positionMatters: boolean = false;
    if (this.ancestors.length > 0) {
      const parent = this.ancestors.room[this.ancestors.length - 1];
      if ((parent.is & IS_CHILD_POSITION_MATTERS) === IS_CHILD_POSITION_MATTERS) positionMatters = true;
    }
    let isInTry: boolean;
    done2: {
      if (this.states.length > 0) {
        const state = this.states.room[this.states.length - 1];
        if (state.isInTry()) {
          isInTry = true;
          break done2;
        }
      }
      isInTry = false;
    }
    if (this.isSettled && !positionMatters && !isInTry && isPlain(node)) {
      const is = 0;
      this.ancestors.push(new Frame(node, is));
      return;
    }
    this.enterSlow(node, emit);
  }

  enterSlow(this: Pinned<Builder>, node: Node, emit: (a: Event) => void): void {
    "use noinline";
    this.isSettled = false;
    const cx = pinned(Cx.new(this.file, this.store, node, emit));
    const parent = this.ancestors.length > 0 ? this.ancestors.room[this.ancestors.length - 1] : null;
    let is: Is = 0;
    if (parent !== null && (parent.is & IS_CHILD_POSITION_MATTERS) !== 0) {
      if (node.kind === NodeKind.Expr) is = flagsFromParent(node.value, parent);
      else if (node.kind === NodeKind.Prop && (parent.is & IS_PATTERN) !== 0) is = IS_PATTERN | IS_CHILD_POSITION_MATTERS;
      if ((is & IS_ABSENT) === IS_ABSENT) {
        this.ancestors.push(new Frame(node, is));
        return;
      }
      this.preprocess(parent, cx);
    }
    const parent2 = parent !== null ? parent.node : null;
    let is2: Is;
    switch (node.kind) {
      case NodeKind.Expr:
        is2 = this.enterExpr(node.value, is, parent2, cx);
        break;
      case NodeKind.Stmt: {
        const stmt = node.value;
        is2 = this.enterStmt(stmt, parent2, cx);
        break;
      }
      case NodeKind.Pat: {
        const pat = node.value;
        done: {
          if (this.states.length > 0) {
            const state = this.states.room[this.states.length - 1];
            if (state.isInTry() && pat.tag() === PatTag.Ident) {
              is2 = IS_HAS_EXIT;
              break done;
            }
          }
          is2 = 0;
        }
        break;
      }
      case NodeKind.File:
        this.startCodePath(cx);
        is2 = IS_HAS_CODE_PATH | IS_HAS_POSTPROCESS;
        break;
      case NodeKind.Func: {
        const func = node.value;
        if (parent2 !== null && parent2.kind === NodeKind.Member && hasCodePath(func)) {
          this.startCodePath(cx);
          is2 = IS_HAS_CODE_PATH | IS_HAS_POSTPROCESS;
        } else {
          is2 = 0;
        }
        break;
      }
      case NodeKind.Member: {
        const member = node.value;
        const kind = member.kind();
        if (kind === MemberKind.StaticBlock) {
          this.startCodePath(cx);
          is2 = IS_HAS_CODE_PATH | IS_HAS_POSTPROCESS;
        } else if (kind === MemberKind.Property && member.init() !== null && isPropertyDefinition(member)) {
          is2 = IS_CHILD_POSITION_MATTERS;
        } else {
          is2 = 0;
        }
        break;
      }
      case NodeKind.Case: {
        const case_ = node.value;
        done: {
          if (parent2 !== null && parent2.kind === NodeKind.Stmt) {
            const parent = parent2.value;
            const kind = parent.kind();
            if (kind.kind === StmtKindTag.Switch && kind.cases.first(Case)?.eq(case_) === true) break done;
          }
          const last = this.states.length - 1;
          if (this.states.length > 0) {
            const state = this.states.room[last];
            state.forkPath(cx.store);
          }
        }
        is2 = IS_HAS_EXIT | IS_CHILD_POSITION_MATTERS;
        break;
      }
      case NodeKind.Param: {
        const param = node.value;
        is2 = withDefault(param.default());
        break;
      }
      case NodeKind.PatElem: {
        const element = node.value;
        is2 = withDefault(element.default());
        break;
      }
      case NodeKind.PatProp: {
        const prop = node.value;
        is2 = withDefault(prop.default());
        break;
      }
      default:
        is2 = 0;
    }
    is |= is2;
    this.ancestors.push(new Frame(node, is));
    this.forwardCurrentToHead(cx);
    if (this.isBeforeFirstThrowable() && startsWithIdentifierReference(node)) this.leaveThrowable(cx);
  }

  /** `isIdentifierReference` for an identifier expression. */
  isIdentifierReference(this: Pinned<Builder>, is: Is): boolean {
    if ((is & IS_JSX_NAME) === IS_JSX_NAME) return false;
    if ((is & IS_PATTERN) !== IS_PATTERN) return true;
    // It isn't one in an `ArrayPattern` or a `RestElement`.
    const all = this.ancestors.all();
    const frames = this.ancestors.all();
    let found: Frame | null = null;
    let count = 0;
    for (let i = frames.length - 1; i >= 0; i--) {
      if (!(count++ >= 1)) continue;
      found = frames[i];
      break;
    }
    const node = found !== null ? found.node : null;
    if (node !== null && node.kind === NodeKind.Expr) {
      const parent = node.value;
      const tag = parent.tag();
      return !(tag === ExprTag.Array || tag === ExprTag.Spread);
    }
    if (node !== null && node.kind === NodeKind.Prop) {
      const parent = node.value;
      return parent.kind() !== PropKind.Spread;
    }
    return true;
  }

  /** `processCodePathToExit`. Returns ESLint's `dontForward`. */
  leaveExpr(this: Pinned<Builder>, e: AstExprExpr, is: Is, cx: Pinned<Cx>): boolean {
    const store = cx.store;
    const last = this.states.length - 1;
    if (this.states.length === 0) return false;
    const state = this.states.room[last];
    switch (e.tag()) {
      case ExprTag.Ident:
        if (state.isBeforeFirstThrowable(store) && this.isIdentifierReference(is)) this.leaveThrowable(cx);
        return true;
      case ExprTag.Dot:
        if ((is & IS_JSX_NAME) === IS_JSX_NAME) return false;
        // The name is an ESTree node, which is entered and left here.
        if ((is & IS_IN_CHAIN) === IS_IN_CHAIN && e.isOptional()) {
          state.makeOptionalRight(store);
          this.forwardCurrentToHead(cx);
        }
        this.leaveThrowable(cx);
        break;
      case ExprTag.Call:
      case ExprTag.ImportCall:
      case ExprTag.Index:
      case ExprTag.New:
      case ExprTag.NewTarget:
      case ExprTag.ImportMeta:
        // ESLint treats the names of a `MetaProperty` as references.
        state.makeFirstThrowablePathInTryOrCatchBlock(store);
        break;
      case ExprTag.Cond:
      case ExprTag.Binary:
        state.popChoiceContext(store);
        break;
      case ExprTag.Assign: {
        const kind = e.kind();
        if (kind.kind === ExprExprKindTag.Assign && kind.op === 255) state.popForkContext(store);
        else state.popChoiceContext(store);
        break;
      }
      case ExprTag.Yield:
        state.makeYield(store);
        break;
      case ExprTag.AsConst:
        // The `const` is a `TSTypeReference`, whose name is an `Identifier`.
        if (state.isBeforeFirstThrowable(store) && !e.isAngleBracketAssertion()) this.leaveThrowable(cx);
        break;
    }
    return false;
  }

  /** `processCodePathToExit`. Returns ESLint's `dontForward`. */
  leaveStmt(this: Pinned<Builder>, stmt: Stmt, cx: Pinned<Cx>): boolean {
    const store = cx.store;
    const kind = stmt.kind();
    if (
      kind.kind === StmtKindTag.Break ||
      kind.kind === StmtKindTag.Continue ||
      kind.kind === StmtKindTag.Return ||
      kind.kind === StmtKindTag.Throw
    )
      this.forwardCurrentToHead(cx);
    const last = this.states.length - 1;
    if (this.states.length === 0) return false;
    const state = this.states.room[last];
    switch (kind.kind) {
      case StmtKindTag.If:
        state.popChoiceContext(store);
        break;
      case StmtKindTag.Switch:
        state.popSwitchContext(cx);
        break;
      case StmtKindTag.Try:
        state.popTryContext(store);
        break;
      case StmtKindTag.Break: {
        const label = kind.value;
        state.makeBreak(store, label !== null ? label.atom : null);
        return true;
      }
      case StmtKindTag.Continue: {
        const label = kind.value;
        state.makeContinue(cx, label !== null ? label.atom : null);
        return true;
      }
      case StmtKindTag.Return:
        state.makeReturn(store);
        return true;
      case StmtKindTag.Throw:
        state.makeThrow(store);
        return true;
      case StmtKindTag.While:
      case StmtKindTag.DoWhile:
      case StmtKindTag.For:
      case StmtKindTag.ForIn:
      case StmtKindTag.ForOf:
        state.popLoopContext(cx);
        break;
      case StmtKindTag.Labeled:
        state.popBreakContextOfLabel(store);
        break;
    }
    return false;
  }

  /** `leaveNode`, up to where it calls the node's listeners. */
  beforeExit(this: Pinned<Builder>, node: Node, emit: (a: Event) => void): void {
    "use inline";
    if (this.ancestors.length === 0) return;
    const is = this.ancestors.room[this.ancestors.length - 1].is;
    if ((is & IS_ABSENT) === IS_ABSENT || (this.isSettled && (is & IS_HAS_EXIT) !== IS_HAS_EXIT)) return;
    this.leaveSlow(node, is, emit);
  }

  leaveSlow(this: Pinned<Builder>, node: Node, is: Is, emit: (a: Event) => void): void {
    "use noinline";
    const cx = pinned(Cx.new(this.file, this.store, node, emit));
    const store = cx.store;
    let dontForward: boolean = (is & IS_HAS_EXIT) !== 0;
    if (dontForward) {
      switch (node.kind) {
        case NodeKind.Expr:
          dontForward = this.leaveExpr(node.value, is, cx);
          break;
        case NodeKind.Stmt: {
          const stmt = node.value;
          dontForward = this.leaveStmt(stmt, cx);
          break;
        }
        case NodeKind.Case: {
          const case_ = node.value;
          const last = this.states.length - 1;
          if (this.states.length > 0) {
            const state = this.states.room[last];
            if (case_.body().isEmpty(Stmt)) state.makeSwitchCaseBody(store, true, case_.isDefault());
            dontForward = state.isReachable(store);
          } else {
            dontForward = false;
          }
          break;
        }
        case NodeKind.Pat: {
          const pat = node.value;
          if (this.isBeforeFirstThrowable() && isBindingAReference(pat)) this.leaveThrowable(cx);
          dontForward = true;
          break;
        }
        case NodeKind.Param:
        case NodeKind.PatElem:
        case NodeKind.PatProp: {
          // Leave the `AssignmentPattern`.
          const last = this.states.length - 1;
          if (this.states.length > 0) {
            const state = this.states.room[last];
            state.popForkContext(store);
          }
          dontForward = false;
          break;
        }
        default:
          dontForward = false;
      }
    }
    if (dontForward) {
      this.isSettled = false;
      return;
    }
    this.forwardCurrentToHead(cx);
  }

  /** `leaveNode`, after it has called the listeners: `postprocess`. */
  afterExit(this: Pinned<Builder>, node: Node, emit: (a: Event) => void): void {
    "use inline";
    const frame = this.ancestors.length > 0 ? this.ancestors.pop() : null;
    if (frame !== null) {
      const is = frame.is;
      if ((is & IS_HAS_POSTPROCESS) === IS_HAS_POSTPROCESS) this.postprocess(node, is, emit);
    }
  }

  postprocess(this: Pinned<Builder>, node: Node, is: Is, emit: (a: Event) => void): void {
    "use noinline";
    this.isSettled = false;
    const cx = pinned(Cx.new(this.file, this.store, node, emit));
    if ((is & IS_HAS_CODE_PATH) === IS_HAS_CODE_PATH) this.endCodePath(cx);
    if ((is & IS_IN_CHAIN) === IS_IN_CHAIN) {
      const last = this.states.length - 1;
      if (this.states.length > 0) {
        const state = this.states.room[last];
        let isCallWithoutArguments: boolean = false;
        if (node.kind === NodeKind.Expr) {
          const kind = node.value.kind();
          if (kind.kind === ExprExprKindTag.Call && kind.value.isOptional() && kind.value.args().isEmpty(AstExprExpr)) {
            isCallWithoutArguments = true;
          }
        }
        // The other case of `makeOptionalRight` is in `preprocess`.
        if (isCallWithoutArguments) state.makeOptionalRight(cx.store);
        // Leave the `ChainExpression`.
        if ((is & IS_CHAIN_ROOT) === IS_CHAIN_ROOT) {
          state.popChainContext(cx.store);
          this.forwardCurrentToHead(cx);
        }
      }
    }
    if ((is & IS_FIELD_INITIALIZER) === IS_FIELD_INITIALIZER) {
      cx.keepsFunctionExpression = true;
      this.endCodePath(cx);
    }
  }
}

function choiceKind(op: BinOp): ChoiceKind | null {
  "use inline";
  switch (op) {
    case BinOp.And:
      return ChoiceKind.And;
    case BinOp.Or:
      return ChoiceKind.Or;
    case BinOp.Nullish:
      return ChoiceKind.Nullish;
    default:
      return null;
  }
}

/** `isForkingByTrueOrFalse` */
function isForkingByTrueOrFalse(e: AstExprExpr, parent: Node | null): boolean {
  if (parent !== null && parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprExprKindTag.Cond) return kind.test.eq2(e);
    if (kind.kind === ExprExprKindTag.Binary || (kind.kind === ExprExprKindTag.Assign && kind.op !== 255)) {
      const op =
        kind.kind === ExprExprKindTag.Binary
          ? getOpOfExprKind_3(kind)
          : kind.kind === ExprExprKindTag.Assign && kind.op !== 255
            ? (getOpOfExprKind_2(kind) as BinOp)
            : unreachable();
      return choiceKind(op) !== null;
    }
    return false;
  }
  if (parent !== null && parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (
      kind.kind === StmtKindTag.If ||
      kind.kind === StmtKindTag.While ||
      kind.kind === StmtKindTag.DoWhile ||
      (kind.kind === StmtKindTag.For && kind.test !== null)
    ) {
      const test =
        kind.kind === StmtKindTag.If
          ? getTestOfStmtKind(kind)
          : kind.kind === StmtKindTag.While
            ? getTestOfStmtKind(kind)
            : kind.kind === StmtKindTag.DoWhile
              ? getTestOfStmtKind(kind)
              : kind.kind === StmtKindTag.For && kind.test !== null
                ? getTestOfStmtKind_2(kind)!
                : unreachable();
      return test.eq2(e);
    }
    return false;
  }
  return false;
}

/** `getBooleanValueIfSimpleConstant` */
export function booleanValueIfSimpleConstant(e: AstExprExpr): boolean | null {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprExprKindTag.True:
    case ExprExprKindTag.Regex:
      return true;
    case ExprExprKindTag.False:
    case ExprExprKindTag.Null:
      return false;
    case ExprExprKindTag.Number: {
      const value = kind.value;
      return value !== 0 && rawEquals(value, value);
    }
    case ExprExprKindTag.String:
      return kind.value.bytes().length !== 0;
    case ExprExprKindTag.BigInt: {
      const digits2 = e.text();
      let digits: Bytes;
      if (
        digits2.length >= 2 &&
        digits2[0] === ch("0") &&
        (digits2[1] === ch("x") ||
          digits2[1] === ch("X") ||
          digits2[1] === ch("o") ||
          digits2[1] === ch("O") ||
          digits2[1] === ch("b") ||
          digits2[1] === ch("B"))
      ) {
        const digits3 = cut(digits2, 2);
        digits = digits3;
      } else {
        digits = digits2;
      }
      return digits.some(x => !(x === 48 || x === 95 || x === 110));
    }
    default:
      return null;
  }
}

/** `getLabel` */
function labelOf(parent: Node | null): SemaAtom | null {
  if (parent !== null && parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === StmtKindTag.Labeled) return kind.label.atom;
    return null;
  }
  return null;
}

/** `breakableTypePattern` */
export function isBreakable(stmt: Stmt): boolean {
  return stmt.isLoop() || stmt.tag() === StmtTag.Switch;
}

/** The sub-expression that `e` continues, if `e` is part of an optional chain. */
function chainOperand(e: AstExprExpr): AstExprExpr | null {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprExprKindTag.Dot:
      return kind.obj;
    case ExprExprKindTag.Index:
      return kind.obj;
    case ExprExprKindTag.Call:
      return kind.value.callee();
    case ExprExprKindTag.NonNull:
      return kind.value;
    default:
      return null;
  }
}

/** True if the `!` of `e` directly follows an optional chain, as in `a?.b!`. */
function isNonNullAfterChain(e: AstExprExpr): boolean {
  let e2 = e;
  for (;;) {
    const kind = e2.kind();
    if (kind.kind !== ExprExprKindTag.NonNull) break;
    const operand = kind.value;
    if (operand.isParenthesized()) return false;
    e2 = operand;
  }
  return e2.chain() !== Chain.No;
}

/** True if ESLint starts a code path for `func`. */
export function hasCodePath(func: Func): boolean {
  return func.hasBody() && func.kind() !== FnKind.StaticBlock;
}

/**
 * True if `node`'s first child in ESTree is an `Identifier` that doesn't exist here and that
 * passes `isIdentifierReference`. Every name passes unless ESLint knows it's something else, so
 * all the names in TypeScript-only syntax pass.
 */
export function startsWithIdentifierReference(node: Node): boolean {
  switch (node.kind) {
    case NodeKind.Prop: {
      const prop = node.value;
      return prop.kind() === PropKind.Shorthand;
    }
    case NodeKind.PatProp:
      return node.value.isShorthand();
    case NodeKind.Type: {
      const kind = node.value.kind();
      switch (kind.kind) {
        case TypeKindTag.Ref:
          return true;
        case TypeKindTag.Import:
          return !kind.name.isEmpty();
        case TypeKindTag.Predicate:
          return !kind.param.is("this");
        default:
          return false;
      }
      break;
    }
    case NodeKind.TypeParam:
      return true;
    case NodeKind.TupleElem: {
      const element = node.value;
      return element.getName() !== null;
    }
    case NodeKind.EnumMember: {
      const member = node.value;
      const key = member.key();
      return key !== null && key.kind.kind === KeyKindTag.Ident;
    }
    case NodeKind.Member: {
      const member = node.value;
      // ESLint knows that the key of a `MethodDefinition` or `PropertyDefinition` isn't a
      // reference.
      const isDefinition = member.parent().kind === NodeKind.Class && (member.flags() & (FLAGS_ACCESSOR | FLAGS_ABSTRACT)) === 0;
      if (isDefinition) return false;
      const key = member.key();
      return key !== null && key.kind.kind === KeyKindTag.Ident;
    }
    case NodeKind.Stmt: {
      const stmt = node.value;
      const kind = stmt.kind();
      if (kind.kind === StmtKindTag.Interface || kind.kind === StmtKindTag.TypeAlias || kind.kind === StmtKindTag.Enum) return true;
      if (kind.kind === StmtKindTag.Fn) {
        const func = kind.value;
        return !func.hasBody() && func.getName() !== null;
      }
      return false;
    }
    case NodeKind.Expr: {
      const e = node.value;
      // The `const` is a `TSTypeReference`.
      return e.tag() === ExprTag.AsConst && e.isAngleBracketAssertion();
    }
    default:
      return false;
  }
}

/** `isIdentifierReference` for a binding identifier. */
export function isBindingAReference(pat: Pat): boolean {
  const parent = pat.parent();
  switch (parent.kind) {
    case NodeKind.PatProp: {
      const prop = parent.value;
      return !prop.isRest();
    }
    case NodeKind.PatElem: {
      const element = parent.value;
      return element.default() !== null;
    }
    case NodeKind.Param: {
      const param = parent.value;
      return !param.isRest();
    }
    default:
      return false;
  }
}

/** The flags `e` gets from being a particular child of `parent`. */
function flagsFromParent(e: AstExprExpr, parent: Frame): Is {
  const node = parent.node;
  switch (node.kind) {
    case NodeKind.Expr: {
      const parentExpr = node.value;
      const kind = parentExpr.kind();
      switch (kind.kind) {
        case ExprExprKindTag.Assign:
          if (kind.target.eq2(e)) return IS_PATTERN;
          break;
        case ExprExprKindTag.Array:
        case ExprExprKindTag.Spread:
          // ESTree has one `SequenceExpression` for `a, b, c`.
          return parent.is & IS_PATTERN;
        case ExprExprKindTag.Binary:
          if (kind.op === BinOp.Comma) {
            if (kind.left.eq2(e)) {
              const kind2 = e.kind();
              if (kind2.kind === ExprExprKindTag.Binary && kind2.op === BinOp.Comma && !e.isParenthesized())
                return IS_ABSENT | IS_CHILD_POSITION_MATTERS;
            }
          }
          break;
        case ExprExprKindTag.Jsx: {
          const jsx = kind.value;
          if (jsx.tag()?.eq2(e) === true || jsx.closeTag()?.eq2(e) === true) return IS_JSX_NAME;
          break;
        }
        case ExprExprKindTag.Dot:
          if ((parent.is & IS_JSX_NAME) === IS_JSX_NAME) return IS_JSX_NAME;
          break;
      }
      if ((parent.is & IS_IN_CHAIN) !== 0 && chainOperand(parentExpr)?.eq2(e) === true && !e.isParenthesized()) return IS_CONTINUES_CHAIN;
      return 0;
    }
    case NodeKind.Prop: {
      const prop = node.value;
      if (prop.value()?.eq2(e) === true) return parent.is & IS_PATTERN;
      break;
    }
    case NodeKind.Stmt: {
      const parent = node.value;
      const kind = parent.kind();
      if (kind.kind === StmtKindTag.ForIn) {
        const kind2 = kind.left.kind();
        if (kind2.kind === StmtKindTag.Expr && kind2.value.eq2(e)) return IS_PATTERN;
      }
      if (kind.kind === StmtKindTag.ForOf) {
        const kind2 = kind.left.kind();
        if (kind2.kind === StmtKindTag.Expr && kind2.value.eq2(e)) return IS_PATTERN;
      }
      return 0;
    }
    case NodeKind.Member: {
      const member = node.value;
      if (member.init()?.eq2(e) === true) return IS_FIELD_INITIALIZER | IS_HAS_POSTPROCESS;
      break;
    }
  }
  return 0;
}

/**
 * True if `node` is irrelevant to the analysis, provided it isn't in a `try` statement and it
 * doesn't matter which child of its parent it is. That's true of most nodes.
 */
function isPlain(node: Node): boolean {
  switch (node.kind) {
    case NodeKind.Expr: {
      const e = node.value;
      const raw = e.tryRaw();
      const exprKind = raw !== null ? raw.kind : null;
      if (
        exprKind !== null &&
        (exprKind.kind === HirExprKindTag.Fn ||
          exprKind.kind === HirExprKindTag.Cond ||
          exprKind.kind === HirExprKindTag.Yield ||
          exprKind.kind === HirExprKindTag.Jsx ||
          exprKind.kind === HirExprKindTag.NonNull)
      )
        return false;
      if (exprKind !== null && exprKind.kind === HirExprKindTag.Binary) {
        const op = exprKind.op;
        return choiceKind(op) === null && op !== BinOp.Comma;
      }
      if (exprKind !== null && exprKind.kind === HirExprKindTag.Assign) {
        const op = exprKind.op !== 255 ? (exprKind.op as BinOp) : null;
        const target = exprKind.target;
        const exprKind2 = target < e.file.hir.exprs.length ? e.file.hir.exprs[target].kind : null;
        const isDestructuring = exprKind2 !== null && (exprKind2.kind === HirExprKindTag.Array || exprKind2.kind === HirExprKindTag.Object);
        return !isDestructuring && (op !== null ? choiceKind(op) : null) === null;
      }
      if (exprKind !== null && (exprKind.kind === HirExprKindTag.Dot || exprKind.kind === HirExprKindTag.Index)) {
        return exprKind.chain === Chain.No;
      }
      if (exprKind !== null && exprKind.kind === HirExprKindTag.Call) {
        const call = exprKind.value;
        return call >= e.file.hir.calls.length || e.file.hir.calls[call].chain === Chain.No;
      }
      return true;
    }
    case NodeKind.Stmt: {
      const stmt = node.value;
      switch (stmt.tag()) {
        case StmtTag.Expr:
        case StmtTag.Var:
        case StmtTag.Block:
        case StmtTag.Class:
        case StmtTag.Empty:
          return true;
        default:
          return false;
      }
      break;
    }
    case NodeKind.Type:
    case NodeKind.TypeParam:
    case NodeKind.TupleElem:
    case NodeKind.Pat:
    case NodeKind.Prop:
    case NodeKind.VarDecl:
    case NodeKind.Class:
      return true;
    default:
      return false;
  }
}

/**
 * The flags for a parameter or a part of a pattern, which is an `AssignmentPattern` in ESTree if
 * it has a default value.
 */
function withDefault(default_: AstExprExpr | null): Is {
  "use inline";
  if (default_ !== null) return IS_HAS_EXIT | IS_CHILD_POSITION_MATTERS;
  return 0;
}

/** Not an ESTree node, and irrelevant to the analysis. */
const IS_ABSENT: Is = 1 << 6;

/**
 * The outermost expression of an optional chain, which ESTree wraps in a
 * `ChainExpression`.
 */
const IS_CHAIN_ROOT: Is = 1 << 3;

/** It matters which of its children a node is. See `flagsFromParent` and `preprocess`. */
const IS_CHILD_POSITION_MATTERS: Is = 1 << 7;

/** Continues the optional chain its parent is part of. */
const IS_CONTINUES_CHAIN: Is = 1 << 2;

/** The value of a `PropertyDefinition`. */
const IS_FIELD_INITIALIZER: Is = 1 << 4;

/** A code path starts with it and ends after it. */
const IS_HAS_CODE_PATH: Is = 1 << 10;

/** Leaving it takes more work than just emitting pending segment changes. */
const IS_HAS_EXIT: Is = 1 << 8;

/** There's work to do after it has been left. */
const IS_HAS_POSTPROCESS: Is = 1 << 9;

/** Part of an optional chain, up to its outermost expression. */
const IS_IN_CHAIN: Is = 1 << 1;

/** All or part of a JSX element's name. */
const IS_JSX_NAME: Is = 1 << 5;

/** An expression that's a pattern in ESTree: all or part of an assignment target. */
const IS_PATTERN: Is = 1 << 0;

/** One step of the walk, for the rules to act on. */
export const enum StepKind {
  /** Call the listeners for entering the node. */
  Enter,
  /** Call the listeners for leaving the node. */
  Exit,
  /** Call the listeners for the event. */
  Event,
}
export type Step =
  | { readonly kind: StepKind.Enter; readonly value: Node }
  | { readonly kind: StepKind.Exit; readonly value: Node }
  | { readonly kind: StepKind.Event; readonly value: Event };

/** What a recorder leaves to the next one */
class Rooms {
  readonly store: Inline<Pinned<Store>> = Store.default();
  readonly states: Inline<Pinned<Records<State>>> = new Records<State>();
  readonly spareStates: Inline<Pinned<Records<State>>> = new Records<State>();
  readonly ancestors: Inline<Pinned<Vec<Frame>>> = new Vec<Frame>();
  readonly steps: Inline<Pinned<Vec<Step>>> = new Vec<Step>();
  readonly todo: Inline<Pinned<Vec<Todo>>> = new Vec<Todo>();
}

let roomsHere: PerThread<Rooms | null> = null;

function takeRooms(): Rooms {
  const rooms = roomsHere ?? new Rooms();
  roomsHere = null;
  return rooms;
}

class Recorder implements Value {
  private constructor(
    readonly builder: Inline<Pinned<Builder>>,
    readonly steps: Pinned<Vec<Step>>,
    readonly enter: Wide,
    readonly exit: Wide,
    private readonly rooms: Rooms,
  ) {}

  static new(file: File, store: Pinned<Store>, enter: Wide, exit: Wide, rooms: Rooms): Recorder {
    rooms.states.length = rooms.ancestors.length = rooms.steps.length = 0;
    const builder = new Builder(file, store, rooms.states.moved(), rooms.spareStates.moved(), rooms.ancestors.moved(), false);
    return new Recorder(builder, rooms.steps, enter, exit, rooms);
  }

  /** `steps` and the store of the rooms aren't read any more. */
  end(this: Pinned<Recorder>): void {
    const { states, spareStates, ancestors } = this.builder;
    while (states.length > 0) spareStates.push(states.pop());
    this.rooms.states.become(states);
    this.rooms.spareStates.become(spareStates);
    this.rooms.ancestors.become(ancestors);
    roomsHere = this.rooms;
  }

  intoSteps(this: Pinned<Recorder>): Steps {
    const steps = this.steps.taken();
    this.end();
    return new Steps(this.builder.file, steps.all(), steps.room, this.steps);
  }

  withEnter(this: Pinned<Recorder>, node: Node, emit: (a: Event) => void): void {
    this.builder.enter(node, emit);
    if (nodeTagsContains(this.enter, node)) this.steps.push({ kind: StepKind.Enter, value: node });
  }

  withExit(this: Pinned<Recorder>, node: Node, emit: (a: Event) => void): void {
    this.builder.beforeExit(node, emit);
    if (nodeTagsContains(this.exit, node)) this.steps.push({ kind: StepKind.Exit, value: node });
    this.builder.afterExit(node, emit);
  }

  /**
   * `ast::walk::walkNode` for each of `nodes`, last one first, skipping whatever doesn't
   * matter.
   *
   * With `isShallow` it doesn't descend into anything that has its own code path.
   */
  walk(this: Pinned<Recorder>, nodes: Pinned<Vec<Node>>, matters: Matters | null, isShallow: boolean): void {
    const steps = this.steps;
    const emit = (event: Event): void => steps.push({ kind: StepKind.Event, value: event });
    const todo = this.rooms.todo;
    for (const item of nodes.all()) todo.push({ kind: TodoKind.Enter, value: item });
    while (todo.length > 0) {
      const next = todo.pop();
      if (next.kind !== TodoKind.Enter) {
        const node = next.value;
        this.withExit(node, emit);
        continue;
      }
      const node = next.value;
      this.withEnter(node, emit);
      // Until something may have thrown in a `try` block, every name matters.
      const isSkipped =
        (matters !== null && matters.canSkip(node) && !this.builder.isBeforeFirstThrowable()) ||
        (isShallow && this.builder.hasStartedInnerCodePath());
      if (isSkipped) {
        this.withExit(node, emit);
        continue;
      }
      todo.push({ kind: TodoKind.Exit, value: node });
      const first = todo.length;
      nodeForEachChild(node, child => {
        todo.push({ kind: TodoKind.Enter, value: child });
      });
      reversePart(todo.room, first, todo.length);
    }
  }
}

const enum TodoKind {
  Enter,
  Exit,
}
type Todo = { readonly kind: TodoKind.Enter; readonly value: Node } | { readonly kind: TodoKind.Exit; readonly value: Node };

/**
 * Walks and analyzes `file`. Returns, in order, the events plus the nodes whose kinds are in
 * `enter` and `exit`, which are the kinds that rules listen for.
 *
 * Like ESLint, it analyzes the whole file before the first listener is called. So a rule sees the
 * finished graph from the first event on, including the segments that follow the current one and
 * those that loop back to it.
 */
export function steps(file: File, enter: Wide, exit: Wide): Steps {
  const statements = file.hir.stmts.length;
  file.lazy.codePaths.takeRoomOfLast();
  file.lazy.codePaths.clear(statements);
  const recorder = pinned(Recorder.new(file, file.lazy.codePaths, enter, exit, takeRooms()));
  recorder.walk(vecOf([{ kind: NodeKind.File, value: file }]), Matters.new(file, nodeTagsBitor(enter, exit)), false);
  file.lazy.codePaths.finish(0);
  return recorder.intoSteps();
}

/**
 * `steps` for only the code path that starts at `root`: the file, a function, a static block or
 * a field initializer.
 *
 * With `isShallow` the contents of nested code paths are skipped.
 *
 * Earlier results stay valid.
 */
export function stepsOf(root: Node, enter: Wide, exit: Wide, isShallow: boolean): Steps {
  const file = nodeFile(root);
  const store = file.lazy.codePaths;
  store.takeRoomOfLast();
  const firstSegment = store.segmentCount();
  const recorder = pinned(Recorder.new(file, store, enter, exit, takeRooms()));
  // Whether a node starts a code path depends on its parent.
  let parentFrame: [Node, u16] | null;
  let first: Node;
  if (root.kind === NodeKind.Func) {
    const func = root.value;
    const owner = func.owner();
    if (owner.kind === NodeKind.Member) {
      parentFrame = [owner, 0];
      first = root;
    } else {
      parentFrame = null;
      first = owner;
    }
  } else if (root.kind === NodeKind.Expr) {
    parentFrame = [nodeParent(root), IS_CHILD_POSITION_MATTERS];
    first = root;
  } else {
    parentFrame = null;
    first = root;
  }
  if (parentFrame !== null) {
    const [node, is] = parentFrame;
    recorder.builder.ancestors.push(new Frame(node, is));
  }
  recorder.walk(vecOf([first]), null, isShallow);
  store.finish(firstSegment);
  return recorder.intoSteps();
}

/**
 * The loop whose next iteration starts at `node`. It's `isLoopingTarget` from ESLint's
 * `no-unreachable-loop`.
 */
function loopWithTarget(node: Node): Stmt | null {
  const node2 = node.kind === NodeKind.Func ? node.value.owner() : node;
  const parent2 = nodeAsStmt(nodeParent(node2));
  if (parent2 === null) return null;
  const kind = parent2.kind();
  let isTarget: boolean;
  matched: {
    let left: Stmt;
    switch (kind.kind) {
      case StmtKindTag.While:
        isTarget = nodeEq(node2, { kind: NodeKind.Expr, value: kind.test });
        break matched;
      case StmtKindTag.DoWhile:
        isTarget = nodeEq(node2, { kind: NodeKind.Stmt, value: kind.body });
        break matched;
      case StmtKindTag.For: {
        const test = kind.test;
        const update = kind.update;
        const body = kind.body;
        const first = update ?? test;
        if (first !== null) isTarget = nodeEq(node2, { kind: NodeKind.Expr, value: first });
        else isTarget = nodeEq(node2, { kind: NodeKind.Stmt, value: body });
        break matched;
      }
      case StmtKindTag.ForIn:
        left = kind.left;
        break;
      case StmtKindTag.ForOf:
        left = kind.left;
        break;
      default:
        isTarget = false;
        break matched;
    }
    isTarget = nodeEq(node2, { kind: NodeKind.Stmt, value: left });
    if (!isTarget) {
      const kind = left.kind();
      isTarget = kind.kind === StmtKindTag.Expr && nodeEq(node2, { kind: NodeKind.Expr, value: kind.value });
    }
  }
  return isTarget ? parent2 : null;
}

/**
 * Analyzes only the code path of `node`, which is a function or the file, skipping nested
 * functions. Returns true if its end is reachable, and fills in `reach` for its statements and
 * cases.
 */
export function analyzerIsEndReachable(node: Node, reach: Pinned<Reach> | null): boolean {
  const rooms = takeRooms();
  const store = rooms.store;
  store.clear(0);
  const file = nodeFile(node);
  let enter: Wide;
  let exit: Wide;
  if (reach !== null) {
    let nodeTags = NODE_TAGS_EMPTY;
    for (const item of STMT_TAG_ALL) nodeTags = nodeTagsBitor(nodeTags, nodeTagsFromStmtStmtTag(item));
    enter = nodeTags;
    exit = NODE_TAGS_CASE;
  } else {
    enter = NODE_TAGS_EMPTY;
    exit = NODE_TAGS_EMPTY;
  }
  const recorder = pinned(Recorder.new(file, store, enter, exit, rooms));
  const discardEvents = (given: Event): void => {};
  const cx = pinned(Cx.new(file, store, node, discardEvents));
  recorder.builder.startCodePath(cx);
  const children = pinned(nodeChildren(node));
  reversePart(children.room, 0, children.length);
  const matters = file.lazy.codePaths.mattersWithoutListeners(file);
  recorder.walk(children, matters, true);
  let isEndReachable: boolean = false;
  if (recorder.builder.states.length > 0) {
    const state = recorder.builder.states.room[recorder.builder.states.length - 1];
    if (state.isReachable(store)) isEndReachable = true;
  }
  if (reach === null) {
    recorder.end();
    return isEndReachable;
  }
  const paths = pinned(vecOf<u32>([0]));
  // The code paths that have started but not ended. `node`'s is the first one in the store.
  // Each loop, paired with the segment it jumps back to for its next iteration.
  const loops = pinned(new Vec<[u32, Stmt]>());
  for (const step of recorder.steps.all()) {
    switch (step.kind) {
      case StepKind.Event: {
        const event = step.value;
        store.follow(event);
        switch (event.kind) {
          case EventKind.CodePathStart: {
            const path = event.first;
            paths.push(path.id);
            break;
          }
          case EventKind.CodePathEnd:
            if (paths.length > 0) paths.pop();
            break;
          case EventKind.SegmentStart: {
            const { first: segment, second: node } = event;
            const loop = loopWithTarget(node);
            if (loop !== null) loops.push([segment.id, loop]);
            break;
          }
          case EventKind.SegmentLoop:
            if (event.third.kind === NodeKind.Stmt) {
              const to = event.second;
              const from = event.third.value;
              // Only from a statement, which excludes the right side of a `for`-`in` or
              // `for`-`of`.
              for (const loop of loops.all()) {
                if (loop[0] !== to.id) continue;
                const it = loop[1];
                if (from.eq(it) || from.tag() === StmtTag.Continue) reach.setRepeating(it);
              }
              break;
            }
            break;
        }
        continue;
      }
      case StepKind.Enter:
        if (step.value.kind === NodeKind.Stmt) {
          const stmt = step.value.value;
          // A function declaration's code path has already started.
          const kind = stmt.kind();
          const isInside = kind.kind === StmtKindTag.Fn && hasCodePath(kind.value);
          const all = paths.all();
          const pathsAll = paths.all();
          let path: u32 | null = null;
          let count = 0;
          for (let i = pathsAll.length - 1; i >= 0; i--) {
            if (!(count++ >= bitOf(isInside))) continue;
            path = pathsAll[i];
            break;
          }
          if (path !== null) reach.setStatement(stmt, store.isCurrentReachable(path));
          continue;
        }
        break;
      case StepKind.Exit:
        if (step.value.kind === NodeKind.Case) {
          const case_ = step.value.value;
          if (paths.length > 0) {
            const path = paths.room[paths.length - 1];
            reach.setCaseEnd(case_, store.isCurrentReachable(path));
          }
          continue;
        }
        break;
    }
  }
  recorder.end();
  return isEndReachable;
}

/** See `steps`. */
export class Steps implements Value {
  constructor(
    readonly file: File,
    public steps: Lasting<Step[]>,
    private room: Lasting<Step[]>,
    /** Gets `room` back after the last step. */
    private readonly lender: Pinned<Vec<Step>>,
  ) {}

  private end(this: Pinned<Steps>): null {
    if (this.lender.length === 0 && this.room.length > this.lender.room.length) this.lender.moveTo(this.room);
    this.room = [];
    return null;
  }

  next(this: Pinned<Steps>): Step | null {
    "use inline";
    const left = this.steps;
    if (left.length === 0) return this.end();
    this.steps = subarray(left, 1);
    const step = left[0];
    if (step.kind === StepKind.Event) {
      const event = step.value;
      this.file.lazy.codePaths.follow(event);
    }
    return step;
  }
}
