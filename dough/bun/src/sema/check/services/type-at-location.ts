"use on demand";
"use among threads";
import { holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { floatIn } from "../../../../rust/rare.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { latin1, subarray } from "dough";
import {
  CheckerAsEntityNameLookup,
  TypeTest,
  accessorOfLiteral,
  checkExpressionEx,
  checkLiteralMember,
  classSym,
  iteratedTypeIfAny,
  quickTypeOfExpr,
  servicesTypeTest,
  typeOfExpr,
  typeOfLiteralProp,
  typeOfPat,
  typeOfSymbol,
  typeOfThisParameter,
} from "../../../ahead.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { Held } from "../../../model/held.ts";
import "../../../model/rustc-hash.ts";
import { ATOM_NONE, type SemaAtom, empty, prototype } from "../../atom.ts";
import {
  ClassOwnerKind,
  type Decl,
  DeclKind,
  FnOwnerKind,
  MemberOwnerKind,
  ParentKind,
  SYMBOL_ID_NONE,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_PROPERTY,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_VALUE,
  type ScopeId,
  type SymFlags,
  type SymbolId,
  flagsOfMember,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../../bind/index.ts";
import { declaredType, typeFromNode, typeOfEntity } from "../decl.ts";
import { firstDeclarationOfLiteralMember } from "../errors-access.ts";
import { valueDeclarationOfVariableName } from "../errors-assign.ts";
import { isoTypeOfDeclared } from "../errors-isolated-declarations.ts";
import { restElementTypeNode } from "../errors-type-nodes.ts";
import type { Checker } from "../flow.ts";
import {
  atoms,
  beginRecheck,
  checkerBound,
  checkerHir,
  endRecheck,
  intern,
  numberLiteral,
  optionalProperty,
  regular,
  stringLiteral,
} from "../index.ts";
import { servicesSymbolOfRejectedDeclaration, servicesValid, servicesVisitedKind } from "../services.ts";
import { servicesSymbolAtLocation } from "./symbol-at-location.ts";
import type { Services } from "./symbols.ts";
import { type VisitedKind, VisitedKindTag } from "./visited.ts";
import type { NodeRef } from "./vocabulary.ts";
import { baseTypes, declaredMemberName, propRef, symbolOfMember, typeOfProp, typeWithThisArgument, valueDeclaration } from "../shape.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_OPTIONAL,
  FLAGS_STATIC,
  type ImportEqualsId,
  ImportEqualsTargetKind,
  type MemberId,
  MemberKind,
  type PatId,
  PatKindTag,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  type StmtKind,
  StmtKindTag,
  type TypeNodeId,
  TypeNodeKindTag,
  arenaFewMapGet,
  fileInIsInJsdoc,
  fileInIsInWith,
  isParenthesized,
  patIdIsSome,
  stmtIdIsNone,
} from "../../hir.ts";
import { Kind, NODE_FILE, NodeDataKind, Part, kindIsClassLike, nodePart_205, nodeRow } from "../../node.ts";
import type { FileId, Sym } from "../../program.ts";
import {
  MAPPER_ID_IDENTITY,
  type MapperId,
  PROP_FLAGS_METHOD,
  PROP_FLAGS_OPTIONAL,
  Prop,
  type PropFlags,
  type PropSource,
  PropSourceKind,
  TYPE_ID_ANY,
  TYPE_ID_BLANK,
  TYPE_ID_ERROR,
  TYPE_ID_NULL,
  TypeDataKind,
  type TypeId,
  equalsPropSource,
  propSourceCloneIn,
  typeIdIsAny,
} from "../../types.ts";
import { listDeref } from "../../util.ts";

/**
 * `getTypeOfNode`
 *
 * `kind` is the node's classification from `visitedKind`. `start` is its start offset.
 */
export function getTypeOfVisitedNode(self: Checker, file: FileId, kind: VisitedKind, start: u32): TypeId {
  const hir = checkerHir(self, file);
  // Semantic queries aren't answered inside a `with` block.
  if (fileInIsInWith(hir, start)) return TYPE_ID_ERROR;
  let reference: TypeNodeId;
  let index: u32;
  switch (kind.kind) {
    case VisitedKindTag.Expression:
      return typeOfVisitedExpression(self, file, kind.value);
    case VisitedKindTag.Parenthesized:
      return typeOfVisitedExpression(self, file, kind.first);
    case VisitedKindTag.AccessName:
      return typeOfVisitedExpression(self, file, kind.value);
    case VisitedKindTag.BindingName: {
      const pat = kind.value;
      return typeOfBindingName(self, file, pat);
    }
    case VisitedKindTag.JsxIntrinsicTagName: {
      const tag = kind.second;
      // `IsJsxTagName`: the identifier is an expression (`checkIdentifier`). The name `a-b`
      // never resolves.
      if (hir.exprs[tag].kind.kind === ExprKindTag.Ident) {
        const ty = typeOfExpr(self, file, tag);
        return regular(self, ty);
      }
      return TYPE_ID_ERROR;
    }
    case VisitedKindTag.DeclarationName: {
      const { first: decl, second: symbol } = kind;
      return typeOfDeclarationName(self, file, decl, symbol, start);
    }
    case VisitedKindTag.SpecifierPropertyName: {
      const symbol = kind.second;
      // `getImmediateAliasedSymbol`: the type of the symbol the specifier aliases.
      const sym = self.files.sym(file, symbol);
      return typeOfSymbol(self, sym);
    }
    case VisitedKindTag.MemberName:
      // `declareSymbolEx`: a declaration without a name has its own symbol.
      return typeOfMemberName(self, file, kind.value);
    case VisitedKindTag.PropertyName: {
      const p = kind.value;
      if (hir.props[p].key.kind === PropKeyKind.None) return getTypeOfLiteralMember(self, file, p);
      return typeOfLiteralMemberSymbol(self, file, kind.value);
    }
    case VisitedKindTag.LiteralInMemberName: {
      const m = kind.value;
      return typeOfLiteralInComputedName(self, file, hir.members[m].key, start);
    }
    case VisitedKindTag.LiteralInPropertyName: {
      const p = kind.value;
      return typeOfLiteralInComputedName(self, file, hir.props[p].key, start);
    }
    case VisitedKindTag.LiteralInBindingPropertyName: {
      const p = kind.value;
      return typeOfLiteralInComputedName(self, file, hir.patProps[p].key, start);
    }
    case VisitedKindTag.LiteralInEnumMemberName: {
      const m = kind.value;
      const list = hir.enumMembers;
      return typeOfLiteralInComputedName(self, file, { kind: PropKeyKind.Name, value: (list !== null ? list.all() : [])[m].name }, start);
    }
    case VisitedKindTag.LiteralType: {
      const literal = kind.value;
      return typeFromNode(self, file, literal);
    }
    case VisitedKindTag.LiteralTypeOperand: {
      const literal = kind.value;
      const kind2 = hir.types[literal].kind;
      if (kind2.kind === TypeNodeKindTag.NumberLit) {
        const n = kind2.value;
        return numberLiteral(self, -hir.numbers[n], false);
      }
      if (kind2.kind === TypeNodeKindTag.BigIntLit) {
        return intern(self, new Held({ kind: TypeDataKind.BigIntLit, text: kind2.text, negative: false, fresh: false }));
      }
      return TYPE_ID_ERROR;
    }
    case VisitedKindTag.ThisParameter:
      return typeOfThisParameter(self, file, kind.value);
    case VisitedKindTag.HeritageClauseName: {
      const { first: reference2, second: index2 } = kind;
      reference = reference2;
      index = index2;
      break;
    }
    case VisitedKindTag.HeritageClausePropertyAccess: {
      const { first: reference2, second: index2 } = kind;
      reference = reference2;
      index = index2;
      break;
    }
    case VisitedKindTag.ImportEqualsName: {
      const { first: import_, second: index } = kind;
      return typeOfImportEqualsName(self, file, import_, index);
    }
    case VisitedKindTag.BindingPropertyName:
    case VisitedKindTag.Label:
    case VisitedKindTag.TypeReferenceName:
    case VisitedKindTag.ImportTypeQualifierName:
    case VisitedKindTag.ModuleSpecifier:
    case VisitedKindTag.ImportDeferName:
    case VisitedKindTag.ImportAttributeName:
    case VisitedKindTag.JsxNamespacedNamePart:
    case VisitedKindTag.ConstOfAsConst:
    case VisitedKindTag.TypePredicateParameter:
      // No case of `getTypeOfNode` applies.
      return TYPE_ID_ERROR;
  }
  // `getRegularTypeOfExpression` of the access, and of its final name
  // (`isRightSideOfQualifiedNameOrPropertyAccess`).
  const kind2 = hir.types[reference].kind;
  if (kind2.kind !== TypeNodeKindTag.Ref) return TYPE_ID_ERROR;
  const range = kind2.name.range();
  const all = hir.names;
  const [from, to] = range;
  const count = Math.min(to - from, index + 1);
  const names = pinned(new Vec<u32>());
  names.reserve(count);
  for (let i = 0; i < count; i++) names.push(all[from + i].text);
  const scope = checkerBound(self, file).typeScope[reference];
  const ty = typeOfEntity(self, file, scope, names.all());
  return regular(self, ty);
}

/**
 * `getTypeOfNode` of an expression, of the parentheses around it, and of the final name of a
 * property access (`isRightSideOfQualifiedNameOrPropertyAccess`).
 */
function typeOfVisitedExpression(self: Checker, file: FileId, e: ExprId): TypeId {
  const hir = checkerHir(self, file);
  // `getResolvedSymbol`: `NodeIsMissing`
  const kind = hir.exprs[e].kind;
  if (kind.kind === ExprKindTag.Missing || (kind.kind === ExprKindTag.Ident && kind.value === empty)) return TYPE_ID_ERROR;
  const ty = typeOfExportAssignmentName(self, file, e);
  if (ty !== null) return ty;
  // `getRegularTypeOfExpression`
  const kind2 = hir.exprs[e].kind;
  let ty2: TypeId;
  if (kind2.kind === ExprKindTag.Spread) {
    const operand = kind2.value;
    // `checkSpreadExpression`
    const iterable = getTypeOfExpressionAfterCheck(self, file, operand);
    ty2 = iteratedTypeIfAny(self, iterable, false) ?? TYPE_ID_ANY;
  } else {
    ty2 = getTypeOfExpressionAfterCheck(self, file, e);
  }
  return regular(self, ty2);
}

/** `getTypeOfSymbol` of the symbol the name `pat` declares. */
function typeOfBindingName(self: Checker, file: FileId, pat: PatId): TypeId {
  const [declaredIn, first]: [FileId, PatId] = valueDeclarationOfVariableName(self, file, pat);
  const ty = typeOfPat(self, declaredIn, first);
  // `bindVariableDeclarationOrBindingElement`: `const x = require(..)` declares an alias.
  // `getTypeOfNode` of its name is the type of the alias target.
  const required = checkerBound(self, file).patSymbol[pat];
  if (symbolIdIsSome(required) && (checkerBound(self, file).symbol(required).flags & SYM_FLAGS_ALIAS) >>> 0 === SYM_FLAGS_ALIAS) {
    const alias = self.files.sym(file, required);
    return typeOfSymbol(self, alias);
  }
  return ty;
}

/**
 * The type of the string or number literal at `start`, which is the bracketed form of the name
 * `key`.
 */
function typeOfLiteralInComputedName(self: Checker, file: FileId, key: PropKey, start: u32): TypeId {
  if (key.kind !== PropKeyKind.Name) return TYPE_ID_ERROR;
  const name = key.value;
  const all = cowDeref_U8s(checkerHir(self, file).text);
  if (start < all.length && (all[start] === 34 || all[start] === 39 || all[start] === 96)) return stringLiteral(self, name, false);
  const bytes = atoms(self).bytes(name);
  const text = isUtf8(bytes) ? latin1(bytes) : null;
  const value = text !== null ? floatIn(text) : null;
  if (value !== null) return numberLiteral(self, value, false);
  return TYPE_ID_ERROR;
}

/**
 * `getSymbolOfPartOfRightHandSideOfImportEquals`: in `import x = a.b.c`, `a` and `a.b` have
 * the namespace meaning, and so does the `a` of `import x = a`. `getTypeOfNode` returns the
 * declared type of the symbol a name resolves to, falling back to that symbol's type.
 */
function typeOfImportEqualsName(self: Checker, file: FileId, import_: ImportEqualsId, index: usize): TypeId {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const list = hir.importEquals;
  const importEqualsTarget = (list !== null ? list.all() : [])[import_].target;
  if (importEqualsTarget.kind !== ImportEqualsTargetKind.Entity) return TYPE_ID_ERROR;
  const entity = importEqualsTarget.value;
  const range = entity.range();
  const all = hir.names;
  const [from, to] = range;
  const names = pinned(new Vec<u32>());
  names.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) names.push(all[i].text);
  const meaning =
    names.length === 1 || index + 1 < names.length ? SYM_FLAGS_NAMESPACE : SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
  const importEqualsScope = bound.importEqualsScope;
  const scope = (importEqualsScope !== null ? importEqualsScope.all() : [])[import_];
  const symbol = self.files.resolveEntity(file, scope, subarray(names.room, 0, index + 1), meaning);
  let ty: TypeId;
  done: {
    if (symbol !== null) {
      const alias = self.files.resolveAlias(symbol);
      if (alias !== null && (self.files.flags(alias) & SYM_FLAGS_ENUM_MEMBER) !== 0) {
        // `getDeclaredTypeOfEnumMember`
        ty = typeOfSymbol(self, symbol);
        break done;
      }
    }
    if (symbol !== null) {
      const declared = declaredType(self, symbol);
      if (declared === TYPE_ID_ERROR || declared === TYPE_ID_BLANK) ty = typeOfSymbol(self, symbol);
      else ty = declared;
    } else {
      ty = TYPE_ID_ERROR;
    }
  }
  // A single name has the namespace meaning, and its type is `any` only on error.
  if (names.length === 1 && typeIdIsAny(ty)) return TYPE_ID_ERROR;
  return ty;
}

