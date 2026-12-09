"use on demand";
"use among threads";
import { Ref, holdsFor, unreachable } from "../../../../rust/core.ts";
import { Vec } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { ThrownBool } from "../../../common/records.ts";
import {
  type AstNodes,
  AstNodesKind,
  ExpressionStatementKind,
  memberAsAstNodes,
  paramAsAstNodes,
  patAsAstNodes,
  typeNodeAsAstNodes,
} from "../ast-nodes.ts";
import { FunctionType, functionType, isHookOrComponentDeclaration, isMatchOrPattern, isPartOfMatch } from "./flow.ts";
import { Attachment, type CommentContext, Marker, type Owner, OwnerKind, TextPosition, equalsOwner } from "./index.ts";
import { Rules } from "./rules/oxfmt.ts";
import {
  type AttachContext,
  ToIsNameOfTypeQueryOrJsxElementOfAttachContext,
  answerForAncestorsFind,
  hasParameters,
  surroundingNodesFunctionOf,
  unionMembers,
} from "./surrounding-nodes.ts";
import { commentLooksLikeTypeCast } from "../comments.ts";
import { asDeclaredPredicate, isDeclaredClass, isFlowDeclareExport, isFlowOpaqueType, isFlowRecord } from "../print/flow.ts";
import { sourceTextHasNewlineInRange } from "../source-text.ts";
import { flavorIsOxfmt } from "../../options.ts";
import { withoutSemicolon } from "../../../lint/ast/comments.ts";
import { FnBodyKind, type Func, type Key, Member, Modifier, Param, TypeParam } from "../../../lint/ast/decl.ts";
import { Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import { type Iter, type List, body } from "../../../lint/ast/index.ts";
import { nodeAsStmt } from "../../../lint/ast/node.ts";
import { PatElem, PatKindTag, PatProp } from "../../../lint/ast/pat.ts";
import { Case, Stmt, StmtKindTag, StmtTag } from "../../../lint/ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../../lint/ast/ty.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import { Span } from "../../../lint/span.ts";
import { FLAGS_ABSTRACT, FLAGS_AMBIENT, MemberKind, PropKind } from "../../../sema/hir.ts";

/**
 * Returns `null` if no special case applies. Sets `ignoredNode` if the comment is a `prettier-ignore` comment that
 * applies to a node other than the one it gets attached to.
 */
export function handleComment(
  cx: Pinned<AttachContext>,
  context: Pinned<CommentContext>,
  ignoredNode: Ref<Owner | null>,
): Attachment | null {
  "use inline";
  return rulesHandleComment(
    new Rules(cx, context, context.nodes.enclosingNode, context.nodes.precedingNode, context.nodes.followingNode),
    ignoredNode,
  );
}

export function isUnion(owner: Owner): boolean {
  "use inline";
  if (owner.kind === OwnerKind.Node && owner.value.kind === AstNodesKind.TSUnionType) return true;
  return false;
}

function isConditional(owner: Owner | null): boolean {
  "use inline";
  if (
    owner !== null &&
    owner.kind === OwnerKind.Node &&
    (owner.value.kind === AstNodesKind.ConditionalExpression || owner.value.kind === AstNodesKind.TSConditionalType)
  )
    return true;
  return false;
}

export function isBlock(owner: Owner): boolean {
  "use inline";
  if (owner.kind === OwnerKind.Node && (owner.value.kind === AstNodesKind.BlockStatement || owner.value.kind === AstNodesKind.FunctionBody))
    return true;
  return false;
}

/**
 * One step of `Rules.isNameOfTypeQueryOrJsxElement`. Returns the member access that `e` is the object of, or
 * else the answer.
 */
function memberAccessOrIsName(e: Expr): Expr | ThrownBool {
  const parent = e.parent();
  switch (parent.kind) {
    case NodeKind.Expr: {
      const parent2 = parent.value;
      if (parent2.kind().kind === ExprKindTag.Dot) return parent2;
      const parent3 = parent.value;
      const kind = parent3.kind();
      return new ThrownBool(kind.kind === ExprKindTag.Jsx && (kind.value.tag()?.eq2(e) === true || kind.value.closeTag()?.eq2(e) === true));
    }
    case NodeKind.Type:
      return new ThrownBool(parent.value.kind().kind === TypeKindTag.Typeof);
    default:
      return new ThrownBool(false);
  }
}

/** Returns the statement after `statement` in its program, block or namespace, skipping empty statements. */
export function statementAfter(statement: Stmt): Stmt | null {
  const parent = statement.parent();
  let statements: List<Stmt>;
  switch (parent.kind) {
    case NodeKind.File: {
      const file = parent.value;
      statements = body(file);
      break;
    }
    case NodeKind.Func: {
      const func = parent.value;
      const bodyStatements = func.bodyStatements();
      if (bodyStatements === null) return null;
      statements = bodyStatements;
      break;
    }
    case NodeKind.Stmt: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === StmtKindTag.Block) statements = kind.value;
      else if (kind.kind === StmtKindTag.Module) statements = kind.value.innermost().body();
      else return null;
      break;
    }
    default:
      return null;
  }
  const after = statements.after(statement.span().start, Stmt);
  if (after === null) return null;
  let next = after;
  while (next.tag() === StmtTag.Empty) {
    const after = statements.after(next.span().start, Stmt);
    if (after === null) return null;
    next = after;
  }
  return next;
}

/** True for a function parameter other than `this`. */
export function isParameter(owner: Owner): boolean {
  "use inline";
  if (
    owner.kind === OwnerKind.Node &&
    (owner.value.kind === AstNodesKind.FormalParameter || owner.value.kind === AstNodesKind.FormalParameterRest)
  )
    return true;
  return false;
}

/** `{ a() {} }`, `{ get a() {} }` or `{ set a(b) {} }`. */
function isObjectMethod(node: AstNodes): boolean {
  if (node.kind === AstNodesKind.ObjectProperty) {
    const prop = node.value;
    const kind = prop.kind();
    if (kind === PropKind.Method || kind === PropKind.Getter || kind === PropKind.Setter) return true;
  }
  return false;
}

export function rulesNextTokenStartsWith(self: Pinned<Rules>, byte: u8): boolean {
  return self.cx.nextTokenStartsWith(self.context.comment, byte);
}

export function rulesPrevTokenEndsWith(self: Pinned<Rules>, byte: u8): boolean {
  return self.cx.prevTokenEndsWith(self.context.comment, byte);
}

/** True if there's no token between the comment and `owner`, which comes after it. */
export function rulesIsDirectlyBefore(self: Pinned<Rules>, owner: Owner): boolean {
  return self.context.comment.nextTokenStart() === self.cx.startOf(owner);
}

function rulesIsOnSameLineAsEndOf(self: Pinned<Rules>, owner: Owner): boolean {
  // Prettier's `locEnd` of a statement doesn't include the `;`.
  const owner2 = withoutSemicolon(self.cx.file, self.cx.spanOf(owner));
  const between = owner2.between(self.context.comment.span());
  return !sourceTextHasNewlineInRange(self.cx.source, between);
}

function rulesIsSingleLineBlockComment(self: Pinned<Rules>): boolean {
  return self.context.comment.isBlock() && !self.context.comment.isMultilineBlock();
}

/** True if `owner` is an `Identifier` in ESTree. */
function rulesIsIdentifier(self: Pinned<Rules>, owner: Owner | null): boolean {
  if (
    owner !== null &&
    owner.kind === OwnerKind.Node &&
    (owner.value.kind === AstNodesKind.IdentifierReference || owner.value.kind === AstNodesKind.BindingIdentifier)
  )
    return true;
  if (owner !== null && owner.kind === OwnerKind.Node && owner.value.kind === AstNodesKind.FormalParameter) {
    const param = owner.value.value;
    return param.pat().kind().kind === PatKindTag.Ident && param.default() === null && !param.isParameterProperty();
  }
  if (owner !== null && owner.kind === OwnerKind.Name) {
    const start = owner.value;
    return !(
      start < self.cx.file.hir.text.length &&
      (self.cx.file.hir.text[start] === 35 ||
        self.cx.file.hir.text[start] === 34 ||
        self.cx.file.hir.text[start] === 39 ||
        self.cx.file.hir.text[start] === 96 ||
        (self.cx.file.hir.text[start] >= 48 && self.cx.file.hir.text[start] <= 57) ||
        self.cx.file.hir.text[start] === 46)
    );
  }
  return false;
}

/**
 * Babel's `ClassPrivateMethod` and `ClassPrivateProperty`. Prettier's node type lists omit them. For oxfmt a
 * private member is like any other.
 */
function rulesIsPrivateMemberOfBabel(self: Pinned<Rules>, member: Member): boolean {
  return self.cx.options.hasBabelTree && !flavorIsOxfmt(self.cx.options.flavor) && member.key()?.isPrivate() === true;
}

function rulesIsPropertyLike(self: Pinned<Rules>, node: AstNodes): boolean {
  if (
    node.kind === AstNodesKind.PropertyDefinition ||
    node.kind === AstNodesKind.MethodDefinition ||
    node.kind === AstNodesKind.AccessorProperty
  ) {
    const member = node.value;
    return !rulesIsPrivateMemberOfBabel(self, member);
  }
  if (node.kind === AstNodesKind.FormalParameter) return node.value.isParameterProperty();
  return false;
}

function rulesIsFunctionLike(self: Pinned<Rules>, node: AstNodes): boolean {
  switch (node.kind) {
    case AstNodesKind.Function: {
      const func = node.value;
      if (self.cx.file.isFlow && isHookOrComponentDeclaration(func)) return false;
      const nodeFunc = node.value;
      return nodeFunc.hasBody() || nodeFunc.owner().kind !== NodeKind.Stmt;
    }
    case AstNodesKind.MethodDefinition: {
      const member = node.value;
      return !rulesIsPrivateMemberOfBabel(self, member);
    }
    case AstNodesKind.ObjectProperty:
      return self.cx.options.hasBabelTree && isObjectMethod(node);
    default:
      // Flow's `HookDeclaration` and `ComponentDeclaration` aren't in Prettier's list.
      return false;
  }
}

function rulesIsRealFunctionLike(self: Pinned<Rules>, node: AstNodes): boolean {
  switch (node.kind) {
    case AstNodesKind.ArrowFunctionExpression:
    case AstNodesKind.Function:
    case AstNodesKind.TSCallSignatureDeclaration:
    case AstNodesKind.TSConstructSignatureDeclaration:
    case AstNodesKind.TSMethodSignature:
    case AstNodesKind.TSConstructorType:
    case AstNodesKind.TSFunctionType:
      return true;
    case AstNodesKind.MethodDefinition: {
      const member = node.value;
      return self.cx.options.hasBabelTree && !rulesIsPrivateMemberOfBabel(self, member);
    }
    case AstNodesKind.ObjectProperty:
      return self.cx.options.hasBabelTree && isObjectMethod(node);
    default:
      return false;
  }
}

