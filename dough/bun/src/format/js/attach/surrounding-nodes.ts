"use on demand";
"use among threads";
import { type Bytes, isAsciiBlank } from "../../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { type Aim, Ptr, aim, aimed } from "../../../../rust/pointers.ts";
import { Records, roomyRecords } from "../../../../rust/records.ts";
import { pinned, searchBy } from "../../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { ThrownBool } from "../../../common/records.ts";
import {
  type AstNodes,
  AstNodesKind,
  ExpressionStatementKind,
  astNodesAsExpression,
  astNodesParent,
  astNodesRaw,
  astNodesSpan,
  astNodesSpanWithDecorators,
  astNodesSpannedSpan,
  equalsAstNodes,
  exprAsChainElement,
  exprAstParent,
  innerOfStmt,
  isInnerComma,
  memberAsAstNodes,
  nodeAsAstNodes,
  patAsAstNodes,
  stmtAsAstNodes,
  typeNodeAsAstNodes,
} from "../ast-nodes.ts";
import {
  argumentAndFirstCaseOfMatch,
  followingNode as flowFollowingNode,
  isNameOfFunctionTypeParam,
  isNotPrettierNode,
  parentOfType,
  precedingNode as flowPrecedingNode,
  startOfHookType,
  unrecordedPrecedingNode,
} from "./flow.ts";
import { type Options, type Owner, OwnerKind, equalsOwner } from "./index.ts";
import { isInHeadOfFor } from "../format.ts";
import { startOfMetaPropertyName } from "../print/expressions.ts";
import { isFlowOpaqueType, isInterfaceType } from "../print/flow.ts";
import { sourceTextAllBytes, sourceTextTextFor } from "../source-text.ts";
import { flavorIsOxfmt } from "../../options.ts";
import {
  CommentsComment,
  type NodeOrName,
  NodeOrNameKind,
  comment as astCommentsComment,
  commentCount,
  getValueOfNodeOrName,
} from "../../../lint/ast/comments.ts";
import { FnBodyKind, type Func, Modifier, Param, Prop } from "../../../lint/ast/decl.ts";
import { Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import { type Iter, type List, span as astSpan } from "../../../lint/ast/index.ts";
import type { Ident } from "../../../lint/ast/name.ts";
import type { Pat } from "../../../lint/ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../../lint/ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../../lint/ast/ty.ts";
import { type Node, NodeKind } from "../../../lint/ast/walk.ts";
import type { File } from "../../../lint/runner.ts";
import { Span, type SpannedSpan, spannedSpan } from "../../../lint/span.ts";
import { FnKind } from "../../../sema/hir.ts";

export class ToHasFollowingNodeOfAttachContext extends Ptr<[Span, Span, boolean] | null> {
  constructor(private readonly it: Pinned<AttachContext>) {
    super();
  }

  get(): [Span, Span, boolean] | null {
    return this.it.hasFollowingNode;
  }

  set(x: [Span, Span, boolean] | null): void {
    this.it.hasFollowingNode = x;
  }
}

export class ToIsLinkOfMemberChainOfAttachContext extends Ptr<[Span, Span, boolean] | null> {
  constructor(private readonly it: Pinned<AttachContext>) {
    super();
  }

  get(): [Span, Span, boolean] | null {
    return this.it.isLinkOfMemberChain;
  }

  set(x: [Span, Span, boolean] | null): void {
    this.it.isLinkOfMemberChain = x;
  }
}

export class ToIsNameOfTypeQueryOrJsxElementOfAttachContext extends Ptr<[Span, Span, boolean] | null> {
  constructor(private readonly it: Pinned<AttachContext>) {
    super();
  }

  get(): [Span, Span, boolean] | null {
    return this.it.isNameOfTypeQueryOrJsxElement;
  }

  set(x: [Span, Span, boolean] | null): void {
    this.it.isNameOfTypeQueryOrJsxElement = x;
  }
}

/** Prettier's `enclosingNode`, `precedingNode` and `followingNode`. */
export class SurroundingNodes implements Value {
  constructor(
    public enclosingNode: Owner | null,
    public precedingNode: Owner | null,
    public followingNode: Owner | null,
    /** See `AttachContext.listElementsAround`. If true, `enclosingNode` isn't set. */
    public isBeforeListElement: boolean,
  ) {}

  copy(): SurroundingNodes {
    return new SurroundingNodes(this.enclosingNode, this.precedingNode, this.followingNode, this.isBeforeListElement);
  }

  moved(): SurroundingNodes {
    return new SurroundingNodes(this.enclosingNode, this.precedingNode, this.followingNode, this.isBeforeListElement);
  }

  become(this: Pinned<SurroundingNodes>, other: SurroundingNodes): void {
    this.enclosingNode = other.enclosingNode;
    this.precedingNode = other.precedingNode;
    this.followingNode = other.followingNode;
    this.isBeforeListElement = other.isBeforeListElement;
  }
}

export class AttachContext implements Value {
  constructor(
    readonly file: File,
    public source: Bytes,
    readonly options: Options,
    /** See `castParens`. */
    readonly castParens: Lasting<u32[]>,
    /** The last two results of `AttachContext.commentsBetweenSameTokens`. */
    public lastCommentsBetweenTokens: [CommentsBetweenTokens, CommentsBetweenTokens],
    /** The last result of `AttachContext.hasBracketIn`. */
    public lastSearchForBracket: [Span, boolean],
    /**
     * Caches an expression and the start of the chain of member accesses and calls that ends with it. All comments
     * between two tokens look up the same expression.
     */
    public lastStartOfChain: [Expr, Owner] | null,
    public isNameOfTypeQueryOrJsxElement: [Span, Span, boolean] | null,
    public isLinkOfMemberChain: [Span, Span, boolean] | null,
    public hasFollowingNode: [Span, Span, boolean] | null,
  ) {}

  static new(file: File, castParens: Lasting<u32[]>, options: Options): AttachContext {
    "use inline";
    return new AttachContext(
      file,
      file.hir.text,
      options,
      castParens,
      [CommentsBetweenTokens.default(), CommentsBetweenTokens.default()],
      /* lastSearchForBracket */ [Span.default(), false],
      /* lastStartOfChain */ null,
      /* isNameOfTypeQueryOrJsxElement */ null,
      /* isLinkOfMemberChain */ null,
      /* hasFollowingNode */ null,
    );
  }

  /** True if the text of `span` contains a `[`. Cached, because all comments between two tokens check the same span. */
  hasBracketIn(this: Pinned<AttachContext>, span: Span): boolean {
    const [lastSpan, lastAnswer]: [Span, boolean] = this.lastSearchForBracket;
    if (lastSpan.equals(span)) return lastAnswer;
    const answer = containsChar(sourceTextTextFor(this.source, span), ch("["));
    this.lastSearchForBracket = [span, answer];
    return answer;
  }

  program(this: Pinned<AttachContext>): Owner {
    "use inline";
    return { kind: OwnerKind.Node, value: nodeAsAstNodes({ kind: NodeKind.File, value: this.file }) };
  }

  isCastParen(this: Pinned<AttachContext>, open: u32): boolean {
    "use inline";
    return !(searchBy(this.castParens, x => orderOf(x, open)) instanceof ThrownUsize);
  }

  /** Returns the owner for the expression `e`. If `e` is wrapped in type cast parentheses, that's the outermost pair. */
  ownerOfExpr(this: Pinned<AttachContext>, e: Expr): Owner {
    if (this.castParens.length !== 0 && e.isParenthesized()) {
      const left = e.parens();
      let paren: Span | null = null;
      for (let i = left.length - 1; i >= 0; i--) {
        const item = left[i];
        if (this.isCastParen(item.start)) {
          paren = item;
          break;
        }
      }
      if (paren !== null) return { kind: OwnerKind.CastParens, first: e, second: paren.start };
    }
    return { kind: OwnerKind.Node, value: exprAsChainElement(e) };
  }

  /**
   * Returns the owner for the type `ty`. Prettier removes unions and intersections with a single member from its
   * tree, as in `type A = | B`.
   */
  ownerOfType(this: Pinned<AttachContext>, ty: TypeNode): Owner {
    for (;;) {
      const types = unionMembers(ty);
      if (types === null) break;
      if (types.getLen(TypeNode) !== 1) break;
      const only = types.first(TypeNode);
      if (only === null) break;
      ty = only;
    }
    return { kind: OwnerKind.Node, value: typeNodeAsAstNodes(ty) };
  }

  /** True if `owner` is the `A` of `| A` or `& A`. See `AttachContext.ownerOfType`. */
  isOnlyMemberOfUnion(this: Pinned<AttachContext>, owner: Owner): boolean {
    if (owner.kind === OwnerKind.Node) {
      const node = owner.value;
      const nodeRaw = astNodesRaw(node);
      if (nodeRaw.kind === NodeKind.Type) {
        const parent = nodeRaw.value.parent();
        if (parent.kind === NodeKind.Type) {
          const parent2 = parent.value;
          const members = unionMembers(parent2);
          if (members !== null && members.getLen(TypeNode) === 1) return true;
        }
      }
    }
    return false;
  }

  ownerOfStmt(this: Pinned<AttachContext>, statement: Stmt): Owner {
    // The HIR wraps an expression in the head of a `for`, and the object of a `with`, in a statement. ESTree
    // doesn't.
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Expr) {
      const e = kind.value;
      if (isInHeadOfFor(statement) || isObjectOfWith(statement, e)) return this.ownerOfExpr(e);
    }
    return { kind: OwnerKind.Node, value: stmtAsAstNodes(statement) };
  }

  ownerOfNode(this: Pinned<AttachContext>, node: Node): Owner {
    switch (node.kind) {
      case NodeKind.Expr:
        return this.ownerOfExpr(node.value);
      case NodeKind.Type:
        // A tuple element without a name, `?` or `...` is just its type in ESTree.
        return this.ownerOfType(node.value);
      case NodeKind.Stmt: {
        const statement = node.value;
        return this.ownerOfStmt(statement);
      }
      case NodeKind.TupleElem: {
        const element = node.value;
        if (element.getName() === null && !element.isRest() && !element.isOptional()) return this.ownerOfType(element.ty());
        break;
      }
    }
    return { kind: OwnerKind.Node, value: nodeAsAstNodes(node) };
  }

  ownerOfNodeOrName(this: Pinned<AttachContext>, node: NodeOrName, isPrecedingNode: boolean): Owner {
    switch (node.kind) {
      case NodeOrNameKind.Name: {
        const start = node.value;
        return { kind: OwnerKind.Name, value: start };
      }
      case NodeOrNameKind.Node: {
        if (node.value.kind === NodeKind.Expr) {
          let e = node.value.value;
          if (isPrecedingNode) {
            // `a, b, c` is one flat `SequenceExpression` in ESTree, but `(a, b), c` in the HIR. For a comment after
            // `a, b`, the preceding node is `b`.
            while (isInnerComma(e)) {
              const kind = e.kind();
              if (kind.kind !== ExprKindTag.Binary) break;
              e = kind.right;
            }
            // The comment can be inside type cast parentheses around `e`. `climbWhile` finds the ones it is outside
            // of.
            return { kind: OwnerKind.Node, value: exprAsChainElement(e) };
          }
        }
        if (node.value.kind === NodeKind.Expr) return { kind: OwnerKind.Node, value: exprAsChainElement(node.value.value) };
        const node2 = node.value;
        return this.ownerOfNode(node2);
      }
    }
    unreachable();
  }

  /**
   * Returns the closest ancestor of `owner` that comments can be attached to. `nameParent` is the parent to use for
   * a name, which has no parent pointer.
   */
  parent(this: Pinned<AttachContext>, owner: Owner, nameParent: AstNodes): Owner | null {
    let astNodes: AstNodes;
    switch (owner.kind) {
      case OwnerKind.Name:
        astNodes = nameParent;
        break;
      case OwnerKind.CastParens: {
        const { first: e, second: open } = owner;
        const ref: Gc<Ref<Lasting<Span[]>>> = new Ref<Lasting<Span[]>>(e.parens());
        let outer: Span | null = null;
        for (;;) {
          const left = ref.value;
          if (left.length === 0) break;
          ref.value = subarray(left, 1);
          const paren = left[0];
          if (paren.start < open && this.isCastParen(paren.start)) {
            outer = paren;
            break;
          }
        }
        if (outer !== null) return { kind: OwnerKind.CastParens, first: e, second: outer.start };
        astNodes = exprAstParent(e);
        break;
      }
      case OwnerKind.Node: {
        if (owner.value.kind === AstNodesKind.Program) return null;
        const node = owner.value;
        if (this.castParens.length !== 0) {
          const expression = astNodesAsExpression(node);
          if (expression !== null && expression.isParenthesized()) {
            const ref: Gc<Ref<Lasting<Span[]>>> = new Ref<Lasting<Span[]>>(expression.parens());
            let outer: Span | null = null;
            for (;;) {
              const left = ref.value;
              if (left.length === 0) break;
              ref.value = subarray(left, 1);
              const paren = left[0];
              if (this.isCastParen(paren.start)) {
                outer = paren;
                break;
              }
            }
            if (outer !== null) return { kind: OwnerKind.CastParens, first: expression, second: outer.start };
          }
        }
        const typeAnnotationOfPredicate2 =
          importAttributeOfValue(node) ?? importTypeOfAttributes(node) ?? openingElementOfName(node) ?? typeAnnotationOfPredicate(node);
        let astNodes2: AstNodes | null;
        if (typeAnnotationOfPredicate2 !== null) {
          astNodes2 = typeAnnotationOfPredicate2;
        } else {
          const f = (): AstNodes | null => {
            const astNodes = this.file.isFlow ? parentOfType(node) : undefined;
            if (astNodes === undefined) return null;
            return astNodes;
          };
          astNodes2 = f();
        }
        astNodes = astNodes2 ?? astNodesParent(node);
        break;
      }
    }
    let node = astNodes;
    while (!this.canAttachComment(node)) node = astNodesParent(node);
    return { kind: OwnerKind.Node, value: bodyOfWholeNamespace(node) };
  }

  /** Prettier's `locStart` and `locEnd`, except that a statement includes its `;`. */
  spanOf(this: Pinned<AttachContext>, owner: Owner): Span {
    let node: AstNodes;
    switch (owner.kind) {
      case OwnerKind.Name: {
        const start = owner.value;
        // Nothing needs the end of a name.
        return Span.new(start, start);
      }
      case OwnerKind.CastParens: {
        const { first: e, second: open } = owner;
        const ref: Gc<Ref<Lasting<Span[]>>> = new Ref<Lasting<Span[]>>(e.parens());
        let paren: Span | null = null;
        for (;;) {
          const left = ref.value;
          if (left.length === 0) break;
          ref.value = subarray(left, 1);
          const item = left[0];
          if (item.start === open) {
            paren = item;
            break;
          }
        }
        return paren ?? e.span();
      }
      case OwnerKind.Node: {
        const ownerNode = owner.value;
        switch (ownerNode.kind) {
          case AstNodesKind.Program:
            return astSpan(this.file);
          case AstNodesKind.JSXEmptyExpression: {
            const e = ownerNode.value;
            const container = e.jsxContainerSpan();
            if (container !== null) return Span.new((container.start + 1) >>> 0, (container.end - 1) >>> 0);
            return e.span();
          }
          case AstNodesKind.TSFunctionType: {
            const ty = ownerNode.value;
            if (this.file.isFlow) {
              const span = ty.span();
              return Span.new(startOfHookType(ty) ?? span.start, span.end);
            }
            break;
          }
        }
        node = ownerNode;
        break;
      }
    }
    return astNodesSpanWithDecorators(node);
  }

  startOf(this: Pinned<AttachContext>, owner: Owner): u32 {
    return this.spanOf(owner).start;
  }

  /** Prettier's `canAttachComment`. Also false for nodes that exist in `AstNodes` but not in Prettier's tree. */
  canAttachComment(this: Pinned<AttachContext>, node: AstNodes): boolean {
    if (this.file.isFlow && isNotPrettierNode(node)) return false;
    switch (node.kind) {
      case AstNodesKind.ChainExpression:
        // The `a = 1` of `constructor(private a = 1) {}`. For oxfmt the parameter is one node.
        return false;
      case AstNodesKind.FormalParameters:
      case AstNodesKind.Elision:
        return false;
      case AstNodesKind.ExpressionStatement:
        if (node.value.kind === ExpressionStatementKind.ArrowBody) return false;
        break;
      case AstNodesKind.FunctionBody: {
        const func = node.value;
        if (func.body().kind === FnBodyKind.Block) return true;
        return false;
      }
      case AstNodesKind.AssignmentPattern:
        if (node.value.kind === NodeKind.Param) return !flavorIsOxfmt(this.options.flavor);
        break;
      case AstNodesKind.Function: {
        const func = node.value;
        // The `FunctionExpression` inside a method. Babel has no such node. With typescript-estree, Prettier
        // doesn't attach comments to it if it has no body, or if it's in a class and has neither parameters nor a
        // return type.
        const method = methodOf(func);
        if (method !== null && (this.options.hasBabelTree || !func.hasBody())) return false;
        if (method !== null && method.kind === NodeKind.Member) return hasParameters(func) || func.returnType() !== null;
        return true;
      }
      case AstNodesKind.BindingIdentifier: {
        const pat = node.value;
        if (this.file.isFlow && isNameOfFunctionTypeParam(pat)) return true;
        const nodePat = node.value;
        const parent = nodePat.parent();
        if (parent.kind === NodeKind.Param) {
          const param = parent.value;
          return param.default() !== null || param.isParameterProperty();
        }
        return true;
      }
      case AstNodesKind.EmptyStatement: {
        const statement = node.value;
        // `isMeaningfulEmptyStatement`
        const parent = statement.parent();
        if (parent.kind === NodeKind.Stmt) {
          const parent2 = parent.value;
          const tag = parent2.tag();
          return !(tag === StmtTag.Block || tag === StmtTag.Module || tag === StmtTag.Try || tag === StmtTag.Switch);
        }
        return false;
      }
      case AstNodesKind.TSTypeAnnotation: {
        const parent = node.value.parent();
        return !(parent.kind === NodeKind.Member && memberAsAstNodes(parent.value).kind === AstNodesKind.TSPropertySignature);
      }
      case AstNodesKind.TSUnionType: {
        const members = unionMembers(node.value);
        return members === null || members.getLen(TypeNode) !== 1;
      }
      case AstNodesKind.TSIntersectionType: {
        const members = unionMembers(node.value);
        return members === null || members.getLen(TypeNode) !== 1;
      }
    }
    // A plain parameter like `a` is a single `Identifier` in ESTree, but a parameter wrapping an identifier
    // here.
    return true;
  }

  /**
   * Walks up from `owner` while `keepClimbing` accepts the parent's span. Returns the last accepted node and its
   * parent.
   */
  climbWhile(this: Pinned<AttachContext>, owner: Owner, nameParent: AstNodes, keepClimbing: (a: Span) => boolean): [Owner, Owner | null] {
    for (;;) {
      const parent = this.parent(owner, nameParent);
      if (
        parent !== null &&
        parent.kind === OwnerKind.CastParens &&
        keepClimbing(this.spanOf({ kind: OwnerKind.CastParens, first: parent.first, second: parent.second }))
      ) {
        const { first: e, second: open } = parent;
        // One expression can have many pairs of type cast parentheses around it. If a pair is accepted, so are
        // the pairs inside it.
        const left = e.parens();
        let outermost: Span | null = null;
        for (let i = left.length - 1; i >= 0; i--) {
          const paren = left[i];
          if (this.isCastParen(paren.start) && keepClimbing(paren)) {
            outermost = paren;
            break;
          }
        }
        owner = { kind: OwnerKind.CastParens, first: e, second: outermost !== null ? outermost.start : open } as Owner;
      } else if (parent !== null && keepClimbing(this.spanOf(parent))) {
        owner = parent;
      } else {
        return [owner, parent];
      }
    }
  }

  nextTokenStartsWith(this: Pinned<AttachContext>, comment: CommentsComment, byte: u8): boolean {
    const at = comment.nextTokenStart();
    return at < this.file.hir.text.length && this.file.hir.text[at] === byte;
  }

  prevTokenEndsWith(this: Pinned<AttachContext>, comment: CommentsComment, byte: u8): boolean {
    const end = comment.prevTokenEnd();
    if (end <= 0) return false;
    const at = end - 1;
    return at < this.file.hir.text.length && this.file.hir.text[at] === byte;
  }

  /** Returns the facts about all the comments between the same two tokens as `comment`. */
  commentsBetweenSameTokens(this: Pinned<AttachContext>, comment: CommentsComment): CommentsBetweenTokens {
    const [last, secondLast]: [CommentsBetweenTokens, CommentsBetweenTokens] = this.lastCommentsBetweenTokens;
    for (const known of [last, secondLast] as const) {
      const ids = known.ids();
      if (comment.id >= ids[0] && comment.id < ids[1]) return known;
    }
    const id = comment.id;
    const end = commentCount(this.file) >>> 0;
    let sum: u32 | null = null;
    for (let item = id - 1; item >= 0; item--) {
      if (astCommentsComment(this.file, item).nextTokenStart() !== comment.nextTokenStart()) break;
      sum = item;
    }
    const firstId = sum ?? id;
    let sum2: u32 | null = null;
    for (let item = id; item < end; item++) {
      if (astCommentsComment(this.file, item).nextTokenStart() !== comment.nextTokenStart()) break;
      sum2 = item;
    }
    let commentsBetweenTokens: CommentsBetweenTokens = new CommentsBetweenTokens(
      firstId,
      /* endId */ ((sum2 ?? id) + 1) >>> 0,
      /* hasLineBreakBeforeOne */ false,
      /* firstWithoutLineBreakBefore */ null,
      /* lastWithoutLineBreakBefore */ null,
      /* firstThatEndsLineOfPrevToken */ null,
    );
    const [from, end2]: [u32, u32] = commentsBetweenTokens.ids();
    for (let id = from; id < end2; id++) {
      const it = astCommentsComment(this.file, id);
      if (it.hasNewlineBefore()) {
        commentsBetweenTokens = commentsBetweenTokens.withHasLineBreakBeforeOne(true);
      } else {
        commentsBetweenTokens = commentsBetweenTokens.withFirstWithoutLineBreakBefore(
          commentsBetweenTokens.firstWithoutLineBreakBefore ?? id,
        );
        commentsBetweenTokens = commentsBetweenTokens.withLastWithoutLineBreakBefore(id);
      }
      if (
        !commentsBetweenTokens.hasLineBreakBeforeOne &&
        commentsBetweenTokens.firstThatEndsLineOfPrevToken === null &&
        (it.isLine() || it.hasNewlineAfter())
      )
        commentsBetweenTokens = commentsBetweenTokens.withFirstThatEndsLineOfPrevToken(id);
    }
    this.lastCommentsBetweenTokens = [commentsBetweenTokens, last];
    return commentsBetweenTokens;
  }

  /**
   * The fast path. Most comments come before a statement in a body or a member of a class, interface or enum, and
   * after the previous one or the `{`. In that case the parser already recorded the nodes that Prettier finds, and
   * the enclosing node is a `Program`, a `BlockStatement`, a `ClassBody`, a `TSInterfaceBody`, a `TSTypeLiteral` or
   * a `TSEnumBody`, for which Prettier has no rule.
   */
  listElementsAround(this: Pinned<AttachContext>, comment: CommentsComment): Pinned<SurroundingNodes> | null {
    if (this.file.isFlow) return null;
    const followingNode = comment.followingNode();
    if (followingNode === null) return null;
    if (followingNode.kind !== NodeOrNameKind.Node) return null;
    const followingNode2 = followingNode.value;
    // oxfmt's rules only apply to comments that stay on the same line as what's before or after them. That could be
    // this comment, or one between it and the following node, though usually there's none in between.
    if (flavorIsOxfmt(this.options.flavor)) {
      if (!comment.hasNewlineBefore()) return null;
      const isFollowedByComment =
        (comment.id + 1) >>> 0 < commentCount(this.file) >>> 0 &&
        astCommentsComment(this.file, (comment.id + 1) >>> 0).nextTokenStart() === comment.nextTokenStart();
      if (isFollowedByComment) {
        const lastWithoutLineBreakBefore = this.commentsBetweenSameTokens(comment).lastWithoutLineBreakBefore;
        if (lastWithoutLineBreakBefore !== null && lastWithoutLineBreakBefore > comment.id) return null;
      }
    }
    const text = this.file.hir.text;
    const enclosingNode = comment.enclosingNode();
    // The body isn't a node in the HIR, so the enclosing node is the body's owner.
    let isListOfFollowingNode: boolean;
    if (
      (enclosingNode === null || (enclosingNode !== null && enclosingNode.kind === NodeKind.Member)) &&
      followingNode2.kind === NodeKind.Stmt
    ) {
      isListOfFollowingNode = true;
    } else if (enclosingNode !== null && enclosingNode.kind === NodeKind.Stmt && followingNode2.kind === NodeKind.Stmt) {
      const statement = enclosingNode.value;
      const tag = statement.tag();
      if (tag === StmtTag.Fn) {
        isListOfFollowingNode = true;
      } else if (tag === StmtTag.Block) {
        // `with (a) b` is a block of `a` and `b` in the HIR.
        const at = statement.span().start;
        isListOfFollowingNode = at < text.length && text[at] === ch("{");
      } else {
        isListOfFollowingNode = false;
      }
    } else if (enclosingNode !== null && enclosingNode.kind === NodeKind.Expr && followingNode2.kind === NodeKind.Stmt) {
      if (enclosingNode.value.kind().kind === ExprKindTag.Fn) isListOfFollowingNode = true;
      else isListOfFollowingNode = false;
    } else if (enclosingNode !== null && enclosingNode.kind === NodeKind.Stmt && followingNode2.kind === NodeKind.Member) {
      const statement = enclosingNode.value;
      const tag = statement.tag();
      if (tag === StmtTag.Class || tag === StmtTag.Interface) isListOfFollowingNode = true;
      else isListOfFollowingNode = false;
    } else if (enclosingNode !== null && enclosingNode.kind === NodeKind.Expr && followingNode2.kind === NodeKind.Member) {
      if (enclosingNode.value.kind().kind === ExprKindTag.Class) isListOfFollowingNode = true;
      else isListOfFollowingNode = false;
    } else if (enclosingNode !== null && enclosingNode.kind === NodeKind.Type && followingNode2.kind === NodeKind.Member) {
      if (enclosingNode.value.kind().kind === TypeKindTag.Object) isListOfFollowingNode = true;
      else isListOfFollowingNode = false;
    } else if (enclosingNode !== null && enclosingNode.kind === NodeKind.Stmt && followingNode2.kind === NodeKind.EnumMember) {
      const statement = enclosingNode.value;
      isListOfFollowingNode = statement.tag() === StmtTag.Enum;
    } else {
      isListOfFollowingNode = false;
    }
    if (!isListOfFollowingNode) return null;
    const precedingNode = comment.precedingNode();
    let precedingNode2: Node | null;
    if (
      (precedingNode !== null &&
        precedingNode.kind === NodeOrNameKind.Node &&
        precedingNode.value.kind === NodeKind.Stmt &&
        followingNode2.kind === NodeKind.Stmt) ||
      (precedingNode !== null &&
        precedingNode.kind === NodeOrNameKind.Node &&
        precedingNode.value.kind === NodeKind.Member &&
        followingNode2.kind === NodeKind.Member) ||
      (precedingNode !== null &&
        precedingNode.kind === NodeOrNameKind.Node &&
        precedingNode.value.kind === NodeKind.EnumMember &&
        followingNode2.kind === NodeKind.EnumMember)
    ) {
      const node = getValueOfNodeOrName(precedingNode);
      precedingNode2 = node;
    } else if (precedingNode === null && enclosingNode === null) {
      // Whatever comes before the `{` isn't in the body.
      precedingNode2 = null;
    } else if (this.prevTokenEndsWith(comment, ch("{"))) {
      precedingNode2 = null;
    } else {
      return null;
    }
    return new SurroundingNodes(
      /* enclosingNode */ null,
      precedingNode2 !== null ? this.ownerOfNode(precedingNode2) : null,
      this.ownerOfNode(followingNode2),
      /* isBeforeListElement */ true,
    );
  }

  surroundingNodes(this: Pinned<AttachContext>, parsedComment: CommentsComment): SurroundingNodes {
    const nodes = this.listElementsAround(parsedComment);
    if (nodes !== null) return nodes.copy();
    const comment = parsedComment.span();
    const node = recordedNodesWithoutImportAttributeBraces(parsedComment);
    const enclosingNode = node[0];
    let precedingNode2 = node[1];
    let followingNode2 = node[2];
    const ref = new Ref<NodeOrName | null>(precedingNode2);
    const ref2 = new Ref<NodeOrName | null>(followingNode2);
    withoutKeywordsOfSpecifier(enclosingNode, ref, ref2, comment);
    precedingNode2 = ref.value;
    followingNode2 = ref2.value;
    // The `source` of `import.source("a")` is a name for the parser. ESTree has no node for it.
    if (enclosingNode !== null && enclosingNode.kind === NodeKind.Expr) {
      const import_ = enclosingNode.value;
      const kind = import_.kind();
      if (kind.kind === ExprKindTag.ImportCall) {
        const args = kind.args;
        precedingNode2 = precedingNode2 !== null && precedingNode2.kind !== NodeOrNameKind.Name ? precedingNode2 : null;
        if (followingNode2 !== null && followingNode2.kind === NodeOrNameKind.Name) {
          const expr = args.first(Expr);
          followingNode2 = expr !== null ? { kind: NodeOrNameKind.Node, value: { kind: NodeKind.Expr, value: expr } } : null;
        }
      }
    }
    if (this.file.isFlow) {
      const node = precedingNode2;
      precedingNode2 =
        node !== null ? flowPrecedingNode(node, enclosingNode, comment.start) : unrecordedPrecedingNode(enclosingNode, comment.start);
      const nodeOrName = followingNode2;
      followingNode2 = nodeOrName !== null ? flowFollowingNode(nodeOrName, enclosingNode) : null;
    }
    const nameParent =
      enclosingNode !== null && enclosingNode.kind === NodeKind.Stmt
        ? innerOfStmt(enclosingNode.value)
        : enclosingNode !== null
          ? nodeAsAstNodes(enclosingNode)
          : nodeAsAstNodes({ kind: NodeKind.File, value: this.file });
    // Each is a pair of the node and its parent, which contains the comment.
    const node2 = precedingNode2;
    let preceding: [Owner, Owner | null] | null;
    if (node2 !== null) {
      const owner = this.ownerOfNodeOrName(node2, true);
      preceding = this.climbWhile(owner, nameParent, span => span.end <= comment.start);
    } else {
      preceding = null;
    }
    const node3 = followingNode2;
    let following: [Owner, Owner | null] | null;
    if (node3 !== null) {
      const owner = this.ownerOfNodeOrName(node3, false);
      following = this.climbWhile(owner, nameParent, span => span.start >= comment.end);
    } else {
      following = null;
    }
    let nodes2: Pinned<SurroundingNodes>;
    done: {
      if (preceding !== null && following !== null) {
        const [precedingNode2, parent] = preceding;
        const [followingNode2, otherParent] = following;
        if (parent === null || otherParent === null ? parent === null && otherParent === null : equalsOwner(parent, otherParent)) {
          // The two parents differ, so one is inside the other, as in `class A { /* comment */ b() {} }`, where the
          // preceding node `A` is in the class and the following node `b() {}` is in the class body. The inner parent
          // is the enclosing node, and the node outside of it isn't a sibling of the comment.
          nodes2 = new SurroundingNodes(/* enclosingNode */ parent, precedingNode2, followingNode2, /* isBeforeListElement */ false);
          break done;
        }
      }
      done2: {
        if (preceding !== null && following !== null) {
          const [precedingNode2, parent] = preceding;
          const otherParent = following[1];
          if (
            (parent !== null ? this.spanOf(parent).len() : 0xffffffff) <
            (otherParent !== null ? this.spanOf(otherParent).len() : 0xffffffff)
          ) {
            nodes2 = new SurroundingNodes(
              /* enclosingNode */ parent,
              precedingNode2,
              /* followingNode */ null,
              /* isBeforeListElement */ false,
            );
            break done2;
          }
        }
        if (following !== null) {
          const [followingNode2, parent] = following;
          nodes2 = new SurroundingNodes(
            /* enclosingNode */ parent,
            /* precedingNode */ null,
            followingNode2,
            /* isBeforeListElement */ false,
          );
        } else if (preceding !== null && following === null) {
          const [precedingNode2, parent] = preceding;
          nodes2 = new SurroundingNodes(
            /* enclosingNode */ parent,
            precedingNode2,
            /* followingNode */ null,
            /* isBeforeListElement */ false,
          );
        } else {
          const astNodes =
            enclosingNode !== null && enclosingNode.kind === NodeKind.Stmt ? stmtAsAstNodes(enclosingNode.value) : nameParent;
          let node = astNodes;
          while (!this.canAttachComment(node)) node = astNodesParent(node);
          nodes2 = new SurroundingNodes(
            { kind: OwnerKind.Node, value: node },
            /* precedingNode */ null,
            /* followingNode */ null,
            /* isBeforeListElement */ false,
          );
        }
      }
    }
    accountForExportedDeclarationWithoutChildren(nodes2, comment);
    this.accountForExpressionStatementInHeadOfFor(nodes2, enclosingNode);
    this.accountForObjectMethodOfBabel(nodes2, comment);
    this.accountForEmptyBody(nodes2, comment);
    this.accountForRebalancedLogicalExpression(nodes2);
    if (!flavorIsOxfmt(this.options.flavor)) {
      accountForTypeAnnotationOfIdentifier(nodes2);
      accountForDecoratorsOfIdentifier(nodes2);
    }
    accountForNamesOfMetaProperty(nodes2);
    accountForThisOfPredicate(nodes2, comment);
    this.stayInTemplateSubstitution(nodes2, parsedComment);
    this.stayInJsxTag(nodes2, comment);
    if (this.file.isFlow) this.accountForChildrenOfMatch(nodes2, comment);
    // With typescript-estree, Prettier doesn't give a top-level comment an enclosing node.
    if (!this.options.hasBabelTree && nodes2.enclosingNode !== null && equalsOwner(nodes2.enclosingNode, this.program()))
      nodes2.enclosingNode = null as Owner | null;
    return nodes2.copy();
  }

  /**
   * `for ((a /* comment * /) of b);`: in the HIR `(a /* comment * /)` is an expression statement, and the parser
   * recorded nothing after the comment in it. In ESTree `a` and `b` are children of the `for`.
   */
  accountForExpressionStatementInHeadOfFor(
    this: Pinned<AttachContext>,
    nodes: Pinned<SurroundingNodes>,
    recordedEnclosingNode: Node | null,
  ): void {
    if (!(recordedEnclosingNode !== null && recordedEnclosingNode.kind === NodeKind.Stmt)) return;
    const statement = recordedEnclosingNode.value;
    if (nodes.followingNode !== null || statement.tag() !== StmtTag.Expr || !isInHeadOfFor(statement)) return;
    const statementParent = statement.parent();
    if (statementParent.kind !== NodeKind.Stmt) return;
    const parent = statementParent.value;
    const kind = parent.kind();
    let followingNode: Owner | null;
    if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) {
      followingNode = this.ownerOfExpr(kind.expr);
    } else if (kind.kind === StmtKindTag.For) {
      const test = kind.test;
      const update = kind.update;
      const body = kind.body;
      const e = test ?? update;
      followingNode = e !== null ? this.ownerOfExpr(e) : this.ownerOfStmt(body);
    } else {
      followingNode = null;
    }
    nodes.followingNode = followingNode;
  }

  /**
   * The children of Babel's `ObjectMethod` are the key, the parameters and the body. Here the parameters and the
   * body are in a function expression, which Babel doesn't have.
   */
  accountForObjectMethodOfBabel(this: Pinned<AttachContext>, nodes: Pinned<SurroundingNodes>, comment: Span): void {
    const enclosingNode = nodes.enclosingNode;
    if (!(enclosingNode !== null && enclosingNode.kind === OwnerKind.Node && enclosingNode.value.kind === AstNodesKind.ObjectProperty))
      return;
    const prop = enclosingNode.value.value;
    const hasBabelTree = this.options.hasBabelTree;
    const func = prop.func();
    const key = prop.key();
    if (!(hasBabelTree && func !== null && key !== null)) return;
    // `{ a /* comment */ (b) {} }`
    if (
      nodes.followingNode !== null &&
      equalsOwner(nodes.followingNode, { kind: OwnerKind.Node, value: { kind: AstNodesKind.Function, value: func } })
    ) {
      const firstParameter = func.params().first(Param);
      nodes.followingNode = firstParameter !== null ? this.ownerOfNode({ kind: NodeKind.Param, value: firstParameter }) : null;
    }
    // `{ a() /* comment */ {} }`
    if (nodes.precedingNode === null && key.span(this.file).end <= comment.start) {
      const e = prop.computedKey();
      nodes.precedingNode = e !== null ? this.ownerOfExpr(e) : { kind: OwnerKind.Name, value: key.span(this.file).start };
    }
  }

  /**
   * Prettier turns `a && (b && c)` into `(a && b) && c` before it attaches comments. So for the comment in
   * `a && ((/* comment * / b && c) && d)`, which is at the start of `(b && c) && d`, the preceding node is `a`.
   */
  accountForRebalancedLogicalExpression(this: Pinned<AttachContext>, nodes: Pinned<SurroundingNodes>): void {
    const { enclosingNode: x, precedingNode: x2 } = nodes;
    const oxfmt = flavorIsOxfmt(this.options.flavor);
    if (!(x !== null && x.kind === OwnerKind.Node && x.value.kind === AstNodesKind.LogicalExpression && x2 === null && !oxfmt)) return;
    const e = x.value.value;
    const parent = e.parent();
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Binary) {
        const { op, left } = kind;
        if (
          kind.right.eq2(e) &&
          e.binaryOp() === op &&
          equalsOwner(this.ownerOfExpr(e), { kind: OwnerKind.Node, value: { kind: AstNodesKind.LogicalExpression, value: e } })
        ) {
          nodes.enclosingNode = { kind: OwnerKind.Node, value: { kind: AstNodesKind.LogicalExpression, value: parent2 } } as Owner | null;
          nodes.precedingNode = this.ownerOfExpr(left);
        }
      }
    }
  }

  /** An empty `{}` body has no child to climb up from, so it has to be checked separately. */
  accountForEmptyBody(this: Pinned<AttachContext>, nodes: Pinned<SurroundingNodes>, comment: Span): void {
    const nodesEnclosingNode = nodes.enclosingNode;
    if (!(nodesEnclosingNode !== null && nodesEnclosingNode.kind === OwnerKind.Node)) return;
    const enclosingNode = nodesEnclosingNode.value;
    const body = bodyOf(enclosingNode);
    if (body === null) return;
    const span = astNodesSpan(body);
    const body2: Owner = { kind: OwnerKind.Node, value: body };
    const body3: Owner | null = body2;
    if (span.contains(comment)) {
      nodes.become(
        new SurroundingNodes(
          /* enclosingNode */ body3,
          /* precedingNode */ null,
          /* followingNode */ null,
          /* isBeforeListElement */ false,
        ),
      );
      return;
    }
    if (span.start >= comment.end) {
      if (nodes.followingNode === null) {
        nodes.followingNode = body3;
        return;
      }
      return;
    }
    const precedingNode: Owner | null = nodes.precedingNode;
    if (precedingNode === null || this.startOf(precedingNode) < span.start) nodes.precedingNode = body3;
  }

  /**
   * Prettier doesn't let a comment move from one `${}` of a template literal to another. The comment is in the
   * parentheses around one of the two expressions next to it, directly after the `${`, or directly before the `}`.
   */
  stayInTemplateSubstitution(this: Pinned<AttachContext>, nodes: Pinned<SurroundingNodes>, comment: CommentsComment): void {
    const enclosingNode = nodes.enclosingNode;
    if (!(enclosingNode !== null && enclosingNode.kind === OwnerKind.Node && enclosingNode.value.kind === AstNodesKind.TemplateLiteral))
      return;
    const { precedingNode, followingNode } = nodes;
    const expression =
      followingNode !== null && followingNode.kind === OwnerKind.Node
        ? astNodesAsExpression(followingNode.value)
        : followingNode !== null && followingNode.kind === OwnerKind.CastParens
          ? followingNode.first
          : null;
    if ((expression !== null && expression.outerSpan().contains(comment.span())) || this.prevTokenEndsWith(comment, ch("{")))
      nodes.precedingNode = null as Owner | null;
    const expression2 =
      precedingNode !== null && precedingNode.kind === OwnerKind.Node
        ? astNodesAsExpression(precedingNode.value)
        : precedingNode !== null && precedingNode.kind === OwnerKind.CastParens
          ? precedingNode.first
          : null;
    if ((expression2 !== null && expression2.outerSpan().contains(comment.span())) || this.nextTokenStartsWith(comment, ch("}"))) {
      nodes.followingNode = null;
    }
  }

  /**
   * ESTree has a node for the closing tag of an element, and for the `<>` and `</>` of a fragment. `AstNodes`
   * doesn't. A comment inside one of them can only be next to something in the same tag.
   */
  stayInJsxTag(this: Pinned<AttachContext>, nodes: Pinned<SurroundingNodes>, comment: Span): void {
    const enclosingNode = nodes.enclosingNode;
    if (!(
      enclosingNode !== null &&
      enclosingNode.kind === OwnerKind.Node &&
      (enclosingNode.value.kind === AstNodesKind.JSXElement || enclosingNode.value.kind === AstNodesKind.JSXFragment)
    ))
      return;
    const kind = enclosingNode.value.value.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const tags = jsx.openingSpan();
    const jsxTags = jsx.closingSpan();
    let tag: Span | null = null;
    for (const item of [tags, jsxTags] as const) {
      if (item === null) continue;
      if (item.contains(comment)) {
        tag = item;
        break;
      }
    }
    if (tag === null) return;
    const precedingNode = nodes.precedingNode;
    nodes.precedingNode = precedingNode !== null && tag.containsOffset(this.startOf(precedingNode)) ? precedingNode : null;
    const followingNode = nodes.followingNode;
    nodes.followingNode = followingNode !== null && tag.containsOffset(this.startOf(followingNode)) ? followingNode : null;
  }

  /**
   * The children of Flow's `MatchExpression` and `MatchStatement` are the argument and the cases. Here the argument
   * is in a call and the cases of an expression are in an object, so a comment in one of the two doesn't see the
   * other.
   */
  accountForChildrenOfMatch(this: Pinned<AttachContext>, nodes: Pinned<SurroundingNodes>, comment: Span): void {
    const nodesEnclosingNode = nodes.enclosingNode;
    if (!(nodesEnclosingNode !== null && nodesEnclosingNode.kind === OwnerKind.Node)) return;
    const enclosingNode = nodesEnclosingNode.value;
    const argumentAndFirstCase = argumentAndFirstCaseOfMatch(enclosingNode);
    if (argumentAndFirstCase === null) return;
    const [argument, firstCase] = argumentAndFirstCase;
    if (nodes.precedingNode === null && argument.outerSpan().end <= comment.start) nodes.precedingNode = this.ownerOfExpr(argument);
    if (nodes.followingNode === null) {
      const astNodes = firstCase !== null && comment.end <= astNodesSpannedSpan(firstCase).start ? firstCase : null;
      nodes.followingNode = astNodes !== null ? { kind: OwnerKind.Node, value: astNodes } : null;
    }
  }

  /** Indexed by comment id. */
  surroundingNodesOfAllComments(this: Pinned<AttachContext>): Records<SurroundingNodes> {
    const all = pinned(roomyRecords<SurroundingNodes>(commentCount(this.file)));
    let nextTokenStart: u32 = 0xffffffff;
    const end = this.file.hir.comments.length;
    for (let i = 0; i < end; i++) {
      const comment = new CommentsComment(this.file, i);
      // Nodes start and end at tokens. If there's no token between two comments, both have the same surrounding
      // nodes.
      let nodes: Pinned<SurroundingNodes>;
      done: {
        if (all.length > 0) {
          const previous = pinned(all.room[all.length - 1].copy());
          if (comment.nextTokenStart() === nextTokenStart) {
            nodes = previous.copy();
            break done;
          }
        }
        nodes = this.surroundingNodes(comment);
      }
      nextTokenStart = comment.nextTokenStart();
      all.push(nodes.copy());
    }
    return all.moved();
  }

  /** Prettier's `isGap`: only whitespace and `(` between the two offsets. */
  isGap(this: Pinned<AttachContext>, from: u32, to: u32): boolean {
    "use inline";
    return sourceTextAllBytes(this.source, Span.new(from, to), b => b === ch("(") || isAsciiBlank(b));
  }
}

