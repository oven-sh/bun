"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes } from "../../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf, unreachable } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, pinned, searchBy } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { OfBytes4 } from "../../../common/manuals.ts";
import { type Class, type Func, Member, Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag, getOperandOfExprKind, getTestOfExprKind } from "../../ast/expr.ts";
import { type List, slice } from "../../ast/index.ts";
import { nodeEnclosingFunction, nodeSpan } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag, type VarDecl, getTestOfStmtKind, getTestOfStmtKind_2 } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { type Node as WalkNode, NodeKind } from "../../ast/walk.ts";
import type { Cx, Details } from "../../context.ts";
import { objectBoolOr, objectGet, objectOf, objectStr, optionsObject } from "../../options.ts";
import { Kind as LintRuleKind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { nameOfTsNode2 } from "../../types/locate.ts";
import { TsNode } from "../../types/node.ts";
import { TsSymbol } from "../../types/symbol.ts";
import { getWellKnownSymbolPropertyOfType, isThenableType_TsNode, isTypeFlagSet, unionConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { isPromiseLike } from "../../types/utils/builtin-symbol-likes.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { isArrayMethodCallWithPredicate } from "../../types/utils/is-array-method-call-with-predicate.ts";
import { isRestParameterDeclaration } from "../../types/utils/misc.ts";
import { parseFinallyCall } from "../../types/utils/promise-utils.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { tsgolintFunctionHeadLoc } from "../../utils/oxlint.ts";
import { getFunctionHeadLoc } from "../../utils/ts-utils/head-loc.ts";
import { query } from "../../../model/lint/ast.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { TYPE_FLAGS_VOID } from "../../../sema/check/services/vocabulary.ts";
import { BinOp, ExprTag, Keyword, MemberKind, PropKind, UnOp, VarKind } from "../../../sema/hir.ts";
import { type Json, jsonAsBool } from "../../../sema/json.ts";
import { Kind as SemaNodeKind } from "../../../sema/node.ts";

/** Disallow Promises in places not designed to handle them. */
export class NoMisusedPromises implements Value {
  constructor(
    /** `null` if conditionals aren't checked. */
    readonly checksConditionals: FlagUnions | null,
    public checksSpreads: boolean,
    readonly checksVoidReturn: ChecksVoidReturn,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-misused-promises", LintRuleKind.Problem).withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withStmts([StmtTag.If, StmtTag.For, StmtTag.While, StmtTag.DoWhile])
      .withExprs([ExprTag.Cond, ExprTag.Unary])
      .withExprs([ExprTag.Binary])
      .withExprs([ExprTag.Call, ExprTag.New])
      .classes()
      .withStmts([StmtTag.Interface])
      .withStmts([StmtTag.Return])
      .withExprs([ExprTag.Assign])
      .varDecls()
      .withExprs([ExprTag.Spread])
      .props();
  }

  /** Checks an operand that isn't a logical expression itself. */
  checkConditionalOperand(this: Pinned<NoMisusedPromises>, node: Expr, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    if (!canBeThenable(node, cx.state.thenablePrimitives)) return;
    const tsNode = node.tsNodeForType();
    const isMisused =
      isAlwaysThenable(tsNode) ||
      holdsFor(this.checksConditionals, checksConditionals =>
        checksConditionals !== null && checksConditionals === FlagUnions.All
          ? isSometimesThenable(tsNode)
          : checksConditionals !== null && checksConditionals === FlagUnions.Strict && hasMatchingPromiseTypeArgument(tsNode),
      );
    if (isMisused) {
      const gone = pinned(
        cx.report(node, CONDITIONAL).labelsWith(labels => {
          tsgolintLabelsOfValue(labels, node, null);
        }),
      );
      gone.drop();
    }
  }

  /** Checks a test, including all the operands of the logical operators it consists of. */
  checkTest(this: Pinned<NoMisusedPromises>, test: Expr, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    const rest = pinned(new Vec<Expr>(96));
    rest.push(test);
    while (rest.length > 0) {
      const node = rest.pop();
      const node2 = node.withJsdocCast();
      const kind = node2.kind();
      if (kind.kind === ExprKindTag.Binary && isLogicalOperator(kind.op)) {
        const { left, right } = kind;
        rest.pushAll(right, left);
      } else {
        this.checkConditionalOperand(node2, cx);
      }
    }
  }

  checkTestOfStatement(this: Pinned<NoMisusedPromises>, node: Stmt, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    const kind = node.kind();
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
      // tsgolint doesn't check a test that's an assignment, unless it's parenthesized.
      if (!(cx.base.file.language.isOxlint && test.tag() === ExprTag.Assign && !test.isParenthesized())) this.checkTest(test, cx);
    }
  }

  checkTestOfExpression(this: Pinned<NoMisusedPromises>, node: Expr, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    const kind = node.kind();
    if (kind.kind === ExprKindTag.Cond || (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not)) {
      const test =
        kind.kind === ExprKindTag.Cond
          ? getTestOfExprKind(kind)
          : kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not
            ? getOperandOfExprKind(kind)
            : unreachable();
      this.checkTest(test, cx);
    }
  }

  /**
   * Outside a test only the left operand is converted to a boolean, and not for `??`. A left operand that's a
   * logical expression gets its own call.
   */
  checkLogicalExpression(this: Pinned<NoMisusedPromises>, node: Expr, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    const kind = node.kind();
    if (!(kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or))) return;
    const left = kind.left.withJsdocCast();
    const leftKind = left.kind();
    if (
      (leftKind.kind === ExprKindTag.Binary && isLogicalOperator(leftKind.op)) ||
      !canBeThenable(left, cx.state.thenablePrimitives) ||
      isInTest(node, cx.state.tests)
    )
      return;
    this.checkConditionalOperand(left, cx);
  }

  checkArrayPredicates(this: Pinned<NoMisusedPromises>, node: Expr, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Call) return;
    const call = kind.value;
    const known = cx.state.callableLiterals;
    const callback = call.args().first(Expr);
    if (!(callback !== null && canBeFunction(callback, known))) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // For tsgolint `(a.filter)` is a `ParenthesizedExpression`, so the callee isn't an access expression.
    // Upstream listens for every `MemberExpression` directly in a call: the callee, and any arguments that are one.
    // tsgolint has one where ESLint has a `ChainExpression`, and none in parentheses.
    if (
      (isOxlint && call.callee().isParenthesized()) ||
      !isArrayMethodCallWithPredicate(node) ||
      !returnsThenable(callback.tsNodeForType())
    )
      return;
    let count = 0;
    for (const it of call.args().each(Expr)) {
      const tag = it.tag();
      if (!((tag === ExprTag.Dot || tag === ExprTag.Index) && (isOxlint ? !it.isParenthesized() : !it.isChainRoot()))) continue;
      count++;
    }
    const end = count + 1;
    for (let i = 0; i < end; i++) {
      const gone = pinned(
        cx.report(reportSpan(callback), PREDICATE).labelsWith(labels => {
          tsgolintLabelsOfValue(labels, callback, null);
        }),
      );
      gone.drop();
    }
  }

  checkArguments(this: Pinned<NoMisusedPromises>, node: Expr, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    const kind = node.kind();
    if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return;
    const call = kind.value;
    const arguments_ = pinned(new Vec<Argument>(80));
    let count = 0;
    for (const argument of call.args().each(Expr)) {
      const i = count++;
      if (!(canBeFunction(argument, cx.state.callableLiterals) && returnsThenable(argument.tsNodeForType()))) continue;
      arguments_.push(new Argument(/* index */ i, /* node */ argument, Accepted.default(), /* parameterType */ null));
    }
    // tsgolint does report `finally`.
    if (arguments_.length === 0 || (!cx.base.file.language.isOxlint && isPromiseFinallyMethod(node))) return;
    voidFunctionArguments(node, call, arguments_.all());
    for (const argument of arguments_.all()) {
      if (argument.accepted.voidReturn && !argument.accepted.thenableReturn) {
        const gone = pinned(
          cx.report(reportSpan(argument.node), VOID_RETURN_ARGUMENT).labelsWith(labels => {
            const expectation = tsgolintExpectationForArgument(node, call, argument.index);
            tsgolintLabelsOfValue(labels, argument.node, expectation);
          }),
        );
        gone.drop();
      }
    }
  }

  checkAssignment(this: Pinned<NoMisusedPromises>, node: Expr, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Assign) return;
    const { target, value } = kind;
    // A default in a destructuring assignment is an `AssignmentPattern`. For tsgolint it's a `BinaryExpression`
    // like any assignment, except in `{ a = b }`.
    let isPattern: boolean;
    if (cx.base.file.language.isOxlint) {
      const parent = node.parent();
      if (parent.kind === NodeKind.Prop && parent.value.kind() === PropKind.Shorthand) isPattern = true;
      else isPattern = false;
    } else {
      isPattern = node.isAssignmentTarget();
    }
    if (isPattern || !canBeFunction(value, cx.state.callableLiterals)) return;
    const left = target.tsNodeForType();
    if (returnsThenable(value.tsNodeWithParentheses()) && isVoidReturningFunctionType(left, left.getTypeAtLocation())) {
      const gone = pinned(
        cx.report(reportSpan(value), VOID_RETURN_VARIABLE).labelsWith(labels => {
          const expectation = tsgolintExpectationForSymbol(target.tsSymbol(), left.getTypeAtLocation());
          tsgolintLabelsOfValue(labels, value, expectation);
        }),
      );
      gone.drop();
    }
  }

  checkVariableDeclaration(this: Pinned<NoMisusedPromises>, node: VarDecl, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    const init = node.init();
    if (init === null) return;
    // tsgolint doesn't handle `using`.
    const isOxlint = cx.base.file.language.isOxlint;
    const annotation = node.ty();
    const isUsing = !isOxlint && node.varKind() === VarKind.Using;
    if (annotation === null && !isUsing) return;
    const initializer = init.tsNodeWithParentheses();
    if (isUsing && hasDisposeMethod(initializer, initializer.getTypeAtLocation(), isThenableReturningFunctionType)) {
      const gone = pinned(
        cx.report(reportSpan(init), VOID_RETURN_VARIABLE).labelsWith(labels => {
          tsgolintLabelsOfValue(labels, init, null);
        }),
      );
      gone.drop();
    }
    if (annotation === null) return;
    // These are neither functions nor disposable.
    const kind = annotation.kind();
    switch (kind.kind) {
      case TypeKindTag.Keyword:
        if (kind.value === Keyword.This) break;
        return;
      case TypeKindTag.StringLit:
      case TypeKindTag.NumberLit:
      case TypeKindTag.BigIntLit:
      case TypeKindTag.BoolLit:
      case TypeKindTag.Template:
        return;
    }
    const name = node.pat().tsNode();
    const variableType = name.getTypeAtLocation();
    if (
      !isOxlint &&
      hasDisposeMethod(name, variableType, isVoidReturningFunctionType) &&
      hasDisposeMethod(initializer, initializer.getTypeAtLocation(), isThenableReturningFunctionType)
    ) {
      const gone = pinned(
        cx.report(reportSpan(init), VOID_RETURN_VARIABLE).labelsWith(labels => {
          tsgolintLabelsOfValue(labels, init, null);
        }),
      );
      gone.drop();
    }
    if (
      isPossiblyFunctionType(annotation, isOxlint) &&
      canBeFunction(init, cx.state.callableLiterals) &&
      isVoidReturningFunctionType(initializer, variableType) &&
      returnsThenable(initializer)
    ) {
      const gone = pinned(
        cx.report(reportSpan(init), VOID_RETURN_VARIABLE).labelsWith(labels => {
          tsgolintLabelsOfValue(labels, init, [annotation.outerSpan(), variableType]);
        }),
      );
      gone.drop();
    }
  }

  /** Reports a function that's a property's value. */
  static reportPropertyFunction(
    functionNode: Func,
    expectation: () => [Span, Type] | null,
    cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>,
  ): void {
    const returnType = functionNode.returnType();
    const reportSpan =
      returnType !== null
        ? returnType.span()
        : returnType === null && cx.base.file.language.isOxlint
          ? tsgolintPromiseRange(functionNode)
          : getFunctionHeadLoc(functionNode);
    const gone = pinned(
      cx.report(reportSpan, VOID_RETURN_PROPERTY).labelsWith(labels => {
        tsgolintLabels(labels, functionNode.typeAtLocation(), true, reportSpan, expectation());
      }),
    );
    gone.drop();
  }

  /** `key: value` and `key` */
  checkPropertyValue(this: Pinned<NoMisusedPromises>, value: Expr, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    const node = value.withJsdocCast();
    if (!canBeFunction(node, cx.state.callableLiterals)) return;
    const initializer = node.tsNodeWithParentheses();
    if (!returnsThenable(initializer)) return;
    const ty = initializer.getContextualType();
    if (!(ty !== null && isVoidReturningFunctionType(initializer, ty))) return;
    // tsgolint's `localPropertyExpectation`
    const expectation = (): [Span, Type] | null => {
      const parent = node.parent();
      if (parent.kind !== NodeKind.Prop) return null;
      const property = parent.value;
      const propertyParent = property.parent();
      if (propertyParent.kind !== NodeKind.Expr) return null;
      const object = propertyParent.value;
      const contextualType = object.tsNode().getContextualType();
      if (contextualType === null) return null;
      const key = property.key();
      if (key === null) return null;
      const name = key.getName();
      if (name === null) return null;
      const symbol = contextualType.getProperty(name.bytes());
      const ty = initializer.getContextualType();
      if (ty === null) return null;
      return tsgolintExpectationForSymbol(symbol, ty);
    };
    const functionNode = node.asFn();
    if (functionNode !== null) {
      NoMisusedPromises.reportPropertyFunction(functionNode, expectation, cx);
      return;
    }
    const gone = pinned(
      cx.report(node, VOID_RETURN_PROPERTY).labelsWith(labels => {
        tsgolintLabelsOfValue(labels, node, expectation());
      }),
    );
    gone.drop();
  }

  /** `key() {}` */
  checkMethod(this: Pinned<NoMisusedPromises>, node: Prop, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    const key = node.key();
    const functionNode = node.func();
    const parent = node.parent();
    if (!(key !== null && functionNode !== null && parent.kind === NodeKind.Expr)) return;
    const obj = parent.value;
    if (key.isComputed() || !returnsThenable(node.tsNode())) return;
    const objType = obj.tsNode().getContextualType();
    if (objType === null) return;
    // tsgolint queries the contextual type itself, by the name without its quotes. A union only has the properties
    // that all of its constituents have.
    const isOxlint = cx.base.file.language.isOxlint;
    const name = key.getName();
    const nameText = name !== null && isOxlint ? name.bytes() : slice(cx.base.file, key.span(cx.base.file));
    let propertySymbol: TsSymbol | null;
    if (isOxlint) {
      propertySymbol = objType.getProperty(nameText);
    } else {
      const iterator = pinned(unionConstituents(objType).iter());
      let found: TsSymbol | null = null;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const property = next.getProperty(nameText);
        if (property !== null) {
          found = property;
          break;
        }
      }
      propertySymbol = found;
    }
    if (propertySymbol === null) return;
    const propertySymbol2 = propertySymbol;
    const name2 = nameOfTsNode2(node);
    const contextualType = propertySymbol2.getTypeAtLocationTsNode(name2);
    if (isVoidReturningFunctionType(name2, contextualType)) {
      const expectation = (): [Span, Type] | null => tsgolintExpectationForSymbol(propertySymbol2, contextualType);
      NoMisusedPromises.reportPropertyFunction(functionNode, expectation, cx);
    }
  }

  checkJsxAttribute(this: Pinned<NoMisusedPromises>, node: Prop, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    const known = cx.state.callableLiterals;
    const value = node.value();
    if (!(value !== null && canBeFunction(value, known))) return;
    const expressionContainer = value.jsxContainerSpan();
    if (expressionContainer === null) return;
    const expression = value.tsNodeForType();
    if (returnsThenable(expression)) {
      const ty = expression.getContextualType();
      if (ty !== null && isVoidReturningFunctionType(expression, ty)) {
        const gone = pinned(
          cx.report(cx.base.file.language.isOxlint ? reportSpan(value) : expressionContainer, VOID_RETURN_ATTRIBUTE).labelsWith(labels => {
            tsgolintLabelsOfValue(labels, value, null);
          }),
        );
        gone.drop();
      }
    }
  }

  checkReturnStatement(this: Pinned<NoMisusedPromises>, node: Stmt, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    const kind = node.kind();
    if (!(kind.kind === StmtKindTag.Return && kind.value !== null)) return;
    const argument = kind.value;
    if (!canBeFunction(argument, cx.state.callableLiterals)) return;
    // A `return` outside a function is legal in a CommonJS module.
    const functionNode = nodeEnclosingFunction({ kind: NodeKind.Stmt, value: node });
    if (functionNode === null) return;
    const isOxlint = cx.base.file.language.isOxlint;
    const returnType = functionNode.returnType();
    if (returnType !== null && !isPossiblyFunctionType(returnType, isOxlint)) return;
    const expression = argument.tsNodeWithParentheses();
    if (returnsThenable(expression)) {
      const ty = expression.getContextualType();
      if (ty !== null && isVoidReturningFunctionType(expression, ty)) {
        const gone = pinned(
          cx.report(reportSpan(argument), VOID_RETURN_RETURN_VALUE).labelsWith(labels => {
            const returnType = functionNode.returnType();
            const span = returnType !== null ? returnType.outerSpan() : null;
            let span2: Span | null;
            if (span !== null) {
              span2 = span;
            } else {
              const f = (): Span | null => {
                // Or the return type of the signature that a callback gets its types from.
                const contextualType = functionNode.tsNode().getContextualType();
                if (contextualType === null) return null;
                const signatures = contextualType.getCallSignatures();
                const left = pinned(signatures.intoIter());
                let found: TsNode | null = null;
                for (let next = left.next(); next !== null; next = left.next()) {
                  const declaration = next.declaration();
                  if (declaration === null) continue;
                  if (declaration.isInLintedFile()) {
                    found = declaration;
                    break;
                  }
                }
                if (found === null) return null;
                const typeNode = found.typeNode();
                if (typeNode === null) return null;
                return typeNode.span();
              };
              span2 = f();
            }
            const contextualType = expression.getContextualType();
            tsgolintLabelsOfValue(labels, argument, span2 !== null && contextualType !== null ? [span2, contextualType] : null);
          }),
        );
        gone.drop();
      }
    }
  }

  checkClass(this: Pinned<NoMisusedPromises>, node: Class, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    if (node.extends() !== null || !node.implements().isEmpty(TypeNode)) this.checkMembers(node.tsNode(), node.members(), cx);
  }

  checkInterface(this: Pinned<NoMisusedPromises>, node: Stmt, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    const kind = node.kind();
    if (kind.kind === StmtKindTag.Interface) {
      const interface_ = kind.value;
      if (!interface_.extends().isEmpty(TypeNode)) this.checkMembers(node.tsNode(), interface_.members(), cx);
    }
  }

  /**
   * Reports the members that return a Promise where a type that the class or interface `tsNode` extends or
   * implements has a member with the same name that returns void.
   */
  checkMembers(
    this: Pinned<NoMisusedPromises>,
    tsNode: TsNode,
    members: List<Member>,
    cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>,
  ): void {
    let heritageTypes: Pinned<Vec<HeritageType>> | null = null;
    for (const member of members.each(Member)) {
      // Call, construct and index signatures have no name. A private name isn't inherited.
      const key = member.key();
      if (!(key !== null && !key.isPrivate())) continue;
      const nodeMember = member.tsNode();
      if (member.isStatic() || !returnsThenable(nodeMember)) continue;
      // tsgolint uses the name without its quotes, and skips a computed one.
      const name = key.getName();
      let memberName: Bytes;
      if (!cx.base.file.language.isOxlint) memberName = slice(cx.base.file, key.span(cx.base.file));
      else if ((cx.base.file.language.isOxlint as boolean) && name !== null && !key.isComputed()) memberName = name.bytes();
      else continue;
      if (heritageTypes === null) heritageTypes = getHeritageTypes(tsNode);
      for (const heritageType of heritageTypes!.all()) {
        const heritageMember = heritageType.getMemberIfExists(memberName);
        if (heritageMember === null) continue;
        if (isVoidReturningFunctionType(nodeMember, heritageMember.getTypeAtLocationTsNode(nodeMember))) {
          const func = member.func();
          const reportSpan = func !== null && cx.base.file.language.isOxlint ? tsgolintPromiseRange(func) : member.span();
          const gone = pinned(
            cx
              .report(reportSpan, VOID_RETURN_INHERITED_METHOD)
              .data<Pinned<Buf>>("heritageTypeName", heritageType.ty.toText())
              .labelsWith(labels => {
                const memberType = heritageMember.getTypeAtLocationTsNode(nodeMember);
                const expectation = tsgolintExpectationForSymbol(heritageMember, memberType);
                const ty = nodeMember.getTypeAtLocation();
                tsgolintLabels(labels, ty, member.func() !== null, reportSpan, expectation);
              }),
          );
          gone.drop();
        }
      }
    }
  }

  static checkSpreadArgument(argument: Expr, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    const argument2 = argument.withJsdocCast();
    if (isSometimesThenable(argument2.tsNodeWithParentheses())) {
      const dots = Span.before(nodeSpan(argument2.parent()).start, argument2.outerSpan());
      const gone = pinned(
        cx
          .report(argument2, SPREAD)
          .commentsApplyAt(dots)
          .labelsWith(labels => {
            tsgolintLabels(labels, argument2.ty(), argument2.asFn() !== null, dots, null);
          }),
      );
      gone.drop();
    }
  }

  /** `...argument` in an array literal or in a call's arguments. */
  checkSpreadElement(this: Pinned<NoMisusedPromises>, node: Expr, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    const kind = node.kind();
    const nodeParent = node.parent();
    if (!(kind.kind === ExprKindTag.Spread && nodeParent.kind === NodeKind.Expr)) return;
    const argument = kind.value;
    const parent = nodeParent.value;
    // In an `ArrayPattern` it's a `RestElement`, which is a `SpreadElement` for tsgolint.
    const parentKind = parent.kind();
    if (!(parentKind.kind === ExprKindTag.Call || parentKind.kind === ExprKindTag.New)) {
      if (!(parentKind.kind === ExprKindTag.Array && (cx.base.file.language.isOxlint || !parent.isAssignmentTarget()))) return;
    }
    NoMisusedPromises.checkSpreadArgument(argument, cx);
  }

  /** Object literal properties and JSX attributes. */
  checkProp(this: Pinned<NoMisusedPromises>, node: Prop, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    const checks = this.checksVoidReturn;
    const kind = node.kind();
    const isJsxAttribute = node.isJsxAttribute();
    switch (kind) {
      case PropKind.Spread:
        if (isJsxAttribute) return;
        if (!isJsxAttribute) {
          // In an `ObjectPattern` it's a `RestElement`.
          if (this.checksSpreads) {
            const argument = node.value();
            const parent = node.parent();
            if (argument !== null && parent.kind === NodeKind.Expr) {
              const parent2 = parent.value;
              if (cx.base.file.language.isOxlint || !parent2.isAssignmentTarget()) {
                NoMisusedPromises.checkSpreadArgument(argument, cx);
                return;
              }
            }
          }
          return;
        }
        break;
    }
    if (isJsxAttribute) {
      if (checks.attributes) {
        this.checkJsxAttribute(node, cx);
        return;
      }
      return;
    }
    switch (kind) {
      case PropKind.Init:
      case PropKind.Shorthand:
        if (!isJsxAttribute) {
          if (checks.properties) {
            const value = node.value();
            if (value !== null) {
              this.checkPropertyValue(value, cx);
              return;
            }
          }
          return;
        }
        unreachable();
      case PropKind.Method:
        if (!isJsxAttribute) {
          if (checks.properties) {
            this.checkMethod(node, cx);
            return;
          }
          return;
        }
        unreachable();
      default:
        if (!isJsxAttribute) return;
        unreachable();
    }
  }

  static new(options: Lasting<Json[]>): NoMisusedPromises {
    const options2 = optionsObject(options, 0);
    const value = objectGet(options2, "checksConditionals");
    let checksConditionals: FlagUnions | null;
    if (value !== null && jsonAsBool(value) === false) {
      checksConditionals = null;
    } else {
      const str2 = objectStr(objectOf(value), "flagUnions");
      checksConditionals =
        str2 !== null && str2 === "all" ? FlagUnions.All : str2 !== null && str2 === "strict" ? FlagUnions.Strict : FlagUnions.None;
    }
    const checksVoidReturn = objectGet(options2, "checksVoidReturn");
    const isEnabled = (checksVoidReturn !== null ? jsonAsBool(checksVoidReturn) : null) !== false;
    const checksVoidReturn2 = objectOf(checksVoidReturn);
    return new NoMisusedPromises(
      checksConditionals,
      objectBoolOr(options2, "checksSpreads", true),
      new ChecksVoidReturn(
        /* arguments_ */ isEnabled && objectBoolOr(checksVoidReturn2, "arguments", true),
        /* attributes */ isEnabled && objectBoolOr(checksVoidReturn2, "attributes", true),
        /* inheritedMethods */ isEnabled && objectBoolOr(checksVoidReturn2, "inheritedMethods", true),
        /* properties */ isEnabled && objectBoolOr(checksVoidReturn2, "properties", true),
        /* returns */ isEnabled && objectBoolOr(checksVoidReturn2, "returns", true),
        /* variables */ isEnabled && objectBoolOr(checksVoidReturn2, "variables", true),
      ),
    );
  }

  narrow(this: Pinned<NoMisusedPromises>, given: File): On {
    const checks = this.checksVoidReturn;
    let on: Pinned<On> = On.new();
    if (this.checksConditionals !== null) {
      on = on.withStmts([StmtTag.If, StmtTag.For, StmtTag.While, StmtTag.DoWhile]);
      on = on.withExprs([ExprTag.Cond, ExprTag.Unary]);
      on = on.withExprs([ExprTag.Binary]);
      on = on.withExprs([ExprTag.Call]);
    }
    if (checks.arguments_) on = on.withExprs([ExprTag.Call, ExprTag.New]);
    if (checks.inheritedMethods) {
      on = on.classes();
      on = on.withStmts([StmtTag.Interface]);
    }
    if (checks.returns) on = on.withStmts([StmtTag.Return]);
    if (checks.variables) {
      on = on.withExprs([ExprTag.Assign]);
      on = on.varDecls();
    }
    if (this.checksSpreads) on = on.withExprs([ExprTag.Spread]);
    if (this.checksSpreads || checks.attributes || checks.properties) on = on.props();
    return on.copy();
  }

  start(this: Pinned<NoMisusedPromises>, given: File): Pinned<State> | null {
    return State.default();
  }

  onExpr(this: Pinned<NoMisusedPromises>, node: Expr, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    switch (node.tag()) {
      case ExprTag.Cond:
      case ExprTag.Unary:
        this.checkTestOfExpression(node, cx);
        return;
      case ExprTag.Binary:
        this.checkLogicalExpression(node, cx);
        return;
      case ExprTag.Call:
        // Two options apply to a call.
        if (this.checksConditionals !== null) this.checkArrayPredicates(node, cx);
        if (this.checksVoidReturn.arguments_) {
          this.checkArguments(node, cx);
          return;
        }
        return;
      case ExprTag.New:
        this.checkArguments(node, cx);
        return;
      case ExprTag.Assign:
        this.checkAssignment(node, cx);
        return;
      case ExprTag.Spread:
        this.checkSpreadElement(node, cx);
        return;
      default:
        return;
    }
  }

  onStmt(this: Pinned<NoMisusedPromises>, node: Stmt, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    switch (node.tag()) {
      case StmtTag.If:
      case StmtTag.For:
      case StmtTag.While:
      case StmtTag.DoWhile:
        this.checkTestOfStatement(node, cx);
        return;
      case StmtTag.Interface:
        this.checkInterface(node, cx);
        return;
      case StmtTag.Return:
        this.checkReturnStatement(node, cx);
        return;
      default:
        return;
    }
  }

  onClass(this: Pinned<NoMisusedPromises>, node: Class, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    this.checkClass(node, cx);
  }

  onProp(this: Pinned<NoMisusedPromises>, node: Prop, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    this.checkProp(node, cx);
  }

  onVarDecl(this: Pinned<NoMisusedPromises>, node: VarDecl, cx: Pinned<Cx<Pinned<NoMisusedPromises>, Pinned<State>>>): void {
    this.checkVariableDeclaration(node, cx);
  }
}