/** Returns the `key` of a class member or an object property. */
function rulesKeyOf(self: Pinned<Rules>, node: AstNodes): Owner | null {
  let key: Key | null;
  let computed: Expr | null;
  switch (node.kind) {
    case AstNodesKind.MethodDefinition: {
      const member = node.value;
      key = member.key();
      computed = member.computedKey();
      break;
    }
    case AstNodesKind.PropertyDefinition: {
      const member = node.value;
      key = member.key();
      computed = member.computedKey();
      break;
    }
    case AstNodesKind.AccessorProperty: {
      const member = node.value;
      key = member.key();
      computed = member.computedKey();
      break;
    }
    case AstNodesKind.TSPropertySignature: {
      const member = node.value;
      key = member.key();
      computed = member.computedKey();
      break;
    }
    case AstNodesKind.TSMethodSignature: {
      const member = node.value;
      key = member.key();
      computed = member.computedKey();
      break;
    }
    case AstNodesKind.ObjectProperty: {
      const prop = node.value;
      key = prop.key();
      computed = prop.computedKey();
      break;
    }
    default:
      return null;
  }
  if (computed !== null) return self.cx.ownerOfExpr(computed);
  if (key === null) return null;
  return { kind: OwnerKind.Name, value: key.span(self.cx.file).start };
}

export function rulesBodyOfArrow(self: Pinned<Rules>, func: Func): Owner {
  "use inline";
  const body = func.body();
  if (body.kind === FnBodyKind.Expr) {
    const e = body.value;
    return self.cx.ownerOfExpr(e);
  }
  return { kind: OwnerKind.Node, value: { kind: AstNodesKind.FunctionBody, value: func } };
}

export function rulesRightOfAssignment(self: Pinned<Rules>, node: AstNodes): Owner | null {
  if (node.kind === AstNodesKind.AssignmentExpression) {
    const kind = node.value.kind();
    if (kind.kind === ExprKindTag.Assign) {
      const value = kind.value;
      return self.cx.ownerOfExpr(value);
    }
    return null;
  }
  return null;
}

/**
 * Returns the first statement of a block, or the first member of a class or interface body. Skips empty
 * statements, and directives for Babel, which doesn't keep them in `body`.
 */
function rulesFirstChildOfBlock(self: Pinned<Rules>, block: Owner): Owner | null {
  switch (block.kind) {
    case OwnerKind.Node: {
      const x = block.value;
      switch (x.kind) {
        case AstNodesKind.BlockStatement: {
          const statement = x.value;
          const statements = statement.asBlock();
          if (statements === null) return null;
          const result = statements.find(
            Stmt,
            it => it.tag() !== StmtTag.Empty && !(self.cx.options.hasBabelTree && it.directive() !== null),
          );
          return result !== null ? self.cx.ownerOfStmt(result) : null;
        }
        case AstNodesKind.FunctionBody: {
          const func = x.value;
          const statements = func.bodyStatements();
          if (statements === null) return null;
          const result = statements.find(
            Stmt,
            it => it.tag() !== StmtTag.Empty && !(self.cx.options.hasBabelTree && it.directive() !== null),
          );
          return result !== null ? self.cx.ownerOfStmt(result) : null;
        }
        case AstNodesKind.ClassBody: {
          const class_ = x.value;
          const members = class_.members();
          const declMember = members.first(Member);
          return declMember !== null ? { kind: OwnerKind.Node, value: memberAsAstNodes(declMember) } : null;
        }
        case AstNodesKind.TSInterfaceBody: {
          const statement = x.value;
          const statementInterface = statement.asInterface();
          if (statementInterface === null) return null;
          const members = statementInterface.members();
          const declMember = members.first(Member);
          return declMember !== null ? { kind: OwnerKind.Node, value: memberAsAstNodes(declMember) } : null;
        }
      }
      break;
    }
  }
  return null;
}

function rulesAddBlockStatementFirstComment(self: Pinned<Rules>, block: Owner): Attachment {
  "use inline";
  const first = rulesFirstChildOfBlock(self, block);
  if (first !== null) return Attachment.leading(first);
  return Attachment.dangling(block);
}

function rulesAddBlockOrNotComment(self: Pinned<Rules>, owner: Owner): Attachment {
  if (isBlock(owner)) return rulesAddBlockStatementFirstComment(self, owner);
  return Attachment.leading(owner);
}

function rulesHandleComment(self: Pinned<Rules>, ignoredNode: Ref<Owner | null>): Attachment | null {
  const comment = self.context.comment;
  // `handleOnlyComments`: a file with nothing but comments.
  if (body(self.cx.file).isEmpty(Stmt)) {
    const program = self.cx.program();
    return self.context.isLastComment ? Attachment.dangling(program) : Attachment.leading(program);
  }
  const enclosingNode = self.enclosingNode;
  const node = enclosingNode !== null && enclosingNode.kind === OwnerKind.Node ? enclosingNode.value : null;
  const attachment2 = node !== null ? rulesHandleCommentInEmptyParens(self, node) : null;
  const attachment = attachment2 ?? (node !== null ? rulesHandleCommentBeforeSemicolonOfExport(self, node) : null);
  if (attachment !== null) return attachment;
  const attachment3 = rulesHandleCommentBetweenNonNullMarks(self, ignoredNode);
  if (attachment3 !== null) return attachment3;
  if (flavorIsOxfmt(self.cx.options.flavor)) {
    const attachment = self.handleCommentForOxfmt(node, ignoredNode);
    if (attachment !== null) return attachment;
  }
  // `handleClosureTypeCastComments`, which is only in Prettier's list for comments at the end of a line.
  if (commentLooksLikeTypeCast(comment) && self.context.textPosition === TextPosition.EndOfLine) {
    const followingNode = self.followingNode;
    if (followingNode !== null) return Attachment.leading(followingNode);
  }
  const handleComments = rulesHandleCommentsInDestructuringPattern(self);
  let attachment4: Attachment | null;
  if (handleComments !== null) {
    attachment4 = handleComments;
  } else {
    if (node !== null) attachment4 = rulesHandleByEnclosingNode(self, node, ignoredNode);
    else attachment4 = null;
  }
  return attachment4 ?? rulesHandleUnionTypeLeadingComments(self, ignoredNode);
}

/** True if `e` is the `a.b`, or the `a.b` in the `a.b.c`, of `typeof a.b.c` or `<a.b.c />`. */
function rulesIsNameOfTypeQueryOrJsxElement(self: Pinned<Rules>, e: Expr): boolean {
  return answerForAncestorsFind(new ToIsNameOfTypeQueryOrJsxElementOfAttachContext(self.cx), e, memberAccessOrIsName);
}

/**
 * `a! /* comment * / !`: in ESTree the comment trails the `a!` inside `a!!`. Here `a!!` is one node, which prints
 * the comment after the same `!` as in the source.
 */
function rulesHandleCommentBetweenNonNullMarks(self: Pinned<Rules>, ignoredNode: Ref<Owner | null>): Attachment | null {
  const precedingNode = self.precedingNode;
  if (precedingNode === null) return null;
  if (!(precedingNode.kind === OwnerKind.Node && precedingNode.value.kind === AstNodesKind.TSNonNullExpression)) return null;
  const e = precedingNode.value.value;
  if (!e.span().contains(self.context.comment.span())) return null;
  if (self.context.isIgnoreComment && !flavorIsOxfmt(self.cx.options.flavor)) {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.NonNull) {
      const operand = kind.value;
      ignoredNode.value = self.cx.ownerOfExpr(operand);
    }
  }
  return Attachment.dangling({ kind: OwnerKind.Node, value: { kind: AstNodesKind.TSNonNullExpression, value: e } });
}

/** True if the comment is directly before the `;` that ends `statement`. */
export function rulesIsBeforeSemicolonOf(self: Pinned<Rules>, statement: Stmt): boolean {
  return (
    self.followingNode === null &&
    rulesNextTokenStartsWith(self, ch(";")) &&
    (self.context.comment.nextTokenStart() + 1) >>> 0 === statement.span().end
  );
}

/**
 * `export type A = B /* comment * /;`. Prettier's `locEnd` of an `export` is the end of its content, so the comment
 * comes after the `export` and not inside the declaration. It's between the `export` and the next statement.
 */
function rulesHandleCommentBeforeSemicolonOfExport(self: Pinned<Rules>, node: AstNodes): Attachment | null {
  let statement: Stmt;
  matched: {
    switch (node.kind) {
      case AstNodesKind.TSTypeAliasDeclaration: {
        const nodeStatement = node.value;
        if (nodeStatement.isDefaultExport()) return null;
        statement = node.value;
        break matched;
      }
      case AstNodesKind.TSImportEqualsDeclaration:
        statement = node.value;
        break matched;
      case AstNodesKind.TSModuleDeclaration:
        statement = node.value;
        break matched;
      case AstNodesKind.TSInterfaceDeclaration: {
        const nodeStatement = node.value;
        if (isFlowOpaqueType(nodeStatement)) {
          statement = nodeStatement;
          break matched;
        }
        break;
      }
      case AstNodesKind.Function: {
        const func = node.value;
        const stmt = nodeAsStmt(func.owner());
        if (stmt === null) return null;
        statement = stmt;
        break matched;
      }
    }
    // Flow's `declare export default A /* comment */;` is a type alias in the tree. The comment trails the `A`.
    return null;
  }
  // Flow's `declare export function a(): B /* comment */;` is a `DeclareExportDeclaration`, which ends after its
  // `;`.
  if (!statement.isExported() || isFlowDeclareExport(statement) || !rulesIsBeforeSemicolonOf(self, statement)) return null;
  const followingStatement = self.context.textPosition === TextPosition.OwnLine ? statementAfter(statement) : null;
  return followingStatement !== null
    ? Attachment.leading(self.cx.ownerOfStmt(followingStatement))
    : Attachment.trailing(self.cx.ownerOfStmt(statement));
}

