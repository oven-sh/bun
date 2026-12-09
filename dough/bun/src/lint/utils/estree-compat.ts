"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch } from "dough";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { type Class, type Func, type Key, type Param, Prop } from "../ast/decl.ts";
import { Expr, ExprKindTag } from "../ast/expr.ts";
import type { Name } from "../ast/name.ts";
import { nodeAsExpr, nodeAsStmt, nodeParent, nodeSpan } from "../ast/node.ts";
import { type Pat, PatElem, PatKindTag, PatProp } from "../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag, type VarDecl } from "../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../ast/ty.ts";
import { type Node, NodeKind, nodeForEachChildNear } from "../ast/walk.ts";
import type { File } from "../runner.ts";
import type { Span } from "../span.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import {
  BinOp,
  type ExprId,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FnKind,
  Keyword,
  MemberKind,
  OfExprId,
  PropKind,
  UnOp,
} from "../../sema/hir.ts";

export function getValueOfTargetKind(targetKind: TargetKind): Name {
  switch (targetKind.kind) {
    case TargetKindTag.Ident:
      return targetKind.value;
    default:
      unreachable();
  }
}

/**
 * [`Expr.isChainRoot`]: ESTree has a `ChainExpression` around `e`. `e` is the whole `a?.b.c()`, not a part of it.
 * In `a?.b!`, it's the `ExprKind.NonNull`.
 */
export function isChainRoot(e: Expr): boolean {
  return e.isChainRoot();
}

function isComma(e: Expr): boolean {
  "use inline";
  const binary = e.asBinary();
  if (binary !== null && binary[0] === BinOp.Comma) return true;
  return false;
}

/** True if `e` is the `a, b` in `a, b, c`, which ESTree has no node for. */
function isInnerComma(e: Expr): boolean {
  if (!(isComma(e) && !e.isParenthesized())) return false;
  const expr = nodeAsExpr(e.parent());
  const exprKind = expr !== null ? expr.kind() : null;
  return exprKind !== null && exprKind.kind === ExprKindTag.Binary && exprKind.op === BinOp.Comma && exprKind.left.eq2(e);
}

/** True if `e` is an ESTree `SequenceExpression`: the whole `a, b, c`. */
export function isSequenceRoot(e: Expr): boolean {
  "use inline";
  return isComma(e) && !isInnerComma(e);
}

/** The ESTree `SequenceExpression` that the comma expression `e` is, or is the start of. */
export function sequenceRoot(e: Expr): Expr {
  for (let i = 0; i < NEAR; i++) {
    const parent = nodeAsExpr(e.parent());
    if (parent !== null && isInnerComma(e)) e = parent;
    else return e;
  }
  const file = e.file;
  if (file.lazy.sequenceRoots === null) {
    const roots = pinned(HashMap.default2<ExprId, ExprId, typeof OfExprId>(OfExprId));
    const end = file.hir.exprs.length;
    for (let id = 0; id < end; id++) {
      const root = Expr.new(file, id);
      if (!isSequenceRoot(root)) continue;
      const iterator: Pinned<Successors<Expr>> = new Successors<Expr>(root, it => {
        const binary = it.asBinary();
        if (binary !== null && binary[0] === BinOp.Comma) {
          const left = binary[1];
          if (isComma(left) && !left.isParenthesized()) return left;
        }
        return null;
      });
      let count = 0;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (!(count++ >= NEAR)) continue;
        roots.insert(next.id, id);
      }
    }
    file.lazy.sequenceRoots = roots;
  }
  const roots = file.lazy.sequenceRoots;
  const finish = roots.lookUp(e.id);
  if (finish !== undefined) {
    const root = finish;
    return Expr.new(file, root);
  }
  while (isInnerComma(e)) {
    const parent = nodeAsExpr(e.parent());
    if (parent === null) break;
    e = parent;
  }
  return e;
}

/** The number of steps to walk up before using the table. The walk can be as long as the sequence. */
const NEAR: usize = 8;

/** ESTree's `SequenceExpression.expressions.at(-1)`. */
export function lastSequenceExpression(e: Expr): Expr {
  "use inline";
  const binary = e.asBinary();
  if (binary !== null && binary[0] === BinOp.Comma) {
    const right = binary[2];
    return right;
  }
  return e;
}

/**
 * True if `statement` is the `init` of a `for` or the `left` of a `for`-`in` or `for`-`of`. If it's a
 * `StmtKind.Expr`, ESTree has the expression there and no `ExpressionStatement`.
 */