/** How a conditional treats a union that has a Promise among its constituents. */
const enum FlagUnions {
  /** `Promise` and `Promise | ..` are reported. */
  All,
  /** `Promise` is reported, `Promise | ..` is not. */
  None,
  /** `Promise<T> | T` is reported, `Promise<T> | NotT` is not. */
  Strict,
}

class ChecksVoidReturn implements Value {
  constructor(
    readonly arguments_: boolean,
    readonly attributes: boolean,
    readonly inheritedMethods: boolean,
    readonly properties: boolean,
    readonly returns: boolean,
    readonly variables: boolean,
  ) {}
}

const CONDITIONAL: Message = Message.new("conditional", "Expected non-Promise value in a boolean conditional.");

const PREDICATE: Message = Message.new("predicate", "Expected a non-Promise value to be returned.");

const SPREAD: Message = Message.new("spread", "Expected a non-Promise value to be spread in an object.");

const VOID_RETURN_ARGUMENT: Message = Message.new(
  "voidReturnArgument",
  "Promise returned in function argument where a void return was expected.",
);

const VOID_RETURN_ATTRIBUTE: Message = Message.new(
  "voidReturnAttribute",
  "Promise-returning function provided to attribute where a void return was expected.",
);

const VOID_RETURN_INHERITED_METHOD: Message = Message.new(
  "voidReturnInheritedMethod",
  "Promise-returning method provided where a void return was expected by extended/implemented type '{{ heritageTypeName }}'.",
);

