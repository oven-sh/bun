"use on demand";
"use among threads";
import { Ref, holdsFor, isSomeAnd, orderOf, unreachable } from "../../../../rust/core.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { defined } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, chunkByList, filled, partitionPoint, pinned, sortPart, vecOf } from "../../../../rust/vec.ts";
import { subarray, u64 } from "dough";
import { sortSliceByKey, sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp, usizeAndBoolCmpOrd2 } from "../../../common/answers.ts";
import { ownNext_2 } from "../../../common/traits.ts";
import { type Class, Func, ImportEqualsTargetKind, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter as AstIter, type List, body as astBody } from "../../ast/index.ts";
import type { Name, OfNameName } from "../../ast/name.ts";
import { nodeAncestors, nodeEq, nodeFile, nodeParent, nodeSpan } from "../../ast/node.ts";
import { Case, Stmt, type StmtKind, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind, OfAstNodeNode } from "../../ast/walk.ts";
import { StepKind } from "../../code-path/analyzer.ts";
import { type CodePath, CurrentSegments, EventKind, type Segment, startsCodePath, stepsOfCodePath } from "../../code-path/index.ts";
import type { Cx } from "../../context.ts";
import {
  collectSortedByKey3,
  collectSortedByKey_AstNodeNodeU32AndReverseU32DifferenceAstNodep0cbk9,
  collectSortedByKey_AstNodeNodeU32AndReverseU32HashSetHashSetAst39hys0,
} from "../../index.ts";
import { ModuleRecord } from "../../oxlint/module-record.ts";
import {
  Kind,
  Message,
  Meta,
  NODE_TAGS_EXPORT_SPEC,
  NODE_TAGS_VAR_DECL,
  On,
  nodeTagsBitor,
  nodeTagsFromHirExprTag,
  nodeTagsFromStmtStmtTag,
} from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  DECLARATION_KINDS_CATCH_CLAUSE,
  DECLARATION_KINDS_CLASS_NAME,
  type Declaration,
  DeclarationTag,
  Reference,
  type Scope,
  ScopeKind,
  SemanticSymbol,
  declarationIsCatchParameter,
  declarationNode,
  declarationParent,
  newDeclaration,
  nodeScope,
  referenceAt,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { VariableKindTag } from "../../semantic/variable.ts";