/** `step` returns the node's parent if it has the same answer, or else the answer. */
export function answerForAncestorsFind<T_ extends SpannedSpan>(
  self: Aim<[Span, Span, boolean] | null>,
  start: T_,
  step: (a: T_) => T_ | ThrownBool,
): boolean {
  let node = start;
  let last: Span;
  let answer: boolean;
  for (;;) {
    // A node that contains `first` and is inside `last` is on the cached path between them.
    const aimed2: [Span, Span, boolean] | null = aimed(self);
    if (aimed2 !== null) {
      const [first, last2, answer2] = aimed2;
      if (spannedSpan(node).contains(first) && last2.contains(spannedSpan(node))) {
        last = last2;
        answer = answer2;
        break;
      }
    }
    const parent = step(node);
    if (!(parent instanceof ThrownBool)) {
      node = parent;
    } else {
      const answer2 = parent.error;
      last = spannedSpan(node);
      answer = answer2;
      break;
    }
  }
  aim<[Span, Span, boolean] | null>(self, [spannedSpan(start), last, answer]);
  return answer;
}

/**
 * Facts the rules need about all the comments between two tokens. There can be thousands of them, so this is computed
 * once for all of them instead of once for each.
 */
export class CommentsBetweenTokens implements Value {
  constructor(
    readonly firstId: u32,
    /** The id after the last one. */
    readonly endId: u32,
    /** One of them has a line break before it. */
    readonly hasLineBreakBeforeOne: boolean,
    /** The first and the last comment that have no line break before them. */
    readonly firstWithoutLineBreakBefore: u32 | null,
    readonly lastWithoutLineBreakBefore: u32 | null,
    /** The first comment that ends its line, if it's on the same line as the token before the comments. */
    readonly firstThatEndsLineOfPrevToken: u32 | null,
  ) {}

