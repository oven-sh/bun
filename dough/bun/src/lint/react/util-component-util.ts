"use on demand";
"use among threads";
import { stripSuffix, trimAsciiEnd } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { partitionPoint, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, latin1, letters, subarray } from "dough";
import { contains, containsChar } from "../../bun-core/string/immutable.ts";
import { containsJsLineBreak } from "../../bun-core/string/immutable/whitespace.ts";
import { type Class, type Func, Modifier } from "../ast/decl.ts";
import type { Expr } from "../ast/expr.ts";
import { type List, programSpan } from "../ast/index.ts";
import { JSDocTag, JSDocTagKindPart, jsDocsAt, slice } from "../ast/jsdoc.ts";
import { nodeAsExpr, nodeAsStmt, nodeFile, nodeSpan } from "../ast/node.ts";
import { type Stmt, StmtKindTag } from "../ast/stmt.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { Parser } from "../language.ts";
import { isMemberCalled } from "./util-is-create-element.ts";
import { getCreateClassFromContext, getFromContext, mentionsCreateClass } from "./util-pragma.ts";
import type { File } from "../runner.ts";
import { type Scope, ScopeKind, nodeScope } from "../semantic/index.ts";
import { lineOf } from "../source.ts";
import { Span } from "../span.ts";
import { TokenKind, type TokensToken, comments, commentsBefore } from "../tokens/index.ts";
import type { AncestorMemo } from "../utils/ancestor-memo.ts";
import { getJsdocCommentOfFunction } from "../utils/ast-utils.ts";
import { estreeParent, estreeSpan, normalize } from "../utils/estree-compat.ts";
import { type ExprId, ExprTag, FnKind } from "../../sema/hir.ts";

/** The values componentUtil.js memoizes per context. */
export class Pragmas implements Value {
  constructor(
    readonly pragma: Bytes,
    readonly createClass: Bytes,
  ) {}

  static new(file: File): Pragmas {
    "use inline";
    return new Pragmas(getFromContext(file), getCreateClassFromContext(file));
  }

  createClassName(): string {
    "use inline";
    return isUtf8(this.createClass) ? latin1(this.createClass) : "";
  }

  /** `object.name === pragma` */
  isPragma(object: Expr): boolean {
    const ident = object.asIdent();
    return ident !== null && isSame(ident.bytes(), this.pragma);
  }
}

/**
 * An ESTree ancestor of an expression or statement. Upstream counts `.parent` steps, so nodes that
 * this AST doesn't have are represented too. Nodes inside types aren't counted the way ESTree has
 * them.
 */
const enum AncestorKind {
  /** A node that exists in this AST, `normalize`d. */
  Node,
  /** The `ChainExpression` around this expression. */
  Chain,
  /** A node that this AST doesn't have: its start and its parent. */
  Part,
}
type Ancestor =
  | { readonly kind: AncestorKind.Node; readonly value: Node }
  | { readonly kind: AncestorKind.Chain; readonly value: Expr }
  | { readonly kind: AncestorKind.Part; readonly first: u32; readonly second: Node };

/**
 * A child of `parent` that this AST doesn't have and that starts at `start`, or `parent`
 * itself if `start` is `null`.
 */
function ancestorPart(start: u32 | null, parent: Node): Ancestor {
  "use inline";
  if (start !== null) return { kind: AncestorKind.Part, first: start, second: parent };
  return { kind: AncestorKind.Node, value: parent };
}