/** `f(/* comment * /)` and `function f(/* comment * /) {}` */
function rulesHandleCommentInEmptyParens(self: Pinned<Rules>, node: AstNodes): Attachment | null {
  if (!rulesNextTokenStartsWith(self, ch(")")) || !rulesPrevTokenEndsWith(self, ch("("))) return null;
  if (node.kind === AstNodesKind.CallExpression || node.kind === AstNodesKind.NewExpression) {
    const e = node.value;
    const hasNoArguments = e.asCallLike()?.args().isEmpty(Expr) === true;
    if (hasNoArguments && flavorIsOxfmt(self.cx.options.flavor)) {
      const attachment = self.handleCommentInEmptyArgumentsForOxfmt(e);
      if (attachment !== null) return attachment;
    }
    return hasNoArguments ? Attachment.dangling({ kind: OwnerKind.Node, value: node }) : null;
  }
  const func = surroundingNodesFunctionOf(node);
  if (!(func !== null && !hasParameters(func))) return null;
  // Flow's `FunctionTypeAnnotation` isn't in Prettier's list, so the comment leads the next node:
  // `() => /* comment */ A`.
  if (self.cx.file.isFlow && functionType(func) === FunctionType.FunctionTypeAnnotation) {
    const returnType = func.returnType();
    if (returnType === null) return null;
    const returnType2 = self.cx.ownerOfType(returnType);
    return Attachment.leading(returnType2);
  }
  if (rulesIsRealFunctionLike(self, node)) return Attachment.dangling({ kind: OwnerKind.Node, value: node });
  // With typescript-estree the parameters belong to the `FunctionExpression` inside the method.
  return !self.cx.options.hasBabelTree && (node.kind === AstNodesKind.MethodDefinition || isObjectMethod(node))
    ? Attachment.dangling({ kind: OwnerKind.Node, value: { kind: AstNodesKind.Function, value: func } })
    : null;
}

function rulesHandleByEnclosingNode(self: Pinned<Rules>, node: AstNodes, ignoredNode: Ref<Owner | null>): Attachment | null {
  const textPosition = self.context.textPosition;
  const enclosingNode: Owner = { kind: OwnerKind.Node, value: node };
  let e: Expr;
  arm5: {
    arm4: {
      arm3: {
        arm2: {
          arm: {
            switch (node.kind) {
              case AstNodesKind.BinaryExpression: {
                const e = node.value;
                if (self.cx.file.isFlow && isMatchOrPattern(e)) return rulesHandleMatchOrPatternComments(self, ignoredNode);
                break;
              }
            }
            if ((self.cx.file.isFlow as boolean) && isPartOfMatch(node)) return null;
            switch (node.kind) {
              case AstNodesKind.TSInterfaceDeclaration: {
                const statement = node.value;
                if (isFlowOpaqueType(statement)) return null;
                if (textPosition !== TextPosition.Remaining) break arm2;
                break;
              }
              case AstNodesKind.Class: {
                const class_ = node.value;
                if (isFlowRecord(class_)) return null;
                if ((textPosition as TextPosition) !== TextPosition.Remaining) break arm2;
                break;
              }
              case AstNodesKind.TSTypeReference: {
                const ty = node.value;
                if ((self.cx.file.isFlow as boolean) && rulesPrevTokenEndsWith(self, ch("<")) && rulesNextTokenStartsWith(self, ch(">"))) {
                  // Flow's `A</* comment */>`. For Prettier the enclosing node is the empty `TypeParameterInstantiation`.
                  const typeArguments: AstNodes = {
                    kind: AstNodesKind.TSTypeParameterInstantiation,
                    value: { kind: NodeKind.Type, value: ty },
                  };
                  return Attachment.dangling({ kind: OwnerKind.Node, value: typeArguments });
                }
                break;
              }
              case AstNodesKind.ConditionalExpression:
              case AstNodesKind.TSConditionalType:
                return rulesHandleConditionalExpressionComments(self, node);
              case AstNodesKind.JSXFragment: {
                // `</* comment */>a</ /* comment */>`. For Prettier the enclosing node is the `JSXOpeningFragment` or the
                // `JSXClosingFragment`, so a `prettier-ignore` comment applies to the tag and not to the fragment.
                const kind = node.value.kind();
                if (kind.kind !== ExprKindTag.Jsx) return null;
                const jsx = kind.value;
                const isInClosingTag = jsx.closingSpan()?.contains(self.context.comment.span()) === true;
                const marker = isInClosingTag ? Marker.ClosingFragment : Marker.None;
                const base = Attachment.danglingWithMarker(enclosingNode, marker);
                return new Attachment(base.owner, base.placement, base.marker, /* isUnignored */ true, base.ignoresOwner);
              }
              case AstNodesKind.JSXSpreadAttribute:
              case AstNodesKind.JSXSpreadChild:
                if (flavorIsOxfmt(self.cx.options.flavor)) return self.handleIgnoreCommentInJsxSpreadForOxfmt();
                break;
              case AstNodesKind.JSXOpeningElement:
                if (flavorIsOxfmt(self.cx.options.flavor)) return self.handleCommentAfterSlashOfJsxTagForOxfmt(node);
                break;
              case AstNodesKind.StaticMemberExpression:
                if (flavorIsOxfmt(self.cx.options.flavor)) return self.handleMemberExpressionCommentsForOxfmt(node);
                if (rulesIsNameOfTypeQueryOrJsxElement(self, node.value)) return null;
                break arm;
              case AstNodesKind.ComputedMemberExpression:
              case AstNodesKind.PrivateFieldExpression:
                if (flavorIsOxfmt(self.cx.options.flavor)) return self.handleMemberExpressionCommentsForOxfmt(node);
                break arm;
              case AstNodesKind.TSInterfaceHeritage:
              case AstNodesKind.TSClassImplements:
                if (!flavorIsOxfmt(self.cx.options.flavor)) {
                  // The `A.B` of `interface C extends A.B {}` is a member expression in ESTree. For oxfmt it's a name.
                  const holds =
                    (textPosition as TextPosition) === TextPosition.OwnLine &&
                    self.precedingNode !== null &&
                    self.precedingNode.kind === OwnerKind.Name;
                  return holds && self.followingNode !== null && self.followingNode.kind === OwnerKind.Name
                    ? Attachment.leading(enclosingNode)
                    : null;
                }
                break;
              case AstNodesKind.IfStatement: {
                const statement = node.value;
                return rulesHandleIfStatementComments(self, statement);
              }
              case AstNodesKind.WhileStatement: {
                const statement = node.value;
                return rulesHandleWhileLikeComments(self, statement);
              }
              case AstNodesKind.WithStatement: {
                const statement = node.value;
                return rulesHandleWhileLikeComments(self, statement);
              }
              case AstNodesKind.ForStatement: {
                const statement = node.value;
                return rulesHandleForXStatementComments(self, statement);
              }
              case AstNodesKind.ForInStatement: {
                const statement = node.value;
                return rulesHandleForXStatementComments(self, statement);
              }
              case AstNodesKind.ForOfStatement: {
                const statement = node.value;
                return rulesHandleForXStatementComments(self, statement);
              }
              case AstNodesKind.SwitchStatement: {
                const statement = node.value;
                // `handleLabeledStatementComments`
                return rulesHandleSwitchStatementComments(self, statement);
              }
              case AstNodesKind.SwitchCase: {
                const case_ = node.value;
                if ((textPosition as TextPosition) === TextPosition.EndOfLine) return rulesHandleSwitchDefaultCaseComments(self, case_);
                break;
              }
              case AstNodesKind.TryStatement:
              case AstNodesKind.CatchClause:
                if ((textPosition as TextPosition) !== TextPosition.Remaining) return rulesHandleTryStatementComments(self, node);
                break;
              case AstNodesKind.LabeledStatement:
                if ((textPosition as TextPosition) !== TextPosition.Remaining) return Attachment.leading(enclosingNode);
                break;
              case AstNodesKind.Function:
              case AstNodesKind.ArrowFunctionExpression:
              case AstNodesKind.MethodDefinition:
              case AstNodesKind.TSMethodSignature:
              case AstNodesKind.TSCallSignatureDeclaration:
              case AstNodesKind.TSConstructSignatureDeclaration:
              case AstNodesKind.TSFunctionType:
              case AstNodesKind.TSConstructorType:
                return rulesHandleFunctionComments(self, node);
              case AstNodesKind.ObjectProperty: {
                const prop = node.value;
                if (prop.isImportAttribute() && prop.parent().kind === NodeKind.Stmt) return null;
                if (isObjectMethod(node)) return rulesHandleFunctionComments(self, node);
                break arm3;
              }
              case AstNodesKind.PropertyDefinition:
              case AstNodesKind.AccessorProperty:
                return rulesHandleMethodNameComments(self, node);
              case AstNodesKind.BindingProperty:
              case AstNodesKind.AssignmentTargetPropertyIdentifier:
              case AstNodesKind.AssignmentTargetPropertyProperty:
                break arm3;
              case AstNodesKind.AssignmentPattern:
              case AstNodesKind.AssignmentTargetWithDefault:
                // `handleAssignmentPatternComments`
                return (textPosition as TextPosition) === TextPosition.OwnLine ? Attachment.leading(enclosingNode) : null;
              case AstNodesKind.FormalParameter: {
                const param = node.value;
                if (param.isParameterProperty()) {
                  return rulesHandleMethodNameComments(self, node) ?? self.handleCommentInParameterPropertyWithDefaultForOxfmt(param);
                }
                const nodeParam = node.value;
                // `handleModuleSpecifiersComments`
                return (textPosition as TextPosition) === TextPosition.OwnLine && nodeParam.default() !== null
                  ? Attachment.leading(enclosingNode)
                  : null;
              }
              case AstNodesKind.ImportSpecifier:
              case AstNodesKind.ExportSpecifier:
                if ((textPosition as TextPosition) !== TextPosition.Remaining) return Attachment.leading(enclosingNode);
                break;
              case AstNodesKind.ImportDeclaration:
              case AstNodesKind.ExportNamedDeclaration:
                if ((textPosition as TextPosition) !== TextPosition.Remaining) {
                  const it = self.precedingNode;
                  const owner: Owner | null =
                    it !== null
                      ? it.kind === OwnerKind.Node &&
                        (it.value.kind === AstNodesKind.ImportSpecifier || it.value.kind === AstNodesKind.ExportSpecifier)
                        ? it
                        : null
                      : null;
                  if (owner === null) return null;
                  const specifier = owner as Owner;
                  return self.context.comment.hasNewlineAfter() ? Attachment.trailing(specifier) : null;
                }
                break;
              case AstNodesKind.TSTypeAliasDeclaration: {
                const statement = node.value;
                if ((self.cx.file.isFlow as boolean) && (statement.flags() & FLAGS_AMBIENT) !== 0) return null;
                if ((textPosition as TextPosition) !== TextPosition.OwnLine) break arm4;
                break;
              }
              case AstNodesKind.VariableDeclarator:
              case AstNodesKind.AssignmentExpression:
                if (textPosition !== TextPosition.OwnLine) break arm4;
                break;
              case AstNodesKind.ExpressionStatement:
                if (node.value.kind === ExpressionStatementKind.Stmt && textPosition !== TextPosition.OwnLine)
                  return rulesHandleParenthesizedExpressionTrailingComment(self, node);
                break;
              case AstNodesKind.ReturnStatement:
                if (textPosition !== TextPosition.OwnLine) return rulesHandleParenthesizedExpressionTrailingComment(self, node);
                break;
              case AstNodesKind.CallExpression: {
                const e = node.value;
                if (flavorIsOxfmt(self.cx.options.flavor)) return self.handleCallExpressionCommentsForOxfmt(e);
                const nodeE = node.value;
                if (textPosition === TextPosition.EndOfLine) return rulesHandleCallExpressionComments(self, nodeE);
                break;
              }
              case AstNodesKind.NewExpression: {
                const e = node.value;
                if (flavorIsOxfmt(self.cx.options.flavor)) return self.handleCallExpressionCommentsForOxfmt(e);
                const nodeE = node.value;
                if (textPosition === TextPosition.EndOfLine) return rulesHandleCallExpressionComments(self, nodeE);
                break;
              }
              case AstNodesKind.TaggedTemplateExpression:
                if (flavorIsOxfmt(self.cx.options.flavor)) return self.handleTaggedTemplateCommentsForOxfmt();
                break;
              case AstNodesKind.ArrayExpression: {
                const e = node.value;
                if (flavorIsOxfmt(self.cx.options.flavor)) return self.handleArrayHoleCommentsForOxfmt(e);
                break;
              }
              case AstNodesKind.UnaryExpression: {
                const e = node.value;
                if (textPosition === TextPosition.EndOfLine && !flavorIsOxfmt(self.cx.options.flavor))
                  return rulesHandleLastBinaryOperatorOperand(self, e);
                break;
              }
              case AstNodesKind.TSAsExpression:
                e = node.value;
                break arm5;
              case AstNodesKind.TSSatisfiesExpression:
                e = node.value;
                break arm5;
              case AstNodesKind.SequenceExpression:
                if (flavorIsOxfmt(self.cx.options.flavor)) return self.handleSequenceExpressionLeadingCommentForOxfmt(node);
                break;
              case AstNodesKind.LogicalExpression: {
                const e = node.value;
                if (textPosition === TextPosition.EndOfLine && flavorIsOxfmt(self.cx.options.flavor)) {
                  return (
                    self.handleCommentBeforeParenthesizedLogicalExpressionForOxfmt(e) ?? self.handleCommentAfterBinaryOperatorForOxfmt(e)
                  );
                }
                break;
              }
              case AstNodesKind.BinaryExpression: {
                const e = node.value;
                if (textPosition === TextPosition.EndOfLine && flavorIsOxfmt(self.cx.options.flavor)) {
                  return (
                    self.handleCommentBeforeParenthesizedLogicalExpressionForOxfmt(e) ?? self.handleCommentAfterBinaryOperatorForOxfmt(e)
                  );
                }
                break;
              }
              case AstNodesKind.TSUnionType:
                if (textPosition === TextPosition.OwnLine) {
                  // `handleUnionTypeComments`
                  if (self.context.isIgnoreComment) ignoredNode.value = self.followingNode;
                  // `A[ /* a ⏎ b */ ]`. Prettier and oxfmt print `A /* a ⏎ b */[]`, which doesn't parse: a line break before
                  // the `[` ends the type.
                  const it = self.precedingNode;
                  return it !== null ? Attachment.trailing(it) : null;
                }
                if (textPosition === TextPosition.EndOfLine) return rulesHandleLastUnionElementInExpression(self);
                if (flavorIsOxfmt(self.cx.options.flavor)) return self.handleIgnoreCommentBeforeUnionOperatorForOxfmt();
                break;
              case AstNodesKind.TSIntersectionType:
                if (textPosition === TextPosition.EndOfLine) return rulesHandleLastUnionElementInExpression(self);
                break;
              case AstNodesKind.TSArrayType:
                if (self.context.comment.isMultilineBlock() && rulesNextTokenStartsWith(self, ch("]")))
                  return Attachment.trailing(enclosingNode);
                if (textPosition === TextPosition.EndOfLine && self.followingNode === null)
                  return rulesHandleLastUnionElementInExpression(self);
                break;
              case AstNodesKind.TSMappedType:
                if (self.cx.file.isFlow) return null;
                return rulesHandleMappedTypeComments(self, node.value, ignoredNode);
              case AstNodesKind.TSPropertySignature:
                return rulesHandlePropertySignatureComments(self);
              case AstNodesKind.TSLiteralType: {
                // `- /* prettier-ignore */ 1`. The `1` is a node in ESTree, and the comment ignores only that.
                // `unique /* prettier-ignore */ symbol`, likewise.
                const base = Attachment.dangling(enclosingNode);
                return new Attachment(base.owner, base.placement, base.marker, /* isUnignored */ true, base.ignoresOwner);
              }
              case AstNodesKind.TSTypeOperator:
                if (node.value.kind().kind === TypeKindTag.UniqueSymbol) {
                  const base = Attachment.dangling(enclosingNode);
                  return new Attachment(base.owner, base.placement, base.marker, /* isUnignored */ true, base.ignoresOwner);
                }
                break;
              case AstNodesKind.TSImportType:
                return rulesHandleCommentAfterAttributesOfImportType(self, node.value);
              case AstNodesKind.TSTypeQuery:
                return rulesHandleCommentAfterAttributesOfImportType(self, node.value);
            }
            // Prettier has no other rule for Flow's `match`, and none for `opaque type` and `record`.
            // The `a.b` of `typeof a.b` is a `TSQualifiedName` in ESTree, and the `a.b` of `<a.b />` is a
            // `JSXMemberExpression`.
            // An `ImportAttribute`. In an import type it's a property of an object.
            // Flow's `DeclareTypeAlias` isn't in Prettier's list.
            // Flow's `ObjectTypeMappedTypeProperty` has no rule.
            return null;
          }
          // `handleMemberExpressionComments`
          return textPosition === TextPosition.OwnLine && rulesIsIdentifier(self, self.followingNode)
            ? Attachment.leading(enclosingNode)
            : null;
        }
        return rulesHandleClassComments(self, node, ignoredNode);
      }
      // `handlePropertyComments`. For oxfmt the comment stays where it is: `{ [// comment⏎a]: b }`
      if (textPosition === TextPosition.EndOfLine && !flavorIsOxfmt(self.cx.options.flavor)) return Attachment.leading(enclosingNode);
      return rulesHandleMethodNameComments(self, node);
    }
    // For oxfmt the comment trails `a && b`, like any other comment before a `)`.
    return rulesHandleAssignmentLikeComments(self, node) ?? rulesHandleParenthesizedExpressionTrailingComment(self, node);
  }
  const forOxfmt = flavorIsOxfmt(self.cx.options.flavor) ? self.handleCommentAfterCastOperatorForOxfmt(e) : null;
  return forOxfmt ?? rulesHandleBinaryCastExpressionComment(self, e);
}

