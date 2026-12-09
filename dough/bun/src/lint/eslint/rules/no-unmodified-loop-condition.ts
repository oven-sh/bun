"use on demand";
"use among threads";
import { holdsFor, orderOf } from "../../../../rust/core.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Records, partitionOfRecords } from "../../../../rust/records.ts";
import { Pulled, Vec, mappedList, partitionPoint, pinned, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { sortSliceByKey, sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32AndOptionUsizeAndBoolAndBoolCmpOrd2, u32AndU32CmpOrd2, u32Cmp } from "../../../common/answers.ts";
import type { Func } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { nodeAsExpr, nodeAsFunc, nodeAsStmt, nodeEq } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind, nodeForEachChild } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  declarationIsCatchParameter,
  declarationNode,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { IdMap, IdSet } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { estreeParent, estreeSpan, estreeTypeName, isAssignmentTarget } from "../../utils/estree-compat.ts";
import { type Entry, EntryKind, HashMap, type VacantEntry } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, FnKind, UnOp, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Disallow unmodified loop conditions. */
export class NoUnmodifiedLoopCondition implements Value {
  constructor(readonly checkConditionalExpressions: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-unmodified-loop-condition", Kind.Problem).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.While, StmtTag.DoWhile, StmtTag.For]).finish();
  }

  /** Walks up from `node`. `child` is the child the walk came from. */
  lookAbove(child: Node, node: Node, isOxlint: boolean): Above {
    let group: Expr | null = null;
    let isInConditional: boolean = false;
    for (;;) {
      const nodeType = estreeTypeName(node);
      const isEnd = isSentinel(nodeType) && !(isOxlint && oxlintLooksThrough(node));
      if (isEnd || node.kind === NodeKind.File) {
        const it = nodeAsStmt(node);
        let statement: Stmt | null;
        if (it !== null) {
          const kind = it.kind();
          const test =
            kind.kind === StmtKindTag.While || kind.kind === StmtKindTag.DoWhile
              ? kind.test
              : kind.kind === StmtKindTag.For
                ? kind.test
                : null;
          statement = isEnd && test !== null && nodeEq({ kind: NodeKind.Expr, value: test }, child) ? it : null;
        } else {
          statement = null;
        }
        return new Above(statement, group, isInConditional);
      }
      done: {
        if (nodeType === "BinaryExpression" || (!this.checkConditionalExpressions && nodeType === "ConditionalExpression")) {
          const expression = nodeAsExpr(node);
          if (expression !== null) {
            group = expression as Expr | null;
            break done;
          }
        }
        if (nodeType === "ConditionalExpression") isInConditional = true;
      }
      child = node as Node;
      node = estreeParent(node);
    }
  }

  /** ESLint's `toLoopCondition`. */
  toLoopCondition(reference: Reference, state: Pinned<State>, functions: Pinned<Functions>): Condition | null {
    // oxlint ignores references in types.
    if (reference.isInit() || (state.isOxlint && !reference.isValue())) return null;
    const child = reference.node();
    // The name is part of this node.
    const node = child.kind === NodeKind.Expr || child.kind === NodeKind.Pat ? estreeParent(child) : child;
    const lookAbove = this.lookAbove(child, node, state.isOxlint);
    const statement = lookAbove.statement;
    const group = lookAbove.group;
    const isInConditional = lookAbove.isInConditional;
    if (statement === null) return null;
    // Only the outermost group needs checking: anything dynamic in an inner group is also inside the outer one.
    const isOxlint = state.isOxlint;
    const isDynamic =
      group !== null &&
      holdsFor(
        state.isDynamic.ids.getOrInsertWithVec(group.id, () => hasDynamicExpressions(group, isOxlint)),
        to => aimed(to),
      );
    // An undefined name isn't a variable. For oxlint the file has to declare it.
    if (isDynamic || (reference.symbol() === null && (isOxlint || reference.global() === null))) return null;
    const kind = statement.kind();
    const init = kind.kind === StmtKindTag.For ? kind.init : null;
    return new Condition(
      reference,
      group,
      /* inside */ statement.span(),
      /* outside */ init !== null ? estreeSpan({ kind: NodeKind.Stmt, value: init }) : null,
      functions.enclosingId({ kind: NodeKind.Stmt, value: statement }),
      /* isModified */ false,
      isInConditional,
    );
  }

