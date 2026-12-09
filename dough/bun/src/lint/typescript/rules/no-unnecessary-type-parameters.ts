"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { aim, aimed } from "../../../../rust/pointers.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Class, FnBodyKind, type Func, Member, TypeParam } from "../../ast/decl.ts";
import { ExprKindTag } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace2 } from "../../fix.ts";
import { Kind as LintRuleKind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, type SemanticSymbol, referenceList } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { type TokensToken, tokensAfter, tokensBefore2 } from "../../tokens/index.ts";
import { IdMap, IdSet } from "../../types/id-set.ts";
import { OfTsNode, TsNode } from "../../types/node.ts";
import type { Signature } from "../../types/signature.ts";
import { isTypeReference } from "../../types/tsutils.ts";
import { type Type, type TypeList, TypeStructureKind } from "../../types/ty.ts";
import { Rc } from "../../../model/alloc/rcs/rc.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { query } from "../../../model/lint/ast.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  type NodeRef,
  TYPE_FLAGS_OBJECT,
  TYPE_FLAGS_TYPE_PARAMETER,
  TYPE_FLAGS_UNION_OR_INTERSECTION,
} from "../../../sema/check/services/vocabulary.ts";
import { FnKind, Keyword, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind as SemaNodeKind, type Node as SemaNodeNode } from "../../../sema/node.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Disallow type parameters that aren't used multiple times. */
export class NoUnnecessaryTypeParameters implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unnecessary-type-parameters", LintRuleKind.Problem)
      .getHasSuggestions()
      .withPresets(PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs().classes();
  }

  static new(given: Lasting<Json[]>): NoUnnecessaryTypeParameters {
    return new NoUnnecessaryTypeParameters();
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onFunc(node: Func, cx: Pinned<Cx<NoUnnecessaryTypeParameters, Pinned<State>>>): void {
    const typeParameters = node.typeParams();
    // Upstream doesn't listen for a `TSConstructSignatureDeclaration`.
    if (typeParameters.isEmpty(TypeParam) || node.kind() === FnKind.ConstructSignature) return;
    const body = node.body();
    let startOfBody: u32 | null;
    switch (body.kind) {
      case FnBodyKind.Block: {
        const bodySpan = node.bodySpan();
        startOfBody = bodySpan !== null ? bodySpan.start : null;
        break;
      }
      case FnBodyKind.Expr: {
        const body2 = body.value;
        if (cx.base.file.language.isOxlint && body2.asFn() !== null && !body2.isParenthesized()) {
          // For tsgolint whatever a returned function mentions is part of the signature.
          startOfBody = null;
          break;
        }
        startOfBody = body.value.span().start;
        break;
      }
      case FnBodyKind.None: {
        const returnType = node.returnType();
        startOfBody = returnType !== null ? returnType.annotationSpan().end : null;
        break;
      }
    }
    checkNode(cx, typeParameters, startOfBody ?? 0xffffffff, "function", known => {
      const tsNode = node.tsNode();
      const { countsByType, withoutTypeParameters } = known;
      const count = (): Pinned<Rc<Pinned<HashMap<TsNode, u32, typeof OfTsNode>>, Pinned<HashMap<TsNode, u32, typeof OfTsNode>>>> => {
        const counts = pinned(HashMap.default2<TsNode, u32, typeof OfTsNode>(OfTsNode));
        collectTypeParameterUsageCounts(tsNode, counts, false, withoutTypeParameters);
        return Rc.of<Pinned<HashMap<TsNode, u32, typeof OfTsNode>>, Pinned<HashMap<TsNode, u32, typeof OfTsNode>>>(counts);
      };
      const kind = tsNode.kind();
      if (kind === SemaNodeKind.CallSignature || kind === SemaNodeKind.Constructor) return count();
      // Each overload of a function has the function's type, with the signatures of all overloads.
      const ty = tsNode.getTypeAtLocation();
      return Rc.another(countsByType.getOrInsertWith(ty, count).it);
    });
  }

  onClass(node: Class, cx: Pinned<Cx<NoUnnecessaryTypeParameters, Pinned<State>>>): void {
    const typeParameters = node.typeParams();
    if (typeParameters.isEmpty(TypeParam)) return;
    const isOxlint = cx.base.file.language.isOxlint;
    checkNode(cx, typeParameters, node.bodySpan().start, "class", known => {
      const counts = pinned(HashMap.default2<TsNode, u32, typeof OfTsNode>(OfTsNode));
      const known2 = known.withoutTypeParameters;
      for (const typeParameter of typeParameters.each(TypeParam)) {
        collectTypeParameterUsageCounts(typeParameter.tsNode(), counts, true, known2);
      }
      // tsgolint also looks at the `extends` and `implements` clauses. Upstream has already exempted a type
      // parameter that's used as a type argument.
      const self = node.tsNode();
      const children = query<Lasting<SemaNodeNode[]>>(self.file, q => q.nodeChildren(self.raw));
      for (const item of children) {
        const item2 = TsNode.new(self.file, self.raw.file, item);
        if (!(isOxlint && item2.kind() === SemaNodeKind.HeritageClause)) continue;
        const children2 = query<Lasting<SemaNodeNode[]>>(item2.file, q => q.nodeChildren(item2.raw));
        for (const item of children2) {
          const heritageType = TsNode.new(item2.file, item2.raw.file, item);
          collectTypeParameterUsageCounts(heritageType, counts, true, known2);
        }
      }
      // A static block has no type.
      for (const member of node.members().each(Member)) {
        if (member.kind() === MemberKind.StaticBlock) continue;
        collectTypeParameterUsageCounts(member.tsNode(), counts, true, known2);
      }
      return Rc.of<Pinned<HashMap<TsNode, u32, typeof OfTsNode>>, Pinned<HashMap<TsNode, u32, typeof OfTsNode>>>(counts);
    });
  }
}