/** Also `handleNestedConditionalExpressionComments`. */
function rulesHandleConditionalExpressionComments(self: Pinned<Rules>, node: AstNodes): Attachment | null {
  const enclosingNode: Owner = { kind: OwnerKind.Node, value: node };
  const textPosition = self.context.textPosition;
  const experimentalTernaries = self.cx.options.experimentalTernaries;
  if (textPosition === TextPosition.Remaining) return null;
  const followingNode = self.followingNode;
  if (followingNode !== null) {
    const owner = self.precedingNode;
    if (!(owner !== null && rulesIsOnSameLineAsEndOf(self, owner))) {
      let alternate: Owner | null;
      if (node.kind === AstNodesKind.ConditionalExpression) {
        // With typescript-estree the `alternate` can be a `ChainExpression`, which is never the following node.
        const kind = node.value.kind();
        if (kind.kind === ExprKindTag.Cond && (self.cx.options.hasBabelTree || !kind.no.isChainRoot())) {
          const no = kind.no;
          alternate = self.cx.ownerOfExpr(no);
        } else {
          // A conditional type has a `falseType` instead of an `alternate`.
          alternate = null;
        }
      } else {
        alternate = null;
      }
      const dangles =
        experimentalTernaries && alternate !== null && equalsOwner(alternate, followingNode) && !rulesIsSingleLineBlockComment(self);
      return dangles ? Attachment.dangling(enclosingNode) : Attachment.leading(followingNode);
    }
  }
  return (textPosition as TextPosition) === TextPosition.OwnLine && experimentalTernaries && isConditional(self.followingNode)
    ? Attachment.dangling(enclosingNode)
    : null;
}

function rulesHandleIfStatementComments(self: Pinned<Rules>, statement: Stmt): Attachment | null {
  const kind = statement.kind();
  if (kind.kind !== StmtKindTag.If) return null;
  const yes = kind.yes;
  const no = kind.no;
  const followingNode = self.followingNode;
  if (followingNode === null) return null;
  if (rulesNextTokenStartsWith(self, ch(")"))) {
    const precedingNode = self.precedingNode;
    return precedingNode !== null ? Attachment.trailing(precedingNode) : null;
  }
  const consequent = self.cx.ownerOfStmt(yes);
  if (equalsOwner(followingNode, consequent)) return Attachment.leading(followingNode);
  const precedingNode = self.precedingNode;
  if (!(precedingNode !== null && equalsOwner(precedingNode, consequent))) return null;
  const owner = no !== null ? self.cx.ownerOfStmt(no) : null;
  if (!(owner !== null && equalsOwner(owner, followingNode))) return null;
  // `else /* comment */ b`
  if (rulesIsDirectlyBefore(self, followingNode)) return Attachment.leading(followingNode);
  const trailsConsequent =
    !isBlock(precedingNode) && !self.context.comment.isMultilineBlock() && rulesIsOnSameLineAsEndOf(self, precedingNode);
  return trailsConsequent
    ? Attachment.trailing(precedingNode)
    : Attachment.dangling({ kind: OwnerKind.Node, value: { kind: AstNodesKind.IfStatement, value: statement } });
}

function rulesHandleWhileLikeComments(self: Pinned<Rules>, statement: Stmt): Attachment | null {
  const kind = statement.kind();
  if (!(kind.kind === StmtKindTag.While || kind.kind === StmtKindTag.With)) return null;
  const body = kind.body;
  const followingNode = self.followingNode;
  if (followingNode === null) return null;
  if (rulesNextTokenStartsWith(self, ch(")"))) {
    const precedingNode = self.precedingNode;
    return precedingNode !== null ? Attachment.trailing(precedingNode) : null;
  }
  return equalsOwner(followingNode, self.cx.ownerOfStmt(body)) ? Attachment.leading(followingNode) : null;
}