export function isForInit(statement: Stmt): boolean {
  const stmt = nodeAsStmt(statement.parent());
  const stmtKind = stmt !== null ? stmt.kind() : null;
  if (stmtKind !== null && stmtKind.kind === StmtKindTag.For) {
    const init = stmtKind.init;
    return init !== null && init.eq(statement);
  }
  if (stmtKind !== null && (stmtKind.kind === StmtKindTag.ForIn || stmtKind.kind === StmtKindTag.ForOf)) return stmtKind.left.eq(statement);
  return false;
}

/** True if `statement` is an ESTree `ExpressionStatement`: a `StmtKind.Expr` that isn't in the head of a `for`. */
export function isExpressionStatement(statement: Stmt): boolean {
  "use inline";
  return statement.tag() === StmtTag.Expr && !statement.isWrapper();
}

/**
 * True if `e` is in a position where ESTree has a pattern: it's the target of an assignment or of a `for`-`in` or
 * `for`-`of` loop, or a part of that target other than a default value or a computed key.
 *
 * For an `Array`, `Object`, `Assign` or `Spread` it's [`Expr.isAssignmentTarget`]: ESTree calls it an
 * `ArrayPattern`, `ObjectPattern`, `AssignmentPattern` or `RestElement`, which it isn't when it's parenthesized. For
 * anything else it means that `e` is written to, parenthesized or not. The operand of `++` and `--` isn't a pattern.
 */
export function isAssignmentTarget(e: Expr): boolean {
  const tag = e.tag();
  if (tag === ExprTag.Array || tag === ExprTag.Object || tag === ExprTag.Assign || tag === ExprTag.Spread) return e.isAssignmentTarget();
  const parent = e.parent();
  switch (parent.kind) {
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const tag = parent2.tag();
      if (tag === ExprTag.Assign) return parent2.left()?.eq2(e) === true;
      if (tag === ExprTag.Array || tag === ExprTag.Spread) return parent2.isAssignmentTarget();
      return false;
    }
    case NodeKind.Prop: {
      const prop = parent.value;
      if (!(prop.value()?.eq2(e) === true && !prop.isJsxAttribute())) return false;
      const propParent = prop.parent();
      return propParent.kind === NodeKind.Expr && propParent.value.isAssignmentTarget();
    }
    case NodeKind.Stmt: {
      const statement = parent.value;
      const tag = statement.tag();
      if (!(tag === StmtTag.ForIn || tag === StmtTag.ForOf)) return false;
      const kind = statement.kind();
      const holds =
        kind.kind === StmtKindTag.ForIn && kind.left.asExpr()?.eq2(e) === true
          ? true
          : kind.kind === StmtKindTag.ForOf && kind.left.asExpr()?.eq2(e) === true
            ? true
            : false;
      return holds;
    }
    default:
      return false;
  }
}

/** An ESTree pattern: a `Pat` in a declaration or a parameter, an `Expr` in an assignment. */
export const enum TargetTag {
  Pat,
  Expr,
}
export type Target = { readonly kind: TargetTag.Pat; readonly value: Pat } | { readonly kind: TargetTag.Expr; readonly value: Expr };

export const enum TargetKindTag {
  /** `Identifier` */
  Ident,
  /** `MemberExpression`, or anything else that can be on the left of an assignment, such as `a!`. */
  Other,
  /** `ArrayPattern` */
  Array,
  /** `ObjectPattern` */
  Object,
}
export type TargetKind =
  | { readonly kind: TargetKindTag.Ident; readonly value: Name }
  | { readonly kind: TargetKindTag.Other; readonly value: Expr }
  | { readonly kind: TargetKindTag.Array }
  | { readonly kind: TargetKindTag.Object };

/** An element of an `ArrayPattern`, or a `Property` or a `RestElement` of an `ObjectPattern`. */
export class TargetElement implements Value {
  constructor(
    /** The key of a property that isn't a rest element. */
    readonly key: Key | null,
    /** `null` for a hole in an array. */
    readonly target: Target | null,
    /** The `1` in `a = 1`: ESTree's `AssignmentPattern.right`. */
    readonly default_: Expr | null,
    public isRest: boolean,
    /** The element's node: a `PatElem`, a `PatProp`, a `Prop`, or the `Expr` in an array. */
    readonly node: Node,
  ) {}
}

export function targetSpan(self: Target): Span {
  "use inline";
  if (self.kind === TargetTag.Pat) return self.value.span();
  return self.value.span();
}

