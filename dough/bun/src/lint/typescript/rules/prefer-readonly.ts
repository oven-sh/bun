"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, endsWithText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { OfBytesAndBoolean, OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";
import { Class, type Func, type Key, KeyKindTag, Member, Param, type Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore } from "../../fix.ts";
import { collectSortedByKey_ClassScopeU32VecClassScopeFn } from "../../index.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, DeclarationTag, declarationNode, newDeclaration, nodeScope, variables } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { IdMap, IdSet } from "../../types/id-set.ts";
import { lintTypesLocateNameOfTsSymbol, nodeTy } from "../../types/locate.ts";
import { isIntersectionType, isLiteralType, isObjectFlagSet, isObjectType, isTypeFlagSet } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { typeIsOrHasBaseType } from "../../types/utils/predicates.ts";
import { findVariable_VecU8 } from "../../utils/eslint-utils/find-variable.ts";
import { isTypeDefinition } from "../../utils/ts-scope/is-type-only-reference.ts";
import { getMemberHeadLoc, getParameterPropertyHeadLoc } from "../../utils/ts-utils/head-loc.ts";
import { MemberAccessValueKind, getStaticMemberAccessValue } from "../../utils/ts-utils/member-access.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import {
  OBJECT_FLAGS_ANONYMOUS,
  OBJECT_FLAGS_CLASS,
  OBJECT_FLAGS_INTERFACE,
  TYPE_FLAGS_ENUM_LITERAL,
} from "../../../sema/check/services/vocabulary.ts";
import {
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_PRIVATE,
  FLAGS_READONLY,
  FLAGS_STATIC,
  MemberKind,
  PropKind,
  UnOp,
} from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require private members to be marked as `readonly` if they're never modified outside of the constructor. */
export class PreferReadonly implements Value {
  constructor(readonly onlyInlineLambdas: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-readonly", Kind.Suggestion).withFixable(Fixable.Code).getRequiresTypes().reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot, ExprTag.Index]).finish();
  }

  newClassScope(class_: Class): ClassScope {
    const scope = pinned(
      new ClassScope(
        class_,
        /* classType */ null,
        new Records<PrivateModifiable>(256),
        /* positions */ HashMap.default2(OfBytesAndBoolean),
      ),
    );
    for (const member of class_.members().each(Member)) {
      if (member.kind() === MemberKind.Property) {
        scope.addDeclaredVariable({ kind: ParameterOrPropertyDeclarationKind.Property, value: member }, this.onlyInlineLambdas);
      }
    }
    for (const constructor_ of class_.members().each(Member)) {
      if (!isConstructor(constructor_)) continue;
      const func = constructor_.func();
      const all: Lasting<Func[]> = func !== null ? [func] : [];
      for (const part of all) {
        for (const parameter of part.params().each(Param)) {
          if ((parameter.flags() & FLAGS_PRIVATE) === 0) continue;
          scope.addDeclaredVariable({ kind: ParameterOrPropertyDeclarationKind.Parameter, value: parameter }, this.onlyInlineLambdas);
        }
      }
    }
    return scope.moved();
  }

  static new(options: Lasting<Json[]>): PreferReadonly {
    "use inline";
    return new PreferReadonly(objectBoolOr(optionsObject(options, 0), "onlyInlineLambdas", false));
  }

  start(file: File): Pinned<ClassScopes> | null {
    const classScopes = pinned(
      new ClassScopes(
        new Records<ClassScope>(),
        IdMap.default<Class, usize>(() => HashMap.default2<u32, usize, typeof ManualsOfU32>(ManualsOfU32)),
      ),
    );
    const end = file.hir.classes.length;
    for (let i = 0; i < end; i++) {
      const class_ = Class.fromRaw(file, i >>> 0);
      if (!class_.isInTree()) continue;
      const classScope = pinned(this.newClassScope(class_));
      if (classScope.privateModifiables.length !== 0) {
        classScopes.positions.insert(class_, classScopes.scopes.length);
        classScopes.scopes.push(classScope);
      }
    }
    return classScopes.scopes.length !== 0 ? classScopes : null;
  }