/** `for (;;) /* comment * / a;` */
function rulesHandleForXStatementComments(self: Pinned<Rules>, statement: Stmt): Attachment | null {
  const kind = statement.kind();
  if (!(kind.kind === StmtKindTag.For || kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf)) return null;
  const body = kind.body;
  const body2 = self.followingNode;
  if (!(body2 !== null && equalsOwner(body2, self.cx.ownerOfStmt(body)))) return null;
  return rulesIsDirectlyBefore(self, body2) ? Attachment.leading(body2) : null;
}

/** `switch (a) { /* comment * / }` */
function rulesHandleSwitchStatementComments(self: Pinned<Rules>, statement: Stmt): Attachment | null {
  const kind = statement.kind();
  if (kind.kind !== StmtKindTag.Switch) return null;
  const { expr, cases } = kind;
  const isInEmptyBraces =
    cases.isEmpty(Case) &&
    self.followingNode === null &&
    self.precedingNode !== null &&
    equalsOwner(self.precedingNode, self.cx.ownerOfExpr(expr)) &&
    rulesNextTokenStartsWith(self, ch("}"));
  return isInEmptyBraces
    ? Attachment.dangling({ kind: OwnerKind.Node, value: { kind: AstNodesKind.SwitchStatement, value: statement } })
    : null;
}

/** `default: // comment` */
function rulesHandleSwitchDefaultCaseComments(self: Pinned<Rules>, case_: Case): Attachment | null {
  const followingNode = self.followingNode;
  if (followingNode === null) return null;
  const body = case_.body().first(Stmt);
  const first = body !== null ? self.cx.ownerOfStmt(body) : null;
  if (case_.test() !== null || !(first !== null && equalsOwner(first, followingNode))) return null;
  const x = isBlock(followingNode) && self.context.comment.isLine();
  return x
    ? rulesAddBlockStatementFirstComment(self, followingNode)
    : Attachment.dangling({ kind: OwnerKind.Node, value: { kind: AstNodesKind.SwitchCase, value: case_ } });
}

function rulesHandleTryStatementComments(self: Pinned<Rules>, node: AstNodes): Attachment | null {
  const followingNode = self.followingNode;
  if (followingNode === null) return null;
  const precedingNode = self.precedingNode;
  if (node.kind === AstNodesKind.CatchClause && precedingNode !== null) return Attachment.trailing(precedingNode);
  if (isBlock(followingNode)) return rulesAddBlockStatementFirstComment(self, followingNode);
  if (followingNode.kind === OwnerKind.Node && followingNode.value.kind === AstNodesKind.CatchClause) {
    const statement = followingNode.value.value;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Try && kind.handler !== null) {
      const handler = kind.handler;
      return rulesAddBlockOrNotComment(self, self.cx.ownerOfStmt(handler));
    }
    return null;
  }
  return null;
}

/** Comments between the parts of the head of a class or an interface. */
function rulesHandleClassComments(self: Pinned<Rules>, node: AstNodes, ignoredNode: Ref<Owner | null>): Attachment | null {
  const cx = self.cx;
  let lastDecorator: Owner | null;
  let id: Owner | null;
  let typeParameters: Owner | null;
  let superClass: Owner | null;
  let clauses: [[Owner | null, Marker], [Owner | null, Marker], [Owner | null, Marker]];
  let body: Owner;
  switch (node.kind) {
    case AstNodesKind.Class: {
      const class_ = node.value;
      if (isDeclaredClass(class_)) {
        // Flow's `DeclareClass` has no `superClass`: `extends` is a list like `implements` and `mixins`.
        const name = class_.getName();
        const owner: Owner | null = name !== null ? { kind: OwnerKind.Name, value: name.span().start } : null;
        const isEmpty = class_.typeParams().isEmpty(TypeParam);
        const owner2: Owner | null = !isEmpty
          ? {
              kind: OwnerKind.Node,
              value: { kind: AstNodesKind.TSTypeParameterDeclaration, value: { kind: NodeKind.Class, value: class_ } },
            }
          : null;
        const types = class_.implements();
        const tyTypeNode = types.first(TypeNode);
        const owner3: Owner | null = tyTypeNode !== null ? { kind: OwnerKind.Node, value: typeNodeAsAstNodes(tyTypeNode) } : null;
        const extends2 = class_.extends();
        const owner4 = extends2 !== null ? cx.ownerOfExpr(extends2) : null;
        const types2 = class_.flowMixins();
        const typeNode = types2.first(TypeNode);
        lastDecorator = null;
        id = owner;
        typeParameters = owner2;
        superClass = null;
        clauses = [
          [owner3, Marker.Implements],
          [owner4, Marker.Extends],
          [typeNode !== null ? { kind: OwnerKind.Node, value: typeNodeAsAstNodes(typeNode) } : null, Marker.Mixins],
        ];
        body = { kind: OwnerKind.Node, value: { kind: AstNodesKind.ClassBody, value: class_ } };
        break;
      }
      const nodeClass = node.value;
      // `extends a?.b`: with typescript-estree the `superClass` is a `ChainExpression`, which is never next
      // to a comment.
      const iterator: Pinned<Iter<Modifier>> = nodeClass.modifiers().iter();
      let found: Expr | null = null;
      for (let next: Modifier | null = iterator.nextBack(Modifier); next !== null; next = iterator.nextBack(Modifier)) {
        const decorator = next.decorator();
        if (decorator !== null) {
          found = decorator;
          break;
        }
      }
      const owner: Owner | null = found !== null ? { kind: OwnerKind.Node, value: { kind: AstNodesKind.Decorator, value: found } } : null;
      const name = nodeClass.getName();
      const owner2: Owner | null = name !== null ? { kind: OwnerKind.Name, value: name.span().start } : null;
      const isEmpty = nodeClass.typeParams().isEmpty(TypeParam);
      const owner3: Owner | null = !isEmpty
        ? {
            kind: OwnerKind.Node,
            value: { kind: AstNodesKind.TSTypeParameterDeclaration, value: { kind: NodeKind.Class, value: nodeClass } },
          }
        : null;
      const nodeClassExtends = nodeClass.extends();
      const expr = nodeClassExtends !== null && (cx.options.hasBabelTree || !nodeClassExtends.isChainRoot()) ? nodeClassExtends : null;
      const owner4 = expr !== null ? cx.ownerOfExpr(expr) : null;
      const types = nodeClass.implements();
      const tyTypeNode = types.first(TypeNode);
      lastDecorator = owner;
      id = owner2;
      typeParameters = owner3;
      superClass = owner4;
      clauses = [
        [tyTypeNode !== null ? { kind: OwnerKind.Node, value: typeNodeAsAstNodes(tyTypeNode) } : null, Marker.Implements],
        [null, Marker.None],
        [null, Marker.None],
      ];
      body = { kind: OwnerKind.Node, value: { kind: AstNodesKind.ClassBody, value: nodeClass } };
      break;
    }
    case AstNodesKind.TSInterfaceDeclaration: {
      const statement = node.value;
      const interface_ = statement.asInterface();
      if (interface_ === null) return null;
      const owner: Owner = { kind: OwnerKind.Name, value: interface_.getName().span().start };
      const isEmpty = interface_.typeParams().isEmpty(TypeParam);
      const owner2: Owner | null = !isEmpty
        ? {
            kind: OwnerKind.Node,
            value: { kind: AstNodesKind.TSTypeParameterDeclaration, value: { kind: NodeKind.Stmt, value: statement } },
          }
        : null;
      const types = interface_.extends();
      const tyTypeNode = types.first(TypeNode);
      lastDecorator = null;
      id = owner;
      typeParameters = owner2;
      superClass = null;
      clauses = [
        [tyTypeNode !== null ? { kind: OwnerKind.Node, value: typeNodeAsAstNodes(tyTypeNode) } : null, Marker.Extends],
        [null, Marker.None],
        [null, Marker.None],
      ];
      body = { kind: OwnerKind.Node, value: { kind: AstNodesKind.TSInterfaceBody, value: statement } };
      break;
    }
    default:
      return null;
  }
  if (lastDecorator !== null) {
    const followingNode = self.followingNode;
    if (!(followingNode !== null && followingNode.kind === OwnerKind.Node && followingNode.value.kind === AstNodesKind.Decorator)) {
      // For oxfmt only a comment directly after the decorators trails them.
      const trailsDecorator =
        !flavorIsOxfmt(self.cx.options.flavor) || self.context.comment.prevTokenEnd() === self.cx.spanOf(lastDecorator).end;
      if (trailsDecorator) return Attachment.trailing(lastDecorator);
    }
  }
  if (self.followingNode !== null && equalsOwner(self.followingNode, body)) {
    if (!flavorIsOxfmt(self.cx.options.flavor)) return rulesAddBlockStatementFirstComment(self, body);
    // `class A extends (B // comment⏎) {}`: see `handleCommentBeforeBodyForOxfmt`. A `prettier-ignore`
    // comment there ignores `B`.
    if (
      self.context.isIgnoreComment &&
      (self.precedingNode === null || superClass === null
        ? self.precedingNode === null && superClass === null
        : equalsOwner(self.precedingNode, superClass))
    )
      ignoredNode.value = superClass;
    return Attachment.leading(body);
  }
  const followingNode = self.followingNode;
  if (followingNode === null) return null;
  const it = self.precedingNode;
  const name =
    it !== null && ((id !== null && equalsOwner(id, it)) || (typeParameters !== null && equalsOwner(typeParameters, it))) ? it : null;
  if (superClass !== null && equalsOwner(superClass, followingNode)) return name !== null ? Attachment.trailing(name) : null;
  let found: [Owner | null, Marker] | null = null;
  for (const item of [clauses[0], clauses[1], clauses[2]] as const) {
    const firstOfClause = item[0];
    if (firstOfClause !== null && equalsOwner(firstOfClause, followingNode)) {
      found = item;
      break;
    }
  }
  if (found === null) return null;
  const marker = found[1];
  // `class // comment⏎implements A {}` has nothing before the comment.
  let owner: Owner | null;
  if (name !== null) {
    owner = name;
  } else {
    const precedingNode = self.precedingNode;
    owner = precedingNode !== null && superClass !== null && equalsOwner(superClass, precedingNode) ? precedingNode : null;
  }
  if (owner !== null) return Attachment.trailing(owner);
  return Attachment.danglingWithMarker({ kind: OwnerKind.Node, value: node }, marker);
}

