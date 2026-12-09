"use on demand";
"use among threads";
import { type Bytes, bytesNear, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import {
  type AstNodes,
  AstNodesKind,
  astNodesAsExpression,
  astNodesRaw,
  equalsAstNodes,
  memberAsAstNodes,
  typeNodeAsAstNodes,
} from "../ast-nodes.ts";
import {
  asDeclaredPredicate,
  asMatchExpression,
  headOfMatchStatement,
  isBracesOfMatch,
  isDirectlyInFunctionType,
  isFunctionTypeParam,
  isInexactMark,
  isMatchExpressionCase,
  isUnknownMembersMark,
  isVariance,
  keywordOfFunctionType,
} from "../print/flow.ts";
import { type NodeOrName, NodeOrNameKind } from "../../../lint/ast/comments.ts";
import { EnumMember, type Func, Member, Modifier, type Param, Prop } from "../../../lint/ast/decl.ts";
import { Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import { type List, slice } from "../../../lint/ast/index.ts";
import type { Pat } from "../../../lint/ast/pat.ts";
import { Case, StmtKindTag } from "../../../lint/ast/stmt.ts";
import { TupleElem, TypeKindTag, TypeNode } from "../../../lint/ast/ty.ts";
import { type Node, NodeKind } from "../../../lint/ast/walk.ts";
import type { File } from "../../../lint/runner.ts";
import type { Span } from "../../../lint/span.ts";
import { BinOp } from "../../../sema/hir.ts";

function secondToLast<T_ extends { span(): Span; isSynthetic(): boolean }, TClass extends { fromRaw(file: File, id: u32): T_ }>(
  list: List<T_>,
  classOfT: TClass,
): T_ | null {
  const len = list.getLen(classOfT);
  if (len < 2) return null;
  return list.get(len - 2, classOfT);
}

/**
 * If `node` is the `...` that ends `{ a: A, ... }`, `[A, ...]` or `enum A { B, ... }`, returns the member or element
 * before it.
 */
function siblingBeforeDots(node: Node): Node | null | undefined {
  switch (node.kind) {
    case NodeKind.Member: {
      const member = node.value;
      if (isInexactMark(member)) {
        const parent = member.parent();
        if (parent.kind === NodeKind.Type) {
          const kind = parent.value.kind();
          if (kind.kind === TypeKindTag.Object) {
            const members = kind.value;
            const second = secondToLast(members, Member);
            return second !== null ? { kind: NodeKind.Member, value: second } : null;
          }
          return null;
        }
        return null;
      }
      break;
    }
    case NodeKind.TupleElem: {
      const element = node.value;
      if (element.flowType() === null) {
        const parent = element.parent();
        if (parent.kind === NodeKind.Type) {
          const kind = parent.value.kind();
          if (kind.kind === TypeKindTag.Tuple) {
            const elements = kind.value;
            const second = secondToLast(elements, TupleElem);
            return second !== null ? { kind: NodeKind.TupleElem, value: second } : null;
          }
          return null;
        }
        return null;
      }
      break;
    }
    case NodeKind.EnumMember: {
      const member = node.value;
      if (isUnknownMembersMark(member)) {
        const parent = member.parent();
        if (parent.kind === NodeKind.Stmt) {
          const statement = parent.value;
          const kind = statement.kind();
          if (kind.kind === StmtKindTag.Enum) {
            const declaration = kind.value;
            const second = secondToLast(declaration.members(), EnumMember);
            return second !== null ? { kind: NodeKind.EnumMember, value: second } : null;
          }
          return null;
        }
        return null;
      }
      break;
    }
  }
  return undefined;
}

/** True for the `match (a)` of a match expression or statement. */
function isHeadOfMatch(head: Expr): boolean {
  const parent = head.parent();
  if (parent.kind === NodeKind.Expr) {
    const matchExpression = asMatchExpression(parent.value);
    return matchExpression !== null && matchExpression[0].eq2(head);
  }
  if (parent.kind === NodeKind.Stmt) {
    const statement = parent.value;
    return headOfMatchStatement(statement)?.eq2(head) === true;
  }
  return false;
}

/** True for `pattern => body`, which is a property in a match expression and a `case` in a match statement. */
function isMatchCase(node: Node): boolean {
  if (node.kind === NodeKind.Prop) {
    const case_ = node.value;
    return isMatchExpressionCase(case_);
  }
  if (node.kind === NodeKind.Case) {
    const case_ = node.value;
    const parent = case_.parent();
    if (parent.kind === NodeKind.Stmt) {
      const statement = parent.value;
      if (headOfMatchStatement(statement) !== null) return true;
    }
    return false;
  }
  return false;
}

/** True if `e` is everything before the `=>` of a match case. */
function isLeftOfMatchCase(e: Expr): boolean {
  const parent = e.parent();
  if (parent.kind === NodeKind.Prop) {
    const case_ = parent.value;
    return case_.computedKey()?.eq2(e) === true && isMatchCase({ kind: NodeKind.Prop, value: case_ });
  }
  if (parent.kind === NodeKind.Case) {
    const case_ = parent.value;
    return case_.test()?.eq2(e) === true && isMatchCase({ kind: NodeKind.Case, value: case_ });
  }
  return false;
}

/** `pattern if (guard)`, which is `pattern && guard` in the tree. Returns both. */
function asPatternWithGuard(e: Expr): [Expr, Expr] | null {
  "use inline";
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.And) {
    const { left, right } = kind;
    if (isLeftOfMatchCase(e)) return [left, right];
  }
  return null;
}

/** True if `e` is the pattern of a match case, or part of one. */
function isMatchPattern(e: Expr): boolean {
  for (;;) {
    if (isLeftOfMatchCase(e)) return true;
    const parent = e.parent();
    let expr: Expr;
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const patternWithGuard = asPatternWithGuard(parent2);
      if (patternWithGuard !== null) {
        const pattern = patternWithGuard[0];
        return pattern.eq2(e);
      }
      expr = parent2;
    } else if (parent.kind === NodeKind.Prop) {
      const property = parent.value;
      // A property of an object pattern.
      const propertyParent = property.parent();
      if (propertyParent.kind === NodeKind.Expr && !isBracesOfMatch(propertyParent.value)) expr = propertyParent.value;
      else return false;
    } else {
      return false;
    }
    e = expr;
  }
}