  onExpr(node: Expr, cx: Pinned<Cx<PreferReadonly, Pinned<ClassScopes>>>): void {
    const kind = node.kind();
    if (kind.kind === ExprKindTag.Dot) {
      if (!isModifiedPropertyAccess(node)) return;
    } else if (kind.kind === ExprKindTag.Index) {
      // tsgolint ignores writes through brackets.
      let holds: boolean = !cx.base.file.language.isOxlint && !node.isParenthesized();
      if (holds) {
        const parent = node.parent();
        done3: {
          if (parent.kind === NodeKind.Expr) {
            const parent2 = parent.value;
            const kind = parent2.kind();
            if (kind.kind === ExprKindTag.Assign && kind.target.eq2(node)) {
              holds = true;
              break done3;
            }
          }
          holds = false;
        }
      }
      if (!holds) return;
    } else {
      return;
    }
    const nodeEnclosingClass = enclosingClass(node);
    if (nodeEnclosingClass === null) return;
    const [class_, isDirectlyInsideConstructor] = nodeEnclosingClass;
    const position = cx.state.positions.get(class_);
    if (position === null) return;
    if (position >= cx.state.scopes.length) return;
    const classScope = cx.state.scopes.room[position];
    const nodeKind = node.kind();
    let expression: Expr;
    let memberName: Cow<Bytes, Pinned<Buf>>;
    if (nodeKind.kind === ExprKindTag.Dot) {
      const { obj, name } = nodeKind;
      expression = obj;
      memberName = { kind: CowKind.Borrowed, value: name.bytes() };
    } else if (nodeKind.kind === ExprKindTag.Index) {
      const obj = nodeKind.obj;
      const staticMemberAccessValue = getStaticMemberAccessValue(node);
      if (staticMemberAccessValue !== null && staticMemberAccessValue.kind === MemberAccessValueKind.String) {
        const memberName2 = staticMemberAccessValue.value;
        expression = obj;
        memberName = memberName2;
      } else {
        return;
      }
    } else {
      return;
    }
    classScope.addVariableModificationByName(expression, cowDeref_U8s(memberName), isDirectlyInsideConstructor);
  }

  finish(cx: Pinned<Cx<PreferReadonly, Pinned<ClassScopes>>>): void {
    // tsgolint reports a class's statics after its other members.
    const passes: Lasting<(boolean | null)[]> = cx.base.file.language.isOxlint ? [false, true] : [null];
    for (const classScope of collectSortedByKey_ClassScopeU32VecClassScopeFn(cx.state.scopes, it => it.class_.span().start).all()) {
      for (const statics of passes) {
        for (const privateModifiable of classScope.privateModifiables.all()) {
          if (!(!privateModifiable.isModified && (statics === null || privateModifiable.isStatic === statics))) continue;
          report(cx, privateModifiable);
        }
      }
    }
  }
}

const PREFER_READONLY: Message = Message.new("preferReadonly", "Member '{{name}}' is never reassigned; mark it as `readonly`.");

const enum TypeToClassRelation {
  ClassAndInstance,
  Class,
  Instance,
  None,
}

const enum ParameterOrPropertyDeclarationKind {
  Parameter,
  Property,
}
type ParameterOrPropertyDeclaration =
  | { readonly kind: ParameterOrPropertyDeclarationKind.Parameter; readonly value: Param }
  | { readonly kind: ParameterOrPropertyDeclarationKind.Property; readonly value: Member };

/** An entry of upstream's `privateModifiableMembers` or `privateModifiableStatics`. */
class PrivateModifiable implements Value {
  constructor(
    public name: Bytes,
    public node: ParameterOrPropertyDeclaration,
    public isStatic: boolean,
    public isModified: boolean,
    public hasConstructorModifications: boolean,
  ) {}

  moved(): PrivateModifiable {
    return new PrivateModifiable(this.name, this.node, this.isStatic, this.isModified, this.hasConstructorModifications);
  }

  become(this: Pinned<PrivateModifiable>, other: PrivateModifiable): void {
    this.name = other.name;
    this.node = other.node;
    this.isStatic = other.isStatic;
    this.isModified = other.isModified;
    this.hasConstructorModifications = other.hasConstructorModifications;
  }
}