export function targetKind(self: Target): TargetKind {
  if (self.kind === TargetTag.Pat) {
    const pat = self.value;
    const patKind = pat.kind();
    switch (patKind.kind) {
      case PatKindTag.Ident: {
        const name = patKind.value;
        return { kind: TargetKindTag.Ident, value: name };
      }
      case PatKindTag.Object:
        return { kind: TargetKindTag.Object };
      case PatKindTag.Array:
      case PatKindTag.Missing:
        return { kind: TargetKindTag.Array };
    }
    unreachable();
  }
  const e = self.value;
  const kind2 = e.kind();
  switch (kind2.kind) {
    case ExprKindTag.Ident: {
      const name = kind2.value;
      return { kind: TargetKindTag.Ident, value: name };
    }
    case ExprKindTag.Object:
      return { kind: TargetKindTag.Object };
    case ExprKindTag.Array:
      return { kind: TargetKindTag.Array };
    default:
      return { kind: TargetKindTag.Other, value: e };
  }
}

/** Splits the `a = 1` of an assignment target into the target and the default value. */
function targetSplitDefault(e: Expr): [Expr, Expr | null] {
  "use inline";
  const assign = e.asAssign();
  if (assign !== null && assign[0] === null) {
    const target = assign[1];
    return [target, assign[2]];
  }
  return [e, null];
}

/**
 * The elements of an array pattern or the properties of an object pattern, in source order.
 * Empty for anything else.
 */
export function targetElements(self: Target): Vec<Pinned<TargetElement>> {
  if (self.kind === TargetTag.Pat) {
    const pat = self.value;
    const kind = pat.kind();
    switch (kind.kind) {
      case PatKindTag.Array: {
        const elements = kind.value;
        const all = pinned(new Vec<Pinned<TargetElement>>(64));
        for (const it of elements.each(PatElem)) {
          const pat = it.pat();
          all.push(
            new TargetElement(/* key */ null, pat !== null ? { kind: TargetTag.Pat, value: pat } : null, it.default(), it.isRest(), {
              kind: NodeKind.PatElem,
              value: it,
            }),
          );
        }
        return all.moved();
      }
      case PatKindTag.Object: {
        const props = kind.value;
        const all = pinned(new Vec<Pinned<TargetElement>>(64));
        for (const it of props.each(PatProp)) {
          const key = it.key();
          const target: Target = { kind: TargetTag.Pat, value: it.value() };
          const default_ = it.default();
          const isRest = it.isRest();
          it.isShorthand();
          all.push(new TargetElement(key, target, default_, isRest, { kind: NodeKind.PatProp, value: it }));
        }
        return all.moved();
      }
      case PatKindTag.Ident:
      case PatKindTag.Missing:
        return new Vec<Pinned<TargetElement>>(64);
    }
    unreachable();
  }
  const kind = self.value.kind();
  if (kind.kind === ExprKindTag.Array) {
    const elements = kind.value;
    const all = pinned(new Vec<Pinned<TargetElement>>(64));
    for (const it of elements.each(Expr)) {
      const inner2 = it.asSpread();
      let inner: Expr;
      let isRest: boolean;
      if (inner2 !== null) {
        inner = inner2;
        isRest = true;
      } else {
        inner = it;
        isRest = false;
      }
      const [target, default_] = targetSplitDefault(inner);
      all.push(
        new TargetElement(/* key */ null, !it.isMissing() ? { kind: TargetTag.Expr, value: target } : null, default_, isRest, {
          kind: NodeKind.Expr,
          value: it,
        }),
      );
    }
    return all.moved();
  }
  if (kind.kind === ExprKindTag.Object) {
    const props = kind.value;
    const all = pinned(new Vec<Pinned<TargetElement>>(64));
    for (const it of props.each(Prop)) {
      const expr = it.value();
      const split = expr !== null ? targetSplitDefault(expr) : null;
      all.push(
        new TargetElement(
          it.key(),
          split !== null ? { kind: TargetTag.Expr, value: split[0] } : null,
          /* default_ */ split !== null ? split[1] : null,
          /* isRest */ it.kind() === PropKind.Spread,
          { kind: NodeKind.Prop, value: it },
        ),
      );
    }
    return all.moved();
  }
  return new Vec<Pinned<TargetElement>>(64);
}

/**
 * [`Expr.isInTypeQuery`]: `e` is the `a.b.c` in the type `typeof a.b.c`, or the `a` or `a.b` in it. ESTree has an
 * `Identifier` or a `TSQualifiedName` there, not a `MemberExpression`.
 */
export function isInTypeQuery(e: Expr): boolean {
  return e.isInTypeQuery();
}