  withHasLineBreakBeforeOne(value: boolean): CommentsBetweenTokens {
    "use inline";
    return new CommentsBetweenTokens(
      this.firstId,
      this.endId,
      /* hasLineBreakBeforeOne */ value,
      this.firstWithoutLineBreakBefore,
      this.lastWithoutLineBreakBefore,
      this.firstThatEndsLineOfPrevToken,
    );
  }

  withFirstWithoutLineBreakBefore(value: u32 | null): CommentsBetweenTokens {
    "use inline";
    return new CommentsBetweenTokens(
      this.firstId,
      this.endId,
      this.hasLineBreakBeforeOne,
      /* firstWithoutLineBreakBefore */ value,
      this.lastWithoutLineBreakBefore,
      this.firstThatEndsLineOfPrevToken,
    );
  }

  withLastWithoutLineBreakBefore(value: u32 | null): CommentsBetweenTokens {
    "use inline";
    return new CommentsBetweenTokens(
      this.firstId,
      this.endId,
      this.hasLineBreakBeforeOne,
      this.firstWithoutLineBreakBefore,
      /* lastWithoutLineBreakBefore */ value,
      this.firstThatEndsLineOfPrevToken,
    );
  }

  withFirstThatEndsLineOfPrevToken(value: u32 | null): CommentsBetweenTokens {
    "use inline";
    return new CommentsBetweenTokens(
      this.firstId,
      this.endId,
      this.hasLineBreakBeforeOne,
      this.firstWithoutLineBreakBefore,
      this.lastWithoutLineBreakBefore,
      /* firstThatEndsLineOfPrevToken */ value,
    );
  }