export class ClassScope implements Value {
  constructor(
    public class_: Class,
    public classType: Type | null,
    readonly privateModifiables: Inline<Pinned<Records<PrivateModifiable>>>,
    /** Maps a name and whether it's static to its index in `privateModifiables`. */
    readonly positions: Inline<Pinned<HashMap<[Bytes, boolean], usize, typeof OfBytesAndBoolean>>>,
  ) {}

  moved(): ClassScope {
    return new ClassScope(this.class_, this.classType, this.privateModifiables.moved(), this.positions.moved());
  }

  become(this: Pinned<ClassScope>, other: ClassScope): void {
    this.class_ = other.class_;
    this.classType = other.classType;
    this.privateModifiables.become(other.privateModifiables);
    this.positions.become(other.positions);
  }

  position(this: Pinned<ClassScope>, name: Bytes, isStatic: boolean): usize | null {
    return this.positions.get([name, isStatic]);
  }

  push(this: Pinned<ClassScope>, member: Pinned<PrivateModifiable>): void {
    "use inline";
    this.positions.insert([member.name, member.isStatic], this.privateModifiables.length);
    this.privateModifiables.push(member);
  }

  addDeclaredVariable(this: Pinned<ClassScope>, node: ParameterOrPropertyDeclaration, onlyInlineLambdas: boolean): void {
    let flags: u32;
    let initializer: Expr | null;
    let key: Key | null;
    if (node.kind === ParameterOrPropertyDeclarationKind.Parameter) {
      const param = node.value;
      flags = param.flags();
      initializer = param.default();
      key = null;
    } else {
      const member = node.value;
      flags = member.flags();
      initializer = member.init();
      key = member.key();
    }
    if (!((flags & FLAGS_PRIVATE) !== 0 || (key !== null && key.isPrivate())) || (flags & (FLAGS_ACCESSOR | FLAGS_READONLY)) !== 0) return;
    const isOxlint =
      node.kind === ParameterOrPropertyDeclarationKind.Parameter ? node.value.file.language.isOxlint : node.value.file.language.isOxlint;
    // tsgolint doesn't count a member without an initializer as a lambda either.
    if (onlyInlineLambdas && (initializer !== null ? initializer.isParenthesized() || initializer.asFn()?.isArrow() !== true : isOxlint))
      return;
    // tsgolint 7.0 skips `private [a] = 1`.
    if (isOxlint && key !== null && key.isComputed()) return;
    let memberName: Bytes | null;
    if (node.kind === ParameterOrPropertyDeclarationKind.Parameter) {
      const param = node.value;
      const ident = param.pat().asIdent();
      memberName = ident !== null ? ident.bytes() : null;
    } else {
      const member = node.value;
      memberName = key !== null ? getMemberName(key, member.file) : null;
    }
    if (memberName === null) return;
    // tsgolint skips `private "" = 1`.
    if (isOxlint && memberName.length === 0) return;
    const isStatic = (flags & FLAGS_STATIC) !== 0;
    const existing = this.position(memberName, isStatic);
    const existing2 =
      existing !== null ? (existing < this.privateModifiables.length ? this.privateModifiables.room[existing] : null) : null;
    if (existing2 !== null) {
      existing2.node = node;
      return;
    }
    this.push(new PrivateModifiable(memberName, node, isStatic, /* isModified */ false, /* hasConstructorModifications */ false));
  }