/** The parent of `e`, or of the `ChainExpression` around `e` if there is one. */
function ancestorParentOfExpr(e: Expr): Ancestor {
  const parent = estreeParent({ kind: NodeKind.Expr, value: e });
  let modifiers: List<Modifier> | null;
  switch (parent.kind) {
    case NodeKind.Class:
      modifiers = parent.value.modifiers();
      break;
    case NodeKind.Member:
      modifiers = parent.value.modifiers();
      break;
    case NodeKind.Param:
      modifiers = parent.value.modifiers();
      break;
    default:
      modifiers = null;
  }
  const decorator = modifiers !== null ? modifiers.find(Modifier, modifier => modifier.decorator()?.eq2(e) === true) : null;
  let start: u32 | null;
  matched: {
    if (decorator !== null) {
      start = decorator !== null ? decorator.span().start : null;
      break matched;
    }
    switch (parent.kind) {
      case NodeKind.Param: {
        const param = parent.value;
        if (param.isParameterProperty()) {
          // The `AssignmentPattern` in a `TSParameterProperty` or in a `Property`.
          start = param.spanWithoutModifiers().start;
          break matched;
        }
        break;
      }
      case NodeKind.PatProp: {
        const prop = parent.value;
        if (prop.default()?.eq2(e) === true) {
          start = prop.value().span().start;
          break matched;
        }
        break;
      }
      case NodeKind.Expr: {
        const above = parent.value;
        const all = above.file.hir.nonNullEnds;
        const x = all.length === 0;
        let ends: Lasting<[ExprId, u32][]>;
        if (x) {
          ends = all;
        } else {
          const first = partitionPoint(all, 0, all.length, it => it[0] < above.id);
          const count = partitionPoint(all, first, all.length, it => it[0] === above.id);
          ends = subarray(all, first, first + count);
        }
        const aboveStart = above.span().start;
        const nonNullEnds = above.file.hir.nonNullEnds;
        const nonNullEndsX = nonNullEnds.length === 0;
        let ends2: Lasting<[ExprId, u32][]>;
        if (nonNullEndsX) {
          ends2 = nonNullEnds;
        } else {
          const first = partitionPoint(nonNullEnds, 0, nonNullEnds.length, it => it[0] < above.id);
          const count = partitionPoint(nonNullEnds, first, nonNullEnds.length, it => it[0] === above.id);
          ends2 = subarray(nonNullEnds, first, first + count);
        }
        const start2 = above.span().start;
        if (ends2.length > 0) {
          // The inner `TSNonNullExpression` of `e!!`.
          start = above.span().start;
          break matched;
        }
        break;
      }
    }
    if (e.tag() === ExprTag.Spread) {
      // In `{...e}` the braces belong to the `JSXSpreadChild`, which is the `Spread` itself.
      start = null;
      break matched;
    }
    const jsxContainerSpan = e.jsxContainerSpan();
    start = jsxContainerSpan !== null ? jsxContainerSpan.start : null;
  }
  return ancestorPart(start, parent);
}

/** The parent of `statement`, taken together with any `export` before it. */
function ancestorParentOfStmt(statement: Stmt): Ancestor {
  const parent = statement.parent();
  // A function's `BlockStatement`, or the `TSModuleBlock`.
  let block: Span | null;
  switch (parent.kind) {
    case NodeKind.Func: {
      const func = parent.value;
      if (func.kind() === FnKind.StaticBlock) return { kind: AncestorKind.Node, value: func.owner() };
      block = parent.value.bodySpan();
      break;
    }
    case NodeKind.Stmt: {
      const above = parent.value;
      const kind = above.kind();
      if (kind.kind === StmtKindTag.Module) block = kind.value.innermost().bodySpan();
      else block = null;
      break;
    }
    default:
      block = null;
  }
  return ancestorPart(block !== null ? block.start : null, parent);
}

