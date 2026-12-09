"use on demand";
"use among threads";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, partitionPoint, pinned, sortPart } from "../../../../rust/vec.ts";
import { OfU32 } from "../../../common/manuals.ts";
import type { Func } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeEq } from "../../ast/node.ts";
import { PatTag } from "../../ast/pat.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import { StepKind } from "../../code-path/analyzer.ts";
import { type CodePath, EventKind, type Segment } from "../../code-path/index.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, NODE_TAGS_PAT, On, nodeTagsBitor, nodeTagsFromHirExprTag } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { DeclarationTag, Reference, Scope, ScopeKind, newDeclaration, referenceList, scopeTree, variables } from "../../semantic/index.ts";
import { OfVariableVariable, type Variable, VariableKindTag } from "../../semantic/variable.ts";
import { Span } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import { estreeSpan, isAssignmentTarget } from "../../utils/estree-compat.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow assignments that can lead to race conditions due to usage of `await` or `yield`. */
export class RequireAtomicUpdates implements Value {
  constructor(readonly allowProperties: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("require-atomic-updates", Kind.Problem).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  /**
   * Checks an async function or a generator, including the functions nested in it. An assigned value can be one of
   * those, and it's handled on exit from it.
   */
  checkFunction(func: Func, cx: Pinned<Cx<RequireAtomicUpdates, Pinned<State>>>): void {
    if (!cx.state.hasPauseIn(cx.base.file, func.span())) return;
    // Walk the scope chain, which is shorter than the ancestor chain.
    const scope = func.scope();
    if (scope !== null) {
      const iterator = pinned(scope.chain());
      let found: boolean = false;
      for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
        const node = it.node();
        if (node.kind === NodeKind.Func && !node.value.eq(func) && (node.value.isAsync() || node.value.isGenerator())) {
          found = true;
          break;
        }
      }
      if (found) return;
    }
    // ESLint exits the `ChainExpression` around an optional chain after the paths through it have joined, which is
    // after the exit from its outermost expression. The last of the join's events is only recognizable once a step
    // arrives that isn't one of them.
    let chain: Node | null = null;
    const iterator = pinned(func.codePathStepsLasting(nodeTagsBitor(NODE_TAGS_PAT, nodeTagsFromHirExprTag(ExprTag.Ident)), EXPRESSIONS));
    for (let step = iterator.next(); step !== null; step = iterator.next()) {
      done: {
        if (
          step.kind === StepKind.Event &&
          (step.value.kind === EventKind.SegmentStart ||
            step.value.kind === EventKind.SegmentEnd ||
            step.value.kind === EventKind.UnreachableSegmentStart ||
            step.value.kind === EventKind.UnreachableSegmentEnd)
        ) {
          const node = step.value.second;
          if (chain !== null && nodeEq(chain, node)) break done;
        }
        const chain2 = chain;
        chain = null;
        if (chain2 !== null) {
          this.onExpressionExit(chain2, cx);
          cx.state.segmentsAfterChain = null as Pinned<Vec<Segment>> | null;
        }
      }
      matched: {
        switch (step.kind) {
          case StepKind.Event: {
            const x = step.value;
            switch (x.kind) {
              case EventKind.CodePathStart: {
                const { first: path, second: node } = x;
                this.onCodePathStart(path, node, cx);
                break matched;
              }
              case EventKind.CodePathEnd: {
                const { first: path, second: node } = x;
                this.onCodePathEnd(path, node, cx);
                break matched;
              }
              case EventKind.SegmentStart: {
                const { first: segment, second: node } = x;
                this.onSegmentStart(segment, node, cx);
                break matched;
              }
              default:
                break matched;
            }
            unreachable();
          }
          case StepKind.Enter: {
            const node = step.value;
            this.onIdentifier(node, cx);
            break;
          }
          case StepKind.Exit: {
            const node = step.value;
            if (node.kind === NodeKind.Expr && node.value.isChainRoot()) {
              chain = node as Node | null;
              break;
            }
            const stepNode = step.value;
            this.onExpressionExit(stepNode, cx);
            break;
          }
        }
      }
      if (chain !== null)
        cx.state.segmentsAfterChain =
          cx.state.stack.length > 0 ? cx.state.stack.room[cx.state.stack.length - 1].codePath.currentSegments() : null;
    }
  }