  addVariableModificationByName(this: Pinned<ClassScope>, expression: Expr, memberName: Bytes, isDirectlyInsideConstructor: boolean): void {
    const named = this.position(memberName, false);
    const named2 = this.position(memberName, true);
    if (named === null && named2 === null) return;
    const class_ = this.class_;
    if (this.classType === null) {
      const classType = class_.typeAtLocation();
      this.classType = isIntersectionType(classType) ? (classType.types().first() ?? classType) : classType;
    }
    const classType = this.classType;
    const modifierType = expression.ty();
    const relation = modifierType.isUnresolved() ? TypeToClassRelation.ClassAndInstance : getTypeToClassRelation(modifierType, classType);
    const all: Lasting<(usize | null)[]> = [named, named2];
    for (const item of all) {
      if (item === null) continue;
      if (item >= this.privateModifiables.length) continue;
      const it = this.privateModifiables.room[item];
      if (relation === TypeToClassRelation.Instance && isDirectlyInsideConstructor) {
        it.hasConstructorModifications = true;
        continue;
      }
      let holds: boolean;
      if (it.isStatic) {
        if (relation === TypeToClassRelation.Class || relation === TypeToClassRelation.ClassAndInstance) holds = true;
        else holds = false;
      } else {
        if (relation === TypeToClassRelation.Instance || relation === TypeToClassRelation.ClassAndInstance) holds = true;
        else holds = false;
      }
      it.isModified ||= holds;
    }
  }
}

/** The classes that have a private member that isn't `readonly`. */
export class ClassScopes implements Value {
  constructor(
    readonly scopes: Inline<Pinned<Records<ClassScope>>>,
    /** Maps each class to its scope's index in `scopes`. */
    readonly positions: Inline<Pinned<IdMap<Class, usize>>>,
  ) {}

  moved(): ClassScopes {
    return new ClassScopes(this.scopes.moved(), this.positions.moved());
  }
}

function getMemberName(key: Key, file: File): Bytes | null {
  const kind = key.kind;
  switch (kind.kind) {
    case KeyKindTag.Ident:
      return kind.value.bytes();
    case KeyKindTag.Private:
      return kind.value.bytes();
    case KeyKindTag.String:
      return kind.value.bytes();
    case KeyKindTag.ComputedNumber:
      return kind.value.bytes();
    case KeyKindTag.Number: {
      const name = kind.value;
      // A `bigint` isn't a `NumericLiteral`. tsgolint uses its source text as the name.
      const text = slice(file, key.span(file));
      if (endsWithText(text, "n")) return file.language.isOxlint ? text : null;
      return name.bytes();
    }
    case KeyKindTag.ComputedString:
      return null;
    case KeyKindTag.Computed: {
      const expression = kind.value;
      const expressionKind = expression.kind();
      if (expressionKind.kind === ExprKindTag.Dot) {
        const obj = expressionKind.obj;
        if (!expression.isParenthesized() && !obj.isParenthesized() && obj.isIdent("Symbol")) return expression.text();
      }
      return null;
    }
  }
}

/** tsgolint's `typeIsOrHasBaseType`: true if the type or any of its base types, at any depth, has `baseType`'s symbol. */
function tsgolintTypeIsOrHasBaseType(ty: Type, baseType: Type): boolean {
  const baseSymbol = baseType.getSymbol();
  if (baseSymbol === null) return false;
  const queue = pinned(new Vec<Type>(64));
  const seen = pinned(IdSet.new<Type>());
  queue.push(ty);
  while (queue.length > 0) {
    const current = queue.pop();
    if (!seen.insert(current)) continue;
    if (current.getSymbol()?.eq(baseSymbol) === true) return true;
    if (isObjectType(current) && isObjectFlagSet(current, OBJECT_FLAGS_CLASS | OBJECT_FLAGS_INTERFACE)) {
      const iterator = pinned(current.getBaseTypes().intoIter());
      for (let next = iterator.next(); next !== null; next = iterator.next()) queue.push(next);
    }
  }
  return false;
}

