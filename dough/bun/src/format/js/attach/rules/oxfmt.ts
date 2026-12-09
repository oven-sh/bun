"use on demand";
"use among threads";
import { cut } from "../../../../../rust/bytes.ts";
import { Ref, holdsFor } from "../../../../../rust/core.ts";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { ThrownBool } from "../../../../common/records.ts";
import {
  type AstNodes,
  AstNodesKind,
  ExpressionStatementKind,
  astNodesAsExpression,
  astNodesParent,
  astNodesRaw,
  astNodesSpan,
  equalsAstNodes,
  funcAsAstNodes,
  patAsAstNodes,
  stmtAsAstNodes,
  typeNodeAsAstNodes,
} from "../../ast-nodes.ts";
import { Attachment, type CommentContext, Marker, type Owner, OwnerKind, TextPosition, equalsOwner } from "../index.ts";
import {
  isBlock,
  isParameter,
  isUnion,
  rulesBodyOfArrow,
  rulesHandleCallExpressionComments,
  rulesIsBeforeSemicolonOf,
  rulesIsDirectlyBefore,
  rulesNextTokenStartsWith,
  rulesPrevTokenEndsWith,
  rulesRightOfAssignment,
  statementAfter,
} from "../rules.ts";
import {
  type AttachContext,
  CommentsBetweenTokens,
  ToHasFollowingNodeOfAttachContext,
  ToIsLinkOfMemberChainOfAttachContext,
  answerForAncestorsFind,
  surroundingNodesFunctionOf,
  unionMembers,
} from "../surrounding-nodes.ts";
import { commentLooksLikeTypeCast } from "../../comments.ts";
import { exprArrowFunction } from "../../fields.ts";
import { isInHeadOfFor } from "../../format.ts";
import { commentsStayAfterCalleeForOxfmt } from "../../utils/call-expression.ts";
import { isJsxConditionalChain } from "../../utils/conditional.ts";
import { ExpressionLeftSide } from "../../utils/expression.ts";
import { binOpAsStr } from "../../utils/operators.ts";
import { flavorIsOxfmt } from "../../../options.ts";
import { type CommentsComment, comment as astCommentsComment } from "../../../../lint/ast/comments.ts";
import { FnBodyKind, type Member, Modifier, type Param, type Prop, TypeParam } from "../../../../lint/ast/decl.ts";
import { Expr, ExprKindTag, assignOpText } from "../../../../lint/ast/expr.ts";
import type { Iter, List } from "../../../../lint/ast/index.ts";
import { nodeAsStmt, nodeParent, nodeSpan } from "../../../../lint/ast/node.ts";
import { PatElem, PatKindTag } from "../../../../lint/ast/pat.ts";
import { type Case, Stmt, StmtKindTag, StmtTag, VarDecl } from "../../../../lint/ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../../../lint/ast/ty.ts";
import { type Node, NodeKind, nodeForEachChildNear } from "../../../../lint/ast/walk.ts";
import { Span } from "../../../../lint/span.ts";
import { Successors } from "../../../../model/core/iter/sources/successors.ts";
import { BinOp, ExprTag, FnKind, PropKind } from "../../../../sema/hir.ts";

/**
 * One step of `Rules.hasFollowingNode`. Returns `node`'s parent if whatever follows the parent also follows
 * `node`, or else the answer.
 */
function parentWithSameFollowingNode(node: Node): Node | ThrownBool {
  const parent = nodeParent(node);
  let isInList: boolean;
  switch (parent.kind) {
    case NodeKind.Expr: {
      const parent2 = parent.value;
      if (parent2.kind().kind === ExprKindTag.Dot) return new ThrownBool(true);
      if (node.kind === NodeKind.Expr) {
        const parent2 = parent.value;
        const child = node.value;
        const kind = parent2.kind();
        if (kind.kind === ExprKindTag.Jsx) {
          const jsx = kind.value;
          // Not the name in the closing tag.
          const children = jsx.children().last(Expr);
          return new ThrownBool(!(children !== null && children.eq2(child)));
        }
      }
      const parent3 = parent.value;
      switch (parent3.kind().kind) {
        case ExprKindTag.Call:
        case ExprKindTag.New:
        case ExprKindTag.TaggedTemplate:
        case ExprKindTag.Instantiation:
        case ExprKindTag.Array:
        case ExprKindTag.Object:
        case ExprKindTag.Template:
        case ExprKindTag.Jsx:
          isInList = true;
          break;
        default:
          isInList = false;
      }
      break;
    }
    case NodeKind.Func:
      if (node.kind === NodeKind.Type) {
        const func = parent.value;
        if (func.hasBody()) return new ThrownBool(true);
      }
      if (node.kind === NodeKind.Param) {
        const func = parent.value;
        const this_ = node.value;
        if (func.thisParam()?.eq(this_) === true) return new ThrownBool(false);
      }
      if (node.kind === NodeKind.Type || node.kind === NodeKind.Expr || node.kind === NodeKind.Func) {
        isInList = false;
        break;
      }
      isInList = true;
      break;
    case NodeKind.Type: {
      const parent2 = parent.value;
      switch (parent2.kind().kind) {
        case TypeKindTag.Union:
        case TypeKindTag.Intersection:
        case TypeKindTag.Template:
        case TypeKindTag.Tuple:
        case TypeKindTag.Object:
        case TypeKindTag.Ref:
        case TypeKindTag.Heritage:
        case TypeKindTag.Typeof:
        case TypeKindTag.Import:
          isInList = true;
          break;
        default:
          isInList = false;
      }
      break;
    }
    case NodeKind.Stmt:
      if (node.kind === NodeKind.VarDecl) {
        const parent2 = parent.value;
        isInList = parent2.tag() === StmtTag.Var;
        break;
      }
      if (node.kind === NodeKind.Type || node.kind === NodeKind.Expr || node.kind === NodeKind.Func) {
        isInList = false;
        break;
      }
      isInList = true;
      break;
    case NodeKind.Class:
    case NodeKind.Case:
    case NodeKind.File:
      isInList = true;
      break;
    default:
      isInList = false;
  }
  const isInList2 = isInList;
  let isFollowed: boolean = false;
  // For a long list this only visits the last element.
  nodeForEachChildNear(parent, 0xffffffff, child => {
    const more = nodeSpan(child).start >= nodeSpan(node).end && (!isInList2 || child.kind === node.kind);
    isFollowed ||= more;
  });
  let inheritsFollowingNodeOfParent = !isInList2;
  if (inheritsFollowingNodeOfParent) {
    switch (parent.kind) {
      case NodeKind.Stmt:
        if (node.kind === NodeKind.Func) inheritsFollowingNodeOfParent = true;
        else inheritsFollowingNodeOfParent = false;
        break;
      case NodeKind.File:
      case NodeKind.Pat:
      case NodeKind.PatProp:
      case NodeKind.PatElem:
        inheritsFollowingNodeOfParent = false;
        break;
      default:
        inheritsFollowingNodeOfParent = true;
    }
  }
  if (isFollowed || !inheritsFollowingNodeOfParent) return new ThrownBool(isFollowed);
  return parent;
}

export class Rules implements Value {
  constructor(
    public cx: Pinned<AttachContext>,
    readonly context: Pinned<CommentContext>,
    readonly enclosingNode: Owner | null,
    readonly precedingNode: Owner | null,
    readonly followingNode: Owner | null,
  ) {}

  /** The rules that don't depend on the kind of the enclosing node, `node`. */
  handleCommentForOxfmt(this: Pinned<Rules>, node: AstNodes | null, ignoredNode: Ref<Owner | null>): Attachment | null {
    const handleClosureTypeCastCommentsForOxfmt = this.handleClosureTypeCastCommentsForOxfmt();
    const handleCommentInArrayPatternOfHolesForOxfmt =
      handleClosureTypeCastCommentsForOxfmt ??
      this.handleCommentBeforeTypeAnnotationOfMemberForOxfmt() ??
      this.handleCommentInArrayPatternOfHolesForOxfmt(ignoredNode);
    const handleCommentInParenthesesOfSuperClassForOxfmt =
      handleCommentInArrayPatternOfHolesForOxfmt ??
      this.handleCommentBeforeBodyForOxfmt() ??
      this.handleCommentInParenthesesOfSuperClassForOxfmt();
    const handleCommentAfterEmptyStatementForOxfmt =
      handleCommentInParenthesesOfSuperClassForOxfmt ??
      this.handleCommentBeforeImplementsForOxfmt() ??
      this.handleCommentAfterEmptyStatementForOxfmt();
    let attachment: Attachment | null;
    if (handleCommentAfterEmptyStatementForOxfmt !== null) {
      attachment = handleCommentAfterEmptyStatementForOxfmt;
    } else {
      const f = (): Attachment | null => {
        if (node === null) return null;
        return this.handleStatementCommentsForOxfmt(node);
      };
      attachment = f();
    }
    let attachment2: Attachment | null;
    if (attachment !== null) {
      attachment2 = attachment;
    } else {
      const f = (): Attachment | null => {
        if (node === null) return null;
        return this.handleCommentAroundAssignmentOperatorForOxfmt(node, ignoredNode);
      };
      attachment2 = f();
    }
    const handleCommentInDroppedParenthesesForOxfmt =
      attachment2 ?? this.handleCommentAfterAlternateForOxfmt(ignoredNode) ?? this.handleCommentInDroppedParenthesesForOxfmt();
    const handleCommentBeforeSemicolonOfReturnForOxfmt =
      handleCommentInDroppedParenthesesForOxfmt ??
      this.handleCommentBeforeTypeAnnotationOfVariableForOxfmt() ??
      this.handleCommentBeforeSemicolonOfReturnForOxfmt();
    const handleCommentBeforeParenthesisOfParametersForOxfmt =
      handleCommentBeforeSemicolonOfReturnForOxfmt ??
      this.handleCommentAfterParenthesisOfParametersForOxfmt() ??
      this.handleCommentBeforeParenthesisOfParametersForOxfmt();
    const handleCommentBeforeParenthesisOfSignatureForOxfmt =
      handleCommentBeforeParenthesisOfParametersForOxfmt ??
      this.handleIgnoreCommentBeforeTypeParametersForOxfmt(ignoredNode) ??
      this.handleCommentBeforeParenthesisOfSignatureForOxfmt();
    const handleCommentAfterLastParameterForOxfmt =
      handleCommentBeforeParenthesisOfSignatureForOxfmt ??
      this.handleCommentBeforeTypeAnnotationInIndexSignatureForOxfmt() ??
      this.handleCommentAfterLastParameterForOxfmt();
    const handleCommentBeforeSemicolonOfClassMemberForOxfmt =
      handleCommentAfterLastParameterForOxfmt ??
      this.handleCommentBeforeTypeAnnotationOfPatternForOxfmt() ??
      this.handleCommentBeforeSemicolonOfClassMemberForOxfmt();
    const handleCommentAfterModifierForOxfmt =
      handleCommentBeforeSemicolonOfClassMemberForOxfmt ??
      this.handleCommentAfterKeywordOfDecoratedClassForOxfmt() ??
      this.handleCommentAfterModifierForOxfmt();
    const handleCommentAfterParametersOfSignatureForOxfmt =
      handleCommentAfterModifierForOxfmt ??
      this.handleCommentBeforeReturnTypeForOxfmt() ??
      this.handleCommentAfterParametersOfSignatureForOxfmt();
    const handleCommentBeforeParenthesisOfUnionForOxfmt =
      handleCommentAfterParametersOfSignatureForOxfmt ??
      this.handleCommentAfterParenthesisOfUnionForOxfmt() ??
      this.handleCommentBeforeParenthesisOfUnionForOxfmt();
    const handleCommentInBracketsOfArrayTypeForOxfmt =
      handleCommentBeforeParenthesisOfUnionForOxfmt ??
      this.handleCommentBeforeTypeParametersOfInterfaceForOxfmt() ??
      this.handleCommentInBracketsOfArrayTypeForOxfmt();
    return (
      handleCommentInBracketsOfArrayTypeForOxfmt ??
      this.handleCommentBeforeTypeParametersOfTypeAliasForOxfmt() ??
      this.handleCommentAfterBracketOfMappedTypeForOxfmt() ??
      this.handleCommentAfterTypeOfTypeAliasForOxfmt()
    );
  }

  /**
   * `const [ /* comment * / , ] = a;`. oxfmt prints `const [,] /* comment * / = a;`: a hole isn't a node, so nothing
   * in the pattern can own the comment, and it counts as a comment after the pattern. For Prettier it dangles from
   * the pattern.
   */
  handleCommentInArrayPatternOfHolesForOxfmt(this: Pinned<Rules>, ignoredNode: Ref<Owner | null>): Attachment | null {
    const enclosingNode = this.enclosingNode;
    if (enclosingNode === null) return null;
    if (!(enclosingNode.kind === OwnerKind.Node && enclosingNode.value.kind === AstNodesKind.ArrayPattern)) return null;
    const pat = enclosingNode.value.value;
    const pattern = enclosingNode.value;
    let hasOnlyHoles: boolean = this.precedingNode === null && this.followingNode === null;
    if (hasOnlyHoles) {
      const kind = pat.kind();
      hasOnlyHoles = kind.kind === PatKindTag.Array && !kind.value.isEmpty(PatElem);
    }
    if (!hasOnlyHoles) return null;
    const parent = astNodesParent(pattern);
    const owner: Owner = { kind: OwnerKind.Node, value: parent };
    const precedingNode = this.enclosingNode;
    const rightSideAndOperatorLen = this.rightSideAndOperatorLen(parent);
    const afterPattern = pinned(
      new Rules(
        this.cx,
        this.context,
        /* enclosingNode */ owner,
        precedingNode,
        /* followingNode */ rightSideAndOperatorLen !== null ? rightSideAndOperatorLen[0] : null,
      ),
    );
    // `const [ /** @type {T} */ , ] = a;` is `const [,] = /** @type {T} */ a;`
    const followingNode = afterPattern.followingNode;
    const owner2 = followingNode !== null && commentLooksLikeTypeCast(this.context.comment) ? followingNode : null;
    const attachment2 =
      owner2 !== null ? Attachment.leading(owner2) : afterPattern.handleCommentAroundAssignmentOperatorForOxfmt(parent, ignoredNode);
    const attachment = attachment2 ?? Attachment.trailing({ kind: OwnerKind.Node, value: pattern });
    return new Attachment(attachment.owner, attachment.placement, attachment.marker, /* isUnignored */ true, attachment.ignoresOwner);
  }