  onCodePathStart(codePath: CodePath, node: Node, cx: Pinned<Cx<RequireAtomicUpdates, Pinned<State>>>): void {
    const scope = node.kind === NodeKind.Func && (node.value.isAsync() || node.value.isGenerator()) ? node.value.scope() : null;
    const referenceMap: Pinned<HashMap<u32, [Reference, Variable], typeof OfU32>> | null =
      scope !== null ? createReferenceMap(scope) : null;
    cx.state.stack.push(new Frame(codePath, referenceMap));
  }

  onCodePathEnd(given: CodePath, given2: Node, cx: Pinned<Cx<RequireAtomicUpdates, Pinned<State>>>): void {
    const state = cx.state;
    if (state.stack.length > 0) state.stack.pop();
    if (!state.stack.all().some(x => x.referenceMap !== null)) state.segmentInfo.clear();
  }

  onSegmentStart(segment: Segment, given: Node, cx: Pinned<Cx<RequireAtomicUpdates, Pinned<State>>>): void {
    const state = cx.state;
    if (!(state.stack.length > 0 && state.stack.room[state.stack.length - 1].referenceMap !== null)) return;
    const info = pinned(SegmentInfo.default());
    for (const prevSegment of segment.prevSegments().all()) {
      const prev = state.segmentInfo.get(prevSegment);
      if (prev !== null) {
        info.outdatedReadVariables.extendHashSet(prev.outdatedReadVariables);
        info.freshReadVariables.extendHashSet(prev.freshReadVariables);
      }
    }
    state.segmentInfo.insertSegment(segment, info);
  }

  onIdentifier(node: Node, cx: Pinned<Cx<RequireAtomicUpdates, Pinned<State>>>): void {
    const state = cx.state;
    const frame = state.stack.length > 0 ? state.stack.room[state.stack.length - 1] : null;
    if (!(frame !== null && frame.referenceMap !== null)) return;
    const codePath = frame.codePath;
    const referenceMap = frame.referenceMap;
    let start: u32;
    if (node.kind === NodeKind.Expr) {
      start = node.value.span().start;
    } else {
      if (node.kind === NodeKind.Pat && node.value.tag() === PatTag.Ident) start = node.value.span().start;
      else return;
    }
    const start2 = start;
    const finish = referenceMap.find(start2);
    if (finish === null) return;
    const reference = referenceMap.rows.values.room[finish][0];
    const variable = referenceMap.rows.values.room[finish][1];
    if (node.kind === NodeKind.Expr && node.value.isJsxTagName()) return;
    let isMemberAccess: boolean;
    if (node.kind === NodeKind.Expr) {
      const parent = node.value.parent();
      done2: {
        if (parent.kind === NodeKind.Expr) {
          const parent2 = parent.value;
          const tag = parent2.tag();
          if (tag === ExprTag.Dot || tag === ExprTag.Index) {
            isMemberAccess = true;
            break done2;
          }
        }
        isMemberAccess = false;
      }
    } else {
      isMemberAccess = false;
    }
    const writeExpr = getWriteExpr(reference);
    if (reference.isRead() && !(writeExpr !== null && isRightOfPlainAssignment(writeExpr))) {
      for (const segment of codePath.currentSegments().all()) {
        const info = state.segmentInfo.getMut(segment);
        if (info !== null) {
          info.freshReadVariables.insert(variable);
          // A variable that's freshly read again is no longer outdated.
          info.outdatedReadVariables.removeVariable(variable);
        }
      }
    }
    if (writeExpr !== null && assignmentOf(writeExpr) !== null && !isLocalVariableWithoutEscape(variable, isMemberAccess)) {
      state.assignmentReferences
        .getOrInsertWith(writeExpr, () => {
          return new Vec<[Reference, Variable]>(64);
        })
        .push([reference, variable]);
      // ESLint has a `JSXIdentifier` there.
      return;
    }
  }

