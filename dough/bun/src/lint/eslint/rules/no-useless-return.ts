"use on demand";
"use among threads";
import { isSomeAnd, unreachable, wrappingSub } from "../../../../rust/core.ts";
import { Records } from "../../../../rust/records.ts";
import { Pulled, Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { bitOf } from "dough";
import { u32AndReverseU32CmpOrd2 } from "../../../common/answers.ts";
import { OfU32 } from "../../../common/manuals.ts";
import type { Func } from "../../ast/decl.ts";
import { nodeAsFunc, nodeEq, nodeFromAstStmtStmt, nodeSpan, nodeSpannedSpan } from "../../ast/node.ts";
import { Case, Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind, OfAstNodeNode } from "../../ast/walk.ts";
import { StepKind } from "../../code-path/analyzer.ts";
import { type CodePath, EventKind, type Segment, stepsOfCodePath_StmtStmtTags28StmtStmtTags2 } from "../../code-path/index.ts";
import type { Cx } from "../../context.ts";
import type { Fix } from "../../fix.ts";
import { collectSortedByKey4 } from "../../index.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { commentsIn } from "../../tokens/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isFunction, isLoop, isStatementListParent } from "../../utils/ast-utils.ts";
import { FixTracker } from "../../utils/fix-tracker.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow redundant return statements. */
export class NoUselessReturn implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-useless-return", Kind.Suggestion).withFixable(Fixable.Code).reportsOnCodePathEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Return]).finish();
  }

  /** oxlint doesn't analyze code paths. It only looks at the statements after the `return`. */
  static oxlintIsUseless(statement: Stmt, state: Pinned<State>): boolean {
    const atEndMemo = state.oxlintAtTheEnd;
    const isUseless = state.oxlintUseless.find(nodeFromAstStmtStmt(statement), (child, parent) => {
      if (parent.kind === NodeKind.Case) {
        const case_ = parent.value;
        const executesAfter = oxlintExecutesAfter(child, case_);
        if (executesAfter === null) return null;
        if (executesAfter) return false;
        // It stops there, and doesn't even look at what follows the `switch` that the `break` exits.
        return atEndMemo.find(parent, oxlintIsAtTheEnd) === true;
      }
      return oxlintIsAtTheEnd(child, parent);
    });
    return isUseless === true;
  }

  /** Checks the code path that starts with `root`. */
  checkCodePath(root: Node, cx: Pinned<Cx<NoUselessReturn, Pinned<State>>>): void {
    const iterator = pinned(stepsOfCodePath_StmtStmtTags28StmtStmtTags2(root, STATEMENTS, [StmtTag.Block, StmtTag.Try]));
    for (let step = iterator.next(); step !== null; step = iterator.next()) {
      switch (step.kind) {
        case StepKind.Event: {
          const x = step.value;
          switch (x.kind) {
            case EventKind.CodePathStart: {
              const { first: path, second: node } = x;
              this.onCodePathStart(path, nodeEq(node, root), cx);
              continue;
            }
            case EventKind.CodePathEnd:
              this.onCodePathEnd(cx);
              continue;
            case EventKind.SegmentStart: {
              const segment = x.first;
              this.onSegmentStart(segment, cx);
              continue;
            }
            default:
              continue;
          }
          unreachable();
        }
        case StepKind.Enter: {
          const node = step.value;
          this.enterStatement(node, cx);
          break;
        }
        case StepKind.Exit: {
          const node = step.value;
          this.exitStatement(node, cx);
          break;
        }
      }
    }
    const state = cx.state;
    state.segments.clear();
    state.returns.length = 0;
    state.sets.become(ReturnSets.default());
    state.usedUnreachable.clear();
  }

  onCodePathStart(codePath: CodePath, isActive: boolean, cx: Pinned<Cx<NoUselessReturn, Pinned<State>>>): void {
    "use inline";
    cx.state.scopes.push(new ScopeInfo(codePath, isActive, new Vec<Span>()));
  }

  onCodePathEnd(cx: Pinned<Cx<NoUselessReturn, Pinned<State>>>): void {
    const scopeInfo: Pinned<ScopeInfo> | null = cx.state.scopes.length > 0 ? cx.state.scopes.pop() : null;
    if (!(scopeInfo !== null && scopeInfo.isActive)) return;
    cx.state.uselessCount = 0;
    const all = cx.state.returns.taken().all();
    for (const [statement, isUseless] of all) if (isUseless) this.report(statement, cx);
  }

  report(statement: Stmt, cx: Pinned<Cx<NoUselessReturn, Pinned<State>>>): void {
    const gone = pinned(
      cx.report(statement, UNNECESSARY_RETURN).fix((fixer): Pinned<Fix> | null => {
        const isRemovable = isStatementListParent(statement.parent()) && commentsIn(fixer, statement).next() === null;
        // The fix covers the whole function, so that it doesn't conflict with `no-else-return`.
        return isRemovable ? FixTracker.new(fixer).retainEnclosingFunction(statement).remove(statement) : null;
      }),
    );
    gone.drop();
  }

  onSegmentStart(segment: Segment, cx: Pinned<Cx<NoUselessReturn, Pinned<State>>>): void {
    if (cx.state.scopes.length > 0 && cx.state.scopes.room[cx.state.scopes.length - 1].isActive) {
      const uselessReturns = cx.state.getUselessReturns(segment);
      cx.state.segments.insert(segment.id, new SegmentInfo(uselessReturns, false));
    }
  }

  enterStatement(node: Node, cx: Pinned<Cx<NoUselessReturn, Pinned<State>>>): void {
    if (node.kind !== NodeKind.Stmt) return;
    const statement = node.value;
    const innermost = wrappingSub(cx.state.scopes.length, 1);
    const kind = statement.kind();
    let scope: usize;
    matched: {
      switch (kind.kind) {
        case StmtKindTag.Return:
          if (kind.value === null) {
            cx.state.addReturn(statement);
            // These only count for the `export` around them, which is outside the code path of a
            // function.
            return;
          }
          break;
        case StmtKindTag.Block:
          return;
        case StmtKindTag.Fn: {
          if (!statement.isExported()) return;
          const func = kind.value;
          if (func.hasBody()) {
            scope = wrappingSub(innermost, 1);
            break matched;
          }
          break;
        }
        case StmtKindTag.Interface:
        case StmtKindTag.TypeAlias:
        case StmtKindTag.Enum:
        case StmtKindTag.Module:
        case StmtKindTag.ImportEquals:
          if (!statement.isExported()) return;
          break;
      }
      scope = innermost;
    }
    cx.state.markReturnStatementsOnCurrentSegmentsAsUsed(scope);
  }

  exitStatement(node: Node, cx: Pinned<Cx<NoUselessReturn, Pinned<State>>>): void {
    const last = cx.state.scopes.length - 1;
    if (!(node.kind === NodeKind.Stmt && cx.state.scopes.length > 0)) return;
    const statement = node.value;
    const scope = cx.state.scopes.room[last];
    if (!scope.isActive) return;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Try) {
      if (scope.traversedTryBlocks.length > 0) scope.traversedTryBlocks.pop();
      cx.state.sets.age = (cx.state.sets.age + 1) >>> 0;
      return;
    }
    if (kind.kind === StmtKindTag.Block) {
      const parent = statement.parent();
      if (parent.kind === NodeKind.Stmt) {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (kind.kind === StmtKindTag.Try && kind.block.eq(statement)) scope.traversedTryBlocks.push(statement.span());
      }
    }
  }

  static new(given: Lasting<Json[]>): NoUselessReturn {
    return new NoUselessReturn();
  }

  start(file: File): Pinned<State> | null {
    "use inline";
    return file.hasStmts([StmtTag.Return]) ? State.default() : null;
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoUselessReturn, Pinned<State>>>): void {
    const statementReturn = statement.asReturn();
    if (!(statementReturn !== undefined && statementReturn === null)) return;
    if (cx.base.file.language.isOxlint) {
      if (NoUselessReturn.oxlintIsUseless(statement, cx.state)) this.report(statement, cx);
      return;
    }
    const usefulness = cx.state.usefulnessMemo.find(nodeFromAstStmtStmt(statement), usefulnessFromParent);
    if (usefulness !== null && usefulness === Usefulness.Useful) return;
    const function_ = cx.state.functions.find(nodeFromAstStmtStmt(statement), (given, parent) => nodeAsFunc(parent));
    const root: Node = function_ !== null ? { kind: NodeKind.Func, value: function_ } : { kind: NodeKind.File, value: cx.base.file };
    if (usefulness !== null && usefulness === Usefulness.Useless) {
      cx.state.returnsAtEnd.push([root, statement]);
      return;
    }
    cx.state.roots.insert(root);
  }

  finish(cx: Pinned<Cx<NoUselessReturn, Pinned<State>>>): void {
    const self = this;
    // A function where every `return` is already decided isn't analyzed.
    const all = cx.state.returnsAtEnd.taken().all();
    for (const [root, statement] of all) {
      if (!cx.state.roots.has(root) && statement.isReachable()) self.report(statement, cx);
    }
    const asEntered = (it: Node): [u32, u32] => [nodeSpannedSpan(it).start, nodeSpannedSpan(it).end];
    const next = pinned(HashSet.default2<Node, typeof OfAstNodeNode>(OfAstNodeNode));
    cx.state.roots.swapWith(next);
    for (const root of collectSortedByKey4(next, asEntered, u32AndReverseU32CmpOrd2).all()) self.checkCodePath(root, cx);
  }
}