function isJsxChild(e: Expr): boolean {
  const expr = nodeAsExpr(e.parent());
  const exprKind = expr !== null ? expr.kind() : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Jsx) return true;
  return false;
}

function typeNameOfFunc(func: Func): string {
  const hasBody = func.hasBody();
  switch (func.kind()) {
    case FnKind.Decl:
      if (hasBody) return "FunctionDeclaration";
      return "TSDeclareFunction";
    case FnKind.Arrow:
      return "ArrowFunctionExpression";
    case FnKind.Expr:
      return "FunctionExpression";
    case FnKind.Method:
    case FnKind.Getter:
    case FnKind.Setter:
    case FnKind.Constructor: {
      const owner = func.owner();
      if (owner.kind === NodeKind.Member) {
        const member = owner.value;
        if (member.parent().kind !== NodeKind.Class) return "TSMethodSignature";
      }
      if (hasBody) return "FunctionExpression";
      return "TSEmptyBodyFunctionExpression";
    }
    case FnKind.StaticBlock:
      return "StaticBlock";
    case FnKind.CallSignature:
      return "TSCallSignatureDeclaration";
    case FnKind.ConstructSignature:
      return "TSConstructSignatureDeclaration";
    case FnKind.FunctionType:
      return "TSFunctionType";
    case FnKind.ConstructorType:
      return "TSConstructorType";
    default:
      return "TSIndexSignature";
  }
}

function typeNameOfClass(class_: Class): string {
  "use inline";
  if (class_.owner().kind === NodeKind.Expr) return "ClassExpression";
  return "ClassDeclaration";
}

function typeNameOfExpr(e: Expr): string {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Missing:
      return "JSXEmptyExpression";
    case ExprKindTag.Ident:
      if (e.isJsxTagName()) return "JSXIdentifier";
      return "Identifier";
    case ExprKindTag.This:
      if (e.isJsxTagName()) return "JSXIdentifier";
      return "ThisExpression";
    case ExprKindTag.PrivateIdentifier:
      return "PrivateIdentifier";
    case ExprKindTag.Super:
      return "Super";
    case ExprKindTag.String: {
      const name = kind.value;
      if (e.isJsxTagName()) {
        if (containsChar(name.bytes(), ch(":"))) return "JSXNamespacedName";
        return "JSXIdentifier";
      }
      if (e.isJsxText()) return "JSXText";
      return "Literal";
    }
    case ExprKindTag.Null:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Number:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
      return "Literal";
    case ExprKindTag.Template:
      return "TemplateLiteral";
    case ExprKindTag.TaggedTemplate:
      return "TaggedTemplateExpression";
    case ExprKindTag.Array:
      if (isAssignmentTarget(e)) return "ArrayPattern";
      return "ArrayExpression";
    case ExprKindTag.Object:
      if (isAssignmentTarget(e)) return "ObjectPattern";
      return "ObjectExpression";
    case ExprKindTag.Fn: {
      const func = kind.value;
      return typeNameOfFunc(func);
    }
    case ExprKindTag.Class:
      return "ClassExpression";
    case ExprKindTag.Dot:
      if (e.isJsxTagName()) return "JSXMemberExpression";
      if (isInTypeQuery(e)) return "TSQualifiedName";
      return "MemberExpression";
    case ExprKindTag.Index:
      return "MemberExpression";
    case ExprKindTag.Call:
      return "CallExpression";
    case ExprKindTag.New:
      return "NewExpression";
    case ExprKindTag.Unary:
      if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec)
        return "UpdateExpression";
      return "UnaryExpression";
    case ExprKindTag.Binary: {
      const op = kind.op;
      if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish) return "LogicalExpression";
      if (op === BinOp.Comma) return "SequenceExpression";
      return "BinaryExpression";
    }
    case ExprKindTag.Assign:
      if (kind.op === 255 && isAssignmentTarget(e)) return "AssignmentPattern";
      return "AssignmentExpression";
    case ExprKindTag.Cond:
      return "ConditionalExpression";
    case ExprKindTag.Spread:
      if (isJsxChild(e)) return "JSXSpreadChild";
      if (isAssignmentTarget(e)) return "RestElement";
      return "SpreadElement";
    case ExprKindTag.Await:
      return "AwaitExpression";
    case ExprKindTag.Yield:
      return "YieldExpression";
    case ExprKindTag.As:
    case ExprKindTag.AsConst:
      if (e.isAngleBracketAssertion()) return "TSTypeAssertion";
      return "TSAsExpression";
    case ExprKindTag.Satisfies:
      return "TSSatisfiesExpression";
    case ExprKindTag.NonNull:
      return "TSNonNullExpression";
    case ExprKindTag.Instantiation:
      return "TSInstantiationExpression";
    case ExprKindTag.Jsx: {
      const jsx = kind.value;
      if (jsx.isFragment()) return "JSXFragment";
      return "JSXElement";
    }
    case ExprKindTag.ImportCall:
      return "ImportExpression";
    case ExprKindTag.ImportMeta:
    case ExprKindTag.NewTarget:
      return "MetaProperty";
  }
}