/**
 * `getTypeOfNode` of the bare name in `export = a` or `export default a`, which
 * `IsInExpressionContext` doesn't count as an expression
 * (`isInRightSideOfImportOrExportAssignment`). Returns the declared type of the symbol it
 * resolves to, falling back to that symbol's type.
 */
function typeOfExportAssignmentName(self: Checker, file: FileId, e: ExprId): TypeId | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const files = self.files;
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Ident) return null;
  const name = kind.value;
  const parentOfExpr = bound.parentOfExpr(e);
  if (parentOfExpr.kind !== ParentKind.Stmt) return null;
  const stmt = parentOfExpr.value;
  const holds =
    stmtIdIsNone(stmt) ||
    holdsFor(hir.stmts[stmt].kind, kind => !(kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign));
  if (holds || isParenthesized(hir, e)) return null;
  const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE | SYM_FLAGS_ALIAS;
  const scopeId = arenaFewMapGet(bound.exprScope, e, u32Cmp);
  const sym = scopeId !== null ? files.resolveName(file, scopeId, name, meaning) : null;
  const symbol = sym !== null ? files.resolveAlias(sym) : null;
  // `undefined` and `globalThis` have no symbol here, and the expression has the error type if the name doesn't
  // resolve.
  if (symbol === null) return null;
  if ((self.files.flags(symbol) & SYM_FLAGS_TYPE) !== 0) return declaredType(self, symbol);
  // A namespace import's target can be a copy of the module (`resolveESModuleSymbol`), so the type is read
  // from the alias.
  const scopeId2 = arenaFewMapGet(bound.exprScope, e, u32Cmp);
  const unresolvedSymbol = scopeId2 !== null ? files.resolveName(file, scopeId2, name, meaning) : null;
  return typeOfSymbol(self, unresolvedSymbol ?? symbol);
}