  static default(): CommentsBetweenTokens {
    return new CommentsBetweenTokens(
      /* firstId */ 0,
      /* endId */ 0,
      /* hasLineBreakBeforeOne */ false,
      /* firstWithoutLineBreakBefore */ null,
      /* lastWithoutLineBreakBefore */ null,
      /* firstThatEndsLineOfPrevToken */ null,
    );
  }

  ids(): [u32, u32] {
    return [this.firstId, this.endId];
  }
}

/** Returns the member types of a union or intersection type. */
export function unionMembers(ty: TypeNode): List<TypeNode> | null {
  const kind = ty.kind();
  if (kind.kind === TypeKindTag.Intersection && isInterfaceType(ty)) return null;
  if (kind.kind === TypeKindTag.Union || kind.kind === TypeKindTag.Intersection) return kind.value;
  // Flow's `interface { .. }` as a type is an intersection in the tree.
  return null;
}

/** Returns `node`'s function if `node` is a function, a method or a call signature. */
export function surroundingNodesFunctionOf(node: AstNodes): Func | null {
  switch (node.kind) {
    case AstNodesKind.Function:
      return node.value;
    case AstNodesKind.ArrowFunctionExpression:
      return node.value;
    case AstNodesKind.MethodDefinition:
      return node.value.func();
    case AstNodesKind.TSMethodSignature:
      return node.value.func();
    case AstNodesKind.TSCallSignatureDeclaration:
      return node.value.func();
    case AstNodesKind.TSConstructSignatureDeclaration:
      return node.value.func();
    case AstNodesKind.ObjectProperty:
      return node.value.func();
    case AstNodesKind.TSFunctionType: {
      const kind = node.value.kind();
      if (kind.kind === TypeKindTag.Fn) return kind.value;
      return null;
    }
    case AstNodesKind.TSConstructorType: {
      const kind = node.value.kind();
      if (kind.kind === TypeKindTag.Fn) return kind.value;
      return null;
    }
    default:
      return null;
  }
}