function typeNameOfStmt(statement: Stmt): string {
  const kind = statement.kind();
  switch (kind.kind) {
    case StmtKindTag.Empty:
      return "EmptyStatement";
    case StmtKindTag.Debugger:
      return "DebuggerStatement";
    case StmtKindTag.Expr: {
      const e = kind.value;
      if (isForInit(statement)) return typeNameOfExpr(e);
      return "ExpressionStatement";
    }
    case StmtKindTag.Var:
      return "VariableDeclaration";
    case StmtKindTag.Fn: {
      const func = kind.value;
      return typeNameOfFunc(func);
    }
    case StmtKindTag.Class:
      return "ClassDeclaration";
    case StmtKindTag.Interface:
      return "TSInterfaceDeclaration";
    case StmtKindTag.TypeAlias:
      return "TSTypeAliasDeclaration";
    case StmtKindTag.Enum:
      return "TSEnumDeclaration";
    case StmtKindTag.Module:
      return "TSModuleDeclaration";
    case StmtKindTag.Return:
      return "ReturnStatement";
    case StmtKindTag.If:
      return "IfStatement";
    case StmtKindTag.For:
      return "ForStatement";
    case StmtKindTag.ForIn:
      return "ForInStatement";
    case StmtKindTag.ForOf:
      return "ForOfStatement";
    case StmtKindTag.While:
      return "WhileStatement";
    case StmtKindTag.DoWhile:
      return "DoWhileStatement";
    case StmtKindTag.Block:
      return "BlockStatement";
    case StmtKindTag.With:
      return "WithStatement";
    case StmtKindTag.Switch:
      return "SwitchStatement";
    case StmtKindTag.Try:
      return "TryStatement";
    case StmtKindTag.Throw:
      return "ThrowStatement";
    case StmtKindTag.Break:
      return "BreakStatement";
    case StmtKindTag.Continue:
      return "ContinueStatement";
    case StmtKindTag.Labeled:
      return "LabeledStatement";
    case StmtKindTag.Import:
      return "ImportDeclaration";
    case StmtKindTag.ImportEquals:
      return "TSImportEqualsDeclaration";
    case StmtKindTag.ExportNamed:
      return "ExportNamedDeclaration";
    case StmtKindTag.ExportStar:
      return "ExportAllDeclaration";
    case StmtKindTag.ExportDefault:
      return "ExportDefaultDeclaration";
    case StmtKindTag.ExportAssign:
      return "TSExportAssignment";
    case StmtKindTag.ExportAsNamespace:
      return "TSNamespaceExportDeclaration";
  }
}

