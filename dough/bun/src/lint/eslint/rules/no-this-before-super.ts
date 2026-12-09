"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { holdsFor, orderOf, unreachable } from "../../../../rust/core.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, partitionPoint, pinned, sortPart, vecOf } from "../../../../rust/vec.ts";
import { bitOf, letters, subarray, swap } from "dough";
import { contains } from "../../../bun-core/string/immutable.ts";
import { OfU32 } from "../../../common/manuals.ts";
import { type Class, type Func, Member, Param, TypeParam } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag, OfExprExpr } from "../../ast/expr.ts";
import { type List, slice } from "../../ast/index.ts";
import {
  nodeAsExpr,
  nodeFromAstStmtStmt,
  nodeFromDeclParam,
  nodeFromDeclTypeParam,
  nodeFromExprExpr,
  nodeFromTyTypeNode,
} from "../../ast/node.ts";
import { Case, Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind, nodeForEachChild } from "../../ast/walk.ts";
import { StepKind } from "../../code-path/analyzer.ts";
import { type CodePath, EventKind, type Segment } from "../../code-path/index.ts";
import type { Cx } from "../../context.ts";
import { firstSuperStatement } from "./constructor-super.ts";
import { plain } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, nodeTagsFromFnsN_HirExprTag22 } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { isCallee, isNullOrUndefined } from "../../utils/ast-utils.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `this`/`super` before calling `super()` in constructors. */
export class NoThisBeforeSuper implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-this-before-super", Kind.Problem).recommended().reportsOnCodePathEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().classes();
  }

  static hasSwitchWithEarlyDefault(constructor_: Func, cx: Pinned<Cx<NoThisBeforeSuper, Pinned<State>>>): boolean {
    const file = cx.base.file;
    if (!file.hasStmts([StmtTag.Switch])) return false;
    if (cx.state.switchesWithEarlyDefault === null) cx.state.switchesWithEarlyDefault = switchesWithEarlyDefault(file);
    const starts = cx.state.switchesWithEarlyDefault;
    const span = constructor_.span();
    const at = partitionPoint(starts.room, 0, starts.length, given => given < span.start);
    return at < starts.length && starts.room[at] < span.end;
  }

  checkConstructor(constructor_: Func, cx: Pinned<Cx<NoThisBeforeSuper, Pinned<State>>>): void {
    cx.state.constructor_ = constructor_;
    const iterator = pinned(
      constructor_.codePathSteps<[ExprTag, ExprTag]>([ExprTag.This, ExprTag.Super], ExprTag.Call, nodeTagsFromFnsN_HirExprTag22),
    );
    for (let step = iterator.next(); step !== null; step = iterator.next()) {
      switch (step.kind) {
        case StepKind.Event: {
          const x = step.value;
          switch (x.kind) {
            case EventKind.CodePathStart: {
              const { first: path, second: node } = x;
              this.onCodePathStart(path, node, cx);
              continue;
            }
            case EventKind.CodePathEnd: {
              const { first: path, second: node } = x;
              this.onCodePathEnd(path, node, cx);
              continue;
            }
            case EventKind.SegmentStart: {
              const { first: segment, second: node } = x;
              this.onSegmentStart(segment, node, cx);
              continue;
            }
            default:
              continue;
          }
          unreachable();
        }
        case StepKind.Enter: {
          const node = step.value;
          this.onThisOrSuper(node, cx);
          break;
        }
        case StepKind.Exit: {
          const node = step.value;
          this.onCallExit(node, cx);
          break;
        }
      }
    }
    cx.state.segInfoMap.clear();
    cx.state.enclosingCalledSupers = 0;
  }

  onCodePathStart(codePath: CodePath, node: Node, cx: Pinned<Cx<NoThisBeforeSuper, Pinned<State>>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint treats the fields and static blocks of a class nested in the constructor as part of the constructor.
    if (isOxlint && (node.kind === NodeKind.Expr || node.kind === NodeKind.Member)) {
      const codePath = cx.state.constructorOfDerivedClass();
      if (codePath !== null) {
        cx.state.funcInfos.push(new FuncInfo(true, codePath));
        return;
      }
    }
    let superClass: Expr | null;
    if (node.kind === NodeKind.Func && cx.state.constructor_ !== null && cx.state.constructor_.eq(node.value)) {
      const func = node.value;
      const owner = func.owner();
      if (owner.kind === NodeKind.Member && owner.value.isConstructor()) {
        const member = owner.value;
        const parent = member.parent();
        if (parent.kind === NodeKind.Class) superClass = parent.value.extends();
        else superClass = null;
      } else {
        superClass = null;
      }
    } else {
      superClass = null;
    }
    const isConstructorOfDerivedClass =
      superClass !== null &&
      holdsFor(superClass, it => (isOxlint ? it.tag() !== ExprTag.Null || it.isParenthesized() : !isNullOrUndefined(it)));
    cx.state.funcInfos.push(new FuncInfo(isConstructorOfDerivedClass, codePath));
  }

  onCodePathEnd(codePath: CodePath, node: Node, cx: Pinned<Cx<NoThisBeforeSuper, Pinned<State>>>): void {
    const it = cx.state.funcInfos.length > 0 ? cx.state.funcInfos.pop() : null;
    if (!(it !== null && it.isConstructorOfDerivedClass && it.codePath.eq(codePath))) return;
    // ESLint's `onCodePathSegmentLoop` marks a loop's segment as called once `super()` is called in all of its
    // predecessors. That isn't needed here: the traversal below skips a segment when it skips all of its
    // predecessors, so such a segment is never visited, marked or not.
    //
    // In a `finally` block a node belongs to several segments.
    const reported = pinned(HashSet.default2<Expr, typeof OfExprExpr>(OfExprExpr));
    // oxlint reports a constructor once, and points at it.
    const constructor_ = node.kind === NodeKind.Func && cx.base.file.language.isOxlint ? node.value.span() : null;
    codePath.traverseSegments((segment, controller) => {
      const info = cx.state.segInfoMap.lookUp(segment.id);
      if (info === undefined) return;
      for (const invalidNode of info.invalidNodes.all()) {
        if (reported.insert(invalidNode) && (constructor_ === null || reported.all.length === 1)) {
          const kind = invalidNode.tag() === ExprTag.Super ? "super" : "this";
          cx.report(constructor_ ?? invalidNode.spannedSpan(), NO_BEFORE_SUPER)
            .data("kind", kind)
            .drop();
        }
      }
      if (info.superCalled) {
        controller.skip();
        return;
      }
    });
  }

  onSegmentStart(segment: Segment, given: Node, cx: Pinned<Cx<NoThisBeforeSuper, Pinned<State>>>): void {
    if (cx.state.constructorOfDerivedClass() === null) return;
    const info = pinned(new SegmentInfo(cx.state.isCalledBefore(segment), new Vec<Expr>(64)));
    cx.state.segInfoMap.insertRecords(segment.id, info);
  }

  /** Called at each `this` and `super`. */
  onThisOrSuper(node: Node, cx: Pinned<Cx<NoThisBeforeSuper, Pinned<State>>>): void {
    if (node.kind !== NodeKind.Expr) return;
    const e = node.value;
    const isOxlint = cx.base.file.language.isOxlint;
    if (e.tag() === ExprTag.Super && isCallee(e)) {
      // oxlint counts `super()` as called before its arguments run. If it finds a `this` in them, the call never
      // counts.
      const expr = nodeAsExpr(e.parent());
      const call2 = expr !== null ? expr.asCall() : null;
      const call = call2 !== null && isOxlint ? call2 : null;
      if (!(call !== null && oxlintContainsThisOrSuper(call.args()))) {
        cx.state.enclosingCalledSupers = (cx.state.enclosingCalledSupers + bitOf(isOxlint)) >>> 0;
        return;
      }
    }
    if ((e.isJsxTagName() && !isOxlint) || cx.state.enclosingCalledSupers > 0) return;
    for (const segment of (cx.state.segmentsBeforeCallOfSuper() ?? pinned(new Vec<Segment>(64))).all()) {
      const info = cx.state.segInfoMap.lookUp(segment.id);
      if (info !== undefined) {
        info.invalidNodes.push(e);
      }
    }
  }

  onCallExit(node: Node, cx: Pinned<Cx<NoThisBeforeSuper, Pinned<State>>>): void {
    if (node.kind !== NodeKind.Expr) return;
    const call = node.value.asCall();
    if (!(call !== null && call.callee().tag() === ExprTag.Super)) return;
    if (cx.base.file.language.isOxlint) {
      if (oxlintContainsThisOrSuper(call.args())) return;
      cx.state.enclosingCalledSupers = Math.max(cx.state.enclosingCalledSupers - 1, 0);
    }
    NoThisBeforeSuper.markAsCalled(cx);
  }

  static markAsCalled(cx: Pinned<Cx<NoThisBeforeSuper, Pinned<State>>>): void {
    for (const segment of (cx.state.segmentsBeforeCallOfSuper() ?? pinned(new Vec<Segment>(64))).all()) {
      const info = cx.state.segInfoMap.lookUp(segment.id);
      if (info !== undefined) {
        info.superCalled = true;
      }
    }
  }

  static new(given: Lasting<Json[]>): NoThisBeforeSuper {
    return new NoThisBeforeSuper();
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onClass(class_: Class, cx: Pinned<Cx<NoThisBeforeSuper, Pinned<State>>>): void {
    if (class_.extends() === null) return;
    for (const member of class_.members().each(Member)) {
      if (!member.isConstructor()) continue;
      const constructor_ = member.func();
      if (constructor_ === null) continue;
      if (!constructor_.hasBody()) continue;
      if (!callsSuperFirst(constructor_) || NoThisBeforeSuper.hasSwitchWithEarlyDefault(constructor_, cx))
        this.checkConstructor(constructor_, cx);
    }
  }
}