const UNNECESSARY_RETURN: Message = Message.new("unnecessaryReturn", "Unnecessary return statement.");

class SegmentInfo implements Value {
  constructor(
    /** ESLint's `uselessReturns`: the index of a set in `ReturnSets`. */
    readonly uselessReturns: u32,
    readonly isReturned: boolean,
  ) {}

  withUselessReturns(value: u32): SegmentInfo {
    "use inline";
    return new SegmentInfo(value, this.isReturned);
  }

  withIsReturned(value: boolean): SegmentInfo {
    "use inline";
    return new SegmentInfo(this.uselessReturns, value);
  }
}

const enum ReturnSetKind {
  /** The `return` statement with this number. */
  One,
  /** The union of two sets. */
  Union,
}
type ReturnSet =
  | { readonly kind: ReturnSetKind.One; readonly value: u32 }
  | { readonly kind: ReturnSetKind.Union; readonly first: u32; readonly second: u32 };

/** The cached result of `ReturnSets.markAsUsed` for a set. */
const enum FilteredKind {
  No,
  /** Everything in it has been marked as used. */
  Used,
  /** The set that remained when the rest was marked as used, and the `age` at that time. */
  Remaining,
}
type Filtered =
  | { readonly kind: FilteredKind.No }
  | { readonly kind: FilteredKind.Used }
  | { readonly kind: FilteredKind.Remaining; readonly first: u32; readonly second: u32 };