function getTypeToClassRelation(ty: Type, classType: Type): TypeToClassRelation {
  if (ty.isIntersection()) {
    let result = TypeToClassRelation.None;
    const iterator = pinned(ty.types().intoIter());
    for (let subType = iterator.next(); subType !== null; subType = iterator.next()) {
      const typeToClassRelation = getTypeToClassRelation(subType, classType);
      if (typeToClassRelation === TypeToClassRelation.Class) {
        if (result === TypeToClassRelation.Instance) return TypeToClassRelation.ClassAndInstance;
        result = TypeToClassRelation.Class;
      } else if (typeToClassRelation === TypeToClassRelation.Instance) {
        if ((result as TypeToClassRelation) === TypeToClassRelation.Class) return TypeToClassRelation.ClassAndInstance;
        result = TypeToClassRelation.Instance;
      }
    }
    return result;
  }
  if (ty.isUnion()) {
    // A union of the class or an instance with anything else can't access private members. That's a separate error.
    const first = ty.types().first();
    if (first !== null) return getTypeToClassRelation(first, classType);
    return TypeToClassRelation.None;
  }
  if (ty.getSymbol() === null) return TypeToClassRelation.None;
  const isOrHasBaseType = classType.file.language.isOxlint
    ? tsgolintTypeIsOrHasBaseType(ty, classType)
    : typeIsOrHasBaseType(ty, classType);
  if (!isOrHasBaseType) return TypeToClassRelation.None;
  if (isObjectType(ty) && isObjectFlagSet(ty, OBJECT_FLAGS_ANONYMOUS)) return TypeToClassRelation.Class;
  return TypeToClassRelation.Instance;
}

/** A node of TypeScript's AST, as far as `isDestructuringAssignment` needs it. */
const enum TsNodeLikeKind {
  /** The expression wrapped in that many of its parentheses. */
  Expr,
  /** A `PropertyAssignment`, a `ShorthandPropertyAssignment` or a `SpreadAssignment`. */
  Prop,
  Other,
}
type TsNodeLike =
  | { readonly kind: TsNodeLikeKind.Expr; readonly first: Expr; readonly second: usize }
  | { readonly kind: TsNodeLikeKind.Prop; readonly value: Prop }
  | { readonly kind: TsNodeLikeKind.Other };

/**
 * If `e` is the `a = 1` in the `{ a = 1 }` of a destructuring assignment, returns that property. TypeScript has no
 * node for the `a = 1`.
 */
function shorthandWithDefault(e: Expr): Prop | null {
  const kind = e.kind();
  const parent = e.parent();
  if (kind.kind === ExprKindTag.Assign && parent.kind === NodeKind.Prop) {
    const prop = parent.value;
    if (prop.kind() === PropKind.Shorthand) return prop;
  }
  return null;
}

function tsParent(node: TsNodeLike): TsNodeLike {
  switch (node.kind) {
    case TsNodeLikeKind.Expr: {
      const { first: e, second: parens } = node;
      if (e.isParenthesized()) {
        const rest = e.parens();
        if (parens < rest.length) return { kind: TsNodeLikeKind.Expr, first: e, second: parens + 1 };
      }
      const parent = e.parent();
      switch (parent.kind) {
        case NodeKind.Expr: {
          const parent2 = parent.value;
          if (parent2.nonNullCount() > 1) {
            // `a!!` is two nodes in TypeScript, and the outer one is the inner one's parent.
            return { kind: TsNodeLikeKind.Other };
          }
          const parent3 = parent.value;
          const prop = shorthandWithDefault(parent3);
          if (prop !== null) return { kind: TsNodeLikeKind.Prop, value: prop };
          return { kind: TsNodeLikeKind.Expr, first: parent3, second: 0 };
        }
        case NodeKind.Prop: {
          const prop = parent.value;
          if (prop.value()?.eq2(e) === true && !prop.isJsxAttribute()) return { kind: TsNodeLikeKind.Prop, value: prop };
          break;
        }
      }
      return { kind: TsNodeLikeKind.Other };
    }
    case TsNodeLikeKind.Prop: {
      const prop = node.value;
      const parent = prop.parent();
      if (parent.kind === NodeKind.Expr) {
        const object = parent.value;
        return { kind: TsNodeLikeKind.Expr, first: object, second: 0 };
      }
      return { kind: TsNodeLikeKind.Other };
    }
    case TsNodeLikeKind.Other:
      return { kind: TsNodeLikeKind.Other };
  }
  unreachable();
}