function typeNameOfType(ty: TypeNode): string {
  const kind = ty.kind();
  switch (kind.kind) {
    case TypeKindTag.Error:
      return "TSUnknownKeyword";
    case TypeKindTag.Heritage:
    case TypeKindTag.Ref: {
      const parent = ty.parent();
      if (parent.kind === NodeKind.Class) {
        const class_ = parent.value;
        if (class_.implements().some(TypeNode, implement => implement.eq(ty))) return "TSClassImplements";
      }
      if (parent.kind === NodeKind.Stmt) {
        const statement = parent.value;
        if (statement.tag() === StmtTag.Interface) return "TSInterfaceHeritage";
      }
      return "TSTypeReference";
    }
    case TypeKindTag.Keyword: {
      const keyword = kind.value;
      switch (keyword) {
        case Keyword.Any:
          return "TSAnyKeyword";
        case Keyword.Unknown:
          return "TSUnknownKeyword";
        case Keyword.Never:
          return "TSNeverKeyword";
        case Keyword.Void:
          return "TSVoidKeyword";
        case Keyword.Undefined:
          return "TSUndefinedKeyword";
        case Keyword.Null:
          return "TSNullKeyword";
        case Keyword.String:
          return "TSStringKeyword";
        case Keyword.Number:
          return "TSNumberKeyword";
        case Keyword.Boolean:
          return "TSBooleanKeyword";
        case Keyword.BigInt:
          return "TSBigIntKeyword";
        case Keyword.Symbol:
          return "TSSymbolKeyword";
        case Keyword.Object:
          return "TSObjectKeyword";
        case Keyword.This:
          return "TSThisType";
        default:
          return "TSIntrinsicKeyword";
      }
      break;
    }
    case TypeKindTag.StringLit:
    case TypeKindTag.NumberLit:
    case TypeKindTag.BigIntLit:
    case TypeKindTag.BoolLit:
      return "TSLiteralType";
    case TypeKindTag.Template:
      return "TSTemplateLiteralType";
    case TypeKindTag.Array:
      return "TSArrayType";
    case TypeKindTag.Tuple:
      return "TSTupleType";
    case TypeKindTag.Union:
      return "TSUnionType";
    case TypeKindTag.Intersection:
      return "TSIntersectionType";
    case TypeKindTag.Fn: {
      const func = kind.value;
      return typeNameOfFunc(func);
    }
    case TypeKindTag.Object:
      return "TSTypeLiteral";
    case TypeKindTag.Cond:
      return "TSConditionalType";
    case TypeKindTag.Infer:
      return "TSInferType";
    case TypeKindTag.Mapped:
      return "TSMappedType";
    case TypeKindTag.IndexedAccess:
      return "TSIndexedAccessType";
    case TypeKindTag.Keyof:
    case TypeKindTag.Readonly:
    case TypeKindTag.UniqueSymbol:
    case TypeKindTag.Unique:
      return "TSTypeOperator";
    case TypeKindTag.Typeof:
      return "TSTypeQuery";
    case TypeKindTag.Import:
      if (kind.isTypeof) return "TSTypeQuery";
      return "TSImportType";
    case TypeKindTag.Predicate:
      return "TSTypePredicate";
  }
  unreachable();
}

function typeNameOfPat(pat: Pat): string {
  "use inline";
  switch (pat.kind().kind) {
    case PatKindTag.Ident:
    case PatKindTag.Missing:
      return "Identifier";
    case PatKindTag.Object:
      return "ObjectPattern";
    case PatKindTag.Array:
      return "ArrayPattern";
  }
}

function typeNameOfParam(param: Param): string {
  if (param.isParameterProperty()) return "TSParameterProperty";
  if (param.isRest()) return "RestElement";
  if (param.default() !== null) return "AssignmentPattern";
  return typeNameOfPat(param.pat());
}

/**
 * ESTree's `node.type`, or typescript-estree's for TypeScript syntax.
 *
 * Where one node here covers several ESTree nodes, this is the outermost one that isn't a mere wrapper. A `Param` with
 * a default is an `AssignmentPattern`, an exported declaration is the declaration and not the
 * `ExportNamedDeclaration`, and the root of an optional chain is the member access or the call and not the
 * `ChainExpression`. Where a node here has no ESTree node, this is the type of its content: the `StmtKind.Expr` in
 * the head of a `for` is the expression, and the `VarDecl` of `catch (e)` is the pattern.
 */