const NO_USELESS_RETURN_EMPTY: u32 = 0;

/**
 * Sets of `return` statements. A segment starts with the union of its predecessors' sets, so a set is built from other
 * sets without copying. Marking a set's contents as used visits it once, however many sets it's part of.
 */
class ReturnSets implements Value {
  constructor(
    /** Index 0 is a placeholder for the empty set. */
    readonly sets: Inline<Pinned<Vec<[ReturnSet, Filtered]>>>,
    /**
     * Incremented whenever `markAsUsed` could leave less in a set than it did before, which invalidates the cached
     * `Filtered.Remaining` results.
     */
    public age: u32,
  ) {}

  moved(): ReturnSets {
    return new ReturnSets(this.sets.moved(), this.age);
  }

  become(this: Pinned<ReturnSets>, other: ReturnSets): void {
    this.sets.become(other.sets);
    this.age = other.age;
  }

  static default(): ReturnSets {
    return new ReturnSets(new Vec<[ReturnSet, Filtered]>(), 0);
  }

  add(this: Pinned<ReturnSets>, set: ReturnSet): u32 {
    if (this.sets.length === 0) {
      this.sets.push([
        { kind: ReturnSetKind.Union, first: NO_USELESS_RETURN_EMPTY, second: NO_USELESS_RETURN_EMPTY },
        { kind: FilteredKind.Used },
      ]);
    }
    this.sets.push([set, { kind: FilteredKind.No }]);
    return (this.sets.length - 1) >>> 0;
  }