/** Returns the class member or object property whose value is `func`, if `func` is a method, a getter or a setter. */
function methodOf(func: Func): Node | null {
  const owner = func.owner();
  if (owner.kind === NodeKind.Member) return owner;
  if (owner.kind === NodeKind.Expr) {
    const parent = owner.value.parent();
    if (parent.kind === NodeKind.Prop) {
      const prop = parent.value;
      if (prop.func()?.eq(func) === true) return { kind: NodeKind.Prop, value: prop };
    }
    return null;
  }
  return null;
}

function isObjectOfWith(statement: Stmt, e: Expr): boolean {
  const parent = statement.parent();
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === StmtKindTag.With && kind.object.eq2(e)) return true;
  }
  return false;
}

export function hasParameters(func: Func): boolean {
  return func.thisParam() !== null || !func.params().isEmpty(Param);
}

/** Returns the `TSTypeAnnotation` around `node`, if `node` is the `T` of `a is T`. */
function typeAnnotationOfPredicate(node: AstNodes): AstNodes | null {
  "use inline";
  const nodeRaw = astNodesRaw(node);
  if (nodeRaw.kind !== NodeKind.Type) return null;
  const ty = nodeRaw.value;
  return equalsAstNodes(node, typeNodeAsAstNodes(ty)) && isTypeOfPredicate(ty) ? { kind: AstNodesKind.TSTypeAnnotation, value: ty } : null;
}

