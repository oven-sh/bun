"use on demand";
"use among threads";
import { USIZE_MAX, unreachable } from "../../../../rust/core.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { contains } from "../../../bun-core/string/immutable.ts";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OfU32 } from "../../../common/manuals.ts";
import { type Class, type Func, Member } from "../../ast/decl.ts";
import { type Call, type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, slice } from "../../ast/index.ts";
import { nodeAncestors, nodeEnclosingFunction, nodeEq, nodeParent as nodeNodeParent, nodeSpan } from "../../ast/node.ts";
import { Case, Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import { StepKind } from "../../code-path/analyzer.ts";
import { type CodePath, EventKind, type Segment, type Traversal } from "../../code-path/index.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, nodeTagsFromStmtStmtTag } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { Span } from "../../span.ts";
import { isCallee } from "../../utils/ast-utils.ts";
import { isChainRoot } from "../../utils/estree-compat.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { BinOp, EMPTY_ID_LIST, ExprTag, FLAGS_STATIC, FnKind, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const CALLS_SUPER_PLAINLY_TABLE: Lasting<StmtTag[]> = [StmtTag.DoWhile, StmtTag.For, StmtTag.Try, StmtTag.Switch];

/** Require `super()` calls in constructors. */
export class ConstructorSuper implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("constructor-super", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().classes();
  }

  checkConstructor(constructor_: Func, cx: Pinned<Cx<ConstructorSuper, Pinned<State>>>): void {
    cx.state.constructor_ = constructor_;
    const iterator = pinned(constructor_.codePathSteps(StmtTag.Return, ExprTag.Call, nodeTagsFromStmtStmtTag));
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
            case EventKind.SegmentLoop: {
              const { first: from, second: to, third: node } = x;
              this.onSegmentLoop(from, to, node, cx);
              continue;
            }
            default:
              continue;
          }
          unreachable();
        }
        case StepKind.Enter: {
          const node = step.value;
          this.onReturn(node, cx);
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
    cx.state.found.length = 0;
    cx.state.canBeBypassed = false;
    cx.state.isRepeated = false;
  }

  onCodePathStart(codePath: CodePath, node: Node, cx: Pinned<Cx<ConstructorSuper, Pinned<State>>>): void {
    let superClass: Expr | null = null;
    if (node.kind === NodeKind.Func) {
      const func = node.value;
      if (
        cx.state.constructor_ !== null &&
        cx.state.constructor_.eq(func) &&
        func.kind() === FnKind.Constructor &&
        (func.flags() & FLAGS_STATIC) === 0
      ) {
        // `static constructor() {}` is a method.
        superClass = superClassOf(func);
      }
    }
    cx.state.funcInfos.push(new FuncInfo(superClass !== null, superClass !== null && isPossibleConstructor(superClass), codePath));
  }

  onCodePathEnd(codePath: CodePath, node: Node, cx: Pinned<Cx<ConstructorSuper, Pinned<State>>>): void {
    const funcInfo = cx.state.funcInfos.length > 0 ? cx.state.funcInfos.pop() : null;
    if (!(funcInfo !== null && funcInfo.hasExtends && node.kind === NodeKind.Func)) return;
    const superIsConstructor = funcInfo.superIsConstructor;
    const func = node.value;
    if (cx.base.file.language.isOxlint) {
      ConstructorSuper.onEndForOxlint(func, superIsConstructor, codePath, cx);
      return;
    }
    const returnedSegments = pinned(codePath.returnedSegments());
    if (returnedSegments.all().every(x => cx.state.isCalledInEveryPath(x))) return;
    const calledInSomePaths = returnedSegments.all().some(x => cx.state.isCalledInSomePath(x));
    cx.report(func.owner(), calledInSomePaths ? MISSING_SOME : MISSING_ALL).drop();
  }

  static onEndForOxlint(
    func: Func,
    superIsConstructor: boolean,
    codePath: CodePath,
    cx: Pinned<Cx<ConstructorSuper, Pinned<State>>>,
  ): void {
    const found = pinned(cx.state.found.taken());
    if (found.length === 0) {
      // If oxlint finds no call, it doesn't check how the constructor ends, except after `extends null`.
      let isExpected = superIsConstructor;
      if (!isExpected) {
        const superClass = superClassOf(func);
        let holds: boolean = superClass !== null && isPlainNull(superClass);
        if (holds) {
          const { file, id: at } = func;
          const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
          const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
          holds = !ids.some(x => {
            const it = Stmt.new(file, x);
            const return2 = it.asReturn();
            return return2 !== undefined && return2 !== null;
          });
        }
        isExpected = holds;
      }
      if (isExpected) cx.report(func.owner(), MISSING_ALL).drop();
      return;
    }
    const first = found.room[0];
    const rest = subarray(found.room, 1, found.length);
    if (!superIsConstructor) return;
    const returnedSegments = pinned(codePath.returnedSegments());
    if (cx.state.canBeBypassed || !returnedSegments.all().every(x => cx.state.isCalledInEveryPath(x))) {
      cx.report(func.owner(), MISSING_SOME).drop();
    }
    if (cx.state.isRepeated) {
      for (const call of rest) {
        const gone = pinned(
          cx.report(call, DUPLICATE).labelsWith(labels => {
            labels.push(first.spannedSpan(), "`super()` was first called here.");
          }),
        );
        gone.drop();
      }
    }
  }

  onSegmentStart(segment: Segment, node: Node, cx: Pinned<Cx<ConstructorSuper, Pinned<State>>>): void {
    if (cx.state.getConstructor() === null) return;
    // Like upstream, mark the segment as seen before looking at its previous segments. It's its own previous
    // segment if it's a whole loop, as in `do { a(); } while (b);`. Then `super()` never counts as called on every
    // path to it or to what follows.
    const unknown_ = pinned(new SegmentInfo(Called.default(), new Vec<Expr>(64)));
    const id = segment.id;
    cx.state.segInfoMap.insertRecords(id, unknown_);
    const before = cx.state.seenPrevSegments(segment);
    let isOtherBranchOfCall = cx.base.file.language.isOxlint;
    if (isOtherBranchOfCall) {
      const nodeParent = nodeNodeParent(node);
      done: {
        if (node.kind === NodeKind.Expr && nodeParent.kind === NodeKind.Expr) {
          const e = node.value;
          const parent = nodeParent.value;
          const branches = oxlintBranches(parent);
          if (branches !== null && branches[1].eq2(e)) {
            isOtherBranchOfCall = true;
            break done;
          }
        }
        isOtherBranchOfCall = false;
      }
    }
    // A `for` loop's update segment is created early, before its previous segments are seen. It's never the
    // only previous segment of another one, so `true` here lets the others decide.
    const called = new Called(
      (before.any_ && before.called.inEveryPath) || isUpdateOfFor(node) || isOtherBranchOfCall,
      (before.any_ && before.called.inSomePaths) || isOtherBranchOfCall,
    );
    const info = cx.state.segInfoMap.lookUp(id);
    if (info !== undefined) {
      info.called = called;
    }
  }

  /**
   * At each jump back to a loop's start, ESLint traverses the segments again from there. That traversal also reaches
   * everything after the loop, which it skips.
   */
  onSegmentLoop(fromSegment: Segment, toSegment: Segment, given: Node, cx: Pinned<Cx<ConstructorSuper, Pinned<State>>>): void {
    const constructor = cx.state.getConstructor();
    if (constructor === null) return;
    constructor.codePath.traverseSegmentsBetween(toSegment, fromSegment, (segment: Segment, controller: Pinned<Traversal>): void => {
      // A segment that hasn't been seen yet is after the loop.
      if (cx.state.segInfoMap.has(segment.id)) {
        ConstructorSuper.revisitSegment(segment, cx);
        return;
      }
      controller.skip();
    });
  }

  static revisitSegment(segment: Segment, cx: Pinned<Cx<ConstructorSuper, Pinned<State>>>): void {
    const before = cx.state.seenPrevSegments(segment);
    const info = cx.state.segInfoMap.lookUp(segment.id);
    if (info === undefined) return;
    info.called = new Called(info.called.inEveryPath || before.called.inEveryPath, info.called.inSomePaths || before.called.inSomePaths);
    if (before.called.inSomePaths) {
      const again = pinned(info.validNodes.moved());
      info.validNodes.become(new Vec<Expr>(64));
      if (cx.base.file.language.isOxlint) {
        // oxlint assumes a loop runs either zero times or several times.
        cx.state.canBeBypassed ||= again.length !== 0;
        cx.state.isRepeated ||= again.length !== 0;
        return;
      }
      for (const node of again.all()) cx.report(node, DUPLICATE).drop();
    }
  }

  onCallExit(node: Node, cx: Pinned<Cx<ConstructorSuper, Pinned<State>>>): void {
    if (node.kind !== NodeKind.Expr) return;
    const e = node.value;
    const isOxlint = cx.base.file.language.isOxlint;
    if (!isSuperCall(e) || (isOxlint && !oxlintFinds(e))) return;
    const constructor = cx.state.getConstructor();
    if (constructor === null) return;
    const { codePath, superIsConstructor } = constructor;
    const markCurrentSegments = cx.state.markCurrentSegments(codePath);
    if (markCurrentSegments[0] === null) return;
    const last = markCurrentSegments[0];
    const isDuplicate = markCurrentSegments[1];
    if (isOxlint) {
      const constructor = cx.state.constructor_;
      const constructor_: Node | null = constructor !== null ? { kind: NodeKind.Func, value: constructor } : null;
      const parent = e.parent();
      let isInHead: boolean = false;
      if (parent.kind === NodeKind.Stmt) {
        const tag = parent.value.tag();
        if (tag === StmtTag.ForIn || tag === StmtTag.ForOf) isInHead = true;
      }
      // oxlint treats the expression that a `for`-`in` iterates over as part of the loop.
      const iterator = pinned(nodeAncestors(node));
      cx.state.found.push(e);
      cx.state.isRepeated ||= isDuplicate || isInHead;
      let holds = isInHead;
      if (!holds) {
        let holds2 = !isDuplicate;
        if (holds2) {
          let found: boolean = false;
          for (let it: Node | null = iterator.next(); it !== null; it = iterator.next()) {
            if (!!(constructor_ !== null && nodeEq(constructor_, it))) break;
            if (it.kind === NodeKind.Stmt && isEndless(it.value)) {
              found = true;
              break;
            }
          }
          holds2 = found;
        }
        holds = holds2;
      }
      cx.state.canBeBypassed ||= holds;
    }
    if (isDuplicate && !isOxlint) {
      cx.report(e, DUPLICATE).drop();
      return;
    }
    if (!superIsConstructor) {
      const constructor_ = cx.state.constructor_;
      const superClass = constructor_ !== null ? superClassOf(constructor_) : null;
      const gone = pinned(
        cx.report(e, BAD_SUPER).labelsWith(labels => {
          if (superClass !== null) {
            labels.push(
              superClass.outerSpan(),
              isPlainNull(superClass)
                ? "`null` does not provide a constructor to call."
                : "This superclass expression is not constructable.",
            );
            return;
          }
        }),
      );
      gone.drop();
      return;
    }
    const info = cx.state.segInfoMap.lookUp(last);
    if (info !== undefined) {
      info.validNodes.push(e);
    }
  }

  /** Returning a value is a substitute for `super()`. */
  onReturn(node: Node, cx: Pinned<Cx<ConstructorSuper, Pinned<State>>>): void {
    if (node.kind === NodeKind.Stmt) {
      const statement = node.value;
      const statementReturn = statement.asReturn();
      if (statementReturn !== undefined && statementReturn !== null) {
        const constructor = cx.state.getConstructor();
        if (constructor !== null) {
          const codePath = constructor.codePath;
          cx.state.markCurrentSegments(codePath);
        }
      }
    }
  }

  static new(given: Lasting<Json[]>): ConstructorSuper {
    return new ConstructorSuper();
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onClass(class_: Class, cx: Pinned<Cx<ConstructorSuper, Pinned<State>>>): void {
    const superClass = class_.extends();
    if (superClass === null) return;
    // oxlint only looks at the first constructor, which has no body if there are overloads.
    const count = cx.base.file.language.isOxlint ? 1 : USIZE_MAX;
    const iterator: Pinned<Iter<Member>> = class_.members().iter();
    let count2 = 0;
    while (count2 < count) {
      const it: Member | null = iterator.next(Member);
      if (it === null) break;
      if (!(it.kind() === MemberKind.Constructor && (it.flags() & FLAGS_STATIC) === 0)) continue;
      count2++;
      const constructor_ = it.func();
      if (constructor_ === null) continue;
      if (!constructor_.hasBody()) continue;
      if (!(isPossibleConstructor(superClass) && callsSuperPlainly(constructor_, cx))) this.checkConstructor(constructor_, cx);
    }
  }
}