const VOID_RETURN_PROPERTY: Message = Message.new(
  "voidReturnProperty",
  "Promise-returning function provided to property where a void return was expected.",
);

const VOID_RETURN_RETURN_VALUE: Message = Message.new(
  "voidReturnReturnValue",
  "Promise-returning function provided to return value where a void return was expected.",
);

const VOID_RETURN_VARIABLE: Message = Message.new(
  "voidReturnVariable",
  "Promise-returning function provided to variable where a void return was expected.",
);

function isLogicalOperator(op: BinOp): boolean {
  "use inline";
  if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish) return true;
  return false;
}

/** True if `node` is the `test` of a statement or conditional expression, or the operand of a `!`. */
function isTest(node: Expr): boolean {
  const parent = node.parent();
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === StmtKindTag.If || kind.kind === StmtKindTag.While || kind.kind === StmtKindTag.DoWhile) return kind.test.eq2(node);
    if (kind.kind === StmtKindTag.For) {
      const test = kind.test;
      return test !== null && test.eq2(node);
    }
    return false;
  }
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.Cond) return kind.test.eq2(node);
    if (kind.kind === ExprKindTag.Unary) return kind.op === UnOp.Not;
    return false;
  }
  return false;
}

/** True if `node` is an operand, at any depth, of logical operators that make up a [test](is_test). */
function isInTest(node: Expr, known: Pinned<AncestorMemo<boolean>>): boolean {
  const decide = (at: WalkNode, parent: WalkNode): boolean | null => {
    if (at.kind === NodeKind.Expr) {
      const at2 = at.value;
      if (!at2.withJsdocCast().eq2(at2)) return false;
    }
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Binary && isLogicalOperator(kind.op)) return null;
    }
    if (at.kind === NodeKind.Expr) return isTest(at.value);
    return false;
  };
  return known.find({ kind: NodeKind.Expr, value: node }, decide) ?? false;
}