/** True if `ty` is the `T` of `a is T`. */
function isTypeOfPredicate(ty: TypeNode): boolean {
  const parent = ty.parent();
  if (parent.kind === NodeKind.Type) {
    const parent2 = parent.value;
    if (parent2.kind().kind === TypeKindTag.Predicate) return true;
  }
  return false;
}

/**
 * `namespace A.B { .. }` is a namespace `B` in a namespace `A` in the HIR, and the statements are in `B`. In ESTree
 * it's one declaration, so its body is the body of `A`.
 */
function bodyOfWholeNamespace(node: AstNodes): AstNodes {
  if (node.kind === AstNodesKind.TSModuleBlock) {
    const statement = node.value;
    const module = statement.asModule();
    if (module !== null) return { kind: AstNodesKind.TSModuleBlock, value: module.outermost().stmt() };
    return node;
  }
  return node;
}

/** Returns the `{ .. }` body of `node`. The printers treat it as a separate node. */
function bodyOf(node: AstNodes): AstNodes | null {
  let statement: Stmt;
  switch (node.kind) {
    case AstNodesKind.Class: {
      const class_ = node.value;
      return { kind: AstNodesKind.ClassBody, value: class_ };
    }
    case AstNodesKind.TSInterfaceDeclaration: {
      const statement = node.value;
      if (isFlowOpaqueType(statement)) return null;
      const nodeStatement = node.value;
      return { kind: AstNodesKind.TSInterfaceBody, value: nodeStatement };
    }
    case AstNodesKind.TSEnumDeclaration: {
      const statement = node.value;
      return { kind: AstNodesKind.TSEnumBody, value: statement };
    }
    case AstNodesKind.TSModuleDeclaration:
      statement = node.value;
      break;
    case AstNodesKind.TSGlobalDeclaration:
      statement = node.value;
      break;
    default: {
      const func = surroundingNodesFunctionOf(node);
      const func2 = func !== null ? (func.body().kind === FnBodyKind.Block && func.kind() !== FnKind.StaticBlock ? func : null) : null;
      return func2 !== null ? { kind: AstNodesKind.FunctionBody, value: func2 } : null;
    }
  }
  const kind = statement.kind();
  if (kind.kind === StmtKindTag.Module) {
    const module = kind.value;
    if (module.innermost().hasBody()) return { kind: AstNodesKind.TSModuleBlock, value: statement };
  }
  return null;
}