const REPLACE_USAGES_WITH_CONSTRAINT: Message = Message.new(
  "replaceUsagesWithConstraint",
  "Replace all usages of type parameter with its constraint.",
);

const SOLE: Message = Message.new("sole", "Type parameter {{name}} is {{uses}} in the {{descriptor}} signature.");

/** True if ESLint has a `TSClassImplements` or a `TSInterfaceHeritage` for it, not a `TSTypeReference`. */
function isHeritage(ty: TypeNode): boolean {
  const parent = ty.parent();
  if (parent.kind === NodeKind.Class) {
    const class_ = parent.value;
    const around = class_.extendsArgs().around(ty.span().start, TypeNode);
    return !(around !== null && around.eq(ty));
  }
  if (parent.kind === NodeKind.Stmt) {
    const statement = parent.value;
    return statement.tag() === StmtTag.Interface;
  }
  return false;
}

/**
 * True if the reference is a whole type argument of anything but `Array` and `ReadonlyArray`, which are handled
 * through the types.
 */
function isTypeArgument(reference: Reference): boolean {
  const node = reference.node();
  if (node.kind !== NodeKind.Type) return false;
  const typeReference = node.value;
  const kind = typeReference.kind();
  if (!(kind.kind === TypeKindTag.Ref && kind.name.len() === 1) || isHeritage(typeReference)) return false;
  const parent = typeReference.parent();
  switch (parent.kind) {
    case NodeKind.Type: {
      const outer = parent.value;
      const kind = outer.kind();
      if (kind.kind === TypeKindTag.Ref) {
        const name = kind.name;
        return !(name.is("Array") || name.is("ReadonlyArray")) || isHeritage(outer);
      }
      if (kind.kind === TypeKindTag.Heritage || kind.kind === TypeKindTag.Typeof || kind.kind === TypeKindTag.Import) return true;
      return false;
    }
    case NodeKind.Expr: {
      const outer = parent.value;
      switch (outer.kind().kind) {
        case ExprKindTag.Call:
        case ExprKindTag.New:
        case ExprKindTag.TaggedTemplate:
        case ExprKindTag.Instantiation:
        case ExprKindTag.Jsx:
          return true;
        default:
          return false;
      }
      break;
    }
    case NodeKind.Class:
      // `extends Base<T>`
      return true;
    default:
      return false;
  }
}