/** `node.parent` */
function ancestorParent(self: Ancestor): Ancestor {
  let node: Node;
  switch (self.kind) {
    case AncestorKind.Node:
      node = self.value;
      break;
    case AncestorKind.Chain:
      return ancestorParentOfExpr(self.value);
    case AncestorKind.Part: {
      const parent = self.second;
      return { kind: AncestorKind.Node, value: parent };
    }
  }
  // The expression, statement or member that a function or class appears as. A static block
  // is its `Member`.
  const node2 = node;
  let sourceNode: Node;
  if (node2.kind === NodeKind.Func) {
    const func = node2.value;
    const owner = func.owner();
    if (owner.kind === NodeKind.Member && func.kind() !== FnKind.StaticBlock) return { kind: AncestorKind.Node, value: owner };
    sourceNode = owner;
  } else if (node2.kind === NodeKind.Class) {
    sourceNode = node2.value.owner();
  } else {
    sourceNode = node;
  }
  const node3 = sourceNode;
  switch (node3.kind) {
    case NodeKind.Expr: {
      const e = node3.value;
      if (e.isChainRoot()) return { kind: AncestorKind.Chain, value: e };
      return ancestorParentOfExpr(node3.value);
    }
    case NodeKind.Stmt: {
      const statement = node3.value;
      const export_ = statement.exportSpan();
      if (export_ !== null) return { kind: AncestorKind.Part, first: export_.start, second: statement.parent() };
      return ancestorParentOfStmt(statement);
    }
    case NodeKind.Member: {
      const member = node3.value;
      // The `ClassBody`.
      const parent = member.parent();
      if (parent.kind === NodeKind.Class) {
        const class_ = parent.value;
        return { kind: AncestorKind.Part, first: class_.bodySpan().start, second: { kind: NodeKind.Class, value: class_ } };
      }
      return { kind: AncestorKind.Node, value: parent };
    }
    case NodeKind.EnumMember: {
      const member = node3.value;
      // The `TSEnumBody`.
      const stmt = nodeAsStmt(member.parent());
      const stmtKind = stmt !== null ? stmt.kind() : null;
      if (stmtKind !== null && stmtKind.kind === StmtKindTag.Enum) {
        return { kind: AncestorKind.Part, first: stmtKind.value.bodySpan().start, second: member.parent() };
      }
      return { kind: AncestorKind.Node, value: member.parent() };
    }
    case NodeKind.Prop: {
      const prop = node3.value;
      if (prop.isJsxAttribute()) {
        // The `JSXOpeningElement`.
        return { kind: AncestorKind.Part, first: nodeSpan(prop.parent()).start, second: prop.parent() };
      }
      break;
    }
  }
  return { kind: AncestorKind.Node, value: estreeParent(sourceNode) };
}

/** `node.range[0]` */
function ancestorStart(self: Ancestor): u32 {
  switch (self.kind) {
    case AncestorKind.Node: {
      if (self.value.kind === NodeKind.File) {
        const file = self.value.value;
        // espree's `Program` spans the whole text, typescript-estree's starts at the first token.
        if (file.language.parser === Parser.Espree && file.isJs) return 0;
        return programSpan(file).start;
      }
      const node = self.value;
      return estreeSpan(node).start;
    }
    case AncestorKind.Chain:
      return self.value.span().start;
    case AncestorKind.Part:
      return self.first;
  }
}

function ancestorAsExpr(self: Ancestor): Expr | null {
  switch (self.kind) {
    case AncestorKind.Node: {
      const x = self.value;
      switch (x.kind) {
        case NodeKind.Expr:
          return x.value;
        case NodeKind.Func: {
          const func = x.value;
          return nodeAsExpr(func.owner());
        }
        case NodeKind.Class: {
          const class_ = x.value;
          return nodeAsExpr(class_.owner());
        }
      }
      break;
    }
    case AncestorKind.Chain:
      return self.value;
  }
  return null;
}

/** `isES5Component` */
function ancestorIsEs5Component(self: Ancestor, pragmas: Pragmas): boolean {
  // A type argument is in a `TSTypeParameterInstantiation`.
  if (self.kind === AncestorKind.Node && self.value.kind === NodeKind.Type) return false;
  const ancestor = ancestorParent(self);
  if (!(ancestor.kind === AncestorKind.Node && ancestor.value.kind === NodeKind.Expr)) return false;
  const parent = ancestor.value.value;
  const callee = parent.callee();
  if (callee === null) return false;
  // React.createClass({})
  const object = callee.object();
  if (object !== null && !callee.isChainRoot()) return pragmas.isPragma(object) && isMemberCalled(callee, pragmas.createClassName());
  // createClass({})
  const ident = callee.asIdent();
  return ident !== null && isSame(ident.bytes(), pragmas.createClass);
}