const MISSING_SOME: Message = Message.new("missingSome", "Lacked a call of 'super()' in some code paths.");

const MISSING_ALL: Message = Message.new("missingAll", "Expected to call 'super()'.");

const DUPLICATE: Message = Message.new("duplicate", "Unexpected duplicate 'super()'.");

const BAD_SUPER: Message = Message.new("badSuper", "Unexpected 'super()' because 'super' is not a constructor.");

/**
 * The negation of oxlint's `is_invalid_super_class`: true for everything that isn't known to be a primitive value.
 * That includes `(A as B)`, which ESLint's version doesn't know about.
 */
function oxlintIsPossibleConstructor(e: Expr): boolean {
  if (!isSafeToRecurse(init())) return true;
  for (;;) {
    const kind = e.kind();
    switch (kind.kind) {
      case ExprKindTag.Assign:
        if (kind.op === 255 || (kind.op !== 255 && (kind.op as BinOp) === BinOp.And)) {
          e = kind.value;
          continue;
        }
        if (kind.op !== 255) {
          const op = kind.op as BinOp;
          if (op === BinOp.Or || op === BinOp.Nullish) return true;
          return false;
        }
        break;
      case ExprKindTag.Binary: {
        if (kind.op === BinOp.And || kind.op === BinOp.Comma) {
          e = kind.right;
          continue;
        }
        const op = kind.op as BinOp;
        if (op === BinOp.Or || op === BinOp.Nullish) return true;
        return false;
      }
      case ExprKindTag.Cond:
        if (oxlintIsPossibleConstructor(kind.yes)) return true;
        e = kind.no;
        continue;
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.BigInt:
        return false;
    }
    return true;
  }
}

