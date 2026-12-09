"use on demand";
"use among threads";
import { unreachable } from "../../../../rust/core.ts";
import { anyFrom } from "../../../../rust/lists.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, isSameList, pinned, vecOf } from "../../../../rust/vec.ts";
import { subarray, swap } from "dough";
import { aliasTargetSymbol, checkerUnion, intersection, resolveSymbol, typeAnnotationOfPat } from "../../../ahead.ts";
import { cowDeref } from "../../../model/alloc/borrow.ts";
import type { Held } from "../../../model/held.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { KNOWN_Function, KNOWN_Object } from "../../atom.ts";
import {
  type Decl,
  DeclKind,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_INTERFACE,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_TYPE_ALIAS,
  SYM_FLAGS_VALUE,
  scopeIdFrom,
} from "../../bind/index.ts";
import { GaveUp, ThrownGaveUp, type WrittenType, WrittenTypeKind, gaveUpIsFunctionOfKey, writtenTypeFromResult } from "./answers.ts";
import type { Queries } from "./inferred-from-use.ts";
import { type AliasForm, AliasFormKind, AliasScan, askWritten, resolved } from "./queries.ts";
import {
  fileTrust,
  isDeclaredInTypeFunctionFiles,
  isTransparentAlias,
  isTypeFunctionFile,
  objectTypeTrust,
  symbolTrust,
  trustIsTrusted,
} from "./trust.ts";
import {
  declaredType,
  intrinsicAlias,
  isVariadicTupleElement,
  localTypeParamsOfSymbol,
  outerTypeParamsOfSymbol,
  resolveEntityNameExpression,
  resolveImportType,
  resolveTypeReferenceName,
  typeFromNode,
  typeReference,
  typesFromNodes,
} from "../decl.ts";
import { restElementTypeNode } from "../errors-type-nodes.ts";
import { checkerBound, checkerHir, checkerTypes, data as check_Data, isArray, isReferenceToGlobal, isStackLow, tuple } from "../index.ts";
import { instantiate, mappingInDeclarationOrder } from "../instantiate.ts";
import { createTypeReference, typeArguments } from "../shape.ts";
import { stronglyConnectedComponents } from "../../components.ts";
import {
  type Alias,
  type AliasId,
  type ExprId,
  ExprKindTag,
  type IdList,
  type NameId,
  type Span,
  type TupleElem,
  type TupleElemId,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  tupleElemIdFrom,
  typeNodeIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  typeParamIdFrom,
} from "../../hir.ts";
import type { FileInInArena } from "../../node.ts";
import { type FileId, OfSym, type Sym } from "../../program.ts";
import { Intrinsic, type MapperId, OfTypesTypeId, TYPE_ID_UNKNOWN, TypeDataKind, type TypeId } from "../../types.ts";
import { listDeref } from "../../util.ts";

class NamedTypes implements Value {
  constructor(
    readonly symbols: Inline<Pinned<Vec<Sym>>>,
    /** Those of the values whose types are named: `typeof value`. */
    readonly annotations: Inline<Pinned<Vec<[FileId, TypeNodeId]>>>,
    public collectedAnnotations: usize,
    public hasUntrustedPart: boolean,
    public readsDeclarations: boolean,
  ) {}

  moved(): NamedTypes {
    return new NamedTypes(
      this.symbols.moved(),
      this.annotations.moved(),
      this.collectedAnnotations,
      this.hasUntrustedPart,
      this.readsDeclarations,
    );
  }

  static default(): NamedTypes {
    "use inline";
    return new NamedTypes(
      new Vec<Sym>(64),
      /* annotations */ new Vec<[u32, u32]>(64),
      /* collectedAnnotations */ 0,
      /* hasUntrustedPart */ false,
      /* readsDeclarations */ false,
    );
  }
}

class ScannedSymbol implements Value {
  constructor(
    public symbol: Sym,
    readonly referrers: Inline<Pinned<Vec<usize>>>,
    public mentionsUntrustedAlias: boolean,
  ) {}

  moved(): ScannedSymbol {
    return new ScannedSymbol(this.symbol, this.referrers.moved(), this.mentionsUntrustedAlias);
  }

  become(this: Pinned<ScannedSymbol>, other: ScannedSymbol): void {
    this.symbol = other.symbol;
    this.referrers.become(other.referrers);
    this.mentionsUntrustedAlias = other.mentionsUntrustedAlias;
  }
}

class AliasScanGraph implements Value {
  constructor(
    readonly nodes: Inline<Pinned<Records<ScannedSymbol>>>,
    readonly indexOf: Inline<Pinned<HashMap<Sym, usize, typeof OfSym>>>,
  ) {}

  static default(): AliasScanGraph {
    "use inline";
    return new AliasScanGraph(new Records<ScannedSymbol>(), HashMap.default2(OfSym));
  }

  add(this: Pinned<AliasScanGraph>, symbol: Sym): void {
    "use inline";
    this.indexOf.insert(symbol, this.nodes.length);
    this.nodes.push(new ScannedSymbol(symbol, new Vec<usize>(64), false));
  }

  addReferrer(this: Pinned<AliasScanGraph>, symbol: Sym, referrer: usize): boolean {
    const index = this.indexOf.lookUp(symbol);
    if (index === undefined) return false;
    this.nodes.room[index].referrers.push(referrer);
    return true;
  }

  propagateMentions(this: Pinned<AliasScanGraph>): void {
    const end = this.nodes.length;
    const pending = pinned(new Vec<usize>());
    for (let item = 0; item < end; item++) {
      if (!this.nodes.room[item].mentionsUntrustedAlias) continue;
      pending.push(item);
    }
    while (pending.length > 0) {
      const index = pending.pop();
      const old = pinned(this.nodes.room[index].referrers.moved());
      this.nodes.room[index].referrers.become(new Vec<usize>(64));
      for (const referrer of old.all()) {
        if (!this.nodes.room[referrer].mentionsUntrustedAlias) {
          this.nodes.room[referrer].mentionsUntrustedAlias = true;
          pending.push(referrer);
        }
      }
    }
  }

  mentionsUntrustedAlias(this: Pinned<AliasScanGraph>, symbol: Sym): boolean {
    const index = this.indexOf.get(symbol);
    return index !== null && this.nodes.room[index].mentionsUntrustedAlias;
  }
}

class AliasReferences implements Value {
  constructor(
    readonly aliases: Pinned<Vec<Sym>>,
    readonly edges: Pinned<Vec<Pinned<Vec<u32>>>>,
  ) {}
}

class StripWalk implements Value {
  constructor(
    readonly path: Inline<Pinned<Vec<TypeId>>>,
    readonly finished: Inline<Pinned<HashMap<TypeId, TypeId, typeof OfTypesTypeId>>>,
  ) {}

  static default(): StripWalk {
    "use inline";
    return new StripWalk(new Vec<u32>(64), HashMap.default2(OfTypesTypeId));
  }
}