/** Flow: `| a⏎// comment⏎| b` in a pattern of a `match`. */
function rulesHandleMatchOrPatternComments(self: Pinned<Rules>, ignoredNode: Ref<Owner | null>): Attachment | null {
  if (self.context.textPosition !== TextPosition.OwnLine) return null;
  if (self.context.isIgnoreComment) ignoredNode.value = self.followingNode;
  const precedingNode = self.precedingNode;
  return precedingNode !== null ? Attachment.trailing(precedingNode) : null;
}

/**
 * Flow: a comment before the `(` of a function type that comes directly after a name or a modifier. After type
 * parameters it's between two nodes like any other comment: `f<T> /* comment * /(): void`
 *
 * - `declare function f /* comment * / (): void` and `{ static /* comment * / (): void }`: the comment leads the
 *   function type, which starts at the `(`. Prettier prints `f/* comment * / (): void`.
 * - `{ m /* comment * / (): void }`: the function type starts at the `m`, so the comment leads the next node in it.
 *   Prettier prints `m(): /* comment * / void`.
 * - `{ get a /* comment * / (): void }`: the comment trails the `a`.
 */
function rulesHandleCommentBeforeParenthesisOfFunctionType(self: Pinned<Rules>, node: AstNodes): Attachment | null {
  const func = surroundingNodesFunctionOf(node);
  if (func === null) return null;
  if (
    func.openParen() !== self.context.comment.nextTokenStart() ||
    !func.typeParams().isEmpty(TypeParam) ||
    functionType(func) === FunctionType.ComponentTypeAnnotation
  )
    return null;
  switch (node.kind) {
    case AstNodesKind.Function:
    case AstNodesKind.TSCallSignatureDeclaration: {
      const base = Attachment.leading({ kind: OwnerKind.Node, value: { kind: AstNodesKind.FormalParameters, value: func } });
      return new Attachment(base.owner, base.placement, base.marker, /* isUnignored */ true, base.ignoresOwner);
    }
    case AstNodesKind.TSMethodSignature: {
      const member = node.value;
      const kind = member.kind();
      if (kind === MemberKind.Getter || kind === MemberKind.Setter) {
        const precedingNode = self.precedingNode;
        return precedingNode !== null ? Attachment.trailing(precedingNode) : null;
      }
      func.thisParam();
      const iterator = func.params().intoIter();
      const thisParam = func.thisParam();
      const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
      const funcIterator: Pinned<Iter<Param>> = func.params().intoIter();
      let first: Param | null = null;
      outer: {
        for (const param of params) {
          first = param;
          break outer;
        }
        for (let next: Param | null = funcIterator.next(Param); next !== null; next = funcIterator.next(Param)) {
          first = next;
          break outer;
        }
      }
      let owner: Owner;
      if (first !== null) {
        owner = { kind: OwnerKind.Node, value: paramAsAstNodes(first) };
      } else {
        const returnType = func.returnType();
        if (returnType === null) return null;
        owner = self.cx.ownerOfType(returnType);
      }
      return Attachment.leading(owner);
    }
    default:
      return null;
  }
}

/**
 * Flow: `declare function f(a: A): boolean %checks(a) /* comment * /;`. The comment trails the `DeclaredPredicate`,
 * which is part of the return type in the tree.
 */
function rulesHandleCommentAfterDeclaredPredicate(self: Pinned<Rules>, node: AstNodes): Attachment | null {
  if (node.kind !== AstNodesKind.Function) return null;
  const func = node.value;
  const returnType = func.returnType();
  if (returnType === null) return null;
  if (
    asDeclaredPredicate(returnType) !== null &&
    self.precedingNode !== null &&
    equalsOwner(self.precedingNode, self.cx.ownerOfType(returnType)) &&
    self.followingNode === null
  ) {
    const base = Attachment.dangling({ kind: OwnerKind.Node, value: node });
    return new Attachment(base.owner, base.placement, base.marker, /* isUnignored */ true, base.ignoresOwner);
  }
  return null;
}

function rulesHandleFunctionComments(self: Pinned<Rules>, node: AstNodes): Attachment | null {
  // The other rules don't apply to Flow's function types.
  if (self.cx.file.isFlow) {
    const func = surroundingNodesFunctionOf(node);
    if (func !== null && functionType(func) !== null) {
      const handleCommentAfterDeclaredPredicate2 =
        rulesHandleCommentBeforeParenthesisOfFunctionType(self, node) ?? rulesHandleCommentAfterDeclaredPredicate(self, node);
      return (
        handleCommentAfterDeclaredPredicate2 ??
        (self.context.textPosition === TextPosition.OwnLine || self.context.textPosition === TextPosition.EndOfLine
          ? rulesHandleLastFunctionParameterComments(self, node)
          : null)
      );
    }
  }
  switch (self.context.textPosition) {
    case TextPosition.OwnLine:
      return rulesHandleLastFunctionParameterComments(self, node) ?? rulesHandleMethodNameComments(self, node);
    case TextPosition.EndOfLine:
      return (
        rulesHandleLastFunctionParameterComments(self, node) ??
        rulesHandleArrowExpressionComments(self, node) ??
        rulesHandleParenthesizedExpressionTrailingComment(self, node)
      );
    default: {
      const handleCommentAfterArrowParams2 = rulesHandleMethodNameComments(self, node) ?? rulesHandleCommentAfterArrowParams(self, node);
      return (
        handleCommentAfterArrowParams2 ??
        rulesHandleFunctionNameComments(self, node) ??
        rulesHandleTsFunctionTrailingComments(self, node) ??
        rulesHandleParenthesizedExpressionTrailingComment(self, node)
      );
    }
  }
}

/** `function f(a /* comment * /) {}` */
function rulesHandleLastFunctionParameterComments(self: Pinned<Rules>, node: AstNodes): Attachment | null {
  // `type A = (a: B) // comment⏎ => C`. In `declare component` the comment has to be before the `)`. A hook type
  // has no rule.
  if (self.cx.file.isFlow) {
    const func = surroundingNodesFunctionOf(node);
    const functionType2 = func !== null ? functionType(func) : null;
    if (functionType2 !== null) {
      const owner = self.precedingNode;
      if (!(owner !== null && (isParameter(owner) || (owner.kind === OwnerKind.Node && owner.value.kind === AstNodesKind.TSThisParameter))))
        return null;
      let holds: boolean;
      switch (functionType2) {
        case FunctionType.ComponentTypeAnnotation: {
          if (node.kind === AstNodesKind.Function) {
            holds = rulesNextTokenStartsWith(self, ch(")"));
            break;
          }
          const owner = self.followingNode;
          holds = !(
            owner !== null &&
            (isParameter(owner) || (owner.kind === OwnerKind.Node && owner.value.kind === AstNodesKind.TSThisParameter))
          );
          break;
        }
        case FunctionType.FunctionTypeAnnotation: {
          const owner = self.followingNode;
          holds = !(
            owner !== null &&
            (isParameter(owner) || (owner.kind === OwnerKind.Node && owner.value.kind === AstNodesKind.TSThisParameter))
          );
          break;
        }
        default:
          holds = false;
          break;
      }
      return holds ? Attachment.trailing(owner) : null;
    }
  }
  const precedingNode = self.precedingNode;
  if (precedingNode !== null) {
    if (
      isParameter(precedingNode) ||
      holdsFor(precedingNode, owner => owner.kind === OwnerKind.Node && owner.value.kind === AstNodesKind.TSThisParameter)
    ) {
      let realFunctionLike = rulesIsRealFunctionLike(self, node);
      if (!realFunctionLike) {
        done2: {
          if (node.kind === AstNodesKind.MethodDefinition) {
            const member = node.value;
            const func = member.func();
            if (func !== null && !func.hasBody()) {
              realFunctionLike = true;
              break done2;
            }
          }
          realFunctionLike = false;
        }
      }
      if (realFunctionLike && rulesNextTokenStartsWith(self, ch(")"))) return Attachment.trailing(precedingNode);
    }
  }
  // `function f() // comment` with the `{` on the next line.
  const it = self.followingNode;
  if (!(it !== null && it.kind === OwnerKind.Node && it.value.kind === AstNodesKind.FunctionBody)) return null;
  const goesIntoBody = !self.context.comment.isBlock() && rulesIsFunctionLike(self, node) && rulesIsDirectlyBefore(self, it);
  return goesIntoBody ? rulesAddBlockStatementFirstComment(self, it) : null;
}

function rulesHandleMethodNameComments(self: Pinned<Rules>, node: AstNodes): Attachment | null {
  const textPosition = self.context.textPosition;
  if (textPosition === TextPosition.EndOfLine) return null;
  // `obj = { fn /* comment */() {} }`. Babel doesn't need this.
  const precedingNode = self.precedingNode;
  if (precedingNode !== null) {
    let holds: boolean;
    if (node.kind === AstNodesKind.ObjectProperty) {
      // Not in `{ key: (/* comment */ (value)) }`.
      holds = !self.cx.options.hasBabelTree && isObjectMethod(node);
    } else if (node.kind === AstNodesKind.MethodDefinition) {
      const member = node.value;
      // `TSAbstractMethodDefinition`
      holds = (member.flags() & FLAGS_ABSTRACT) !== 0;
    } else {
      holds = false;
    }
    if (holds && rulesIsIdentifier(self, precedingNode)) {
      const key = rulesKeyOf(self, node);
      if (key !== null && equalsOwner(key, precedingNode) && rulesNextTokenStartsWith(self, ch("(")))
        return Attachment.trailing(precedingNode);
    }
  }
  if (!rulesIsPropertyLike(self, node)) return null;
  if (self.followingNode === null && (textPosition as TextPosition) === TextPosition.Remaining) {
    if (rulesNextTokenStartsWith(self, ch("("))) {
      const precedingNode = self.precedingNode;
      return precedingNode !== null ? Attachment.trailing(precedingNode) : null;
    }
    return Attachment.trailing({ kind: OwnerKind.Node, value: node });
  }
  const it = self.precedingNode;
  const owner: Owner | null = it !== null ? (it.kind === OwnerKind.Node && it.value.kind === AstNodesKind.Decorator ? it : null) : null;
  if (owner === null) return null;
  const decorator = owner as Owner;
  // `@a⏎/* comment */ @b() c;` stays as it is for oxfmt: the comment leads `@b()`.
  const holds =
    flavorIsOxfmt(self.cx.options.flavor) &&
    !self.context.comment.hasNewlineAfter() &&
    self.followingNode !== null &&
    self.followingNode.kind === OwnerKind.Node &&
    self.followingNode.value.kind === AstNodesKind.Decorator;
  if (holds) return null;
  return self.context.comment.isLine() || (textPosition as TextPosition) === TextPosition.OwnLine ? Attachment.trailing(decorator) : null;
}