/** The only form of `null` that oxlint recognizes in an `extends`: without parentheses. */
function isPlainNull(e: Expr): boolean {
  "use inline";
  return e.tag() === ExprTag.Null && !e.isParenthesized();
}

function isSuperCall(e: Expr): boolean {
  const call = e.asCall();
  return call !== null && call.callee().tag() === ExprTag.Super;
}

/** True if `e` is a whole statement, without parentheses. */
function isStatement(e: Expr): boolean {
  if (!!e.isParenthesized()) return false;
  const parent = e.parent();
  return parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Expr;
}

/**
 * For `a ? super() : b;`, returns the `super()` that oxlint finds, which is the first if there are two, and the other
 * branch. oxlint treats it as called whatever `a` is.
 */
function oxlintBranches(cond: Expr): [Expr, Expr] | null {
  const kind = cond.kind();
  if (kind.kind !== ExprKindTag.Cond) return null;
  const { yes, no } = kind;
  const statement = isStatement(cond);
  if (statement && isSuperCall(yes) && !yes.isParenthesized()) return [yes, no];
  if (statement && isSuperCall(no) && !no.isParenthesized()) return [no, yes];
  return null;
}

/**
 * True if oxlint finds `e`, which is a `super()`. It looks at statements and tests but not inside expressions, so it
 * misses the call in `super(), a();`, `(super());` and `return super();`.
 */