  /**
   * oxfmt leaves a comment between a head and the `{` of its body where it is. Prettier moves most of them into the
   * body.
   *
   * ```ts
   * interface A // comment
   * {}
   * ```
   */
  handleCommentBeforeBodyForOxfmt(this: Pinned<Rules>): Attachment | null {
    const body = this.followingNode;
    if (body === null) return null;
    let isBody: boolean;
    if (
      body.kind === OwnerKind.Node &&
      (body.value.kind === AstNodesKind.ClassBody ||
        body.value.kind === AstNodesKind.FunctionBody ||
        body.value.kind === AstNodesKind.TSInterfaceBody ||
        body.value.kind === AstNodesKind.TSEnumBody ||
        body.value.kind === AstNodesKind.TSModuleBlock)
    ) {
      isBody = true;
    } else if (body.kind === OwnerKind.Node && body.value.kind === AstNodesKind.BlockStatement) {
      const enclosingNode = this.enclosingNode;
      if (
        enclosingNode === null ||
        (enclosingNode !== null &&
          enclosingNode.kind === OwnerKind.Node &&
          (enclosingNode.value.kind === AstNodesKind.Program ||
            enclosingNode.value.kind === AstNodesKind.BlockStatement ||
            enclosingNode.value.kind === AstNodesKind.FunctionBody ||
            enclosingNode.value.kind === AstNodesKind.StaticBlock ||
            enclosingNode.value.kind === AstNodesKind.TSModuleBlock))
      ) {
        isBody = false;
      } else if (enclosingNode !== null && enclosingNode.kind === OwnerKind.Node && enclosingNode.value.kind === AstNodesKind.SwitchCase) {
        const case_ = enclosingNode.value.value;
        // `case a: // comment⏎{}`: a block that's the only statement of a `case` counts as its body.
        isBody = isOnlyBlockOf(case_);
      } else {
        isBody = true;
      }
    } else {
      isBody = false;
    }
    // A `prettier-ignore` comment there ignores only the body of a function.
    if (isBody && rulesIsDirectlyBefore(this, body)) {
      const base = Attachment.leading(body);
      return new Attachment(
        base.owner,
        base.placement,
        base.marker,
        /* isUnignored */ !(body.kind === OwnerKind.Node && body.value.kind === AstNodesKind.FunctionBody),
        base.ignoresOwner,
      );
    }
    return null;
  }

  /**
   * `class A extends (b, c /* comment * /) {}`. oxfmt prints `class A extends (b, c) /* comment * / {}`, like a
   * comment after the `)`: it leads the body. For Prettier it trails the super class. A `prettier-ignore` comment
   * applies to the super class.
   */
  handleCommentInParenthesesOfSuperClassForOxfmt(this: Pinned<Rules>): Attachment | null {
    const enclosingNode = this.enclosingNode;
    if (enclosingNode === null) return null;
    const body = this.followingNode;
    if (body === null) return null;
    if (!(
      enclosingNode.kind === OwnerKind.Node &&
      enclosingNode.value.kind === AstNodesKind.Class &&
      body.kind === OwnerKind.Node &&
      body.value.kind === AstNodesKind.ClassBody
    ))
      return null;
    const class_ = enclosingNode.value.value;
    const extends2 = class_.extends();
    const owner = extends2 !== null ? this.cx.ownerOfExpr(extends2) : null;
    const isAfterSuperClass =
      (this.precedingNode === null || owner === null
        ? this.precedingNode === null && owner === null
        : equalsOwner(this.precedingNode, owner)) &&
      rulesNextTokenStartsWith(this, ch(")")) &&
      !this.context.isIgnoreComment;
    return isAfterSuperClass ? Attachment.leading(body) : null;
  }

  /**
   * oxfmt prints a comment on its own line after the super class before `implements`, with the empty line after it.
   * For Prettier it trails `B`, with the empty line before it.
   *
   * ```ts
   * class A
   *   extends B
   *   // comment
   *
   *   implements C {}
   * ```
   *
   * `class /* comment * / implements A {}` stays as it is. Prettier prints `class implements /* comment * / A {}`.
   */
  handleCommentBeforeImplementsForOxfmt(this: Pinned<Rules>): Attachment | null {
    const enclosingNode = this.enclosingNode;
    if (enclosingNode === null) return null;
    if (!(enclosingNode.kind === OwnerKind.Node && enclosingNode.value.kind === AstNodesKind.Class)) return null;
    const class_ = enclosingNode.value.value;
    const node = enclosingNode.value;
    const tyTypeNode = class_.implements().first(TypeNode);
    if (tyTypeNode === null) return null;
    const first: Owner = { kind: OwnerKind.Node, value: typeNodeAsAstNodes(tyTypeNode) };
    const isAfterClassKeyword = this.context.comment.prevTokenEnd() === class_.keywordSpan().end;
    const isBeforeImplements =
      this.followingNode !== null &&
      equalsOwner(this.followingNode, first) &&
      (isAfterClassKeyword || (this.context.textPosition === TextPosition.OwnLine && class_.extends() !== null));
    if (isBeforeImplements) {
      const base = Attachment.danglingWithMarker({ kind: OwnerKind.Node, value: node }, Marker.Implements);
      return new Attachment(base.owner, base.placement, base.marker, /* isUnignored */ true, base.ignoresOwner);
    }
    return null;
  }

  /**
   * Bundlers write a comment after an empty statement that starts its line. The empty statement isn't printed, so
   * the comment starts the line, and for oxfmt it leads `b`. For Prettier it trails `a`.
   *
   * ```js
   * a;
   * ;// comment
   * b;
   * ```
   */
  handleCommentAfterEmptyStatementForOxfmt(this: Pinned<Rules>): Attachment | null {
    const precedingNode = this.precedingNode;
    if (precedingNode === null) return null;
    const followingNode = this.followingNode;
    if (followingNode === null) return null;
    const comment = this.context.comment;
    if (comment.hasNewlineBefore() || !rulesPrevTokenEndsWith(this, ch(";"))) return null;
    const emptyStatements = this.cx.spanOf(precedingNode).between(comment.span());
    if (!(emptyStatements.start <= emptyStatements.end && emptyStatements.end <= this.cx.file.hir.text.length)) return null;
    const text = cut(this.cx.file.hir.text, emptyStatements.start, emptyStatements.end);
    let found: u8 | null = null;
    for (let i = text.length - 1; i >= 0; i--) {
      const byte = text[i];
      if (!(byte === 32 || byte === 9 || byte === 59)) {
        found = byte;
        break;
      }
    }
    const startsLine = found !== null && (found === 10 || found === 13);
    return startsLine ? Attachment.leading(followingNode) : null;
  }

  /** oxfmt leaves a comment between two parts of a statement where it is. */
  handleStatementCommentsForOxfmt(this: Pinned<Rules>, node: AstNodes): Attachment | null {
    switch (node.kind) {
      case AstNodesKind.TryStatement:
        return this.handleTryStatementCommentsForOxfmt(node);
      case AstNodesKind.DoWhileStatement:
        return this.handleDoWhileStatementCommentsForOxfmt(node);
      case AstNodesKind.ForStatement:
        return this.handleForStatementHeadCommentsForOxfmt(node);
      case AstNodesKind.ForInStatement: {
        const statement = node.value;
        return this.handleForXStatementHeadCommentsForOxfmt(statement);
      }
      case AstNodesKind.ForOfStatement: {
        const statement = node.value;
        return this.handleForXStatementHeadCommentsForOxfmt(statement);
      }
      case AstNodesKind.LabeledStatement:
        return this.handleLabeledStatementCommentsForOxfmt();
      case AstNodesKind.SwitchCase: {
        const case_ = node.value;
        return this.handleSwitchCaseCommentsForOxfmt(case_);
      }
      case AstNodesKind.ExportDefaultDeclaration:
        return this.handleCommentBeforeDecoratorsOfExportedClassForOxfmt();
      case AstNodesKind.ExportNamedDeclaration: {
        const statement = node.value;
        return this.handleCommentBeforeDecoratorsOfExportedClassForOxfmt() ?? this.handleCommentBeforeModuleSourceForOxfmt(statement);
      }
      case AstNodesKind.ImportDeclaration: {
        const statement = node.value;
        return this.handleCommentBeforeModuleSourceForOxfmt(statement);
      }
      case AstNodesKind.ExportAllDeclaration: {
        const statement = node.value;
        return this.handleCommentBeforeStarOfExportForOxfmt(statement);
      }
      case AstNodesKind.ImportSpecifier:
      case AstNodesKind.ExportSpecifier:
        return this.handleModuleSpecifiersCommentsForOxfmt(node);
      case AstNodesKind.TSTypeAliasDeclaration: {
        const statement = node.value;
        return this.handleCommentBeforeSemicolonOfDeclarationForOxfmt(statement);
      }
      case AstNodesKind.TSImportEqualsDeclaration: {
        const statement = node.value;
        return this.handleCommentBeforeSemicolonOfDeclarationForOxfmt(statement);
      }
      case AstNodesKind.TSExportAssignment: {
        const statement = node.value;
        return this.handleCommentBeforeSemicolonOfDeclarationForOxfmt(statement);
      }
      case AstNodesKind.TSNamespaceExportDeclaration: {
        const statement = node.value;
        return this.handleCommentBeforeSemicolonOfDeclarationForOxfmt(statement);
      }
      case AstNodesKind.TSModuleDeclaration: {
        const statement = node.value;
        return this.handleCommentBeforeSemicolonOfDeclarationForOxfmt(statement);
      }
      case AstNodesKind.Function: {
        const func = node.value;
        const stmt = nodeAsStmt(func.owner());
        if (stmt === null) return null;
        return this.handleCommentBeforeSemicolonOfDeclarationForOxfmt(stmt);
      }
      default:
        return null;
    }
  }

  /**
   * oxfmt prints the `;` before the comment. A comment on its own line leads `b` then, as it does after any other
   * statement. For Prettier it trails the `1`.
   *
   * ```ts
   * type A = 1
   * // comment
   * ;
   * b;
   * ```
   */
  handleCommentBeforeSemicolonOfDeclarationForOxfmt(this: Pinned<Rules>, statement: Stmt): Attachment | null {
    if (this.context.textPosition !== TextPosition.OwnLine || !rulesIsBeforeSemicolonOf(this, statement)) return null;
    const followingStatement = statementAfter(statement);
    if (followingStatement === null) return null;
    return Attachment.leading(this.cx.ownerOfStmt(followingStatement));
  }

  /**
   * `export /* comment * / * as a from "b";` is `export * as /* comment * / a from "b";` for oxfmt. For Prettier, in
   * JavaScript, the comment leads the `* as a`.
   */
  handleCommentBeforeStarOfExportForOxfmt(this: Pinned<Rules>, statement: Stmt): Attachment | null {
    const kind = statement.kind();
    if (!(kind.kind === StmtKindTag.ExportStar && kind.alias !== null)) return null;
    const name = kind.alias;
    const exportStarOffset = statement.exportStarOffset();
    if (exportStarOffset === null) return null;
    const star: Owner = { kind: OwnerKind.Name, value: exportStarOffset };
    return this.followingNode !== null && equalsOwner(this.followingNode, star)
      ? Attachment.leading({ kind: OwnerKind.Name, value: name.span().start })
      : null;
  }

  /**
   * For oxfmt a comment after `from`, or between the `}` and `from`, leads the source. For Prettier these trail `a`.
   *
   * ```js
   * import { a } from // comment
   * "b";
   * import { a } from /* comment * / "b"; // from `import { a } /* comment * / from "b"`
   * ```
   *
   * A comment between a name and `from` trails the name, even if it's on its own line, where it leads the source for
   * Prettier: `import a⏎// comment⏎from "b"` is `import a from "b";⏎// comment`.
   *
   * This doesn't apply to `export * as a from // comment⏎"b";`, which both print as
   * `export * as a from "b"; // comment`.
   */
  handleCommentBeforeModuleSourceForOxfmt(this: Pinned<Rules>, statement: Stmt): Attachment | null {
    const moduleSpecifierSpan = statement.moduleSpecifierSpan();
    if (moduleSpecifierSpan === null) return null;
    const source: Owner = { kind: OwnerKind.Name, value: moduleSpecifierSpan.start };
    if (!(this.followingNode !== null && equalsOwner(this.followingNode, source))) return null;
    if (rulesIsDirectlyBefore(this, source)) return Attachment.leading(source);
    // Between the last specifier and the source there is a `}`, a `from`, or both.
    if (!rulesNextTokenStartsWith(this, ch("f"))) return null;
    if (rulesPrevTokenEndsWith(this, ch("}"))) return Attachment.leading(source);
    const precedingNode = this.precedingNode;
    return precedingNode !== null ? Attachment.trailing(precedingNode) : null;
  }