function pushNodes(pending: Pinned<Vec<TypeNodeId>>, nodes: [TypeNodeId]): void {
  "use inline";
  for (const node of [nodes[0]] as const) if (typeNodeIdIsSome(node)) pending.push(node);
}

function pushNodes_TypeNodeIds2(pending: Pinned<Vec<TypeNodeId>>, nodes: [TypeNodeId, TypeNodeId]): void {
  "use inline";
  for (const node of [nodes[0], nodes[1]] as const) if (typeNodeIdIsSome(node)) pending.push(node);
}

function pushNodes_TypeNodeIds4(pending: Pinned<Vec<TypeNodeId>>, nodes: [TypeNodeId, TypeNodeId, TypeNodeId, TypeNodeId]): void {
  "use inline";
  for (const node of [nodes[0], nodes[1], nodes[2], nodes[3]] as const) if (typeNodeIdIsSome(node)) pending.push(node);
}

function hasDeclaredParts(data: Pinned<Held>): boolean {
  "use inline";
  switch (data.it.kind) {
    case TypeDataKind.Union:
    case TypeDataKind.Intersection:
    case TypeDataKind.Ref:
    case TypeDataKind.Tuple:
    case TypeDataKind.Anon:
    case TypeDataKind.Fns:
    case TypeDataKind.Synth:
    case TypeDataKind.ReverseMapped:
      return true;
    default:
      return false;
  }
}

function tupleElementTypeNode(hir: Pinned<FileInInArena>, element: TupleElem): TypeNodeId {
  "use inline";
  const restElement = element.hasDots ? restElementTypeNode(hir, element) : null;
  return restElement ?? element.ty;
}

function isFunctionOfKey(answer: TypeId | ThrownGaveUp): boolean {
  "use inline";
  if (!(answer instanceof ThrownGaveUp)) return true;
  const reason = answer.error;
  return gaveUpIsFunctionOfKey(reason);
}

function isUndeclaredIntrinsic(intrinsic: Intrinsic): boolean {
  "use inline";
  switch (intrinsic) {
    case Intrinsic.String:
    case Intrinsic.Number:
    case Intrinsic.BigInt:
    case Intrinsic.Symbol:
    case Intrinsic.Object:
      return true;
    default:
      return false;
  }
}

export function declaresTypeAlone(declaration: Decl): boolean {
  "use inline";
  switch (declaration.kind) {
    case DeclKind.Interface:
    case DeclKind.Alias:
    case DeclKind.ImportDefault:
    case DeclKind.ImportNamespace:
    case DeclKind.ImportSpec:
      return true;
    default:
      return false;
  }
}

export function computeWrittenType(self: Pinned<Queries>, file: FileId, node: TypeNodeId): WrittenType {
  if (typeNodeIdIsNone(node) || !trustIsTrusted(fileTrust(self, file))) return { kind: WrittenTypeKind.Unwritten };
  return writtenTypeFromResult(writtenForm(self, file, node));
}

export function computeWrittenVariableType(self: Pinned<Queries>, symbol: Sym): WrittenType {
  let written: TypeId | null = null;
  const all = listDeref<[FileId, Decl]>(self.c.files.declsOf(symbol));
  for (const [file, decl] of all) {
    if (!(decl.kind === DeclKind.Var || decl.kind === DeclKind.Param)) {
      if (declaresTypeAlone(decl)) continue;
      return { kind: WrittenTypeKind.Unwritten };
    }
    const pattern = decl.value;
    const node = typeAnnotationOfPat(self.c, file, pattern);
    const writtenType = askWritten(self, queries => computeWrittenType(queries, file, node));
    let declared: TypeId;
    switch (writtenType.kind) {
      case WrittenTypeKind.Written:
        declared = writtenType.value;
        break;
      case WrittenTypeKind.Unwritten:
        return { kind: WrittenTypeKind.Unwritten };
      case WrittenTypeKind.GaveUp: {
        const reason = writtenType.value;
        return { kind: WrittenTypeKind.GaveUp, value: reason };
      }
    }
    if (written !== null && written !== declared) return { kind: WrittenTypeKind.Unwritten };
    written = declared;
  }
  return written !== null ? { kind: WrittenTypeKind.Written, value: written } : { kind: WrittenTypeKind.Unwritten };
}

export function writtenForm(self: Pinned<Queries>, file: FileId, node: TypeNodeId): TypeId | ThrownGaveUp {
  const known = self.kept.writtenForms.lookUp([file, node]);
  if (known !== undefined) {
    return known;
  }
  const x2 = self.memo.unwrittenForms.lookUp([file, node]);
  if (x2 !== undefined) {
    const reason = x2;
    return new ThrownGaveUp(reason);
  }
  if (isStackLow(self.c)) return new ThrownGaveUp(GaveUp.Unresolved);
  const full = typeFromNode(self.c, file, node);
  const result = resolved(self, full);
  let answer: TypeId | ThrownGaveUp;
  if (!(result instanceof ThrownGaveUp)) {
    if (mentionsUntrustedAlias(self, file, node)) answer = rebuild(self, file, node, result);
    else answer = result;
  } else {
    const reason = result.error;
    answer = new ThrownGaveUp(reason);
  }
  if (isFunctionOfKey(answer) && !queriesIsCutShort(self)) {
    if (!(answer instanceof ThrownGaveUp)) {
      self.kept.writtenForms.insert([file, node], answer);
    } else {
      const reason = answer.error;
      self.memo.unwrittenForms.insert([file, node], reason);
    }
  }
  if (answer instanceof ThrownGaveUp) return answer;
  return answer;
}

function queriesIsCutShort(self: Pinned<Queries>): boolean {
  return self.c.ranOutOfStack || self.c.flowAnalysisDisabled.length !== 0;
}

export function mentionsUntrustedAlias(self: Pinned<Queries>, file: FileId, node: TypeNodeId): boolean {
  const known = self.inputs.aliasMentions;
  const mentions = known !== null ? known.get(file, node) : null;
  if (mentions !== null) return mentions;
  const named = pinned(NamedTypes.default());
  collectNamedTypes(self, file, [node], named);
  const mentions2 = hasUntrustedMention(self, named);
  if (known !== null && !queriesIsCutShort(self) && !isStackLow(self.c)) {
    const nodeCount = checkerHir(self.c, file).types.length;
    known.note(file, node, nodeCount, mentions2);
  }
  return mentions2;
}

function collectNamedTypes(self: Pinned<Queries>, file: FileId, nodes: [TypeNodeId], named: Pinned<NamedTypes>): void {
  "use inline";
  collectTypesNamedIn(self, file, nodes, named);
  collectTypesOfAnnotations(self, named);
}

function collectTypesOfAnnotations(self: Pinned<Queries>, named: Pinned<NamedTypes>): void {
  const readsDeclarations = named.readsDeclarations;
  for (;;) {
    const at = named.collectedAnnotations;
    if (at >= named.annotations.length) break;
    const file = named.annotations.room[at][0];
    const annotation = named.annotations.room[at][1];
    named.collectedAnnotations++;
    collectTypesNamedIn(self, file, [annotation], named);
  }
  named.readsDeclarations = readsDeclarations;
}