  union(this: Pinned<ReturnSets>, a: u32, b: u32): u32 {
    if (a === NO_USELESS_RETURN_EMPTY || b === NO_USELESS_RETURN_EMPTY) {
      return a === NO_USELESS_RETURN_EMPTY ? b : b === NO_USELESS_RETURN_EMPTY ? a : unreachable();
    }
    if (a === b) return a;
    return this.add({ kind: ReturnSetKind.Union, first: a, second: b });
  }

  /** Returns what remains of `set`, if that's cached for the current age. */
  remainingOf(this: Pinned<ReturnSets>, set: u32): u32 | null {
    if (set >= this.sets.length) return null;
    const x = this.sets.room[set][1];
    if (x.kind === FilteredKind.Used) return NO_USELESS_RETURN_EMPTY;
    if (x.kind === FilteredKind.Remaining) {
      const { first: remaining, second: age } = x;
      if (age === this.age) return remaining;
    }
    return null;
  }

  /**
   * Calls `uses` with the number of each `return` statement in `set` that it hasn't been called with yet. Returns
   * the set of those for which it returned `false`.
   */
  markAsUsed(this: Pinned<ReturnSets>, set: u32, uses: (a: u32) => boolean): u32 {
    const pending = pinned(vecOf<u32>([set]));
    while (pending.length > 0) {
      const at = pending.room[pending.length - 1];
      if (!(at < this.sets.length && this.remainingOf(at) === null)) {
        if (pending.length > 0) pending.pop();
        continue;
      }
      const kind = this.sets.room[at][0];
      let remaining: u32;
      switch (kind.kind) {
        case ReturnSetKind.One: {
          const number = kind.value;
          if (uses(number)) {
            remaining = NO_USELESS_RETURN_EMPTY;
            break;
          }
          remaining = at;
          break;
        }
        case ReturnSetKind.Union: {
          const { first: a, second: b } = kind;
          const remainingOfA = this.remainingOf(a);
          const remainingOfB = this.remainingOf(b);
          if (remainingOfA !== null && remainingOfB !== null && remainingOfA === a && remainingOfB === b) {
            remaining = at;
          } else if (remainingOfA !== null && remainingOfB !== null) {
            remaining = this.union(remainingOfA, remainingOfB);
          } else {
            if (remainingOfA === null) pending.push(a);
            if (remainingOfB === null) pending.push(b);
            continue;
          }
          break;
        }
      }
      const filtered: Filtered =
        remaining === NO_USELESS_RETURN_EMPTY
          ? { kind: FilteredKind.Used }
          : { kind: FilteredKind.Remaining, first: remaining, second: this.age };
      for (const it of [at, remaining] as const) if (it < this.sets.length) this.sets.room[it] = [this.sets.room[it][0], filtered];
      if (pending.length > 0) pending.pop();
    }
    return this.remainingOf(set) ?? NO_USELESS_RETURN_EMPTY;
  }
}