function isDestructuringAssignment(node: Expr): boolean {
  let current = tsParent({ kind: TsNodeLikeKind.Expr, first: node, second: 0 });
  for (;;) {
    const parent = tsParent(current);
    if (parent.kind === TsNodeLikeKind.Expr && parent.second === 0) {
      const parentExpr = parent.first;
      const kind = parentExpr.kind();
      switch (kind.kind) {
        case ExprKindTag.Object:
        case ExprKindTag.Array:
          break;
        case ExprKindTag.Spread: {
          const tsNodeLike = tsParent(parent);
          if (!(tsNodeLike.kind === TsNodeLikeKind.Expr && tsNodeLike.second === 0 && tsNodeLike.first.kind().kind === ExprKindTag.Array)) {
            return false;
          }
          break;
        }
        case ExprKindTag.Assign:
          if (kind.op === 255) {
            const target = kind.target;
            if (current.kind === TsNodeLikeKind.Expr && current.second === 0 && current.first.kind().kind === ExprKindTag.Dot) return false;
            if (current.kind === TsNodeLikeKind.Expr) return current.first.eq2(target);
            return false;
          }
          return false;
        default:
          return false;
      }
    } else if (parent.kind === TsNodeLikeKind.Prop) {
      const prop = parent.value;
      if (prop.kind() !== PropKind.Spread) return false;
    } else {
      return false;
    }
    current = parent as TsNodeLike;
  }
}

/** Upstream's `handlePropertyAccessExpression`. Returns true if it adds a modification. */
function isModifiedPropertyAccess(node: Expr): boolean {
  if (!node.isParenthesized()) {
    const parent = node.parent();
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      switch (kind.kind) {
        case ExprKindTag.Assign: {
          const target = kind.target;
          if (shorthandWithDefault(parent2) === null) return target.eq2(node);
          break;
        }
        case ExprKindTag.Binary:
          return false;
        case ExprKindTag.Unary:
          if (
            kind.op === UnOp.Delete ||
            kind.op === UnOp.PreInc ||
            kind.op === UnOp.PreDec ||
            kind.op === UnOp.PostInc ||
            kind.op === UnOp.PostDec
          )
            return true;
          break;
      }
    }
  }
  return isDestructuringAssignment(node);
}

/**
 * tsgolint uses the TypeScript parser's idea of a constructor: `static constructor() {}` is one,
 * `"constructor"<T>() {}` and `*"constructor"() {}` are methods.
 */
function isConstructor(member: Member): boolean {
  "use inline";
  if (member.file.language.isOxlint) return member.kind() === MemberKind.Constructor;
  return member.isConstructor();
}

/**
 * Returns the innermost class around `node`, and whether `node` is directly in its constructor, not in a function
 * nested in it.
 */
function enclosingClass(node: Expr): [Class, boolean] | null {
  let innermostFunction: Func | null = null;
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: node }));
  for (let ancestor = iterator.next(); ancestor !== null; ancestor = iterator.next()) {
    if (ancestor.kind === NodeKind.Func && innermostFunction === null) {
      innermostFunction = ancestor.value;
    } else if (ancestor.kind === NodeKind.Class) {
      const class_ = ancestor.value;
      let isDirectlyInsideConstructor: boolean;
      if (innermostFunction !== null) {
        const owner = innermostFunction.owner();
        isDirectlyInsideConstructor = owner.kind === NodeKind.Member && isConstructor(owner.value);
      } else {
        isDirectlyInsideConstructor = false;
      }
      return [class_, isDirectlyInsideConstructor];
    }
  }
  return null;
}

/**
 * Returns the type to annotate the `PropertyDefinition` with. Once the property is `readonly`, its literal
 * initializer's type is no longer widened.
 */