  /**
   * Like Prettier's `handleModuleSpecifiersComments`, but a `prettier-ignore` comment in a specifier applies to
   * nothing: `import { a⏎// prettier-ignore⏎as   b } from "c"` is
   *
   * ```js
   * import {
   *   // prettier-ignore
   *   a as b,
   * } from "c";
   * ```
   */
  handleModuleSpecifiersCommentsForOxfmt(this: Pinned<Rules>, specifier: AstNodes): Attachment | null {
    if (this.context.textPosition !== TextPosition.Remaining) {
      const base = Attachment.leading({ kind: OwnerKind.Node, value: specifier });
      return new Attachment(base.owner, base.placement, base.marker, /* isUnignored */ true, base.ignoresOwner);
    }
    return null;
  }

  /**
   * For oxfmt the comment leads the first decorator, so a `prettier-ignore` comment applies to that. For Prettier it
   * leads the class.
   *
   * ```js
   * export
   * // prettier-ignore
   * @a({  b  })
   * class C {}
   * ```
   */
  handleCommentBeforeDecoratorsOfExportedClassForOxfmt(this: Pinned<Rules>): Attachment | null {
    const followingNode = this.followingNode;
    if (followingNode === null) return null;
    if (!(followingNode.kind === OwnerKind.Node && followingNode.value.kind === AstNodesKind.Class)) return null;
    const class_ = followingNode.value.value;
    const iterator = class_.modifiers().iter();
    let found: Expr | null = null;
    for (const modifier of class_.modifiers().each(Modifier)) {
      const decorator = modifier.decorator();
      if (decorator === null) continue;
      found = decorator;
      break;
    }
    if (found === null) return null;
    const decorator: Owner = { kind: OwnerKind.Node, value: { kind: AstNodesKind.Decorator, value: found } };
    // Also before the `default` of `export default @a class B {}`.
    return this.context.comment.span().end <= this.cx.startOf(decorator) ? Attachment.leading(decorator) : null;
  }

  /**
   * A comment before `catch` or `finally`. Prettier moves it into the next block if it starts or ends its line.
   *
   * ```js
   * try {
   * } // comment 1
   * // comment 2
   * finally {
   * }
   * ```
   *
   * Comment 1 ends the line of the block, so it trails the block. If it's a `prettier-ignore` comment, it applies to
   * the block. Any other comment leads the `catch` clause, or dangles from the statement before `finally`, where a
   * `prettier-ignore` comment applies to nothing.
   */
  handleTryStatementCommentsForOxfmt(this: Pinned<Rules>, node: AstNodes): Attachment | null {
    const precedingNode = this.precedingNode;
    if (precedingNode === null) return null;
    const followingNode = this.followingNode;
    if (followingNode === null) return null;
    const textPosition = this.context.textPosition;
    return textPosition === TextPosition.EndOfLine
      ? Attachment.trailing(precedingNode)
      : followingNode.kind === OwnerKind.Node && followingNode.value.kind === AstNodesKind.CatchClause
        ? Attachment.leading(followingNode)
        : textPosition === TextPosition.OwnLine
          ? Attachment.dangling({ kind: OwnerKind.Node, value: node })
          : Attachment.trailing(precedingNode);
  }

  /**
   * A comment before the `while` of a `do` statement. For Prettier it leads `a` if it starts its line.
   *
   * ```js
   * do {}
   * // comment
   * while (a);
   * ```
   *
   * It dangles from the statement if it starts its line, so that a `prettier-ignore` comment applies to nothing.
   * Otherwise it trails the body.
   *
   * After the `while`, a comment that ends its line leads `a` if the body is a block: `do {} while // comment⏎(a);`
   * is `do {} while (⏎// comment⏎a⏎);`.
   */
  handleDoWhileStatementCommentsForOxfmt(this: Pinned<Rules>, node: AstNodes): Attachment | null {
    const body = this.precedingNode;
    if (body === null) return null;
    const test = this.followingNode;
    if (test === null) return null;
    if (this.context.comment.prevTokenEnd() !== this.cx.spanOf(body).end) return isBlock(body) ? Attachment.leading(test) : null;
    return this.context.textPosition === TextPosition.OwnLine
      ? Attachment.dangling({ kind: OwnerKind.Node, value: node })
      : Attachment.trailing(body);
  }