class ScopeInfo implements Value {
  constructor(
    public codePath: CodePath,
    /** True for the code path being checked. Nothing is recorded for the others. */
    public isActive: boolean,
    /** The `block` of each `try` statement that encloses the current node, once the traversal has exited the block. */
    readonly traversedTryBlocks: Inline<Pinned<Vec<Span>>>,
  ) {}

  moved(): ScopeInfo {
    return new ScopeInfo(this.codePath, this.isActive, this.traversedTryBlocks.moved());
  }

  become(this: Pinned<ScopeInfo>, other: ScopeInfo): void {
    this.codePath = other.codePath;
    this.isActive = other.isActive;
    this.traversedTryBlocks.become(other.traversedTryBlocks);
  }
}

export class State implements Value {
  constructor(
    /** The root nodes of the code paths to analyze. */
    readonly roots: Inline<Pinned<HashSet<Node, typeof OfAstNodeNode>>>,
    /** Memo for `usefulnessFromParent`. */
    readonly usefulnessMemo: Inline<Pinned<AncestorMemo<Usefulness>>>,
    /** The `return` statements at the end of their function, each with the function. */
    readonly returnsAtEnd: Inline<Pinned<Vec<[Node, Stmt]>>>,
    /** The function enclosing a `return` statement. */
    readonly functions: Inline<Pinned<AncestorMemo<Func>>>,
    /** True if a `return` statement is in a loop or in a `finally` block. */
    readonly inLoopOrFinally: Inline<Pinned<AncestorMemo<boolean>>>,
    /** One for each code path enclosing the current node, innermost last. */
    readonly scopes: Inline<Pinned<Records<ScopeInfo>>>,
    readonly segments: Inline<Pinned<HashMap<u32, SegmentInfo, typeof OfU32>>>,
    /**
     * ESLint's `scopeInfo.uselessReturns` for the code path being checked. Removed entries stay in the list, with
     * `false`.
     */
    readonly returns: Inline<Pinned<Vec<[Stmt, boolean]>>>,
    /** How many of `returns` are still `true`. */
    public uselessCount: usize,
    readonly sets: Inline<Pinned<ReturnSets>>,
    /**
     * The unreachable segments whose predecessors have all been marked as used, each with the age of the sets at that
     * time.
     */
    readonly usedUnreachable: Inline<Pinned<HashMap<u32, u32, typeof OfU32>>>,
    /** Only under an oxlint config: true if a `return` statement is reported. */
    readonly oxlintUseless: Inline<Pinned<AncestorMemo<boolean>>>,
    /** Memo for `oxlintIsAtTheEnd`. */
    readonly oxlintAtTheEnd: Inline<Pinned<AncestorMemo<boolean>>>,
  ) {}

  moved(): State {
    return new State(
      this.roots.moved(),
      this.usefulnessMemo.moved(),
      this.returnsAtEnd.moved(),
      this.functions.moved(),
      this.inLoopOrFinally.moved(),
      this.scopes.moved(),
      this.segments.moved(),
      this.returns.moved(),
      this.uselessCount,
      this.sets.moved(),
      this.usedUnreachable.moved(),
      this.oxlintUseless.moved(),
      this.oxlintAtTheEnd.moved(),
    );
  }

  static default(): State {
    return new State(
      /* roots */ HashSet.default2(OfAstNodeNode),
      /* usefulnessMemo */ AncestorMemo.default(),
      /* returnsAtEnd */ new Vec<[Node, Stmt]>(),
      /* functions */ AncestorMemo.default(),
      /* inLoopOrFinally */ AncestorMemo.default(),
      /* scopes */ new Records<ScopeInfo>(),
      /* segments */ HashMap.default2(OfU32),
      /* returns */ new Vec<[Stmt, boolean]>(),
      /* uselessCount */ 0,
      ReturnSets.default(),
      /* usedUnreachable */ HashMap.default2(OfU32),
      /* oxlintUseless */ AncestorMemo.default(),
      /* oxlintAtTheEnd */ AncestorMemo.default(),
    );
  }