function collectTypesNamedIn_MapMapRangeU32FnFn(
  self: Pinned<Queries>,
  file: FileId,
  nodes: Lasting<TypeNodeId[]>,
  named: Pinned<NamedTypes>,
): void {
  const hir = checkerHir(self.c, file);
  const pending = pinned(new Vec<u32>(64));
  for (const node of nodes) if (typeNodeIdIsSome(node)) pending.push(node);
  while (pending.length > 0) {
    const node = pending.pop();
    const kind = hir.types[node].kind;
    let list: IdList<TypeNodeId>;
    switch (kind.kind) {
      case TypeNodeKindTag.Ref: {
        const { name, args } = kind;
        const range = args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const node = scopeIdFrom(all[i]);
          if (typeNodeIdIsSome(node)) pending.push(node);
        }
        const symbol = findReferencedSymbol(self, file, node, name);
        addNamedType(self, symbol, args.len, named);
        addAliasArguments(self, file, symbol, args, named);
        continue;
      }
      case TypeNodeKindTag.Import:
        if (!kind.isTypeof) {
          const args = kind.args;
          const range = args.range();
          const all = hir.ids;
          const [from, to] = range;
          for (let i = from; i < to; i++) {
            const node = scopeIdFrom(all[i]);
            if (typeNodeIdIsSome(node)) pending.push(node);
          }
          const symbol = findImportedSymbol(self, file, node);
          addNamedType(self, symbol, args.len, named);
          addAliasArguments(self, file, symbol, args, named);
          continue;
        }
        if (kind.isTypeof as boolean) {
          const range = kind.args.range();
          const all = hir.ids;
          const [from, to] = range;
          for (let i = from; i < to; i++) {
            const node = scopeIdFrom(all[i]);
            if (typeNodeIdIsSome(node)) pending.push(node);
          }
          addAnnotationsOfValue(self, findImportedSymbol(self, file, node), named);
          continue;
        }
        unreachable();
      case TypeNodeKindTag.Typeof: {
        const expr = kind.expr;
        const range = kind.args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const node = scopeIdFrom(all[i]);
          if (typeNodeIdIsSome(node)) pending.push(node);
        }
        addAnnotationsOfValue(self, findFirstIdentifierSymbol(self, file, expr), named);
        continue;
      }
      case TypeNodeKindTag.Array: {
        const operand = kind.value;
        pushNodes(pending, [operand]);
        continue;
      }
      case TypeNodeKindTag.Readonly: {
        const operand = kind.value;
        pushNodes(pending, [operand]);
        continue;
      }
      case TypeNodeKindTag.Unique: {
        const operand = kind.value;
        pushNodes(pending, [operand]);
        continue;
      }
      case TypeNodeKindTag.JSDoc: {
        const operand = kind.ty;
        pushNodes(pending, [operand]);
        continue;
      }
      case TypeNodeKindTag.Keyof: {
        const operand = kind.value;
        pushNodes(pending, [operand]);
        addReadTypes(self, file, [operand], named);
        continue;
      }
      case TypeNodeKindTag.Tuple: {
        const elements = kind.value;
        const from = elements.start;
        const end = (elements.start + elements.len) >>> 0;
        for (let i = from; i < end; i++) {
          const id = scopeIdFrom(i);
          const list = hir.tupleElems;
          const node = (list !== null ? list.all() : [])[id].ty;
          if (typeNodeIdIsSome(node)) pending.push(node);
        }
        continue;
      }
      case TypeNodeKindTag.Union:
        list = kind.value;
        break;
      case TypeNodeKindTag.Intersection:
        list = kind.value;
        break;
      case TypeNodeKindTag.Template:
        list = kind.types;
        break;
      case TypeNodeKindTag.Heritage:
        list = kind.args;
        break;
      case TypeNodeKindTag.Cond: {
        const { check_, extends_ } = kind;
        pushNodes_TypeNodeIds4(pending, [check_, extends_, kind.yes, kind.no]);
        addReadTypes_TypeNodeIds2(self, file, [check_, extends_], named);
        continue;
      }
      case TypeNodeKindTag.IndexedAccess: {
        const obj = kind.obj;
        pushNodes_TypeNodeIds2(pending, [obj, kind.index]);
        addReadTypes(self, file, [obj], named);
        continue;
      }
      case TypeNodeKindTag.Fn:
      case TypeNodeKindTag.Object:
      case TypeNodeKindTag.Mapped:
      case TypeNodeKindTag.Predicate:
      case TypeNodeKindTag.Error:
      case TypeNodeKindTag.Keyword:
      case TypeNodeKindTag.StringLit:
      case TypeNodeKindTag.NumberLit:
      case TypeNodeKindTag.BigIntLit:
      case TypeNodeKindTag.BoolLit:
      case TypeNodeKindTag.Infer:
      case TypeNodeKindTag.UniqueSymbol:
        continue;
    }
    const range = list.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const node = scopeIdFrom(all[i]);
      if (typeNodeIdIsSome(node)) pending.push(node);
    }
  }
}