import { lineOf, mentionsBit } from "../../source.ts";
import { Span, span } from "../../span.ts";
import { ARGUMENTS_BIT } from "../../tables.ts";
import { IdSet } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isLiteral } from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { isTypeOnlyReference } from "../../utils/ts-scope/is-type-only-reference.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { Difference, HashSet, Iter as SetIter } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag, FLAGS_EXPORT, UnOp, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow variable assignments when the value is not used. */
export class NoUselessAssignment implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-useless-assignment", Kind.Problem).recommended().reportsAtTheEnd().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().symbols().finish();
  }

  checkVariable(variable: SemanticSymbol, cx: Pinned<Cx<NoUselessAssignment, Pinned<State>>>): void {
    if (!variable.hasWrites() || !variable.hasReads() || oxlintSkips(variable)) return;
    const ref = new Ref<Pinned<HashMap<Name, Span, typeof OfNameName>> | null>(cx.state.exported);
    const result = oxlintTreatsAsExported(variable, ref);
    cx.state.exported = ref.value;
    if (result) return;
    // Fast path: nearly every variable is a name with an initializer that's never assigned again.
    if (!variable.hasModifyingReferences() && variable.declarationCount() === 1) {
      const file = variable.file;
      const variable2 = variable.variable();
      const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
      const variableFile = variable.file;
      const variable3 = variable.variable();
      const decls: Lasting<Decl[]> = variable3 !== null ? variables(variableFile).declarationsOf(variable3) : [];
      let declaration: Declaration | null = null;
      for (const decl of decls) {
        declaration = newDeclaration(variableFile, decl);
        break;
      }
      if (declaration !== null && declaration.kind === DeclarationTag.Var) {
        const name = declaration.value;
        const parent = name.parent();
        const parentNode: Node | null = parent.kind === NodeKind.VarDecl ? parent : declarationNode(declaration);
        if (parentNode !== null && parentNode.kind === NodeKind.VarDecl) {
          const declarator = parentNode.value;
          if (isReadAfterDeclarator(variable, declarator, cx.state.evaluatedIn)) return;
        }
      }
    }
    if ((variable.declarationKinds() & DECLARATION_KINDS_CLASS_NAME) !== DECLARATION_KINDS_CLASS_NAME) {
      NoUselessAssignment.checkBinding(Binding.outer(variable), cx);
      return;
    }
    const bindings = pinned(new Vec<Binding>(64));
    bindings.push(Binding.outer(variable));
    const all = referenceList(variable.file).ofVariable(variable.index);
    const list = referenceList(variable.file).all.all();
    for (const item of all) {
      const reference = new Reference(variable.file, list[item]);
      const binding = Binding.of(variable, reference);
      if (!bindings.all().some(other => other.equals(binding))) bindings.push(binding);
    }
    for (const binding of bindings.all()) NoUselessAssignment.checkBinding(binding, cx);
  }

  /** Decides whether the code path that declares `variable` has to be analyzed. */
  static checkBinding(variable: Binding, cx: Pinned<Cx<NoUselessAssignment, Pinned<State>>>): void {
    const { uses, evaluatedIn } = cx.state;
    const home = variable.scope().variableScope();
    // True if the reference is in a different code path than the variable.
    // Assignments that a nested function makes to an outer variable aren't checked.
    let writes: i32 = 0;
    let onlyWrite: Reference | null = null;
    const all = referenceList(variable.symbol.file).ofVariable(variable.symbol.index);
    const list = referenceList(variable.symbol.file).all.all();
    for (const item of all) {
      const reference = new Reference(variable.symbol.file, list[item]);
      if (reference.isWrite() && variable.has(reference)) {
        let eq2 = !reference.scope().variableScope().eq2(home);
        if (eq2) {
          const pathScope = codePathScope(reference.scope());
          const scope = codePathScope(variable.scope());
          eq2 = !(pathScope === null || scope === null ? pathScope === null && scope === null : pathScope.eq2(scope));
        }
        if (!eq2) {
          writes = (writes + 1) | 0;
          onlyWrite = reference as Reference | null;
        }
      }
    }
    const variableClass = variable.class_;
    if (
      writes === 1 &&
      variableClass === null &&
      onlyWrite !== null &&
      isReadAfterDeclaration(variable.symbol, onlyWrite, [uses.writers, evaluatedIn])
    )
      return;
    // A function can run at any time, so anything it reads may be read.
    if (writes === 0) return;
    const ofVariable = referenceList(variable.symbol.file).ofVariable(variable.symbol.index);
    const rawReferences = referenceList(variable.symbol.file).all.all();
    let found: boolean = false;
    for (const item of ofVariable) {
      const it = new Reference(variable.symbol.file, rawReferences[item]);
      if (it.isRead()) {
        if (!it.scope().variableScope().eq2(home)) {
          const pathScope = codePathScope(it.scope());
          const scope = codePathScope(variable.scope());
          if (!(pathScope === null || scope === null ? pathScope === null && scope === null : pathScope.eq2(scope)) && variable.has(it)) {
            found = true;
            break;
          }
        }
      }
    }
    if (found) return;
    const ofVariable2 = referenceList(variable.symbol.file).ofVariable(variable.symbol.index);
    const referenceList2 = referenceList(variable.symbol.file).all.all();
    uses.all.length = 0;
    for (const item of ofVariable2) {
      const it = new Reference(variable.symbol.file, referenceList2[item]);
      if (!variable.has(it)) continue;
      if (!it.scope().variableScope().eq2(home)) {
        const pathScope = codePathScope(it.scope());
        const scope = codePathScope(variable.scope());
        if (!(pathScope === null || scope === null ? pathScope === null && scope === null : pathScope.eq2(scope))) continue;
      }
      uses.all.push(it);
    }
    if (
      !allFrom(1, uses.all.length, i => {
        return orderOf(startOf(uses.all.room[i - 1]), startOf(uses.all.room[i])) <= 0;
      })
    ) {
      sortSliceUnstableByKey(uses.all.all(), startOf, u32Cmp);
    }
    uses.isInModuleScope = variable.scope().kind() === ScopeKind.Module;
    // The variable's code path scope, computed on first use.
    let scope: Scope | null | undefined = undefined;
    let at: usize = 0;
    // The largest end of the assignments so far. An assignment that doesn't end later is nested in another one,
    // which is evaluated after it.
    let end: u32 = 0;
    for (;;) {
      if (at >= uses.all.length) return;
      const reference = uses.all.room[at];
      at++;
      let isWrite = reference.isWrite();
      if (isWrite) {
        const write = writeSiteOf(reference, uses.writers);
        if (write !== null) {
          const isInAnother = nodeSpan(write.node).end <= end;
          end = Math.max(end, nodeSpan(write.node).end);
          isWrite = isInAnother || !uses.isKnownToBeRead(write);
        } else {
          isWrite = false;
        }
      }
      if (isWrite) {
        const pathScope = codePathScope(reference.scope());
        if (scope === undefined) scope = codePathScope(variable.scope());
        const scopeDefined = defined(scope);
        if (pathScope === null || scopeDefined === null ? pathScope === null && scopeDefined === null : pathScope.eq2(scopeDefined)) break;
      }
    }
    // A variable that's never read is left to `no-unused-vars`.
    if (!uses.all.all().some(x => x.isRead())) return;
    const scope2: Scope | null | undefined = scope;
    const scope3: Scope | null = scope2 !== undefined ? scope2 : null;
    if (scope3 === null) return;
    // A function can run at any time, so anything it reads may be read.
    if (uses.all.all().some(item => item.isRead() && codePathScope(item.scope())?.eq2(scope3) !== true)) return;
    cx.state.roots.extend2(codePathRoot(scope3));
    cx.state.unknown_.insert(variable);
  }

  checkCodePath(root: Node, cx: Pinned<Cx<NoUselessAssignment, Pinned<State>>>): void {
    let statements = nodeTagsBitor(nodeTagsFromStmtStmtTag(StmtTag.Try), nodeTagsFromStmtStmtTag(StmtTag.ImportEquals));
    if (cx.base.file.language.isOxlint)
      statements = nodeTagsBitor(nodeTagsBitor(statements, nodeTagsFromStmtStmtTag(StmtTag.While)), nodeTagsFromStmtStmtTag(StmtTag.For));
    const enter = nodeTagsBitor(nodeTagsBitor(statements, NODE_TAGS_EXPORT_SPEC), nodeTagsFromHirExprTag(ExprTag.Ident));
    const exit = nodeTagsBitor(
      nodeTagsBitor(NODE_TAGS_VAR_DECL, nodeTagsFromHirExprTag(ExprTag.Assign)),
      nodeTagsFromHirExprTag(ExprTag.Unary),
    );
    const iterator = pinned(stepsOfCodePath(root, enter, exit));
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
            case EventKind.SegmentEnd: {
              const { first: segment, second: node } = x;
              this.onSegmentEnd(segment, node, cx);
              continue;
            }
            default:
              continue;
          }
          unreachable();
        }
        case StepKind.Enter: {
          if (step.value.kind === NodeKind.Stmt) {
            const statement = step.value.value;
            this.onStatement(statement, cx);
            break;
          }
          if (step.value.kind === NodeKind.ExportSpec) {
            const specifier = step.value.value;
            this.onIdentifier(specifier.local().span(), cx);
            break;
          }
          const node = step.value as Node;
          this.onIdentifier(nodeSpan(node), cx);
          break;
        }
        case StepKind.Exit: {
          const node = step.value;
          this.onAssignmentExit(node, cx);
          break;
        }
      }
    }
  }

  static verify(target: Pinned<ScopeStack>, cx: Pinned<Cx<NoUselessAssignment, Pinned<State>>>): void {
    // Raise each block's end to the largest end so far. Then an identifier is inside some block if the last block
    // that starts before it ends after it.
    const all: Lasting<Pinned<Vec<Span>>[]> = [target.tryStatementBlocks, target.finalizedBlocks, target.endlessLoops];
    for (const blocks of all) {
      let end: u32 = 0;
      const spans = blocks.all();
      for (let i = 0; i < spans.length; i++) {
        end = Math.max(end, spans[i].end);
        spans[i] = spans[i].withEnd(end);
      }
    }
    const byVariable = (it: [Binding, Pinned<Vec<Assignment>> | null]): [usize, boolean] => [it[0].symbol.index, it[0].class_ !== null];
    const list = pinned(
      collectSortedByKey3<
        [Binding, Pinned<Vec<Assignment>> | null],
        [usize, boolean],
        Pinned<HashMap<Binding, Pinned<Vec<Assignment>> | null, typeof OfNoUselessAssignmentBinding>>,
        Binding,
        Pinned<Vec<Assignment>> | null
      >(target.assignments.moved(), byVariable, ownNext_2, usizeAndBoolCmpOrd2),
    );
    outer: for (const item of list.all()) {
      const [variable, assignments] = item;
      if (assignments === null) continue;
      const readReferences = pinned(new Vec<Span>(64));
      const ofVariable = referenceList(variable.symbol.file).ofVariable(variable.symbol.index);
      const rawReferences = referenceList(variable.symbol.file).all.all();
      for (const item of ofVariable) {
        const reference = new Reference(variable.symbol.file, rawReferences[item]);
        if (!variable.has(reference)) continue;
        if (!reference.isRead()) continue;
        // A read in another function can happen at any time.
        if (
          getCodePathStartScope(reference.scope(), cx.state.codePathStartScopes)?.eq2(target.scope) !== true ||
          isInDecoratorOfParameter(reference, target.scope)
        )
          continue outer;
        readReferences.push(reference.span());
      }
      // `no-unused-vars` reports that.
      if (readReferences.length === 0) continue;
      if (
        !allFrom(1, readReferences.length, i => {
          return orderOf(readReferences.room[i - 1].start, readReferences.room[i].start) <= 0;
        })
      ) {
        sortSliceUnstableByKey(readReferences.all(), it => it.start, u32Cmp);
      }
      sortSliceByKey(assignments.all(), it => it.identifier.start, u32Cmp);
      const uses = Variable.new(assignments.all(), readReferences.all(), cx.state.identifierRanges.all());
      const next = pinned(uses.nextAssignments());
      const assignments2 = assignments.all();
      const all = next.all();
      const count = Math.min(assignments2.length, all.length);
      for (let index = 0; index < count; index++) {
        const assignment = assignments2[index];
        const next = all[index];
        const identifier = assignment.identifier;
        if (endOfEnclosingBlock(target.tryStatementBlocks.all(), identifier) === null && uses.isAssignmentUnused(index, next)) {
          const at = index + 1;
          const following = at < assignments.length ? assignments.room[at] : null;
          const lastRead = readReferences.length > 0 ? readReferences.room[readReferences.length - 1] : null;
          const end = following !== null ? endOfEnclosingBlock(target.finalizedBlocks.all(), following.identifier) : null;
          if (!(end !== null && lastRead !== null && lastRead.start >= end)) {
            const assignments2 = assignments.all();
            const reads = readReferences.all();
            // oxlint assumes that any statement of a `try` block with a `finally` can be the last one to run before the
            // code after the `try` statement, as if there were a `catch`. So in
            // `let a = 0; try { a = f(); } finally { g(); } return a;` the 0 is used.
            // oxlint assumes that every loop can exit at its test, even if that's `true` or missing. So in
            // `let a = 0; while (true) { a = f(); if (a) break; } return a;` the 0 is used.
            const f = (index: usize): u32 | null => {
              if (index >= assignments2.length) return null;
              return endOfEnclosingBlock(target.endlessLoops.all(), assignments2[index].identifier);
            };
            const x = f(index + 1);
            let holds: boolean;
            let x2: u32 | null;
            if (x !== null) {
              const f2 = (index: usize): u32 | null => {
                if (index >= assignments2.length) return null;
                return endOfEnclosingBlock(target.endlessLoops.all(), assignments2[index].identifier);
              };
              x2 = f2(index) !== x ? x : null;
            } else {
              x2 = null;
            }
            if (x2 === null) {
              holds = false;
            } else {
              const end = x2;
              const at = partitionPoint(assignments2, 0, assignments2.length, it => it.identifier.start < end);
              const assignmentAfterLoop = at < assignments2.length ? assignments2[at] : null;
              const at2 = partitionPoint(reads, 0, reads.length, it => it.start < end);
              if (at2 < reads.length) {
                const read = reads[at2];
                if (assignmentAfterLoop !== null) {
                  const it =
                    read.start < assignmentAfterLoop.identifier.start ||
                    (assignmentAfterLoop.expression !== null &&
                      assignmentAfterLoop.expression.start <= read.start &&
                      read.end <= assignmentAfterLoop.expression.end);
                  holds = it;
                } else {
                  holds = true;
                }
              } else {
                holds = false;
              }
            }
            if (!holds) {
              // Only a debug build gets here with a variable that was skipped. The one accepted reason is a name
              // in a type: types aren't walked, so its segment is unknown.
              if (cx.state.isVerifyingSkipped) continue outer;
              if (!cx.state.unknown_.has(variable)) continue outer;
              // oxlint reports a declared name without its type annotation.
              const name = variable.symbol.getName();
              const end = cx.base.file.language.isOxlint
                ? Math.min(identifier.end, (identifier.start + (name.bytes().length >>> 0)) >>> 0)
                : identifier.end;
              cx.report(Span.new(identifier.start, end), UNNECESSARY_ASSIGNMENT)
                .data("name", name)
                .hintWith(() => uses.hint(index, next, cx.base.file))
                .drop();
            }
          }
        }
      }
    }
  }

  static addAssignment(
    variable: Binding | null,
    identifier: Span,
    expression: Span | null,
    cx: Pinned<Cx<NoUselessAssignment, Pinned<State>>>,
  ): void {
    const state = cx.state;
    const last = state.stack.length - 1;
    if (!(variable !== null && state.stack.length > 0)) return;
    const top = state.stack.room[last];
    const assignments = top.assignments.getOrInsertWith(variable, () => {
      const scope = variable.scope();
      let holds: boolean = !state.unknown_.has(variable) || oxlintSkips(variable.symbol);
      if (!holds) {
        const ref = new Ref<Pinned<HashMap<Name, Span, typeof OfNameName>> | null>(state.exported);
        const result = oxlintTreatsAsExported(variable.symbol, ref);
        state.exported = ref.value;
        holds = result;
      }
      const holds2 = holds || getCodePathStartScope(scope, state.codePathStartScopes)?.eq2(top.scope) !== true;
      const isIgnored =
        holds2 ||
        (variable.class_ === null && variable.symbol.isMarkedUsed()) ||
        (scope.kind() === ScopeKind.Module && isExported(variable.symbol));

      return !isIgnored ? new Vec<Assignment>(64) : null;
    });
    if (assignments !== null) assignments.push(new Assignment(identifier, expression, vecOf(state.currentSegments.asSlice().slice())));
  }

  onCodePathStart(given: CodePath, node: Node, cx: Pinned<Cx<NoUselessAssignment, Pinned<State>>>): void {
    const scope = nodeScope(node);
    cx.state.stack.push(
      new ScopeStack(
        scope,
        /* assignments */ HashMap.default2(OfNoUselessAssignmentBinding),
        /* tryStatementBlocks */ new Vec<Span>(),
        /* finalizedBlocks */ new Vec<Span>(),
        /* endlessLoops */ new Vec<Span>(),
      ),
    );
    cx.state.currentSegments.codePathStart();
    cx.state.codePathStartScopes.insert(scope);
  }

  onCodePathEnd(given: CodePath, given2: Node, cx: Pinned<Cx<NoUselessAssignment, Pinned<State>>>): void {
    cx.state.currentSegments.codePathEnd();
    const target: Pinned<ScopeStack> | null = cx.state.stack.length > 0 ? cx.state.stack.pop() : null;
    if (target !== null) NoUselessAssignment.verify(target, cx);
  }

  onSegmentStart(segment: Segment, given: Node, cx: Pinned<Cx<NoUselessAssignment, Pinned<State>>>): void {
    "use inline";
    cx.state.currentSegments.segmentStart(segment);
    const needed = segment.id + 1;
    if (cx.state.identifierRanges.length < needed) cx.state.identifierRanges.resize(needed, NO_IDENTIFIERS);
  }

  onSegmentEnd(segment: Segment, given: Node, cx: Pinned<Cx<NoUselessAssignment, Pinned<State>>>): void {
    cx.state.currentSegments.segmentEnd(segment);
  }

  /**
   * Called at a `try` statement and at an `import a = b.c`, whose `b` is a reference. Under an oxlint config, also
   * at a `while` or `for` statement.
   */
  onStatement(statement: Stmt, cx: Pinned<Cx<NoUselessAssignment, Pinned<State>>>): void {
    const kind = statement.kind();
    switch (kind.kind) {
      case StmtKindTag.While:
        if (!isLiteral(kind.test)) return;
        break;
      case StmtKindTag.For:
        if (kind.test !== null) {
          if (!isLiteral(kind.test)) return;
        }
        break;
      case StmtKindTag.Try: {
        const block = kind.block;
        const finalizer = kind.finalizer;
        const isFinalized = finalizer !== null && cx.base.file.language.isOxlint;
        const last = cx.state.stack.length - 1;
        if (cx.state.stack.length > 0) {
          const top = cx.state.stack.room[last];
          top.tryStatementBlocks.push(block.span());
          if (isFinalized) {
            top.finalizedBlocks.push(block.span());
            return;
          }
          return;
        }
        return;
      }
      case StmtKindTag.ImportEquals: {
        const import_ = kind.value;
        const target = import_.target();
        if (target.kind === ImportEqualsTargetKind.Entity) {
          const name = target.value;
          const first = name.first();
          if (first !== null) {
            this.onIdentifier(first.span(), cx);
            return;
          }
        }
        return;
      }
      default:
        return;
    }
    const last = cx.state.stack.length - 1;
    if (cx.state.stack.length > 0) {
      const top = cx.state.stack.room[last];
      top.endlessLoops.push(statement.span());
    }
  }

  onIdentifier(identifier: Span, cx: Pinned<Cx<NoUselessAssignment, Pinned<State>>>): void {
    const state = cx.state;
    for (const segment of state.currentSegments.asSlice()) {
      const at = segment.id;
      if (at < state.identifierRanges.length) {
        if (state.identifierRanges.room[at].equals(NO_IDENTIFIERS))
          state.identifierRanges.room[at] = state.identifierRanges.room[at].withStart(identifier.start);
        state.identifierRanges.room[at] = state.identifierRanges.room[at].withEnd(identifier.end);
      }
    }
  }

  /** Called on exit from a `VariableDeclarator`, an `AssignmentExpression` or an `UpdateExpression`. */
  onAssignmentExit(node: Node, cx: Pinned<Cx<NoUselessAssignment, Pinned<State>>>): void {
    if (cx.state.currentSegments.asSlice().length === 0) return;
    if (node.kind === NodeKind.VarDecl) {
      const declarator = node.value;
      const init = declarator.init();
      if (init === null) return;
      const id = declarator.pat();
      id.forEachBinding(pat => {
        // With typescript-eslint's parser the annotation is part of the identifier.
        const identifier = pat.eq(id) ? declarator.bindingSpan() : pat.span();
        // In the block of `catch (e)`, `var e = 1` assigns to the parameter.
        const varKind = declarator.varKind();
        let assignedSymbol: SemanticSymbol | null;
        if (varKind === VarKind.Var) {
          const reference = referenceAt(cx.base.file, pat.span().start);
          assignedSymbol = reference !== null ? reference.symbol() : null;
        } else {
          assignedSymbol = null;
        }
        const symbol2 = assignedSymbol ?? pat.symbol();
        const binding = symbol2 !== null ? Binding.outer(symbol2) : null;
        const binding2 =
          binding !== null
            ? binding.symbol.declarationCount() <= 1 || !oxlintIgnoresDeclarator(binding.symbol, pat.span().start)
              ? binding
              : null
            : null;
        NoUselessAssignment.addAssignment(binding2, identifier, init.span(), cx);
      });
      return;
    }
    let pattern: Expr;
    let expression: Span | null;
    if (node.kind === NodeKind.Expr) {
      const e = node.value;
      const kind = e.kind();
      if (kind.kind === ExprKindTag.Assign && !isAssignmentTarget(e)) {
        const { target, value } = kind;
        // In a pattern it's a default value.
        pattern = target;
        expression = value.span();
      } else if (
        kind.kind === ExprKindTag.Unary &&
        (kind.op === UnOp.PreInc || kind.op === UnOp.PostInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostDec)
      ) {
        pattern = kind.operand;
        expression = null;
      } else {
        return;
      }
    } else {
      return;
    }
    const expression2 = expression;
    extractIdentifiersFromPattern(pattern, identifier => {
      // `([a]) = b`, which TypeScript parses, doesn't assign anything.
      const reference = identifier.reference();
      let binding: Binding | null;
      if (reference !== null && reference.isWrite()) {
        const f = (it: Reference): Binding | null => {
          const symbol2 = it.symbol();
          if (symbol2 === null) return null;
          return Binding.of(symbol2, it);
        };
        binding = f(reference);
      } else {
        binding = null;
      }
      NoUselessAssignment.addAssignment(binding, identifier.span(), expression2, cx);
    });
  }

  static new(given: Lasting<Json[]>): NoUselessAssignment {
    return new NoUselessAssignment();
  }

  start(file: File): Pinned<State> | null {
    if (!file.hasStmts([StmtTag.Var]) && !file.hasExprsHirExprTagAndHirExprTag([ExprTag.Assign, ExprTag.Unary])) return null;
    return State.default();
  }

  onSymbol(variable: SemanticSymbol, cx: Pinned<Cx<NoUselessAssignment, Pinned<State>>>): void {
    this.checkVariable(variable, cx);
  }

  finish(cx: Pinned<Cx<NoUselessAssignment, Pinned<State>>>): void {
    const self = this;
    // A function's `arguments` isn't among the file's symbols.
    if (!cx.base.file.language.isOxlint && mentionsBit(cx.base.file, ARGUMENTS_BIT)) {
      const end = cx.base.file.hir.fns.length;
      for (let i = 0; i < end; i++) {
        const fromRaw = Func.fromRaw(cx.base.file, i >>> 0);
        if (!fromRaw.isInTree()) continue;
        const scope = fromRaw.scope();
        if (scope === null) continue;
        const rangeOfScope = variables(scope.file).rangeOfScope(scope.id);
        const file = scope.file;
        const [from2, end2]: [usize, usize] = variables(file).rangeOfScope(scope.id);
        let arguments_: SemanticSymbol | null = null;
        for (let i2 = from2; i2 < end2; i2++) {
          arguments_ = SemanticSymbol.at(file, i2 >>> 0);
          break;
        }
        if (arguments_ !== null && arguments_.isImplicitArguments()) self.checkVariable(arguments_, cx);
      }
    }
    const asEntered = (it: Node): [u32, u32] => [span<Node>(it).start, span<Node>(it).end];
    const next = pinned(HashSet.default2<Node, typeof OfAstNodeNode>(OfAstNodeNode));
    cx.state.roots.swapWith(next);
    for (const root of collectSortedByKey_AstNodeNodeU32AndReverseU32HashSetHashSetAst39hys0(next, asEntered).all()) {
      self.checkCodePath(root, cx);
    }
    cx.state.isVerifyingSkipped = true;
    const allRoots = pinned(HashSet.default2<Node, typeof OfAstNodeNode>(OfAstNodeNode));
    cx.state.allRoots.swapWith(allRoots);
    const list = pinned(
      collectSortedByKey_AstNodeNodeU32AndReverseU32DifferenceAstNodep0cbk9(
        new Difference<Node, typeof OfAstNodeNode>(new SetIter<Node>(allRoots.all.all(), 0), next),
        asEntered,
      ),
    );
    for (const root of list.all()) self.checkCodePath(root, cx);
  }
}