/** True if `node`'s type can have a `then`. All primitive values of one kind give the same answer. */
function canBeThenable(node: Expr, known: Lasting<(boolean | null)[]>): boolean {
  if (node.hasJsdocCast()) return true;
  const kind = node.kind();
  let kindIndex: usize;
  matched: {
    switch (kind.kind) {
      case ExprKindTag.Null:
        return false;
      case ExprKindTag.Unary:
        switch (kind.op) {
          case UnOp.Void:
            return false;
          case UnOp.Not:
          case UnOp.Delete:
            kindIndex = 0;
            break matched;
          case UnOp.Typeof:
            kindIndex = 3;
            break matched;
          default:
            return node.file.language.isOxlint;
        }
        break;
      case ExprKindTag.True:
      case ExprKindTag.False:
        kindIndex = 0;
        break;
      case ExprKindTag.Number:
        kindIndex = 1;
        break;
      case ExprKindTag.BigInt:
        kindIndex = 2;
        break;
      case ExprKindTag.String:
      case ExprKindTag.Template:
        kindIndex = 3;
        break;
      case ExprKindTag.Binary:
        switch (kind.op) {
          case BinOp.Lt:
          case BinOp.Le:
          case BinOp.Gt:
          case BinOp.Ge:
          case BinOp.EqEq:
          case BinOp.NotEq:
          case BinOp.EqEqEq:
          case BinOp.NotEqEq:
          case BinOp.In:
          case BinOp.Instanceof:
            kindIndex = 0;
            break;
          case BinOp.And:
          case BinOp.Or:
          case BinOp.Nullish:
          case BinOp.Comma:
            return true;
          default:
            // A number, a bigint or a string. tsgolint gets the type of these as it does for any test.
            return node.file.language.isOxlint;
        }
        break;
      default:
        return true;
    }
  }
  if (kindIndex >= 4) return true;
  const item = known[kindIndex];
  if (item !== null) return item;
  const ty = node.tsNode().getTypeAtLocation().getApparentType();
  const hasThen = ty.getProperty(letters("then")) !== null;
  known[kindIndex] = hasThen;
  return hasThen;
}