/** `getTypeOfNode` of `decl`'s name, which starts at `start`. `symbol` is `decl`'s symbol. */
function typeOfDeclarationName(self: Checker, file: FileId, decl: Decl, symbol: SymbolId, start: u32): TypeId {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (symbolIdIsNone(symbol)) return TYPE_ID_ERROR;
  const sym = self.files.sym(file, symbol);
  // `IsTypeDeclaration`: the declared type. Otherwise the type of the symbol.
  let isTypeDeclaration: boolean;
  switch (decl.kind) {
    case DeclKind.Fn: {
      const f = decl.value;
      // `getTypeOfSymbol` of a function expression or a class expression is the type of the expression.
      const owner = bound.fns[f].owner;
      if (owner.kind === FnOwnerKind.Expr) return typeOfExpr(self, file, owner.value);
      isTypeDeclaration = false;
      break;
    }
    case DeclKind.Class: {
      const c = decl.value;
      const item = bound.classOwner[c];
      if (item.kind === ClassOwnerKind.Expr) return typeOfExpr(self, file, item.value);
      isTypeDeclaration = true;
      break;
    }
    case DeclKind.Enum:
    case DeclKind.Alias:
    case DeclKind.Interface:
    case DeclKind.TypeParam:
      isTypeDeclaration = true;
      break;
    case DeclKind.ImportDefault: {
      const import_ = decl.value;
      // `import type a from`, `import type { a }`, `export type { a }`: only the clause's `type` counts, not the
      // specifier's.
      isTypeDeclaration = hir.imports[import_].typeOnly;
      break;
    }
    case DeclKind.ImportSpec: {
      const spec = decl.value;
      isTypeDeclaration = hir.imports[hir.importSpecs[spec].import_].typeOnly;
      break;
    }
    case DeclKind.ExportSpec: {
      const spec = decl.value;
      isTypeDeclaration = hir.exports[hir.exportSpecs[spec].export_].typeOnly;
      break;
    }
    default:
      isTypeDeclaration = false;
  }
  // `IsTypeDeclarationName` is false for a name that's a string literal, but
  // `parseImportSpecifier` converts one to an identifier.
  const isIdentifier =
    decl.kind === DeclKind.ImportSpec ||
    holdsFor(cowDeref_U8s(hir.text), all => !(start < all.length && (all[start] === 34 || all[start] === 39)));
  if (isTypeDeclaration && isIdentifier) return declaredType(self, sym);
  return typeOfSymbol(self, sym);
}