const UNNECESSARY_ASSIGNMENT: Message = Message.new(
  "unnecessaryAssignment",
  "The value assigned to '{{name}}' is not used in subsequent statements.",
);

class Assignment implements Value {
  constructor(
    /** The identifier that is assigned. */
    readonly identifier: Span,
    /** The expression that is evaluated before the assignment. */
    readonly expression: Span | null,
    /** The code path segments where the assignment was made. */
    readonly segments: Pinned<Vec<Segment>>,
  ) {}
}

/** Per-code-path state. */
class ScopeStack implements Value {
  constructor(
    public scope: Scope,
    /** `null` for a variable that isn't checked. */
    readonly assignments: Inline<Pinned<HashMap<Binding, Pinned<Vec<Assignment>> | null, typeof OfNoUselessAssignmentBinding>>>,
    /** In source order. */
    readonly tryStatementBlocks: Inline<Pinned<Vec<Span>>>,
    /** Only under an oxlint config: the `try` blocks that have a `finally`. */
    readonly finalizedBlocks: Inline<Pinned<Vec<Span>>>,
    /** Only under an oxlint config: the `while` and `for` statements whose test is a literal or missing. */
    readonly endlessLoops: Inline<Pinned<Vec<Span>>>,
  ) {}

  moved(): ScopeStack {
    return new ScopeStack(
      this.scope,
      this.assignments.moved(),
      this.tryStatementBlocks.moved(),
      this.finalizedBlocks.moved(),
      this.endlessLoops.moved(),
    );
  }

  become(this: Pinned<ScopeStack>, other: ScopeStack): void {
    this.scope = other.scope;
    this.assignments.become(other.assignments);
    this.tryStatementBlocks.become(other.tryStatementBlocks);
    this.finalizedBlocks.become(other.finalizedBlocks);
    this.endlessLoops.become(other.endlessLoops);
  }
}

export class State implements Value {
  constructor(
    /**
     * The root nodes of the code paths to analyze: those with an assignment whose value can't be proven read from the
     * statements alone.
     */
    readonly roots: Inline<Pinned<HashSet<Node, typeof OfAstNodeNode>>>,
    /** The variables with such an assignment. The others are never reported. */
    readonly unknown_: Inline<Pinned<HashSet<Binding, typeof OfNoUselessAssignmentBinding>>>,
    /** Only under an oxlint config: the module's exported names. */
    public exported: Pinned<HashMap<Name, Span, typeof OfNameName>> | null,
    /**
     * Debug builds only: the root nodes of all code paths with a checked variable, and true while a code path is
     * analyzed only to verify that nothing is reported in it.
     */
    readonly allRoots: Inline<Pinned<HashSet<Node, typeof OfAstNodeNode>>>,
    public isVerifyingSkipped: boolean,
    readonly stack: Inline<Pinned<Records<ScopeStack>>>,
    /** Only the reachable ones. */
    readonly currentSegments: Inline<Pinned<CurrentSegments>>,
    readonly codePathStartScopes: Inline<Pinned<IdSet<Scope>>>,
    /** For `isReadAfterDeclaration`: the statement that evaluates an expression. */
    readonly evaluatedIn: Inline<Pinned<AncestorMemo<Stmt | null, Stmt | null | undefined>>>,
    /** The uses of the variable being checked. */
    readonly uses: Inline<Pinned<Uses>>,
    /**
     * Indexed by segment id: the span from the start of the segment's first identifier to the end of its last. Only
     * identifiers that are expressions count, because only those are ever looked up.
     */
    readonly identifierRanges: Inline<Pinned<Vec<Span>>>,
  ) {}

  moved(): State {
    return new State(
      this.roots.moved(),
      this.unknown_.moved(),
      this.exported,
      this.allRoots.moved(),
      this.isVerifyingSkipped,
      this.stack.moved(),
      this.currentSegments.moved(),
      this.codePathStartScopes.moved(),
      this.evaluatedIn.moved(),
      this.uses.moved(),
      this.identifierRanges.moved(),
    );
  }

  static default(): State {
    return new State(
      /* roots */ HashSet.default2(OfAstNodeNode),
      /* unknown_ */ HashSet.default2(OfNoUselessAssignmentBinding),
      /* exported */ null,
      /* allRoots */ HashSet.default2(OfAstNodeNode),
      /* isVerifyingSkipped */ false,
      new Records<ScopeStack>(),
      CurrentSegments.default(),
      /* codePathStartScopes */ IdSet.default(),
      /* evaluatedIn */ AncestorMemo.default(),
      Uses.default(),
      /* identifierRanges */ new Vec<Span>(),
    );
  }
}

const NO_IDENTIFIERS: Span = Span.new(0xffffffff, 0);

/** ESLint's `extractIdentifiersFromPattern`, for the target of an assignment. */
function extractIdentifiersFromPattern(pattern: Expr, visit: (a: Expr) => void): void {
  const stack = pinned(new Vec<Expr>(96));
  stack.push(pattern);
  while (stack.length > 0) {
    const pattern = stack.pop();
    const kind = pattern.kind();
    switch (kind.kind) {
      case ExprKindTag.Ident:
        visit(pattern);
        continue;
    }
    if (pattern.isParenthesized()) continue;
    switch (kind.kind) {
      case ExprKindTag.Object: {
        const properties = kind.value;
        // In parentheses ESTree has an expression, not a pattern.
        for (const property of properties.each(Prop)) {
          const expr = property.value();
          if (expr === null) continue;
          stack.push(expr);
        }
        continue;
      }
      case ExprKindTag.Array: {
        const elements = kind.value;
        for (const element of elements.each(Expr)) stack.push(element);
        continue;
      }
      case ExprKindTag.Spread: {
        const argument = kind.value;
        stack.push(argument);
        continue;
      }
      case ExprKindTag.Assign: {
        const target = kind.target;
        stack.push(target);
        continue;
      }
    }
  }
}

function isIdentifierEvaluatedAfterAssignment(assignment: Assignment, identifier: Span): boolean {
  // `x = id`: `id` is evaluated before the assignment.
  return identifier.start >= assignment.identifier.end && !(assignment.expression !== null && assignment.expression.contains(identifier));
}

/** `let { x, y = x } = obj` */
function isIdentifierUsedBetweenAssignedAndEqualSign(assignment: Assignment, identifier: Span): boolean {
  "use inline";
  const expression = assignment.expression;
  return expression !== null && assignment.identifier.end <= identifier.start && identifier.end <= expression.start;
}

function getCodePathStartScope(scope: Scope, codePathStartScopes: Pinned<IdSet<Scope>>): Scope | null {
  const iterator = pinned(scope.chain());
  let found: Scope | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (codePathStartScopes.contains(next)) {
      found = next;
      break;
    }
  }
  return found;
}

/**
 * True if `reference` is in a decorator of a parameter of a function nested in `scope`'s code path. Such a decorator
 * is in the scope around the function but in the function's code path, so going by its scope wrongly puts `reference`
 * in `scope`'s code path.
 */
function isInDecoratorOfParameter(reference: Reference, scope: Scope): boolean {
  if (nodeFile(scope.node()).isJs) return false;
  const iterator = pinned(nodeAncestors(reference.node()));
  let found: Node | null = null;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    if (!(it.kind === NodeKind.Expr || it.kind === NodeKind.Prop)) {
      found = it;
      break;
    }
  }
  if (found !== null && found.kind === NodeKind.Param) {
    const param = found.value;
    const func = param.func();
    const scope2 = func !== null ? func.scope() : null;
    if (!(scope2 !== null && scope2.eq2(scope))) return true;
  }
  return false;
}