  /**
   * A comment before a `;` or the `)` of the head of a `for`. Prettier attaches it to the next or the previous
   * expression, or to the body.
   *
   * ```js
   * for (a; /* comment * /; /* comment * /) {}
   * for (
   *   a
   *   // comment
   *   ;
   *   b;
   * ) {}
   * ```
   *
   * `for /* prettier-ignore * / (;;) {  }` is `for (;;) /* prettier-ignore * / {}`: the comment leads the body as for
   * Prettier, but applies to nothing.
   */
  handleForStatementHeadCommentsForOxfmt(this: Pinned<Rules>, node: AstNodes): Attachment | null {
    if (node.kind === AstNodesKind.ForStatement) {
      const statement = node.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.For) {
        const body = kind.body;
        if (
          this.followingNode !== null &&
          equalsOwner(this.followingNode, this.cx.ownerOfStmt(body)) &&
          rulesNextTokenStartsWith(this, ch("(")) &&
          !rulesPrevTokenEndsWith(this, ch(")"))
        ) {
          // Not the `(` of `for (;;) /* prettier-ignore */ (a).b();`
          const base = Attachment.leading(this.cx.ownerOfStmt(body));
          return new Attachment(base.owner, base.placement, base.marker, /* isUnignored */ true, base.ignoresOwner);
        }
      }
    }
    const isBeforeBody =
      rulesPrevTokenEndsWith(this, ch(")")) && this.followingNode !== null && rulesIsDirectlyBefore(this, this.followingNode);
    if (isBeforeBody || !(rulesNextTokenStartsWith(this, ch(";")) || rulesNextTokenStartsWith(this, ch(")")))) return null;
    if (rulesPrevTokenEndsWith(this, ch("(")) || rulesPrevTokenEndsWith(this, ch(";"))) {
      return Attachment.dangling({ kind: OwnerKind.Node, value: node });
    }
    const precedingNode = this.precedingNode;
    return precedingNode !== null ? Attachment.trailing(precedingNode) : null;
  }

  /**
   * A comment on its own line in the head of a `for (a of b)` or a `for (a in b)`. oxfmt moves it before the
   * statement if it is before `b`, and leaves it where it is before the `)`. For Prettier the first leads `b`, and
   * the second leads the body.
   *
   * ```js
   * for (a
   * // comment 1
   * of b
   * // comment 2
   * );
   * ```
   *
   * is
   *
   * ```js
   * // comment 1
   * for (a of b
   * // comment 2
   * );
   * ```
   */
  handleForXStatementHeadCommentsForOxfmt(this: Pinned<Rules>, statement: Stmt): Attachment | null {
    const kind = statement.kind();
    if (!(kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf)) return null;
    const expr = kind.expr;
    const right: Owner | null = this.cx.ownerOfExpr(expr);
    if (
      (this.precedingNode === null || right === null
        ? this.precedingNode === null && right === null
        : equalsOwner(this.precedingNode, right)) &&
      rulesNextTokenStartsWith(this, ch(")"))
    )
      return right !== null ? Attachment.trailing(right) : null;
    // Not after a comment that ends the line of `a`.
    const firstId = this.cx.commentsBetweenSameTokens(this.context.comment).firstId;
    return this.context.textPosition === TextPosition.OwnLine &&
      astCommentsComment(this.cx.file, firstId).hasNewlineBefore() &&
      this.precedingNode !== null &&
      (this.followingNode === null || right === null
        ? this.followingNode === null && right === null
        : equalsOwner(this.followingNode, right))
      ? Attachment.leading(this.cx.ownerOfStmt(statement))
      : null;
  }

  /**
   * Prettier moves a comment after the label that starts or ends its line before the label.
   *
   * ```js
   * a: // comment
   * b;
   * ```
   *
   * `a // comment⏎: b;` is `a: // comment⏎b;`. A `prettier-ignore` comment after the `:` applies to nothing.
   */
  handleLabeledStatementCommentsForOxfmt(this: Pinned<Rules>): Attachment | null {
    const body = this.followingNode;
    if (body !== null && rulesIsDirectlyBefore(this, body)) {
      const base = Attachment.leading(body);
      return new Attachment(base.owner, base.placement, base.marker, /* isUnignored */ true, base.ignoresOwner);
    }
    const precedingNode = this.precedingNode;
    return precedingNode !== null ? Attachment.trailing(precedingNode) : null;
  }

  /**
   * A comment before the `:` of a `case` or a `default` whose only statement is a block. For Prettier it leads the
   * block if it starts its line, and moves into the block after `default`.
   *
   * ```js
   * case a
   * // comment
   * : {
   * }
   * default: // comment
   * {
   * }
   * ```
   *
   * `default // comment⏎: {}` is also printed like the second one. A `prettier-ignore` comment there applies to
   * nothing.
   */
  handleSwitchCaseCommentsForOxfmt(this: Pinned<Rules>, case_: Case): Attachment | null {
    const block = this.followingNode;
    if (!(block !== null && isOnlyBlockOf(case_))) return null;
    if (!rulesNextTokenStartsWith(this, ch(":"))) return null;
    const test = this.precedingNode;
    if (test !== null) return Attachment.trailing(test);
    const base = Attachment.leading(block);
    return new Attachment(base.owner, base.placement, base.marker, /* isUnignored */ true, base.ignoresOwner);
  }

  /**
   * `function a( // comment ⏎ b) {}`. oxfmt prints `function a(⏎  // comment⏎  b,⏎) {}`: the comment leads the first
   * parameter. For Prettier it trails the name.
   */
  handleCommentAfterParenthesisOfParametersForOxfmt(this: Pinned<Rules>): Attachment | null {
    const parameter = this.followingNode;
    if (!(parameter !== null && isParameter(parameter))) return null;
    return rulesPrevTokenEndsWith(this, ch("(")) ? Attachment.leading(parameter) : null;
  }

  /**
   * `class A { b ⏎// comment⏎ (c) {} }`. oxfmt prints `b (⏎  // comment⏎    c,⏎  ) {}`: a comment before the `(`
   * that doesn't end its line belongs to the parameters, which print it like a trailing comment. For Prettier it
   * trails the name or leads `c`.
   */
  handleCommentBeforeParenthesisOfParametersForOxfmt(this: Pinned<Rules>): Attachment | null {
    const self = this;
    const enclosingNode2 = self.enclosingNode;
    if (enclosingNode2 === null) return null;
    if (enclosingNode2.kind !== OwnerKind.Node) return null;
    const enclosingNode = enclosingNode2.value;
    const func = surroundingNodesFunctionOf(enclosingNode);
    if (func === null) return null;
    const astNodes = funcAsAstNodes(func);
    const func2 = astNodes.kind === AstNodesKind.Function || astNodes.kind === AstNodesKind.ArrowFunctionExpression ? func : null;
    if (func2 === null) return null;
    // The `(`, or the `a` of `async /* comment */ a => {}`.
    const parametersStart = astNodesSpan({ kind: AstNodesKind.FormalParameters, value: func2 }).start;
    const nextTokenStart = self.context.comment.nextTokenStart();
    // See `handleClosureTypeCastCommentsForOxfmt`.
    const isNeverTrailing = self.context.textPosition === TextPosition.OwnLine || commentLooksLikeTypeCast(self.context.comment);
    const hasOnlyTokensBeforeParameters =
      nextTokenStart <= parametersStart && (self.followingNode === null || parametersStart <= self.cx.startOf(self.followingNode));
    const textPosition = self.context.textPosition;
    let isBeforeParameters: boolean;
    matched: {
      switch (textPosition) {
        case TextPosition.Remaining:
          if (self.precedingNode === null) {
            // `async /* comment */ function* () {}` is `async function* /* comment */() {}`
            // `[b⏎// comment⏎]() {}`, `b⏎// comment⏎?(): void`, `[b⏎// comment⏎]?(): void`
            isBeforeParameters = hasOnlyTokensBeforeParameters;
            break matched;
          }
          break;
      }
      if (self.context.isIgnoreComment && self.precedingNode === null) {
        isBeforeParameters = hasOnlyTokensBeforeParameters;
        break matched;
      }
      switch (textPosition) {
        case TextPosition.OwnLine:
        case TextPosition.Remaining:
          if (isNeverTrailing && (rulesNextTokenStartsWith(self, ch("]")) || rulesNextTokenStartsWith(self, ch("?")))) {
            isBeforeParameters = hasOnlyTokensBeforeParameters;
            break;
          }
          isBeforeParameters = nextTokenStart === parametersStart;
          break;
        default:
          // `function // comment⏎() {}` is `function () {} // comment`. After a name it trails the name.
          isBeforeParameters = self.precedingNode === null && nextTokenStart === parametersStart;
          break;
      }
    }
    return isBeforeParameters
      ? Attachment.leading({ kind: OwnerKind.Node, value: { kind: AstNodesKind.FormalParameters, value: func2 } })
      : null;
  }

  /**
   * `class A { b /* prettier-ignore * / < C >( d ) {} }`. oxfmt prints `b/* prettier-ignore * / < C >(d) {}`: the
   * comment applies to the type parameters. For Prettier it applies to the function that starts there, up to the
   * `}`.
   */
  handleIgnoreCommentBeforeTypeParametersForOxfmt(this: Pinned<Rules>, ignoredNode: Ref<Owner | null>): Attachment | null {
    const function_ = this.followingNode;
    if (function_ === null) return null;
    if (!(function_.kind === OwnerKind.Node && function_.value.kind === AstNodesKind.Function)) return null;
    const func = function_.value.value;
    const holds =
      this.context.textPosition !== TextPosition.EndOfLine &&
      !func.typeParams().isEmpty(TypeParam) &&
      holdsFor(
        this.enclosingNode,
        enclosingNode =>
          enclosingNode !== null &&
          enclosingNode.kind === OwnerKind.Node &&
          (enclosingNode.value.kind === AstNodesKind.MethodDefinition || enclosingNode.value.kind === AstNodesKind.ObjectProperty),
      );
    const startsWithTypeParameters = holds && rulesIsDirectlyBefore(this, function_);
    if (!this.context.isIgnoreComment || !startsWithTypeParameters) return null;
    ignoredNode.value = {
      kind: OwnerKind.Node,
      value: { kind: AstNodesKind.TSTypeParameterDeclaration, value: { kind: NodeKind.Func, value: func } },
    } as Owner | null;
    return Attachment.leading(function_);
  }

  /**
   * `class A { b = 1 /* comment * /⏎; }`. oxfmt prints `b = 1; /* comment * /`: a comment before the `;` of a class
   * member trails the member. For Prettier it trails `1`. This doesn't apply in an index signature.
   */
  handleCommentBeforeSemicolonOfClassMemberForOxfmt(this: Pinned<Rules>): Attachment | null {
    const it = this.enclosingNode;
    if (!(
      it !== null &&
      it.kind === OwnerKind.Node &&
      (it.value.kind === AstNodesKind.PropertyDefinition ||
        it.value.kind === AstNodesKind.AccessorProperty ||
        it.value.kind === AstNodesKind.MethodDefinition)
    ))
      return null;
    const isBeforeSemicolon =
      rulesNextTokenStartsWith(this, ch(";")) && (this.context.comment.nextTokenStart() + 1) >>> 0 === this.cx.spanOf(it).end;
    return isBeforeSemicolon ? Attachment.trailing(it) : null;
  }

  /**
   * `({ a } // comment⏎: B) => {}`. oxfmt prints `({⏎  a,⏎}: B) => {} // comment`: the pattern and its type
   * annotation are siblings. For Prettier the comment is inside the pattern and trails `a`.
   */
  handleCommentBeforeTypeAnnotationOfPatternForOxfmt(this: Pinned<Rules>): Attachment | null {
    const pattern = this.precedingNode;
    if (pattern === null) return null;
    const typeAnnotation = this.followingNode;
    if (typeAnnotation === null) return null;
    if (!(
      pattern.kind === OwnerKind.Node &&
      (pattern.value.kind === AstNodesKind.ObjectPattern ||
        pattern.value.kind === AstNodesKind.ArrayPattern ||
        pattern.value.kind === AstNodesKind.BindingIdentifier) &&
      typeAnnotation.kind === OwnerKind.Node &&
      typeAnnotation.value.kind === AstNodesKind.TSTypeAnnotation
    ))
      return null;
    // `function a(this // comment⏎: B) {}` is `this// comment⏎: B`
    const enclosingNode = this.enclosingNode;
    if (enclosingNode !== null && enclosingNode.kind === OwnerKind.Node && enclosingNode.value.kind === AstNodesKind.TSThisParameter)
      return Attachment.leading(typeAnnotation);
    switch (this.context.textPosition) {
      case TextPosition.OwnLine:
        return Attachment.leading(typeAnnotation);
      case TextPosition.EndOfLine:
        return Attachment.trailing(pattern);
      default:
        return null;
    }
  }

  /**
   * `constructor(private a ⏎// comment⏎ = 1) {}`. oxfmt prints `// comment⏎private a = 1`. For Prettier the comment
   * leads the `AssignmentPattern` `a = 1`.
   */
  handleCommentInParameterPropertyWithDefaultForOxfmt(this: Pinned<Rules>, param: Param): Attachment | null {
    const isInAssignmentPattern =
      flavorIsOxfmt(this.cx.options.flavor) &&
      this.context.textPosition === TextPosition.OwnLine &&
      param.default() !== null &&
      param.pat().span().end <= this.context.comment.span().start;
    return isInAssignmentPattern
      ? Attachment.leading({ kind: OwnerKind.Node, value: { kind: AstNodesKind.FormalParameter, value: param } })
      : null;
  }

  /**
   * `class A { b(c /* comment * /); }` stays as it is for oxfmt: the comment trails `c`. For Prettier it trails the
   * method. Same before the `,` of `b(c /* comment * /,): D;`, where it leads the return type for Prettier.
   */
  handleCommentAfterLastParameterForOxfmt(this: Pinned<Rules>): Attachment | null {
    const parameter = this.precedingNode;
    if (!(parameter !== null && isParameter(parameter))) return null;
    const isLast =
      rulesNextTokenStartsWith(this, ch(")")) ||
      (rulesNextTokenStartsWith(this, ch(",")) && !(this.followingNode !== null && isParameter(this.followingNode)));
    return isLast ? Attachment.trailing(parameter) : null;
  }

  /**
   * `function a(b) // comment ⏎ : C {}` stays as it is for oxfmt: the comment leads the return type. For Prettier it
   * trails `b`.
   */
  handleCommentBeforeReturnTypeForOxfmt(this: Pinned<Rules>): Attachment | null {
    const it = this.followingNode;
    if (!(it !== null && it.kind === OwnerKind.Node && it.value.kind === AstNodesKind.TSTypeAnnotation)) return null;
    return rulesPrevTokenEndsWith(this, ch(")")) ? Attachment.leading(it) : null;
  }

  /**
   * `interface A { b? /* comment * / : C }`. oxfmt prints `b?/* comment * / : C`: the comment leads the type
   * annotation. So does a comment on its own line before the `?`, or before the `]` of `[b]: C`. For Prettier it
   * trails `b`, and for oxfmt too if it ends the line of `b`, or a comment after it does: `b /* 1 * / // 2⏎: C` is
   * `b /* 1 * /: C; // 2`.
   */
  handleCommentBeforeTypeAnnotationOfMemberForOxfmt(this: Pinned<Rules>): Attachment | null {
    const enclosingNode = this.enclosingNode;
    if (enclosingNode === null) return null;
    if (!(
      enclosingNode.kind === OwnerKind.Node &&
      (enclosingNode.value.kind === AstNodesKind.PropertyDefinition ||
        enclosingNode.value.kind === AstNodesKind.AccessorProperty ||
        enclosingNode.value.kind === AstNodesKind.TSPropertySignature)
    ))
      return null;
    const member = enclosingNode.value.value;
    // oxfmt doesn't support Flow, and the printer for a Flow object type member doesn't write a type annotation's
    // comments.
    if (this.cx.file.isFlow) return null;
    const ty = member.ty();
    if (ty === null) return null;
    const typeAnnotation: Owner = { kind: OwnerKind.Node, value: { kind: AstNodesKind.TSTypeAnnotation, value: ty } };
    const comment = this.context.comment;
    // For Prettier the type annotation of a signature has no comments, so there the type is the following node.
    const all: Lasting<Owner[]> = [typeAnnotation, this.cx.ownerOfType(ty)];
    const followingNode = this.followingNode;
    if (followingNode === null) return null;
    const isBetweenKeyAndColon =
      (equalsOwner(followingNode, all[0]) || equalsOwner(followingNode, all[1])) && comment.span().end <= this.cx.startOf(typeAnnotation);
    if (!isBetweenKeyAndColon || !(rulesIsDirectlyBefore(this, typeAnnotation) || this.context.textPosition === TextPosition.OwnLine))
      return null;
    const lastOnLine = this.cx.commentsBetweenSameTokens(comment).firstThatEndsLineOfPrevToken;
    if (lastOnLine !== null && comment.id <= lastOnLine) {
      const precedingNode = this.precedingNode;
      return precedingNode !== null ? Attachment.trailing(precedingNode) : null;
    }
    return Attachment.leading(typeAnnotation);
  }

  /**
   * `interface A { b(c) /* comment * / ⏎; }`. oxfmt prints `b(c) /* comment * /;`: the comment trails the signature.
   * For Prettier it trails `c`.
   */
  handleCommentAfterParametersOfSignatureForOxfmt(this: Pinned<Rules>): Attachment | null {
    const it = this.enclosingNode;
    if (!(
      it !== null &&
      it.kind === OwnerKind.Node &&
      (it.value.kind === AstNodesKind.TSMethodSignature ||
        it.value.kind === AstNodesKind.TSCallSignatureDeclaration ||
        it.value.kind === AstNodesKind.TSConstructSignatureDeclaration)
    ))
      return null;
    return this.followingNode === null && rulesPrevTokenEndsWith(this, ch(")")) ? Attachment.trailing(it) : null;
  }

  /**
   * `type A = (⏎/* 1 * /⏎/* 2 * / /* 3 * / B | C)[];`. oxfmt prints `type A = /* 1 * /⏎/* 2 * / (/* 3 * / B | C)[];`: the
   * comments that start their line move before the `(`, so they lead the union. The first one that doesn't, and
   * those after it, stay after the `(`: they lead the first member. For Prettier they lead the union unless the
   * member is on their line.
   */
  handleCommentAfterParenthesisOfUnionForOxfmt(this: Pinned<Rules>): Attachment | null {
    const union = this.followingNode;
    if (!(union !== null && isUnion(union))) return null;
    const comment = this.context.comment;
    const firstWithoutLineBreakBefore = this.cx.commentsBetweenSameTokens(comment).firstWithoutLineBreakBefore;
    const staysAfterParenthesis = firstWithoutLineBreakBefore !== null && firstWithoutLineBreakBefore <= comment.id;
    const holds =
      rulesPrevTokenEndsWith(this, ch("(")) &&
      holdsFor(
        this.enclosingNode,
        enclosingNode =>
          !(
            enclosingNode !== null &&
            enclosingNode.kind === OwnerKind.Node &&
            (enclosingNode.value.kind === AstNodesKind.TSUnionType ||
              enclosingNode.value.kind === AstNodesKind.TSIntersectionType ||
              enclosingNode.value.kind === AstNodesKind.TSTypeAliasDeclaration)
          ),
      );
    const isAfterParenthesis = holds && rulesIsDirectlyBefore(this, union) && !this.context.isIgnoreComment;
    if (isAfterParenthesis && staysAfterParenthesis) {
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
          found = this.cx.ownerOfType(typeNode);
          break outer;
        }
      }
      return found !== null ? Attachment.leading(found) : null;
    }
    if (isAfterParenthesis && !staysAfterParenthesis) return Attachment.leading(union);
    return null;
  }

  /**
   * `type A = (B | C /* 1 * / // 2 ⏎)[];`. oxfmt prints `| C /* 1 * / // 2`: both trail `C`. For Prettier 1 trails the
   * union.
   */
  handleCommentBeforeParenthesisOfUnionForOxfmt(this: Pinned<Rules>): Attachment | null {
    const union = this.precedingNode;
    if (!(union !== null && isUnion(union))) return null;
    const enclosingNode = this.enclosingNode;
    const areParenthesesKept =
      enclosingNode !== null &&
      enclosingNode.kind === OwnerKind.Node &&
      (enclosingNode.value.kind === AstNodesKind.TSArrayType ||
        enclosingNode.value.kind === AstNodesKind.TSIndexedAccessType ||
        enclosingNode.value.kind === AstNodesKind.TSTypeOperator);
    if (this.followingNode !== null || !rulesNextTokenStartsWith(this, ch(")")) || !areParenthesesKept) return null;
    const comment = this.context.comment;
    const lastOnLine = this.cx.commentsBetweenSameTokens(comment).firstThatEndsLineOfPrevToken;
    if (lastOnLine === null) return null;
    if (comment.id <= lastOnLine) {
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
      const vec = pinned(new Vec<Owner>());
      for (const part of lists) {
        for (const typeNode of part.each(TypeNode)) vec.push(this.cx.ownerOfType(typeNode));
      }
      const owners = vec.all();
      let found: Owner | null = null;
      for (let i = owners.length - 1; i >= 0; i--) {
        found = owners[i];
        break;
      }
      return found !== null ? Attachment.trailing(found) : null;
    }
    return null;
  }

  /**
   * `type A = B[ /* comment * / ];`. oxfmt prints `type A = B[] /* comment * /;`. For Prettier the comment trails `B`,
   * and for oxfmt too if a node follows the array type: `let a: B /* comment * /[] | null`.
   */
  handleCommentInBracketsOfArrayTypeForOxfmt(this: Pinned<Rules>): Attachment | null {
    const arrayType = this.enclosingNode;
    if (!(arrayType !== null && arrayType.kind === OwnerKind.Node && arrayType.value.kind === AstNodesKind.TSArrayType)) return null;
    const ty = arrayType.value.value;
    return rulesPrevTokenEndsWith(this, ch("[")) &&
      rulesNextTokenStartsWith(this, ch("]")) &&
      !this.hasFollowingNode({ kind: NodeKind.Type, value: ty })
      ? Attachment.trailing(arrayType)
      : null;
  }

  /**
   * True if oxfmt has a node that follows `node`. Normally that's the parent's next child. Nothing follows the last
   * element of a list, no matter what comes after the list. Any other last child is followed by whatever follows its
   * parent, unless the parent is a statement or a pattern.
   *
   * ```ts
   * let a: [B, C], d;
   * ```
   *
   * `C` follows `B`, nothing follows `C`, and `d` follows `[B, C]`.
   */
  hasFollowingNode(this: Pinned<Rules>, node: Node): boolean {
    return answerForAncestorsFind<Node>(new ToHasFollowingNodeOfAttachContext(this.cx), node, parentWithSameFollowingNode);
  }

  /**
   * `let a: abstract /* comment * / new () => void`, `interface A { [b] /* comment * / (): void }`. oxfmt prints
   * `abstract new /* comment * /() => void` and `[b] /* comment * /(): void`: a comment before the `(` of a signature
   * or of a function type belongs to the parameters, which print it like a trailing comment. For Prettier it leads
   * the return type or trails `b`.
   */
  handleCommentBeforeParenthesisOfSignatureForOxfmt(this: Pinned<Rules>): Attachment | null {
    const enclosingNode2 = this.enclosingNode;
    if (enclosingNode2 === null) return null;
    if (!(
      enclosingNode2.kind === OwnerKind.Node &&
      (enclosingNode2.value.kind === AstNodesKind.TSMethodSignature ||
        enclosingNode2.value.kind === AstNodesKind.TSCallSignatureDeclaration ||
        enclosingNode2.value.kind === AstNodesKind.TSConstructSignatureDeclaration ||
        enclosingNode2.value.kind === AstNodesKind.TSFunctionType ||
        enclosingNode2.value.kind === AstNodesKind.TSConstructorType)
    ))
      return null;
    const enclosingNode = enclosingNode2.value;
    const func = surroundingNodesFunctionOf(enclosingNode);
    if (func === null) return null;
    const openParen = func.openParen();
    if (openParen === null) return null;
    const nextTokenStart = this.context.comment.nextTokenStart();
    const isBeforeParenthesis =
      enclosingNode.kind === AstNodesKind.TSConstructorType && func.typeParams().isEmpty(TypeParam)
        ? nextTokenStart <= openParen
        : nextTokenStart === openParen && this.context.textPosition !== TextPosition.EndOfLine;
    return isBeforeParenthesis
      ? Attachment.leading({ kind: OwnerKind.Node, value: { kind: AstNodesKind.FormalParameters, value: func } })
      : null;
  }

  /**
   * `type A = { [key // comment⏎: string]: number }`. oxfmt prints `key// comment⏎: string`: every comment before
   * the `:` leads the type annotation.
   */
  handleCommentBeforeTypeAnnotationInIndexSignatureForOxfmt(this: Pinned<Rules>): Attachment | null {
    const typeAnnotation = this.followingNode;
    if (typeAnnotation === null) return null;
    if (!(typeAnnotation.kind === OwnerKind.Node && typeAnnotation.value.kind === AstNodesKind.TSTypeAnnotation)) return null;
    const parent = typeAnnotation.value.value.parent();
    let holds: boolean = false;
    if (parent.kind === NodeKind.Param) {
      const param = parent.value;
      const func = param.func();
      if (func !== null && func.kind() === FnKind.IndexSignature) holds = true;
    }
    return holds ? Attachment.leading(typeAnnotation) : null;
  }

  /**
   * `type A /* comment * /⏎<B> = C;`. oxfmt prints `type A /* comment * /<B> = C;`: a comment that ends the line of
   * the name trails it. For Prettier a block comment leads the type parameters.
   */
  handleCommentBeforeTypeParametersOfTypeAliasForOxfmt(this: Pinned<Rules>): Attachment | null {
    const enclosingNode = this.enclosingNode;
    if (enclosingNode === null) return null;
    const followingNode = this.followingNode;
    if (followingNode === null) return null;
    const isBeforeTypeParameters =
      enclosingNode.kind === OwnerKind.Node &&
      enclosingNode.value.kind === AstNodesKind.TSTypeAliasDeclaration &&
      followingNode.kind === OwnerKind.Node &&
      followingNode.value.kind === AstNodesKind.TSTypeParameterDeclaration;
    const attachment =
      isBeforeTypeParameters && this.context.textPosition === TextPosition.EndOfLine
        ? this.precedingNode !== null
          ? Attachment.trailing(this.precedingNode)
          : null
        : undefined;
    if (attachment === undefined) return null;
    return attachment;
  }

  /**
   * `type A = { [K in B] /* comment * / };`. oxfmt prints `type A = { [K in B] } /* comment * /;`. For Prettier the
   * comment trails `B`.
   */
  handleCommentAfterBracketOfMappedTypeForOxfmt(this: Pinned<Rules>): Attachment | null {
    const it = this.enclosingNode;
    if (it === null) return null;
    let holds: boolean = false;
    if (it.kind === OwnerKind.Node && it.value.kind === AstNodesKind.TSMappedType) {
      const kind = it.value.value.kind();
      if (kind.kind === TypeKindTag.Mapped && kind.value.ty() === null) holds = true;
    }
    const owner = holds ? it : null;
    if (owner === null) return null;
    return this.followingNode === null && rulesPrevTokenEndsWith(this, ch("]")) ? Attachment.trailing(owner) : null;
  }

  /**
   * `type A = B /* comment * /;`. oxfmt prints `type A = B; /* comment * /`, as after any other statement: the comment
   * trails the type alias. For Prettier it trails `B`.
   */
  handleCommentAfterTypeOfTypeAliasForOxfmt(this: Pinned<Rules>): Attachment | null {
    const enclosingNode = this.enclosingNode;
    if (!(
      enclosingNode !== null &&
      enclosingNode.kind === OwnerKind.Node &&
      enclosingNode.value.kind === AstNodesKind.TSTypeAliasDeclaration
    ))
      return null;
    const statement = enclosingNode.value.value;
    return this.precedingNode !== null && this.followingNode === null ? Attachment.trailing(this.cx.ownerOfStmt(statement)) : null;
  }

  /**
   * `interface A /* comment * / <B> {}`. oxfmt prints `interface A</* comment * / B> {}`: the comment leads the first
   * type parameter.
   */
  handleCommentBeforeTypeParametersOfInterfaceForOxfmt(this: Pinned<Rules>): Attachment | null {
    const enclosingNode = this.enclosingNode;
    if (!(
      enclosingNode !== null &&
      enclosingNode.kind === OwnerKind.Node &&
      enclosingNode.value.kind === AstNodesKind.TSInterfaceDeclaration
    ))
      return null;
    const statement = enclosingNode.value.value;
    const typeParameters: Owner = {
      kind: OwnerKind.Node,
      value: { kind: AstNodesKind.TSTypeParameterDeclaration, value: { kind: NodeKind.Stmt, value: statement } },
    };
    const statementInterface = statement.asInterface();
    if (statementInterface === null) return null;
    const first = statementInterface.typeParams().first(TypeParam);
    if (first === null) return null;
    return this.followingNode !== null &&
      equalsOwner(this.followingNode, typeParameters) &&
      this.context.textPosition !== TextPosition.EndOfLine
      ? Attachment.leading({ kind: OwnerKind.Node, value: { kind: AstNodesKind.TSTypeParameter, value: first } })
      : null;
  }

  /**
   * Returns the right side of a declarator, an assignment, a property or a type alias, and the length of the `=`,
   * `+=` or `:` before it.
   */
  rightSideAndOperatorLen(this: Pinned<Rules>, node: AstNodes): [Owner, u32] | null {
    let rightSide: Owner;
    matched: {
      let prop: Prop;
      let member: Member;
      arm2: {
        switch (node.kind) {
          case AstNodesKind.AssignmentExpression: {
            const op = node.value.assignOp();
            if (op === undefined) return null;
            const operator = assignOpText(op);
            const right = rulesRightOfAssignment(this, node);
            if (right === null) return null;
            return [right, operator.length >>> 0];
          }
          case AstNodesKind.VariableDeclarator: {
            const declarator = node.value;
            const init = declarator.init();
            if (init === null) return null;
            rightSide = this.cx.ownerOfExpr(init);
            break matched;
          }
          case AstNodesKind.ObjectProperty: {
            const nodeProp = node.value;
            if (nodeProp.isImportAttribute()) return null;
            prop = node.value;
            break;
          }
          case AstNodesKind.AssignmentTargetPropertyProperty:
            prop = node.value;
            break;
          case AstNodesKind.BindingProperty: {
            const prop = node.value;
            if (prop.isShorthand() || prop.isRest()) return null;
            const nodeProp = node.value;
            const expr = nodeProp.default();
            rightSide = {
              kind: OwnerKind.Node,
              value:
                expr !== null
                  ? { kind: AstNodesKind.AssignmentPattern, value: { kind: NodeKind.PatProp, value: nodeProp } }
                  : patAsAstNodes(nodeProp.value()),
            };
            break matched;
          }
          case AstNodesKind.PropertyDefinition:
            member = node.value;
            break arm2;
          case AstNodesKind.AccessorProperty:
            member = node.value;
            break arm2;
          case AstNodesKind.TSPropertySignature: {
            const member = node.value;
            const ty = member.ty();
            if (ty === null) return null;
            rightSide = this.cx.ownerOfType(ty);
            break matched;
          }
          case AstNodesKind.TSTypeAliasDeclaration: {
            const statement = node.value;
            const kind = statement.kind();
            if (kind.kind === StmtKindTag.TypeAlias) {
              const alias = kind.value;
              rightSide = this.cx.ownerOfType(alias.ty());
            } else {
              // `with { type: /* 1 */ // 2⏎"json" }` is `with { type /* 1 */: "json", // 2 }`, as for Prettier.
              return null;
            }
            break matched;
          }
          default:
            return null;
        }
        if (prop.kind() === PropKind.Init) {
          const expr = prop.value();
          if (expr === null) return null;
          rightSide = this.cx.ownerOfExpr(expr);
        } else {
          return null;
        }
        break matched;
      }
      const init = member.init();
      if (init === null) return null;
      rightSide = this.cx.ownerOfExpr(init);
    }
    return [rightSide, 1];
  }

  /**
   * oxfmt keeps a comment between the two sides of a declarator, an assignment, a property or a type alias on the
   * same side of the operator. Prettier attaches it to one of the sides without looking at the operator.
   *
   * ```js
   * const a /* 1 * / = /* 2 * / // 3
   *   // 4
   *   b;
   * ```
   *
   * - 1 is before the operator, on the line of the left side. It trails the left side.
   * - 2 and 3 are after the operator, on its line, and the last of them is a line comment. They're dangling comments
   *   of `node`, and the printer writes them right after the operator. If one is a `prettier-ignore` comment, it
   *   applies to the right side.
   * - Every other comment leads the right side, and so does every comment after it.
   */
  handleCommentAroundAssignmentOperatorForOxfmt(this: Pinned<Rules>, node: AstNodes, ignoredNode: Ref<Owner | null>): Attachment | null {
    const leftSide = this.precedingNode;
    if (leftSide === null) return null;
    const followingNode = this.followingNode;
    if (followingNode === null) return null;
    const rightSideAndOperatorLen = this.rightSideAndOperatorLen(node);
    if (rightSideAndOperatorLen === null) return null;
    const [rightSide, operatorLen] = rightSideAndOperatorLen;
    if (!equalsOwner(followingNode, rightSide)) return null;
    const comment = this.context.comment;
    const comments = this.cx.commentsBetweenSameTokens(comment);
    const isAfterOperator = rulesPrevTokenEndsWith(this, ch("=")) || rulesPrevTokenEndsWith(this, ch(":"));
    // `type A = ( /* comment */ B | C);`, `a = ( /* comment */ b, c);`
    if (rulesPrevTokenEndsWith(this, ch("("))) {
      const isType = node.kind === AstNodesKind.TSTypeAliasDeclaration || node.kind === AstNodesKind.TSPropertySignature;
      return !isType ? Attachment.leading(rightSide) : null;
    }
    let beforeOperator: CommentsBetweenTokens;
    if (!isAfterOperator) {
      beforeOperator = comments;
    } else {
      const operatorStart = (comment.prevTokenEnd() - operatorLen) >>> 0;
      done2: {
        if (comments.firstId >= 1) {
          const previous = astCommentsComment(this.cx.file, comments.firstId - 1);
          if (previous.nextTokenStart() === operatorStart) {
            beforeOperator = this.cx.commentsBetweenSameTokens(previous);
            break done2;
          }
        }
        beforeOperator = new CommentsBetweenTokens(
          comments.firstId,
          /* endId */ comments.firstId,
          /* hasLineBreakBeforeOne */ false,
          /* firstWithoutLineBreakBefore */ null,
          /* lastWithoutLineBreakBefore */ null,
          /* firstThatEndsLineOfPrevToken */ null,
        );
      }
    }
    // `(a) // comment 1⏎// comment 2⏎= b`: oxfmt doesn't see a comment at the end of `a`'s line, because of the
    // `)`.
    const id = beforeOperator.firstThatEndsLineOfPrevToken;
    const comment2 = id !== null ? astCommentsComment(this.cx.file, id) : null;
    let comment3: CommentsComment | null;
    if (comment2 !== null) {
      let holds: boolean = false;
      if (leftSide.kind === OwnerKind.Node) {
        const expression = astNodesAsExpression(leftSide.value);
        if (expression !== null && expression.isParenthesized() && comment2.prevTokenEnd() > expression.span().end) holds = true;
      }
      comment3 = !holds ? comment2 : null;
    } else {
      comment3 = null;
    }
    let endOfTrailingComments: u32;
    if (comment3 !== null && comment3.isMultilineBlock()) {
      endOfTrailingComments = beforeOperator.firstId;
    } else {
      if (comment3 !== null) endOfTrailingComments = (comment3.id + 1) >>> 0;
      else if (comment3 === null && beforeOperator.hasLineBreakBeforeOne) endOfTrailingComments = beforeOperator.firstId;
      else endOfTrailingComments = beforeOperator.endId;
    }
    if (comment.id < endOfTrailingComments) return Attachment.trailing(leftSide);
    if (!isAfterOperator || endOfTrailingComments < beforeOperator.endId) return Attachment.leading(rightSide);
    const firstThatEndsLineOfPrevToken = comments.firstThatEndsLineOfPrevToken;
    if (firstThatEndsLineOfPrevToken !== null) {
      const last = astCommentsComment(this.cx.file, firstThatEndsLineOfPrevToken);
      if (last.isLine() && comment.id <= last.id) {
        if (this.context.isIgnoreComment) ignoredNode.value = rightSide;
        return Attachment.dangling({ kind: OwnerKind.Node, value: node });
      }
    }
    return Attachment.leading(rightSide);
  }

  /**
   * `a = (b /* comment * /);` is `a = b; /* comment * /` for oxfmt. The parentheses aren't printed, so the comment
   * ends up before the `;`, and oxfmt moves every comment before a `;` to after it. Prettier prints
   * `a = b /* comment * /;`
   *
   * Same at the end of a chain of assignments and arrow functions, in a declaration, a class property, after
   * `return` and after `export default`: `a = b = () => (c /* comment * /);`
   */
  handleCommentInDroppedParenthesesForOxfmt(this: Pinned<Rules>): Attachment | null {
    if (this.followingNode !== null || this.context.isIgnoreComment) return null;
    const precedingNode = this.precedingNode;
    if (precedingNode === null) return null;
    if (precedingNode.kind !== OwnerKind.Node) return null;
    const precedingNode2 = precedingNode.value;
    let child = precedingNode2;
    // The node that ends with the `;`, and whether a sequence or assignment there is printed in parentheses.
    let terminatedNode: AstNodes;
    let getsParentheses: boolean | null;
    outer: for (;;) {
      const wholeExpression = astNodesAsExpression(child);
      if (wholeExpression === null) return null;
      // Type cast parentheses are kept.
      if (!equalsOwner(this.cx.ownerOfExpr(wholeExpression), { kind: OwnerKind.Node, value: child })) return null;
      let parent = astNodesParent(child);
      while (
        parent.kind === AstNodesKind.ChainExpression ||
        parent.kind === AstNodesKind.FunctionBody ||
        (parent.kind === AstNodesKind.ExpressionStatement && parent.value.kind === ExpressionStatementKind.ArrowBody)
      ) {
        parent = astNodesParent(parent);
      }
      const astNodes = parent as AstNodes;
      switch (astNodes.kind) {
        case AstNodesKind.AssignmentExpression: {
          const right = rulesRightOfAssignment(this, parent);
          if (right !== null && equalsOwner(right, { kind: OwnerKind.Node, value: child })) break;
          return null;
        }
        case AstNodesKind.ArrowFunctionExpression: {
          const func = astNodes.value;
          if (
            equalsOwner(rulesBodyOfArrow(this, func), { kind: OwnerKind.Node, value: child }) &&
            !keepsParenthesesAsArrowBody(wholeExpression)
          )
            break;
          return null;
        }
        case AstNodesKind.ExpressionStatement:
        case AstNodesKind.ExportDefaultDeclaration:
          terminatedNode = parent;
          getsParentheses = false;
          break outer;
        case AstNodesKind.VariableDeclarator: {
          const declarator = astNodes.value;
          const declaratorParent = declarator.parent();
          if (declaratorParent.kind === NodeKind.Stmt) {
            const statement = declaratorParent.value;
            if (!isInHeadOfFor(statement)) {
              const kind = statement.kind();
              if (kind.kind === StmtKindTag.Var && kind.value.last(VarDecl)?.eq(declarator) === true) {
                terminatedNode = stmtAsAstNodes(statement);
                getsParentheses = true;
                break outer;
              }
            }
          }
          return null;
        }
        case AstNodesKind.ReturnStatement:
          if (!equalsAstNodes(child, precedingNode2)) {
            // The parentheses around the whole argument are kept.
            terminatedNode = parent;
            getsParentheses = null;
            break outer;
          }
          return null;
        case AstNodesKind.PropertyDefinition:
        case AstNodesKind.AccessorProperty:
          terminatedNode = parent;
          getsParentheses = null;
          break outer;
        default:
          return null;
      }
      child = parent as AstNodes;
    }
    const wholeExpression = astNodesAsExpression(child);
    if (wholeExpression === null) return null;
    if (getsParentheses !== null && keepsCommentInParentheses(wholeExpression, getsParentheses)) return null;
    return Attachment.trailing({ kind: OwnerKind.Node, value: terminatedNode });
  }

  /**
   * For oxfmt a comment that looks like a type cast is never a trailing comment: `var a /** @type {T} * /, b;` is
   * `var a, /** @type {T} * / b;`. For Prettier only one at the end of its line leads what follows it.
   *
   * This doesn't apply where oxfmt has dedicated code for the comments between two nodes. See
   * `hasOrdinaryTrailingCommentsForOxfmt`.
   *
   * `a ? b : /** @type {T} * / (c).d ?? e` is `a ? b : (/** @type {T} * / (c).d ?? e)` for oxfmt: a type cast comment
   * stays directly before its parentheses. For Prettier it leads `(c).d ?? e`, so it's printed before the
   * parentheses added around that expression: `a ? b : /** @type {T} * / ((c).d ?? e)`
   */
  handleClosureTypeCastCommentsForOxfmt(this: Pinned<Rules>): Attachment | null {
    if (!commentLooksLikeTypeCast(this.context.comment)) return null;
    const followingNode = this.followingNode;
    if (followingNode === null) return null;
    const openParen = this.context.comment.nextTokenStart();
    const expr = followingNode.kind === OwnerKind.Node && this.cx.isCastParen(openParen) ? astNodesAsExpression(followingNode.value) : null;
    let expr2: Expr | null;
    if (expr !== null) {
      const iterator = pinned(ExpressionLeftSide.from(expr).iter());
      let found: Expr | null = null;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        const expr = next.expr;
        const ref: Gc<Ref<Lasting<Span[]>>> = new Ref<Lasting<Span[]>>(expr.parens());
        let holds: boolean = false;
        for (;;) {
          const left = ref.value;
          if (left.length === 0) break;
          ref.value = subarray(left, 1);
          if (left[0].start === openParen) {
            holds = true;
            break;
          }
        }
        if (holds) {
          found = expr;
          break;
        }
      }
      expr2 = found;
    } else {
      expr2 = null;
    }
    const castParentheses: Owner | null = expr2 !== null ? { kind: OwnerKind.CastParens, first: expr2, second: openParen } : null;
    if (castParentheses !== null) return Attachment.leading(castParentheses);
    if (castParentheses === null) {
      if (rulesNextTokenStartsWith(this, ch("}"))) {
        // `import { a, /** @type {T} */ } from "b"`: no node follows the last specifier.
        const owner = this.precedingNode;
        if (
          owner !== null &&
          owner.kind === OwnerKind.Node &&
          (owner.value.kind === AstNodesKind.ImportSpecifier || owner.value.kind === AstNodesKind.ExportSpecifier)
        ) {
          const owner2 = this.precedingNode;
          return owner2 !== null ? Attachment.trailing(owner2) : null;
        }
      }
    }
    // A comment directly before the following node leads it anyway, together with the comments before it.
    return !rulesIsDirectlyBefore(this, followingNode) && this.hasOrdinaryTrailingCommentsForOxfmt()
      ? Attachment.leading(followingNode)
      : null;
  }

  /**
   * True if oxfmt prints the comments between the preceding and following nodes as trailing comments of the first
   * and leading comments of the second, as it does between list elements. Between the sides of `a = b` or the
   * operands of `a ? b : c`, it has dedicated code to place them.
   */
  hasOrdinaryTrailingCommentsForOxfmt(this: Pinned<Rules>): boolean {
    if (this.precedingNode === null) return false;
    if (rulesNextTokenStartsWith(this, ch(","))) {
      // `function f(a /* comment */,): void {}`
      const followingNode = this.followingNode;
      return !(
        followingNode !== null &&
        followingNode.kind === OwnerKind.Node &&
        (followingNode.value.kind === AstNodesKind.TSTypeAnnotation || followingNode.value.kind === AstNodesKind.FunctionBody)
      );
    }
    const enclosingNode2 = this.enclosingNode;
    if (!(enclosingNode2 !== null && enclosingNode2.kind === OwnerKind.Node)) {
      const holds =
        this.enclosingNode === null &&
        this.precedingNode !== null &&
        this.precedingNode.kind === OwnerKind.Node &&
        astNodesRaw(this.precedingNode.value).kind === NodeKind.Stmt;
      if (!holds) return false;
      const owner = this.followingNode;
      return owner !== null && owner.kind === OwnerKind.Node && astNodesRaw(owner.value).kind === NodeKind.Stmt;
    }
    const enclosingNode = enclosingNode2.value;
    switch (enclosingNode.kind) {
      case AstNodesKind.Program:
      case AstNodesKind.BlockStatement:
      case AstNodesKind.FunctionBody:
      case AstNodesKind.StaticBlock:
      case AstNodesKind.TSModuleBlock: {
        const owner = this.precedingNode;
        if (!(owner !== null && owner.kind === OwnerKind.Node && astNodesRaw(owner.value).kind === NodeKind.Stmt)) return false;
        const owner2 = this.followingNode;
        return owner2 !== null && owner2.kind === OwnerKind.Node && astNodesRaw(owner2.value).kind === NodeKind.Stmt;
      }
      case AstNodesKind.SwitchCase: {
        const owner = this.followingNode;
        const x = owner !== null && owner.kind === OwnerKind.Node && astNodesRaw(owner.value).kind === NodeKind.Stmt;
        return (
          x &&
          !(
            this.followingNode !== null &&
            this.followingNode.kind === OwnerKind.Node &&
            this.followingNode.value.kind === AstNodesKind.BlockStatement
          )
        );
      }
      case AstNodesKind.ComputedMemberExpression:
        // `a[b] /* comment */ [c]`
        return rulesPrevTokenEndsWith(this, ch("]"));
      case AstNodesKind.SequenceExpression:
      case AstNodesKind.BinaryExpression:
      case AstNodesKind.LogicalExpression:
      case AstNodesKind.PrivateInExpression:
      case AstNodesKind.StaticMemberExpression:
      case AstNodesKind.PrivateFieldExpression:
      case AstNodesKind.TSTypeAssertion:
      case AstNodesKind.AssignmentPattern:
      case AstNodesKind.AssignmentTargetWithDefault:
      case AstNodesKind.SwitchStatement:
      case AstNodesKind.ImportSpecifier:
      case AstNodesKind.ExportSpecifier:
      case AstNodesKind.TSEnumMember:
      case AstNodesKind.TSTypeParameter:
      case AstNodesKind.TSNamedTupleMember:
      case AstNodesKind.TSOptionalType:
      case AstNodesKind.TSIntersectionType:
      case AstNodesKind.TSIndexedAccessType:
      case AstNodesKind.TSTypeOperator:
      case AstNodesKind.TSTypePredicate:
      case AstNodesKind.TSTypeReference:
      case AstNodesKind.TSTypeQuery:
      case AstNodesKind.TSTemplateLiteralType:
      case AstNodesKind.TSInterfaceHeritage:
      case AstNodesKind.TSClassImplements:
      case AstNodesKind.TSInterfaceBody:
      case AstNodesKind.TSTypeLiteral:
      case AstNodesKind.JSXAttribute:
        return true;
      case AstNodesKind.TSImportType:
        // Also `import("a", { with /* comment */ : { .. } })`
        return (
          rulesNextTokenStartsWith(this, ch(")")) || rulesNextTokenStartsWith(this, ch(".")) || rulesNextTokenStartsWith(this, ch(":"))
        );
      case AstNodesKind.CallExpression: {
        const e = enclosingNode.value;
        // `a?.[b] /* comment */ ?.(c)`
        const holds =
          rulesNextTokenStartsWith(this, ch("?")) &&
          this.followingNode !== null &&
          this.followingNode.kind === OwnerKind.Node &&
          astNodesAsExpression(this.followingNode.value) !== null;
        if (!holds) return false;
        const callLike = e.asCallLike();
        return callLike !== null && !this.commentsStayAfterCallee(callLike.callee());
      }
      case AstNodesKind.ExportAllDeclaration: {
        const followingNode = this.followingNode;
        if (followingNode !== null && followingNode.kind === OwnerKind.Name) return true;
        return false;
      }
      case AstNodesKind.ObjectProperty: {
        const prop = enclosingNode.value;
        return prop.func() === null;
      }
      case AstNodesKind.AssignmentTargetPropertyProperty: {
        const prop = enclosingNode.value;
        return prop.func() === null;
      }
      case AstNodesKind.BindingProperty:
        return true;
      case AstNodesKind.PropertyDefinition:
      case AstNodesKind.AccessorProperty:
        return rulesNextTokenStartsWith(this, ch("=")) || rulesNextTokenStartsWith(this, ch("]"));
      case AstNodesKind.FormalParameter: {
        const owner = this.precedingNode;
        return !(owner !== null && owner.kind === OwnerKind.Node && owner.value.kind === AstNodesKind.Decorator);
      }
      case AstNodesKind.TSMappedType:
        return !rulesNextTokenStartsWith(this, ch("}"));
      case AstNodesKind.TSConditionalType: {
        const kind = enclosingNode.value.kind();
        if (kind.kind === TypeKindTag.Cond) {
          const extends_ = kind.extends_;
          if (this.followingNode !== null && equalsOwner(this.followingNode, this.cx.ownerOfType(extends_))) return true;
        }
        return false;
      }
      case AstNodesKind.ForInStatement:
      case AstNodesKind.ForOfStatement: {
        // `class A /* comment */ extends B {}`
        const owner = this.precedingNode;
        return owner !== null && owner.kind === OwnerKind.Node && astNodesRaw(owner.value).kind === NodeKind.Stmt;
      }
      case AstNodesKind.Class: {
        const owner = this.precedingNode;
        const holds =
          !(owner !== null && owner.kind === OwnerKind.Node && owner.value.kind === AstNodesKind.Decorator) &&
          this.followingNode !== null &&
          this.followingNode.kind === OwnerKind.Node &&
          astNodesAsExpression(this.followingNode.value) !== null;
        return holds;
      }
      case AstNodesKind.TSInterfaceDeclaration: {
        const followingNode = this.followingNode;
        if (
          followingNode !== null &&
          followingNode.kind === OwnerKind.Node &&
          followingNode.value.kind === AstNodesKind.TSInterfaceHeritage
        )
          return true;
        return false;
      }
      case AstNodesKind.ImportDeclaration:
      case AstNodesKind.ExportNamedDeclaration:
        return rulesPrevTokenEndsWith(this, ch("}")) || rulesPrevTokenEndsWith(this, ch(","));
      case AstNodesKind.TSModuleDeclaration:
      case AstNodesKind.TSImportEqualsDeclaration:
        return rulesNextTokenStartsWith(this, ch(".")) || rulesNextTokenStartsWith(this, ch("="));
      default:
        return false;
    }
  }

  /**
   * `a as // comment⏎T`: for oxfmt a comment after `as` or `satisfies` leads the type. For Prettier this one trails
   * `a`.
   */
  handleCommentAfterCastOperatorForOxfmt(this: Pinned<Rules>, e: Expr): Attachment | null {
    const kind = e.kind();
    if (!(kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.Satisfies)) return null;
    const expr = kind.expr;
    const isAfterOperator = this.context.comment.prevTokenEnd() > expr.outerSpan().end;
    const attachment =
      isAfterOperator && !e.isAngleBracketAssertion()
        ? this.followingNode !== null
          ? Attachment.leading(this.followingNode)
          : null
        : undefined;
    if (attachment === undefined) return null;
    return attachment;
  }

  /**
   * `((/* comment * / a), b);` is `/* comment * / (a, b);` for oxfmt: the comment leads the sequence, so it's printed
   * before the parentheses added around the sequence. For Prettier it leads `a`: `(/* comment * / a, b);`
   *
   * This doesn't apply after `return` and `throw`: `return ((/* comment * / a), b);` is
   * `return (/* comment * / a, b);`
   *
   * A `prettier-ignore` comment there ignores nothing.
   */
  handleSequenceExpressionLeadingCommentForOxfmt(this: Pinned<Rules>, sequence: AstNodes): Attachment | null {
    if (this.precedingNode === null && this.followingNode !== null) {
      const astNodes = astNodesParent(sequence);
      if (!(astNodes.kind === AstNodesKind.ReturnStatement || astNodes.kind === AstNodesKind.ThrowStatement)) {
        const base = Attachment.leading({ kind: OwnerKind.Node, value: sequence });
        return new Attachment(base.owner, base.placement, base.marker, /* isUnignored */ true, base.ignoresOwner);
      }
    }
    return null;
  }

  /**
   * `if (a) return // comment⏎;`: the `;` ends both statements. For Prettier the comment trails the `if` statement.
   * For oxfmt it trails the `return` or `throw` statement, which prints it as text that has to fit on the line:
   *
   * ```js
   * if (a)
   *   return; // a comment that doesn't fit after `if (a) return;`
   * ```
   */
  handleCommentBeforeSemicolonOfReturnForOxfmt(this: Pinned<Rules>): Attachment | null {
    const precedingNode = this.precedingNode;
    if (precedingNode === null) return null;
    const comment = this.context.comment;
    if (precedingNode.kind !== OwnerKind.Node) return null;
    const node = precedingNode.value;
    const nodeRaw = astNodesRaw(node);
    if (nodeRaw.kind !== NodeKind.Stmt) return null;
    let statement = nodeRaw.value;
    if (comment.hasNewlineBefore() || this.context.isIgnoreComment || this.cx.spanOf(precedingNode).end < comment.span().end) return null;
    for (;;) {
      const kind = statement.kind();
      let stmt: Stmt;
      switch (kind.kind) {
        case StmtKindTag.If: {
          const yes = kind.yes;
          const no = kind.no;
          stmt = no ?? yes;
          break;
        }
        case StmtKindTag.For:
          stmt = kind.body;
          break;
        case StmtKindTag.ForIn:
          stmt = kind.body;
          break;
        case StmtKindTag.ForOf:
          stmt = kind.body;
          break;
        case StmtKindTag.While:
          stmt = kind.body;
          break;
        case StmtKindTag.With:
          stmt = kind.body;
          break;
        case StmtKindTag.Labeled:
          stmt = kind.body;
          break;
        case StmtKindTag.Return:
        case StmtKindTag.Throw:
          return Attachment.trailing({ kind: OwnerKind.Node, value: stmtAsAstNodes(statement) });
        default:
          return null;
      }
      statement = stmt;
    }
  }

  /**
   * `x = a ? b : (c // comment⏎);` is `x = a ? b : c; // comment` for oxfmt: the comment trails the whole
   * conditional expression, so it doesn't force it to break. For Prettier it trails `c`. A `prettier-ignore` comment
   * on the line of `c` still applies to `c`.
   */
  handleCommentAfterAlternateForOxfmt(this: Pinned<Rules>, ignoredNode: Ref<Owner | null>): Attachment | null {
    const enclosingNode = this.enclosingNode;
    if (!(
      enclosingNode !== null &&
      enclosingNode.kind === OwnerKind.Node &&
      enclosingNode.value.kind === AstNodesKind.ConditionalExpression
    ))
      return null;
    const conditional = enclosingNode.value.value;
    const it = this.precedingNode;
    if (it === null) return null;
    const kind = conditional.kind();
    const owner = kind.kind === ExprKindTag.Cond && equalsOwner(it, this.cx.ownerOfExpr(kind.no)) ? it : null;
    if (owner === null) return null;
    if (this.followingNode !== null) return null;
    // `a ? <b /> : c ? d : (e // comment⏎)`: next to JSX the parentheses are kept.
    let outermost = conditional;
    for (;;) {
      const outermostParent = outermost.parent();
      if (outermostParent.kind !== NodeKind.Expr) break;
      const parent = outermostParent.value;
      const kind = parent.kind();
      if (!(kind.kind === ExprKindTag.Cond && kind.no.eq2(outermost))) break;
      outermost = parent;
    }
    if (isJsxConditionalChain(outermost)) return null;
    if (this.context.isIgnoreComment && !this.context.comment.hasNewlineBefore()) ignoredNode.value = owner;
    return Attachment.trailing({ kind: OwnerKind.Node, value: { kind: AstNodesKind.ConditionalExpression, value: conditional } });
  }

  /**
   * oxfmt keeps the two comments in their order: both lead `b`. For Prettier the second one trails `a`, so it's
   * printed first.
   *
   * ```js
   * a
   *   // comment 1
   *   + // comment 2
   *   b;
   * ```
   */
  handleCommentAfterBinaryOperatorForOxfmt(this: Pinned<Rules>, e: Expr): Attachment | null {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Binary) return null;
    const { op, left } = kind;
    const right = this.followingNode;
    if (right === null) return null;
    const comment = this.context.comment;
    const firstAfterOperator = this.cx.commentsBetweenSameTokens(comment).firstId;
    if (firstAfterOperator < 1) return null;
    const lastBeforeOperator = astCommentsComment(this.cx.file, firstAfterOperator - 1);
    const operatorEnd = (lastBeforeOperator.nextTokenStart() + (binOpAsStr(op).length >>> 0)) >>> 0;
    return left.outerSpan().end <= lastBeforeOperator.span().start &&
      operatorEnd === comment.prevTokenEnd() &&
      this.cx.commentsBetweenSameTokens(lastBeforeOperator).hasLineBreakBeforeOne
      ? Attachment.leading(right)
      : null;
  }

  /**
   * For oxfmt a comment between a variable and its type leads the type if the variable has a value. Without a value,
   * a comment that ends its line trails the variable. For Prettier it always leads the type.
   *
   * ```ts
   * const a// comment 1
   * : T = 1;
   * let b: T; // comment 2, which was after `b`
   * ```
   */
  handleCommentBeforeTypeAnnotationOfVariableForOxfmt(this: Pinned<Rules>): Attachment | null {
    const enclosingNode = this.enclosingNode;
    if (!(enclosingNode !== null && enclosingNode.kind === OwnerKind.Node && enclosingNode.value.kind === AstNodesKind.VariableDeclarator))
      return null;
    const declarator = enclosingNode.value.value;
    const it = this.followingNode;
    if (!(it !== null && it.kind === OwnerKind.Node && it.value.kind === AstNodesKind.TSTypeAnnotation)) return null;
    const init = declarator.init();
    const textPosition = this.context.textPosition;
    if (init !== null) return Attachment.leading(it);
    if (init === null && textPosition === TextPosition.EndOfLine) {
      const precedingNode = this.precedingNode;
      return precedingNode !== null ? Attachment.trailing(precedingNode) : null;
    }
    return null;
  }

  /**
   * oxfmt moves the comment to its own line before `c`. For Prettier it trails `a || b` and stays where it is.
   *
   * ```js
   * a ||
   *   b || // comment
   *   (c || d);
   * ```
   *
   * This only applies if both sides use the same operator as the whole expression.
   */
  handleCommentBeforeParenthesizedLogicalExpressionForOxfmt(this: Pinned<Rules>, e: Expr): Attachment | null {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Binary) return null;
    const { op, left, right } = kind;
    return left.binaryOp() === op &&
      this.precedingNode !== null &&
      equalsOwner(this.precedingNode, { kind: OwnerKind.Node, value: { kind: AstNodesKind.LogicalExpression, value: left } }) &&
      right.binaryOp() === op &&
      this.followingNode !== null &&
      equalsOwner(this.followingNode, { kind: OwnerKind.Node, value: { kind: AstNodesKind.LogicalExpression, value: right } })
      ? Attachment.leading({ kind: OwnerKind.Node, value: { kind: AstNodesKind.LogicalExpression, value: right } })
      : null;
  }

  /**
   * `@a export // comment⏎class B {}` and `@a class // comment⏎B {}` stay as they are for oxfmt: the comment leads
   * the class or its name. For Prettier it trails `@a`.
   */
  handleCommentAfterKeywordOfDecoratedClassForOxfmt(this: Pinned<Rules>): Attachment | null {
    const enclosingNode = this.enclosingNode;
    if (enclosingNode === null) return null;
    if (!(enclosingNode.kind === OwnerKind.Node && enclosingNode.value.kind === AstNodesKind.Class)) return null;
    const class_ = enclosingNode.value.value;
    const node = enclosingNode.value;
    const iterator: Pinned<Iter<Modifier>> = class_.modifiers().iter();
    let lastDecorator2: Expr | null = null;
    for (let next: Modifier | null = iterator.nextBack(Modifier); next !== null; next = iterator.nextBack(Modifier)) {
      const decorator = next.decorator();
      if (decorator !== null) {
        lastDecorator2 = decorator;
        break;
      }
    }
    if (lastDecorator2 === null) return null;
    const lastDecorator = astNodesSpan({ kind: AstNodesKind.Decorator, value: lastDecorator2 });
    const comment = this.context.comment;
    const keyword = class_.keywordSpan();
    if (comment.prevTokenEnd() === keyword.end) {
      const followingNode = this.followingNode;
      return followingNode !== null ? Attachment.leading(followingNode) : null;
    }
    if (comment.prevTokenEnd() <= lastDecorator.end || keyword.start < comment.span().end) return null;
    const parent = astNodesParent(node);
    const isAfterExport =
      lastDecorator.end <= astNodesSpan(parent).start &&
      (parent.kind === AstNodesKind.ExportNamedDeclaration || parent.kind === AstNodesKind.ExportDefaultDeclaration);
    return isAfterExport ? Attachment.leading({ kind: OwnerKind.Node, value: node }) : null;
  }

  /**
   * `@a private /* comment * / readonly b;`. oxfmt prints `@a private readonly /* comment * / b;`: the comment leads
   * the name. For Prettier a keyword is in the way, so it trails `@a`.
   */
  handleCommentAfterModifierForOxfmt(this: Pinned<Rules>): Attachment | null {
    const it = this.precedingNode;
    if (!(it !== null && it.kind === OwnerKind.Node && it.value.kind === AstNodesKind.Decorator)) return null;
    const followingNode = this.followingNode;
    if (!(followingNode !== null && !(followingNode.kind === OwnerKind.Node && followingNode.value.kind === AstNodesKind.Decorator)))
      return null;
    const comment = this.context.comment;
    if (comment.prevTokenEnd() !== this.cx.spanOf(it).end) return Attachment.leading(followingNode);
    // `@a /*⏎ comment⏎ */ b;` is `@a /*⏎ comment⏎ */⏎b;`: the comment trails `@a`, and its line breaks break the
    // line after the decorators. For Prettier it leads `b`. A comment on its own line trails `@a` too, no matter
    // what `@a` decorates. For Prettier, one before a parameter leads the parameter.
    const textPosition = this.context.textPosition;
    let isTrailing: boolean;
    switch (textPosition) {
      case TextPosition.OwnLine:
        isTrailing = true;
        break;
      case TextPosition.EndOfLine:
        isTrailing = false;
        break;
      default:
        isTrailing = comment.isMultilineBlock();
        break;
    }
    return isTrailing ? Attachment.trailing(it) : null;
  }

  /**
   * oxfmt leaves a comment between a callee and the `(`, the `?.` or the `<` after it where it is. Prettier moves
   * most of them to the first argument.
   *
   * ```js
   * a // comment
   * (b);
   * ```
   *
   * After some callees, such as `new A` without type arguments and `a[b]`, the comment is attached by its position
   * in the line, on both sides of the `(`: `new A( // comment⏎b)` is `new A(b); // comment`.
   */
  handleCallExpressionCommentsForOxfmt(this: Pinned<Rules>, e: Expr): Attachment | null {
    if (e.kind().kind === ExprKindTag.Call) {
      const attachment = this.handleCommentBeforeLinkInParenthesesForOxfmt();
      if (attachment !== null) return attachment;
    }
    const call = e.asCallLike();
    if (call === null) return null;
    const callee = call.callee();
    const staysAfterCallee = this.commentsStayAfterCallee(callee);
    if (staysAfterCallee && this.context.comment.prevTokenEnd() === callee.outerSpan().end)
      return Attachment.trailing(this.cx.ownerOfExpr(callee));
    // `a?. /* comment */ ()`
    if (call.isOptional() && rulesPrevTokenEndsWith(this, ch("."))) {
      const followingNode = this.followingNode;
      if (followingNode === null) return Attachment.dangling(this.cx.ownerOfExpr(e));
      if (followingNode !== null && staysAfterCallee) return Attachment.leading(followingNode);
    }
    const attachment =
      staysAfterCallee && this.context.textPosition === TextPosition.EndOfLine ? rulesHandleCallExpressionComments(this, e) : undefined;
    if (attachment === undefined) return null;
    return attachment;
  }

  /**
   * oxfmt moves a comment out of the empty parentheses of a call if something follows the call, unless the comments
   * after the callee stay where they are (see `Rules.handleCallExpressionCommentsForOxfmt`).
   *
   * ```js
   * new A /* comment * /().b; // from `new A(/* comment * /).b`
   * a<T> /* comment * /() + c; // from `a<T>(/* comment * /) + c`
   * ```
   */
  handleCommentInEmptyArgumentsForOxfmt(this: Pinned<Rules>, e: Expr): Attachment | null {
    const call = e.asCallLike();
    if (call === null) return null;
    const isEmpty = call.typeArgs().isEmpty(TypeNode);
    let beforeParenthesis: Owner;
    if (!isEmpty) {
      beforeParenthesis = {
        kind: OwnerKind.Node,
        value: { kind: AstNodesKind.TSTypeParameterInstantiation, value: { kind: NodeKind.Expr, value: e } },
      };
    } else {
      if (isEmpty && this.commentsStayAfterCallee(call.callee())) return null;
      beforeParenthesis = this.cx.ownerOfExpr(call.callee());
    }
    return this.hasFollowingNode({ kind: NodeKind.Expr, value: e }) ? Attachment.trailing(beforeParenthesis) : null;
  }

  commentsStayAfterCallee(this: Pinned<Rules>, callee: Expr): boolean {
    "use inline";
    return commentsStayAfterCalleeForOxfmt(callee, call => this.isLinkOfMemberChain(call));
  }

  /**
   * True if `e` is printed as a link of a member chain, meaning it's the `a()` of `a().b()`, `a().b.c()` or
   * `a()().b()`.
   */
  isLinkOfMemberChain(this: Pinned<Rules>, e: Expr): boolean {
    return answerForAncestorsFind(new ToIsLinkOfMemberChainOfAttachContext(this.cx), e, e2 => {
      const parent2 = e2.parent();
      if (parent2.kind !== NodeKind.Expr) return new ThrownBool(false);
      const parent = parent2.value;
      const kind = parent.kind();
      switch (kind.kind) {
        case ExprKindTag.Dot:
        case ExprKindTag.NonNull:
          return parent;
        case ExprKindTag.Index:
          if (kind.obj.eq2(e2)) return parent;
          break;
        case ExprKindTag.Call: {
          const call = kind.value;
          if (call.callee().eq2(e2)) {
            const tag = e2.tag();
            if (tag === ExprTag.Dot || tag === ExprTag.Index) return new ThrownBool(true);
            return parent;
          }
          break;
        }
      }
      return new ThrownBool(false);
    });
  }

  /**
   * `(/* comment * / a.b)(c).d()` is `/* comment * / a.b(c).d()` for oxfmt: the comment leads `a`, the first thing
   * that's printed after it. For Prettier it leads `a.b`, so it's printed before the `.b`.
   */
  handleCommentBeforeLinkInParenthesesForOxfmt(this: Pinned<Rules>): Attachment | null {
    const followingNode = this.followingNode;
    if (!(followingNode !== null && this.precedingNode === null)) return null;
    if (followingNode.kind !== OwnerKind.Node) return null;
    const followingNode2 = followingNode.value;
    const chain = astNodesAsExpression(followingNode2);
    if (chain === null) return null;
    const lastStartOfChain = this.cx.lastStartOfChain;
    if (lastStartOfChain !== null) {
      const [lastChain, start] = lastStartOfChain;
      if (lastChain.eq2(chain)) return Attachment.leading(start);
    }
    let first = chain;
    // An optional chain keeps its parentheses, and so does a type cast.
    outer: while (!first.isChainRoot() && this.cx.ownerOfExpr(first).kind !== OwnerKind.CastParens) {
      const kind = first.kind();
      switch (kind.kind) {
        case ExprKindTag.Dot:
          first = kind.obj;
          break;
        case ExprKindTag.Index:
          first = kind.obj;
          break;
        case ExprKindTag.NonNull:
          first = kind.value;
          break;
        case ExprKindTag.Call:
          first = kind.value.callee();
          break;
        default:
          break outer;
      }
    }
    const start = this.cx.ownerOfExpr(first);
    this.cx.lastStartOfChain = [chain, start];
    return Attachment.leading(start);
  }

  /**
   * oxfmt leaves a comment on its own line in a member access where it is. Prettier moves it before the object.
   *
   * ```js
   * a
   *   // comment 1
   *   .b
   * // comment 2
   * [c];
   * ```
   *
   * Comment 1 leads the name `b`, as it does by its position. Comment 2 would lead `c`, inside the brackets.
   *
   * oxfmt takes the comments before the first `[` in the text of the member access. So with a `[` in the object,
   * comment 2 does lead `c`: `a[b]⏎// comment 2⏎[c]` is `a[b][⏎  // comment 2⏎  c⏎]`.
   */
  handleMemberExpressionCommentsForOxfmt(this: Pinned<Rules>, node: AstNodes): Attachment | null {
    const attachment = this.handleCommentBeforeLinkInParenthesesForOxfmt();
    if (attachment !== null) return attachment;
    if (node.kind !== AstNodesKind.ComputedMemberExpression) return null;
    const e = node.value;
    const prevTokenEnd = this.context.comment.prevTokenEnd();
    const object2 = e.object();
    if (object2 === null) return null;
    const isBeforeBracket = prevTokenEnd <= object2.outerSpan().end || (e.isOptional() && rulesPrevTokenEndsWith(this, ch(".")));
    const beforeComment = Span.new(e.span().start, prevTokenEnd);
    // A comment that looks like a type cast never trails the object.
    return (this.context.textPosition === TextPosition.OwnLine || commentLooksLikeTypeCast(this.context.comment)) &&
      isBeforeBracket &&
      this.precedingNode !== null &&
      !this.cx.hasBracketIn(beforeComment)
      ? Attachment.dangling({ kind: OwnerKind.Node, value: node })
      : null;
  }

  /**
   * For oxfmt every comment between a tag and its template leads the template. For Prettier one that ends its line
   * trails the tag.
   *
   * ```js
   * a /* comment * /
   * `b`;
   * ```
   */
  handleTaggedTemplateCommentsForOxfmt(this: Pinned<Rules>): Attachment | null {
    "use inline";
    const it = this.followingNode;
    return it !== null && it.kind === OwnerKind.Node && it.value.kind === AstNodesKind.TemplateLiteral ? Attachment.leading(it) : null;
  }

  /**
   * For oxfmt a hole in an array is a node that prints no comments. A comment after a hole, or directly before its
   * comma, is attached to the next element, or stays at the end of the array. For Prettier it can trail the element
   * before the hole.
   *
   * ```js
   * [a, , /* comment * /];
   * [a, , /* comment * / b];
   * ```
   */
  handleArrayHoleCommentsForOxfmt(this: Pinned<Rules>, array: Expr): Attachment | null {
    const kind = array.kind();
    if (kind.kind !== ExprKindTag.Array) return null;
    const elements = kind.value;
    const comment = this.context.comment;
    const precedingNode = this.precedingNode;
    const precedingEnd = precedingNode !== null ? this.cx.spanOf(precedingNode).end : 0;
    // The elements between the preceding node and the token after the comment. An array can be long, and each of
    // its elements can have a comment.
    let first: Expr | null;
    if (precedingEnd >= 1) {
      const lastByte = precedingEnd - 1;
      first = elements.after(lastByte, Expr);
    } else {
      first = elements.first(Expr);
    }
    const iterator: Pinned<Successors<Expr>> = new Successors<Expr>(first, it => elements.after(it.span().start, Expr));
    let found: boolean = false;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (!(next.span().start <= comment.nextTokenStart())) break;
      if (!next.isMissing()) continue;
      const comma = next.span().start;
      if (comma < comment.span().start || (comma === comment.nextTokenStart() && this.context.textPosition !== TextPosition.EndOfLine)) {
        found = true;
        break;
      }
    }
    const attachment = found
      ? this.followingNode !== null
        ? Attachment.leading(this.followingNode)
        : Attachment.dangling({ kind: OwnerKind.Node, value: { kind: AstNodesKind.ArrayExpression, value: array } })
      : null;
    return attachment;
  }

  /**
   * `<a {/* prettier-ignore * / ...b   .c} />`. oxfmt prints `<a {/* prettier-ignore * / ...b.c} />`: a comment before
   * the dots ignores nothing. Prettier copies the `b   .c`.
   */
  handleIgnoreCommentInJsxSpreadForOxfmt(this: Pinned<Rules>): Attachment | null {
    const argument = this.followingNode;
    if (argument === null) return null;
    if (this.context.isIgnoreComment) {
      const base = Attachment.leading(argument);
      return new Attachment(base.owner, base.placement, base.marker, /* isUnignored */ true, base.ignoresOwner);
    }
    return null;
  }

  /**
   * A comment between the `/` and the `>` of a tag with attributes. oxfmt doesn't indent it like the attributes. For
   * Prettier it trails the last attribute. `<a b="c" /⏎// comment⏎>` is printed as
   *
   * ```jsx
   * <a
   *   b="c"
   * // comment
   * />
   * ```
   */
  handleCommentAfterSlashOfJsxTagForOxfmt(this: Pinned<Rules>, openingElement: AstNodes): Attachment | null {
    const precedingNode = this.precedingNode;
    const isAfterAttribute =
      precedingNode !== null &&
      precedingNode.kind === OwnerKind.Node &&
      (precedingNode.value.kind === AstNodesKind.JSXAttribute || precedingNode.value.kind === AstNodesKind.JSXSpreadAttribute);
    if (isAfterAttribute && rulesPrevTokenEndsWith(this, ch("/"))) {
      const base = Attachment.dangling({ kind: OwnerKind.Node, value: openingElement });
      return new Attachment(base.owner, base.placement, base.marker, /* isUnignored */ true, base.ignoresOwner);
    }
    return null;
  }

  /**
   * `A<B,C> /* prettier-ignore * / | D`. oxfmt prints `A<B, C> /* prettier-ignore * / | D`: a comment after a member
   * of a union ignores that member only if it ends the line.
   */
  handleIgnoreCommentBeforeUnionOperatorForOxfmt(this: Pinned<Rules>): Attachment | null {
    const precedingNode = this.precedingNode;
    if (precedingNode === null) return null;
    if (this.context.isIgnoreComment && rulesNextTokenStartsWith(this, ch("|"))) {
      const base = Attachment.trailing(precedingNode);
      return new Attachment(base.owner, base.placement, base.marker, /* isUnignored */ true, base.ignoresOwner);
    }
    return null;
  }
}