/** True if `node`'s type can have call signatures. All literals of one kind give the same answer. */
function canBeFunction(node: Expr, known: Lasting<(boolean | null)[]>): boolean {
  if (node.hasJsdocCast()) return true;
  const kind = node.kind();
  let kindIndex: usize;
  switch (kind.kind) {
    case ExprKindTag.Missing:
    case ExprKindTag.Null:
      return false;
    case ExprKindTag.Object: {
      const properties = kind.value;
      // `{ ...t }` has `t`'s type if that's a type parameter.
      return properties.some(Prop, property => property.kind() === PropKind.Spread);
    }
    case ExprKindTag.True:
    case ExprKindTag.False:
      kindIndex = 0;
      break;
    case ExprKindTag.Number:
      kindIndex = 1;
      break;
    case ExprKindTag.BigInt:
      kindIndex = 2;
      break;
    case ExprKindTag.String:
    case ExprKindTag.Template:
      kindIndex = 3;
      break;
    case ExprKindTag.Array:
      kindIndex = 4;
      break;
    default:
      return true;
  }
  if (kindIndex >= 5) return true;
  const item = known[kindIndex];
  if (item !== null) return item;
  const ty = node.tsNode().getTypeAtLocation().getApparentType();
  const isCallable = !ty.getCallSignatures().isEmpty();
  known[kindIndex] = isCallable;
  return isCallable;
}