const NO_BEFORE_SUPER: Message = Message.new("noBeforeSuper", "'{{kind}}' is not allowed before 'super()'.");

class SegmentInfo implements Value {
  constructor(
    /** `super()` is called in all code paths. */
    public superCalled: boolean,
    /** The invalid `this` and `super`. */
    readonly invalidNodes: Inline<Pinned<Vec<Expr>>>,
  ) {}

  moved(): SegmentInfo {
    return new SegmentInfo(this.superCalled, this.invalidNodes.moved());
  }

  become(this: Pinned<SegmentInfo>, other: SegmentInfo): void {
    this.superCalled = other.superCalled;
    this.invalidNodes.become(other.invalidNodes);
  }

  swapWith(this: Pinned<SegmentInfo>, other: Pinned<SegmentInfo>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }
}

class FuncInfo implements Value {
  constructor(
    /** True for the constructor of a class that has a valid `extends`. */
    readonly isConstructorOfDerivedClass: boolean,
    readonly codePath: CodePath,
  ) {}
}

export class State implements Value {
  constructor(
    /** The constructor being checked. The constructors of classes nested in it are checked separately. */
    public constructor_: Func | null,
    /** One for each code path enclosing the current node, innermost last. */
    readonly funcInfos: Inline<Pinned<Vec<FuncInfo>>>,
    /** Keyed by `Segment.id`, for the segments of the constructor being checked. */
    readonly segInfoMap: Inline<Pinned<HashMap<u32, Pinned<SegmentInfo>, typeof OfU32, Records<SegmentInfo>>>>,
    /** The result of `switchesWithEarlyDefault`, computed on first use. */
    public switchesWithEarlyDefault: Pinned<Vec<u32>> | null,
    /**
     * Only under an oxlint config: the number of enclosing `super()` calls that have the current node in their
     * arguments and that oxlint already counts as called.
     */
    public enclosingCalledSupers: u32,
  ) {}