/** `getTypeOfSymbol` of the symbol declared by `m`, a member of a class, interface or type literal. */
function typeOfMemberName(self: Checker, file: FileId, m: MemberId): TypeId {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const member = hir.members[m];
  const item = bound.memberOwner[m];
  let container: TypeId;
  switch (item.kind) {
    case MemberOwnerKind.Class: {
      const c = item.value;
      const class_ = self.files.sym(file, bound.classSymbol[c]);
      if ((member.flags & FLAGS_STATIC) !== 0) container = typeOfSymbol(self, class_);
      else container = declaredType(self, class_);
      break;
    }
    case MemberOwnerKind.Interface: {
      const i = item.value;
      const interface_ = self.files.sym(file, bound.interfaceSymbol[i]);
      container = declaredType(self, interface_);
      break;
    }
    case MemberOwnerKind.TypeLiteral: {
      const node = item.value;
      container = typeFromNode(self, file, node);
      break;
    }
    case MemberOwnerKind.None:
      return TYPE_ID_ERROR;
  }
  // A member that isn't a property of its container has the type of its own declaration:
  // `[e]` whose `e` has no type usable as a property name, or is not syntactically a name
  // (`isLateBindableAST`); `#x` outside a class; `1n`.
  const atom = declaredMemberName(self, file, member.key);
  const prop2 = atom !== null ? propRef(self, container, atom) : null;
  const prop: [Pinned<Prop>, MapperId] | null = prop2 !== null ? [prop2[0].cloneIn(), prop2[1]] : null;
  const own: PropSource = { kind: PropSourceKind.Symbol, value: symbolOfMember(self, file, m) };
  if (prop === null) {
    const name = ATOM_NONE;
    const mapper = MAPPER_ID_IDENTITY;
    let flags: PropFlags = 0;
    if ((member.flags & FLAGS_OPTIONAL) !== 0) flags = (flags | PROP_FLAGS_OPTIONAL) >>> 0;
    if (member.kind === MemberKind.Method) flags = (flags | PROP_FLAGS_METHOD) >>> 0;
    const prop2 = pinned(new Prop(name, flags, propSourceCloneIn(own), mapper, /* nameType */ TYPE_ID_BLANK));
    return typeOfProp(self, prop2, MAPPER_ID_IDENTITY);
  }
  const prop3 = prop[0];
  const name = prop3.name;
  // `declareSymbolEx`, `mergeSymbol`, `lateBindMember`: a declaration that the symbol of that
  // name rejected has its own symbol.
  const inTable = valueDeclaration(prop3);
  let hasOwnSymbol: boolean;
  if (inTable !== null && inTable.kind === PropSourceKind.Symbol) {
    hasOwnSymbol = !equalsPropSource(inTable, own);
  } else {
    // The property is combined from declarations with their own type parameters, so ask the binder.
    // `prototype`, which `bindClassLikeDeclaration` declares without a declaration, also rejects a late-bound
    // member.
    const holds =
      bound.isMemberNotInTable(m) ||
      (name === prototype &&
        (member.flags & FLAGS_STATIC) !== 0 &&
        isSomeAnd(flagsOfMember(member), flagsOfMember2 => (flagsOfMember2[1] & SYM_FLAGS_PROPERTY) !== 0));
    hasOwnSymbol = holds;
  }
  let prop4: Pinned<Prop>;
  if (hasOwnSymbol) {
    const mapper = prop3.mapper;
    let flags: PropFlags = 0;
    if ((member.flags & FLAGS_OPTIONAL) !== 0) flags = (flags | PROP_FLAGS_OPTIONAL) >>> 0;
    if (member.kind === MemberKind.Method) flags = (flags | PROP_FLAGS_METHOD) >>> 0;
    prop4 = new Prop(name, flags, propSourceCloneIn(own), mapper, /* nameType */ TYPE_ID_BLANK);
  } else {
    prop4 = prop3;
  }
  // `getTypeOfSymbol` of the symbol the member declares, which isn't instantiated, so `this` is the type
  // parameter.
  return typeOfProp(self, prop4, MAPPER_ID_IDENTITY);
}