/**
 * True if tsgolint counts it as a reference: an identifier whose parent is a type node. Not the `T` in `T.Member`,
 * whose parent is a qualified name.
 */
function isIdentifierOfTypeNode(reference: Reference): boolean {
  const node = reference.node();
  if (node.kind === NodeKind.Type) {
    const kind = node.value.kind();
    if (kind.kind === TypeKindTag.Ref) return kind.name.len() === 1;
    if (kind.kind === TypeKindTag.Predicate) return true;
    return false;
  }
  if (node.kind === NodeKind.Expr) {
    const expr = node.value;
    // `typeof T`, where a value with that name shares a symbol with the type parameter.
    const parent = expr.parent();
    if (parent.kind === NodeKind.Type) {
      if (parent.value.kind().kind === TypeKindTag.Typeof) return true;
    }
    return false;
  }
  return false;
}

function isTypeParameterRepeatedInAst(node: TypeParam, references: Lasting<Reference[]>, startOfBody: u32, isOxlint: boolean): boolean {
  const definition = node.span();
  let total: i32 = 0;
  for (const reference of references) {
    const identifier = reference.span();
    // These don't count: anything inside the type parameter's definition, anything outside the signature, and a
    // value with the same name.
    if ((identifier.start < definition.end && identifier.end > definition.start) || identifier.start > startOfBody) continue;
    const isReference = isOxlint ? isIdentifierOfTypeNode(reference) : reference.isType();
    if (!isReference) continue;
    // tsgolint handles a type argument through the types: `Missing<T> & { a: 1 }` is `any`, so it has no `T`.
    if (!isOxlint && isTypeArgument(reference)) return true;
    total = (total + 1) | 0;
    if (total >= 2) return true;
  }
  return false;
}

export class State implements Value {
  constructor(
    /** The counts for a function's type. */
    readonly countsByType: Inline<
      Pinned<IdMap<Type, Pinned<Rc<Pinned<HashMap<TsNode, u32, typeof OfTsNode>>, Pinned<HashMap<TsNode, u32, typeof OfTsNode>>>>>>
    >,
    readonly withoutTypeParameters: Inline<Pinned<IdSet<Type>>>,
  ) {}

  moved(): State {
    return new State(this.countsByType.moved(), this.withoutTypeParameters.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      IdMap.default(() =>
        HashMap.default2<
          u32,
          Pinned<Rc<Pinned<HashMap<TsNode, u32, typeof OfTsNode>>, Pinned<HashMap<TsNode, u32, typeof OfTsNode>>>>,
          typeof ManualsOfU32
        >(ManualsOfU32),
      ),
      IdSet.default(),
    );
  }
}

/** Upstream's `collectTypeParameterUsageCounts`: how often each type parameter appears in a type. */
class UsageCounter implements Value {
  constructor(
    readonly foundIdentifierUsages: Pinned<HashMap<TsNode, u32, typeof OfTsNode>>,
    /** True if the type parameters belong to a class or one of its methods. */
    readonly fromClass: boolean,
    /** Upstream stores the property lists. Each type has its own. */
    readonly visitedSymbolLists: Inline<Pinned<IdSet<Type>>>,
    readonly typeUsages: Inline<Pinned<IdMap<Type, u32>>>,
    readonly visitedConstraints: Inline<Pinned<HashSet<TsNode, typeof OfTsNode>>>,
    public visitedDefault: boolean,
    readonly withoutTypeParameters: Pinned<IdSet<Type>>,
    /** The number of type parameters found, plus the number of times something wasn't walked. */
    public foundOrSkipped: u32,
  ) {}