/** `a | b` in a pattern: Prettier's `MatchOrPattern`. */
export function isMatchOrPattern(e: Expr): boolean {
  return e.binaryOp() === BinOp.BitOr && isMatchPattern(e);
}

/**
 * `a | b | c` is one `MatchOrPattern` for Prettier and `(a | b) | c` in the tree. If `e` is the `a | b`, returns the
 * `b`.
 */
function lastOfInnerOrPattern(e: Expr): Expr | null {
  const kind = e.kind();
  if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.BitOr)) return null;
  const right = kind.right;
  const parent = e.parent();
  let isInner: boolean = false;
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.BitOr && kind.left.eq2(e)) isInner = true;
  }
  return isInner && isMatchPattern(e) ? right : null;
}

/** True for a match expression or statement, one of its cases, a pattern, or a property of an object pattern. */
export function isPartOfMatch(node: AstNodes): boolean {
  switch (node.kind) {
    case AstNodesKind.NewExpression:
      if (asMatchExpression(node.value) !== null) return true;
      break;
    case AstNodesKind.SwitchStatement: {
      const statement = node.value;
      return headOfMatchStatement(statement) !== null;
    }
    case AstNodesKind.SwitchCase: {
      const case_ = node.value;
      return isMatchCase({ kind: NodeKind.Case, value: case_ });
    }
    case AstNodesKind.ObjectProperty: {
      const property = node.value;
      if (isMatchCase({ kind: NodeKind.Prop, value: property })) return true;
      const parent = property.parent();
      return parent.kind === NodeKind.Expr && isMatchPattern(parent.value);
    }
  }
  const expression = astNodesAsExpression(node);
  return expression !== null && isMatchPattern(expression);
}

/** `hook useA() {}` or `component A() {}`. */
export function isHookOrComponentDeclaration(func: Func): boolean {
  "use inline";
  return func.hasBody() && keywordOfDeclaration(func) !== null;
}