/** `isES5Component`. True if `node` is the callee or an argument of a `createClass` call or `new`. */
export function isEs5Component(node: Node, pragmas: Pragmas): boolean {
  return ancestorIsEs5Component({ kind: AncestorKind.Node, value: normalize(node) }, pragmas);
}

/** `findJSDocComment` of @eslint/compat, for a node that starts at `start`. */
function findJsdocComment(file: File, start: u32): TokensToken | null {
  const before = commentsBefore(file, Span.empty(start)).nextBack();
  if (before === null) return null;
  const lines = Math.max(lineOf(file, start) - lineOf(file, before.raw.end), 0);
  return before.raw.kind === TokenKind.Block && startsWithText(before.commentValue(), "*") && lines <= 1 ? before : null;
}

/** `getJSDocComment` of @eslint/compat, for a class. */
function getJsdocComment(class_: Class): TokensToken | null {
  const owner = class_.owner();
  let start: u32;
  if (owner.kind === NodeKind.Stmt) {
    const statement = owner.value;
    start = (statement.exportSpan() ?? class_.estreeSpan()).start;
  } else {
    start = ancestorStart(ancestorParent(ancestorParent({ kind: AncestorKind.Node, value: { kind: NodeKind.Class, value: class_ } })));
  }
  return findJsdocComment(class_.file, start);
}

/** `isExplicitComponent`, for a class. */
function isExplicitComponent(class_: Class): boolean {
  "use inline";
  const comment = getJsdocComment(class_);
  return comment !== null && hasComponentTag(class_.file, comment);
}

/** `isExplicitComponent`, for a function. `documentedAt` is one cache for all of a file's functions. */
export function isExplicitComponentFunction(func: Func, documentedAt: Pinned<AncestorMemo<u32 | null, u32 | null | undefined>>): boolean {
  "use inline";
  const comment = getJsdocCommentOfFunction(func, documentedAt);
  return comment !== null && hasComponentTag(func.file, comment);
}