function collectTypesNamedIn(self: Pinned<Queries>, file: FileId, nodes: [TypeNodeId], named: Pinned<NamedTypes>): void {
  const hir = checkerHir(self.c, file);
  const pending = pinned(new Vec<u32>(64));
  pushNodes(pending, nodes);
  while (pending.length > 0) {
    const node = pending.pop();
    const kind = hir.types[node].kind;
    let list: IdList<TypeNodeId>;
    switch (kind.kind) {
      case TypeNodeKindTag.Ref: {
        const { name, args } = kind;
        const range = args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const node = scopeIdFrom(all[i]);
          if (typeNodeIdIsSome(node)) pending.push(node);
        }
        const symbol = findReferencedSymbol(self, file, node, name);
        addNamedType(self, symbol, args.len, named);
        addAliasArguments(self, file, symbol, args, named);
        continue;
      }
      case TypeNodeKindTag.Import:
        if (!kind.isTypeof) {
          const args = kind.args;
          const range = args.range();
          const all = hir.ids;
          const [from, to] = range;
          for (let i = from; i < to; i++) {
            const node = scopeIdFrom(all[i]);
            if (typeNodeIdIsSome(node)) pending.push(node);
          }
          const symbol = findImportedSymbol(self, file, node);
          addNamedType(self, symbol, args.len, named);
          addAliasArguments(self, file, symbol, args, named);
          continue;
        }
        if (kind.isTypeof as boolean) {
          const range = kind.args.range();
          const all = hir.ids;
          const [from, to] = range;
          for (let i = from; i < to; i++) {
            const node = scopeIdFrom(all[i]);
            if (typeNodeIdIsSome(node)) pending.push(node);
          }
          addAnnotationsOfValue(self, findImportedSymbol(self, file, node), named);
          continue;
        }
        unreachable();
      case TypeNodeKindTag.Typeof: {
        const expr = kind.expr;
        const range = kind.args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const node = scopeIdFrom(all[i]);
          if (typeNodeIdIsSome(node)) pending.push(node);
        }
        addAnnotationsOfValue(self, findFirstIdentifierSymbol(self, file, expr), named);
        continue;
      }
      case TypeNodeKindTag.Array: {
        const operand = kind.value;
        pushNodes(pending, [operand]);
        continue;
      }
      case TypeNodeKindTag.Readonly: {
        const operand = kind.value;
        pushNodes(pending, [operand]);
        continue;
      }
      case TypeNodeKindTag.Unique: {
        const operand = kind.value;
        pushNodes(pending, [operand]);
        continue;
      }
      case TypeNodeKindTag.JSDoc: {
        const operand = kind.ty;
        pushNodes(pending, [operand]);
        continue;
      }
      case TypeNodeKindTag.Keyof: {
        const operand = kind.value;
        pushNodes(pending, [operand]);
        addReadTypes(self, file, [operand], named);
        continue;
      }
      case TypeNodeKindTag.Tuple: {
        const elements = kind.value;
        const from = elements.start;
        const end = (elements.start + elements.len) >>> 0;
        for (let i = from; i < end; i++) {
          const id = scopeIdFrom(i);
          const list = hir.tupleElems;
          const node = (list !== null ? list.all() : [])[id].ty;
          if (typeNodeIdIsSome(node)) pending.push(node);
        }
        continue;
      }
      case TypeNodeKindTag.Union:
        list = kind.value;
        break;
      case TypeNodeKindTag.Intersection:
        list = kind.value;
        break;
      case TypeNodeKindTag.Template:
        list = kind.types;
        break;
      case TypeNodeKindTag.Heritage:
        list = kind.args;
        break;
      case TypeNodeKindTag.Cond: {
        const { check_, extends_ } = kind;
        pushNodes_TypeNodeIds4(pending, [check_, extends_, kind.yes, kind.no]);
        addReadTypes_TypeNodeIds2(self, file, [check_, extends_], named);
        continue;
      }
      case TypeNodeKindTag.IndexedAccess: {
        const obj = kind.obj;
        pushNodes_TypeNodeIds2(pending, [obj, kind.index]);
        addReadTypes(self, file, [obj], named);
        continue;
      }
      case TypeNodeKindTag.Fn:
      case TypeNodeKindTag.Object:
      case TypeNodeKindTag.Mapped:
      case TypeNodeKindTag.Predicate:
      case TypeNodeKindTag.Error:
      case TypeNodeKindTag.Keyword:
      case TypeNodeKindTag.StringLit:
      case TypeNodeKindTag.NumberLit:
      case TypeNodeKindTag.BigIntLit:
      case TypeNodeKindTag.BoolLit:
      case TypeNodeKindTag.Infer:
      case TypeNodeKindTag.UniqueSymbol:
        continue;
    }
    const range = list.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const node = scopeIdFrom(all[i]);
      if (typeNodeIdIsSome(node)) pending.push(node);
    }
  }
}

function addNamedType(self: Pinned<Queries>, symbol: Sym | null, writtenCount: usize, named: Pinned<NamedTypes>): void {
  if (symbol === null) return;
  const symbol2 = self.c.files.canonical(symbol);
  const flags = self.c.files.flags(symbol2);
  if (findTypeAlias(self, symbol2) !== null) {
    named.symbols.push(symbol2);
    return;
  }
  if ((flags & SYM_FLAGS_TYPE_ALIAS) !== 0 || (flags & SYM_FLAGS_TYPE) === 0) {
    named.hasUntrustedPart = true;
    return;
  }
  if (takesMoreTypeArguments(self, symbol2, writtenCount)) named.symbols.push(symbol2);
}

function takesMoreTypeArguments(self: Pinned<Queries>, symbol: Sym, writtenCount: usize): boolean {
  const files = self.c.files;
  const onlyTypeParamList = files.onlyTypeParamList(symbol);
  if (onlyTypeParamList !== null) {
    const parameters = onlyTypeParamList[1];
    if (parameters.len <= writtenCount) return false;
  }
  return writtenCount < files.typeArgumentArity(symbol)[1];
}

function addReadTypes(self: Pinned<Queries>, file: FileId, nodes: [TypeNodeId], named: Pinned<NamedTypes>): void {
  "use inline";
  named.readsDeclarations = true;
  if (!named.hasUntrustedPart) named.hasUntrustedPart = readsUntrustedType(self, file, nodes);
}

function addReadTypes_TypeNodeIds2(self: Pinned<Queries>, file: FileId, nodes: [TypeNodeId, TypeNodeId], named: Pinned<NamedTypes>): void {
  "use inline";
  named.readsDeclarations = true;
  if (!named.hasUntrustedPart) named.hasUntrustedPart = readsUntrustedType_TypeNodeIds2(self, file, nodes);
}

function addAliasArguments(
  self: Pinned<Queries>,
  file: FileId,
  symbol: Sym | null,
  arguments_: IdList<TypeNodeId>,
  named: Pinned<NamedTypes>,
): void {
  if (symbol === null) return;
  if (arguments_.isEmpty()) return;
  const symbol2 = self.c.files.canonical(symbol);
  if (readsDeclarationsOfArguments(self, symbol2, arguments_.len)) {
    const hir = checkerHir(self.c, file);
    const range = arguments_.range();
    const all = hir.ids;
    const [from, to] = range;
    named.readsDeclarations = true;
    if (!named.hasUntrustedPart) {
      let hasUntrustedPart: boolean = false;
      for (let i = from; i < to; i++) {
        const node = typeNodeIdFrom(all[i]);
        if (typeNodeIdIsSome(node)) {
          const ty = typeFromNode(self.c, file, node);
          if (readsUntrustedDeclaration(self, ty)) {
            hasUntrustedPart = true;
            break;
          }
        }
      }
      named.hasUntrustedPart = hasUntrustedPart;
    }
  }
}

function readsDeclarationsOfArguments(self: Pinned<Queries>, symbol: Sym, writtenCount: usize): boolean {
  if (writtenCount === 0 || findTypeAlias(self, symbol) === null) return false;
  const known = self.kept.aliasReads.lookUp(symbol);
  if (known !== undefined) {
    return known;
  }
  if (isStackLow(self.c)) return true;
  self.kept.aliasReads.insert(symbol, true);
  const reads = pinned(collectDeclarationTypes(self, symbol)).readsDeclarations;
  self.kept.aliasReads.insert(symbol, reads);
  return reads;
}

function readsUntrustedType(self: Pinned<Queries>, file: FileId, nodes: [TypeNodeId]): boolean {
  let found: boolean = false;
  for (const item of [nodes[0]] as const) {
    if (typeNodeIdIsSome(item)) {
      const ty = typeFromNode(self.c, file, item);
      if (readsUntrustedDeclaration(self, ty)) {
        found = true;
        break;
      }
    }
  }
  return found;
}