  /**
   * ESLint's `getUselessReturns`, for `segment`'s predecessors. An unreachable predecessor that follows a `return`
   * is replaced by its own predecessors, as if the `return` weren't there.
   */
  getUselessReturns(this: Pinned<State>, segment: Segment): u32 {
    let uselessReturns: u32 = NO_USELESS_RETURN_EMPTY;
    const traversed = pinned(HashSet.default2<u32, typeof OfU32>(OfU32));
    const pending = pinned(segment.allPrevSegments());
    while (pending.length > 0) {
      const prev = pending.pop();
      if (prev.isReachable()) {
        const finish = this.segments.lookUp(prev.id);
        const prevReturns = finish !== undefined ? finish.uselessReturns : NO_USELESS_RETURN_EMPTY;
        uselessReturns = this.sets.union(uselessReturns, prevReturns);
      } else if (traversed.insert(prev.id)) {
        const before = pinned(prev.allPrevSegments());
        for (const item of before.all()) {
          if (!isReturned(this.segments, item)) continue;
          pending.push(item);
        }
      }
    }
    return uselessReturns;
  }

  /**
   * ESLint's `markReturnStatementsOnCurrentSegmentsAsUsed`, for the code path at `index` of
   * `scopes`.
   */
  markReturnStatementsOnCurrentSegmentsAsUsed(this: Pinned<State>, index: usize): void {
    if (index >= this.scopes.length) return;
    const scope = this.scopes.room[index];
    if (!scope.isActive || this.uselessCount === 0) return;
    const pending = pinned(scope.codePath.currentSegments());
    while (pending.length > 0) {
      const segment = pending.pop();
      if (!segment.isReachable()) {
        // Segments that ended before it never gain anything, so once per age is enough.
        if (this.usedUnreachable.insert(segment.id, this.sets.age) !== this.sets.age) {
          const before = pinned(segment.allPrevSegments());
          for (const item of before.all()) {
            if (!isReturned(this.segments, item)) continue;
            pending.push(item);
          }
        }
        continue;
      }
      const i = this.segments.find(segment.id);
      if (i === null) continue;
      const next = this.sets.markAsUsed(this.segments.rows.values.room[i].uselessReturns, number => {
        if (number >= this.returns.length) return true;
        const span = this.returns.room[number][0].span();
        if (scope.traversedTryBlocks.all().some(x => x.contains(span))) return false;
        const old = this.returns.room[number][1];
        this.returns.room[number] = [this.returns.room[number][0], false];
        this.uselessCount -= bitOf(old);
        return true;
      });
      this.segments.rows.values.room[i] = this.segments.rows.values.room[i].withUselessReturns(next);
    }
  }

  /** Records a `return` without a value. */
  addReturn(this: Pinned<State>, statement: Stmt): void {
    if (this.scopes.length === 0) return;
    const scope = this.scopes.room[this.scopes.length - 1];
    if (
      !scope.isActive ||
      !scope.codePath.isCurrentReachable() ||
      this.inLoopOrFinally.find(nodeFromAstStmtStmt(statement), isInLoopOrFinally) === true
    )
      return;
    const set = this.sets.add({ kind: ReturnSetKind.One, value: this.returns.length });
    for (const segment of scope.codePath.currentSegments().all()) {
      const i = this.segments.find(segment.id);
      if (i !== null) {
        const next = this.sets.union(this.segments.rows.values.room[i].uselessReturns, set);
        this.segments.rows.values.room[i] = this.segments.rows.values.room[i].withUselessReturns(next);
        this.segments.rows.values.room[i] = this.segments.rows.values.room[i].withIsReturned(true);
      }
    }
    this.returns.push([statement, true]);
    this.uselessCount++;
  }
}