  visitType(this: Pinned<UsageCounter>, ty: Type, uses: Uses, position: TypePosition): void {
    // Seeing the same type more than 3 ** 2 times probably means it's recursive, like
    // `type T = { [P in keyof T]: T }`. If not, whatever it refers to has been counted often enough.
    if (this.withoutTypeParameters.contains(ty)) return;
    const to = this.typeUsages.ids.getOrInsertWithVec(ty.id, () => 0);
    aim<u32>(to, (aimed<u32>(to) + 1) >>> 0);
    const usages = aimed<u32>(to);
    if (usages > 9 || !isSafeToRecurse(init())) {
      this.foundOrSkipped = (this.foundOrSkipped + 1) >>> 0;
      return;
    }
    const before = this.foundOrSkipped;
    this.visitParts(ty, uses, position);
    if (this.foundOrSkipped === before) this.withoutTypeParameters.insert(ty);
  }

  visitTypesList(this: Pinned<UsageCounter>, types: Type | null, uses: Uses): void {
    "use inline";
    const all: Lasting<Type[]> = types !== null ? [types] : [];
    for (const ty of all) this.visitType(ty, uses, TypePosition.Other);
  }

  visitTypesListTypeList(this: Pinned<UsageCounter>, types: TypeList, uses: Uses): void {
    const iterator = pinned(types.intoIter());
    for (let ty = iterator.next(); ty !== null; ty = iterator.next()) this.visitType(ty, uses, TypePosition.Other);
  }

  visitParts(this: Pinned<UsageCounter>, ty: Type, uses: Uses, position: TypePosition): void {
    const flags = ty.flags();
    if ((flags & TYPE_FLAGS_TYPE_PARAMETER) !== 0) {
      this.visitTypeParameter(ty, uses);
      return;
    }
    if (!ty.aliasTypeArguments().isEmpty()) {
      // The type alias's definition isn't examined, so we don't know how often it uses them.
      this.visitTypesListTypeList(ty.aliasTypeArguments(), Uses.Multiple);
      return;
    }
    if ((flags & TYPE_FLAGS_UNION_OR_INTERSECTION) !== 0) {
      this.visitTypesListTypeList(ty.types(), uses);
      return;
    }
    if (isTypeReference(ty)) {
      // A readonly array or tuple uses the type parameter once. A mutable one uses it several times if it's
      // returned. So does any other reference.
      const isReturnType = position === TypePosition.Return;
      const target = ty.tupleTarget();
      const isMultipleUses =
        target !== null
          ? isReturnType && !target.readonly
          : target === null && ty.isArrayType()
            ? isReturnType && isSomeAnd(ty.symbol(), symbol2 => isText(symbol2.getName(), "Array"))
            : true;
      const uses2 = this.fromClass || isMultipleUses ? Uses.Multiple : uses;
      const iterator = pinned(ty.getTypeArguments().intoIter());
      for (let typeArgument = iterator.next(); typeArgument !== null; typeArgument = iterator.next()) {
        this.visitType(typeArgument, uses2, position);
      }
      return;
    }
    if ((flags & TYPE_FLAGS_OBJECT) !== 0) {
      this.visitObjectType(ty);
      return;
    }
    const structure = ty.structure();
    {
      let ty: Type;
      switch (structure.kind) {
        case TypeStructureKind.IndexedAccess: {
          const { objectType, indexType } = structure;
          this.visitType(objectType, uses, TypePosition.Other);
          this.visitType(indexType, uses, TypePosition.Other);
          return;
        }
        case TypeStructureKind.TemplateLiteral:
          this.visitTypesListTypeList(structure.types, uses);
          return;
        case TypeStructureKind.Conditional: {
          const { checkType, extendsType } = structure;
          this.visitType(checkType, uses, TypePosition.Other);
          this.visitType(extendsType, uses, TypePosition.Other);
          return;
        }
        case TypeStructureKind.Index:
          ty = structure.ty;
          break;
        case TypeStructureKind.StringMapping:
          ty = structure.ty;
          break;
        default:
          return;
      }
      // `keyof T`, `Uppercase<T>`
      this.visitType(ty, uses, TypePosition.Other);
    }
  }