/** Returns what oxlint 1.87 treats as `variable`'s declaration: the first one, if it's a declarator. */
function oxlintDeclarator(variable: SemanticSymbol): VarDecl | null {
  const file = variable.file;
  const variable2 = variable.variable();
  const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
  const variableFile = variable.file;
  const variable3 = variable.variable();
  const decls: Lasting<Decl[]> = variable3 !== null ? variables(variableFile).declarationsOf(variable3) : [];
  let first: Declaration | null = null;
  for (const decl of decls) {
    first = newDeclaration(variableFile, decl);
    break;
  }
  if (first === null) return null;
  if (first.kind !== DeclarationTag.Var) return null;
  const name = first.value;
  if (
    (variable.declarationKinds() & DECLARATION_KINDS_CATCH_CLAUSE) === DECLARATION_KINDS_CATCH_CLAUSE &&
    declarationIsCatchParameter(first)
  )
    return null;
  const parent = name.parent();
  if (parent.kind === NodeKind.VarDecl) return parent.value;
  const it = declarationNode(first);
  if (it !== null) {
    const varDecl: VarDecl | null = it.kind === NodeKind.VarDecl ? it.value : null;
    return varDecl;
  }
  return null;
}

/**
 * oxlint 1.87 doesn't report a variable whose first declaration isn't a `var`, `let` or `using`: a parameter (of a
 * `catch` too), a function, a class, a function's `arguments`, a `const`. It doesn't report a variable initialized
 * with a function either.
 */
function oxlintSkips(variable: SemanticSymbol): boolean {
  if (!variable.file.language.isOxlint) return false;
  const it = oxlintDeclarator(variable);
  return it === null || it.varKind() === VarKind.Const || isSomeAnd(it.init(), it => it.tag() === ExprTag.Fn && !it.isParenthesized());
}

/** oxlint 1.87 treats a variable in any scope as exported if the module exports something under its name. */
function oxlintTreatsAsExported(variable: SemanticSymbol, exported: Ref<Pinned<HashMap<Name, Span, typeof OfNameName>> | null>): boolean {
  if (!variable.file.language.isOxlint) return false;
  if (exported.value === null) exported.value = pinned(ModuleRecord.new(variable.file)).exportedBindings;
  const k = variable.getName();
  return exported.value!.has(k);
}

/**
 * For oxlint 1.87, only the first declarator of `var a = 1; var a = 2;` assigns to `a`. `at` is the name's offset in a
 * declarator with an initializer.
 */
function oxlintIgnoresDeclarator(variable: SemanticSymbol, at: u32): boolean {
  "use noinline";
  if (!variable.file.language.isOxlint) return false;
  const declarator = oxlintDeclarator(variable);
  return declarator === null || !declarator.span().containsOffset(at);
}

