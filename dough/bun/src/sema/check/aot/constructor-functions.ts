"use on demand";
"use among threads";
import { holdsFor, unreachable } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { aliasTargetSymbol, resolveAlias, symbolOfIdentifier } from "../../../ahead.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { OfU32, type SemaAtom } from "../../atom.ts";
import { type BoundInInArena, type Decl, DeclKind, FnOwnerKind, ParentKind, type SymbolId, symbolIdSome } from "../../bind/index.ts";
import { BindingInitializerKind, BindingTag } from "../../bind/runtime.ts";
import { ObjectMemberKind } from "./answers.ts";
import { BindingStoreKindTag, writtenStores } from "./class-stores.ts";
import { checkerIsInCompileBuild, isCompiledFile, isDeadStatement, isOutOfSightOfCheckedFiles } from "./compiled-file.ts";
import { declaresTypeAlone } from "./written-type.ts";
import { sigDecl, sigThisType } from "../decl.ts";
import { skipOuterExpressions } from "../errors-misc.ts";
import type { Checker } from "../flow.ts";
import { checkerBound, checkerHir, data, isStackLow, synth } from "../index.ts";
import { mappedModifiersType } from "../relate.ts";
import { signatures } from "../shape.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  type FnId,
  FnKind,
  type Func,
  PatKindTag,
  StmtKindTag,
  exprIdIsSome,
  exprIdSome,
  hasBody,
  stmtIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../../hir.ts";
import { fileInSkipTypeAssertions } from "../../hir/expr-flags.ts";
import type { FileInInArena } from "../../node.ts";
import { type FileId, type Sym } from "../../program.ts";
import {
  MAPPER_ID_IDENTITY,
  OriginKind,
  PROP_FLAGS_METHOD,
  Prop,
  type PropFlags,
  PropSourceKind,
  Shape,
  type SigId,
  TYPE_ID_ANY,
  TYPE_ID_BLANK,
  TypeDataKind,
  type TypeId,
} from "../../types.ts";
import { listDeref } from "../../util.ts";

function isConstructibleFunction(function_: Func): boolean {
  "use inline";
  const kind = function_.kind;
  const isOrdinaryFunction = kind === FnKind.Decl || kind === FnKind.Expr;
  return isOrdinaryFunction && hasBody(function_) && (function_.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0;
}

function findBindingsOfFunction(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: FnId): Vec<SymbolId> {
  const bindings = pinned(new Vec<u32>(64));
  const symbolId = symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ }));
  if (symbolId !== null) bindings.push(symbolId);
  const owner = bound.fns[function_].owner;
  if (owner.kind === FnOwnerKind.Expr) {
    const expression = owner.value;
    const parentOfExpr = bound.parentOfExpr(expression);
    if (parentOfExpr.kind === ParentKind.VarInit) {
      const variable = parentOfExpr.value;
      if (hir.pats[hir.varDecls[variable].pat].kind.kind === PatKindTag.Ident) {
        const symbolId = symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Var, value: hir.varDecls[variable].pat }));
        if (symbolId !== null) bindings.push(symbolId);
      }
    }
  }
  return bindings.moved();
}