function oxlintFinds(e: Expr): boolean {
  if (e.isParenthesized()) return false;
  const parent = e.parent();
  switch (parent.kind) {
    case NodeKind.Case:
      return true;
    case NodeKind.Stmt: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      switch (kind.kind) {
        case StmtKindTag.Expr:
        case StmtKindTag.If:
        case StmtKindTag.While:
        case StmtKindTag.DoWhile:
          return true;
        case StmtKindTag.For: {
          const test = kind.test;
          return test !== null && test.eq2(e);
        }
        case StmtKindTag.ForIn:
          return kind.expr.eq2(e);
        case StmtKindTag.ForOf:
          return kind.expr.eq2(e);
        default:
          return false;
      }
      break;
    }
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      switch (kind.kind) {
        case ExprKindTag.Cond: {
          if (kind.test.eq2(e)) return true;
          const branches = oxlintBranches(parent2);
          return branches !== null && branches[0].eq2(e);
        }
        case ExprKindTag.Binary:
          if (kind.op === BinOp.And || kind.op === BinOp.Nullish) return kind.left.eq2(e);
          if (kind.op === BinOp.Or) {
            const left = kind.left;
            return left.eq2(e) || (isStatement(parent2) && isSuperCall(left) && !left.isParenthesized());
          }
          break;
      }
      return false;
    }
    default:
      return false;
  }
}