function readsUntrustedType_TypeNodeIds2(self: Pinned<Queries>, file: FileId, nodes: [TypeNodeId, TypeNodeId]): boolean {
  let found: boolean = false;
  for (const item of [nodes[0], nodes[1]] as const) {
    if (typeNodeIdIsSome(item)) {
      const ty = typeFromNode(self.c, file, item);
      if (readsUntrustedDeclaration(self, ty)) {
        found = true;
        break;
      }
    }
  }
  return found;
}

function readsUntrustedDeclaration(self: Pinned<Queries>, ty: TypeId): boolean {
  const type2 = self.kept.findType(ty);
  const known = type2 !== null ? type2.readsUntrustedDeclaration : null;
  if (known !== null) return known;
  const answer = hasUntrustedDeclaration(self, ty, pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId)));
  if (!queriesIsCutShort(self)) {
    const row = self.kept.typeRow(ty);
    self.kept.typeToChange(row).readsUntrustedDeclaration = answer;
  }
  return answer;
}

function hasUntrustedDeclaration(self: Pinned<Queries>, ty: TypeId, visited: Pinned<HashSet<TypeId, typeof OfTypesTypeId>>): boolean {
  const data = check_Data(self.c, ty);
  if (!hasDeclaredParts(data) || !visited.insert(ty)) return false;
  if (isStackLow(self.c)) return true;
  let parts: Lasting<TypeId[]>;
  switch (data.it.kind) {
    case TypeDataKind.Union:
      parts = data.it.value;
      break;
    case TypeDataKind.Intersection:
      parts = data.it.value;
      break;
    case TypeDataKind.Ref:
      return (
        !isDeclaredInTypeFunctionFiles(self, data.it.target) ||
        typeArguments(self.c, ty).some(x => hasUntrustedDeclaration(self, x, visited))
      );
    case TypeDataKind.Tuple:
      return typeArguments(self.c, ty).some(x => hasUntrustedDeclaration(self, x, visited));
    case TypeDataKind.Anon:
    case TypeDataKind.Fns:
    case TypeDataKind.Synth:
    case TypeDataKind.ReverseMapped:
      return !trustIsTrusted(objectTypeTrust(self, ty));
    default:
      return false;
  }
  return parts.some(x => hasDeclaredParts(check_Data(self.c, x)) && hasUntrustedDeclaration(self, x, visited));
}

/**
 * A value is trusted as the types are that its annotations name. They are part of the scan that names the value: an alias
 * may be named by the annotation of a value whose type it names.
 */
function addAnnotationsOfValue(self: Pinned<Queries>, value: Sym | null, named: Pinned<NamedTypes>): void {
  const value2 = value !== null ? self.c.files.canonical(value) : null;
  if (!(value2 !== null && trustIsTrusted(symbolTrust(self, value2)))) {
    named.hasUntrustedPart = true;
    return;
  }
  const declarations = self.c.files.declsOf(value2);
  const all = listDeref<[FileId, Decl]>(declarations);
  for (const [file, declaration] of all) {
    if (!(declaration.kind === DeclKind.Var || declaration.kind === DeclKind.Param)) continue;
    const pattern = declaration.value;
    const annotation = typeAnnotationOfPat(self.c, file, pattern);
    named.hasUntrustedPart ||= !typeNodeIdIsSome(annotation);
    if (typeNodeIdIsSome(annotation) && !named.annotations.all().some(other => other[0] === file && other[1] === annotation))
      named.annotations.push([file, annotation]);
  }
}

function hasUntrustedMention(self: Pinned<Queries>, named: Pinned<NamedTypes>): boolean {
  if (named.hasUntrustedPart) return true;
  if (named.symbols.length === 0) return false;
  const graph = pinned(AliasScanGraph.default());
  let mentions: boolean = false;
  for (const symbol of named.symbols.all()) {
    const more = scanAlias(self, symbol, graph) === AliasScan.MentionsUntrustedAlias;
    mentions ||= more;
  }
  if (graph.nodes.length === 0) return mentions;
  scanAliasDeclarations(self, graph);
  const syms = named.symbols.all();
  return mentions || syms.some(x => graph.mentionsUntrustedAlias(x));
}

function hasTransparentDefaults(self: Pinned<Queries>, symbol: Sym): boolean {
  const lists = pinned(new Vec<[u32, Span<TypeParamId>]>(192));
  self.c.files.typeParamLists(symbol, lists);
  return findTypeAlias(self, symbol) === null && lists.all().every(x => x[1].isEmpty() || isTypeFunctionFile(self, x[0]));
}

function scanAlias(self: Pinned<Queries>, symbol: Sym, graph: Pinned<AliasScanGraph>): AliasScan {
  if (!isTransparentAlias(self, symbol) && !hasTransparentDefaults(self, symbol)) return AliasScan.MentionsUntrustedAlias;
  const scan = self.kept.aliasScans.lookUp(symbol);
  if (scan !== undefined) {
    return scan;
  }
  self.kept.aliasScans.insert(symbol, AliasScan.InProgress);
  graph.add(symbol);
  return AliasScan.InProgress;
}

function scanAliasDeclarations(self: Pinned<Queries>, graph: Pinned<AliasScanGraph>): void {
  let scanned: usize = 0;
  for (;;) {
    if (scanned >= graph.nodes.length) break;
    const symbol = graph.nodes.room[scanned].symbol;
    const named = pinned(collectDeclarationTypes(self, symbol));
    let mentions = named.hasUntrustedPart;
    for (const target of named.symbols.all()) {
      const alias = scanAlias(self, target, graph);
      let holds: boolean;
      switch (alias) {
        case AliasScan.MentionsUntrustedAlias:
          holds = true;
          break;
        case AliasScan.MentionsNone:
          holds = false;
          break;
        default:
          holds = !graph.addReferrer(target, scanned);
          break;
      }
      mentions ||= holds;
    }
    graph.nodes.room[scanned].mentionsUntrustedAlias = mentions;
    scanned++;
  }
  graph.propagateMentions();
  const isCutShort = queriesIsCutShort(self);
  for (const node of graph.nodes.all()) {
    const scan = node.mentionsUntrustedAlias ? AliasScan.MentionsUntrustedAlias : AliasScan.MentionsNone;
    if (isCutShort) {
      self.kept.aliasScans.delete(node.symbol);
    } else {
      self.kept.aliasScans.insert(node.symbol, scan);
    }
  }
}