  static new(options: Lasting<Json[]>): NoUnmodifiedLoopCondition {
    "use inline";
    return new NoUnmodifiedLoopCondition(objectBoolOr(optionsObject(options, 0), "checkConditionalExpressions", false));
  }

  start(file: File): Pinned<State> | null {
    return new State(
      new Vec<Span>(),
      IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
      file.language.isOxlint,
    );
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoUnmodifiedLoopCondition, Pinned<State>>>): void {
    const kind = statement.kind();
    const test =
      kind.kind === StmtKindTag.While || kind.kind === StmtKindTag.DoWhile ? kind.test : kind.kind === StmtKindTag.For ? kind.test : null;
    const span = test !== null ? test.span() : null;
    if (span !== null) cx.state.tests.push(span);
  }

  finish(cx: Pinned<Cx<NoUnmodifiedLoopCondition, Pinned<State>>>): void {
    const self = this;
    const spans = pinned(cx.state.tests.taken());
    if (spans.length === 0) return;
    sortSliceUnstableByKey(spans.all(), it => it.start, u32Cmp);
    // Only references in a loop's test matter.
    const conditions = pinned(new Vec<Condition>());
    const isOxlint = cx.state.isOxlint;
    const functions = pinned(new Functions(isOxlint, AncestorMemo.default(), AncestorMemo.default()));
    // A test can be nested in another, so skip the part already visited.
    let end: u32 = 0;
    for (const test of spans.all()) {
      const span = Span.new(Math.max(test.start, end), test.end);
      const list = referenceList(cx.base.file).all.all();
      const rest = subarray(
        list,
        partitionOfRecords(list, 0, list.length, it => it.pos < span.start),
      );
      const within = subarray(
        rest,
        0,
        partitionOfRecords(rest, 0, rest.length, it => it.pos < span.end),
      );
      for (const item of within) {
        const reference = new Reference(cx.base.file, item);
        const loopCondition = self.toLoopCondition(reference, cx.state, functions);
        if (loopCondition !== null) conditions.push(loopCondition);
      }
      end = Math.max(end, test.end);
    }
    const modifiedGroups = pinned(IdSet.new<Expr>());
    const symbolModifiers = pinned(
      IdMap.default<SemanticSymbol, Pinned<Modifiers>, Records<Modifiers>>(() =>
        HashMap.default2_2<u32, Pinned<Modifiers>, typeof ManualsOfU32>(ManualsOfU32),
      ),
    );
    const globalModifiers = pinned(HashMap.default2_2<Name, Pinned<Modifiers>, typeof OfNameName>(OfNameName));
    const conditions2 = conditions.all();
    for (let i = 0; i < conditions2.length; i++) {
      const symbol = conditions2[i].reference.symbol();
      if (symbol !== null && !symbol.hasWrites()) continue;
      let modifiers: Pinned<Modifiers>;
      if (symbol !== null) {
        modifiers = symbolModifiers.getOrInsertWithSymbol(symbol, () => {
          const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
          const list = referenceList(symbol.file).all.all();
          return Modifiers.new(
            new Pulled<Reference>(
              [],
              (function* (): Generator<Reference> {
                for (const item of ofVariable) yield new Reference(symbol.file, list[item]);
              })(),
            ),
            functions,
          );
        });
      } else {
        const name = conditions2[i].reference.getName();
        const entry: Entry<
          Name,
          Pinned<Modifiers>,
          VacantEntry<Name, Pinned<Modifiers>, Records<Modifiers>>,
          Records<Modifiers>
        > = globalModifiers.entry(name);
        let modifiers2: Pinned<Modifiers>;
        if (entry.kind === EntryKind.Occupied) {
          const it = entry.value;
          modifiers2 = it.rows.values.room[it.at];
        } else {
          const it = entry.value;
          const name2 = name.bytes();
          const unresolvedNamed = referenceList(cx.base.file).unresolvedNamed(cx.base.file.atoms.intern(name2));
          const list = referenceList(cx.base.file).all.all();
          modifiers2 = it.insert(
            Modifiers.new(
              new Pulled<Reference>(
                [],
                (function* (): Generator<Reference> {
                  for (const item of unresolvedNamed) yield new Reference(cx.base.file, list[item]);
                })(),
              ),
              functions,
            ),
          );
        }
        modifiers = modifiers2;
      }
      const next = conditions2[i].hasModifierInLoop(modifiers, functions);
      conditions2[i] = conditions2[i].withIsModified(next);
      if (conditions2[i].isModified) {
        const group = conditions2[i].group;
        if (group !== null) modifiedGroups.insert(group);
      }
    }
    // A group is fine if anything in it is modified.
    conditions.retain(it => {
      return !it.isModified && !(it.group !== null && modifiedGroups.contains(it.group));
    });
    if (isOxlint) {
      // oxlint reports a variable once per loop: at a reference outside any group if there is one, otherwise at
      // the first.
      sortSliceByKey(
        conditions.all(),
        (it: Condition): [[u32, usize | null], boolean, boolean] => {
          const start = it.inside.start;
          const symbol2 = it.reference.symbol();
          return [[start, symbol2 !== null ? symbol2.index : null], it.isInConditional, it.group !== null];
        },
        u32AndOptionUsizeAndBoolAndBoolCmpOrd2,
      );
      let last: [u32, usize | null] | null = null as [u32, usize | null] | null;
      conditions.retain(it => {
        if (it.isInConditional) return true;
        const start = it.inside.start;
        const symbol2 = it.reference.symbol();
        const old = last;
        last = [start, symbol2 !== null ? symbol2.index : null];
        const start2 = it.inside.start;
        const symbol3 = it.reference.symbol();
        return !(old !== null && old[0] === start2 && old[1] === (symbol3 !== null ? symbol3.index : null));
      });
    }
    for (const condition of conditions.all()) {
      cx.reportReference(condition.reference, LOOP_CONDITION_NOT_MODIFIED).data("name", condition.reference.getName()).drop();
    }
  }
}