/** True for a loop that only a `break` can end. oxlint assumes there's a path past it, as with any other loop. */
function isEndless(statement: Stmt): boolean {
  const kind = statement.kind();
  if (kind.kind === StmtKindTag.For) {
    const test = kind.test;
    return test === null || test.tag() === ExprTag.True;
  }
  if (kind.kind === StmtKindTag.While) return kind.test.tag() === ExprTag.True;
  return false;
}

function superClassOf(constructor_: Func): Expr | null {
  const node = nodeNodeParent(constructor_.owner());
  if (node.kind === NodeKind.Class) return node.value.extends();
  return null;
}

/** ESLint's `isPossibleConstructor` */
function isPossibleConstructor(e: Expr): boolean {
  if (e.file.language.isOxlint) return !isPlainNull(e) && oxlintIsPossibleConstructor(e);
  if (!isSafeToRecurse(init())) return true;
  for (;;) {
    if (isChainRoot(e)) return true;
    const kind = e.kind();
    switch (kind.kind) {
      case ExprKindTag.Class:
      case ExprKindTag.This:
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
      case ExprKindTag.Call:
      case ExprKindTag.New:
      case ExprKindTag.Yield:
      case ExprKindTag.TaggedTemplate:
      case ExprKindTag.ImportMeta:
      case ExprKindTag.NewTarget:
        return true;
      case ExprKindTag.Fn: {
        const func = kind.value;
        return !func.isArrow();
      }
      case ExprKindTag.Ident: {
        const name = kind.value;
        return !name.is("undefined");
      }
      case ExprKindTag.Assign: {
        const op = kind.op !== 255 ? (kind.op as BinOp) : null;
        const { target, value } = kind;
        if (op === null || (op !== null && op === BinOp.And)) {
          e = value;
        } else {
          if (op !== null && (op === BinOp.Or || op === BinOp.Nullish) && isPossibleConstructor(target)) return true;
          if (op !== null && (op === BinOp.Or || op === BinOp.Nullish)) {
            e = value;
          } else {
            // The result of arithmetic is a primitive value.
            return false;
          }
        }
        break;
      }
      case ExprKindTag.Binary: {
        const op = kind.op;
        const { left, right } = kind;
        switch (op) {
          case BinOp.And:
          case BinOp.Comma:
            // If `&&` yields its left side, that side is falsy.
            e = right;
            break;
          case BinOp.Or:
          case BinOp.Nullish:
            if (isPossibleConstructor(right)) return true;
            e = left;
            break;
          default:
            return false;
        }
        break;
      }
      case ExprKindTag.Cond:
        if (isPossibleConstructor(kind.yes)) return true;
        e = kind.no;
        break;
      default:
        return false;
    }
  }
}