  onExpressionExit(node: Node, cx: Pinned<Cx<RequireAtomicUpdates, Pinned<State>>>): void {
    const state = cx.state;
    const frame = state.stack.length > 0 ? state.stack.room[state.stack.length - 1] : null;
    if (!(frame !== null && frame.referenceMap !== null)) return;
    const codePath = frame.codePath;
    if (node.kind !== NodeKind.Expr) return;
    const e = node.value;
    const tag = e.tag();
    if (tag === ExprTag.Await || tag === ExprTag.Yield) {
      for (const segment of codePath.currentSegments().all()) {
        const info = state.segmentInfo.getMut(segment);
        if (info !== null) info.outdatedReadVariables.extend2Drain(info.freshReadVariables.drain());
      }
    }
    // `<T>e` is a `TSTypeAssertion`, which `:expression` doesn't match.
    if (state.assignmentReferences.isEmpty() || e.isAngleBracketAssertion()) return;
    const references = state.assignmentReferences.remove<Expr, Pinned<Vec<[Reference, Variable]>>>(e);
    if (references === null) return;
    const assignment = assignmentOf(e);
    if (assignment === null) return;
    const old = cx.state.segmentsAfterChain;
    cx.state.segmentsAfterChain = null;
    const segments = old !== null ? old : pinned(codePath.currentSegments());
    const all = references.all();
    for (const [reference, variable] of all) {
      const segments2 = segments.all();
      let found: boolean = false;
      for (const item of segments2) {
        const info = cx.state.segmentInfo.get(item);
        if (info !== null) {
          if (info.outdatedReadVariables.has(variable)) {
            found = true;
            break;
          }
        }
      }
      if (!found) continue;
      if (assignment.isLeftIdentifier && assignment.left.start === reference.ident().start) {
        cx.report(assignment.span, NON_ATOMIC_UPDATE).data("value", variable.getName()).drop();
      } else if (!this.allowProperties) {
        cx.report(assignment.span, NON_ATOMIC_OBJECT_UPDATE)
          .data("value", slice(cx.base.file, assignment.left))
          .data("object", variable.getName())
          .drop();
      }
    }
  }

  static new(options: Lasting<Json[]>): RequireAtomicUpdates {
    "use inline";
    return new RequireAtomicUpdates(objectBoolOr(optionsObject(options, 0), "allowProperties", false));
  }

  start(file: File): Pinned<State> | null {
    // Nothing can be outdated without an `await` or a `yield`.
    if (!file.hasExprsHirExprTagAndHirExprTag([ExprTag.Await, ExprTag.Yield])) return null;
    return State.default();
  }

  onFunc(func: Func, cx: Pinned<Cx<RequireAtomicUpdates, Pinned<State>>>): void {
    if ((func.isAsync() || func.isGenerator()) && func.hasBody()) this.checkFunction(func, cx);
  }
}

const NON_ATOMIC_UPDATE: Message = Message.new(
  "nonAtomicUpdate",
  "Possible race condition: `{{value}}` might be reassigned based on an outdated value of `{{value}}`.",
);

const NON_ATOMIC_OBJECT_UPDATE: Message = Message.new(
  "nonAtomicObjectUpdate",
  "Possible race condition: `{{value}}` might be assigned based on an outdated state of `{{object}}`.",
);

/** Collects the references in the function scope `scope`, excluding nested functions. */
function createReferenceMap(scope: Scope): HashMap<u32, [Reference, Variable], typeof OfU32> {
  const map = pinned(HashMap.default2<u32, [Reference, Variable], typeof OfU32>(OfU32));
  const scopes = pinned(new Vec<Scope>(96));
  scopes.push(scope);
  while (scopes.length > 0) {
    const scope = scopes.pop();
    const all = referenceList(scope.file).inScopes(scope.file, scope.id, scope.id);
    const list = referenceList(scope.file).all.all();
    for (const item of all) {
      const reference = new Reference(scope.file, list[item]);
      const variable = reference.variable();
      if (variable === null) continue;
      map.insert(reference.ident().start, [reference, variable]);
    }
    const { file, id } = scope;
    const scopes2 = scopeTree(file).scopes;
    const next = (id + 1) >>> 0;
    const last = scope.data().last;
    let next2: u32 = next;
    const next3 = (): Scope | null => {
      while (next2 <= last) {
        const child = next2;
        if (child >= scopes2.length) return null;
        const data = scopes2.room[child];
        next2 = (data.last + 1) >>> 0;
        if (data.parent === id) return Scope.new(file, child);
      }
      return null;
    };
    for (let item = next3(); item !== null; item = next3()) {
      if (item.kind() === ScopeKind.Function) continue;
      scopes.push(item);
    }
  }
  return map.moved();
}

/** Returns the assigned expression. For the `a` of `a.b = c`, which is a read, that's `c`. */
function getWriteExpr(reference: Reference): Expr | null {
  const writeExpr = reference.writeExpr();
  if (writeExpr !== null) return writeExpr;
  const expr = reference.expr();
  if (expr === null) return null;
  let node = expr;
  for (;;) {
    const nodeParent = node.parent();
    if (nodeParent.kind !== NodeKind.Expr) return null;
    const parent = nodeParent.value;
    const kind = parent.kind();
    switch (kind.kind) {
      case ExprKindTag.Assign: {
        const { target, value } = kind;
        if (target.eq2(node) && !isAssignmentTarget(parent)) return value;
        break;
      }
      case ExprKindTag.Dot:
        if (kind.obj.eq2(node) && !parent.isChainRoot()) {
          node = parent;
          continue;
        }
        break;
      case ExprKindTag.Index:
        if (kind.obj.eq2(node) && !parent.isChainRoot()) {
          node = parent;
          continue;
        }
        break;
    }
    return null;
  }
}