/** `() => (a = b)`, `() => (a, b)`, `() => (<a />)` */
function keepsParenthesesAsArrowBody(body: Expr): boolean {
  "use inline";
  const kind = body.kind();
  if (kind.kind === ExprKindTag.Assign || kind.kind === ExprKindTag.Jsx || (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma))
    return true;
  return false;
}

/**
 * True if the parentheses at the end of `e` are printed, so the comment before the `)` stays inside them. That's the
 * case for a sequence or an assignment that's a variable's value, an arrow function's body or the right side of an
 * assignment. `getsParentheses` means `e` is in such a position.
 */
function keepsCommentInParentheses(e: Expr, getsParentheses: boolean): boolean {
  for (;;) {
    const kind = e.kind();
    if (e.binaryOp() === BinOp.Comma) return getsParentheses;
    if (kind.kind === ExprKindTag.Assign) {
      const value = kind.value;
      if (getsParentheses || value.binaryOp() === BinOp.Comma) return true;
    }
    if (kind.kind === ExprKindTag.Assign) {
      e = kind.value;
    } else {
      const func = exprArrowFunction(e);
      const fnBody = func !== null ? func.body() : null;
      if (fnBody !== null && fnBody.kind === FnBodyKind.Expr) {
        e = fnBody.value;
        getsParentheses = true;
      } else {
        return false;
      }
    }
  }
}

/** True if the only statement after `case` is a block, not counting empty statements. */
function isOnlyBlockOf(case_: Case): boolean {
  const left = pinned(case_.body().iter());
  let found: Stmt | null = null;
  for (let next = left.next(Stmt); next !== null; next = left.next(Stmt)) {
    if (next.tag() === StmtTag.Empty) continue;
    found = next;
    break;
  }
  if (!(found !== null && found.tag() === StmtTag.Block)) return false;
  let stmt: Stmt | null = null;
  for (let next = left.next(Stmt); next !== null; next = left.next(Stmt)) {
    if (next.tag() === StmtTag.Empty) continue;
    stmt = next;
    break;
  }
  return stmt === null;
}