export class State implements Value {
  constructor(
    /** Caches, for the nodes passed on the way up from an operand, whether they're in a test. */
    readonly tests: Inline<Pinned<AncestorMemo<boolean>>>,
    readonly callableLiterals: Inline<Lasting<(boolean | null)[]>, 5>,
    readonly thenablePrimitives: Inline<Lasting<(boolean | null)[]>, 4>,
  ) {}

  moved(): State {
    return new State(this.tests.moved(), this.callableLiterals.slice(), this.thenablePrimitives.slice());
  }

  static default(): State {
    "use inline";
    return new State(AncestorMemo.default(), [null, null, null, null, null], [null, null, null, null]);
  }
}

/** True if an annotated type might be a function type, judging by the syntax. */
function isPossiblyFunctionType(node: TypeNode, isOxlint: boolean): boolean {
  // For tsgolint a parenthesized type is a `ParenthesizedType`, which isn't one of these.
  if (isOxlint && node.isParenthesized()) return false;
  const kind = node.kind();
  switch (kind.kind) {
    case TypeKindTag.Cond:
    case TypeKindTag.Fn:
    case TypeKindTag.Import:
    case TypeKindTag.IndexedAccess:
    case TypeKindTag.Infer:
    case TypeKindTag.Intersection:
      return true;
    case TypeKindTag.Keyword:
      if (kind.value === Keyword.This) return true;
      break;
    case TypeKindTag.Keyof:
    case TypeKindTag.Readonly:
    case TypeKindTag.UniqueSymbol:
    case TypeKindTag.Typeof:
    case TypeKindTag.Ref:
    case TypeKindTag.Union:
      return true;
    case TypeKindTag.Object: {
      const members = kind.value;
      const found = members.some(Member, member => {
        const kind = member.kind();
        return kind === MemberKind.CallSignature || kind === MemberKind.ConstructSignature;
      });
      return found;
    }
  }
  return false;
}

function isSometimesThenable(node: TsNode): boolean {
  const ty = node.getTypeAtLocation();
  const iterator = pinned(unionConstituents(ty.getApparentType()).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isThenableType_TsNode(node, next)) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * A variation on the thenable check that requires every constituent of a union to be thenable. Otherwise
 * `promise | undefined` would be reported where it's tested for `undefined`.
 */
function isAlwaysThenable(node: TsNode): boolean {
  const ty = node.getTypeAtLocation();
  const iterator = pinned(unionConstituents(ty.getApparentType()).iter());
  let found: boolean = true;
  for (let subType = iterator.next(); subType !== null; subType = iterator.next()) {
    const thenProp = subType.getProperty(letters("then"));
    let holds: boolean;
    if (thenProp === null) {
      holds = false;
    } else {
      const iterator = pinned(unionConstituents(thenProp.getTypeAtLocationTsNode(node)).iter());
      let holds2: boolean = false;
      for (let subType = iterator.next(); subType !== null; subType = iterator.next()) {
        const callSignatures = pinned(subType.getCallSignatures().iter());
        let holds: boolean = false;
        for (let signature = callSignatures.next(); signature !== null; signature = callSignatures.next()) {
          const param = signature.parameters().first();
          if (param !== null && isFunctionParam(param, node)) {
            holds = true;
            break;
          }
        }
        if (holds) {
          holds2 = true;
          break;
        }
      }
      holds = holds2;
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

function isFunctionParam(param: TsSymbol, node: TsNode): boolean {
  const ty = param.getTypeAtLocationTsNode(node).getApparentType();
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!next.getCallSignatures().isEmpty()) {
      found = true;
      break;
    }
  }
  return found;
}

/** True if any call signature of the type has a thenable return type. */
function anySignatureIsThenableType(node: TsNode, ty: Type): boolean {
  const iterator = pinned(ty.getCallSignatures().iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isThenableType_TsNode(node, next.getReturnType())) {
      found = true;
      break;
    }
  }
  return found;
}

/** True if the type is a thenable-returning function. */
function isThenableReturningFunctionType(node: TsNode, ty: Type): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (anySignatureIsThenableType(node, next)) {
      found = true;
      break;
    }
  }
  return found;
}

/** True if the type is a void-returning function. */
function isVoidReturningFunctionType(node: TsNode, ty: Type): boolean {
  let hadVoidReturn: boolean = false;
  const iterator = pinned(unionConstituents(ty).intoIter());
  for (let subType = iterator.next(); subType !== null; subType = iterator.next()) {
    const subTypeIterator = pinned(subType.getCallSignatures().intoIter());
    for (let signature = subTypeIterator.next(); signature !== null; signature = subTypeIterator.next()) {
      const returnType = signature.getReturnType();
      // If both thenable and void returns are accepted, a promise-returning function is valid.
      if (isThenableType_TsNode(node, returnType)) return false;
      const more = isTypeFlagSet(returnType, TYPE_FLAGS_VOID);
      hadVoidReturn ||= more;
    }
  }
  return hadVoidReturn;
}

/** True if the expression or declaration is a function that returns a thenable. */
function returnsThenable(node: TsNode): boolean {
  const ty = node.getTypeAtLocation().getApparentType();
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (anySignatureIsThenableType(node, next)) {
      found = true;
      break;
    }
  }
  return found;
}

/** True if `predicate` accepts the type of a `ty` constituent's `[Symbol.dispose]`. */
function hasDisposeMethod(node: TsNode, ty: Type, predicate: (a: TsNode, b: Type) => boolean): boolean {
  const iterator = pinned(unionConstituents(ty.getApparentType()).iter());
  let found: boolean = false;
  for (let typePart = iterator.next(); typePart !== null; typePart = iterator.next()) {
    const wellKnownSymbolPropertyOfType = getWellKnownSymbolPropertyOfType(typePart, "dispose");
    if (wellKnownSymbolPropertyOfType !== null && predicate(node, wellKnownSymbolPropertyOfType.getTypeAtLocationTsNode(node))) {
      found = true;
      break;
    }
  }
  return found;
}