/**
 * `getTypeOfSymbol(getSymbolOfDeclaration(p))` for `p`, a member of an object literal or a JSX
 * attribute.
 */
function typeOfLiteralMemberSymbol(self: Checker, file: FileId, p: PropId): TypeId {
  // `getTypeOfAccessors` takes precedence: the get accessor determines the type of the
  // property, or else the set accessor. Otherwise
  // `getTypeOfVariableOrParameterOrPropertyWorker`: `checkPropertyAssignment`,
  // `checkJsxAttribute` and the like for `symbol.ValueDeclaration`, the first declaration
  // (`SetValueDeclaration`). None of them widens.
  const accessor = accessorOfLiteral(self, file, p, PropKind.Getter);
  const declaration = accessor ?? accessorOfLiteral(self, file, p, PropKind.Setter) ?? firstDeclarationOfLiteralMember(self, file, p);
  return getTypeOfLiteralMember(self, file, declaration);
}

/**
 * `getTypeOfExpression`, called from outside the check of `file`. tsgo does not memoize `checkExpression`, so `e` and its
 * subexpressions are checked again in the normal check mode with no contextual type pushed. Only what tsgo caches is reused:
 * resolved signatures, symbol types, and the parameter and return types of functions. The contextual type of an argument
 * therefore comes from the resolved signature, which decides again which literal types are preserved
 * (`isLiteralOfContextualType`) and what is a const context (`isConstContext`), and a generic function keeps its declared
 * type (`instantiateTypeWithSingleGenericCallSignature`). The cached type of an argument is the one from which the type
 * arguments of its call were inferred.
 */
export function getTypeOfExpressionAfterCheck(self: Checker, file: FileId, e: ExprId): TypeId {
  // `getTypeOfExpression` tries the quick type first, which doesn't look at the call's arguments. The first check
  // of the callee resolves the calls enclosing `e`.
  let called: ExprId = e;
  for (;;) {
    const kind = checkerHir(self, file).exprs[called].kind;
    if (kind.kind !== ExprKindTag.Await) break;
    called = kind.value;
  }
  const kind = checkerHir(self, file).exprs[called].kind;
  if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) {
    const c = kind.value;
    const callee = checkerHir(self, file).calls[c].callee;
    typeOfExpr(self, file, callee);
  }
  const outer = beginRecheck(self);
  const quick = quickTypeOfExpr(self, file, e);
  endRecheck(self, outer);
  if (quick !== null) return quick;
  // The first check, which resolves the calls enclosing `e`.
  typeOfExpr(self, file, e);
  const outer2 = beginRecheck(self);
  const ty = checkExpressionEx(self, file, e, 0);
  endRecheck(self, outer2);
  return ty;
}

/**
 * `getTypeOfSymbol` for a member of an object literal or a JSX attribute whose `symbol.ValueDeclaration` is `p`. The first
 * request runs `checkPropertyAssignment`, `checkJsxAttribute` or the equivalent. `checkObjectLiteral` does not request it.
 */
function getTypeOfLiteralMember(self: Checker, file: FileId, p: PropId): TypeId {
  // `checkShorthandPropertyAssignment(declaration, true)`: for `{ a = 1 }` the name is
  // checked.
  const hir = checkerHir(self, file);
  if (hir.props[p].kind === PropKind.Shorthand) {
    const kind = hir.exprs[hir.props[p].value].kind;
    if (kind.kind === ExprKindTag.Assign) return typeOfExpr(self, file, kind.target);
  }
  typeOfLiteralProp(self, file, p);
  const modeOutside = self.modeOfRecheck;
  self.modeOfRecheck = 0;
  const outer = beginRecheck(self);
  const ty = checkLiteralMember(self, file, p);
  endRecheck(self, outer);
  self.modeOfRecheck = modeOutside;
  return ty;
}