function collectDeclarationTypes(self: Pinned<Queries>, symbol: Sym): NamedTypes {
  const named = pinned(NamedTypes.default());
  const typeAlias = findTypeAlias(self, symbol);
  if (typeAlias !== null) {
    const [aliasFile, declaration] = typeAlias;
    collectNamedTypes(self, aliasFile, [declaration.ty], named);
  }
  const lists = pinned(new Vec<[u32, Span<TypeParamId>]>(192));
  self.c.files.typeParamLists(symbol, lists);
  const all = lists.all();
  for (const [file, parameters] of all) {
    const hir = checkerHir(self.c, file);
    const from = parameters.start;
    const end = (parameters.start + parameters.len) >>> 0;
    const vec: Pinned<Vec<TypeNodeId>> = new Vec<u32>();
    vec.reserve(Math.max(end - from, 0));
    for (let i = from; i < end; i++) vec.push(hir.typeParams[typeParamIdFrom(i)].default_);
    collectTypesNamedIn_MapMapRangeU32FnFn(self, file, vec.all(), named);
    collectTypesOfAnnotations(self, named);
  }
  return named.moved();
}

function rebuild(self: Pinned<Queries>, file: FileId, node: TypeNodeId, full: TypeId): TypeId | ThrownGaveUp {
  const hir = checkerHir(self.c, file);
  const kind = hir.types[node].kind;
  switch (kind.kind) {
    case TypeNodeKindTag.Union: {
      const members = kind.value;
      const range = members.range();
      const all = hir.ids;
      const [from, to] = range;
      const forms = pinned(new Vec<u32>(64));
      forms.reserve(Math.max(to - from, 0));
      for (let i = from; i < to; i++) {
        const node = typeNodeIdFrom(all[i]);
        const result = writtenForm(self, file, node);
        if (result instanceof ThrownGaveUp) return result;
        forms.push(result);
      }
      return checkerUnion(self.c, forms.all());
    }
    case TypeNodeKindTag.Intersection: {
      const parts = kind.value;
      const range = parts.range();
      const all = hir.ids;
      const [from, to] = range;
      const forms = pinned(new Vec<u32>(64));
      forms.reserve(Math.max(to - from, 0));
      for (let i = from; i < to; i++) {
        const node = typeNodeIdFrom(all[i]);
        const result = writtenForm(self, file, node);
        if (result instanceof ThrownGaveUp) return result;
        forms.push(result);
      }
      return intersectForms(self, forms.all());
    }
    case TypeNodeKindTag.Array: {
      const element = kind.value;
      if (isArray(self.c, full)) {
        const form = writtenForm(self, file, element);
        if (form instanceof ThrownGaveUp) return form;
        return createTypeReference(self.c, full, [form]);
      }
      return stripUndeclaredParts(self, full);
    }
    case TypeNodeKindTag.Tuple: {
      const elements = kind.value;
      const result = rebuildTuple(self, file, elements, full);
      if (result instanceof ThrownGaveUp) return result;
      return result;
    }
    case TypeNodeKindTag.Readonly: {
      const operand = kind.value;
      if (typeNodeIdIsSome(operand)) {
        const result = rebuild(self, file, operand, full);
        if (result instanceof ThrownGaveUp) return result;
        return result;
      }
      return stripUndeclaredParts(self, full);
    }
    case TypeNodeKindTag.Ref: {
      const { name, args } = kind;
      const named = findReferencedSymbol(self, file, node, name);
      const result = rebuildReference(self, file, named, args, full);
      if (result instanceof ThrownGaveUp) return result;
      return result;
    }
    case TypeNodeKindTag.Import:
      if (!kind.isTypeof) {
        const args = kind.args;
        const named = findImportedSymbol(self, file, node);
        const result = rebuildReference(self, file, named, args, full);
        if (result instanceof ThrownGaveUp) return result;
        return result;
      }
      if (kind.isTypeof as boolean) return stripUndeclaredParts(self, full);
      unreachable();
    case TypeNodeKindTag.Typeof:
    case TypeNodeKindTag.Keyof:
    case TypeNodeKindTag.Unique:
    case TypeNodeKindTag.JSDoc:
    case TypeNodeKindTag.Template:
    case TypeNodeKindTag.Heritage:
    case TypeNodeKindTag.Cond:
    case TypeNodeKindTag.IndexedAccess:
    case TypeNodeKindTag.Predicate:
    case TypeNodeKindTag.Fn:
    case TypeNodeKindTag.Object:
    case TypeNodeKindTag.Mapped:
    case TypeNodeKindTag.Error:
    case TypeNodeKindTag.Keyword:
    case TypeNodeKindTag.StringLit:
    case TypeNodeKindTag.NumberLit:
    case TypeNodeKindTag.BigIntLit:
    case TypeNodeKindTag.BoolLit:
    case TypeNodeKindTag.Infer:
    case TypeNodeKindTag.UniqueSymbol:
      return stripUndeclaredParts(self, full);
  }
}

function intersectForms(self: Pinned<Queries>, forms: Lasting<TypeId[]>): TypeId {
  "use inline";
  if (forms.includes(TYPE_ID_UNKNOWN)) return TYPE_ID_UNKNOWN;
  return intersection(self.c, forms);
}

function rebuildTuple(self: Pinned<Queries>, file: FileId, elements: Span<TupleElemId>, full: TypeId): TypeId | ThrownGaveUp {
  const hir = checkerHir(self.c, file);
  const data2 = check_Data(self.c, full);
  if (data2.it.kind !== TypeDataKind.Tuple) return stripUndeclaredParts(self, full);
  const flags = data2.it.flags;
  const readonly = data2.it.readonly;
  const from = elements.start;
  const end = (elements.start + elements.len) >>> 0;
  const hasVariadicElement = anyFrom(from, end, i => {
    const id = tupleElemIdFrom(i);
    const list = hir.tupleElems;
    return isVariadicTupleElement(hir, (list !== null ? list.all() : [])[id]);
  });
  if (hasVariadicElement || flags.length !== elements.len) return stripUndeclaredParts(self, full);
  const fromStart = elements.start;
  const end2 = (elements.start + elements.len) >>> 0;
  const forms = pinned(new Vec<u32>(64));
  forms.reserve(Math.max(end2 - fromStart, 0));
  for (let i = fromStart; i < end2; i++) {
    const id = tupleElemIdFrom(i);
    const list = hir.tupleElems;
    const node = tupleElementTypeNode(hir, (list !== null ? list.all() : [])[id]);
    const result = writtenForm(self, file, node);
    if (result instanceof ThrownGaveUp) return result;
    forms.push(result);
  }
  return tuple(self.c, forms.all(), flags, readonly);
}