  visitTypeParameter(this: Pinned<UsageCounter>, ty: Type, uses: Uses): void {
    this.foundOrSkipped = (this.foundOrSkipped + 1) >>> 0;
    const tySymbol = ty.getSymbol();
    if (tySymbol === null) return;
    const file = tySymbol.file;
    const declarations = query<Lasting<NodeRef[]>>(file, q => q.declarations(tySymbol.id));
    const tySymbolFile = tySymbol.file;
    const declarations2 = query<Lasting<NodeRef[]>>(tySymbolFile, q => q.declarations(tySymbol.id));
    const declaration: TsNode | null = 0 < declarations2.length ? TsNode.of(tySymbolFile, declarations2[0]) : null;
    if (declaration === null) return;
    // The `this` type is declared by the class.
    if (declaration.kind() !== SemaNodeKind.TypeParameter) return;
    const x = this.foundIdentifierUsages.findOrInsert(declaration, 0);
    this.foundIdentifierUsages.rows.values.room[x] = (this.foundIdentifierUsages.rows.values.room[x] + (uses === Uses.One ? 1 : 2)) >>> 0;
    const constraint = declaration.constraint();
    if (constraint !== null && this.visitedConstraints.insert(constraint))
      this.visitType(constraint.getTypeAtLocation(), Uses.One, TypePosition.Other);
    const default_ = declaration.defaultType();
    if (default_ !== null && !this.visitedDefault) {
      this.visitedDefault = true;
      this.visitType(default_.getTypeAtLocation(), Uses.One, TypePosition.Other);
    }
  }

  /**
   * For anything but a reference. The properties of a generic interface or class reference, like `Map<K, V>`, aren't
   * examined.
   */
  visitObjectType(this: Pinned<UsageCounter>, ty: Type): void {
    const properties = ty.getProperties();
    const isOxlint = ty.file.language.isOxlint;
    // tsgolint visits the properties every time, so `{ a: T }` in a parameter and in the return type is two uses.
    if (this.visitedSymbolLists.insert(ty) || isOxlint) {
      const iterator = pinned(properties.intoIter());
      for (let iteratorSymbol = iterator.next(); iteratorSymbol !== null; iteratorSymbol = iterator.next()) {
        this.visitType(iteratorSymbol.getType(), Uses.One, TypePosition.Other);
      }
    } else {
      this.foundOrSkipped = (this.foundOrSkipped + 1) >>> 0;
    }
    const structure = ty.structure();
    if (structure.kind === TypeStructureKind.Mapped) {
      const { typeParameter, constraintType } = structure;
      const nameType = structure.nameType;
      const templateType = structure.templateType;
      this.visitType(typeParameter, Uses.One, TypePosition.Other);
      // `{ [k in "a"]: T }` is like `{ a: T }`, whose properties have already been counted.
      if (properties.isEmpty() && isOxlint) {
        // tsgolint reads the template type from where the checker stores it, which isn't on an instantiation.
        // For an instantiation it visits the constraint type instead. An instantiation has its own type
        // parameter.
        const typeParameterSymbol = typeParameter.getSymbol();
        const declared = typeParameterSymbol !== null ? typeParameterSymbol.getDeclaredType() : null;
        const visited = declared !== null && !declared.eq2(typeParameter) ? constraintType : templateType;
        this.visitType(visited, Uses.One, TypePosition.Other);
      } else if (properties.isEmpty()) {
        this.visitType(templateType, Uses.One, TypePosition.Other);
        // The type parameter's declaration has the constraint from before the instantiation.
        if (getDeclaredConstraintType(typeParameter)?.eq2(constraintType) !== true)
          this.visitType(constraintType, Uses.One, TypePosition.Other);
      }
      // tsgolint doesn't visit the name type.
      if (nameType !== null && !isOxlint) this.visitType(nameType, Uses.One, TypePosition.Other);
    }
    this.visitTypesList(ty.getNumberIndexType(), Uses.Multiple);
    this.visitTypesList(ty.getStringIndexType(), Uses.Multiple);
    const iterator = pinned(ty.getCallSignatures().intoIter());
    for (let signature = iterator.next(); signature !== null; signature = iterator.next()) this.visitSignature(signature);
    const tyIterator = pinned(ty.getConstructSignatures().intoIter());
    for (let signature = tyIterator.next(); signature !== null; signature = tyIterator.next()) this.visitSignature(signature);
  }