/** ESLint's `isReturned`: `segment` ends with a `return`, or it's unreachable. */
function isReturned(segments: Pinned<HashMap<u32, SegmentInfo, typeof OfU32>>, segment: Segment): boolean {
  const finish = segments.find(segment.id);
  return finish === null || segments.rows.values.room[finish].isReturned;
}

/** One step of ESLint's `isInLoop` and `isInFinally`: the answer if `parent`, the parent of `child`, decides it. */
function isInLoopOrFinally(child: Node, parent: Node): boolean | null {
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === StmtKindTag.Try && kind.finalizer !== null && nodeEq({ kind: NodeKind.Stmt, value: kind.finalizer }, child))
      return true;
  }
  if (isFunction(parent)) return false;
  return isLoop(parent) || null;
}

/** The kinds of statements that the rule listens for. */
const STATEMENTS: Lasting<StmtTag[]> = [
  StmtTag.Return,
  StmtTag.Class,
  StmtTag.Continue,
  StmtTag.Debugger,
  StmtTag.DoWhile,
  StmtTag.Empty,
  StmtTag.Expr,
  StmtTag.ForIn,
  StmtTag.ForOf,
  StmtTag.For,
  StmtTag.If,
  StmtTag.Import,
  StmtTag.Labeled,
  StmtTag.Switch,
  StmtTag.Throw,
  StmtTag.Try,
  StmtTag.Var,
  StmtTag.While,
  StmtTag.Block,
  StmtTag.ExportNamed,
  StmtTag.ExportDefault,
  StmtTag.ExportStar,
  StmtTag.Fn,
  StmtTag.Interface,
  StmtTag.TypeAlias,
  StmtTag.Enum,
  StmtTag.Module,
  StmtTag.ImportEquals,
];

/** The verdict on a `return` without a value, as far as the statements alone can prove one. */
const enum Usefulness {
  /** It isn't reported: it's in a loop, or removing it would let another statement run. */
  Useful,
  /** The function ends right after it, so it's reported if it's reachable. */
  Useless,
  Undecided,
}

/**
 * Without the `return`, execution would continue with the statement after it, or after the `if` statements and blocks
 * that it ends. This is one step of that search: `current` is the `return` statement or one of those enclosing
 * statements, and `parent` is its parent.
 */
function usefulnessFromParent(current: Node, parent: Node): Usefulness | null {
  const list =
    parent.kind === NodeKind.Func ? parent.value.bodyStatements() : parent.kind === NodeKind.Stmt ? parent.value.asBlock() : null;
  const next = list !== null ? list.after(nodeSpan(current).start, Stmt) : null;
  if (next !== null) {
    const tag = next.tag();
    let holds: boolean;
    switch (tag) {
      case StmtTag.Expr:
      case StmtTag.Var:
      case StmtTag.If:
      case StmtTag.Throw:
      case StmtTag.Switch:
      case StmtTag.Try:
      case StmtTag.For:
      case StmtTag.ForIn:
      case StmtTag.ForOf:
      case StmtTag.While:
      case StmtTag.DoWhile:
        holds = true;
        break;
      default:
        holds = false;
    }
    let isExecuted = holds;
    if (!isExecuted) {
      const nextReturn = next.asReturn();
      isExecuted = nextReturn !== undefined && nextReturn !== null;
    }
    return isExecuted ? Usefulness.Useful : Usefulness.Undecided;
  }
  // A `return` in a static block is an error.
  if (parent.kind === NodeKind.Func) {
    const func = parent.value;
    if (list !== null && func.kind() !== FnKind.StaticBlock) return Usefulness.Useless;
  }
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    switch (parent2.tag()) {
      case StmtTag.While:
      case StmtTag.DoWhile:
      case StmtTag.For:
      case StmtTag.ForIn:
      case StmtTag.ForOf:
        return Usefulness.Useful;
      case StmtTag.If:
        return null;
      case StmtTag.Block:
        if (parent2.asBlock() !== null) return null;
        break;
    }
    return Usefulness.Undecided;
  }
  return Usefulness.Undecided;
}