function getTypeAnnotation(member: Member, key: Key): Pinned<Buf> | null {
  // typescript-eslint and tsgolint don't annotate `#a = 0`, so the constructor can't assign other numbers anymore.
  if (member.ty() !== null || !(key.kind.kind === KeyKindTag.Ident || key.kind.kind === KeyKindTag.Private)) return null;
  const violatingType = member.typeAtLocation();
  const init = member.init();
  if (init === null) return null;
  const initializerType = init.ty();
  if (initializerType.eq2(violatingType) || !isLiteralType(initializerType)) return null;
  const annotation = pinned(violatingType.toText());
  // The enum's name has to resolve to the enum here.
  if (isTypeFlagSet(initializerType, TYPE_FLAGS_ENUM_LITERAL)) {
    const variable = findVariable_VecU8(nodeScope({ kind: NodeKind.Member, value: member }), annotation);
    if (variable === null) return null;
    const file = variable.file;
    const variable2 = variable.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    let definition: Declaration | null = null;
    for (const item of all) {
      const declaration = newDeclaration(file, item);
      if (isTypeDefinition(declaration)) {
        definition = declaration;
        break;
      }
    }
    if (definition === null) return null;
    let definitionType: Type;
    if (definition.kind === DeclarationTag.ImportSpec && member.file.language.isOxlint) {
      const specifier = definition.value;
      // tsgolint resolves the name through the import to the enum.
      const specifierTsSymbol = lintTypesLocateNameOfTsSymbol(specifier);
      if (specifierTsSymbol === null) return null;
      definitionType = specifierTsSymbol.skipAlias().getDeclaredType();
    } else {
      const astNodeNode = declarationNode(definition);
      if (astNodeNode === null) return null;
      definitionType = nodeTy(astNodeNode);
    }
    if (!definitionType.eq2(violatingType)) return null;
  }
  return annotation;
}

function report(cx: Pinned<Cx<PreferReadonly, Pinned<ClassScopes>>>, violating: Pinned<PrivateModifiable>): void {
  const file = cx.base.file;
  const node = violating.node;
  if (node.kind === ParameterOrPropertyDeclarationKind.Parameter) {
    const param = node.value;
    // The `?` and the type annotation are part of the `Identifier`.
    let loc = getParameterPropertyHeadLoc(param, violating.name);
    if (cx.base.file.language.isOxlint) {
      const next = param.span().start;
      loc = loc.withStart(next);
    }
    // tsgolint's message has only the name.
    const name = cx.base.file.language.isOxlint ? param.pat().span() : param.bindingSpan();
    const gone = pinned(
      cx
        .report(loc, PREFER_READONLY)
        .data<Bytes>("name", slice(file, name))
        .fix(fixer => pinned(fixerInsertBefore(fixer, param.pat(), "readonly "))),
    );
    gone.drop();
    return;
  }
  const member = node.value;
  const key = member.key();
  if (key === null) return;
  const nameNode = key.innerSpan(file);
  const isPropertyDefinition = (member.flags() & FLAGS_ABSTRACT) === 0;
  const isOxlint = cx.base.file.language.isOxlint;
  // tsgolint reports every property from its decorators to the end of its name.
  const loc = isOxlint
    ? Span.new(member.span().start, key.span(file).end)
    : !isOxlint && isPropertyDefinition
      ? getMemberHeadLoc(member)
      : member.span();
  const hasConstructorModifications = violating.hasConstructorModifications;
  const gone = pinned(
    cx
      .report(loc, PREFER_READONLY)
      .data<Bytes>("name", slice(file, nameNode))
      .fix(fixer => {
        const readonlyInsertionTarget = isPropertyDefinition && key.isComputed() ? key.span(file) : nameNode;
        const fixes = pinned(vecOf<Pinned<Fix>>([pinned(fixerInsertBefore(fixer, readonlyInsertionTarget, "readonly "))]));
        // tsgolint also annotates an abstract property.
        if ((isPropertyDefinition || isOxlint) && hasConstructorModifications) {
          const typeAnnotation = getTypeAnnotation(member, key);
          if (typeAnnotation !== null) {
            // tsgolint writes the type before the `?` of `x? = 1`, which doesn't parse.
            const at = isOxlint ? skipTrivia(file.hir.text, nameNode.end) : null;
            const questionOrExclamation =
              at !== null && at < file.hir.text.length && (file.hir.text[at] === 63 || file.hir.text[at] === 33) ? at : null;
            const annotated =
              questionOrExclamation !== null ? Span.new(questionOrExclamation, (questionOrExclamation + 1) >>> 0) : nameNode;
            fixes.push(fixerInsertAfter<Span, Pinned<Buf>>(fixer, annotated, concat(letters(": "), typeAnnotation.bytes())));
          }
        }
        return fixes;
      }),
  );
  gone.drop();
}