/** `resolveEntityName`, `ignoreErrors`, `dontResolveAlias` */
export function resolveEntity(self: Checker, file: FileId, scope: ScopeId, names: Lasting<SemaAtom[]>, meaning: SymFlags): Sym | null {
  "use inline";
  return self.files.resolveEntityWith(file, scope, names, meaning, false, new CheckerAsEntityNameLookup(self));
}

/** `getTypeAtLocation`, `getTypeOfNode` */
export function servicesTypeAtLocation(self: Pinned<Services>, node: NodeRef): TypeId {
  // While control flow analysis is disabled, a reference that had a real type before has the error type.
  if (self.c.flowAnalysisDisabled.length !== 0) return servicesTypeAtLocationUncached(self, node);
  const equals = self.typesAt.lookUp(node);
  if (equals !== undefined) {
    const known = equals;
    return known;
  }
  const ty = servicesTypeAtLocationUncached(self, node);
  // Don't cache a type the checker gave up on. It may resolve later, when more is known.
  if (self.c.flowAnalysisDisabled.length === 0 && !servicesTypeTest(self, TypeTest.Unresolved, ty)) self.typesAt.insert(node, ty);
  return ty;
}

function servicesTypeAtLocationUncached(self: Pinned<Services>, node: NodeRef): TypeId {
  const fileIn = servicesValid(self, node);
  if (fileIn === null) return TYPE_ID_ERROR;
  const [hir, at] = fileIn;
  const file = node.file;
  if (at === NODE_FILE) {
    // `isSourceFile(node) && !isExternalModule(node)`
    const files = self.c.files;
    if (files.module(file).isModule()) return typeOfSymbol(self.c, files.fileSymbol(file));
    // A static block and a `;` declare nothing.
    // A variable declaration whose name is a pattern has no symbol.
    return TYPE_ID_ERROR;
  }
  const start = hir.start(at);
  // Semantic queries aren't answered inside a `with` block, or for nodes reparsed from a
  // JSDoc comment.
  if (fileInIsInWith(hir, start) || fileInIsInJsdoc(hir, start)) return TYPE_ID_ERROR;
  const kind = hir.withKind(at);
  // `isPartOfTypeNode` is true for every `null`, even the expression, so the expression gets
  // the type node's type instead of the widening one.
  if (kind === Kind.NullKeyword && hir.data(at).kind === NodeDataKind.Expr) return TYPE_ID_NULL;
  if (hir.isPartOfTypeNode(at)) return servicesTypeOfPartOfTypeNode(self, node);
  const isVisited = hir.isExpressionNode(at) || (kind as Kind) === Kind.Identifier || hir.isDeclarationName(at);
  if (isVisited) {
    const visited = servicesVisitedKind(self, node);
    if (visited !== null) return getTypeOfVisitedNode(self.c, file, visited, start);
  }
  // The `ExpressionWithTypeArguments` after a class's `extends` has the base type.
  if (nodePart_205(at) === Part.Base) {
    const class_ = classSym(self.c, file, hir.classOf(nodeRow(at)));
    const all = listDeref<TypeId>(baseTypes(self.c, class_));
    if (all.length > 0) {
      const base = all[0];
      const this_ = intern(self.c, new Held({ kind: TypeDataKind.ThisParam, value: class_ }));
      return typeWithThisArgument(self.c, base, this_);
    }
    return TYPE_ID_ERROR;
  }
  // `node.Symbol`, even if another declaration owns the name.
  const bound = checkerBound(self.c, file);
  const data = hir.data(at);
  matched: {
    switch (data.kind) {
      case NodeDataKind.Stmt: {
        const s = data.value;
        // `isTypeDeclaration`: the declared type.
        const kind = hir.stmts[s].kind;
        switch (kind.kind) {
          case StmtKindTag.Class: {
            const c = kind.value;
            const symbol = bound.classSymbol[c];
            return symbolIdIsSome(symbol) ? declaredType(self.c, self.c.files.sym(file, symbol)) : TYPE_ID_ERROR;
          }
          case StmtKindTag.Interface: {
            const i = kind.value;
            const symbol = bound.interfaceSymbol[i];
            return symbolIdIsSome(symbol) ? declaredType(self.c, self.c.files.sym(file, symbol)) : TYPE_ID_ERROR;
          }
          case StmtKindTag.TypeAlias: {
            const a = kind.value;
            const symbol = bound.aliasSymbol[a];
            return symbolIdIsSome(symbol) ? declaredType(self.c, self.c.files.sym(file, symbol)) : TYPE_ID_ERROR;
          }
          case StmtKindTag.Enum: {
            const e = kind.value;
            const list = bound.enumSymbol;
            const symbol = (list !== null ? list.all() : [])[e];
            return symbolIdIsSome(symbol) ? declaredType(self.c, self.c.files.sym(file, symbol)) : TYPE_ID_ERROR;
          }
          case StmtKindTag.Module: {
            const m = kind.value;
            const list = bound.moduleSymbol;
            const symbol = (list !== null ? list.all() : [])[m];
            return symbolIdIsSome(symbol) ? typeOfSymbol(self.c, self.c.files.sym(file, symbol)) : TYPE_ID_ERROR;
          }
          case StmtKindTag.ImportEquals: {
            const decl: Decl = { kind: DeclKind.ImportEquals, value: kind.value };
            const symbol = bound.symbolOfDeclaration(decl);
            const symbol2 = symbol === SYMBOL_ID_NONE ? servicesSymbolOfRejectedDeclaration(self, file, decl) : symbol;
            return symbolIdIsSome(symbol2) ? typeOfSymbol(self.c, self.c.files.sym(file, symbol2)) : TYPE_ID_ERROR;
          }
        }
        break matched;
      }
      case NodeDataKind.TypeParam: {
        const p = data.value;
        const symbol = bound.typeParamSymbol[p];
        return symbolIdIsSome(symbol) ? declaredType(self.c, self.c.files.sym(file, symbol)) : TYPE_ID_ERROR;
      }
      case NodeDataKind.Member: {
        const m = data.value;
        if (symbolIdIsNone(bound.memberSymbol[m])) return TYPE_ID_ERROR;
        break;
      }
      case NodeDataKind.EnumMember: {
        const m = data.value;
        const list = bound.enumMemberSymbol;
        const symbol = (list !== null ? list.all() : [])[m];
        return symbolIdIsSome(symbol) ? typeOfSymbol(self.c, self.c.files.sym(file, symbol)) : TYPE_ID_ERROR;
      }
      case NodeDataKind.ImportSpec: {
        const s = data.value;
        const decl: Decl = { kind: DeclKind.ImportSpec, value: s };
        const symbol = bound.symbolOfDeclaration(decl);
        const symbol2 = symbol === SYMBOL_ID_NONE ? servicesSymbolOfRejectedDeclaration(self, file, decl) : symbol;
        if (hir.imports[hir.importSpecs[s].import_].typeOnly) {
          return symbolIdIsSome(symbol2) ? declaredType(self.c, self.c.files.sym(file, symbol2)) : TYPE_ID_ERROR;
        }
        return symbolIdIsSome(symbol2) ? typeOfSymbol(self.c, self.c.files.sym(file, symbol2)) : TYPE_ID_ERROR;
      }
      case NodeDataKind.ExportSpec: {
        const s = data.value;
        const decl: Decl = { kind: DeclKind.ExportSpec, value: s };
        const symbol = bound.symbolOfDeclaration(decl);
        const symbol2 = symbol === SYMBOL_ID_NONE ? servicesSymbolOfRejectedDeclaration(self, file, decl) : symbol;
        if (hir.exports[hir.exportSpecs[s].export_].typeOnly) {
          return symbolIdIsSome(symbol2) ? declaredType(self.c, self.c.files.sym(file, symbol2)) : TYPE_ID_ERROR;
        }
        return symbolIdIsSome(symbol2) ? typeOfSymbol(self.c, self.c.files.sym(file, symbol2)) : TYPE_ID_ERROR;
      }
      case NodeDataKind.Pat: {
        const pat = data.value;
        // `isBindingPattern`, and a declaration whose name is one:
        // `getTypeForVariableLikeDeclaration`.
        return typeOfPat(self.c, file, pat);
      }
      case NodeDataKind.VarDecl: {
        const d = data.value;
        if (hir.pats[hir.varDecls[d].pat].kind.kind !== PatKindTag.Ident) return TYPE_ID_ERROR;
        break;
      }
      case NodeDataKind.PatProp: {
        const p = data.value;
        if (patIdIsSome(hir.patProps[p].value) && hir.pats[hir.patProps[p].value].kind.kind !== PatKindTag.Ident)
          return typeOfPat(self.c, file, hir.patProps[p].value);
        break;
      }
      case NodeDataKind.PatElem: {
        const e = data.value;
        if (patIdIsSome(hir.patElems[e].pat) && hir.pats[hir.patElems[e].pat].kind.kind !== PatKindTag.Ident)
          return typeOfPat(self.c, file, hir.patElems[e].pat);
        break;
      }
      case NodeDataKind.Part:
        switch (data.first) {
          case Part.ImportClause: {
            const row = data.second;
            const data2 = hir.data(row);
            if (data2.kind === NodeDataKind.Stmt) {
              const s = data2.value;
              const kind = hir.stmts[s].kind as StmtKind;
              if (kind.kind === StmtKindTag.Import) {
                const i = kind.value;
                const decl: Decl = { kind: DeclKind.ImportDefault, value: i };
                const symbol = bound.symbolOfDeclaration(decl);
                const symbol2 = symbol === SYMBOL_ID_NONE ? servicesSymbolOfRejectedDeclaration(self, file, decl) : symbol;
                if (hir.imports[i].typeOnly) {
                  return symbolIdIsSome(symbol2) ? declaredType(self.c, self.c.files.sym(file, symbol2)) : TYPE_ID_ERROR;
                }
                return symbolIdIsSome(symbol2) ? typeOfSymbol(self.c, self.c.files.sym(file, symbol2)) : TYPE_ID_ERROR;
              }
            }
            break matched;
          }
          case Part.ExportClause: {
            const row = data.second;
            const data2 = hir.data(row);
            if (data2.kind === NodeDataKind.Stmt) {
              const s = data2.value;
              if (hir.withKind(at) === Kind.NamespaceExport) {
                const decl: Decl = { kind: DeclKind.ExportStarAs, value: s };
                const symbol = bound.symbolOfDeclaration(decl);
                const symbol2 = symbol === SYMBOL_ID_NONE ? servicesSymbolOfRejectedDeclaration(self, file, decl) : symbol;
                return symbolIdIsSome(symbol2) ? typeOfSymbol(self.c, self.c.files.sym(file, symbol2)) : TYPE_ID_ERROR;
              }
            }
            break matched;
          }
          case Part.NamedBindings: {
            const row = data.second;
            const data2 = hir.data(row);
            if (data2.kind === NodeDataKind.Stmt) {
              const s = data2.value;
              const kind = hir.stmts[s].kind as StmtKind;
              if (kind.kind === StmtKindTag.Import) {
                const i = kind.value;
                if (hir.withKind(at) === Kind.NamespaceImport) {
                  const decl: Decl = { kind: DeclKind.ImportNamespace, value: i };
                  const symbol = bound.symbolOfDeclaration(decl);
                  const symbol2 = symbol === SYMBOL_ID_NONE ? servicesSymbolOfRejectedDeclaration(self, file, decl) : symbol;
                  return symbolIdIsSome(symbol2) ? typeOfSymbol(self.c, self.c.files.sym(file, symbol2)) : TYPE_ID_ERROR;
                }
              }
            }
            break matched;
          }
        }
        break;
    }
  }
  // `isDeclaration`: `getTypeOfSymbol(getSymbolOfDeclaration(node))`
  return isoTypeOfDeclared(self.c, file, at) ?? TYPE_ID_ERROR;
}