const LOOP_CONDITION_NOT_MODIFIED: Message = Message.new("loopConditionNotModified", "'{{name}}' is not modified in this loop.");

/** ESLint's `SENTINEL_PATTERN`, tested against a `node.type`. */
function isSentinel(nodeType: string): boolean {
  return SUFFIXES.some(x => nodeType.endsWith(x));
}

const SUFFIXES: Lasting<string[]> = [
  "CallExpression",
  "ClassExpression",
  "FunctionExpression",
  "MemberExpression",
  "NewExpression",
  "YieldExpression",
  "Statement",
  "Declaration",
];

/** ESLint's `LoopConditionInfo`. */
class Condition implements Value {
  constructor(
    readonly reference: Reference,
    /** The outermost `BinaryExpression` or `ConditionalExpression` that contains the reference. */
    readonly group: Expr | null,
    /** The loop. */
    readonly inside: Span,
    /** The `init` of a `for`. */
    readonly outside: Span | null,
    /** The result of `Functions.enclosingId` for the loop. */
    readonly function_: u32,
    readonly isModified: boolean,
    /** True if it's in a conditional expression and `checkConditionalExpressions` is on. */
    readonly isInConditional: boolean,
  ) {}

  withIsModified(value: boolean): Condition {
    "use inline";
    return new Condition(
      this.reference,
      this.group,
      this.inside,
      this.outside,
      this.function_,
      /* isModified */ value,
      this.isInConditional,
    );
  }

  /** ESLint's `isInLoop`, for any of `sorted`. */
  isAnyInLoop(sorted: Lasting<[u32, Span][]>): boolean {
    const span = this.inside;
    const from = partitionPoint(sorted, 0, sorted.length, it => {
      const x = it[0];
      const start = it[1].start;
      return (orderOf(x, this.function_) || orderOf(start, span.start)) < 0;
    });
    const to = partitionPoint(sorted, 0, sorted.length, it => {
      const x = it[0];
      const end = it[1].end;
      return (orderOf(x, this.function_) || orderOf(end, span.end)) <= 0;
    });
    const span2 = this.outside;
    const outside: [usize, usize] =
      span2 !== null
        ? [
            partitionPoint(sorted, 0, sorted.length, it => {
              const x = it[0];
              const start = it[1].start;
              return (orderOf(x, this.function_) || orderOf(start, span2.start)) < 0;
            }),
            partitionPoint(sorted, 0, sorted.length, it => {
              const x = it[0];
              const end = it[1].end;
              return (orderOf(x, this.function_) || orderOf(end, span2.end)) <= 0;
            }),
          ]
        : [0, 0];
    return from < to && (from < outside[0] || outside[1] < to);
  }