/** Returns `hook` or `component` if `func`'s declaration starts with that keyword. */
function keywordOfDeclaration(func: Func): Bytes | null {
  const owner = func.owner();
  if (owner.kind !== NodeKind.Stmt) return null;
  const statement = owner.value;
  let found: Bytes | null = null;
  for (const modifier of statement.modifiers().each(Modifier)) {
    const word = slice(statement.file, modifier.tokenSpan());
    if (isText(word, "hook") || isText(word, "component")) {
      found = word;
      break;
    }
  }
  return found;
}

/** Returns the argument and the first case of a match expression or statement. */
export function argumentAndFirstCaseOfMatch(node: AstNodes): [Expr, AstNodes | null] | null {
  let head: Expr;
  let firstCase: AstNodes | null;
  if (node.kind === AstNodesKind.NewExpression) {
    const matchExpression = asMatchExpression(node.value);
    if (matchExpression === null) return null;
    const [matchExpressionHead, braces] = matchExpression;
    const kind = braces.kind();
    if (kind.kind !== ExprKindTag.Object) return null;
    const cases = kind.value;
    const prop = cases.first(Prop);
    head = matchExpressionHead;
    firstCase = prop !== null ? { kind: AstNodesKind.ObjectProperty, value: prop } : null;
  } else if (node.kind === AstNodesKind.SwitchStatement) {
    const statement = node.value;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Switch) {
      const cases = kind.cases;
      const expr = headOfMatchStatement(statement);
      if (expr === null) return null;
      const casesCase = cases.first(Case);
      head = expr;
      firstCase = casesCase !== null ? { kind: AstNodesKind.SwitchCase, value: casesCase } : null;
    } else {
      return null;
    }
  } else {
    return null;
  }
  const call = head.asCall();
  if (call === null) return null;
  const args = call.args().first(Expr);
  if (args === null) return null;
  return [args, firstCase];
}

/** The Flow node that holds the parameters and return type of something that isn't a function. */
export const enum FunctionType {
  /** A function type, a method or a call property of an object type, the signature of `declare function`. */
  FunctionTypeAnnotation,
  /** `hook (a: A) => B`, the signature of `declare hook`. */
  HookTypeAnnotation,
  /** `component(a: A) renders B`. `declare component` is a `DeclareComponent`, which has the same rules. */
  ComponentTypeAnnotation,
}

/** Returns `null` if `func` is a function, a method of a class or an object, a hook or a component. */
export function functionType(func: Func): FunctionType | null {
  const owner = func.owner();
  let keyword: Bytes | null;
  switch (owner.kind) {
    case NodeKind.Type: {
      const keywordOfFunctionType2 = keywordOfFunctionType(owner.value, func);
      keyword = keywordOfFunctionType2 !== null ? bytesNear(keywordOfFunctionType2) : null;
      break;
    }
    case NodeKind.Member: {
      const member = owner.value;
      const astNodes = memberAsAstNodes(member);
      if (astNodes.kind === AstNodesKind.TSMethodSignature || astNodes.kind === AstNodesKind.TSCallSignatureDeclaration) {
        keyword = null;
        break;
      }
      return null;
    }
    case NodeKind.Stmt:
      if (!func.hasBody()) {
        keyword = keywordOfDeclaration(func);
        break;
      }
      return null;
    default:
      return null;
  }
  return keyword !== null && isText(keyword, "hook")
    ? FunctionType.HookTypeAnnotation
    : keyword !== null
      ? FunctionType.ComponentTypeAnnotation
      : FunctionType.FunctionTypeAnnotation;
}

/** Returns where Prettier's `HookTypeAnnotation` starts, which is after the `hook` keyword. */
export function startOfHookType(ty: TypeNode): u32 | null {
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Fn) return null;
  const func = kind.value;
  if (keywordOfFunctionType(ty, func) !== "hook") return null;
  const typeParameters = func.typeParams().angleBracketsSpan2();
  if (typeParameters !== null) return typeParameters.start;
  return func.openParen();
}