  moved(): State {
    return new State(
      this.constructor_,
      this.funcInfos.moved(),
      this.segInfoMap.moved(),
      this.switchesWithEarlyDefault,
      this.enclosingCalledSupers,
    );
  }

  static default(): State {
    "use inline";
    return new State(
      /* constructor_ */ null,
      /* funcInfos */ new Vec<FuncInfo>(),
      /* segInfoMap */ HashMap.default2_2(OfU32),
      /* switchesWithEarlyDefault */ null,
      /* enclosingCalledSupers */ 0,
    );
  }

  /** ESLint's `isInConstructorOfDerivedClass`: returns the innermost code path if it needs checking. */
  constructorOfDerivedClass(this: Pinned<State>): CodePath | null {
    "use inline";
    if (this.funcInfos.length === 0) return null;
    const innermost = this.funcInfos.room[this.funcInfos.length - 1];
    return innermost.isConstructorOfDerivedClass ? innermost.codePath : null;
  }

  isCalled(this: Pinned<State>, segment: Segment): boolean {
    if (!segment.isReachable()) return true;
    const finish = this.segInfoMap.lookUp(segment.id);
    return finish !== undefined && finish.superCalled;
  }

  /** `segment.prevSegments.length > 0 && segment.prevSegments.every(isCalled)` */
  isCalledBefore(this: Pinned<State>, segment: Segment): boolean {
    const prevSegments = pinned(segment.prevSegments());
    return prevSegments.length !== 0 && prevSegments.all().every(x => this.isCalled(x));
  }