function areEquivalent(left: Type, right: Type): boolean {
  return left.isAssignableTo(right) && right.isAssignableTo(left);
}

/** True if the Promises in a union resolve to the same types as the rest of the union. */
function hasMatchingPromiseTypeArgument(node: TsNode): boolean {
  const constituents = unionConstituents(node.getTypeAtLocation().getApparentType());
  const iterator = pinned(constituents.iter());
  const yes = pinned(new Vec<Type>(64));
  const no = pinned(new Vec<Type>(64));
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isThenableType_TsNode(node, next)) yes.push(next);
    else no.push(next);
  }
  if (yes.length === 0) return false;
  const awaitedTypes = pinned(new Vec<Type>(64));
  for (const promiseType of yes.all()) {
    const awaitedType = promiseType.getAwaitedType();
    if (awaitedType === null) return false;
    const iterator = pinned(unionConstituents(awaitedType).intoIter());
    for (let next = iterator.next(); next !== null; next = iterator.next()) awaitedTypes.push(next);
  }
  let holds = no.all().every(x => {
    return awaitedTypes.all().some(x2 => areEquivalent(x, x2));
  });
  if (holds) {
    holds = awaitedTypes.all().every(x => {
      return no.all().some(x2 => areEquivalent(x2, x));
    });
  }
  return holds;
}

/** A type that a class or interface extends or implements. */
class HeritageType implements Value {
  constructor(
    readonly ty: Type,
    /** `type.getSymbol()?.members`: the first member with each name. */
    readonly members: Pinned<HashMap<Bytes, TsSymbol, typeof OfBytes4>>,
  ) {}

  static new(ty: Type): HeritageType {
    const members = pinned(HashMap.default2<Bytes, TsSymbol, typeof OfBytes4>(OfBytes4));
    const tySymbol = ty.getSymbol();
    const all: Lasting<TsSymbol[]> = tySymbol !== null ? [tySymbol] : [];
    for (const part of all) {
      const iterator = pinned(part.members().intoIter());
      for (let member = iterator.next(); member !== null; member = iterator.next()) {
        members.findOrInsert(member.getName(), member);
      }
    }
    return new HeritageType(ty, members);
  }

  /** Returns the member with the given name, if it exists. */
  getMemberIfExists(memberName: Bytes): TsSymbol | null {
    const isSame2 = this.members.lookUp(memberName);
    return isSame2 !== undefined ? isSame2 : this.ty.getProperty(memberName);
  }
}

function getHeritageTypes(tsNode: TsNode): Vec<HeritageType> {
  const children = query(tsNode.file, q => q.nodeChildren(tsNode.raw));
  const all = pinned(new Vec<HeritageType>(64));
  for (const item of children) {
    const item2 = TsNode.new(tsNode.file, tsNode.raw.file, item);
    if (item2.kind() !== SemaNodeKind.HeritageClause) continue;
    const children2 = query(item2.file, q => q.nodeChildren(item2.raw));
    for (const item of children2) all.push(HeritageType.new(TsNode.new(item2.file, item2.raw.file, item).getTypeAtLocation()));
  }
  return all.moved();
}

function isPromiseFinallyMethod(node: Expr): boolean {
  const finallyCall = parseFinallyCall(node);
  return finallyCall !== null && isPromiseLike(getConstrainedTypeAtLocation(finallyCall.object));
}

/** Records whether a position accepts functions that return a thenable, and functions that return nothing. */
class Accepted implements Value {
  constructor(
    readonly thenableReturn: boolean,
    readonly voidReturn: boolean,
  ) {}

  withThenableReturn(value: boolean): Accepted {
    "use inline";
    return new Accepted(value, this.voidReturn);
  }

  withVoidReturn(value: boolean): Accepted {
    "use inline";
    return new Accepted(this.thenableReturn, value);
  }

  static default(): Accepted {
    return new Accepted(false, false);
  }
}

function acceptedAddType(self: Ref<Accepted>, expression: TsNode, ty: Type): void {
  "use inline";
  if (isThenableReturningFunctionType(expression, ty)) {
    self.value = self.value.withThenableReturn(true);
    return;
  }
  if (isVoidReturningFunctionType(expression, ty)) self.value = self.value.withVoidReturn(true);
}

/** An argument that returns a thenable, and what the parameters at its position accept. */
class Argument implements Value {
  constructor(
    readonly index: usize,
    readonly node: Expr,
    readonly accepted: Accepted,
    /** The type of a parameter at its position: the last one visited. */
    readonly parameterType: Type | null,
  ) {}

  withAccepted(value: Accepted): Argument {
    "use inline";
    return new Argument(this.index, this.node, /* accepted */ value, this.parameterType);
  }

  withParameterType(value: Type | null): Argument {
    "use inline";
    return new Argument(this.index, this.node, this.accepted, /* parameterType */ value);
  }

  addParameterType(expression: TsNode, ty: Type): Argument {
    let self: Argument = this;
    if (!(self.parameterType !== null && self.parameterType.eq2(ty))) {
      const ref = new Ref<Accepted>(self.accepted);
      acceptedAddType(ref, expression, ty);
      self = self.withAccepted(ref.value);
      self = self.withParameterType(ty);
      return self;
    }
    return self;
  }
}

/** A rest parameter at `index` takes all the arguments from there to the end. */
function addRestParameterType(expression: TsNode, index: usize, ty: Type, arguments_: Lasting<Argument[]>): void {
  const typeArgs = ty.getTypeArguments();
  const isArray = ty.isArrayType();
  const isTuple = ty.isTupleType();
  for (let i = 0; i < arguments_.length; i++) {
    if (arguments_[i].index < index) continue;
    const element = isArray ? typeArgs.first() : !isArray && isTuple ? typeArgs.get(arguments_[i].index - index) : null;
    if (element !== null) arguments_[i] = arguments_[i].addParameterType(expression, element);
  }
}

/**
 * Works out which of `arguments` are passed for void functions and not also for thenable functions. It looks at all
 * signatures, because the resolved one could be an early `() => void` where a later `() => Promise<void>` applies as
 * well.
 */