/** True if `node` isn't a node in Prettier's tree. */
export function isNotPrettierNode(node: AstNodes): boolean {
  switch (node.kind) {
    case AstNodesKind.TSPropertySignature: {
      const member = node.value;
      return isInexactMark(member);
    }
    case AstNodesKind.TSRestType: {
      const element = node.value;
      return element.flowType() === null;
    }
    case AstNodesKind.TSEnumMember: {
      const member = node.value;
      return isUnknownMembersMark(member);
    }
    case AstNodesKind.CallExpression:
      return isHeadOfMatch(node.value);
    case AstNodesKind.ObjectExpression:
      return isBracesOfMatch(node.value);
    case AstNodesKind.LogicalExpression:
      return asPatternWithGuard(node.value) !== null;
    case AstNodesKind.BinaryExpression:
      return lastOfInnerOrPattern(node.value) !== null;
    case AstNodesKind.TSTypeAnnotation: {
      const ty = node.value;
      // `component A() renders T {}`
      // The `T` of `: T %checks`
      if (isDirectlyInFunctionType(ty) || ty.flowTypeOperatorOperand() !== null) return true;
      const parent = ty.parent();
      if (parent.kind === NodeKind.Type) {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (kind.kind === TypeKindTag.Predicate && kind.param.is("%checks")) return true;
      }
      return false;
    }
    default:
      return false;
  }
}

/**
 * The `a` of `(a: A) => B`. A `FunctionTypeParam` has an `Identifier` for its name. In a real function the parameter
 * itself is the `Identifier`.
 */
export function isNameOfFunctionTypeParam(name: Pat): boolean {
  "use inline";
  const parent = name.parent();
  if (parent.kind === NodeKind.Param) {
    const param = parent.value;
    if (isFunctionTypeParam(param) && !isThis(param)) return true;
  }
  return false;
}

/** `(this: A) => B`: the `FunctionTypeParam` has no name. */
function isThisOfFunctionType(param: Param): boolean {
  "use inline";
  return isFunctionTypeParam(param) && isThis(param);
}

function isThis(param: Param): boolean {
  const func = param.func();
  return func !== null && func.thisParam()?.eq(param) === true;
}

/**
 * Returns the parent of the type `node` in the cases where `AstNodes.parent` would return the TypeScript tree's
 * parent:
 * - The `: T` around it, where Flow has a `TypeAnnotation` and TypeScript has no `TSTypeAnnotation`: the bound of a
 *   type parameter, `(e: T)` and `declare module.exports: T`.
 * - The class, for a type after `mixins`.
 * - The return type, for the `T` of `: T %checks(e)`.
 */
export function parentOfType(node: AstNodes): AstNodes | null {
  const nodeRaw = astNodesRaw(node);
  if (nodeRaw.kind !== NodeKind.Type) return null;
  const ty = nodeRaw.value;
  if (!equalsAstNodes(node, typeNodeAsAstNodes(ty))) return null;
  const parent = ty.parent();
  let hasTypeAnnotation: boolean;
  switch (parent.kind) {
    case NodeKind.TypeParam: {
      const param = parent.value;
      hasTypeAnnotation = param.constraint()?.eq(ty) === true && isText(param.flowTokenAfterName(), ":");
      break;
    }
    case NodeKind.Expr:
      hasTypeAnnotation = parent.value.isFlowTypeCast();
      break;
    case NodeKind.Stmt: {
      const statement = parent.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.TypeAlias && kind.value.getName().name.is("module.exports")) hasTypeAnnotation = true;
      else hasTypeAnnotation = false;
      break;
    }
    case NodeKind.Class: {
      const class_ = parent.value;
      if (class_.flowMixins().some(TypeNode, flowMixin => flowMixin.eq(ty))) {
        // The `T` of `: T %checks(e)`, which is a type query with `T` as its type argument in the tree.
        return { kind: AstNodesKind.Class, value: class_ };
      }
      hasTypeAnnotation = false;
      break;
    }
    case NodeKind.Type: {
      const parent2 = parent.value;
      if (asDeclaredPredicate(parent2) !== null) return typeNodeAsAstNodes(parent2);
      hasTypeAnnotation = false;
      break;
    }
    default:
      hasTypeAnnotation = false;
  }
  return hasTypeAnnotation ? { kind: AstNodesKind.TSTypeAnnotation, value: ty } : null;
}

/**
 * Returns what Prettier's tree has in place of `node`, which the parser recorded as the node before a comment in
 * `enclosingNode`.
 */