/**
 * Finds the first statement directly in `constructor`'s body that's just a `super(..)` call. Returns the statements
 * before it, and the call.
 */
export function firstSuperStatement(constructor_: Func): [Lasting<Stmt[]>, Call] | null {
  const body = constructor_.bodyStatements();
  if (body === null) return null;
  let found: [usize, Call] | null = null;
  let count = 0;
  for (const statement of body.each(Stmt)) {
    const i = count++;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Expr) {
      const call = kind.value.asCall();
      const call2 = call !== null && call.callee().tag() === ExprTag.Super ? call : null;
      const call3: [usize, Call] | null = call2 !== null ? [i, call2] : null;
      if (call3 !== null) {
        found = call3;
        break;
      }
    }
  }
  if (found === null) return null;
  const [at, call] = found;
  const iterator: Pinned<Iter<Stmt>> = body.iter();
  const all = pinned(new Vec<Stmt>());
  let count2 = 0;
  while (count2 < at) {
    const next: Stmt | null = iterator.next(Stmt);
    if (next === null) break;
    count2++;
    all.push(next);
  }
  return [all.all(), call];
}

/**
 * True if ESLint can lose track of a `super()` called before `statement`. It initializes a segment from the previous
 * segments it has already seen. But a `do` or `for (;;)` can be a single segment that precedes itself, a `default`
 * that isn't the last case is reached from the last test, and a `finally` has separate segments for code that leaves
 * the `try` early.
 */
function isWinding(statement: Stmt): boolean {
  const kind = statement.kind();
  switch (kind.kind) {
    case StmtKindTag.DoWhile:
      return true;
    case StmtKindTag.For: {
      const test = kind.test;
      const update = kind.update;
      return test === null && update === null;
    }
    case StmtKindTag.Try: {
      const finalizer = kind.finalizer;
      return finalizer !== null;
    }
    case StmtKindTag.Switch: {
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
      return found !== null && found + 1 < cases.getLen(Case);
    }
    default:
      return false;
  }
}

/**
 * True if one of `sorted`, which is in source order, starts in `within` and belongs to `function` itself rather than
 * to a nested function.
 */
function hasOwn<T>(sorted: Lasting<T[]>, within: Span, function_: Func, node: (a: T) => Node): boolean {
  const from = partitionPoint(sorted, 0, sorted.length, it => nodeSpan(node(it)).start < within.start);
  let rest: Lasting<T[]> = from <= sorted.length ? subarray(sorted, from) : [];
  while (rest.length > 0) {
    const first = rest[0];
    const after = subarray(rest, 1);
    if (!(nodeSpan(node(first)).start < within.end)) break;
    const inner = nodeEnclosingFunction(node(first));
    if (inner !== null && !inner.eq(function_)) {
      // Skip everything inside the nested function in one step.
      const end = inner.span().end;
      const from2 = partitionPoint(after, 0, after.length, it => nodeSpan(node(it)).start < end);
      rest = from2 <= after.length ? subarray(after, from2) : [];
    } else {
      return true;
    }
  }
  return false;
}

/**
 * True if the body's statements alone show that `super()` is called exactly once on every path through `constructor`:
 * the call is a statement directly in the body, no `return` comes before it, there's no other call, and nothing after
 * it [is winding](is_winding). Code in a nested function, or in the constructor of a nested class, doesn't count.
 */