  /**
   * ESLint's `hasModifierInLoop`, for any of the modifiers: it's in the loop, or in a function declaration that the
   * loop references.
   */
  hasModifierInLoop(modifiers: Pinned<Modifiers>, functions: Pinned<Functions>): boolean {
    "use inline";
    return this.isAnyInLoop(modifiers.writes.all()) || this.isAnyInLoop(modifiers.withCalls(functions));
  }
}

/** Memos for finding a node's enclosing function. */
class Functions implements Value {
  constructor(
    readonly isOxlint: boolean,
    readonly nearest: Inline<Pinned<AncestorMemo<Func>>>,
    /** The function declaration enclosing a node. */
    readonly declarations: Inline<Pinned<AncestorMemo<Func>>>,
  ) {}

  /**
   * Returns an ID for the function that `node` is in, or 0 outside a function. oxlint doesn't count code in a
   * function nested in a loop as part of the loop. A static block isn't a function. Always 0 for ESLint.
   */
  enclosingId(this: Pinned<Functions>, node: Node): u32 {
    if (!this.isOxlint) return 0;
    const function_ = this.nearest.find(node, (given, it) => {
      const func = nodeAsFunc(it);
      return func !== null && func.kind() !== FnKind.StaticBlock ? func : null;
    });
    return function_ !== null ? (function_.span().start + 1) >>> 0 : 0;
  }

  sorted(this: Pinned<Functions>, references: Lasting<Reference[]>): Vec<[u32, Span]> {
    const sorted2 = mappedList<Reference, [u32, Span]>(references, item => [this.enclosingId(item.node()), item.spannedSpan()]);
    sortSliceUnstableByKey<[u32, Span], [u32, u32]>(sorted2.all(), it => [it[0], it[1].start], u32AndU32CmpOrd2);
    return sorted2.moved();
  }
}

/** The writes to a variable, and the calls that may write to it. */
export class Modifiers implements Value {
  constructor(
    /** The references that write to it. */
    readonly all: Inline<Pinned<Vec<Reference>>>,
    readonly writes: Inline<Pinned<Vec<[u32, Span]>>>,
    /**
     * The references to the function declarations that contain one of the writes. Computed the first time a loop has
     * none of `writes` in it.
     */
    public calls: Pinned<Vec<[u32, Span]>> | null,
  ) {}

  moved(): Modifiers {
    return new Modifiers(this.all.moved(), this.writes.moved(), this.calls);
  }

  become(this: Pinned<Modifiers>, other: Modifiers): void {
    this.all.become(other.all);
    this.writes.become(other.writes);
    this.calls = other.calls;
  }

  swapWith(this: Pinned<Modifiers>, other: Pinned<Modifiers>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  static new(references: Pulled<Reference>, functions: Pinned<Functions>): Modifiers {
    const all = pinned(new Vec<Reference>());
    while (!!references.has()) {
      const reference = references.take();
      if (!isWriteReference(reference, functions.isOxlint)) continue;
      all.push(reference);
    }
    const writes = pinned(functions.sorted(all.all()));
    return new Modifiers(all.moved(), writes.moved(), null);
  }

  withCalls(this: Pinned<Modifiers>, functions: Pinned<Functions>): Lasting<[u32, Span][]> {
    const all = this.all;
    if (this.calls === null) {
      const calls = pinned(new Vec<Reference>());
      const seen = pinned(IdSet.new<SemanticSymbol>());
      for (const modifier of all.all()) {
        const declaration = functions.declarations.find(modifier.node(), (given, it) => {
          const func = nodeAsFunc(it);
          return func !== null && func.kind() === FnKind.Decl && func.hasBody() ? func : null;
        });
        const name = declaration !== null ? declaration.getName() : null;
        if (name !== null) {
          const parent = modifier.scope().parent();
          const variable = parent !== null ? parent.resolveName(name.name) : null;
          if (variable !== null && seen.insert(variable)) {
            // oxlint requires the function to be called.
            const ofVariable = referenceList(variable.file).ofVariable(variable.index);
            const list = referenceList(variable.file).all.all();
            for (const item of ofVariable) {
              const reference = new Reference(variable.file, list[item]);
              if (!(!functions.isOxlint || isInvocation(reference))) continue;
              calls.push(reference);
            }
          }
        }
      }
      this.calls = functions.sorted(calls.all());
    }
    return this.calls.all();
  }
}

/** oxlint's `is_function_invocation_reference` */
function isInvocation(reference: Reference): boolean {
  const expr = reference.expr();
  if (expr === null) return false;
  if (!!expr.isParenthesized()) return false;
  const parent = expr.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    let holds: boolean;
    switch (kind.kind) {
      case ExprKindTag.Call: {
        const call = kind.value;
        if (call.callee().eq2(expr)) {
          holds = true;
          break;
        }
        holds = false;
        break;
      }
      case ExprKindTag.New: {
        const call = kind.value;
        if (call.callee().eq2(expr)) {
          holds = true;
          break;
        }
        holds = false;
        break;
      }
      case ExprKindTag.TaggedTemplate: {
        const call = kind.value;
        if (call.callee().eq2(expr)) {
          holds = true;
          break;
        }
        holds = false;
        break;
      }
      default:
        holds = false;
    }
    if (holds) return true;
  }
  return false;
}