  /**
   * ESLint's `isBeforeCallOfSuper`: returns the reachable current segments, if this is a constructor to check and
   * `super()` hasn't been called yet in all of its current segments.
   */
  segmentsBeforeCallOfSuper(this: Pinned<State>): Pinned<Vec<Segment>> | null {
    const constructorOfDerivedClass = this.constructorOfDerivedClass();
    if (constructorOfDerivedClass === null) return null;
    const segments = pinned(constructorOfDerivedClass.currentSegments());
    if (segments.all().every(x => this.isCalled(x))) return null;
    let kept = 0;
    for (let i = 0; i < segments.length; i++) if (segments.room[i].isReachable()) swap(segments.room, kept++, i);
    segments.length = kept;
    return segments;
  }
}

/**
 * oxlint's `contains_this_or_super_in_args`: true if an argument is `this` or `super`, a member of one, or a call
 * whose callee is either of those or whose arguments match in turn.
 */
function oxlintContainsThisOrSuper(args: List<Expr>): boolean {
  if (!isSafeToRecurse(init())) return false;
  let found: boolean = false;
  for (const arg of args.each(Expr)) {
    const expr = plain(arg);
    const exprTag = expr !== null ? expr.tag() : null;
    let holds: boolean = exprTag !== null && (exprTag === ExprTag.This || exprTag === ExprTag.Super);
    if (!holds) {
      const expr = plain(arg);
      const exprKind = expr !== null ? expr.kind() : null;
      done: {
        if (exprKind !== null && exprKind.kind === ExprKindTag.Dot) {
          const expr = plain(exprKind.obj);
          const exprTag = expr !== null ? expr.tag() : null;
          if (exprTag !== null && (exprTag === ExprTag.This || exprTag === ExprTag.Super)) {
            holds = true;
            break done;
          }
        }
        holds = false;
      }
    }
    let holds2 = holds;
    if (!holds2) {
      const expr = plain(arg);
      const call = expr !== null ? expr.asCall() : null;
      if (call !== null) {
        const callee = call.callee();
        const expr = plain(callee);
        const exprTag = expr !== null ? expr.tag() : null;
        let holds: boolean = exprTag !== null && (exprTag === ExprTag.This || exprTag === ExprTag.Super);
        if (!holds) {
          const expr = plain(callee);
          const exprKind = expr !== null ? expr.kind() : null;
          done2: {
            if (exprKind !== null && exprKind.kind === ExprKindTag.Dot) {
              const expr = plain(exprKind.obj);
              const exprTag = expr !== null ? expr.tag() : null;
              if (exprTag !== null && (exprTag === ExprTag.This || exprTag === ExprTag.Super)) {
                holds = true;
                break done2;
              }
            }
            holds = false;
          }
        }
        holds2 = holds || oxlintContainsThisOrSuper(call.args());
      } else {
        holds2 = false;
      }
    }
    if (holds2) {
      found = true;
      break;
    }
  }
  return found;
}