export function precedingNode(node: NodeOrName, enclosingNode: Node | null, commentStart: u32): NodeOrName | null {
  // `declare function f(): /* comment */ A`: the enclosing node is the `FunctionTypeAnnotation`, which starts at
  // the `(`.
  let node2: Node;
  switch (node.kind) {
    case NodeOrNameKind.Name: {
      if (isInFunctionType(enclosingNode, commentStart)) return null;
      const start = node.value;
      const isNotPrettierNode = isNameOfTypeParameter(enclosingNode, start) || membersOfEnumWithExplicitType(enclosingNode, start) !== null;
      if (isNotPrettierNode) return unrecordedPrecedingNode(enclosingNode, start);
      return node;
    }
    case NodeOrNameKind.Node:
      node2 = node.value;
      break;
  }
  const sibling = siblingBeforeDots(node2);
  if (sibling !== undefined) return sibling !== null ? { kind: NodeOrNameKind.Node, value: sibling } : null;
  if (node2.kind === NodeKind.Pat) {
    const name = node2.value;
    const parent = name.parent();
    if (parent.kind === NodeKind.Param && isThisOfFunctionType(parent.value)) return null;
  }
  const node4 = node2;
  if (node4.kind !== NodeKind.Expr) return { kind: NodeOrNameKind.Node, value: node2 };
  let e = node4.value;
  // The `match` keyword.
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr && isHeadOfMatch(parent.value) && parent.value.asCall()?.callee().eq2(e) === true) return null;
  if (isHeadOfMatch(e)) {
    const call = e.asCall();
    if (call === null) return null;
    const args = call.args().first(Expr);
    if (args === null) return null;
    e = args;
  }
  const patternWithGuard = asPatternWithGuard(e);
  if (patternWithGuard !== null) {
    const guard = patternWithGuard[1];
    e = guard;
  }
  for (;;) {
    const last = lastOfInnerOrPattern(e);
    if (last === null) break;
    e = last;
  }
  return { kind: NodeOrNameKind.Node, value: { kind: NodeKind.Expr, value: e } };
}

/**
 * `enum A of string { B }`: returns the members if `enclosingNode` is the enum and its `string`, which isn't a node,
 * starts at `start`.
 */
function membersOfEnumWithExplicitType(enclosingNode: Node | null, start: u32): List<EnumMember> | null {
  if (!(enclosingNode !== null && enclosingNode.kind === NodeKind.Stmt)) return null;
  const statement = enclosingNode.value;
  const kind = statement.kind();
  if (kind.kind !== StmtKindTag.Enum) return null;
  const declaration = kind.value;
  const flowExplicitType = declaration.flowExplicitType();
  if (flowExplicitType === null) return null;
  return flowExplicitType.start === start ? declaration.members() : null;
}

/** True if `offset` is after the `(` of a function type, where `enclosingNode` represents both that type and its name. */
function isInFunctionType(enclosingNode: Node | null, offset: u32): boolean {
  let func: Func | null;
  if (enclosingNode !== null && enclosingNode.kind === NodeKind.Member) {
    func = enclosingNode.value.func();
  } else if (enclosingNode !== null && enclosingNode.kind === NodeKind.Stmt) {
    const statement = enclosingNode.value;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Fn) func = kind.value;
    else func = null;
  } else {
    func = null;
  }
  // A `DeclareComponent` directly holds its name and parameters.
  if (func === null) return false;
  const functionType2 = functionType(func);
  return (
    functionType2 !== null &&
    (functionType2 === FunctionType.FunctionTypeAnnotation || functionType2 === FunctionType.HookTypeAnnotation) &&
    isSomeAnd(func.openParen(), openParen => openParen < offset)
  );
}

/** `<T>`: the name of a type parameter is a string in Flow's tree. */
function isNameOfTypeParameter(enclosingNode: Node | null, start: u32): boolean {
  if (enclosingNode !== null && enclosingNode.kind === NodeKind.TypeParam) {
    const param = enclosingNode.value;
    if (param.getName().span().start === start) return true;
  }
  return false;
}

/**
 * Returns a node of Flow's tree that ends before `offset` in `enclosingNode` and that the parser doesn't record:
 * - `component A(a /* comment * / as b) {}`: the `a`.
 * - `{ + /* comment * / a: A }`, `<+ /* comment * / T>`: the `Variance`.
 * - `<const /* comment * / T>`: the `const`.
 */