function callsSuperPlainly(constructor_: Func, cx: Pinned<Cx<ConstructorSuper, Pinned<State>>>): boolean {
  const superStatement = firstSuperStatement(constructor_);
  if (superStatement === null) return false;
  const call = superStatement[1];
  const file = constructor_.file;
  const callee = call.callee().span();
  const whole = constructor_.span();
  // oxlint doesn't find a parenthesized call or an unreachable one. Here only a `throw` can make it unreachable.
  if (file.language.isOxlint) {
    const parent = call.callee().parent();
    if (parent.kind === NodeKind.Expr) {
      const e = parent.value;
      if (e.isParenthesized()) return false;
      if (contains(slice(file, Span.new(whole.start, callee.start)), letters("throw"))) {
        const parent = e.parent();
        if (parent.kind === NodeKind.Stmt && !parent.value.isReachable()) return false;
      }
    }
  }
  const { file: file2, id: at } = constructor_;
  const [from, to]: [usize, usize] = (at < file2.bound.fns.length ? file2.bound.fns[at].returns : EMPTY_ID_LIST).range();
  const ids: Lasting<u32[]> = from <= to && to <= file2.bound.ids.length ? subarray(file2.bound.ids, from, to) : [];
  if (
    !ids.every(x => {
      return Stmt.new(file2, x).span().start > callee.start;
    })
  ) {
    return false;
  }
  const before = Span.new(whole.start, callee.start);
  const after = Span.new(callee.end, whole.end);
  if (cx.state.superCallees === null) {
    const all = file.exprsOf(ExprTag.Super);
    const callees = pinned(new Vec<Expr>());
    for (const item of all) {
      const expr = groupedExpr(file, item);
      if (!isCallee(expr)) continue;
      callees.push(expr);
    }
    sortSliceUnstableByKey(callees.all(), e => e.spannedSpan().start, u32Cmp);
    cx.state.superCallees = callees;
  }
  const callees = cx.state.superCallees;
  if (
    hasOwn(callees.all(), before, constructor_, a => {
      return { kind: NodeKind.Expr, value: a };
    }) ||
    hasOwn(callees.all(), after, constructor_, a => {
      return { kind: NodeKind.Expr, value: a };
    })
  ) {
    return false;
  }
  if (cx.state.winding === null) {
    const winding = pinned(new Vec<Stmt>());
    for (const part of CALLS_SUPER_PLAINLY_TABLE) {
      for (const item of file.stmtsOf(part)) {
        const statement = Stmt.fromRaw(file, item);
        if (!isWinding(statement)) continue;
        winding.push(statement);
      }
    }
    sortSliceUnstableByKey(winding.all(), it => it.spannedSpan().start, u32Cmp);
    cx.state.winding = winding;
  }
  const winding = cx.state.winding;
  return !hasOwn(winding.all(), after, constructor_, a => {
    return { kind: NodeKind.Stmt, value: a };
  });
}

function isUpdateOfFor(node: Node): boolean {
  const nodeParent = nodeNodeParent(node);
  if (!(node.kind === NodeKind.Expr && nodeParent.kind === NodeKind.Stmt)) return false;
  const e = node.value;
  const parent = nodeParent.value;
  const parentFor = parent.asFor();
  return parentFor !== null && parentFor[2] !== null && parentFor[2].eq2(e);
}

/** Tracks on which paths through a segment `super()` is called. */
class Called implements Value {
  constructor(
    readonly inEveryPath: boolean,
    readonly inSomePaths: boolean,
  ) {}

  static default(): Called {
    return new Called(false, false);
  }
}

/** The combined state of a segment's previous segments that have already been seen. */
class Before implements Value {
  constructor(
    readonly any_: boolean,
    readonly called: Called,
  ) {}
}

class SegmentInfo implements Value {
  constructor(
    public called: Called,
    /** The `super()` calls considered valid so far. A loop can still turn them into duplicates. */
    readonly validNodes: Inline<Pinned<Vec<Expr>>>,
  ) {}

  moved(): SegmentInfo {
    return new SegmentInfo(this.called, this.validNodes.moved());
  }

  become(this: Pinned<SegmentInfo>, other: SegmentInfo): void {
    this.called = other.called;
    this.validNodes.become(other.validNodes);
  }

  swapWith(this: Pinned<SegmentInfo>, other: Pinned<SegmentInfo>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }
}

class FuncInfo implements Value {
  constructor(
    /** True for the constructor of a class with an `extends`. */
    readonly hasExtends: boolean,
    readonly superIsConstructor: boolean,
    readonly codePath: CodePath,
  ) {}
}