/** Returns false only if no comment in the file can mark what it documents as a component. */
export function mayHaveExplicitComponents(file: File): boolean {
  const left = pinned(comments(file));
  let found: boolean = false;
  for (let next = left.next(); next !== null; next = left.next()) {
    if (contains(next.commentValue(), letters("React."))) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * The test `isExplicitComponent` applies to the comment. The tags come from `File.jsdoc`. Known
 * difference: doctrine, which upstream parses them with, gives up at the first tag it can't parse
 * and misses the tags after it. That isn't reproduced here.
 */
function hasComponentTag(file: File, comment: TokensToken): boolean {
  const self_ = comment.commentValue();
  if (!contains(self_, letters("React."))) return false;
  const commentAst = jsDocsAt(file, comment.raw.start);
  if (commentAst === null) return false;
  // doctrine treats the `*` of a `**/` on a line by itself as text of the last tag.
  const rest = stripSuffix(self_, "*");
  let hasTextAtTheEnd: boolean;
  if (rest !== null) {
    const from = trimAsciiEnd(rest).length;
    const blanks = from <= rest.length ? cut(rest, from) : null;
    hasTextAtTheEnd = containsJsLineBreak(blanks ?? NOTHING);
  } else {
    hasTextAtTheEnd = false;
  }
  const text = commentAst.text;
  const all = commentAst.tags;
  const count = Math.max(all.length - bitOf(hasTextAtTheEnd), 0);
  const count2 = Math.min(all.length, count);
  let found: boolean = false;
  for (let i = 0; i < count2; i++) {
    const row = all[i];
    const span = Span.new(row.at, row.nameEnd);
    const raw = slice(text, span);
    const tag = pinned(new JSDocTag(new JSDocTagKindPart(raw), text, row));
    const [, name, rest] = tag.typeNameComment();
    const parsed = tag.kind.parsed();
    const holds =
      (isText(parsed, "extends") || isText(parsed, "augments")) &&
      name !== null &&
      holdsFor(name.raw, raw => isText(raw, "React.Component") || isText(raw, "React.PureComponent"));
    if (holds && rest.isEmpty()) {
      found = true;
      break;
    }
  }
  return found;
}

/** `isES6Component`'s check of `node.superClass`. */
function hasComponentAsSuperClass(class_: Class, pragmas: Pragmas): boolean {
  const superClass = class_.extends();
  if (!(superClass !== null && !superClass.isChainRoot())) return false;
  const object = superClass.object();
  if (object !== null)
    return pragmas.isPragma(object) && (isMemberCalled(superClass, "Component") || isMemberCalled(superClass, "PureComponent"));
  return superClass.asIdent()?.isAny(["Component", "PureComponent"]) === true;
}

/** `isES6Component`. Upstream checks the comment first, which gives the same answer. */
export function isEs6Component(class_: Class, pragmas: Pragmas): boolean {
  "use inline";
  return hasComponentAsSuperClass(class_, pragmas) || isExplicitComponent(class_);
}

/** `getParentES5Component`. Returns the node inside the call, which is almost always the object literal. */
export function getParentEs5Component(node: Node, pragmas: Pragmas): Expr | null {
  if (!mentionsCreateClass(nodeFile(node), pragmas.createClass)) return null;
  const iterator = pinned(nodeScope(node).chain());
  let found: Expr | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const f = (scope: Scope): Expr | null => {
      // A `CatchClause` isn't a node in this AST, and it's never directly in a call. Type scopes are skipped.
      const kind = scope.kind();
      if (
        kind === ScopeKind.Catch ||
        kind === ScopeKind.ConditionalType ||
        kind === ScopeKind.FunctionType ||
        kind === ScopeKind.MappedType
      )
        return null;
      const node = ancestorParent(ancestorParent({ kind: AncestorKind.Node, value: normalize(scope.node()) }));
      const expr = ancestorAsExpr(node);
      return expr !== null && ancestorIsEs5Component(node, pragmas) ? expr : null;
    };
    const expr = f(next);
    if (expr !== null) {
      found = expr;
      break;
    }
  }
  return found;
}

/** `getParentES6Component`. Only checks the innermost class. */
export function getParentEs6Component(node: Node, pragmas: Pragmas): Class | null {
  const scopes = pinned(nodeScope(node).chain());
  let found: Scope | null = null;
  for (let next = scopes.iteratorNext(); next !== null; next = scopes.iteratorNext()) {
    if (next.kind() === ScopeKind.Class) {
      found = next;
      break;
    }
  }
  if (found === null) return null;
  const node2 = found.node();
  if (node2.kind === NodeKind.Class) {
    const class_ = node2.value;
    if (isEs6Component(class_, pragmas)) return class_;
  }
  return null;
}

/**
 * `isPureComponent`, which matches on the superclass's text. Upstream puts the pragma into a
 * regular expression unescaped, where a `$` before the `.` never matches.
 */
export function isPureComponent(class_: Class, pragmas: Pragmas): boolean {
  const extends2 = class_.extends();
  const superClass = extends2 !== null ? extends2.text() : null;
  const before = superClass !== null ? stripSuffix(superClass, "PureComponent") : null;
  if (before === null) return false;
  if (before.length === 0) return true;
  const rest = stripSuffix(before, ".");
  return rest !== null && isSame(rest, pragmas.pragma) && !containsChar(pragmas.pragma, ch("$"));
}

/** `isStateMemberExpression`. Also matches `this[state]` and `this.#state`. */
export function isStateMemberExpression(e: Expr): boolean {
  "use inline";
  if (!isMemberCalled(e, "state")) return false;
  const object2 = e.object();
  return object2 !== null && object2.tag() === ExprTag.This;
}