function rebuildReference(
  self: Pinned<Queries>,
  file: FileId,
  named: Sym | null,
  arguments_: IdList<TypeNodeId>,
  full: TypeId,
): TypeId | ThrownGaveUp {
  if (named === null) return stripUndeclaredParts(self, full);
  const symbol = self.c.files.canonical(named);
  const isAlias = findTypeAlias(self, symbol) !== null;
  if (!isAlias && !takesOnlyWrittenArguments(self, symbol, arguments_.len)) return stripUndeclaredParts(self, full);
  const hir = checkerHir(self.c, file);
  if (readsDeclarationsOfArguments(self, symbol, arguments_.len)) {
    const range = arguments_.range();
    const all = hir.ids;
    const [from, to] = range;
    let found: boolean = false;
    for (let i = from; i < to; i++) {
      const node = typeNodeIdFrom(all[i]);
      if (typeNodeIdIsSome(node)) {
        const ty = typeFromNode(self.c, file, node);
        if (readsUntrustedDeclaration(self, ty)) {
          found = true;
          break;
        }
      }
    }
    if (found) return stripUndeclaredParts(self, full);
  }
  const range = arguments_.range();
  const all = hir.ids;
  const [from, to] = range;
  const forms = pinned(new Vec<u32>(64));
  forms.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) {
    const node = typeNodeIdFrom(all[i]);
    const result = writtenForm(self, file, node);
    if (result instanceof ThrownGaveUp) return result;
    forms.push(result);
  }
  const list = pinned(typesFromNodes(self.c, file, arguments_));
  const hasExactArguments = isSameList<u32>(forms.all(), list.all(), (x, y) => x === y);
  if (!hasExactArguments && (isAlias || trustIsTrusted(symbolTrust(self, symbol)))) return TYPE_ID_UNKNOWN;
  if (isAlias) {
    const result = referenceToAlias(self, symbol, forms.all(), full);
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }
  const ty = typeReference(self.c, symbol, forms.all());
  const result = resolved(self, ty);
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

function takesOnlyWrittenArguments(self: Pinned<Queries>, symbol: Sym, writtenCount: usize): boolean {
  const flags = self.c.files.flags(symbol);
  return (
    (flags & (SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE)) !== 0 &&
    (flags & SYM_FLAGS_TYPE_ALIAS) === 0 &&
    pinned(localTypeParamsOfSymbol(self.c, symbol)).length === writtenCount &&
    listDeref<TypeId>(outerTypeParamsOfSymbol(self.c, symbol)).length === 0
  );
}

function referenceToAlias(self: Pinned<Queries>, alias: Sym, arguments_: Lasting<TypeId[]>, full: TypeId): TypeId | ThrownGaveUp {
  const parameters = pinned(localTypeParamsOfSymbol(self.c, alias));
  if (parameters.length !== arguments_.length) return stripUndeclaredParts(self, full);
  if (intrinsicAlias(self.c, alias) !== undefined) {
    const ty = typeReference(self.c, alias, arguments_);
    const result = resolved(self, ty);
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }
  const form = aliasForm(self, alias);
  if (form instanceof ThrownGaveUp) return form;
  if (parameters.length === 0) return form;
  const all = parameters.all();
  const count = Math.min(all.length, arguments_.length);
  const pairs = pinned(new Vec<[u32, u32]>(64));
  pairs.reserve(count);
  for (let i = 0; i < count; i++) pairs.push([all[i], arguments_[i]]);
  const mapper = checkerTypes(self.c).mapperOf(pairs.all());
  const ty = instantiate(self.c, form, mapper);
  const tyResolved = resolved(self, ty);
  if (tyResolved instanceof ThrownGaveUp) return tyResolved;
  return tyResolved;
}

