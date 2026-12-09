"use on demand";
"use among threads";
import { Vec, pinned, vecCopied } from "../../../../rust/vec.ts";
import { u64 } from "dough";
import { checkerUnion, typeOfSymbol } from "../../../ahead.ts";
import { Rc } from "../../../model/alloc/rcs/rc.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { own_declaration } from "../../atom.ts";
import { PatParentKind, SYM_FLAGS_VALUE } from "../../bind/index.ts";
import { QueryLimit } from "./answers.ts";
import type { Queries } from "./inferred-from-use.ts";
import { files as aotQueriesFiles, noteWalkEndedBy, queriesBound, queriesHir, queriesLimit } from "./queries.ts";
import { sigDecl, sigParams, sigReturn } from "../decl.ts";
import { hasTypeVariables, isAny, isStackLow } from "../index.ts";
import { erasedSig } from "../relate.ts";
import { checkerMembers, getPropertyOfType, signatures as shapeSignatures, typeOfProp } from "../shape.ts";
import { FN_ID_NONE, type FnId, OfFnId, type PatId, ResolutionMode } from "../../hir.ts";
import type { FileId, Sym } from "../../program.ts";
import { PROP_FLAGS_METHOD, type SigId, type SigParam, TYPE_ID_ANY, TYPE_ID_UNDEFINED, TYPE_ID_UNKNOWN, type TypeId } from "../../types.ts";
import { listDeref } from "../../util.ts";

export function findDeclaredParameterType(self: Pinned<Queries>, name: PatId): TypeId {
  const x = queriesBound(self).patParent[name];
  if (x.kind !== PatParentKind.Param) return TYPE_ID_ANY;
  const parameter = x.value;
  const function_ = queriesBound(self).paramFn[parameter];
  if (function_ === FN_ID_NONE) return TYPE_ID_ANY;
  const index = queriesHir(self).fns[function_].params.positionOf(parameter);
  if (index === null) return TYPE_ID_ANY;
  const declared = declaredSignatures(self);
  const signatures = declared.it.value.lookUp(function_);
  if (signatures === undefined) return TYPE_ID_ANY;
  const parts = pinned(new Vec<u32>(64));
  for (const signature of signatures.all()) {
    const signature2 = erasedSig(self.c, signature);
    const parameters = sigParams(self.c, signature2);
    const sigParams2 = listDeref<SigParam>(parameters);
    if (!(index < sigParams2.length && !sigParams2[index].rest)) return TYPE_ID_ANY;
    const parameter = sigParams2[index];
    if (hasTypeVariables(self.c, parameter.ty)) return TYPE_ID_ANY;
    parts.push(parameter.ty);
    if (parameter.optional) parts.push(TYPE_ID_UNDEFINED);
  }
  const declared2 = checkerUnion(self.c, parts.all());
  if (declared2 === TYPE_ID_UNKNOWN) return TYPE_ID_ANY;
  return declared2;
}

function declaredSignatures(
  self: Pinned<Queries>,
): Pinned<Rc<Pinned<HashMap<FnId, Pinned<Vec<SigId>>, typeof OfFnId>>, Pinned<HashMap<FnId, Pinned<Vec<SigId>>, typeof OfFnId>>>> {
  const known = self.memo.declaredSignatures;
  if (known !== null) return Rc.another(known.it);
  const signatures = pinned(HashMap.default2<FnId, Pinned<Vec<SigId>>, typeof OfFnId>(OfFnId));
  const declaration = findOwnDeclaration(self);
  if (declaration !== null) pairExports(self, declaration, signatures);
  const signatures2 = Rc.of<
    Pinned<HashMap<FnId, Pinned<Vec<SigId>>, typeof OfFnId>>,
    Pinned<HashMap<FnId, Pinned<Vec<SigId>>, typeof OfFnId>>
  >(signatures);
  self.memo.declaredSignatures = Rc.another(signatures2.it);
  return signatures2;
}

function findOwnDeclaration(self: Pinned<Queries>): FileId | null {
  const imports = aotQueriesFiles(self).module(self.file).imports;
  const key = own_declaration;
  return imports.get_2([key, ResolutionMode.None]);
}

function pairExports(
  self: Pinned<Queries>,
  declaration: FileId,
  signatures: Pinned<HashMap<FnId, Pinned<Vec<SigId>>, typeof OfFnId>>,
): void {
  const files = aotQueriesFiles(self);
  const writtenModule = files.fileSymbol(self.file);
  const declaredModule = files.fileSymbol(declaration);
  const declaredExports = files.exportsOfModule(declaredModule);
  const all = files.exportsOfModule(writtenModule);
  for (const [name, written] of all) {
    const declaredExportsDeclared = declaredExports.find(item => item[0] === name) ?? null;
    if (declaredExportsDeclared === null) continue;
    const declared = declaredExportsDeclared[1];
    const written2 = findExportedValue(self, written);
    const declared2 = findExportedValue(self, declared);
    if (!(written2 !== null && declared2 !== null)) continue;
    const written3 = typeOfSymbol(self.c, written2);
    const declared3 = typeOfSymbol(self.c, declared2);
    pairTypes(self, written3, declared3, 0, signatures);
  }
}

function findExportedValue(self: Pinned<Queries>, export_: Sym): Sym | null {
  const files = aotQueriesFiles(self);
  const value = files.resolveAliasIfNeeded(export_);
  if (value === null) return null;
  return (files.flags(value) & SYM_FLAGS_VALUE) !== 0 ? value : null;
}

function pairTypes(
  self: Pinned<Queries>,
  written: TypeId,
  declared: TypeId,
  depth: u32,
  signatures: Pinned<HashMap<FnId, Pinned<Vec<SigId>>, typeof OfFnId>>,
): void {
  if (u64(depth) >= queriesLimit(self, QueryLimit.DeclaredSignatureDepth)) {
    noteWalkEndedBy(self, QueryLimit.DeclaredSignatureDepth);
    return;
  }
  if (isStackLow(self.c)) return;
  if (isAny(self.c, written) || isAny(self.c, declared)) return;
  const all: Lasting<boolean[]> = [false, true];
  for (const isConstruct of all) {
    const all2 = listDeref<SigId>(shapeSignatures(self.c, written, isConstruct));
    if (all2.length !== 1) continue;
    const written2 = all2[0];
    const declared2 = shapeSignatures(self.c, declared, isConstruct);
    if (listDeref<SigId>(declared2).length === 0) continue;
    const decl = sigDecl(self.c, written2);
    if (decl !== null) {
      const [file, function_] = decl;
      if (file === self.file) {
        const sigIds = signatures.getOrInsertWith(function_, () => vecCopied<u32>(listDeref<SigId>(declared2), 64));
      }
    }
    if (isConstruct) {
      const written = sigReturn(self.c, written2);
      const declared = sigReturn(self.c, listDeref<SigId>(declared2)[0]);
      pairTypes(self, written, declared, (depth + 1) >>> 0, signatures);
    }
  }
  const members = checkerMembers(self.c, written);
  if (members === null) return;
  const mapper = members.mapper;
  for (const method of members.resolved.shape.props) {
    if ((method.flags & PROP_FLAGS_METHOD) === 0) continue;
    const propertyOfType = getPropertyOfType(self.c, declared, method.name);
    if (propertyOfType === null) continue;
    const [counterpart, declaredMapper] = propertyOfType;
    const written = typeOfProp(self.c, method, mapper);
    const declared2 = typeOfProp(self.c, counterpart, declaredMapper);
    pairTypes(self, written, declared2, (depth + 1) >>> 0, signatures);
  }
}