/** `writeExpr.parent.operator === "="` */
function isRightOfPlainAssignment(writeExpr: Expr): boolean {
  const parent = writeExpr.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.Assign && kind.op === 255 && kind.value.eq2(writeExpr)) return true;
  }
  return false;
}

/**
 * The ESLint node that has an expression as its `right`: an `AssignmentExpression`, an `AssignmentPattern`, a
 * `ForInStatement` or a `ForOfStatement`.
 */
class Assignment implements Value {
  constructor(
    readonly span: Span,
    readonly left: Span,
    readonly isLeftIdentifier: boolean,
  ) {}
}

function assignmentOf(right: Expr): Assignment | null {
  const parent = right.parent();
  switch (parent.kind) {
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Assign) {
        const target = kind.target;
        if (kind.value.eq2(right)) return new Assignment(parent2.span(), target.span(), target.tag() === ExprTag.Ident);
      }
      return null;
    }
    case NodeKind.Param: {
      const param = parent.value;
      if (param.default()?.eq2(right) === true) {
        const pat = param.pat();
        return new Assignment(
          Span.new(pat.span().start, right.outerSpan().end),
          estreeSpan({ kind: NodeKind.Pat, value: pat }),
          pat.tag() === PatTag.Ident,
        );
      }
      break;
    }
    case NodeKind.PatProp: {
      const property = parent.value;
      if (property.default()?.eq2(right) === true) {
        const pat = property.value();
        return new Assignment(
          Span.new(pat.span().start, right.outerSpan().end),
          estreeSpan({ kind: NodeKind.Pat, value: pat }),
          pat.tag() === PatTag.Ident,
        );
      }
      break;
    }
    case NodeKind.PatElem: {
      const element = parent.value;
      const pat = element.pat();
      return pat !== null
        ? new Assignment(
            Span.new(pat.span().start, right.outerSpan().end),
            estreeSpan({ kind: NodeKind.Pat, value: pat }),
            pat.tag() === PatTag.Ident,
          )
        : null;
    }
    case NodeKind.Stmt: {
      const statement = parent.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.ForIn) {
        const left = kind.left;
        if (kind.expr.eq2(right)) {
          const leftKind = left.kind();
          let left2: Span;
          let isLeftIdentifier: boolean;
          if (leftKind.kind === StmtKindTag.Expr) {
            const target = leftKind.value;
            left2 = target.span();
            isLeftIdentifier = target.tag() === ExprTag.Ident;
          } else {
            left2 = left.span();
            isLeftIdentifier = false;
          }
          return new Assignment(statement.span(), left2, isLeftIdentifier);
        }
      }
      if (kind.kind === StmtKindTag.ForOf) {
        const left = kind.left;
        if (kind.expr.eq2(right)) {
          const leftKind = left.kind();
          let left2: Span;
          let isLeftIdentifier: boolean;
          if (leftKind.kind === StmtKindTag.Expr) {
            const target = leftKind.value;
            left2 = target.span();
            isLeftIdentifier = target.tag() === ExprTag.Ident;
          } else {
            left2 = left.span();
            isLeftIdentifier = false;
          }
          return new Assignment(statement.span(), left2, isLeftIdentifier);
        }
      }
      return null;
    }
  }
  return null;
}

/** True if the variable can only be observed within the function that declares it. */
function isLocalVariableWithoutEscape(variable: Variable, isMemberAccess: boolean): boolean {
  // Any other kind of variable isn't declared in the function that references it.
  const kind = variable.kind;
  if (kind.kind !== VariableKindTag.Declared) return false;
  const symbol = kind.value;
  let holds = isMemberAccess;
  if (holds) {
    const file = symbol.file;
    const variable = symbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    holds = all.some(x => {
      const def = newDeclaration(file, x);
      return def.kind === DeclarationTag.Param;
    });
  }
  if (holds) return false;
  const functionScope = symbol.scope().variableScope();
  const all = referenceList(symbol.file).ofVariable(symbol.index);
  const list = referenceList(symbol.file).all.all();
  return all.every(x => new Reference(symbol.file, list[x]).scope().variableScope().eq2(functionScope));
}