function aliasForm(self: Pinned<Queries>, alias: Sym): TypeId | ThrownGaveUp {
  const aliasForm2 = self.memo.aliasForms.get(alias);
  if (aliasForm2 !== null && aliasForm2.kind === AliasFormKind.Computed) {
    const answer = aliasForm2.value;
    if (answer instanceof ThrownGaveUp) return answer;
    return answer;
  }
  if (aliasForm2 !== null && aliasForm2.kind === AliasFormKind.InProgress) return TYPE_ID_UNKNOWN;
  const result = computeAliasForms(self, alias);
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

function computeAliasForms(self: Pinned<Queries>, requested: Sym): TypeId | ThrownGaveUp {
  const aliasReferences = collectAliasReferences(self, requested);
  const aliases = aliasReferences.aliases;
  const components = stronglyConnectedComponents(aliasReferences.edges.all())[1];
  const unstable = pinned(new Vec<Sym>());
  for (const component of components.all()) {
    for (const member of component.all()) self.memo.aliasForms.insert(aliases.room[member], { kind: AliasFormKind.InProgress });
    const all = component.all();
    const answers = pinned(new Vec<u32 | ThrownGaveUp>(64));
    answers.reserve(all.length);
    for (const item of all) answers.push(computeAliasForm(self, aliases.room[item]));
    const componentAll = component.all();
    const answersAll = answers.all();
    const count = Math.min(componentAll.length, answersAll.length);
    for (let i = 0; i < count; i++) {
      const member = componentAll[i];
      const answer = answersAll[i];
      self.memo.aliasForms.insert(aliases.room[member], { kind: AliasFormKind.Computed, value: answer });
    }
    if (!answers.all().every(x => isFunctionOfKey(x))) {
      for (const item of component.all()) unstable.push(aliases.room[item]);
    }
  }
  const aliasForm = self.memo.aliasForms.get(requested);
  const requestedAnswer =
    aliasForm !== null && aliasForm.kind === AliasFormKind.Computed ? aliasForm.value : new ThrownGaveUp(GaveUp.Unresolved);
  const notMemoized = queriesIsCutShort(self) ? aliases : unstable;
  for (const alias of notMemoized.all()) {
    const i = self.memo.aliasForms.find(alias);
    if (i !== null) self.memo.aliasForms.rows.remove_3<AliasForm, Vec<AliasForm>, AliasForm>(i);
  }
  if (requestedAnswer instanceof ThrownGaveUp) return requestedAnswer;
  return requestedAnswer;
}

function collectAliasReferences(self: Pinned<Queries>, requested: Sym): AliasReferences {
  const aliases = pinned(vecOf([requested]));
  const indexOf2 = pinned(HashMap.default2<Sym, u32, typeof OfSym>(OfSym));
  indexOf2.insert(requested, 0);
  const edges = pinned(new Vec<Pinned<Vec<u32>>>());
  for (;;) {
    const at = edges.length;
    if (at >= aliases.length) break;
    const alias = aliases.room[at];
    const targets = pinned(new Vec<u32>());
    for (const target of collectRebuiltAliases(self, alias).all()) {
      if (self.memo.aliasForms.has(target)) continue;
      const index = indexOf2.getOrInsertWith(target, () => {
        aliases.push(target);

        return aliases.length - 1;
      });
      targets.push(index);
    }
    edges.push(targets);
  }
  return new AliasReferences(aliases, edges);
}

function collectRebuiltAliases(self: Pinned<Queries>, alias: Sym): Vec<Sym> {
  if (!isTransparentAlias(self, alias)) return new Vec<Sym>(64);
  const typeAlias = findTypeAlias(self, alias);
  if (typeAlias === null) return new Vec<Sym>(64);
  const [aliasFile, declaration] = typeAlias;
  const named = pinned(NamedTypes.default());
  collectTypesNamedIn(self, aliasFile, [declaration.ty], named);
  const aliases = pinned(named.symbols.clone());
  collectTypesOfAnnotations(self, named);
  if (!hasUntrustedMention(self, named)) return new Vec<Sym>(64);
  let kept = 0;
  for (let i = 0; i < aliases.length; i++) if (findTypeAlias(self, aliases.room[i]) !== null) swap(aliases.room, kept++, i);
  aliases.length = kept;
  return aliases.moved();
}

function computeAliasForm(self: Pinned<Queries>, alias: Sym): TypeId | ThrownGaveUp {
  if (isTransparentAlias(self, alias)) {
    const typeAlias = findTypeAlias(self, alias);
    if (typeAlias !== null) {
      const [aliasFile, declaration] = typeAlias;
      const result = writtenForm(self, aliasFile, declaration.ty);
      if (result instanceof ThrownGaveUp) return result;
      return result;
    }
  }
  const declared = declaredType(self.c, alias);
  const declared2 = resolved(self, declared);
  if (declared2 instanceof ThrownGaveUp) return declared2;
  return stripUndeclaredParts(self, declared2);
}

function stripUndeclaredParts(self: Pinned<Queries>, ty: TypeId): TypeId {
  return stripWithin(self, ty, pinned(StripWalk.default()));
}

function stripWithin(self: Pinned<Queries>, ty: TypeId, walk: Pinned<StripWalk>): TypeId {
  const finish = walk.finished.lookUp(ty);
  if (finish !== undefined) {
    const stripped = finish;
    return stripped;
  }
  if (walk.path.all().includes(ty) || isStackLow(self.c)) return TYPE_ID_UNKNOWN;
  walk.path.push(ty);
  const stripped = stripParts(self, ty, walk);
  if (walk.path.length > 0) walk.path.pop();
  walk.finished.insert(ty, stripped);
  return stripped;
}

function stripAll(self: Pinned<Queries>, types: Lasting<TypeId[]>, walk: Pinned<StripWalk>): Vec<TypeId> {
  "use inline";
  const all = pinned(new Vec<u32>(64));
  all.reserve(types.length);
  for (const type2 of types) all.push(stripWithin(self, type2, walk));
  return all.moved();
}

function stripParts(self: Pinned<Queries>, ty: TypeId, walk: Pinned<StripWalk>): TypeId {
  const it = check_Data(self.c, ty).it;
  let mapper: MapperId;
  switch (it.kind) {
    case TypeDataKind.Intrinsic: {
      const intrinsic = it.value;
      if (isUndeclaredIntrinsic(intrinsic)) return TYPE_ID_UNKNOWN;
      return ty;
    }
    case TypeDataKind.EnumLit:
    case TypeDataKind.Enum:
    case TypeDataKind.TypeParam:
    case TypeDataKind.ThisParam:
    case TypeDataKind.Marker:
    case TypeDataKind.Synth:
    case TypeDataKind.ReverseMapped:
      return ty;
    case TypeDataKind.Anon:
      mapper = it.mapper;
      break;
    case TypeDataKind.Fns:
      mapper = it.mapper;
      break;
    case TypeDataKind.Union: {
      const parts = it.value;
      const stripped = pinned(stripAll(self, parts, walk));
      if (isSameList(stripped.all(), parts, (x, y) => x === y)) return ty;
      return checkerUnion(self.c, stripped.all());
    }
    case TypeDataKind.Intersection: {
      const parts = it.value;
      const stripped = pinned(stripAll(self, parts, walk));
      if (isSameList(stripped.all(), parts, (x, y) => x === y)) return ty;
      return intersectForms(self, stripped.all());
    }
    case TypeDataKind.Ref: {
      if (hasUndeclaredShape(self, ty, it.target)) return TYPE_ID_UNKNOWN;
      const target = it.target;
      const arguments_ = typeArguments(self.c, ty);
      const stripped = pinned(stripAll(self, arguments_, walk));
      if (isSameList(stripped.all(), arguments_, (x, y) => x === y)) return ty;
      if (trustIsTrusted(symbolTrust(self, target))) return TYPE_ID_UNKNOWN;
      return createTypeReference(self.c, ty, stripped.all());
    }
    case TypeDataKind.Tuple:
      return TYPE_ID_UNKNOWN;
    default:
      return TYPE_ID_UNKNOWN;
  }
  if (hasOnlyDeclaredArguments(self, mapper, walk)) return ty;
  return TYPE_ID_UNKNOWN;
}

function hasUndeclaredShape(self: Pinned<Queries>, ty: TypeId, target: Sym): boolean {
  return (
    isArray(self.c, ty) ||
    isReferenceToGlobal(self.c, ty, KNOWN_Object, 0) ||
    isReferenceToGlobal(self.c, ty, KNOWN_Function, 0) ||
    self.inputs.builtinTypes.classOf(target) !== null
  );
}

function hasOnlyDeclaredArguments(self: Pinned<Queries>, mapper: MapperId, walk: Pinned<StripWalk>): boolean {
  const mapping = mappingInDeclarationOrder(self.c, mapper);
  return cowDeref<[TypeId, TypeId]>(mapping).every(([, argument]) => {
    return stripWithin(self, argument, walk) === argument;
  });
}

function findReferencedSymbol(self: Pinned<Queries>, file: FileId, node: TypeNodeId, name: Span<NameId>): Sym | null {
  const scope = checkerBound(self.c, file).typeScope[node];
  return resolveTypeReferenceName(self.c, file, scope, name, true);
}

function findImportedSymbol(self: Pinned<Queries>, file: FileId, node: TypeNodeId): Sym | null {
  const target = resolveImportType(self.c, file, node, false);
  if (target === null) return null;
  return aliasTargetSymbol(resolveSymbol(self.c, target));
}

function findTypeAlias(self: Pinned<Queries>, symbol: Sym): [FileId, Alias] | null {
  const files = self.c.files;
  if ((files.flags(symbol) & SYM_FLAGS_TYPE_ALIAS) === 0) return null;
  const declarations = files.declsOf(symbol);
  let left: Lasting<[FileId, Decl][]> = listDeref(declarations);
  let found: [u32, u32] | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const [file, decl] = left2[0];
    const fileId: [FileId, AliasId] | null = decl.kind === DeclKind.Alias ? [file, decl.value] : null;
    if (fileId === null) continue;
    found = fileId;
    break;
  }
  let found2: [u32, u32] | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const [file, decl] = left2[0];
    const fileId: [FileId, AliasId] | null = decl.kind === DeclKind.Alias ? [file, decl.value] : null;
    if (fileId === null) continue;
    found2 = fileId;
    break;
  }
  if (!(found !== null && found2 === null)) return null;
  const [file, alias] = found;
  return [file, checkerHir(self.c, file).aliases[alias]];
}

function findFirstIdentifierSymbol(self: Pinned<Queries>, file: FileId, entityName: ExprId): Sym | null {
  const hir = checkerHir(self.c, file);
  let first: ExprId = entityName;
  for (;;) {
    const kind = hir.exprs[first].kind;
    if (kind.kind !== ExprKindTag.Dot) break;
    first = kind.obj;
  }
  return resolveEntityNameExpression(self.c, file, first, SYM_FLAGS_VALUE);
}