/** True if a module-scope variable is exported, other than by `export default`. */
function isExported(variable: SemanticSymbol): boolean {
  const file = variable.file;
  const variable2 = variable.variable();
  const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
  let found: boolean = false;
  for (const item of all) {
    const declaration = newDeclaration(file, item);
    let holds: boolean;
    switch (declaration.kind) {
      case DeclarationTag.Var: {
        const node = declarationParent(declaration);
        if (node !== null && node.kind === NodeKind.Stmt && node.value.isExported()) holds = true;
        else holds = false;
        break;
      }
      case DeclarationTag.Fn: {
        const func = declaration.value;
        holds = (func.flags() & FLAGS_EXPORT) !== 0;
        break;
      }
      case DeclarationTag.Class: {
        const class_ = declaration.value;
        holds = (class_.flags() & FLAGS_EXPORT) !== 0;
        break;
      }
      default:
        holds = false;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  let holds = found;
  if (!holds) {
    const ofVariable = referenceList(variable.file).ofVariable(variable.index);
    const list = referenceList(variable.file).all.all();
    holds = ofVariable.some(x => {
      const reference = new Reference(variable.file, list[x]);
      return reference.node().kind === NodeKind.ExportSpec;
    });
  }
  return holds;
}

/**
 * A variable as ESLint models it. A class declaration's name is two variables: one in the enclosing scope and one in
 * the class's own scope. Inside the class, from the `extends` on, the name resolves to the second.
 */
class Binding implements Value {
  constructor(
    readonly symbol: SemanticSymbol,
    /** Set for the variable in a class declaration's own scope. */
    readonly class_: Class | null,
  ) {}

  equals(binding: Binding): boolean {
    return (
      this.symbol.eq(binding.symbol) &&
      (this.class_ === null || binding.class_ === null ? this.class_ === null && binding.class_ === null : this.class_.eq2(binding.class_))
    );
  }

  eq(other: Binding): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(state: Pinned<FxHasher>): void {
    this.symbol.hash(state);
  }

  /** The binding of `symbol` in the scope that declares it. */
  static outer(symbol: SemanticSymbol): Binding {
    return new Binding(symbol, null);
  }

  /** The binding that `reference`, a reference to `symbol`, resolves to. */
  static of(symbol: SemanticSymbol, reference: Reference): Binding {
    if ((symbol.declarationKinds() & DECLARATION_KINDS_CLASS_NAME) !== DECLARATION_KINDS_CLASS_NAME) return Binding.outer(symbol);
    const kind = symbol.variableIn(reference.scope()).kind;
    const class_ = kind.kind === VariableKindTag.NameInClass ? kind.class_ : null;
    return new Binding(symbol, class_);
  }

  scope(): Scope {
    const class2 = this.class_;
    const scope2 = class2 !== null ? class2.scope() : null;
    return scope2 ?? this.symbol.scope();
  }

  /**
   * True if `reference`, a reference to `symbol`, resolves to this binding. For oxlint, `typeof a` in a type doesn't
   * count. That's never a write, so writes skip the check.
   */
  has(reference: Reference): boolean {
    "use inline";
    const symbol = this.symbol;
    return (
      (reference.isWrite() || !symbol.file.language.isOxlint || !isTypeOnlyReference(symbol, reference)) &&
      ((symbol.declarationKinds() & DECLARATION_KINDS_CLASS_NAME) !== DECLARATION_KINDS_CLASS_NAME ||
        Binding.of(symbol, reference).equals(this)) &&
      !(reference.isInit() && symbol.declarationCount() > 1 && oxlintIgnoresDeclarator(symbol, reference.ident().start))
    );
  }
}

const NONE: u32 = 0xffffffff;

function intersection(a: [usize, usize], b: [usize, usize]): [usize, usize] {
  "use inline";
  return [Math.max(a[0], b[0]), Math.min(a[1], b[1])];
}

/** True if part of `range` is outside `without`. */
function isAnyOutside(range: [usize, usize], without: [usize, usize]): boolean {
  "use inline";
  return range[0] < range[1] && (range[0] < without[0] || without[1] < range[1]);
}

/** A variable's assignments and reads within one code path. */
class Variable implements Value {
  constructor(
    /** In source order. */
    readonly assignments: Lasting<Assignment[]>,
    /** In source order. */
    readonly reads: Lasting<Span[]>,
    /** `State.identifierRanges` */
    readonly ranges: Lasting<Span[]>,
    /** Sorted pairs of a segment id and the index of an assignment made in that segment. */
    readonly inSegments: Pinned<Vec<[u32, u32]>>,
  ) {}

  static new(assignments: Lasting<Assignment[]>, reads: Lasting<Span[]>, ranges: Lasting<Span[]>): Variable {
    const inSegments = pinned(new Vec<[u32, u32]>(64));
    for (let part = 0; part < assignments.length; part++) {
      for (const segment of assignments[part].segments.all()) inSegments.push([segment.id, part >>> 0]);
    }
    sortPart(inSegments.room, 0, inSegments.length, (x, y) => {
      const x2 = x[0];
      const x3 = y[0];
      const x4 = x[1];
      const x5 = y[1];
      return orderOf(x2, x3) || orderOf(x4, x5);
    });
    return new Variable(assignments, reads, ranges, inSegments);
  }

  /** Returns how many of `reads` start before `offset`. */
  readsBefore(offset: u32): usize {
    "use inline";
    return partitionPoint(this.reads, 0, this.reads.length, it => it.start < offset);
  }

  /** Returns the range of `reads` that are in `span`. */
  readsIn(span: Span): [usize, usize] {
    return [this.readsBefore(span.start), partitionPoint(this.reads, 0, this.reads.length, it => it.end <= span.end)];
  }

  /** ESLint's `isIdentifierUsedInSegment`, for all of `reads`. */
  readsInSegment(id: u32): [usize, usize] {
    "use inline";
    return id < this.ranges.length ? this.readsIn(this.ranges[id]) : [0, 0];
  }

  /**
   * True if the variable is read in the segment `id`. `first`, if given, is the first assignment there, and only
   * reads evaluated before it count.
   */
  isReadIn(id: u32, first: Assignment | null): boolean {
    const all = this.readsInSegment(id);
    if (first === null) return all[0] < all[1];
    if (all[0] < Math.min(all[1], this.readsBefore(first.identifier.end))) return true;
    const expression = first.expression;
    if (expression !== null) {
      const allIntersection = intersection(all, this.readsIn(expression));
      return allIntersection[0] < allIntersection[1];
    }
    return false;
  }

  /**
   * Returns, for each assignment, the index of the first other assignment that's made in one of its segments and
   * evaluated after it, or `NONE`.
   */
  nextAssignments(): Vec<u32> {
    const next = pinned(vecOf<u32>(filled<u32>(this.assignments.length, NONE)));
    // `enclosing` has the assignments whose expression contains the current position, outermost first. `ahead` has
    // those whose expression hasn't started yet, the last to start first: `[x, y = (x = 1)] = z`.
    const [enclosing, ahead]: [Pinned<Vec<u32>>, Pinned<Vec<u32>>] = [pinned(new Vec<u32>(64)), pinned(new Vec<u32>(64))];
    for (const inSegment of chunkByList(this.inSegments.all(), (a, b) => a[0] === b[0])) {
      enclosing.length = 0;
      ahead.length = 0;
      for (let at = 0; at < inSegment.length; at++) {
        const index = inSegment[at][1];
        if (!(index < this.assignments.length && index < next.length)) continue;
        const target = this.assignments[index];
        const identifier = target.identifier;
        while (enclosing.length > 0) {
          const index = enclosing.room[enclosing.length - 1];
          const span = index < this.assignments.length ? this.assignments[index].expression : null;
          if (!((span ?? Span.default()).end < identifier.end)) break;
          if (enclosing.length > 0) enclosing.pop();
        }
        const started = partitionPoint(ahead.room, 0, ahead.length, given => {
          const span = given < this.assignments.length ? this.assignments[given].expression : null;
          return (span ?? Span.default()).start > identifier.start;
        });
        for (const item of ahead.drainFrom(started)) {
          const span = item < this.assignments.length ? this.assignments[item].expression : null;
          if (!((span ?? Span.default()).end >= identifier.end)) continue;
          enclosing.push(item);
        }
        // `x = (x = 1)`
        if (enclosing.length > 0) {
          const outermost = enclosing.room[0];
          next.room[index] = Math.min(outermost, next.room[index]);
        }
        if (target.expression !== null) ahead.push(index);
        // Assignments inside its expression are evaluated before it.
        const rest = subarray(inSegment, at + 1);
        const holds =
          rest.length > 0 &&
          holdsFor(
            rest[0][1],
            at => at < this.assignments.length && !isIdentifierEvaluatedAfterAssignment(target, this.assignments[at].identifier),
          );
        const skipped = holds
          ? partitionPoint(rest, 0, rest.length, it => {
              const at = it[1];
              return at < this.assignments.length && !isIdentifierEvaluatedAfterAssignment(target, this.assignments[at].identifier);
            })
          : 0;
        if (skipped < rest.length) {
          const following = rest[skipped][1];
          next.room[index] = Math.min(following, next.room[index]);
        }
      }
    }
    return next.moved();
  }

  /**
   * True if the variable is read after `target` in one of `target`'s segments and, if `next` is given, before
   * `next`.
   */
  isReadInOwnSegments(target: Assignment, next: Assignment | null): boolean {
    const from = this.readsBefore(target.identifier.end);
    const to = this.reads.length;
    // `x = id`: `id` is evaluated before the assignment.
    const expression = target.expression;
    const before: [usize, usize] = expression !== null ? this.readsIn(expression) : [0, 0];
    // `let { x, y = x } = obj`
    const it = target.expression;
    const between = it !== null ? partitionPoint(this.reads, 0, this.reads.length, read => read.end <= it.start) : 0;
    const all = target.segments.all();
    const all2: Lasting<[usize, usize][]> = [[0, between]];
    let found: boolean = false;
    outer: {
      for (const item of all2) {
        const candidates = intersection(item, [from, to]);
        let holds: boolean;
        if (next === null) {
          holds = isAnyOutside(candidates, before);
        } else {
          const candidatesFrom = candidates[0];
          const to = Math.min(candidates[1], this.readsBefore(next.identifier.end));
          holds =
            isAnyOutside([candidatesFrom, to], before) ||
            (next.expression !== null && isAnyOutside(intersection(candidates, this.readsIn(next.expression)), before));
        }
        if (holds) {
          found = true;
          break outer;
        }
      }
      for (const item of all) {
        const candidates = this.readsInSegment(item.id);
        const candidates2 = intersection(candidates, [from, to]);
        let holds: boolean;
        if (next === null) {
          holds = isAnyOutside(candidates2, before);
        } else {
          const from2 = candidates2[0];
          const to = Math.min(candidates2[1], this.readsBefore(next.identifier.end));
          holds =
            isAnyOutside([from2, to], before) ||
            (next.expression !== null && isAnyOutside(intersection(candidates2, this.readsIn(next.expression)), before));
        }
        if (holds) {
          found = true;
          break outer;
        }
      }
    }
    return found;
  }

  /**
   * Returns the first assignment in the segment `id` that can overwrite `target`. In `[x, y = (x = 1)] = z`, the
   * outer assignment to `x` doesn't count for the inner one.
   */
  firstAssignmentIn(id: u32, target: Assignment): Assignment | null {
    const assignments = this.assignments;
    const from = partitionPoint(this.inSegments.room, 0, this.inSegments.length, it => it[0] < id);
    const inSegment: Lasting<[u32, u32][]> =
      from <= this.inSegments.length ? subarray(this.inSegments.room, from, this.inSegments.length) : [];
    const to = partitionPoint(inSegment, 0, inSegment.length, it => it[0] === id);
    const inSegment2: Lasting<[u32, u32][]> = to <= inSegment.length ? subarray(inSegment, 0, to) : [];
    let found: Assignment | null = null;
    for (const [, at] of inSegment2) {
      if (at >= assignments.length) continue;
      const assignment = assignments[at];
      if (!isIdentifierUsedBetweenAssignedAndEqualSign(assignment, target.identifier)) {
        found = assignment;
        break;
      }
    }
    return found;
  }

  /**
   * Walks forward from the end of `target`'s segments, through segments that don't assign to the variable. Returns
   * true if one of the visited segments reads the variable. Calls `overwritten` with each assignment that ends a
   * path.
   */
  isReadLater(target: Assignment, overwritten: (a: Assignment) => void): boolean {
    const seen = pinned(IdSet.new<Segment>());
    const all = target.segments.all();
    const stack = pinned(new Vec<Segment>(192));
    for (const part of all) {
      for (const item of part.nextSegments().all()) stack.push(item);
    }
    while (stack.length > 0) {
      const segment = stack.pop();
      const id = segment.id;
      if (!seen.insert(segment)) continue;
      const first = this.firstAssignmentIn(id, target);
      if (this.isReadIn(id, first)) return true;
      if (first !== null) overwritten(first);
      else stack.add(segment.nextSegments().all());
    }
    return false;
  }

  /**
   * The hint for an assignment that `Variable.isAssignmentUnused` flagged. It explains what happens to the
   * value.
   */
  hint(index: usize, next: u32, file: File): string | null {
    const lines = pinned(new Vec<u32>(64));
    const overwritten = (it: Assignment): void => {
      lines.push(lineOf(file, it.identifier.start));
    };
    if (next < this.assignments.length) {
      overwritten(this.assignments[next]);
    } else {
      if (index >= this.assignments.length) return null;
      this.isReadLater(this.assignments[index], overwritten);
    }
    sortPart(lines.room, 0, lines.length, (x, y) => orderOf(x, y));
    lines.dedup((x, y) => x === y);
    if (lines.length === 0) return "Never read after this.";
    let lineList: string;
    if (lines.length === 1) {
      const line = lines.room[0];
      lineList = `line ${line}`;
    } else if (lines.length === 2) {
      const first = lines.room[0];
      const second = lines.room[1];
      lineList = `lines ${first} and ${second}`;
    } else if (lines.length === 3) {
      const first = lines.room[0];
      const second = lines.room[1];
      const third = lines.room[2];
      lineList = `lines ${first}, ${second} and ${third}`;
    } else {
      const first = lines.room[0];
      const second = lines.room[1];
      const third = lines.room[2];
      const others = subarray(lines.room, 3, lines.length);
      lineList = `lines ${first}, ${second}, ${third} and ${others.length} more`;
    }
    return `Reassigned on ${lineList} before it's read.`;
  }

  /** True if nothing reads the value that `assignments[index]` assigns. `next` is its entry in `nextAssignments`. */
  isAssignmentUnused(index: usize, next: u32): boolean {
    const assignments = this.assignments;
    if (index >= assignments.length) return false;
    const target = assignments[index];
    const next2 = next < assignments.length ? assignments[next] : null;
    return !this.isReadInOwnSegments(target, next2) && (next2 !== null || !this.isReadLater(target, given => {}));
  }
}

/** The name's start offset. */
function startOf(reference: Reference): u32 {
  return reference.ident().start;
}

/** The possible outcomes for the variable, starting from the beginning of a statement or expression. */
const enum FlowKind {
  /** The variable can be read before anything is assigned to it. */
  Read,
  /** Its end can be reached without the variable being used. */
  Through,
  /** This `break` or `continue` can be reached without the variable being used. */
  Jumps,
  /** None of the above could be proven. */
  Unknown,
}
type Flow =
  | { readonly kind: FlowKind.Read }
  | { readonly kind: FlowKind.Through }
  | { readonly kind: FlowKind.Jumps; readonly value: Stmt }
  | { readonly kind: FlowKind.Unknown };

function flowOr(self: Flow, other: Flow): Flow {
  "use inline";
  if (self.kind === FlowKind.Read || other.kind === FlowKind.Read) return { kind: FlowKind.Read };
  if (self.kind === FlowKind.Through || other.kind === FlowKind.Through) return { kind: FlowKind.Through };
  return { kind: FlowKind.Unknown };
}

/** An assignment as the rule sees it. */
class WriteSite implements Value {
  constructor(
    readonly identifier: Reference,
    /** The expression that's evaluated before the assignment. */
    readonly expression: Span | null,
    /** The `VariableDeclarator`, `AssignmentExpression` or `UpdateExpression`. */
    readonly node: Node,
  ) {}
}

/**
 * Returns the assignment that a write reference is part of, or `null` if the rule doesn't treat it as one: the head of
 * a `for`-`in`, a parameter's default value.
 */
function writeSiteOf(
  reference: Reference,
  writers: Pinned<AncestorMemo<[Node, Span | null] | null, [Node, Span | null] | null | undefined>>,
): WriteSite | null {
  const expr = reference.expr();
  const identifier: Node = expr !== null ? { kind: NodeKind.Expr, value: expr } : reference.node();
  // `let a = 1`
  if (identifier.kind === NodeKind.Pat) {
    const pat = identifier.value;
    const parent = pat.parent();
    if (parent.kind === NodeKind.VarDecl) {
      const declarator = parent.value;
      const init = declarator.init();
      if (init === null) return null;
      return new WriteSite(reference, init.span(), { kind: NodeKind.VarDecl, value: declarator });
    }
  }
  const writer = writers.find_2(identifier, (current, parent) => {
    switch (parent.kind) {
      case NodeKind.Pat:
      case NodeKind.PatProp:
      case NodeKind.PatElem:
      case NodeKind.Prop:
        return undefined;
      case NodeKind.VarDecl: {
        const declarator = parent.value;
        const init = declarator.init();
        return init !== null ? [parent, init.span()] : null;
      }
      case NodeKind.Expr: {
        const e = parent.value;
        const kind = e.kind();
        switch (kind.kind) {
          case ExprKindTag.Assign: {
            const { target, value } = kind;
            if (nodeEq({ kind: NodeKind.Expr, value: target }, current)) return !isAssignmentTarget(e) ? [parent, value.span()] : undefined;
            break;
          }
          case ExprKindTag.Unary:
            if (current.kind === NodeKind.Expr && current.value.tag() === ExprTag.Ident) return [parent, null];
            break;
          case ExprKindTag.Array:
          case ExprKindTag.Object:
          case ExprKindTag.Spread:
            return undefined;
        }
        return null;
      }
      default:
        return null;
    }
  });
  if (writer === undefined) return null;
  if (writer === null) return null;
  const [node, expression] = writer;
  return new WriteSite(reference, expression, node);
}

/**
 * Calls `isReadAfterDeclarator` if `writeReference`, the only assignment to `variable` in its code path, is a
 * declarator's initializer.
 */
function isReadAfterDeclaration(
  variable: SemanticSymbol,
  writeReference: Reference,
  given: [
    Pinned<AncestorMemo<[Node, Span | null] | null, [Node, Span | null] | null | undefined>>,
    Pinned<AncestorMemo<Stmt | null, Stmt | null | undefined>>,
  ],
): boolean {
  const [writers, evaluatedIn] = given;
  if (!(writeReference.expr() === null && variable.declarationCount() === 1)) return false;
  const writeSite = writeSiteOf(writeReference, writers);
  const node = writeSite !== null ? writeSite.node : null;
  return node !== null && node.kind === NodeKind.VarDecl && isReadAfterDeclarator(variable, node.value, evaluatedIn);
}

/**
 * `declarator` is the only declaration of `variable` and the only assignment to it in its code path. True if it's a
 * `let`, `const` or `using` in a statement list, and a reachable statement in the same function evaluates the variable
 * after it. That statement is in the list's block, where every path to it passes the declaration.
 */
function isReadAfterDeclarator(
  variable: SemanticSymbol,
  declarator: VarDecl,
  evaluatedIn: Pinned<AncestorMemo<Stmt | null, Stmt | null | undefined>>,
): boolean {
  if (declarator.varKind() === VarKind.Var || declarator.init() === null) return false;
  const declaratorParent = declarator.parent();
  if (declaratorParent.kind !== NodeKind.Stmt) return false;
  const declaration = declaratorParent.value;
  const declarationParent = declaration.parent();
  const isInList =
    declarationParent.kind === NodeKind.Func || declarationParent.kind === NodeKind.File
      ? true
      : declarationParent.kind === NodeKind.Stmt
        ? declarationParent.value.tag() === StmtTag.Module || declarationParent.value.asBlock() !== null
        : false;
  if (!isInList) return false;
  const end = declarator.span().end;
  const scope = variable.scope();
  const all = referenceList(variable.file).ofVariable(variable.index);
  const list = referenceList(variable.file).all.all();
  let read: Reference | null = null;
  for (const item of all) {
    const it = new Reference(variable.file, list[item]);
    if (
      it.isRead() &&
      startOf(it) >= end &&
      (it.scope().eq2(scope) || it.scope().variableScope().eq2(scope.variableScope())) &&
      Binding.outer(variable).has(it)
    ) {
      read = it;
      break;
    }
  }
  const identifier = read !== null ? read.expr() : null;
  if (identifier === null) return false;
  // The statement is usually only a few levels up.
  const node: Node = { kind: NodeKind.Expr, value: identifier } as Node;
  let node2 = node;
  let statement: Stmt | null | undefined = undefined;
  for (let i = 0; i < 16; i++) {
    node2 = nodeParent(node2);
    if (!(node2.kind === NodeKind.Expr || node2.kind === NodeKind.Prop || node2.kind === NodeKind.VarDecl)) {
      if (node2.kind === NodeKind.Stmt) {
        statement = node2.value;
        break;
      }
      return false;
    }
  }
  const statement2 =
    statement !== undefined
      ? statement
      : evaluatedIn.find_2(node2, (given, parent) => {
          if (parent.kind === NodeKind.Expr || parent.kind === NodeKind.Prop || parent.kind === NodeKind.VarDecl) return undefined;
          if (parent.kind === NodeKind.Stmt) return parent.value;
          return null;
        });
  // Not `do`-`while` or `for`, where the loop's body can run before the expression.
  const it = statement2 !== undefined ? statement2 : null;
  if (it === null) return false;
  const tag = it.tag();
  let holds: boolean;
  switch (tag) {
    case StmtTag.Expr:
    case StmtTag.Var:
    case StmtTag.Return:
    case StmtTag.Throw:
    case StmtTag.If:
    case StmtTag.While:
    case StmtTag.Switch:
    case StmtTag.ForIn:
    case StmtTag.ForOf:
      holds = true;
      break;
    default:
      holds = false;
  }
  return holds && it.isReachable();
}

/** Returns the scope where the code path containing `scope` starts. */
function codePathScope(scope: Scope): Scope | null {
  const iterator = pinned(scope.chain());
  let found: Scope | null = null;
  for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
    const kind = it.kind();
    const holds =
      kind === ScopeKind.Global || kind === ScopeKind.ClassStaticBlock
        ? true
        : kind === ScopeKind.Function || kind === ScopeKind.ClassFieldInitializer
          ? it.node().kind !== NodeKind.File && startsCodePath(it.node())
          : false;
    if (holds) {
      found = it;
      break;
    }
  }
  return found;
}

/** Returns the root node of the code path containing `scope`. */
function codePathRoot(scope: Scope): Node | null {
  const scope2 = codePathScope(scope);
  if (scope2 === null) return null;
  const kind = scope2.kind();
  const node = scope2.node();
  const node2 = kind === ScopeKind.ClassStaticBlock && node.kind === NodeKind.Func ? node.value.owner() : node;
  return node2;
}

/** A variable's uses, for finding a path from an assignment to a read. */
class Uses implements Value {
  constructor(
    /** In source order. */
    readonly all: Inline<Pinned<Vec<Reference>>>,
    /** Shared by all variables: maps a node to the innermost `a ? b : c` in its statement that has the node in its `b`. */
    readonly conditions: Inline<Pinned<AncestorMemo<Expr | null, Expr | null | undefined>>>,
    /** Shared by all variables: the memo for `writeSiteOf`. */
    readonly writers: Inline<Pinned<AncestorMemo<[Node, Span | null] | null, [Node, Span | null] | null | undefined>>>,
    /** The loops whose body has already been walked from its start. */
    readonly loops: Inline<Pinned<IdSet<Stmt>>>,
    /** How many more steps the search may take. */
    public budget: u32,
    /** True if the variable is in module scope. A module's exports aren't reported. */
    public isInModuleScope: boolean,
  ) {}

  moved(): Uses {
    return new Uses(this.all.moved(), this.conditions.moved(), this.writers.moved(), this.loops.moved(), this.budget, this.isInModuleScope);
  }

  static default(): Uses {
    "use inline";
    return new Uses(
      /* all */ new Vec<Reference>(),
      /* conditions */ AncestorMemo.default(),
      /* writers */ AncestorMemo.default(),
      /* loops */ IdSet.default(),
      /* budget */ 0,
      /* isInModuleScope */ false,
    );
  }

  /** Returns how many of `uses`, which are in source order, start before `offset`. Most variables have few uses. */
  static countBefore(uses: Lasting<Reference[]>, offset: u32): usize {
    switch (uses.length) {
      case 0:
      case 1:
      case 2:
      case 3:
      case 4:
      case 5:
      case 6:
      case 7:
      case 8: {
        let count = 0;
        for (const use of uses) {
          if (!(startOf(use) < offset)) break;
          count++;
        }
        return count;
      }
      default:
        return partitionPoint(uses, 0, uses.length, it => startOf(it) < offset);
    }
  }

  within(this: Pinned<Uses>, span: Span): Lasting<Reference[]> {
    "use inline";
    const from = subarray(this.all.room, Uses.countBefore(this.all.all(), span.start), this.all.length);
    return subarray(from, 0, Uses.countBefore(from, span.end));
  }

  /** Returns the first use at or after `offset`. */
  firstFrom(this: Pinned<Uses>, offset: u32): Reference | null {
    "use inline";
    const at = Uses.countBefore(this.all.all(), offset);
    return at < this.all.length ? this.all.room[at] : null;
  }

  firstWithin(this: Pinned<Uses>, span: Span): Reference | null {
    const reference = this.firstFrom(span.start);
    return reference !== null && startOf(reference) < span.end ? reference : null;
  }

  /** True if the only uses in `span` are `write` and reads in the expression it evaluates first. */
  isOnlyUseIn(this: Pinned<Uses>, write: WriteSite, span: Span): boolean {
    const identifier = startOf(write.identifier);
    const all = this.within(span);
    const found = all.every(
      item =>
        startOf(item) === identifier || (!item.isWrite() && write.expression !== null && write.expression.containsOffset(startOf(item))),
    );
    return found;
  }

  /** Spends one step of the budget. Returns false once it's used up. */
  spendStep(this: Pinned<Uses>): boolean {
    "use inline";
    this.budget = Math.max(this.budget - 1, 0);
    return this.budget > 0;
  }

  /**
   * Walks from `start` to `end`, both in one expression or list of declarators. ESLint's code path follows source
   * order there, except for code that isn't evaluated: the `c` of `a ? b : c` when coming from `b` (`after`, if
   * given, is the node the walk comes from), and what `Uses.pathAround` skips.
   *
   * `countsInType` takes a start offset and returns true if a name in a type there, which isn't evaluated, counts
   * as a read.
   */
  part(this: Pinned<Uses>, after: Node | null, given: [u32, u32], countsInType: (a: u32) => boolean): Flow {
    const [start, end] = given;
    const enclosingCondition = (child: Node, parent: Node): Expr | null | undefined => {
      switch (parent.kind) {
        case NodeKind.Expr: {
          const it = parent.value;
          const cond = it.asCond();
          return cond !== null && nodeEq({ kind: NodeKind.Expr, value: cond[1] }, child) ? it : undefined;
        }
        case NodeKind.Stmt:
        case NodeKind.Func:
        case NodeKind.Member:
        case NodeKind.File:
          return null;
        default:
          return undefined;
      }
    };
    // `offset` is where the search for uses resumes. Nothing that starts before `floor` can be skipped.
    let offset: u32 = start;
    let floor: u32 = start;
    outer: for (;;) {
      const next = this.firstWithin(Span.new(offset, end));
      if (next === null) return { kind: FlowKind.Through };
      for (;;) {
        if (after === null) break;
        const expr = this.conditions.find_2(after, enclosingCondition);
        const condition: Expr | null = expr !== undefined ? expr : null;
        if (condition === null) break;
        const cond = condition.asCond();
        if (cond === null) break;
        const yes = cond[1];
        if (!(startOf(next) >= yes.span().end)) break;
        after = { kind: NodeKind.Expr, value: condition } as Node | null;
        if (startOf(next) < condition.span().end) {
          offset = condition.span().end;
          continue outer;
        }
      }
      if (next.isRead()) {
        const variable = next.symbol();
        const isInType = variable !== null && isTypeOnlyReference(variable, next);
        if (isInType && !countsInType(startOf(next))) return { kind: FlowKind.Unknown };
        return { kind: FlowKind.Read };
      }
      // `x = f(x)`
      const writeSite = writeSiteOf(next, this.writers);
      const evaluatedFirst = writeSite !== null ? writeSite.expression : null;
      const reference = evaluatedFirst !== null ? this.firstWithin(evaluatedFirst) : null;
      if (reference !== null && reference.isRead()) return { kind: FlowKind.Read };
      const detour = this.pathAround(next.node(), floor);
      if (detour !== null) {
        const [lhs, detourLhs] = detour;
        offset = lhs;
        floor = detourLhs;
      } else {
        return { kind: FlowKind.Unknown };
      }
    }
  }

  /** Returns `&&`, `||` or `??`, if `e` is `a && b` or `a &&= b`. */
  static logicalOperator(e: Expr): BinOp | null {
    const binaryOp = e.binaryOp();
    let binOp: BinOp | null;
    if (binaryOp !== null) {
      binOp = binaryOp;
    } else {
      const assignOp = e.assignOp();
      binOp = assignOp !== undefined ? assignOp : null;
    }
    if (binOp !== null) return binOp === BinOp.And || binOp === BinOp.Or || binOp === BinOp.Nullish ? binOp : null;
    return null;
  }

  /**
   * Finds a path that doesn't evaluate `node`. There is one if `node` is in the `b` of `a && b` or in a branch of
   * `a ? b : c` that starts at `floor` or later. Returns where the path continues and the new `floor`, which rules
   * out skipping code that this path has to run.
   */
  pathAround(this: Pinned<Uses>, node: Node, floor: u32): [u32, u32] | null {
    let child = node;
    while (nodeSpan(child).start >= floor && this.spendStep()) {
      const parent = nodeParent(child);
      if (parent.kind === NodeKind.Expr) {
        const e = parent.value;
        const cond = e.asCond();
        if (cond !== null) {
          const [, yes, no] = cond;
          if (nodeEq({ kind: NodeKind.Expr, value: yes }, child)) return [yes.span().end, (no.span().start + 1) >>> 0];
          if (nodeEq({ kind: NodeKind.Expr, value: no }, child)) return [no.span().end, floor];
        } else {
          if (Uses.logicalOperator(e) !== null) {
            const right = e.right();
            if (right !== null && nodeEq({ kind: NodeKind.Expr, value: right }, child)) return this.pathAfterLeftOperand(e, floor);
          }
        }
      } else if (!(parent.kind === NodeKind.Prop || parent.kind === NodeKind.VarDecl)) {
        return null;
      }
      child = parent as Node;
    }
    return null;
  }

  /**
   * `Uses.pathAround` for skipping the right operand of `logical`. ESLint tracks what that implies for the
   * enclosing operators: skipping the `b` of `(a || b) || c` also skips `c`, but in `(a || b) && c` the `c` is
   * evaluated.
   */
  pathAfterLeftOperand(this: Pinned<Uses>, logical: Expr, floor: u32): [u32, u32] | null {
    const logicalOperator = Uses.logicalOperator(logical);
    if (logicalOperator === null) return null;
    const isFalse = logicalOperator === BinOp.And;
    let decided = logical;
    while (this.spendStep()) {
      const parent = decided.parent();
      if (parent.kind === NodeKind.Expr) {
        const outerOperator = parent.value;
        const logicalOperator = Uses.logicalOperator(outerOperator);
        const skipsIfFalse = logicalOperator !== null ? logicalOperator === BinOp.And : null;
        const right = outerOperator.right();
        if (skipsIfFalse !== null && right !== null) {
          if (!right.eq2(decided) && skipsIfFalse !== isFalse) return [decided.span().end, (right.span().start + 1) >>> 0];
          decided = outerOperator;
        } else {
          const cond = outerOperator.asCond();
          if (cond !== null && cond[0].eq2(decided)) return null;
          return [decided.span().end, floor];
        }
      } else {
        if (parent.kind === NodeKind.Stmt) {
          const tag = parent.value.tag();
          if (tag === StmtTag.If || tag === StmtTag.While || tag === StmtTag.DoWhile || tag === StmtTag.For) return null;
        }
        return [decided.span().end, floor];
      }
    }
    return null;
  }

  expression(this: Pinned<Uses>, e: Expr): Flow {
    "use inline";
    return this.part(null, [e.span().start, e.span().end], given => true);
  }

  optionalExpression(this: Pinned<Uses>, e: Expr | null): Flow {
    return e !== null ? this.expression(e) : { kind: FlowKind.Through };
  }

  declarations(this: Pinned<Uses>, declarators: List<VarDecl>): Flow {
    const first = declarators.first(VarDecl);
    const last = declarators.last(VarDecl);
    if (first !== null && last !== null) {
      // A name in a declarator's type annotation doesn't count as a read.
      return this.part(null, [first.span().start, last.span().end], at => {
        const around = declarators.around(at, VarDecl);
        const expr = around !== null ? around.init() : null;
        return expr !== null && expr.span().containsOffset(at);
      });
    }
    return { kind: FlowKind.Through };
  }

  /** Walks the `init` of a `for`. */
  head(this: Pinned<Uses>, statement: Stmt): Flow {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Expr) return this.expression(kind.value);
    if (kind.kind === StmtKindTag.Var) {
      const declarators = kind.value;
      return this.declarations(declarators);
    }
    return { kind: FlowKind.Unknown };
  }

  /** Walks `list` from the end of `after`, one of its statements, or from its start. */
  statements(this: Pinned<Uses>, list: List<Stmt>, after: Stmt | null): Flow {
    // `walkedEnd` is the end of the last statement walked. `offset` is where the search for uses resumes.
    let walkedEnd: u32;
    let offset: u32;
    if (after !== null) {
      walkedEnd = after.span().end;
      offset = after.span().end;
    } else {
      const first = list.first(Stmt);
      if (first !== null) {
        walkedEnd = 0;
        offset = first.span().start;
      } else {
        return { kind: FlowKind.Through };
      }
    }
    let walkedEnd2: u32 = walkedEnd;
    let offset2: u32 = offset;
    for (;;) {
      const reference = this.firstFrom(offset2);
      const next: u32 | null = reference !== null ? startOf(reference) : null;
      const stmt = next !== null ? list.aroundWithPrevious(next) : null;
      if (stmt === null) {
        const last = list.last(Stmt);
        if (!(last !== null && last.spannedSpan().end > walkedEnd2)) return { kind: FlowKind.Through };
        const tag = last.tag();
        if (next !== null && next < last.span().end) return { kind: FlowKind.Unknown };
        if (last.isKnownToComplete()) return { kind: FlowKind.Through };
        if (tag === StmtTag.Break || tag === StmtTag.Continue) {
          // True if there's a path from `offset` to the start of `statement`. If the previous statement's end is
          // reachable, so are the ends of the ones before it.
          const previous = list.before(last.span().start);
          if (previous === null || previous.span().start < offset2 || previous.isKnownToComplete()) {
            return { kind: FlowKind.Jumps, value: last };
          }
        }
        return { kind: FlowKind.Unknown };
      }
      const [statement, previous] = stmt;
      if (previous !== null && previous.span().start >= offset2 && !previous.isKnownToComplete()) return { kind: FlowKind.Unknown };
      const flow = this.statementWithUses(statement);
      if (flow.kind === FlowKind.Through) {
        const next = statement.span().end;
        const nextEnd = statement.span().end;
        walkedEnd2 = next;
        offset2 = nextEnd;
      } else {
        return flow;
      }
    }
  }

  /** Walks from the start of `statement`. */
  statement(this: Pinned<Uses>, statement: Stmt): Flow {
    "use inline";
    if (this.firstWithin(statement.span()) === null) {
      if (statement.isKnownToComplete()) return { kind: FlowKind.Through };
      return { kind: FlowKind.Unknown };
    }
    return this.statementWithUses(statement);
  }

  /** Walks from the start of `statement`, which uses the variable. */
  statementWithUses(this: Pinned<Uses>, statement: Stmt): Flow {
    if (this.budget < 1) return { kind: FlowKind.Unknown };
    const budget = this.budget - 1;
    this.budget = budget;
    const kind = statement.kind();
    let e: Expr;
    let left: Stmt;
    let expr: Expr;
    let body: Stmt;
    arm2: {
      arm: {
        switch (kind.kind) {
          case StmtKindTag.Expr:
            return this.expression(kind.value);
          case StmtKindTag.Return:
            if (kind.value !== null) {
              e = kind.value;
              break arm;
            }
            break;
          case StmtKindTag.Throw:
            e = kind.value;
            break arm;
          case StmtKindTag.Var: {
            const declarators = kind.value;
            return this.declarations(declarators);
          }
          case StmtKindTag.Block:
            return this.statements(kind.value, null);
          case StmtKindTag.Labeled:
            return flowOr(this.statement(kind.body), { kind: FlowKind.Unknown });
          case StmtKindTag.If: {
            const { test, yes } = kind;
            const no = kind.no;
            const flow = this.expression(test);
            if (flow.kind !== FlowKind.Through) return flow;
            const yes2 = this.statement(yes);
            return flowOr(yes2, no !== null ? this.statement(no) : { kind: FlowKind.Through });
          }
          case StmtKindTag.While: {
            const { test, body } = kind;
            const flow = this.expression(test);
            if (flow.kind !== FlowKind.Through) return flow;
            const out: Flow = isLiteral(test) ? { kind: FlowKind.Unknown } : { kind: FlowKind.Through };
            return flowOr(this.body(body), out);
          }
          case StmtKindTag.DoWhile: {
            const { body, test } = kind;
            const flow = flowOr(this.statement(body), { kind: FlowKind.Unknown });
            if (flow.kind !== FlowKind.Through) return flow;
            const flow2 = this.expression(test);
            if (flow2.kind !== FlowKind.Through) return flow2;
            if (isLiteral(test)) return { kind: FlowKind.Unknown };
            return { kind: FlowKind.Through };
          }
          case StmtKindTag.For: {
            const init = kind.init;
            const test = kind.test;
            const update = kind.update;
            const body = kind.body;
            const flow: Flow = init !== null ? this.head(init) : { kind: FlowKind.Through };
            if (flow.kind !== FlowKind.Through) return flow;
            const flow2 = this.optionalExpression(test);
            if (flow2.kind !== FlowKind.Through) return flow2;
            const out: Flow = test !== null && !isLiteral(test) ? { kind: FlowKind.Through } : { kind: FlowKind.Unknown };
            const statement = this.statement(body);
            if (statement.kind === FlowKind.Read) return { kind: FlowKind.Read };
            if (statement.kind === FlowKind.Through && this.optionalExpression(update).kind === FlowKind.Read) {
              return { kind: FlowKind.Read };
            }
            return out;
          }
          case StmtKindTag.ForIn: {
            const { left: left2, expr: expr2, body: body2 } = kind;
            left = left2;
            expr = expr2;
            body = body2;
            break arm2;
          }
          case StmtKindTag.ForOf: {
            const { left: left2, expr: expr2, body: body2 } = kind;
            left = left2;
            expr = expr2;
            body = body2;
            break arm2;
          }
          case StmtKindTag.Switch: {
            const { expr, cases } = kind;
            const flow = this.expression(expr);
            if (flow.kind !== FlowKind.Through) return flow;
            for (const case_ of cases.each(Case)) {
              if (this.budget < 1) return { kind: FlowKind.Unknown };
              const budget = this.budget - 1;
              this.budget = budget;
              if (this.optionalExpression(case_.test()).kind !== FlowKind.Through) return { kind: FlowKind.Unknown };
            }
            let noUselessAssignmentFlow: Flow = cases.some(Case, case2 => case2.isDefault())
              ? { kind: FlowKind.Unknown }
              : { kind: FlowKind.Through };
            // The flow from the start of the next case.
            let next: Flow = { kind: FlowKind.Through };
            const iterator: Pinned<AstIter<Case>> = cases.iter();
            for (let case_: Case | null = iterator.nextBack(Case); case_ !== null; case_ = iterator.nextBack(Case)) {
              const flow = this.statements(case_.body(), null);
              let flow2: Flow;
              if (flow.kind === FlowKind.Through) {
                flow2 = next;
              } else {
                done2: {
                  if (flow.kind === FlowKind.Jumps) {
                    const jump = flow.value;
                    const kind = jump.kind();
                    if (kind.kind === StmtKindTag.Break && kind.value === null) {
                      flow2 = { kind: FlowKind.Through };
                      break done2;
                    }
                  }
                  flow2 = flowOr(flow, { kind: FlowKind.Unknown });
                }
              }
              next = flow2;
              noUselessAssignmentFlow = flowOr(noUselessAssignmentFlow, next);
            }
            return noUselessAssignmentFlow;
          }
          case StmtKindTag.Try: {
            const block = kind.block;
            const handler = kind.handler;
            const finalizer = kind.finalizer;
            let flow = flowOr(this.statement(block), { kind: FlowKind.Unknown });
            if (handler !== null && flow.kind !== FlowKind.Read && this.throwsBeforeWrite(block))
              flow = flowOr(flow, this.statement(handler));
            if (flow.kind !== FlowKind.Through) return flow;
            return finalizer !== null ? flowOr(this.statement(finalizer), { kind: FlowKind.Unknown }) : { kind: FlowKind.Through };
          }
          case StmtKindTag.ExportDefault:
            return this.expression(kind.value);
          case StmtKindTag.Fn:
            if (this.within(statement.span()).some(x => x.isRead())) {
              // A function can run at any time, so anything it reads may be read.
              // Same for a class's methods. Otherwise it's read where the class is defined.
              return { kind: FlowKind.Read };
            }
            break;
          case StmtKindTag.ExportNamed:
          case StmtKindTag.ImportEquals:
            return { kind: FlowKind.Read };
          case StmtKindTag.Class:
            if (this.within(statement.span()).every(x => !x.isWrite())) return { kind: FlowKind.Read };
            break;
        }
        return { kind: FlowKind.Unknown };
      }
      if (this.expression(e).kind === FlowKind.Read) return { kind: FlowKind.Read };
      return { kind: FlowKind.Unknown };
    }
    const flow = this.expression(expr);
    if (flow.kind !== FlowKind.Through) return flow;
    if (this.firstWithin(left.span()) !== null) return { kind: FlowKind.Through };
    return flowOr(this.body(body), { kind: FlowKind.Through });
  }

  /**
   * True if there's a path from the start of a `try` statement's block to the `catch` block that doesn't assign to
   * the variable. ESLint assumes the first identifier evaluated in the block can throw. At the latest that's the
   * variable's own name, before it's assigned. Inside a nested `try` statement, the throw goes to that statement
   * instead.
   */
  throwsBeforeWrite(this: Pinned<Uses>, block: Stmt): boolean {
    const reference = this.firstWithin(block.span());
    if (reference === null) return false;
    const first = startOf(reference);
    const block2 = block.asBlock();
    const all: Lasting<List<Stmt>[]> = block2 !== null ? [block2] : [];
    for (const part of all) {
      for (const statement of part.each(Stmt)) {
        if (this.budget < 1) return false;
        const budget = this.budget - 1;
        this.budget = budget;
        const kind = statement.kind();
        if (statement.span().end <= first) {
          const tag = statement.tag();
          if (!(tag === StmtTag.Expr || tag === StmtTag.Var)) return false;
        } else {
          if (kind.kind === StmtKindTag.Expr) {
            const kind2 = kind.value.kind();
            if (kind2.kind === ExprKindTag.Assign || kind2.kind === ExprKindTag.Unary) {
              const it =
                kind2.kind === ExprKindTag.Assign ? kind2.target : kind2.kind === ExprKindTag.Unary ? kind2.operand : unreachable();
              return it.tag() === ExprTag.Ident && it.span().start === first;
            }
            return false;
          }
          return false;
        }
      }
    }
    return false;
  }

  /** Walks from the start of a loop's body. Only `Flow.Read` matters. */
  body(this: Pinned<Uses>, body: Stmt): Flow {
    if (this.statement(body).kind === FlowKind.Read) return { kind: FlowKind.Read };
    return { kind: FlowKind.Unknown };
  }

  /** True if the variable can be read after `aLoop`'s test. `test` is `null` if the loop has none. */
  isReadAfterTest(this: Pinned<Uses>, aLoop: Stmt, test: Expr | null, body: Stmt): boolean {
    if (this.loops.insert(aLoop)) {
      if (this.statement(body).kind === FlowKind.Read) return true;
    }
    return test !== null && !isLiteral(test) && this.isReadAfter(aLoop);
  }

  isReadFromTest(this: Pinned<Uses>, aLoop: Stmt, test: Expr | null, body: Stmt): boolean {
    const optionalExpression = this.optionalExpression(test);
    if (optionalExpression.kind === FlowKind.Read) return true;
    if (optionalExpression.kind === FlowKind.Through) return this.isReadAfterTest(aLoop, test, body);
    return false;
  }

  /** True if the variable can be read after the end of `aLoop`'s body, which is also where a `continue` jumps to. */
  isReadAfterBody(this: Pinned<Uses>, aLoop: Stmt): boolean {
    const kind = aLoop.kind();
    let test: Expr;
    let body: Stmt;
    let left: Stmt;
    let body2: Stmt;
    arm2: {
      switch (kind.kind) {
        case StmtKindTag.While: {
          const { test: test2, body: body2 } = kind;
          test = test2;
          body = body2;
          break;
        }
        case StmtKindTag.DoWhile: {
          const body2 = kind.body;
          test = kind.test;
          body = body2;
          break;
        }
        case StmtKindTag.For: {
          const test = kind.test;
          const update = kind.update;
          const body = kind.body;
          const optionalExpression = this.optionalExpression(update);
          if (optionalExpression.kind === FlowKind.Read) return true;
          if (optionalExpression.kind === FlowKind.Through) return this.isReadFromTest(aLoop, test, body);
          return false;
        }
        case StmtKindTag.ForIn: {
          const { left: left2, body } = kind;
          left = left2;
          body2 = body;
          break arm2;
        }
        case StmtKindTag.ForOf: {
          const { left: left2, body } = kind;
          left = left2;
          body2 = body;
          break arm2;
        }
        default:
          return false;
      }
      return this.isReadFromTest(aLoop, test, body);
    }
    if (this.loops.insert(aLoop)) {
      if (this.firstWithin(left.span()) === null && this.statement(body2).kind === FlowKind.Read) return true;
    }
    return this.isReadAfter(aLoop);
  }

  /** True if the variable can be read after a `break` or a `continue`. */
  isReadAfterJump(this: Pinned<Uses>, jump: Stmt): boolean {
    const kind = jump.kind();
    let label: Name | null;
    let isBreak: boolean;
    if (kind.kind === StmtKindTag.Break) {
      const label2 = kind.value;
      label = label2;
      isBreak = true;
    } else if (kind.kind === StmtKindTag.Continue) {
      const label2 = kind.value;
      label = label2;
      isBreak = false;
    } else {
      return false;
    }
    let inner = jump;
    const iterator = pinned(nodeAncestors({ kind: NodeKind.Stmt, value: jump }));
    for (let ancestor = iterator.next(); ancestor !== null; ancestor = iterator.next()) {
      if (ancestor.kind !== NodeKind.Stmt) {
        if (ancestor.kind === NodeKind.Case) continue;
        return false;
      }
      const target = ancestor.value;
      // ESLint doesn't connect every exit from a `finally` block.
      const kind = target.kind();
      if (kind.kind === StmtKindTag.Try && kind.finalizer !== null && kind.finalizer.eq(inner)) return false;
      inner = target;
      const tag = target.tag();
      let isLoop: boolean;
      switch (tag) {
        case StmtTag.While:
        case StmtTag.DoWhile:
        case StmtTag.For:
        case StmtTag.ForIn:
        case StmtTag.ForOf:
          isLoop = true;
          break;
        default:
          isLoop = false;
      }
      const targetKind = target.kind();
      if (targetKind.kind === StmtKindTag.Labeled && label !== null) {
        const it = targetKind.label;
        let body = targetKind.body;
        if (it.eq2(label)) {
          if (isBreak) return this.isReadAfter(target);
          for (;;) {
            const kind = body.kind();
            if (kind.kind !== StmtKindTag.Labeled) break;
            body = kind.body;
          }
          return this.isReadAfterBody(body);
        }
      }
      if (label === null && isLoop && !isBreak) return this.isReadAfterBody(target);
      if (label === null && isBreak && (isLoop || target.tag() === StmtTag.Switch)) return this.isReadAfter(target);
    }
    return false;
  }

  /**
   * True if the variable can be read after the end of `statement`, or if an assignment in it isn't reported for
   * another reason.
   */
  isReadAfter(this: Pinned<Uses>, statement: Stmt): boolean {
    for (;;) {
      if (this.budget < 1) return false;
      const budget = this.budget - 1;
      this.budget = budget;
      const parent = statement.parent();
      // The parent's statement list, or the parent itself if it's a statement without one.
      let list: List<Stmt> | null;
      let parentStatement: [Stmt, StmtKind] | null;
      switch (parent.kind) {
        case NodeKind.Func:
          list = parent.value.bodyStatements();
          parentStatement = null;
          break;
        case NodeKind.File: {
          const file = parent.value;
          list = astBody(file);
          parentStatement = null;
          break;
        }
        case NodeKind.Case:
          list = parent.value.body();
          parentStatement = null;
          break;
        case NodeKind.Stmt: {
          const it = parent.value;
          const block = it.asBlock();
          if (block !== null) {
            list = block;
            parentStatement = null;
          } else {
            list = null;
            parentStatement = [it, it.kind()];
          }
          break;
        }
        default:
          list = null;
          parentStatement = null;
      }
      if (list !== null) {
        let flow = this.statements(list, statement);
        let container = parent;
        const node = nodeParent(parent);
        if (parent.kind === NodeKind.Case && node.kind === NodeKind.Stmt) {
          const case_ = parent.value;
          const switch_ = node.value;
          const kind = switch_.kind();
          if (kind.kind === StmtKindTag.Switch) {
            const cases = kind.cases;
            // It falls through to the following cases.
            let following = cases.after(case_.span().start, Case);
            while (flow.kind === FlowKind.Through) {
              const next = following;
              if (next === null) break;
              following = cases.after(next.span().start, Case);
              if (this.budget < 1) return false;
              const budget = this.budget - 1;
              this.budget = budget;
              flow = this.statements(next.body(), null);
            }
            container = { kind: NodeKind.Stmt, value: switch_ } as Node;
          }
        }
        if (flow.kind === FlowKind.Read) return true;
        if (flow.kind === FlowKind.Jumps) {
          const jump = flow.value;
          return this.isReadAfterJump(jump);
        }
        if (flow.kind === FlowKind.Through && container.kind === NodeKind.Stmt) statement = container.value;
        else return false;
        continue;
      }
      if (parentStatement === null) return false;
      const [parentStatementParent, kind] = parentStatement;
      // An assignment in a `try` statement's block is never reported.
      matched: {
        switch (kind.kind) {
          case StmtKindTag.If:
          case StmtKindTag.Labeled:
            break matched;
          case StmtKindTag.Try: {
            if (kind.block.eq(statement)) return true;
            const finalizer = kind.finalizer;
            if (finalizer !== null && finalizer.eq(statement)) {
              // A `finally` block that's only entered through a `return` doesn't continue after the `try` statement.
              if (!parentStatementParent.isKnownToComplete()) return false;
              break matched;
            }
            const finalizer2 = kind.finalizer;
            const flow: Flow = finalizer2 !== null ? this.statement(finalizer2) : { kind: FlowKind.Through };
            if (flow.kind === FlowKind.Read) return true;
            if (flow.kind !== FlowKind.Through) return false;
            break matched;
          }
          case StmtKindTag.For:
            if (kind.init !== null) {
              const init = kind.init;
              const { test, body } = kind;
              if (init.eq(statement)) return this.isReadFromTest(parentStatementParent, test, body);
            }
            if (kind.body.eq(statement)) return this.isReadAfterBody(parentStatementParent);
            break;
          case StmtKindTag.While:
            if (kind.body.eq(statement)) return this.isReadAfterBody(parentStatementParent);
            break;
          case StmtKindTag.DoWhile:
            if (kind.body.eq(statement)) return this.isReadAfterBody(parentStatementParent);
            break;
          case StmtKindTag.ForIn:
            if (kind.body.eq(statement)) return this.isReadAfterBody(parentStatementParent);
            break;
          case StmtKindTag.ForOf:
            if (kind.body.eq(statement)) return this.isReadAfterBody(parentStatementParent);
            break;
        }
        return false;
      }
      statement = parentStatementParent;
    }
  }

  /** True if the statements alone prove that `write` isn't reported. */
  isKnownToBeRead(this: Pinned<Uses>, write: WriteSite): boolean {
    this.loops.clear();
    this.budget = 200;
    const node = write.node;
    let statement: Node | null;
    if (node.kind === NodeKind.VarDecl) {
      statement = node.value.parent();
    } else {
      // Stop at a function, so an arrow function's expression body doesn't find the statement around the
      // function.
      const iterator = pinned(nodeAncestors(node));
      let found: Node | null = null;
      for (let it = iterator.next(); it !== null; it = iterator.next()) {
        if (it.kind === NodeKind.Stmt || it.kind === NodeKind.Func || it.kind === NodeKind.Member) {
          found = it;
          break;
        }
      }
      statement = found;
    }
    if (!(statement !== null && statement.kind === NodeKind.Stmt)) return false;
    const statement2 = statement.value;
    if (!statement2.isReachable() || (this.isInModuleScope && statement2.tag() === StmtTag.Var && statement2.isExported())) return true;
    const kind = statement2.kind();
    // The part of the statement that contains the assignment.
    let part: Span;
    switch (kind.kind) {
      case StmtKindTag.Expr:
      case StmtKindTag.Var:
      case StmtKindTag.Return:
      case StmtKindTag.Throw:
        part = statement2.span();
        break;
      case StmtKindTag.If:
        part = kind.test.span();
        break;
      case StmtKindTag.While:
        part = kind.test.span();
        break;
      case StmtKindTag.DoWhile:
        part = kind.test.span();
        break;
      case StmtKindTag.Switch: {
        const expr = kind.expr;
        if (expr.span().containsOffset(startOf(write.identifier))) {
          part = expr.span();
          break;
        }
        return false;
      }
      case StmtKindTag.ForIn: {
        const expr = kind.expr;
        if (expr.span().containsOffset(startOf(write.identifier))) {
          part = expr.span();
          break;
        }
        return false;
      }
      case StmtKindTag.ForOf: {
        const expr = kind.expr;
        if (expr.span().containsOffset(startOf(write.identifier))) {
          part = expr.span();
          break;
        }
        return false;
      }
      case StmtKindTag.For: {
        const { init, test, update } = kind;
        const parts = init !== null ? init.span() : null;
        const parts2 = test !== null ? test.span() : null;
        const parts3 = update !== null ? update.span() : null;
        const identifier = write.identifier.span();
        let part2: Span | null = null;
        for (const item of [parts, parts2, parts3] as const) {
          if (item === null) continue;
          if (item.contains(identifier)) {
            part2 = item;
            break;
          }
        }
        if (part2 !== null) part = part2;
        else return false;
        break;
      }
      default:
        return false;
    }
    if (!this.isOnlyUseIn(write, nodeSpan(write.node))) return false;
    const part2 = this.part(write.node, [nodeSpan(write.node).end, part.end], given => false);
    if (part2.kind === FlowKind.Read) return true;
    if (part2.kind !== FlowKind.Through) return false;
    switch (kind.kind) {
      case StmtKindTag.Expr:
      case StmtKindTag.Var:
        return this.isReadAfter(statement2);
      case StmtKindTag.If: {
        const { yes, no } = kind;
        const yes2 = this.statement(yes);
        const flow = flowOr(yes2, no !== null ? this.statement(no) : { kind: FlowKind.Through });
        if (flow.kind === FlowKind.Read) return true;
        if (flow.kind === FlowKind.Through) return this.isReadAfter(statement2);
        return false;
      }
      case StmtKindTag.While:
        return this.isReadAfterTest(statement2, kind.test, kind.body);
      case StmtKindTag.For: {
        const { test, body } = kind;
        if (test !== null && test.span().equals(part)) return this.isReadAfterTest(statement2, test, body);
        return this.isReadFromTest(statement2, test, body);
      }
      default:
        return false;
    }
  }
}

/**
 * Returns the end of the outermost of `blocks` that contains `identifier`. The blocks are in source order, and each
 * one's end has been raised to the largest end so far.
 */
function endOfEnclosingBlock(blocks: Lasting<Span[]>, identifier: Span): u32 | null {
  const before = partitionPoint(blocks, 0, blocks.length, block => block.start <= identifier.start);
  if (before < 1) return null;
  const at = before - 1;
  if (at >= blocks.length) return null;
  const block = blocks[at];
  return identifier.end <= block.end ? block.end : null;
}

class OfNoUselessAssignmentBinding {
  static hashOne(self: Binding): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: Binding, other: Binding): boolean {
    "use inline";
    return self.eq(other);
  }
}