/**
 * Returns the enclosing, preceding and following nodes that the parser recorded for `comment`, adjusted for import
 * attributes. Their `{ .. }` is an object literal in the HIR, but ESTree has no node for it. There the attributes are
 * children of the declaration and come after its source.
 */
function recordedNodesWithoutImportAttributeBraces(comment: CommentsComment): [Node | null, NodeOrName | null, NodeOrName | null] {
  let enclosingNode = comment.enclosingNode();
  let precedingNode = comment.precedingNode();
  let followingNode = comment.followingNode();
  // `import a from "a" /* comment */ with { type: "json" }`
  if (
    enclosingNode !== null &&
    enclosingNode.kind === NodeKind.Stmt &&
    followingNode !== null &&
    followingNode.kind === NodeOrNameKind.Node &&
    followingNode.value.kind === NodeKind.Expr
  ) {
    const statement = enclosingNode.value;
    const braces = followingNode.value.value;
    const attributes = statement.importAttributes();
    if (attributes !== null && attributes.object.eq2(braces)) {
      const first = attributes.entries().first(Prop);
      followingNode = first !== null ? { kind: NodeOrNameKind.Node, value: { kind: NodeKind.Prop, value: first } } : null;
    }
  }
  // `import a from "a" with { /* comment */ type: "json" }`, `import a from "a" with { /* comment */ }`
  if (enclosingNode !== null && enclosingNode.kind === NodeKind.Expr) {
    const braces = enclosingNode.value;
    if (braces.asObject() !== null) {
      const ownerOfImportAttributes = braces.ownerOfImportAttributes();
      if (ownerOfImportAttributes !== null && ownerOfImportAttributes.kind === NodeKind.Stmt) {
        const statement = ownerOfImportAttributes.value;
        enclosingNode = { kind: NodeKind.Stmt, value: statement } as Node | null;
        if (precedingNode !== null) {
          precedingNode = precedingNode;
        } else {
          const f = (): NodeOrName | null => {
            const source = statement.moduleSpecifierSpan();
            if (source === null) return null;
            return { kind: NodeOrNameKind.Name, value: source.start };
          };
          precedingNode = f();
        }
      }
    }
  }
  return [enclosingNode, precedingNode, followingNode];
}

/**
 * `import { type /* comment * / a } from "b"`: the parser treats `type` or `as` as a name until it sees what follows,
 * so it may have recorded a keyword. This replaces it with the name before or after the comment.
 */
function withoutKeywordsOfSpecifier(
  enclosingNode: Node | null,
  precedingNode: Ref<NodeOrName | null>,
  followingNode: Ref<NodeOrName | null>,
  comment: Span,
): void {
  let names: [Ident, Ident];
  if (enclosingNode !== null && enclosingNode.kind === NodeKind.ImportSpec) {
    const specifier = enclosingNode.value;
    names = [specifier.imported(), specifier.local()];
  } else if (enclosingNode !== null && enclosingNode.kind === NodeKind.ExportSpec) {
    const specifier = enclosingNode.value;
    names = [specifier.local(), specifier.exported()];
  } else {
    return;
  }
  const starts = names[0].span().start;
  const namesStarts = names[1].span().start;
  const node = precedingNode.value;
  if (node !== null && node.kind === NodeOrNameKind.Name && !(node.value === starts || node.value === namesStarts)) {
    const all: Lasting<u32[]> = [starts, namesStarts];
    let name: u32 | null = null;
    for (let i = 2 - 1; i >= 0; i--) {
      const item = all[i];
      if (item < comment.start) {
        name = item;
        break;
      }
    }
    precedingNode.value = name !== null ? { kind: NodeOrNameKind.Name, value: name } : null;
  }
  const followingNodeNode = followingNode.value;
  if (
    followingNodeNode !== null &&
    followingNodeNode.kind === NodeOrNameKind.Name &&
    !(followingNodeNode.value === starts || followingNodeNode.value === namesStarts)
  ) {
    let name: u32 | null = null;
    for (const item of [starts, namesStarts] as const) {
      if (item >= comment.end) {
        name = item;
        break;
      }
    }
    followingNode.value = name !== null ? { kind: NodeOrNameKind.Name, value: name } : null;
  }
}

/**
 * Returns the import attribute whose value is `node`. In the HIR the value's parent is the import, the export or the
 * import type.
 */