function returnsThisOrOwnConstructions(self: Checker, file: FileId, function_: FnId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const bindings = pinned(findBindingsOfFunction(hir, bound, function_));
  const range = bound.fns[function_].returns.range();
  const all = bound.ids;
  const [from, to] = range;
  let found: boolean = true;
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    const kind = hir.stmts[statement].kind;
    let holds: boolean;
    if (kind.kind !== StmtKindTag.Return) {
      holds = true;
    } else {
      const value = exprIdSome(kind.value);
      if (value === null) {
        holds = true;
      } else if (isDeadStatement(self, file, statement)) {
        holds = true;
      } else {
        const kind = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
        if (kind.kind === ExprKindTag.This) {
          holds = true;
        } else if (kind.kind === ExprKindTag.New) {
          const site = kind.value;
          const callee = fileInSkipTypeAssertions(hir, hir.calls[site].callee);
          holds = hir.exprs[callee].kind.kind === ExprKindTag.Ident;
          if (holds) {
            const binding = bound.binding(callee);
            holds = binding.kind === BindingTag.Symbol && bindings.all().includes(binding.value);
          }
        } else {
          holds = false;
        }
      }
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

/** `getInferredClassType` */
function computeInstanceTypeOfConstructorFunction(self: Checker, file: FileId, function_: FnId): TypeId | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (!bound.runtime.isComputed()) return null;
  const stores = writtenStores(self, file);
  const members = pinned(new Vec<[u32, u32]>());
  const givenThis = pinned(new Vec<u32>(64));
  givenThis.push(function_);
  for (const binding of findBindingsOfFunction(hir, bound, function_).all()) {
    if (!bound.isStableBesideEvals(binding)) continue;
    for (const store of stores.bindingStoresOf(binding)) {
      const kind = store.kind;
      let flags: PropFlags;
      switch (kind.kind) {
        case BindingStoreKindTag.Static:
          continue;
        case BindingStoreKindTag.Prototype:
          if (kind.value === ObjectMemberKind.Method) {
            flags = PROP_FLAGS_METHOD;
            break;
          }
          if (
            kind.value === ObjectMemberKind.Field ||
            kind.value === ObjectMemberKind.Getter ||
            kind.value === ObjectMemberKind.Setter ||
            kind.value === ObjectMemberKind.GetterAndSetter
          ) {
            flags = 0;
            break;
          }
          unreachable();
      }
      members.push([store.name, flags]);
      const kind2 = hir.exprs[store.value].kind;
      if (kind2.kind === ExprKindTag.Fn) {
        const method = kind2.value;
        givenThis.push(method);
      }
    }
  }
  for (const holder of givenThis.all()) {
    for (const item of stores.namesStoredIntoThisOf(holder)) members.push([item[1], 0]);
  }
  const listed = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  members.retain(member => listed.insert(member[0]));
  if (members.length === 0) return null;
  const all = members.all();
  const vec = pinned(new Vec<Pinned<Prop>>());
  vec.reserve(all.length);
  for (const item of all) {
    vec.push(
      new Prop(
        /* name */ item[0],
        /* flags */ item[1],
        { kind: PropSourceKind.Type, value: TYPE_ID_ANY },
        MAPPER_ID_IDENTITY,
        /* nameType */ TYPE_ID_BLANK,
      ),
    );
  }
  const base = pinned(Shape.newIn());
  return synth(
    self,
    new Shape(
      base.symbolDeclaredAt,
      base.symbol,
      /* props */ vec.moved(),
      base.call.moved(),
      base.construct.moved(),
      base.index.moved(),
      base.literal,
      base.isRegular,
      base.containsWideningType,
      base.isJsLiteral,
      base.isObjectRestType,
      base.instantiationExpression,
      base.instantiationTarget,
      base.defaultOf,
      base.createdFrom,
      base.spreadRank,
      base.propertiesOf,
      base.singleSignatureArguments,
      base.hasNoInstantiableSymbol,
      base.patternAt,
      /* constructedBy */ [file, function_],
      base.mapper,
    ),
  );
}

function instanceTypeBySignature(self: Checker, site: FileId, signature: SigId): TypeId | null {
  const decl = sigDecl(self, signature);
  if (decl === null) return null;
  const [file, function_] = decl;
  if (!isOutOfSightOfCheckedFiles(self, site)) return null;
  return instanceTypeOfFunction(self, file, function_);
}

export function instanceTypeOfFunction(self: Checker, file: FileId, function_: FnId): TypeId | null {
  if (!isOutOfSightOfCheckedFiles(self, file)) return null;
  const declared = checkerHir(self, file).fns[function_];
  if (!isConstructibleFunction(declared) || typeNodeIdIsSome(declared.thisTy_2(checkerHir(self, file)))) return null;
  const known = self.flowMemo.instanceTypesOfConstructorFunctions;
  const known2 = known.lookUp([file, function_]);
  if (known2 !== undefined) {
    return known2;
  }
  const instance = computeInstanceTypeOfConstructorFunction(self, file, function_);
  self.flowMemo.instanceTypesOfConstructorFunctions.insert_2([file, function_], instance);
  return instance;
}

export function instanceTypeOfConstructorFunction(self: Checker, site: FileId, constructor_: TypeId): TypeId | null {
  if (!isOutOfSightOfCheckedFiles(self, site)) return null;
  const all = listDeref<SigId>(signatures(self, constructor_, false));
  if (all.length !== 1) return null;
  const signature = all[0];
  return instanceTypeBySignature(self, site, signature);
}

function returnsOwnConstructionsOnly(self: Checker, file: FileId, function_: FnId, binding: Sym): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const range = bound.fns[function_].returns.range();
  const all = bound.ids;
  const [from, to] = range;
  const values = pinned(new Vec<u32>(64));
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    const kind = hir.stmts[statement].kind;
    const exprId = kind.kind === StmtKindTag.Return && exprIdIsSome(kind.value) ? kind.value : null;
    if (exprId === null) continue;
    values.push(exprId);
  }
  const found = values.all().every(item => {
    const id = skipOuterExpressions(self, file, item);
    const kind = hir.exprs[id].kind;
    const x =
      kind.kind !== ExprKindTag.New
        ? false
        : holdsFor(
            skipOuterExpressions(self, file, hir.calls[kind.value].callee),
            callee => findCalleeBinding(self, file, callee)?.equals(binding) === true,
          );
    return x;
  });
  return found;
}