/**
 * The result of `lookAbove`, which walks from a node up to the nearest sentinel: a call, function, statement and so
 * on.
 */
class Above implements Value {
  constructor(
    /** The loop whose test the node is in. */
    readonly statement: Stmt | null,
    /** The outermost `BinaryExpression` or `ConditionalExpression` that the node is, or is in. */
    readonly group: Expr | null,
    /** `Condition.isInConditional` */
    readonly isInConditional: boolean,
  ) {}
}

export class State implements Value {
  constructor(
    /** The tests of the loops. */
    readonly tests: Inline<Pinned<Vec<Span>>>,
    /** Caches `hasDynamicExpressions`. */
    readonly isDynamic: Inline<Pinned<IdMap<Expr, boolean>>>,
    readonly isOxlint: boolean,
  ) {}

  moved(): State {
    return new State(this.tests.moved(), this.isDynamic.moved(), this.isOxlint);
  }
}

/**
 * ESLint's `isWriteReference`. Only a `var`'s initializer counts, because it runs again in each iteration of an
 * enclosing loop. In oxc, a declaration's initializer doesn't create a reference.
 */
function isWriteReference(reference: Reference, isOxlint: boolean): boolean {
  if (reference.isInit()) {
    if (isOxlint) return false;
    const it = reference.symbol();
    if (it === null) return false;
    const file = it.file;
    const variable = it.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const file2 = it.file;
    const variable2 = it.variable();
    const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
    let first: Declaration | null = null;
    for (const decl of decls) {
      first = newDeclaration(file2, decl);
      break;
    }
    if (first === null) return false;
    const semanticDeclaration = first;
    if (!(semanticDeclaration.kind === DeclarationTag.Var && !declarationIsCatchParameter(semanticDeclaration))) return false;
    const node2 = declarationNode(semanticDeclaration);
    if (!(node2 !== null && node2.kind === NodeKind.VarDecl && node2.value.varKind() === VarKind.Var)) return false;
  }
  return reference.isWrite();
}

/**
 * oxlint doesn't stop at a call or member expression that's the root of an optional chain, or at a member expression
 * that's written to.
 */
function oxlintLooksThrough(node: Node): boolean {
  const expr = nodeAsExpr(node);
  if (expr === null) return false;
  const tag = expr.tag();
  if (tag === ExprTag.Call) return expr.isChainRoot();
  if (tag === ExprTag.Dot || tag === ExprTag.Index) {
    if (expr.isChainRoot() || isAssignmentTarget(expr)) return true;
    const parent = expr.parent();
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (
        kind.kind === ExprKindTag.Unary &&
        (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec)
      ) {
        return true;
      }
    }
    return false;
  }
  return false;
}

/** ESLint's `hasDynamicExpressions`. */
function hasDynamicExpressions(root: Expr, isOxlint: boolean): boolean {
  const stack = pinned(vecOf<Node>([{ kind: NodeKind.Expr, value: root }]));
  while (stack.length > 0) {
    const node = stack.pop();
    const typeName = estreeTypeName(node);
    if (
      (typeName === "CallExpression" ||
        typeName === "MemberExpression" ||
        typeName === "NewExpression" ||
        typeName === "TaggedTemplateExpression" ||
        typeName === "YieldExpression") &&
      !(isOxlint && oxlintLooksThrough(node))
    )
      return true;
    if (!(typeName === "ArrowFunctionExpression" || typeName === "ClassExpression" || typeName === "FunctionExpression")) {
      nodeForEachChild(node, child => {
        stack.push(child);
      });
    }
  }
  return false;
}