/**
 * One step of oxlint's check that the function ends after `child`, whose parent is `parent`: it has to be the last
 * statement of everything that encloses it, except a `case`. Reachability isn't checked.
 */
function oxlintIsAtTheEnd(child: Node, parent: Node): boolean | null {
  switch (parent.kind) {
    case NodeKind.Func: {
      const func = parent.value;
      // A `return` in a static block is an error.
      if (func.kind() === FnKind.StaticBlock) return false;
      const bodyStatements = func.bodyStatements();
      return bodyStatements !== null && isSomeAnd(bodyStatements.last(Stmt), stmt => nodeEq({ kind: NodeKind.Stmt, value: stmt }, child));
    }
    case NodeKind.Case:
      return null;
    case NodeKind.Stmt: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === StmtKindTag.Block) {
        const stmt = kind.value.last(Stmt);
        if (!(stmt !== null && nodeEq({ kind: NodeKind.Stmt, value: stmt }, child))) return false;
      }
      if (kind.kind === StmtKindTag.Try && kind.finalizer !== null) {
        if (nodeEq({ kind: NodeKind.Stmt, value: kind.finalizer }, child)) return false;
      }
      return !parent2.isLoop() && null;
    }
    default:
      return false;
  }
}

/**
 * Returns `Some(true)` if, according to oxlint, running into `statements` executes one of them, and `Some(false)` if a
 * `break`, a `continue` or a `return` without a value comes first.
 */
function oxlintExecutes(statements: Pulled<Stmt>): boolean | null {
  if (!isSafeToRecurse(init())) return true;
  while (!!statements.has()) {
    const statement = statements.take();
    const kind = statement.kind();
    let verdict: boolean | null;
    switch (kind.kind) {
      case StmtKindTag.Break:
      case StmtKindTag.Continue:
        verdict = false;
        break;
      case StmtKindTag.Return:
        if (kind.value === null) {
          verdict = false;
          break;
        }
        verdict = true;
        break;
      case StmtKindTag.Block: {
        const room = pinned(kind.value.iter());
        verdict = oxlintExecutes(
          new Pulled<Stmt>(
            [],
            (function* (): Generator<Stmt> {
              for (let next = room.next(Stmt); next !== null; next = room.next(Stmt)) yield next;
            })(),
          ),
        );
        break;
      }
      case StmtKindTag.Empty:
      case StmtKindTag.Fn:
      case StmtKindTag.Class:
      case StmtKindTag.Interface:
      case StmtKindTag.TypeAlias:
      case StmtKindTag.Enum:
      case StmtKindTag.Module:
        verdict = null;
        break;
      default:
        verdict = true;
    }
    if (verdict !== null) return verdict;
  }
  return null;
}

/** `oxlintExecutes` for the statements after `child` in `case` and in the cases after it. */
function oxlintExecutesAfter(child: Node, case_: Case): boolean | null {
  const parent = case_.parent();
  if (parent.kind !== NodeKind.Stmt) return null;
  const switch_ = parent.value;
  const kind = switch_.kind();
  if (kind.kind !== StmtKindTag.Switch) return null;
  const cases = kind.cases;
  const body = case_.body();
  const rest = pinned(new Successors<Stmt>(body.after(nodeSpan(child).start, Stmt), it => body.after(it.spannedSpan().start, Stmt)));
  const later = pinned(new Successors<Case>(cases.after(case_.span().start, Case), it => cases.after(it.spannedSpan().start, Case)));
  return oxlintExecutes(
    new Pulled<Stmt>(
      [],
      (function* (): Generator<Stmt> {
        for (let next = rest.iteratorNext(); next !== null; next = rest.iteratorNext()) yield next;
        for (let next = later.iteratorNext(); next !== null; next = later.iteratorNext()) {
          for (const stmt of next.body().each(Stmt)) yield stmt;
        }
      })(),
    ),
  );
}