function voidFunctionArguments(node: Expr, call: Call, arguments_: Lasting<Argument[]>): void {
  const node2 = node.tsNode();
  const isNew = node.tag() === ExprTag.New;
  const expression = call.callee().tsNodeWithParentheses();
  const iterator = pinned(unionConstituents(expression.getTypeAtLocation()).intoIter());
  for (let subType = iterator.next(); subType !== null; subType = iterator.next()) {
    const signatures = isNew ? subType.getConstructSignatures() : subType.getCallSignatures();
    const signaturesIterator = pinned(signatures.intoIter());
    for (let signature = signaturesIterator.next(); signature !== null; signature = signaturesIterator.next()) {
      const self = signature.parameters();
      const file = self.file;
      const all = self.ids;
      for (let index = 0; index < all.length; index++) {
        const parameter = TsSymbol.new(file, all[index]);
        const decl = parameter.valueDeclaration();
        if (decl !== null && isRestParameterDeclaration(decl)) {
          addRestParameterType(expression, index, parameter.getTypeAtLocationTsNode(expression), arguments_);
          continue;
        }
        // They're sorted by index.
        const at = searchBy(arguments_, x => orderOf(x.index, index));
        if (!(at instanceof ThrownUsize) && at < arguments_.length) {
          const ref = new Ref<Argument>(arguments_[at]);
          ref.value = ref.value.addParameterType(expression, parameter.getTypeAtLocationTsNode(expression));
          arguments_[at] = ref.value;
        }
      }
    }
  }
  // Upstream checks the contextual type next to each parameter type. It's the same for all of them.
  for (let i = 0; i < arguments_.length; i++) {
    const parameterType = arguments_[i].parameterType;
    if (parameterType !== null) {
      const contextualType = node2.getContextualTypeForArgumentAtIndex(arguments_[i].index);
      if (contextualType !== null && !contextualType.eq2(parameterType)) {
        const ref = new Ref<Accepted>(arguments_[i].accepted);
        acceptedAddType(ref, expression, contextualType);
        arguments_[i] = arguments_[i].withAccepted(ref.value);
      }
    }
  }
}

/** tsgolint's `promiseRange` of a function: its return type, or else its `=>`, or else its head. */
function tsgolintPromiseRange(func: Func): Span {
  const returnType = func.returnType();
  const arrow = func.arrowSpan();
  if (returnType !== null) return returnType.span();
  if (returnType === null && arrow !== null) return arrow;
  return tsgolintFunctionHeadLoc(func);
}

/** Returns where a value is reported. For a function, oxlint points at a part of it. */
function reportSpan(value: Expr): Span {
  const withJsdocCast = value.withJsdocCast();
  const func = withJsdocCast.asFn();
  if (func !== null && withJsdocCast.file.language.isOxlint) return tsgolintPromiseRange(func);
  return withJsdocCast.span();
}

/** tsgolint's `expectationRange`: a declaration's type annotation, or its name, or the whole declaration. */
function tsgolintExpectationRange(declaration: TsNode): Span {
  return (declaration.typeNode() ?? declaration.getName() ?? declaration).span();
}

/** tsgolint's `localExpectationForSymbol`: uses the first declaration that's in this file. */
function tsgolintExpectationForSymbol(symbol: TsSymbol | null, ty: Type): [Span, Type] | null {
  if (symbol === null) return null;
  const valueDeclaration = symbol.valueDeclaration();
  const all: Lasting<TsNode[]> = valueDeclaration !== null ? [valueDeclaration] : [];
  const file = symbol.file;
  const declarations = query(file, q => q.declarations(symbol.id));
  let found: TsNode | null = null;
  outer: {
    for (const item of all) {
      if (item.isInLintedFile()) {
        found = item;
        break outer;
      }
    }
    for (const declaration of declarations) {
      const item = TsNode.of(file, declaration);
      if (item.isInLintedFile()) {
        found = item;
        break outer;
      }
    }
  }
  if (found === null) return null;
  return [tsgolintExpectationRange(found), ty];
}

/**
 * Returns what tsgolint's `voidFunctionArguments` records for the argument at `index`: the last parameter in this file
 * whose type is a void-returning function, or else the first parameter for which the argument's contextual type is
 * one.
 */
function tsgolintExpectationForArgument(node: Expr, call: Call, index: usize): [Span, Type] | null {
  const expression = call.callee().tsNodeWithParentheses();
  const contextualType = node.tsNode().getContextualTypeForArgumentAtIndex(index);
  let parameterExpectation: [Span, Type] | null = null;
  let contextExpectation: [Span, Type] | null = null;
  const iterator = pinned(unionConstituents(expression.getTypeAtLocation()).intoIter());
  for (let subType = iterator.next(); subType !== null; subType = iterator.next()) {
    const signatures = node.tag() === ExprTag.New ? subType.getConstructSignatures() : subType.getCallSignatures();
    const signaturesIterator = pinned(signatures.intoIter());
    for (let signature = signaturesIterator.next(); signature !== null; signature = signaturesIterator.next()) {
      const self = signature.parameters();
      const file = self.file;
      const all = self.ids;
      for (let at = 0; at < all.length; at++) {
        const parameter = TsSymbol.new(file, all[at]);
        const declaration = parameter.valueDeclaration();
        if (!(declaration !== null && declaration.isInLintedFile())) continue;
        const ty = parameter.getTypeAtLocationTsNode(expression);
        const restParameterDeclaration = isRestParameterDeclaration(declaration);
        const ty2 = !restParameterDeclaration
          ? at === index
            ? ty
            : null
          : restParameterDeclaration && index < at
            ? null
            : restParameterDeclaration && ty.isArrayType()
              ? ty.getTypeArguments().first()
              : restParameterDeclaration && ty.isTupleType()
                ? ty.getTypeArguments().get(index - at)
                : null;
        if (ty2 === null) continue;
        if (!isThenableReturningFunctionType(expression, ty2) && isVoidReturningFunctionType(expression, ty2))
          parameterExpectation = [tsgolintExpectationRange(declaration), ty2];
        if (
          contextualType !== null &&
          !contextualType.eq2(ty2) &&
          !isThenableReturningFunctionType(expression, contextualType) &&
          isVoidReturningFunctionType(expression, contextualType)
        ) {
          const at = tsgolintExpectationRange(declaration);
          contextExpectation = contextExpectation ?? [at, contextualType];
        }
      }
    }
  }
  return parameterExpectation ?? contextExpectation;
}

/** tsgolint's labels: the type of the reported value, what's expected, and the diagnostic's location. */
function tsgolintLabels(labels: Pinned<Details>, ty: Type, isFunction: boolean, primary: Span, expectation: [Span, Type] | null): void {
  const isCallback = isFunction || !ty.getCallSignatures().isEmpty();
  const what = isCallback ? "This callback" : "This expression";
  labels.first_2(`${what} has type \`${asUtf8(ty.toText().bytes())}\`.`);
  if (expectation !== null) {
    const [at, ty] = expectation;
    const ty2 = pinned(ty.toText());
    const ty3 = ty2.bytes();
    labels.push_2(at, `This context accepts a \`void\`-returning callback through type \`${asUtf8(ty3)}\`.`);
  }
  labels.push(primary, "");
}

function tsgolintLabelsOfValue(labels: Pinned<Details>, value: Expr, expectation: [Span, Type] | null): void {
  const withJsdocCast = value.withJsdocCast();
  tsgolintLabels(labels, withJsdocCast.ty(), withJsdocCast.asFn() !== null, reportSpan(withJsdocCast), expectation);
}