  visitSignature(this: Pinned<UsageCounter>, signature: Signature): void {
    const thisParameter = signature.thisParameter();
    if (thisParameter !== null) this.visitType(thisParameter.getType(), Uses.One, TypePosition.Other);
    const iterator = pinned(signature.parameters().intoIter());
    for (let parameter = iterator.next(); parameter !== null; parameter = iterator.next()) {
      this.visitType(parameter.getType(), Uses.One, TypePosition.Other);
    }
    this.visitTypesListTypeList(signature.typeParameters(), Uses.One);
    const typePredicate = signature.getTypePredicate();
    const predicateType = typePredicate !== null ? typePredicate.ty() : null;
    this.visitType(predicateType ?? signature.getReturnType(), Uses.One, TypePosition.Return);
  }
}

/** Upstream's `assumeMultipleUses`: how much one appearance of a type parameter counts. */
const enum Uses {
  One,
  Multiple,
}

/** Upstream's `isReturnType`. */
const enum TypePosition {
  Return,
  Other,
}

function getDeclaredConstraintType(typeParameter: Type): Type | null {
  const typeParameterSymbol = typeParameter.getSymbol();
  if (typeParameterSymbol === null) return null;
  const file = typeParameterSymbol.file;
  const declarations = query(file, q => q.declarations(typeParameterSymbol.id));
  let found: TsNode | null = null;
  for (const declaration of declarations) {
    const item = TsNode.of(file, declaration);
    if (item.kind() === SemaNodeKind.TypeParameter) {
      found = item;
      break;
    }
  }
  if (found === null) return null;
  const constraint = found.constraint();
  if (constraint === null) return null;
  return constraint.getTypeAtLocation();
}

function collectTypeParameterUsageCounts(
  node: TsNode,
  foundIdentifierUsages: Pinned<HashMap<TsNode, u32, typeof OfTsNode>>,
  fromClass: boolean,
  withoutTypeParameters: Pinned<IdSet<Type>>,
): void {
  const counter = pinned(
    new UsageCounter(
      foundIdentifierUsages,
      fromClass,
      /* visitedSymbolLists */ IdSet.new(),
      /* typeUsages */ IdMap.default<Type, u32>(() => HashMap.default2<u32, u32, typeof ManualsOfU32>(ManualsOfU32)),
      /* visitedConstraints */ HashSet.default2(OfTsNode),
      /* visitedDefault */ false,
      withoutTypeParameters,
      /* foundOrSkipped */ 0,
    ),
  );
  const kind = node.kind();
  if (kind === SemaNodeKind.CallSignature || kind === SemaNodeKind.Constructor) {
    const signature = node.getSignatureFromDeclaration();
    if (signature !== null) {
      counter.visitSignature(signature);
      return;
    }
    return;
  }
  counter.visitType(node.getTypeAtLocation(), Uses.One, TypePosition.Other);
}