export class SegmentInfo implements Value {
  constructor(
    readonly outdatedReadVariables: Inline<Pinned<HashSet<Variable, typeof OfVariableVariable>>>,
    readonly freshReadVariables: Inline<Pinned<HashSet<Variable, typeof OfVariableVariable>>>,
  ) {}

  moved(): SegmentInfo {
    return new SegmentInfo(this.outdatedReadVariables.moved(), this.freshReadVariables.moved());
  }

  become(this: Pinned<SegmentInfo>, other: SegmentInfo): void {
    this.outdatedReadVariables.become(other.outdatedReadVariables);
    this.freshReadVariables.become(other.freshReadVariables);
  }

  swapWith(this: Pinned<SegmentInfo>, other: Pinned<SegmentInfo>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  static default(): SegmentInfo {
    "use inline";
    return new SegmentInfo(HashSet.default2(OfVariableVariable), HashSet.default2(OfVariableVariable));
  }
}

class Frame implements Value {
  constructor(
    readonly codePath: CodePath,
    /** Only set for an async function or a generator. */
    readonly referenceMap: Pinned<HashMap<u32, [Reference, Variable], typeof OfU32>> | null,
  ) {}
}

export class State implements Value {
  constructor(
    readonly stack: Inline<Pinned<Vec<Frame>>>,
    /** For the reachable segments of async functions and generators. */
    readonly segmentInfo: Inline<Pinned<IdMap<Segment, Pinned<SegmentInfo>, Records<SegmentInfo>>>>,
    /** The current segments at the point where ESLint exits the `ChainExpression` being handled. */
    public segmentsAfterChain: Pinned<Vec<Segment>> | null,
    /** Keyed by the assigned expression: the references to verify once it has been evaluated. */
    readonly assignmentReferences: Inline<Pinned<IdMap<Expr, Pinned<Vec<[Reference, Variable]>>>>>,
    /** The start offsets of the file's `await` and `yield` expressions, in ascending order. */
    public pauses: Pinned<Vec<u32>> | null,
  ) {}

  moved(): State {
    return new State(this.stack.moved(), this.segmentInfo.moved(), this.segmentsAfterChain, this.assignmentReferences.moved(), this.pauses);
  }

  static default(): State {
    "use inline";
    return new State(
      /* stack */ new Vec<Frame>(),
      IdMap.default(() => HashMap.default2_2<u32, Pinned<SegmentInfo>, typeof OfU32>(OfU32)),
      /* segmentsAfterChain */ null,
      /* assignmentReferences */ IdMap.default(() => HashMap.default2<u32, Pinned<Vec<[Reference, Variable]>>, typeof OfU32>(OfU32)),
      /* pauses */ null,
    );
  }

  hasPauseIn(this: Pinned<State>, file: File, span: Span): boolean {
    if (this.pauses === null) {
      const all = file.exprsOf(ExprTag.Await);
      const exprsOf = file.exprsOf(ExprTag.Yield);
      const starts = pinned(new Vec<u32>());
      for (const item of all) starts.push(groupedExpr(file, item).span().start);
      for (const item of exprsOf) starts.push(groupedExpr(file, item).span().start);
      sortPart(starts.room, 0, starts.length, (x, y) => orderOf(x, y));
      this.pauses = starts;
    }
    const pauses = this.pauses;
    const at = partitionPoint(pauses.room, 0, pauses.length, given => given < span.start);
    const first = at < pauses.length ? pauses.room[at] : null;
    return first !== null && first < span.end;
  }
}

/** The tags that `:expression` matches. */
const EXPRESSIONS: Lasting<ExprTag[]> = [
  ExprTag.Ident,
  ExprTag.This,
  ExprTag.Null,
  ExprTag.True,
  ExprTag.False,
  ExprTag.Number,
  ExprTag.String,
  ExprTag.BigInt,
  ExprTag.Regex,
  ExprTag.Template,
  ExprTag.TaggedTemplate,
  ExprTag.Array,
  ExprTag.Object,
  ExprTag.Fn,
  ExprTag.Class,
  ExprTag.Dot,
  ExprTag.Index,
  ExprTag.Call,
  ExprTag.New,
  ExprTag.Unary,
  ExprTag.Binary,
  ExprTag.Assign,
  ExprTag.Cond,
  ExprTag.Await,
  ExprTag.Yield,
  ExprTag.As,
  ExprTag.Satisfies,
  ExprTag.AsConst,
  ExprTag.NonNull,
  ExprTag.Instantiation,
  ExprTag.ImportCall,
  ExprTag.ImportMeta,
  ExprTag.NewTarget,
];
