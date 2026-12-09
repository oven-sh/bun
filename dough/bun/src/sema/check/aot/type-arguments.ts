"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { cowDeref } from "../../../model/alloc/borrow.ts";
import { type ClassRef, GaveUp, ThrownGaveUp, TypeArgument, TypeParameterRef } from "./answers.ts";
import { isCompiledFile } from "./compiled-file.ts";
import type { Queries } from "./inferred-from-use.ts";
import { ask, list as queriesList, queriesHir, requireLiveExpression, resolved } from "./queries.ts";
import { compiledClass } from "./trust.ts";
import { resolvedSignature } from "../call.ts";
import { localTypeParamsOfSymbol, outerTypeParamsOfSymbol } from "../decl.ts";
import { checkerTypes, data } from "../index.ts";
import { mappingInDeclarationOrder } from "../instantiate.ts";
import { typeArguments } from "../shape.ts";
import { type ExprId, ExprKindTag } from "../../hir.ts";
import type { Sym } from "../../program.ts";
import {
  MAPPER_ID_IDENTITY,
  type MapperId,
  SigDataKind,
  type SigId,
  TYPE_ID_BLANK,
  TYPE_ID_UNKNOWN,
  TypeDataKind,
  type TypeId,
} from "../../types.ts";
import { listDeref } from "../../util.ts";

function promisesNothing(argument: TypeId): boolean {
  return argument === TYPE_ID_UNKNOWN;
}

export function callTypeArguments(self: Pinned<Queries>, call: ExprId): Lasting<TypeArgument[]> | ThrownGaveUp {
  const result = ask(self, (queries): Lasting<TypeArgument[]> | ThrownGaveUp => {
    const result2 = requireLiveExpression(queries, call);
    if (result2 instanceof ThrownGaveUp) return result2;
    const typeArguments = computeCallTypeArguments(queries, call);
    if (typeArguments instanceof ThrownGaveUp) return typeArguments;
    return typeArguments;
  });
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function classTypeArguments(self: Pinned<Queries>, class_: ClassRef, instanceType: TypeId): Lasting<TypeArgument[]> | ThrownGaveUp {
  const result = ask<Lasting<TypeArgument[]> | ThrownGaveUp>(self, queries => {
    const result2 = computeClassTypeArguments(queries, class_, instanceType);
    if (result2 instanceof ThrownGaveUp) return result2;
    return result2;
  });
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

function computeCallTypeArguments(self: Pinned<Queries>, call: ExprId): Lasting<TypeArgument[]> | ThrownGaveUp {
  const kind = queriesHir(self).exprs[call].kind;
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate)) return [];
  const found = resolvedSignature(self.c, self.file, call);
  const signature = found.sig;
  if (signature === null) {
    if (found.ret === TYPE_ID_BLANK) return new ThrownGaveUp(GaveUp.Unresolved);
    return [];
  }
  const mapper = signatureMapper(self, signature);
  if (mapper === MAPPER_ID_IDENTITY) return [];
  const pairs = mappingInDeclarationOrder(self.c, mapper);
  const result = listTypeArguments(self, cowDeref(pairs));
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

function signatureMapper(self: Pinned<Queries>, signature: SigId): MapperId {
  const sig = checkerTypes(self.c).sig(signature);
  switch (sig.kind) {
    case SigDataKind.Decl:
      return sig.mapper;
    case SigDataKind.Construct:
      return sig.mapper;
    case SigDataKind.DefaultConstruct:
      return sig.mapper;
    case SigDataKind.WithReturn: {
      const inner = sig.sig;
      return signatureMapper(self, inner);
    }
    case SigDataKind.Synth:
      return MAPPER_ID_IDENTITY;
  }
}

function computeClassTypeArguments(self: Pinned<Queries>, class_: ClassRef, instanceType: TypeId): Lasting<TypeArgument[]> | ThrownGaveUp {
  const instanceType2 = resolved(self, instanceType);
  if (instanceType2 instanceof ThrownGaveUp) return instanceType2;
  const referenceToClass = findReferenceToClass(self, instanceType2, class_);
  if (referenceToClass === null) return [];
  const [reference, symbol] = referenceToClass;
  const parameters = pinned(localTypeParamsOfSymbol(self.c, symbol));
  if (parameters.length === 0) return [];
  const outer = listDeref<TypeId>(outerTypeParamsOfSymbol(self.c, symbol)).length;
  const arguments_ = typeArguments(self.c, reference);
  const to = outer + parameters.length;
  if (!(outer <= to && to <= arguments_.length)) return new ThrownGaveUp(GaveUp.Unresolved);
  const ownArguments = subarray(arguments_, outer, to);
  const all = parameters.all();
  const count = Math.min(all.length, ownArguments.length);
  const vec: Pinned<Vec<[TypeId, TypeId]>> = new Vec<[u32, u32]>();
  vec.reserve(count);
  for (let i = 0; i < count; i++) vec.push([all[i], ownArguments[i]]);
  const listTypeArguments2 = listTypeArguments(self, vec.all());
  if (listTypeArguments2 instanceof ThrownGaveUp) return listTypeArguments2;
  return listTypeArguments2;
}

function findReferenceToClass(self: Pinned<Queries>, ty: TypeId, class_: ClassRef): [TypeId, Sym] | null {
  const data2 = data(self.c, ty);
  switch (data2.it.kind) {
    case TypeDataKind.Ref: {
      const target = data2.it.target;
      return compiledClass(self, target)?.equals(class_) === true ? [ty, target] : null;
    }
    case TypeDataKind.Substitution:
      return findReferenceToClass(self, data2.it.base, class_);
    case TypeDataKind.Intersection: {
      const parts = data2.it.value;
      const all = parts;
      let found: [u32, Sym] | null = null;
      for (const item of all) {
        const referenceToClass = findReferenceToClass(self, item, class_);
        if (referenceToClass !== null) {
          found = referenceToClass;
          break;
        }
      }
      return found;
    }
    default:
      return null;
  }
}

function findCompiledTypeParameter(self: Pinned<Queries>, ty: TypeId): TypeParameterRef | null {
  const data2 = data(self.c, ty);
  if (data2.it.kind !== TypeDataKind.TypeParam) return null;
  const { first: file, second: parameter } = data2.it;
  const isCompiled = isCompiledFile(self.c, file);
  return isCompiled ? new TypeParameterRef(file, parameter) : null;
}

function listTypeArguments(self: Pinned<Queries>, pairs: Lasting<[TypeId, TypeId][]>): Lasting<TypeArgument[]> | ThrownGaveUp {
  const list = pinned(new Vec<TypeArgument>(64));
  for (const [parameter, argument] of pairs) {
    const declaration = findCompiledTypeParameter(self, parameter);
    if (declaration === null) continue;
    if (findCompiledTypeParameter(self, argument)?.equals(declaration) === true || promisesNothing(argument)) continue;
    const argument2 = resolved(self, argument);
    if (argument2 instanceof ThrownGaveUp) return argument2;
    list.push(new TypeArgument(parameter, argument2));
  }
  return queriesList(self, list.all());
}