/** `(a) /* comment * / => b` */
function rulesHandleCommentAfterArrowParams(self: Pinned<Rules>, node: AstNodes): Attachment | null {
  if (node.kind !== AstNodesKind.ArrowFunctionExpression) return null;
  const func = node.value;
  const arrowSpan = func.arrowSpan();
  if (arrowSpan === null) return null;
  return arrowSpan.start === self.context.comment.nextTokenStart()
    ? Attachment.danglingWithMarker({ kind: OwnerKind.Node, value: node }, Marker.CommentBeforeArrow)
    : null;
}

/** `function f /* comment * /() {}` */
function rulesHandleFunctionNameComments(self: Pinned<Rules>, node: AstNodes): Attachment | null {
  const precedingNode = self.precedingNode;
  if (precedingNode === null) return null;
  return rulesNextTokenStartsWith(self, ch("(")) && rulesIsFunctionLike(self, node) ? Attachment.trailing(precedingNode) : null;
}

/** `declare function f() /* comment * /;` */
function rulesHandleTsFunctionTrailingComments(self: Pinned<Rules>, node: AstNodes): Attachment | null {
  if (self.followingNode !== null) return null;
  let func: Func;
  switch (node.kind) {
    case AstNodesKind.TSMethodSignature: {
      const member = node.value;
      const memberFunc = member.func();
      if (memberFunc === null) return null;
      func = memberFunc;
      break;
    }
    case AstNodesKind.MethodDefinition: {
      const member = node.value;
      const memberFunc = member.func();
      if (!(memberFunc !== null && !memberFunc.hasBody())) return null;
      func = memberFunc;
      break;
    }
    case AstNodesKind.Function: {
      const nodeFunc = node.value;
      if (!nodeFunc.hasBody() && nodeFunc.owner().kind === NodeKind.Stmt) {
        func = nodeFunc;
        break;
      }
      return null;
    }
    default:
      return null;
  }
  // The `returnType` of a `TSAbstractMethodDefinition` is on its `value`, so Prettier doesn't see it here.
  const returnType = func.returnType();
  const typeNode = returnType !== null ? (node.kind !== AstNodesKind.MethodDefinition ? returnType : null) : null;
  const returnType2: Owner | null =
    typeNode !== null ? { kind: OwnerKind.Node, value: { kind: AstNodesKind.TSTypeAnnotation, value: typeNode } } : null;
  const isAfterHead =
    (self.precedingNode === null ||
      !(self.precedingNode === null || returnType2 === null
        ? self.precedingNode === null && returnType2 === null
        : equalsOwner(self.precedingNode, returnType2))) &&
    rulesNextTokenStartsWith(self, ch(";"));
  return isAfterHead ? Attachment.trailing({ kind: OwnerKind.Node, value: node }) : null;
}

/** `(a) => // comment` with the body on the next line. */
function rulesHandleArrowExpressionComments(self: Pinned<Rules>, node: AstNodes): Attachment | null {
  if (node.kind !== AstNodesKind.ArrowFunctionExpression) return null;
  const func = node.value;
  const followingNode = self.followingNode;
  if (!(followingNode !== null && self.precedingNode !== null)) return null;
  const start = self.context.comment.span().start;
  const arrowSpan = func.arrowSpan();
  if (arrowSpan === null) return null;
  return start >= arrowSpan.end ? rulesAddBlockOrNotComment(self, followingNode) : null;
}

/** `f( // comment` with the first argument on the next line. */
export function rulesHandleCallExpressionComments(self: Pinned<Rules>, e: Expr): Attachment | null {
  const call = e.asCallLike();
  if (call === null) return null;
  const first = call.args().first(Expr);
  if (first === null) return null;
  const isAfterParen =
    self.precedingNode !== null &&
    equalsOwner(self.precedingNode, self.cx.ownerOfExpr(call.callee())) &&
    rulesPrevTokenEndsWith(self, ch("("));
  return isAfterParen ? Attachment.leading(self.cx.ownerOfExpr(first)) : null;
}

/** `!(a && // comment 1` / `b // comment 2` / `)`: comment 2 belongs to `b`, not to `a && b`. */
function rulesHandleLastBinaryOperatorOperand(self: Pinned<Rules>, unary: Expr): Attachment | null {
  const precedingNode = self.precedingNode;
  if (precedingNode === null) return null;
  if (!(
    precedingNode.kind === OwnerKind.Node &&
    (precedingNode.value.kind === AstNodesKind.LogicalExpression || precedingNode.value.kind === AstNodesKind.BinaryExpression)
  ))
    return null;
  const kind = precedingNode.value.value.kind();
  const unaryKind = unary.kind();
  if (!(kind.kind === ExprKindTag.Binary && unaryKind.kind === ExprKindTag.Unary)) return null;
  const right = kind.right;
  const operand = unaryKind.operand;
  if (self.followingNode !== null || self.context.comment.isMultilineBlock()) return null;
  const right2 = self.cx.ownerOfExpr(right);
  const rightStart = self.cx.startOf(right2);
  const argumentStart = self.cx.startOf(self.cx.ownerOfExpr(operand));
  const isOnLineOfRight =
    sourceTextHasNewlineInRange(self.cx.source, Span.new(argumentStart, rightStart)) &&
    holdsFor(self.context.comment.span().start, to => !sourceTextHasNewlineInRange(self.cx.source, Span.new(rightStart, to)));
  return isOnLineOfRight ? Attachment.trailing(right2) : null;
}

/** A multi-line block comment between the expression and `as` or `satisfies`. */
function rulesHandleBinaryCastExpressionComment(self: Pinned<Rules>, e: Expr): Attachment | null {
  const kind = e.kind();
  if (!(kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.Satisfies || kind.kind === ExprKindTag.AsConst)) return null;
  const expr =
    kind.kind === ExprKindTag.As
      ? kind.expr
      : kind.kind === ExprKindTag.Satisfies
        ? kind.expr
        : kind.kind === ExprKindTag.AsConst
          ? kind.value
          : unreachable();
  if (
    !(self.precedingNode !== null && equalsOwner(self.precedingNode, self.cx.ownerOfExpr(expr))) ||
    !self.context.comment.isMultilineBlock()
  )
    return null;
  const followingNode = self.followingNode;
  if (followingNode !== null) return Attachment.leading(followingNode);
  const enclosingNode = self.enclosingNode;
  if (enclosingNode === null) return null;
  return Attachment.trailing(enclosingNode);
}

function rulesShouldAttachToUnionTypeFirstElement(self: Pinned<Rules>, owner: Owner): boolean {
  const between = Span.after(self.context.comment.span(), self.cx.startOf(owner));
  return (
    isUnion(owner) &&
    rulesIsSingleLineBlockComment(self) &&
    !self.context.isIgnoreComment &&
    rulesIsDirectlyBefore(self, owner) &&
    !sourceTextHasNewlineInRange(self.cx.source, between)
  );
}

function rulesAddLeadingCommentToPossibleUnionType(self: Pinned<Rules>, owner: Owner): Attachment | null {
  if (rulesShouldAttachToUnionTypeFirstElement(self, owner)) {
    const types =
      owner.kind === OwnerKind.Node &&
      (owner.value.kind === AstNodesKind.TSUnionType || owner.value.kind === AstNodesKind.TSIntersectionType)
        ? unionMembers(owner.value.value)
        : null;
    const ownerTypes =
      owner.kind === OwnerKind.Node &&
      (owner.value.kind === AstNodesKind.TSUnionType || owner.value.kind === AstNodesKind.TSIntersectionType)
        ? unionMembers(owner.value.value)
        : null;
    const lists: Lasting<List<TypeNode>[]> = ownerTypes !== null ? [ownerTypes] : [];
    let found: Owner | null = null;
    outer: for (const part of lists) {
      for (const typeNode of part.each(TypeNode)) {
        found = self.cx.ownerOfType(typeNode);
        break outer;
      }
    }
    return found !== null ? Attachment.leading(found) : null;
  }
  return Attachment.leading(owner);
}

/** `a = // comment` with the right side on the next line. */
function rulesHandleAssignmentLikeComments(self: Pinned<Rules>, node: AstNodes): Attachment | null {
  const followingNode = self.followingNode;
  if (followingNode === null) return null;
  const isComplex =
    followingNode.kind === OwnerKind.Node &&
    (followingNode.value.kind === AstNodesKind.ObjectExpression ||
      followingNode.value.kind === AstNodesKind.ArrayExpression ||
      followingNode.value.kind === AstNodesKind.TemplateLiteral ||
      followingNode.value.kind === AstNodesKind.TaggedTemplateExpression ||
      followingNode.value.kind === AstNodesKind.TSTypeLiteral);
  if (self.context.textPosition === TextPosition.EndOfLine && (isComplex || self.context.comment.isBlock()))
    return rulesAddLeadingCommentToPossibleUnionType(self, followingNode);
  if (rulesIsAfterOperatorOfTypeAlias(self, node)) return rulesAddLeadingCommentToPossibleUnionType(self, followingNode);
  return null;
}

/**
 * `type A = /* comment * / B`, `type A = (/* comment * / B)`. Prettier looks for the first `=` after the name, so
 * the `=` of a default counts: `type A<T = B> /* comment * / = C`.
 */
function rulesIsAfterOperatorOfTypeAlias(self: Pinned<Rules>, node: AstNodes): boolean {
  if (node.kind !== AstNodesKind.TSTypeAliasDeclaration) return false;
  const statement = node.value;
  const kind = statement.kind();
  if (kind.kind !== StmtKindTag.TypeAlias) return false;
  const alias = kind.value;
  const typeParams = alias.typeParams();
  const found = typeParams.some(TypeParam, typeParam => typeParam.default() !== null);
  const angleBrackets = typeParams.angleBracketsSpan2();
  const leftSideEnd = angleBrackets !== null && !found ? angleBrackets.end : alias.getName().span().end;
  return self.context.comment.prevTokenEnd() > leftSideEnd;
}