function findCalleeBinding(self: Checker, file: FileId, callee: ExprId): Sym | null {
  const kind = checkerHir(self, file).exprs[callee].kind;
  if (kind.kind !== ExprKindTag.Ident) return null;
  const name = kind.value;
  const symbol2 = symbolOfIdentifier(self, file, callee, name);
  if (symbol2 === null) return null;
  return aliasTargetSymbol(resolveAlias(self, symbol2));
}

function findFunctionOfBinding(self: Checker, symbol: Sym): [FileId, FnId] | null {
  const declarations = self.files.declsOf(symbol);
  let left: Lasting<[FileId, Decl][]> = listDeref(declarations);
  let found: [u32, Decl] | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (declaresTypeAlone(item[1])) continue;
    found = item;
    break;
  }
  let decl: [u32, Decl] | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (declaresTypeAlone(item[1])) continue;
    decl = item;
    break;
  }
  if (!(found !== null && decl === null)) return null;
  const [file, declaration] = found;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (!bound.runtime.isComputed()) return null;
  const binding = bound.declaredSymbol(declaration);
  if (!bound.isStableBesideEvals(binding)) return null;
  const bindingInitializer = bound.bindingInitializer(hir, binding);
  if (bindingInitializer.kind === BindingInitializerKind.Function) {
    const function_ = bindingInitializer.value;
    return [file, function_];
  }
  if (bindingInitializer.kind === BindingInitializerKind.Expression) {
    const value = bindingInitializer.value;
    const kind = hir.exprs[value].kind;
    if (kind.kind === ExprKindTag.Fn) {
      const function_ = kind.value;
      return [file, function_];
    }
    return null;
  }
  return null;
}

function isDeclaredInCompiledFiles(self: Checker, objectType: TypeId): boolean {
  if (isStackLow(self)) return false;
  const objectTypeData = data(self, objectType);
  switch (objectTypeData.it.kind) {
    case TypeDataKind.Ref: {
      const target = objectTypeData.it.target;
      const declarations = self.files.declsOf(target);
      let left = listDeref<[FileId, Decl]>(declarations);
      if (listDeref<[FileId, Decl]>(declarations).length === 0) return false;
      let found: boolean = true;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        if (!isCompiledFile(self, left2[0][0])) {
          found = false;
          break;
        }
      }
      return found;
    }
    case TypeDataKind.Anon:
      if (objectTypeData.it.origin.kind === OriginKind.TypeLiteral) {
        const file = objectTypeData.it.origin.first;
        return isCompiledFile(self, file);
      }
      if (objectTypeData.it.origin.kind === OriginKind.Mapped) {
        const modified = mappedModifiersType(self, objectType);
        if (modified !== null) return isDeclaredInCompiledFiles(self, modified);
        return false;
      }
      break;
    case TypeDataKind.Intersection: {
      const parts = objectTypeData.it.value;
      return parts.every(x => isDeclaredInCompiledFiles(self, x));
    }
  }
  return false;
}

export function typeConstructedByFunction(self: Checker, file: FileId, callee: ExprId, signature: SigId | null): TypeId | null {
  if (!checkerIsInCompileBuild(self, file)) return null;
  if (signature === null) return null;
  const decl = sigDecl(self, signature);
  if (decl === null) return null;
  const [of, function_] = decl;
  const declared = checkerHir(self, of).fns[function_];
  if (!isConstructibleFunction(declared)) return null;
  if (typeNodeIdIsNone(declared.thisTy_2(checkerHir(self, of)))) {
    const instance = instanceTypeBySignature(self, file, signature);
    if (instance === null) return null;
    return returnsThisOrOwnConstructions(self, of, function_) ? instance : null;
  }
  const binding = findCalleeBinding(self, file, callee);
  if (binding === null) return null;
  const functionOfBinding = findFunctionOfBinding(self, binding);
  if (!(functionOfBinding !== null && functionOfBinding[0] === of && functionOfBinding[1] === function_)) return null;
  if (!returnsOwnConstructionsOnly(self, of, function_, binding)) return null;
  const constructed = sigThisType(self, signature);
  if (constructed === null) return null;
  const isOrdinaryObject =
    isDeclaredInCompiledFiles(self, constructed) &&
    listDeref<SigId>(signatures(self, constructed, false)).length === 0 &&
    listDeref<SigId>(signatures(self, constructed, true)).length === 0;
  return isOrdinaryObject ? constructed : null;
}