export function unrecordedPrecedingNode(enclosingNode: Node | null, offset: u32): NodeOrName | null {
  if (enclosingNode === null) return null;
  let modifiers: List<Modifier>;
  switch (enclosingNode.kind) {
    case NodeKind.Param: {
      const param = enclosingNode.value;
      const outerName = param.flowOuterName();
      if (outerName === null) return null;
      return outerName.end <= offset ? { kind: NodeOrNameKind.Name, value: outerName.start } : null;
    }
    case NodeKind.Member:
      modifiers = enclosingNode.value.modifiers();
      break;
    case NodeKind.TypeParam: {
      const param = enclosingNode.value;
      // `<const /* comment */ T>`: Prettier can't parse this. The name `T` isn't a node in Flow's tree, so the
      // modifier is the only thing the comment can attach to.
      let sum: Span | null = null;
      for (const modifier of param.modifiers().each(Modifier)) {
        const tokenSpan = modifier.tokenSpan();
        if (tokenSpan.end > offset) continue;
        sum = tokenSpan;
      }
      if (sum === null) return null;
      return { kind: NodeOrNameKind.Name, value: sum.start };
    }
    case NodeKind.Type: {
      const ty = enclosingNode.value;
      // `+[K in T]: V` is a member whose type is a mapped type with the same span.
      const kind = ty.kind();
      const parent = ty.parent();
      if (kind.kind === TypeKindTag.Mapped && parent.kind === NodeKind.Member) modifiers = parent.value.modifiers();
      else return null;
      break;
    }
    default:
      return null;
  }
  const result = modifiers.find(Modifier, modifier => isVariance(modifier));
  if (result === null) return null;
  const variance = result.tokenSpan();
  return variance.end <= offset ? { kind: NodeOrNameKind.Name, value: variance.start } : null;
}

/**
 * Returns what Prettier's tree has in place of `node`, which the parser recorded as the node after a comment in
 * `enclosingNode`.
 */
export function followingNode(node: NodeOrName, enclosingNode: Node | null): NodeOrName | null {
  let node2: Node;
  switch (node.kind) {
    case NodeOrNameKind.Name: {
      const start = node.value;
      if (isNameOfTypeParameter(enclosingNode, start)) return null;
      const nodeStart = node.value;
      if (enclosingNode !== null && enclosingNode.kind === NodeKind.Type) {
        const kind = enclosingNode.value.kind();
        if (kind.kind === TypeKindTag.Infer) {
          const param = kind.value;
          if (param.getName().span().start === nodeStart) {
            // `infer /* comment */ A`
            return { kind: NodeOrNameKind.Node, value: { kind: NodeKind.TypeParam, value: param } };
          }
        }
      }
      const start2 = node.value;
      const members = membersOfEnumWithExplicitType(enclosingNode, start2);
      if (members !== null) {
        const member = members.first(EnumMember);
        return member !== null && !isUnknownMembersMark(member)
          ? { kind: NodeOrNameKind.Node, value: { kind: NodeKind.EnumMember, value: member } }
          : null;
      }
      return node;
    }
    case NodeOrNameKind.Node:
      node2 = node.value;
      break;
  }
  if (siblingBeforeDots(node2) !== undefined) return null;
  // `: /* comment */ T %checks(e)` is a type query with `T` as its type argument in the tree.
  if (node2.kind === NodeKind.Type) {
    const declaredPredicate = asDeclaredPredicate(node2.value);
    if (declaredPredicate !== null && declaredPredicate[0] !== null) {
      const returnType = declaredPredicate[0];
      return { kind: NodeOrNameKind.Node, value: { kind: NodeKind.Type, value: returnType } };
    }
  }
  const node4 = node2;
  if (node4.kind !== NodeKind.Expr) return { kind: NodeOrNameKind.Node, value: node2 };
  const e = node4.value;
  if (isBracesOfMatch(e)) {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Object) {
      const cases = kind.value;
      const prop = cases.first(Prop);
      return prop !== null ? { kind: NodeOrNameKind.Node, value: { kind: NodeKind.Prop, value: prop } } : null;
    }
  }
  const patternWithGuard = asPatternWithGuard(e);
  return { kind: NodeOrNameKind.Node, value: { kind: NodeKind.Expr, value: patternWithGuard !== null ? patternWithGuard[0] : e } };
}