/** `getTypeFromTypeNode` for a node that satisfies `isPartOfTypeNode`. */
export function servicesTypeOfPartOfTypeNode(self: Pinned<Services>, node: NodeRef): TypeId {
  const fileIn = servicesValid(self, node);
  if (fileIn === null) return TYPE_ID_ERROR;
  const [hir, at] = fileIn;
  const file = node.file;
  const data = hir.data(at);
  switch (data.kind) {
    case NodeDataKind.Type: {
      const t = data.value;
      // `isReadonlyTypeOperator(node.parent)`: the `T[]` of `readonly T[]` has the
      // operator's type.
      const kind = hir.types[t].kind;
      const data2 = hir.data(hir.parent(at));
      const t2 =
        (kind.kind === TypeNodeKindTag.Array || kind.kind === TypeNodeKindTag.Tuple) &&
        data2.kind === NodeDataKind.Type &&
        hir.types[data2.value].kind.kind === TypeNodeKindTag.Readonly
          ? data2.value
          : t;
      const ty = typeFromNode(self.c, file, t2);
      // `tryGetClassImplementingOrExtendingExpressionWithTypeArguments`
      const clause = hir.parent(at);
      if (
        hir.withKind(at) === Kind.ExpressionWithTypeArguments &&
        hir.withKind(clause) === Kind.HeritageClause &&
        kindIsClassLike(hir.withKind(hir.parent(clause)))
      ) {
        const class_ = classSym(self.c, file, hir.classOf(hir.parent(clause)));
        const this_ = intern(self.c, new Held({ kind: TypeDataKind.ThisParam, value: class_ }));
        return typeWithThisArgument(self.c, ty, this_);
      }
      return ty;
    }
    case NodeDataKind.TupleElem: {
      const element = data.value;
      // `getTypeFromRestTypeNode`, `getTypeFromOptionalTypeNode`,
      // `getTypeFromNamedTupleTypeNode`
      const list = hir.tupleElems;
      const element2 = (list !== null ? list.all() : [])[element];
      if (element2.hasDots) {
        const of = restElementTypeNode(hir, element2) ?? element2.written;
        return typeFromNode(self.c, file, of);
      }
      const ty = typeFromNode(self.c, file, element2.written);
      if (element2.optional) return optionalProperty(self.c, ty);
      return ty;
    }
    case NodeDataKind.TypeParam:
      // The type parameter of a mapped type or of an `infer` counts as part of a type node
      // but isn't a type node.
      return TYPE_ID_ERROR;
    case NodeDataKind.Part:
      if (data.first === Part.Literal) {
        const row = data.second;
        // A keyword that's the literal of a `LiteralType`: `null`.
        const data2 = hir.data(row);
        if (data2.kind === NodeDataKind.Type) {
          const t = data2.value;
          return typeFromNode(self.c, file, t);
        }
        return TYPE_ID_ERROR;
      }
      if (data.first === Part.ConstType) {
        const row = data.second;
        // `isConstTypeReference`: `checkExpressionCached(node.parent.expression)`
        const data2 = hir.data(row);
        if (data2.kind === NodeDataKind.Expr) {
          const e = data2.value;
          const kind = hir.exprs[e].kind;
          if (kind.kind === ExprKindTag.AsConst) {
            const operand = kind.value;
            return typeOfExpr(self.c, file, operand);
          }
          return TYPE_ID_ERROR;
        }
        return TYPE_ID_ERROR;
      }
      break;
    case NodeDataKind.Expr: {
      const e = data.value;
      if (hir.exprs[e].kind.kind === ExprKindTag.Null) {
        const ty = getTypeOfExpressionAfterCheck(self.c, file, e);
        return regular(self.c, ty);
      }
      break;
    }
  }
  // An identifier or a qualified name: the declared type of what it refers to.
  const symbolRef = servicesSymbolAtLocation(self, node);
  const symbol = symbolRef !== null ? self.symOf(symbolRef) : null;
  if (symbol !== null) {
    const target = self.c.files.resolveAliasIfNeeded(symbol) ?? symbol;
    return declaredType(self.c, target);
  }
  return TYPE_ID_ERROR;
}