function importAttributeOfValue(node: AstNodes): AstNodes | null {
  if (node.kind !== AstNodesKind.StringLiteral) return null;
  const value = node.value;
  const parent = value.parent();
  const attributes =
    parent.kind === NodeKind.Stmt
      ? parent.value.importAttributes()
      : parent.kind === NodeKind.Type
        ? parent.value.importAttributes()
        : null;
  if (attributes === null) return null;
  const around = attributes.entries().around(value.span().start, Prop);
  const prop = around !== null ? (around.value()?.eq2(value) === true ? around : null) : null;
  return prop !== null ? { kind: AstNodesKind.ObjectProperty, value: prop } : null;
}

/**
 * Returns the import type whose attributes are the object `node`: the `import("a", { with: { b: "c" } })` around
 * `{ b: "c" }`.
 */
function importTypeOfAttributes(node: AstNodes): AstNodes | null {
  if (node.kind !== AstNodesKind.ObjectExpression) return null;
  const attributes = node.value;
  const attributesObject = attributes.asObject();
  if (attributesObject === null) return null;
  const prop = attributesObject.first(Prop);
  if (prop === null) return null;
  const parent = prop.parent();
  if (parent.kind === NodeKind.Type) {
    const importType = parent.value;
    return typeNodeAsAstNodes(importType);
  }
  return null;
}

/** The `this` of `this is A` and of `asserts this` is a `TSThisType` in ESTree. The parser doesn't record it. */
function accountForThisOfPredicate(nodes: Pinned<SurroundingNodes>, comment: Span): void {
  const enclosingNode = nodes.enclosingNode;
  if (!(enclosingNode !== null && enclosingNode.kind === OwnerKind.Node && enclosingNode.value.kind === AstNodesKind.TSTypePredicate))
    return;
  const predicate = enclosingNode.value.value;
  const predicateParam = predicate.predicateParam();
  const parameter = predicateParam !== null ? predicateParam.span() : null;
  if (parameter === null) return;
  if (comment.end <= parameter.start) {
    nodes.followingNode = { kind: OwnerKind.Name, value: parameter.start } as Owner | null;
    return;
  }
  if (nodes.precedingNode === null) nodes.precedingNode = { kind: OwnerKind.Name, value: parameter.start } as Owner | null;
}

/**
 * Returns the opening tag whose name is `node`: the `<a b="c">` around `a`. `AstNodes.parent` would return the
 * element.
 */
function openingElementOfName(node: AstNodes): AstNodes | null {
  const name = astNodesAsExpression(node);
  if (name === null) return null;
  const parent = name.parent();
  if (parent.kind === NodeKind.Expr) {
    const element = parent.value;
    const kind = element.kind();
    if (kind.kind === ExprKindTag.Jsx && kind.value.tag()?.eq2(name) === true) {
      return { kind: AstNodesKind.JSXOpeningElement, value: element };
    }
  }
  return null;
}

/**
 * `export default function () {}` and `export default class {}` are one statement in the HIR, and have no child to
 * climb up from. In ESTree the declaration is a child of the export.
 */
function accountForExportedDeclarationWithoutChildren(nodes: Pinned<SurroundingNodes>, comment: Span): void {
  if (!(
    nodes.enclosingNode !== null &&
    nodes.enclosingNode.kind === OwnerKind.Node &&
    nodes.enclosingNode.value.kind === AstNodesKind.ExportDefaultDeclaration &&
    nodes.precedingNode === null &&
    nodes.followingNode === null
  ))
    return;
  const statement = nodes.enclosingNode.value.value;
  const declaration = innerOfStmt(statement);
  if (!(declaration.kind === AstNodesKind.Function || declaration.kind === AstNodesKind.Class)) return;
  const span = astNodesSpan(declaration);
  const declaration2: Owner = { kind: OwnerKind.Node, value: declaration };
  const declaration3: Owner | null = declaration2;
  if (span.contains(comment)) {
    nodes.enclosingNode = declaration3;
    return;
  }
  if (comment.end <= span.start) {
    nodes.followingNode = declaration3;
    return;
  }
  nodes.precedingNode = declaration3;
}

/**
 * In ESTree the type annotation is a child of the `Identifier`. So for the comment in `let a /* comment * /: T`, the
 * identifier is the enclosing node and not the preceding node. For oxfmt the two are siblings. The type annotation of
 * `...a: T` is a child of the `RestElement`.
 */
function accountForTypeAnnotationOfIdentifier(nodes: Pinned<SurroundingNodes>): void {
  const { precedingNode: identifier, followingNode: x } = nodes;
  if (
    identifier !== null &&
    identifier.kind === OwnerKind.Node &&
    identifier.value.kind === AstNodesKind.BindingIdentifier &&
    x !== null &&
    x.kind === OwnerKind.Node &&
    x.value.kind === AstNodesKind.TSTypeAnnotation
  ) {
    const name = identifier.value.value;
    const parent = name.parent();
    if (!(parent.kind === NodeKind.Param && parent.value.isRest())) {
      nodes.enclosingNode = identifier as Owner | null;
      const param = decoratedIdentifier(name);
      let expr: Expr | null;
      if (param !== null) {
        const iterator: Pinned<Iter<Modifier>> = param.modifiers().iter();
        let found: Expr | null = null;
        for (let next: Modifier | null = iterator.nextBack(Modifier); next !== null; next = iterator.nextBack(Modifier)) {
          const decorator = next.decorator();
          if (decorator !== null) {
            found = decorator;
            break;
          }
        }
        expr = found;
      } else {
        expr = null;
      }
      nodes.precedingNode = expr !== null ? { kind: OwnerKind.Node, value: { kind: AstNodesKind.Decorator, value: expr } } : null;
    }
  }
  // `let a: T /* comment */ = b`: the preceding node is `a: T`.
  const { enclosingNode: x2, precedingNode: x3 } = nodes;
  if (
    x2 !== null &&
    x2.kind === OwnerKind.Node &&
    x2.value.kind === AstNodesKind.VariableDeclarator &&
    x3 !== null &&
    x3.kind === OwnerKind.Node &&
    x3.value.kind === AstNodesKind.TSTypeAnnotation
  ) {
    const declarator = x2.value.value;
    nodes.precedingNode = { kind: OwnerKind.Node, value: patAsAstNodes(declarator.pat()) } as Owner | null;
  }
}

/**
 * Returns `name`'s parameter if ESTree represents the whole parameter as one `Identifier`, which then holds the
 * decorators: `(@a b: T) => {}`.
 */
function decoratedIdentifier(name: Pat): Param | null {
  const parent = name.parent();
  if (parent.kind === NodeKind.Param) {
    const param = parent.value;
    if (param.default() === null && !param.isRest() && !param.isParameterProperty()) return param;
  }
  return null;
}

/**
 * `(@a /* comment * / b: T) => {}`: the children of the `Identifier` are the decorators and the type annotation. The
 * name itself isn't a node, so the following node is `: T`.
 */
function accountForDecoratorsOfIdentifier(nodes: Pinned<SurroundingNodes>): void {
  const { precedingNode: x, followingNode: x2 } = nodes;
  if (
    x !== null &&
    x.kind === OwnerKind.Node &&
    x.value.kind === AstNodesKind.Decorator &&
    x2 !== null &&
    x2.kind === OwnerKind.Node &&
    x2.value.kind === AstNodesKind.BindingIdentifier
  ) {
    const name = x2.value.value;
    const param = decoratedIdentifier(name);
    if (param !== null) {
      const ty = param.ty();
      nodes.followingNode = ty !== null ? { kind: OwnerKind.Node, value: { kind: AstNodesKind.TSTypeAnnotation, value: ty } } : null;
    }
  }
}

/** Both words of `import.meta` and `new.target` are `Identifier`s in ESTree. */
function accountForNamesOfMetaProperty(nodes: Pinned<SurroundingNodes>): void {
  const enclosingNode = nodes.enclosingNode;
  if (!(enclosingNode !== null && enclosingNode.kind === OwnerKind.Node && enclosingNode.value.kind === AstNodesKind.MetaProperty)) return;
  const e = enclosingNode.value.value;
  nodes.precedingNode = { kind: OwnerKind.Name, value: e.span().start } as Owner | null;
  if (e.kind().kind === ExprKindTag.ImportMeta) {
    nodes.followingNode = { kind: OwnerKind.Name, value: startOfMetaPropertyName(e) } as Owner | null;
  }
}