export class State implements Value {
  constructor(
    /** The constructor being checked. Constructors of nested classes are checked separately. */
    public constructor_: Func | null,
    /** One entry per code path around the current node, innermost last. */
    readonly funcInfos: Inline<Pinned<Vec<FuncInfo>>>,
    /** Keyed by `Segment.id`, for the segments of the checked constructors. */
    readonly segInfoMap: Inline<Pinned<HashMap<u32, Pinned<SegmentInfo>, typeof OfU32, Records<SegmentInfo>>>>,
    /** The `super` of each `super()` in the file, in source order. Built the first time a constructor needs it. */
    public superCallees: Pinned<Vec<Expr>> | null,
    /**
     * The file's statements that [are winding](is_winding), in source order. Built the first time a constructor needs
     * it.
     */
    public winding: Pinned<Vec<Stmt>> | null,
    /**
     * With an oxlint config: the reachable `super()` calls that oxlint finds, in source order. oxlint reports only
     * after it has seen the whole constructor.
     */
    readonly found: Inline<Pinned<Vec<Expr>>>,
    /** oxlint sees a path around one of them that the segments don't have. */
    public canBeBypassed: boolean,
    /** One of them runs after another one, or more than once. */
    public isRepeated: boolean,
  ) {}

  moved(): State {
    return new State(
      this.constructor_,
      this.funcInfos.moved(),
      this.segInfoMap.moved(),
      this.superCallees,
      this.winding,
      this.found.moved(),
      this.canBeBypassed,
      this.isRepeated,
    );
  }

  static default(): State {
    "use inline";
    return new State(
      /* constructor_ */ null,
      /* funcInfos */ new Vec<FuncInfo>(),
      /* segInfoMap */ HashMap.default2_2(OfU32),
      /* superCallees */ null,
      /* winding */ null,
      /* found */ new Vec<Expr>(),
      /* canBeBypassed */ false,
      /* isRepeated */ false,
    );
  }

  /** Returns the innermost code path, if it's one to check. */
  getConstructor(this: Pinned<State>): FuncInfo | null {
    "use inline";
    return this.funcInfos.length > 0 && this.funcInfos.room[this.funcInfos.length - 1].hasExtends
      ? this.funcInfos.room[this.funcInfos.length - 1]
      : null;
  }

  isCalledInSomePath(this: Pinned<State>, segment: Segment): boolean {
    if (!segment.isReachable()) return false;
    const finish = this.segInfoMap.lookUp(segment.id);
    return finish !== undefined && finish.called.inSomePaths;
  }

  isCalledInEveryPath(this: Pinned<State>, segment: Segment): boolean {
    if (!segment.isReachable()) return false;
    const finish = this.segInfoMap.lookUp(segment.id);
    return finish !== undefined && finish.called.inEveryPath;
  }

  seenPrevSegments(this: Pinned<State>, segment: Segment): Before {
    let any_: boolean = false;
    let inSomePaths: boolean = false;
    let inEveryPath: boolean = true;
    for (const prev of segment.prevSegments().all()) {
      if (this.segInfoMap.has(prev.id)) {
        any_ = true;
        const more = this.isCalledInSomePath(prev);
        inSomePaths ||= more;
        const more2 = this.isCalledInEveryPath(prev);
        inEveryPath &&= more2;
      }
    }
    const called = new Called(inEveryPath, inSomePaths);
    return new Before(any_, called);
  }

  /**
   * Marks the reachable current segments as having called `super()`. Returns the last one's id, and whether any of
   * them had already called it.
   */
  markCurrentSegments(this: Pinned<State>, codePath: CodePath): [u32 | null, boolean] {
    let last: u32 | null = null;
    let isDuplicate: boolean = false;
    for (const segment of codePath.currentSegments().all()) {
      if (segment.isReachable()) {
        const info = this.segInfoMap.lookUp(segment.id);
        if (info !== undefined) {
          isDuplicate ||= info.called.inSomePaths;
          info.called = new Called(true, true);
          last = segment.id;
        }
      }
    }
    return [last, isDuplicate];
  }
}