/** True if there's a `this` or a `super` in `node`. */
function hasThisOrSuper(node: Node): boolean {
  const todo = pinned(vecOf([node]));
  while (todo.length > 0) {
    const node = todo.pop();
    if (node.kind === NodeKind.Expr) {
      const tag = node.value.tag();
      if (tag === ExprTag.This || tag === ExprTag.Super) return true;
    }
    nodeForEachChild(node, child => {
      todo.push(child);
    });
  }
  return false;
}

/**
 * True if the source has neither word between the start of `constructor` and the last argument of `call`, not counting
 * the callee.
 */
function hasNeitherWordUpTo(constructor_: Func, call: Call): boolean {
  const file = constructor_.file;
  const callee = call.callee().span();
  const args = call.args().last(Expr);
  const end = args !== null ? args.outerSpan().end : callee.end;
  const before = slice(file, Span.new(constructor_.span().start, callee.start));
  const after = slice(file, Span.new(callee.end, end));
  const all: Lasting<Bytes[]> = [before, after];
  return all.every(x => !contains(x, letters("this")) && !contains(x, letters("super")));
}

/**
 * Fast path that skips the code path analysis: true if `super()` is a top-level statement of the body, and there's no
 * `this` or `super` in the parameters, the signature's types, the statements before it, or its arguments.
 */
function callsSuperFirst(constructor_: Func): boolean {
  const superStatement = firstSuperStatement(constructor_);
  if (superStatement === null) return false;
  let before = superStatement[0];
  const call = superStatement[1];
  if (hasNeitherWordUpTo(constructor_, call)) return true;
  const found = constructor_.params().some(Param, param => hasThisOrSuper(nodeFromDeclParam(param)));
  let holds: boolean = !found && !constructor_.typeParams().some(TypeParam, typeParam => hasThisOrSuper(nodeFromDeclTypeParam(typeParam)));
  if (holds) {
    const returnType = constructor_.returnType();
    holds = !(returnType !== null && hasThisOrSuper(nodeFromTyTypeNode(returnType)));
  }
  let holds2 = holds;
  if (holds2) {
    let holds: boolean = false;
    for (;;) {
      const left = before;
      if (left.length === 0) break;
      before = subarray(left, 1);
      if (hasThisOrSuper(nodeFromAstStmtStmt(left[0]))) {
        holds = true;
        break;
      }
    }
    holds2 = !holds;
  }
  return holds2 && !call.args().some(Expr, arg => hasThisOrSuper(nodeFromExprExpr(arg)));
}

/**
 * Returns the sorted start offsets of the `switch` statements whose `default` isn't the last case. Where such a
 * statement is unreachable, ESLint still creates a reachable segment without predecessors, so `super()` isn't called
 * before it.
 */
function switchesWithEarlyDefault(file: File): Vec<u32> {
  const all = file.stmtsOf(StmtTag.Switch);
  const starts = pinned(new Vec<u32>());
  for (const item of all) {
    const statement = Stmt.fromRaw(file, item);
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Switch) continue;
    const cases = kind.cases;
    let found: usize | null = null;
    let count = 0;
    for (const case2 of cases.each(Case)) {
      if (case2.test() === null) {
        found = count;
        break;
      }
      count++;
    }
    if (!(found !== null && found + 1 < cases.getLen(Case))) continue;
    starts.push(statement.span().start);
  }
  sortPart(starts.room, 0, starts.length, (x, y) => orderOf(x, y));
  return starts.moved();
}