function replaceUsagesWithConstraint(
  fixer: File,
  typeParameters: List<TypeParam>,
  esTypeParameter: TypeParam,
  variable: SemanticSymbol,
): Pinned<Vec<Pinned<Fix>>> | null {
  const constraint = esTypeParameter.constraint();
  // A constraint of `any` acts like `unknown`.
  const constraintText = constraint !== null && !constraint.isKeyword(Keyword.Any) ? constraint.text() : letters("unknown");
  let isWeakPrecedenceConstraint: boolean;
  if (constraint !== null) {
    switch (constraint.kind().kind) {
      case TypeKindTag.Union:
      case TypeKindTag.Intersection:
      case TypeKindTag.Cond:
      case TypeKindTag.Keyof:
      case TypeKindTag.Readonly:
      case TypeKindTag.UniqueSymbol:
      case TypeKindTag.Fn:
        isWeakPrecedenceConstraint = true;
        break;
      default:
        isWeakPrecedenceConstraint = false;
    }
  } else {
    isWeakPrecedenceConstraint = false;
  }
  let removed: Span;
  if (typeParameters.getLen(TypeParam) === 1) {
    const angleBracketsSpan2 = typeParameters.angleBracketsSpan2();
    if (angleBracketsSpan2 === null) return null;
    removed = angleBracketsSpan2;
  } else {
    if (typeParameters.first(TypeParam)?.eq(esTypeParameter) === true) {
      const iterator = pinned(tokensAfter(fixer, esTypeParameter));
      let commaAfter: TokensToken | null = null;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (isText(next.value(), ",")) {
          commaAfter = next;
          break;
        }
      }
      if (commaAfter === null) return null;
      const tokenAfterComma = tokensAfter(fixer, commaAfter).withComments().next();
      if (tokenAfterComma === null) return null;
      removed = Span.new(esTypeParameter.span().start, tokenAfterComma.raw.start);
    } else {
      const iterator = pinned(tokensBefore2(fixer, esTypeParameter));
      let commaAfter: TokensToken | null = null;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (isText(next.value(), ",")) {
          commaAfter = next;
          break;
        }
      }
      if (commaAfter === null) return null;
      removed = Span.new(commaAfter.raw.start, esTypeParameter.span().end);
    }
  }
  const isOxlint = fixer.language.isOxlint;
  const fixes = pinned(new Vec<Pinned<Fix>>());
  const all = referenceList(variable.file).ofVariable(variable.index);
  const list = referenceList(variable.file).all.all();
  for (const item of all) {
    const reference = new Reference(variable.file, list[item]);
    const isReference = isOxlint ? isIdentifierOfTypeNode(reference) : reference.isType();
    const node = reference.node();
    let typeReference: TypeNode;
    if (node.kind === NodeKind.Type && isReference) {
      typeReference = node.value;
    } else if (node.kind === NodeKind.Expr && isReference && isOxlint) {
      const operand = node.value;
      // tsgolint replaces the identifier's parent, which is the `typeof T` for a value with that name.
      const parent = operand.parent();
      if (parent.kind === NodeKind.Type) typeReference = parent.value;
      else continue;
    } else {
      continue;
    }
    // tsgolint skips references that are removed along with the type parameter, as in `<T extends { a: T }>`.
    const identifier = reference.span();
    if (isOxlint && identifier.start < removed.end && identifier.end > removed.start) continue;
    // tsgolint has a node for parentheses, so `(T)[]` doesn't need more of them.
    const parent = typeReference.parent();
    let holds: boolean;
    done2: {
      if (parent.kind === NodeKind.Type) {
        const grandparent = parent.value;
        switch (grandparent.kind().kind) {
          case TypeKindTag.Array:
          case TypeKindTag.IndexedAccess:
          case TypeKindTag.Intersection:
          case TypeKindTag.Union:
          case TypeKindTag.Cond:
          case TypeKindTag.Keyof:
          case TypeKindTag.Readonly:
            holds = true;
            break done2;
        }
      }
      holds = false;
    }
    const isWeakPrecedenceTypeParent = holds && !(isOxlint && typeReference.isParenthesized());
    const x = isWeakPrecedenceConstraint && isWeakPrecedenceTypeParent;
    fixes.push(
      x
        ? fixerReplace2<TypeNode, Pinned<Buf>>(fixer, typeReference, concat(letters("("), constraintText, letters(")")))
        : fixerReplace2<TypeNode, Bytes>(fixer, typeReference, constraintText),
    );
  }
  fixes.push(pinned(fixerRemove(fixer, removed)));
  return fixes;
}