export function estreeTypeName(node: Node): string {
  switch (node.kind) {
    case NodeKind.File:
      return "Program";
    case NodeKind.Expr:
      return typeNameOfExpr(node.value);
    case NodeKind.Stmt: {
      const statement = node.value;
      return typeNameOfStmt(statement);
    }
    case NodeKind.Type:
      return typeNameOfType(node.value);
    case NodeKind.Pat: {
      const pat = node.value;
      return typeNameOfPat(pat);
    }
    case NodeKind.PatProp: {
      const prop = node.value;
      if (prop.isRest()) return "RestElement";
      return "Property";
    }
    case NodeKind.PatElem: {
      const element = node.value;
      const pat = element.pat();
      if (element.isRest()) return "RestElement";
      if (element.default() !== null) return "AssignmentPattern";
      if (pat !== null) return typeNameOfPat(pat);
      return "Identifier";
    }
    case NodeKind.Func: {
      const func = node.value;
      return typeNameOfFunc(func);
    }
    case NodeKind.Param: {
      const param = node.value;
      return typeNameOfParam(param);
    }
    case NodeKind.TypeParam:
      return "TSTypeParameter";
    case NodeKind.Class: {
      const class_ = node.value;
      return typeNameOfClass(class_);
    }
    case NodeKind.Member: {
      const member = node.value;
      const flags = member.flags();
      const isAbstract = (flags & FLAGS_ABSTRACT) !== 0;
      const inClass = member.parent().kind === NodeKind.Class;
      switch (member.kind()) {
        case MemberKind.Property: {
          if (!inClass) return "TSPropertySignature";
          const x = (flags & FLAGS_ACCESSOR) !== 0;
          if (x && isAbstract) return "TSAbstractAccessorProperty";
          if (x && !isAbstract) return "AccessorProperty";
          if (!x && isAbstract) return "TSAbstractPropertyDefinition";
          return "PropertyDefinition";
        }
        case MemberKind.Method:
        case MemberKind.Getter:
        case MemberKind.Setter:
          if (!inClass) return "TSMethodSignature";
          if (isAbstract) return "TSAbstractMethodDefinition";
          return "MethodDefinition";
        case MemberKind.Constructor:
          if (isAbstract) return "TSAbstractMethodDefinition";
          return "MethodDefinition";
        case MemberKind.CallSignature:
          return "TSCallSignatureDeclaration";
        case MemberKind.ConstructSignature:
          return "TSConstructSignatureDeclaration";
        case MemberKind.IndexSignature:
          return "TSIndexSignature";
        default:
          return "StaticBlock";
      }
      break;
    }
    case NodeKind.Prop: {
      const prop = node.value;
      const kind = prop.kind();
      const parent = prop.parent();
      if (kind === PropKind.Spread && parent.kind === NodeKind.Expr) {
        const owner = parent.value;
        if (owner.tag() === ExprTag.Jsx) return "JSXSpreadAttribute";
        if (isAssignmentTarget(owner)) return "RestElement";
        return "SpreadElement";
      }
      if (prop.isJsxAttribute()) return "JSXAttribute";
      return "Property";
    }
    case NodeKind.VarDecl: {
      const declaration = node.value;
      if (isCatchParam(declaration)) return typeNameOfPat(declaration.pat());
      return "VariableDeclarator";
    }
    case NodeKind.Case:
      return "SwitchCase";
    case NodeKind.EnumMember:
      return "TSEnumMember";
    case NodeKind.ImportSpec:
      return "ImportSpecifier";
    case NodeKind.ExportSpec:
      return "ExportSpecifier";
    case NodeKind.TupleElem: {
      const element = node.value;
      // In `...name: T`, the `name: T` is a `TSNamedTupleMember` inside it.
      if (element.isRest()) return "TSRestType";
      if (element.getName() !== null) return "TSNamedTupleMember";
      if (element.isOptional()) return "TSOptionalType";
      return typeNameOfType(element.ty());
    }
  }
  unreachable();
}

/** True if `declaration` is the `e` in `catch (e)`, which is only the pattern in ESTree. */
function isCatchParam(declaration: VarDecl): boolean {
  const parent = declaration.parent();
  if (parent.kind === NodeKind.Stmt) {
    const statement = parent.value;
    if (statement.tag() === StmtTag.Try) return true;
  }
  return false;
}

function spanOfPat(pat: Pat): Span {
  const parent = pat.parent();
  switch (parent.kind) {
    case NodeKind.Param: {
      const param = parent.value;
      if (param.isRest()) return pat.span();
      return parent.value.bindingSpan();
    }
    case NodeKind.VarDecl:
      return parent.value.bindingSpan();
    default:
      // The annotation belongs to the `RestElement`.
      return pat.span();
  }
}

/**
 * ESTree's `node.range`, or typescript-estree's for TypeScript syntax, of the node whose type `estreeTypeName`
 * returns. It differs from `node.span()` for:
 *
 * - an exported declaration: without `export` and `export default`,
 * - the function of a method or an accessor: from its type parameters or its `(`,
 * - a pattern with a type annotation, in a declarator or a parameter: with the `?` and the
 *   annotation,
 * - a parameter with a default value: without decorators,
 * - the expression in the head of a `for`, and the parameter of a `catch`: see
 *   `estreeTypeName`.
 */
export function estreeSpan(node: Node): Span {
  switch (node.kind) {
    case NodeKind.Stmt: {
      const statement = node.value;
      const e = statement.asExpr();
      if (e !== null && isForInit(statement)) return e.span();
      return statement.spanWithoutExport();
    }
    case NodeKind.VarDecl: {
      const declaration = node.value;
      if (isCatchParam(declaration)) return spanOfPat(declaration.pat());
      break;
    }
    case NodeKind.Func:
      return node.value.estreeSpan();
    case NodeKind.Class:
      return node.value.estreeSpan();
    case NodeKind.Pat: {
      const pat = node.value;
      // Only these include their decorators in their range.
      return spanOfPat(pat);
    }
    case NodeKind.Param: {
      const param = node.value;
      if (param.isParameterProperty() || param.isRest()) return param.span();
      return node.value.spanWithoutModifiers();
    }
  }
  return nodeSpan(node);
}