/** `a = (b /* comment * /);` */
function rulesHandleParenthesizedExpressionTrailingComment(self: Pinned<Rules>, node: AstNodes): Attachment | null {
  if (self.followingNode !== null) return null;
  const precedingNode = self.precedingNode;
  if (precedingNode === null) return null;
  const enclosingNode: Owner = { kind: OwnerKind.Node, value: node };
  if (node.kind === AstNodesKind.ExpressionStatement) return Attachment.trailing(enclosingNode);
  const right = rulesRightOfAssignment(self, node);
  const isRight = right !== null && equalsOwner(right, precedingNode);
  const isBody = node.kind === AstNodesKind.ArrowFunctionExpression && equalsOwner(rulesBodyOfArrow(self, node.value), precedingNode);
  let isWholeRightSide: boolean = isRight || isBody;
  if (!isWholeRightSide) {
    if (node.kind === AstNodesKind.VariableDeclarator) {
      const declaration = node.value;
      const init = declaration.init();
      const owner = init !== null ? self.cx.ownerOfExpr(init) : null;
      isWholeRightSide = owner !== null && equalsOwner(owner, precedingNode);
    } else if (node.kind === AstNodesKind.ReturnStatement) {
      isWholeRightSide = true;
    } else {
      isWholeRightSide = false;
    }
  }
  if (!isWholeRightSide) return null;
  if (precedingNode.kind === OwnerKind.Node && precedingNode.value.kind === AstNodesKind.SequenceExpression) {
    const kind = precedingNode.value.value.kind();
    if (kind.kind === ExprKindTag.Binary) {
      const right = kind.right;
      return Attachment.trailing(self.cx.ownerOfExpr(right));
    }
    return null;
  }
  if (precedingNode.kind === OwnerKind.Node && precedingNode.value.kind === AstNodesKind.AssignmentExpression) {
    const assignment = precedingNode.value;
    const right = rulesRightOfAssignment(self, assignment);
    return right !== null ? Attachment.trailing(right) : null;
  }
  return null;
}

/** `(A | B // comment` / `)[]` */
function rulesHandleLastUnionElementInExpression(self: Pinned<Rules>): Attachment | null {
  const union = self.precedingNode;
  if (!(union !== null && isUnion(union))) return null;
  const types =
    union.kind === OwnerKind.Node && (union.value.kind === AstNodesKind.TSUnionType || union.value.kind === AstNodesKind.TSIntersectionType)
      ? unionMembers(union.value.value)
      : null;
  const unionTypes =
    union.kind === OwnerKind.Node && (union.value.kind === AstNodesKind.TSUnionType || union.value.kind === AstNodesKind.TSIntersectionType)
      ? unionMembers(union.value.value)
      : null;
  const lists: Lasting<List<TypeNode>[]> = unionTypes !== null ? [unionTypes] : [];
  const vec: Pinned<Vec<Owner>> = new Vec<Owner>();
  for (const part of lists) {
    for (const typeNode of part.each(TypeNode)) vec.push(self.cx.ownerOfType(typeNode));
  }
  const owners = vec.all();
  let found: Owner | null = null;
  for (let i = owners.length - 1; i >= 0; i--) {
    found = owners[i];
    break;
  }
  return found !== null ? Attachment.trailing(found) : null;
}

/**
 * `import("a", { with: { b: "c" } /* comment * / }).D`. In ESTree the comment is in the outer object, which isn't a
 * node here, so `D` doesn't follow it.
 */
function rulesHandleCommentAfterAttributesOfImportType(self: Pinned<Rules>, ty: TypeNode): Attachment | null {
  const importAttributes = ty.importAttributes();
  if (importAttributes === null) return null;
  const attributes = self.cx.ownerOfExpr(importAttributes.object);
  const isInOuterObject = rulesNextTokenStartsWith(self, ch("}")) || rulesNextTokenStartsWith(self, ch(","));
  return self.precedingNode !== null && equalsOwner(self.precedingNode, attributes) && isInOuterObject
    ? Attachment.trailing(attributes)
    : null;
}

/** `handleIgnoreComments` and `handleTSMappedTypeComments`. */
function rulesHandleMappedTypeComments(self: Pinned<Rules>, ty: TypeNode, ignoredNode: Ref<Owner | null>): Attachment | null {
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Mapped) return null;
  const mapped = kind.value;
  const { comment, textPosition } = self.context;
  const enclosingNode: Owner = { kind: OwnerKind.Node, value: { kind: AstNodesKind.TSMappedType, value: ty } };
  const keyStart = mapped.param().getName().span().start;
  if (
    textPosition !== TextPosition.EndOfLine &&
    self.context.isIgnoreComment &&
    self.followingNode !== null &&
    equalsOwner(self.followingNode, { kind: OwnerKind.Name, value: keyStart })
  ) {
    ignoredNode.value = enclosingNode;
    return Attachment.danglingWithMarker(enclosingNode, Marker.InIgnoredNode);
  }
  // `{ /* comment */ [K in T]: V }`. Prettier requires something between the comment and the `[`:
  // `{ /* comment */[K in T]: V }` is `{ [/* comment */ K in T]: V }`. oxfmt doesn't.
  const touchesBracket =
    comment.span().end === comment.nextTokenStart() && rulesNextTokenStartsWith(self, ch("[")) && !flavorIsOxfmt(self.cx.options.flavor);
  return comment.nextTokenStart() < keyStart && !touchesBracket ? Attachment.dangling(enclosingNode) : null;
}

/** `{ a: // comment ⏎ | B | C }` in a type. */
function rulesHandlePropertySignatureComments(self: Pinned<Rules>): Attachment | null {
  const it = self.followingNode;
  if (!(
    it !== null &&
    it.kind === OwnerKind.Node &&
    (it.value.kind === AstNodesKind.TSUnionType || it.value.kind === AstNodesKind.TSIntersectionType)
  ))
    return null;
  return self.context.textPosition === TextPosition.EndOfLine ? Attachment.leading(it) : null;
}

/**
 * `const { a } // comment⏎: T = b`. In ESTree the type annotation is a child of the pattern, so the pattern is the
 * enclosing node, and the preceding node is its last property or element. The type annotation of `...[a]: T` is a
 * child of the `RestElement`.
 */
function rulesHandleCommentsInDestructuringPattern(self: Pinned<Rules>): Attachment | null {
  const precedingNode = self.precedingNode;
  if (precedingNode === null) return null;
  const followingNode = self.followingNode;
  if (followingNode === null) return null;
  if (!(
    precedingNode.kind === OwnerKind.Node &&
    (precedingNode.value.kind === AstNodesKind.ObjectPattern || precedingNode.value.kind === AstNodesKind.ArrayPattern) &&
    followingNode.kind === OwnerKind.Node &&
    followingNode.value.kind === AstNodesKind.TSTypeAnnotation
  ))
    return null;
  const pattern = precedingNode.value.value;
  if (self.context.textPosition === TextPosition.Remaining) return null;
  const parent = pattern.parent();
  if (parent.kind === NodeKind.Param && parent.value.isRest()) return null;
  // The rule is for a `TSTypeAnnotation`. Flow has a `TypeAnnotation`, so a comment on its own line leads it.
  if (self.cx.file.isFlow && (self.context.textPosition as TextPosition) === TextPosition.OwnLine) {
    const followingNode = self.followingNode;
    return followingNode !== null ? Attachment.leading(followingNode) : null;
  }
  const kind = pattern.kind();
  let lastChild: AstNodes | null;
  if (kind.kind === PatKindTag.Object) {
    const properties = kind.value;
    const patProp = properties.last(PatProp);
    lastChild = patProp !== null ? { kind: AstNodesKind.BindingProperty, value: patProp } : null;
  } else if (kind.kind === PatKindTag.Array) {
    const elements = kind.value;
    const iterator: Pinned<Iter<PatElem>> = elements.iter();
    let last: PatElem | null = null;
    for (let next: PatElem | null = iterator.nextBack(PatElem); next !== null; next = iterator.nextBack(PatElem)) {
      if (next.pat() !== null) {
        last = next;
        break;
      }
    }
    if (last !== null) {
      const expr = last.default();
      const isRest = last.isRest();
      if (expr !== null) {
        lastChild = { kind: AstNodesKind.AssignmentPattern, value: { kind: NodeKind.PatElem, value: last } };
      } else if (expr === null && isRest) {
        lastChild = { kind: AstNodesKind.BindingRestElement, value: { kind: NodeKind.PatElem, value: last } };
      } else {
        const patPat = last.pat();
        lastChild = patPat !== null ? patAsAstNodes(patPat) : null;
      }
    } else {
      lastChild = null;
    }
  } else {
    lastChild = null;
  }
  if (lastChild !== null) return Attachment.trailing({ kind: OwnerKind.Node, value: lastChild });
  const precedingNode2 = self.precedingNode;
  if (precedingNode2 === null) return null;
  return Attachment.dangling(precedingNode2);
}

/** Also the second half of `handleUnionTypeComments`, for a `prettier-ignore` comment before a union type. */
function rulesHandleUnionTypeLeadingComments(self: Pinned<Rules>, ignoredNode: Ref<Owner | null>): Attachment | null {
  const union = self.followingNode;
  if (!(union !== null && isUnion(union))) return null;
  const textPosition = self.context.textPosition;
  if (textPosition === TextPosition.OwnLine && self.context.isIgnoreComment) {
    const types =
      union.kind === OwnerKind.Node &&
      (union.value.kind === AstNodesKind.TSUnionType || union.value.kind === AstNodesKind.TSIntersectionType)
        ? unionMembers(union.value.value)
        : null;
    const unionTypes =
      union.kind === OwnerKind.Node &&
      (union.value.kind === AstNodesKind.TSUnionType || union.value.kind === AstNodesKind.TSIntersectionType)
        ? unionMembers(union.value.value)
        : null;
    const lists: Lasting<List<TypeNode>[]> = unionTypes !== null ? [unionTypes] : [];
    let found: Owner | null = null;
    outer: for (const part of lists) {
      for (const typeNode of part.each(TypeNode)) {
        found = self.cx.ownerOfType(typeNode);
        break outer;
      }
    }
    ignoredNode.value = found;
  }
  if (textPosition !== TextPosition.EndOfLine && rulesShouldAttachToUnionTypeFirstElement(self, union)) {
    const types =
      union.kind === OwnerKind.Node &&
      (union.value.kind === AstNodesKind.TSUnionType || union.value.kind === AstNodesKind.TSIntersectionType)
        ? unionMembers(union.value.value)
        : null;
    const unionTypes =
      union.kind === OwnerKind.Node &&
      (union.value.kind === AstNodesKind.TSUnionType || union.value.kind === AstNodesKind.TSIntersectionType)
        ? unionMembers(union.value.value)
        : null;
    const lists: Lasting<List<TypeNode>[]> = unionTypes !== null ? [unionTypes] : [];
    let found: Owner | null = null;
    outer: for (const part of lists) {
      for (const typeNode of part.each(TypeNode)) {
        found = self.cx.ownerOfType(typeNode);
        break outer;
      }
    }
    return found !== null ? Attachment.leading(found) : null;
  }
  return null;
}