function checkNode(
  cx: Pinned<Cx<NoUnnecessaryTypeParameters, Pinned<State>>>,
  typeParameters: List<TypeParam>,
  startOfBody: u32,
  descriptor: string,
  countTypeParameterUsage: (
    a: Pinned<State>,
  ) => Pinned<Rc<Pinned<HashMap<TsNode, u32, typeof OfTsNode>>, Pinned<HashMap<TsNode, u32, typeof OfTsNode>>>>,
): void {
  let counts: Pinned<Rc<Pinned<HashMap<TsNode, u32, typeof OfTsNode>>, Pinned<HashMap<TsNode, u32, typeof OfTsNode>>>> | null = null;
  for (const typeParameter of typeParameters.each(TypeParam)) {
    const variable = typeParameter.symbol();
    if (variable === null) continue;
    // If it's written several times, there's no need to look at the types.
    const isOxlint = cx.base.file.language.isOxlint;
    const all = referenceList(variable.file).ofVariable(variable.index);
    const list = referenceList(variable.file).all.all();
    if (
      isTypeParameterRepeatedInAst(
        typeParameter,
        mappedList<u32, Reference>(all, item => new Reference(variable.file, list[item])).all(),
        startOfBody,
        isOxlint,
      )
    )
      continue;
    const name = typeParameter.getName();
    // Inferred types need the type checker.
    if (counts === null) counts = countTypeParameterUsage(cx.state);
    const counts2 = counts;
    // tsgolint counts by symbol, which a class shares with an interface of the same name.
    let declaration: TsNode | null;
    if (isOxlint) {
      const symbol = typeParameter.tsNode().getTypeAtLocation().getSymbol();
      if (symbol !== null) {
        const file = symbol.file;
        const declarations = query<Lasting<NodeRef[]>>(file, q => q.declarations(symbol.id));
        const symbolFile = symbol.file;
        const declarations2 = query<Lasting<NodeRef[]>>(symbolFile, q => q.declarations(symbol.id));
        declaration = 0 < declarations2.length ? TsNode.of(symbolFile, declarations2[0]) : null;
      } else {
        declaration = null;
      }
    } else {
      declaration = typeParameter.tsNode();
    }
    const declaration2 = declaration;
    const x: u32 | null = declaration2 !== null ? counts2.it.value.get(declaration2) : null;
    let uses: string;
    if (x !== null && x === 1) uses = "never used";
    else if (x !== null && x === 2) uses = "used only once";
    else continue;
    // oxlint points at the first use.
    let reportSpan: Span;
    if (isOxlint) {
      const ofVariable = referenceList(variable.file).ofVariable(variable.index);
      const list = referenceList(variable.file).all.all();
      let inAst: Reference | null = null;
      for (const item of ofVariable) {
        const reference = new Reference(variable.file, list[item]);
        if (isIdentifierOfTypeNode(reference)) {
          inAst = reference;
          break;
        }
      }
      reportSpan = inAst !== null ? inAst.span() : name.span();
    } else {
      reportSpan = typeParameter.span();
    }
    const gone = pinned(
      cx
        .report(reportSpan, SOLE)
        .commentsApplyAt(typeParameter.span())
        .data("name", typeParameter.getName())
        .data("descriptor", descriptor)
        .data("uses", uses)
        .labelsWith(labels => {
          const name = typeParameter.getName().bytes();
          labels.first_2(`This is the only usage of type parameter ${asUtf8(name)} in the signature.`);
          labels.push(typeParameter.span(), "");
        })
        .suggest(REPLACE_USAGES_WITH_CONSTRAINT, fixer => replaceUsagesWithConstraint(fixer, typeParameters, typeParameter, variable)),
    );
    gone.drop();
  }
}