/**
 * [`TypeNode.annotationSpan`]: typescript-estree's range of the `TSTypeAnnotation` around `ty`, from the `:`, or
 * from the `=>` of a function type, to the end of the type including the parentheses around it.
 */
export function typeAnnotationSpan(ty: TypeNode): Span {
  return ty.annotationSpan();
}

/**
 * Returns a single node for what's a single node in ESTree. An `Expr` or `Stmt` that's a function becomes the `Func`,
 * and one that's a class becomes the `Class`. A signature or a static block, which is a `Member` with nothing but a
 * `Func`, stays the `Member`.
 */
export function normalize(node: Node): Node {
  switch (node.kind) {
    case NodeKind.Expr: {
      const kind = node.value.kind();
      if (kind.kind === ExprKindTag.Fn) {
        const func = kind.value;
        return { kind: NodeKind.Func, value: func };
      }
      if (kind.kind === ExprKindTag.Class) {
        const class_ = kind.value;
        return { kind: NodeKind.Class, value: class_ };
      }
      return node;
    }
    case NodeKind.Stmt: {
      const statement = node.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Fn) {
        const func = kind.value;
        return { kind: NodeKind.Func, value: func };
      }
      if (kind.kind === StmtKindTag.Class) {
        const class_ = kind.value;
        return { kind: NodeKind.Class, value: class_ };
      }
      return node;
    }
    case NodeKind.Type: {
      const kind = node.value.kind();
      if (kind.kind === TypeKindTag.Fn) {
        const func = kind.value;
        return { kind: NodeKind.Func, value: func };
      }
      return node;
    }
    default:
      return node;
  }
}

/**
 * ESTree's `node.parent`, `normalize`d, for walks that compare node types.
 *
 * - The parent of a `Func` or a `Class` is the parent of its expression or statement. The parent of a method's
 *   function is the `Member` or the `Prop`.
 * - The `a, b` inside `a, b, c` is skipped, and so is the `StmtKind.Expr` in the head of a `for`.
 * - ESTree nodes that don't exist here aren't in the walk: the `BlockStatement` that's a function's body (the parent
 *   of a statement in it is the `Func`), `ClassBody`, `ChainExpression`, `ExportNamedDeclaration` and
 *   `ExportDefaultDeclaration` around a declaration, `CatchClause`, `TSTypeAnnotation`, `JSXExpressionContainer`,
 *   `JSXOpeningElement`, `TSModuleBlock`, `TSInterfaceBody`, `TemplateElement`.
 */
export function estreeParent(node: Node): Node {
  let parent: Node;
  if (node.kind === NodeKind.Func) {
    const func = node.value;
    const owner = func.owner();
    if (owner.kind === NodeKind.Expr || owner.kind === NodeKind.Stmt || owner.kind === NodeKind.Type) parent = nodeParent(owner);
    else parent = owner;
  } else if (node.kind === NodeKind.Class) {
    const class_ = node.value;
    parent = nodeParent(class_.owner());
  } else {
    parent = nodeParent(node);
  }
  if (parent.kind === NodeKind.Expr) {
    const e = parent.value;
    if (isInnerComma(e)) return { kind: NodeKind.Expr, value: sequenceRoot(e) };
  }
  if (parent.kind === NodeKind.Stmt) {
    const statement = parent.value;
    if (node.kind === NodeKind.Expr && isForInit(statement)) return statement.parent();
  }
  return normalize(parent);
}

/**
 * ESLint's `sourceCode.getNodeByRangeIndex`: the innermost node whose span contains `offset`. It's never the `Expr` or
 * `Stmt` that's a function or a class, but the `Func` or the `Class`.
 */
export function getNodeByRangeIndex(file: File, offset: u32): Node {
  let at: Node = { kind: NodeKind.File, value: file };
  for (;;) {
    let inner: Node | null = null as Node | null;
    nodeForEachChildNear(at, offset, child => {
      // In ESTree these decorators are outside the range of the node that contains them, so the search never
      // reaches them.
      const span =
        child.kind === NodeKind.Param
          ? estreeSpan(child)
          : child.kind === NodeKind.Stmt
            ? (child.value.exportSpan() ?? child.value.span())
            : nodeSpan(child);
      if (inner === null && span.containsOffset(offset)) {
        inner = child as Node | null;
        return;
      }
    });
    const child = inner;
    if (child !== null) at = child;
    else return at;
  }
}
