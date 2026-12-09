"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { holdScraps, releaseScraps } from "../../../rust/scraps.ts";
import { pinned } from "../../../rust/vec.ts";
import { locateForType, new_InArenaInArena, query } from "../../ahead.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import type { Expr } from "../ast/expr.ts";
import type { Ident } from "../ast/name.ts";
import { type Formats, setFormatter } from "../formats.ts";
import type { LanguageOptions } from "../language.ts";
import { type InferredGlobals, setInferredGlobals } from "../linter/globals/inferred.ts";
import type { LintResult } from "../linter/index.ts";
import { type Modules, setModules } from "../modules.ts";
import type { File } from "../runner.ts";
import { SourceFile, type TsNode } from "./node.ts";
import { TsSymbol } from "./symbol.ts";
import { Type } from "./ty.ts";
import { AtomInternerAsIntern, type InternForAll } from "../../sema/atom.ts";
import type { Checker as FlowChecker } from "../../sema/check/flow.ts";
import { checkerBound, checkerHir } from "../../sema/check/index.ts";
import {
  servicesAccessedPropertyName as servicesServicesAccessedPropertyName,
  servicesAmbientModule as servicesServicesAmbientModule,
  servicesApparentTypeOfContextualType as servicesServicesApparentTypeOfContextualType,
  servicesCompilerOptions as servicesServicesCompilerOptions,
  servicesContextFreeTypeOfFreshlyResolvedCall as servicesServicesContextFreeTypeOfFreshlyResolvedCall,
  servicesContextualType as servicesServicesContextualType,
  servicesContextualTypeForArgumentAtIndex as servicesServicesContextualTypeForArgumentAtIndex,
  servicesCurrentDirectory as servicesServicesCurrentDirectory,
  servicesFileInfo as servicesServicesFileInfo,
  servicesIsTypeOnly as servicesServicesIsTypeOnly,
  servicesNode as servicesServicesNode,
  servicesNodeChild as servicesServicesNodeChild,
  servicesNodeChildren as servicesServicesNodeChildren,
  servicesNodeData as servicesServicesNodeData,
  servicesNodeFlags as servicesServicesNodeFlags,
  servicesNodeHirFlags as servicesServicesNodeHirFlags,
  servicesNodeKind as servicesServicesNodeKind,
  servicesNodeModifierFlags as servicesServicesNodeModifierFlags,
  servicesNodeParent as servicesServicesNodeParent,
  servicesNodeSourceText as servicesServicesNodeSourceText,
  servicesNodeSpan as servicesServicesNodeSpan,
  servicesNodeText as servicesServicesNodeText,
  servicesResolveModuleName as servicesServicesResolveModuleName,
  servicesResolvedSignature as servicesServicesResolvedSignature,
  servicesSignatureFromDeclaration as servicesServicesSignatureFromDeclaration,
  servicesTypeFromTypeNode as servicesServicesTypeFromTypeNode,
  servicesWasFlowAnalysisEverDisabled as servicesServicesWasFlowAnalysisEverDisabled,
  withServices,
} from "../../sema/check/services.ts";
import {
  servicesDeprecationOfNode as jsdocServicesDeprecationOfNode,
  servicesDeprecationOfSignature as jsdocServicesDeprecationOfSignature,
  servicesDeprecationOfSymbol as jsdocServicesDeprecationOfSymbol,
} from "../../sema/check/services/jsdoc.ts";
import {
  servicesShorthandAssignmentValueSymbol as symbolAtLocationServicesShorthandAssignmentValueSymbol,
  servicesSymbolAtLocation as symbolAtLocationServicesSymbolAtLocation,
  servicesSymbolInScope as symbolAtLocationServicesSymbolInScope,
  servicesSymbolOfType as symbolAtLocationServicesSymbolOfType,
} from "../../sema/check/services/symbol-at-location.ts";
import type { Services } from "../../sema/check/services/symbols.ts";
import { servicesTypeAtLocation as typeAtLocationServicesTypeAtLocation } from "../../sema/check/services/type-at-location.ts";
import {
  servicesAliasSymbol as typesServicesAliasSymbol,
  servicesAliasTypeArguments as typesServicesAliasTypeArguments,
  servicesBaseTypes as typesServicesBaseTypes,
  servicesConstituents as typesServicesConstituents,
  servicesFlagsOfConstituents as typesServicesFlagsOfConstituents,
  servicesIndexInfosOfType as typesServicesIndexInfosOfType,
  servicesIntrinsicName as typesServicesIntrinsicName,
  servicesIsRelated as typesServicesIsRelated,
  servicesLiteralValue as typesServicesLiteralValue,
  servicesObjectFlags as typesServicesObjectFlags,
  servicesSignaturesOfType as typesServicesSignaturesOfType,
  servicesStructure as typesServicesStructure,
  servicesTupleInfo as typesServicesTupleInfo,
  servicesTypeArguments as typesServicesTypeArguments,
  servicesTypeFlags as typesServicesTypeFlags,
  servicesTypeOp as typesServicesTypeOp,
  servicesTypeTest as typesServicesTypeTest,
  servicesTypeToString as typesServicesTypeToString,
} from "../../sema/check/services/types.ts";
import {
  type Child,
  CompilerOptions,
  FileInfo,
  type IndexInfoData,
  type LiteralValue,
  type Location,
  type ModifierFlags,
  type NodeFlags,
  type NodeRef,
  type ObjectFlags,
  type Relation,
  SignatureInfo,
  type SignatureKind,
  type Structure,
  StructureKind,
  type SymbolFlags,
  SymbolInfo,
  type SymbolOp,
  type SymbolRef,
  type SymbolTable,
  TYPE_FLAGS_ANY,
  type TupleInfo,
  type TypeFlags,
  type TypeFormatFlags,
  type TypeOp,
  type TypePredicateData,
  type TypeTest,
} from "../../sema/check/services/vocabulary.ts";
import type { Flags } from "../../sema/hir.ts";
import { Kind, NODE_NONE, type Node, type NodeData, NodeDataKind } from "../../sema/node.ts";
import type { FileId } from "../../sema/program.ts";
import { type SigId, TYPE_ID_BOOLEAN, TYPE_ID_ERROR, TYPE_ID_NUMBER, TYPE_ID_STRING, TYPE_ID_VOID, type TypeId } from "../../sema/types.ts";

export abstract class Queries {
  abstract compilerOptions(): Pinned<CompilerOptions>;
  abstract currentDirectory(): Bytes;
  abstract currentFile(): u32;
  abstract fileInfo(a: u32): Pinned<FileInfo>;
  abstract resolveModuleName(a: Bytes): u32 | null;
  abstract ambientModule(a: Bytes): u32 | null;
  abstract wasFlowAnalysisEverDisabled(): boolean;
  abstract node(a: Location): u32;
  abstract nodeKind(a: NodeRef): Kind;
  abstract nodeData(a: NodeRef): NodeData;
  abstract nodeParent(a: NodeRef): u32;
  abstract nodeChild(a: NodeRef, b: Child): u32;
  abstract nodeChildren(a: NodeRef): Lasting<u32[]>;
  abstract nodeSpan(a: NodeRef): [u32, u32];
  abstract nodeText(a: NodeRef): Bytes;
  abstract nodeSourceText(a: NodeRef): Bytes;
  abstract nodeHirFlags(a: NodeRef): u32;
  abstract isTypeOnly(a: NodeRef, b: boolean): boolean;
  abstract nodeModifierFlags(a: NodeRef): u32;
  abstract nodeFlags(a: NodeRef): u32;
  abstract deprecationOfNode(a: NodeRef): Bytes | null;
  abstract typeAtLocation(a: NodeRef): u32;
  abstract symbolAtLocation(a: NodeRef): u32 | null;
  abstract accessedPropertyName(a: NodeRef): Bytes | null;
  abstract typeFromTypeNode(a: NodeRef): u32;
  abstract contextualType(a: NodeRef): u32 | null;
  abstract apparentTypeOfContextualType(a: NodeRef): u32 | null;
  abstract contextualTypeForArgumentAtIndex(a: NodeRef, b: u32): u32 | null;
  abstract resolvedSignature(a: NodeRef): u32 | null;
  abstract signatureFromDeclaration(a: NodeRef): u32 | null;
  abstract shorthandAssignmentValueSymbol(a: NodeRef): u32 | null;
  abstract symbolInScope(a: NodeRef, b: u32, c: Bytes): u32 | null;
  abstract contextFreeTypeOfFreshlyResolvedCall(a: NodeRef): u32;
  abstract typeFlags(a: u32): u32;
  abstract flagsOfConstituents(a: u32): u32;
  abstract objectFlags(a: u32): u32;
  abstract constituents(a: u32): Lasting<u32[]>;
  abstract typeArguments(a: u32): Lasting<u32[]>;
  abstract symbolOfType(a: u32): u32 | null;
  abstract aliasSymbol(a: u32): u32 | null;
  abstract aliasTypeArguments(a: u32): Lasting<u32[]>;
  abstract literalValue(a: u32): LiteralValue | null;
  abstract intrinsicName(a: u32): string | null;
  abstract tupleInfo(a: u32): TupleInfo | null;
  abstract structure(a: u32): Structure;
  abstract typeOp(a: TypeOp, b: u32): u32 | null;
  abstract typeTest(a: TypeTest, b: u32): boolean;
  abstract isRelated(a: Relation, b: u32, c: u32): boolean;
  abstract baseTypes(a: u32): Lasting<u32[]>;
  abstract propertiesOfType(a: u32): Lasting<u32[]>;
  abstract propertyOfType(a: u32, b: Bytes): u32 | null;
  abstract typeOfPropertyOfType(a: u32, b: Bytes): u32 | null;
  abstract indexInfosOfType(a: u32): Lasting<IndexInfoData[]>;
  abstract signaturesOfType(a: u32, b: SignatureKind): Lasting<u32[]>;
  abstract typeToString(a: u32, b: NodeRef | null, c: u32): Pinned<Buf>;
  abstract symbolInfo(a: u32): SymbolInfo;
  abstract declarations(a: u32): Lasting<NodeRef[]>;
  abstract valueDeclaration(a: u32): NodeRef | null;
  abstract typeOfSymbol(a: u32): u32;
  abstract declaredTypeOfSymbol(a: u32): u32;
  abstract typeOfSymbolAtLocation(a: u32, b: NodeRef): u32;
  abstract symbolOp(a: SymbolOp, b: u32): u32 | null;
  abstract symbolTable(a: SymbolTable, b: u32): Lasting<u32[]>;
  abstract isUnknownSymbol(a: u32): boolean;
  abstract deprecationOfSymbol(a: u32): Bytes | null;
  abstract signatureInfo(a: u32): SignatureInfo;
  abstract returnTypeOfSignature(a: u32): u32;
  abstract typePredicateOfSignature(a: u32): TypePredicateData | null;
  abstract deprecationOfSignature(a: u32): Bytes | null;
}

class ServicesAsQueries extends Queries {
  constructor(readonly it: Pinned<Services>) {
    super();
  }

  compilerOptions(): Pinned<CompilerOptions> {
    return servicesCompilerOptions(this.it);
  }

  currentDirectory(): Bytes {
    return servicesCurrentDirectory(this.it);
  }

  currentFile(): u32 {
    return servicesCurrentFile(this.it);
  }

  fileInfo(a: u32): Pinned<FileInfo> {
    return servicesFileInfo(this.it, a);
  }

  resolveModuleName(a: Bytes): u32 | null {
    return servicesResolveModuleName(this.it, a);
  }

  ambientModule(a: Bytes): u32 | null {
    return servicesAmbientModule(this.it, a);
  }

  wasFlowAnalysisEverDisabled(): boolean {
    return servicesWasFlowAnalysisEverDisabled(this.it);
  }

  node(a: Location): u32 {
    return servicesNode(this.it, a);
  }

  nodeKind(a: NodeRef): Kind {
    return servicesNodeKind(this.it, a);
  }

  nodeData(a: NodeRef): NodeData {
    return servicesNodeData(this.it, a);
  }

  nodeParent(a: NodeRef): u32 {
    return servicesNodeParent(this.it, a);
  }

  nodeChild(a: NodeRef, b: Child): u32 {
    return servicesNodeChild(this.it, a, b);
  }

  nodeChildren(a: NodeRef): Lasting<u32[]> {
    return servicesNodeChildren(this.it, a);
  }

  nodeSpan(a: NodeRef): [u32, u32] {
    return servicesNodeSpan(this.it, a);
  }

  nodeText(a: NodeRef): Bytes {
    return servicesNodeText(this.it, a);
  }

  nodeSourceText(a: NodeRef): Bytes {
    return servicesNodeSourceText(this.it, a);
  }

  nodeHirFlags(a: NodeRef): u32 {
    return servicesNodeHirFlags(this.it, a);
  }

  isTypeOnly(a: NodeRef, b: boolean): boolean {
    return servicesIsTypeOnly(this.it, a, b);
  }

  nodeModifierFlags(a: NodeRef): u32 {
    return servicesNodeModifierFlags(this.it, a);
  }

  nodeFlags(a: NodeRef): u32 {
    return servicesNodeFlags(this.it, a);
  }

  deprecationOfNode(a: NodeRef): Bytes | null {
    return servicesDeprecationOfNode(this.it, a);
  }

  typeAtLocation(a: NodeRef): u32 {
    return servicesTypeAtLocation(this.it, a);
  }

  symbolAtLocation(a: NodeRef): u32 | null {
    return servicesSymbolAtLocation(this.it, a);
  }

  accessedPropertyName(a: NodeRef): Bytes | null {
    return servicesAccessedPropertyName(this.it, a);
  }

  typeFromTypeNode(a: NodeRef): u32 {
    return servicesTypeFromTypeNode(this.it, a);
  }

  contextualType(a: NodeRef): u32 | null {
    return servicesContextualType(this.it, a);
  }

  apparentTypeOfContextualType(a: NodeRef): u32 | null {
    return servicesApparentTypeOfContextualType(this.it, a);
  }

  contextualTypeForArgumentAtIndex(a: NodeRef, b: u32): u32 | null {
    return servicesContextualTypeForArgumentAtIndex(this.it, a, b);
  }

  resolvedSignature(a: NodeRef): u32 | null {
    return servicesResolvedSignature(this.it, a);
  }

  signatureFromDeclaration(a: NodeRef): u32 | null {
    return servicesSignatureFromDeclaration(this.it, a);
  }

  shorthandAssignmentValueSymbol(a: NodeRef): u32 | null {
    return servicesShorthandAssignmentValueSymbol(this.it, a);
  }

  symbolInScope(a: NodeRef, b: u32, c: Bytes): u32 | null {
    return servicesSymbolInScope(this.it, a, b, c);
  }

  contextFreeTypeOfFreshlyResolvedCall(a: NodeRef): u32 {
    return servicesContextFreeTypeOfFreshlyResolvedCall(this.it, a);
  }

  typeFlags(a: u32): u32 {
    return servicesTypeFlags(this.it, a);
  }

  flagsOfConstituents(a: u32): u32 {
    return servicesFlagsOfConstituents(this.it, a);
  }

  objectFlags(a: u32): u32 {
    return servicesObjectFlags(this.it, a);
  }

  constituents(a: u32): Lasting<u32[]> {
    return servicesConstituents(this.it, a);
  }

  typeArguments(a: u32): Lasting<u32[]> {
    return servicesTypeArguments(this.it, a);
  }

  symbolOfType(a: u32): u32 | null {
    return servicesSymbolOfType(this.it, a);
  }

  aliasSymbol(a: u32): u32 | null {
    return servicesAliasSymbol(this.it, a);
  }

  aliasTypeArguments(a: u32): Lasting<u32[]> {
    return servicesAliasTypeArguments(this.it, a);
  }

  literalValue(a: u32): LiteralValue | null {
    return servicesLiteralValue(this.it, a);
  }

  intrinsicName(a: u32): string | null {
    return servicesIntrinsicName(this.it, a);
  }

  tupleInfo(a: u32): TupleInfo | null {
    return servicesTupleInfo(this.it, a);
  }

  structure(a: u32): Structure {
    return servicesStructure(this.it, a);
  }

  typeOp(a: TypeOp, b: u32): u32 | null {
    return servicesTypeOp(this.it, a, b);
  }

  typeTest(a: TypeTest, b: u32): boolean {
    return servicesTypeTest(this.it, a, b);
  }

  isRelated(a: Relation, b: u32, c: u32): boolean {
    return servicesIsRelated(this.it, a, b, c);
  }

  baseTypes(a: u32): Lasting<u32[]> {
    return servicesBaseTypes(this.it, a);
  }

  propertiesOfType(a: u32): Lasting<u32[]> {
    return servicesPropertiesOfType(this.it, a);
  }

  propertyOfType(a: u32, b: Bytes): u32 | null {
    return servicesPropertyOfType(this.it, a, b);
  }

  typeOfPropertyOfType(a: u32, b: Bytes): u32 | null {
    return servicesTypeOfPropertyOfType(this.it, a, b);
  }

  indexInfosOfType(a: u32): Lasting<IndexInfoData[]> {
    return servicesIndexInfosOfType(this.it, a);
  }

  signaturesOfType(a: u32, b: SignatureKind): Lasting<u32[]> {
    return servicesSignaturesOfType(this.it, a, b);
  }

  typeToString(a: u32, b: NodeRef | null, c: u32): Pinned<Buf> {
    return servicesTypeToString(this.it, a, b, c);
  }

  symbolInfo(a: u32): SymbolInfo {
    return servicesSymbolInfo(this.it, a);
  }

  declarations(a: u32): Lasting<NodeRef[]> {
    return servicesDeclarations(this.it, a);
  }

  valueDeclaration(a: u32): NodeRef | null {
    return servicesValueDeclaration(this.it, a);
  }

  typeOfSymbol(a: u32): u32 {
    return servicesTypeOfSymbol(this.it, a);
  }

  declaredTypeOfSymbol(a: u32): u32 {
    return servicesDeclaredTypeOfSymbol(this.it, a);
  }

  typeOfSymbolAtLocation(a: u32, b: NodeRef): u32 {
    return servicesTypeOfSymbolAtLocation(this.it, a, b);
  }

  symbolOp(a: SymbolOp, b: u32): u32 | null {
    return servicesSymbolOp(this.it, a, b);
  }

  symbolTable(a: SymbolTable, b: u32): Lasting<u32[]> {
    return servicesSymbolTable(this.it, a, b);
  }

  isUnknownSymbol(a: u32): boolean {
    return servicesIsUnknownSymbol(this.it, a);
  }

  deprecationOfSymbol(a: u32): Bytes | null {
    return servicesDeprecationOfSymbol(this.it, a);
  }

  signatureInfo(a: u32): SignatureInfo {
    return servicesSignatureInfo(this.it, a);
  }

  returnTypeOfSignature(a: u32): u32 {
    return servicesReturnTypeOfSignature(this.it, a);
  }

  typePredicateOfSignature(a: u32): TypePredicateData | null {
    return servicesTypePredicateOfSignature(this.it, a);
  }

  deprecationOfSignature(a: u32): Bytes | null {
    return servicesDeprecationOfSignature(this.it, a);
  }
}

function compilerOptionsAbsent(): Pinned<CompilerOptions> {
  return CompilerOptions.default();
}

function fileIdAbsent(): FileId {
  return 0xffffffff;
}

function fileInfoAbsent(): Pinned<FileInfo> {
  return new FileInfo(
    /* fileName */ NOTHING,
    /* isDefaultLibrary */ false,
    /* isFromExternalLibrary */ false,
    /* isDeclarationFile */ false,
    /* isJavascript */ false,
    /* packageName */ null,
  );
}

function flagsAbsent(): Flags {
  return 0;
}

function nodeDataAbsent(): NodeData {
  return { kind: NodeDataKind.None };
}

function kindAbsent(): Kind {
  return Kind.Unknown;
}

function nodeAbsent(): Node {
  return NODE_NONE;
}

function signatureInfoAbsent(): SignatureInfo {
  return new SignatureInfo(/* parameters */ [], /* typeParameters */ [], /* thisParameter */ null, /* declaration */ null);
}

function structureAbsent(): Structure {
  return { kind: StructureKind.Other };
}

function typeFlagsAbsent(): TypeFlags {
  return TYPE_FLAGS_ANY;
}

function typeIdAbsent(): TypeId {
  return TYPE_ID_ERROR;
}

function u32AndU32Absent(): [u32, u32] {
  return [0, 0];
}

function vecAbsent(): Buf {
  return new Buf();
}

function symbolInfoAbsent(): SymbolInfo {
  return new SymbolInfo(NOTHING, 0, 0);
}

function optionAbsent<T>(): T | null {
  return null;
}

function fnsAbsent_IndexInfoData<T>(): Lasting<T[]> {
  return [];
}

function absent_U8(): Bytes {
  return OF_TEXT_TABLE;
}

/**
 * `checker.getAccessedPropertyName(node)`: a property access's name as written, or for an element access whatever
 * `tryGetElementAccessExpressionName` finds for its key.
 */
export function accessedPropertyName(node: NodeRef): Bytes | null {
  return optionAbsent<Bytes>();
}

export function aliasSymbol(ty: TypeId): SymbolRef | null {
  return optionAbsent<FileId>();
}

export function aliasTypeArguments(ty: TypeId): Lasting<TypeId[]> {
  return fnsAbsent_IndexInfoData<Node>();
}

export function ambientModule(name: Bytes): SymbolRef | null {
  return optionAbsent<FileId>();
}

export function apparentTypeOfContextualType(node: NodeRef): TypeId | null {
  return optionAbsent<FileId>();
}

export function baseTypes(ty: TypeId): Lasting<TypeId[]> {
  return fnsAbsent_IndexInfoData<Node>();
}

export function compilerOptions(): Pinned<CompilerOptions> {
  return compilerOptionsAbsent();
}

export function constituents(ty: TypeId): Lasting<TypeId[]> {
  return fnsAbsent_IndexInfoData<Node>();
}

export function contextFreeTypeOfFreshlyResolvedCall(node: NodeRef): TypeId {
  return typeIdAbsent();
}

export function contextualTypeForArgumentAtIndex(call: NodeRef, index: u32): TypeId | null {
  return optionAbsent<FileId>();
}

export function contextualType(node: NodeRef): TypeId | null {
  return optionAbsent<FileId>();
}

export function currentDirectory(): Bytes {
  return absent_U8();
}

export function currentFile(): FileId {
  return fileIdAbsent();
}

export function declarations(symbol: SymbolRef): Lasting<NodeRef[]> {
  return fnsAbsent_IndexInfoData<NodeRef>();
}

export function declaredTypeOfSymbol(symbol: SymbolRef): TypeId {
  return typeIdAbsent();
}

export function deprecationOfNode(node: NodeRef): Bytes | null {
  return optionAbsent<Bytes>();
}

export function deprecationOfSignature(signature: SigId): Bytes | null {
  return optionAbsent<Bytes>();
}

export function deprecationOfSymbol(symbol: SymbolRef): Bytes | null {
  return optionAbsent<Bytes>();
}

export function fileInfo(file: FileId): Pinned<FileInfo> {
  return fileInfoAbsent();
}

export function flagsOfConstituents(ty: TypeId): TypeFlags {
  return typeFlagsAbsent();
}

export function indexInfosOfType(ty: TypeId): Lasting<IndexInfoData[]> {
  return fnsAbsent_IndexInfoData<IndexInfoData>();
}

export function intrinsicName(ty: TypeId): string | null {
  return optionAbsent<string>();
}

export function isRelated(relation: Relation, source: TypeId, target: TypeId): boolean {
  return false;
}

export function isTypeOnly(node: NodeRef, withParents: boolean): boolean {
  return false;
}

export function isUnknownSymbol(symbol: SymbolRef): boolean {
  return false;
}

export function literalValue(ty: TypeId): LiteralValue | null {
  return optionAbsent<LiteralValue>();
}

export function nodeChild(node: NodeRef, child: Child): Node {
  return nodeAbsent();
}

export function nodeChildren(node: NodeRef): Lasting<Node[]> {
  return fnsAbsent_IndexInfoData<Node>();
}

export function nodeData(node: NodeRef): NodeData {
  return nodeDataAbsent();
}

export function nodeFlags(node: NodeRef): NodeFlags {
  return flagsAbsent();
}

export function nodeHirFlags(node: NodeRef): Flags {
  return flagsAbsent();
}

export function nodeKind(node: NodeRef): Kind {
  return kindAbsent();
}

export function nodeModifierFlags(node: NodeRef): ModifierFlags {
  return flagsAbsent();
}

export function nodeParent(node: NodeRef): Node {
  return nodeAbsent();
}

export function nodeSourceText(node: NodeRef): Bytes {
  return absent_U8();
}

export function nodeSpan(node: NodeRef): [u32, u32] {
  return u32AndU32Absent();
}

export function nodeText(node: NodeRef): Bytes {
  return absent_U8();
}

export function node(location: Location): Node {
  return nodeAbsent();
}

export function objectFlags(ty: TypeId): ObjectFlags {
  return flagsAbsent();
}

export function propertiesOfType(ty: TypeId): Lasting<SymbolRef[]> {
  return fnsAbsent_IndexInfoData<Node>();
}

export function propertyOfType(ty: TypeId, name: Bytes): SymbolRef | null {
  return optionAbsent<FileId>();
}

/**
 * Returns the file that `specifier` resolves to. `specifier` must appear in an import or export of the current
 * file.
 */
export function resolveModuleName(specifier: Bytes): FileId | null {
  return optionAbsent<FileId>();
}

export function resolvedSignature(call: NodeRef): SigId | null {
  return optionAbsent<FileId>();
}

export function returnTypeOfSignature(signature: SigId): TypeId {
  return typeIdAbsent();
}

export function shorthandAssignmentValueSymbol(node: NodeRef): SymbolRef | null {
  return optionAbsent<FileId>();
}

export function signatureFromDeclaration(node: NodeRef): SigId | null {
  return optionAbsent<FileId>();
}

export function signatureInfo(signature: SigId): SignatureInfo {
  return signatureInfoAbsent();
}

export function signaturesOfType(ty: TypeId, kind: SignatureKind): Lasting<SigId[]> {
  return fnsAbsent_IndexInfoData<Node>();
}

export function structure(ty: TypeId): Structure {
  return structureAbsent();
}

export function symbolAtLocation(node: NodeRef): SymbolRef | null {
  return optionAbsent<FileId>();
}

export function symbolInScope(node: NodeRef, meaning: SymbolFlags, name: Bytes): SymbolRef | null {
  return optionAbsent<FileId>();
}

export function symbolInfo(symbol: SymbolRef): SymbolInfo {
  return symbolInfoAbsent();
}

export function symbolOfType(ty: TypeId): SymbolRef | null {
  return optionAbsent<FileId>();
}

export function symbolOp(op: SymbolOp, symbol: SymbolRef): SymbolRef | null {
  return optionAbsent<FileId>();
}

export function symbolTable(table: SymbolTable, symbol: SymbolRef): Lasting<SymbolRef[]> {
  return fnsAbsent_IndexInfoData<Node>();
}

export function tupleInfo(ty: TypeId): TupleInfo | null {
  return optionAbsent<TupleInfo>();
}

export function typeArguments(ty: TypeId): Lasting<TypeId[]> {
  return fnsAbsent_IndexInfoData<Node>();
}

export function typeAtLocation(node: NodeRef): TypeId {
  return typeIdAbsent();
}

export function typeFlags(ty: TypeId): TypeFlags {
  return typeFlagsAbsent();
}

export function typeFromTypeNode(node: NodeRef): TypeId {
  return typeIdAbsent();
}

export function typeOfPropertyOfType(ty: TypeId, name: Bytes): TypeId | null {
  return optionAbsent<FileId>();
}

export function typeOfSymbolAtLocation(symbol: SymbolRef, node: NodeRef): TypeId {
  return typeIdAbsent();
}

export function typeOfSymbol(symbol: SymbolRef): TypeId {
  return typeIdAbsent();
}

export function typeOp(op: TypeOp, ty: TypeId): TypeId | null {
  return optionAbsent<FileId>();
}

export function typePredicateOfSignature(signature: SigId): TypePredicateData | null {
  return optionAbsent<TypePredicateData>();
}

export function typeTest(test: TypeTest, ty: TypeId): boolean {
  return false;
}

export function typeToString(ty: TypeId, enclosing: NodeRef | null, flags: TypeFormatFlags): Buf {
  return vecAbsent();
}

export function valueDeclaration(symbol: SymbolRef): NodeRef | null {
  return optionAbsent<NodeRef>();
}

/**
 * True if references in the file have the error type because a function or module body is too large for control
 * flow analysis (2563).
 */
export function wasFlowAnalysisEverDisabled(): boolean {
  return false;
}

function servicesAccessedPropertyName(self: Pinned<Services>, node: NodeRef): Bytes | null {
  return servicesServicesAccessedPropertyName(self, node);
}

function servicesAliasSymbol(self: Pinned<Services>, ty: TypeId): SymbolRef | null {
  return typesServicesAliasSymbol(self, ty);
}

function servicesAliasTypeArguments(self: Pinned<Services>, ty: TypeId): Lasting<TypeId[]> {
  return typesServicesAliasTypeArguments(self, ty);
}

function servicesAmbientModule(self: Pinned<Services>, name: Bytes): SymbolRef | null {
  return servicesServicesAmbientModule(self, name);
}

function servicesApparentTypeOfContextualType(self: Pinned<Services>, node: NodeRef): TypeId | null {
  return servicesServicesApparentTypeOfContextualType(self, node);
}

function servicesBaseTypes(self: Pinned<Services>, ty: TypeId): Lasting<TypeId[]> {
  return typesServicesBaseTypes(self, ty);
}

function servicesCompilerOptions(self: Pinned<Services>): Pinned<CompilerOptions> {
  return servicesServicesCompilerOptions(self);
}

function servicesConstituents(self: Pinned<Services>, ty: TypeId): Lasting<TypeId[]> {
  return typesServicesConstituents(self, ty);
}

function servicesContextFreeTypeOfFreshlyResolvedCall(self: Pinned<Services>, node: NodeRef): TypeId {
  return servicesServicesContextFreeTypeOfFreshlyResolvedCall(self, node);
}

function servicesContextualType(self: Pinned<Services>, node: NodeRef): TypeId | null {
  return servicesServicesContextualType(self, node);
}

function servicesContextualTypeForArgumentAtIndex(self: Pinned<Services>, call: NodeRef, index: u32): TypeId | null {
  return servicesServicesContextualTypeForArgumentAtIndex(self, call, index);
}

function servicesCurrentDirectory(self: Pinned<Services>): Bytes {
  return servicesServicesCurrentDirectory(self);
}

function servicesCurrentFile(self: Pinned<Services>): FileId {
  return self.file;
}

function servicesDeclarations(self: Pinned<Services>, symbol: SymbolRef): Lasting<NodeRef[]> {
  return self.declarations(symbol);
}

function servicesDeclaredTypeOfSymbol(self: Pinned<Services>, symbol: SymbolRef): TypeId {
  return self.declaredTypeOfSymbol(symbol);
}

function servicesDeprecationOfNode(self: Pinned<Services>, node: NodeRef): Bytes | null {
  return jsdocServicesDeprecationOfNode(self, node);
}

function servicesDeprecationOfSignature(self: Pinned<Services>, signature: SigId): Bytes | null {
  return jsdocServicesDeprecationOfSignature(self, signature);
}

function servicesDeprecationOfSymbol(self: Pinned<Services>, symbol: SymbolRef): Bytes | null {
  return jsdocServicesDeprecationOfSymbol(self, symbol);
}

function servicesFileInfo(self: Pinned<Services>, file: FileId): Pinned<FileInfo> {
  return servicesServicesFileInfo(self, file);
}

function servicesFlagsOfConstituents(self: Pinned<Services>, ty: TypeId): TypeFlags {
  return typesServicesFlagsOfConstituents(self, ty);
}

function servicesIndexInfosOfType(self: Pinned<Services>, ty: TypeId): Lasting<IndexInfoData[]> {
  return typesServicesIndexInfosOfType(self, ty);
}

function servicesIntrinsicName(self: Pinned<Services>, ty: TypeId): string | null {
  return typesServicesIntrinsicName(self, ty);
}

function servicesIsRelated(self: Pinned<Services>, relation: Relation, source: TypeId, target: TypeId): boolean {
  return typesServicesIsRelated(self, relation, source, target);
}

function servicesIsTypeOnly(self: Pinned<Services>, node: NodeRef, withParents: boolean): boolean {
  return servicesServicesIsTypeOnly(self, node, withParents);
}

function servicesIsUnknownSymbol(self: Pinned<Services>, symbol: SymbolRef): boolean {
  return self.isUnknownSymbol(symbol);
}

function servicesLiteralValue(self: Pinned<Services>, ty: TypeId): LiteralValue | null {
  return typesServicesLiteralValue(self, ty);
}

function servicesNode(self: Pinned<Services>, location: Location): Node {
  return servicesServicesNode(self, location);
}

function servicesNodeChild(self: Pinned<Services>, node: NodeRef, child: Child): Node {
  return servicesServicesNodeChild(self, node, child);
}

function servicesNodeChildren(self: Pinned<Services>, node: NodeRef): Lasting<Node[]> {
  return servicesServicesNodeChildren(self, node);
}

function servicesNodeData(self: Pinned<Services>, node: NodeRef): NodeData {
  return servicesServicesNodeData(self, node);
}

function servicesNodeFlags(self: Pinned<Services>, node: NodeRef): NodeFlags {
  return servicesServicesNodeFlags(self, node);
}

function servicesNodeHirFlags(self: Pinned<Services>, node: NodeRef): Flags {
  return servicesServicesNodeHirFlags(self, node);
}

function servicesNodeKind(self: Pinned<Services>, node: NodeRef): Kind {
  return servicesServicesNodeKind(self, node);
}

function servicesNodeModifierFlags(self: Pinned<Services>, node: NodeRef): ModifierFlags {
  return servicesServicesNodeModifierFlags(self, node);
}

function servicesNodeParent(self: Pinned<Services>, node: NodeRef): Node {
  return servicesServicesNodeParent(self, node);
}

function servicesNodeSourceText(self: Pinned<Services>, node: NodeRef): Bytes {
  return servicesServicesNodeSourceText(self, node);
}

function servicesNodeSpan(self: Pinned<Services>, node: NodeRef): [u32, u32] {
  return servicesServicesNodeSpan(self, node);
}

function servicesNodeText(self: Pinned<Services>, node: NodeRef): Bytes {
  return servicesServicesNodeText(self, node);
}

function servicesObjectFlags(self: Pinned<Services>, ty: TypeId): ObjectFlags {
  return typesServicesObjectFlags(self, ty);
}

function servicesPropertiesOfType(self: Pinned<Services>, ty: TypeId): Lasting<SymbolRef[]> {
  return self.propertiesOfType(ty);
}

function servicesPropertyOfType(self: Pinned<Services>, ty: TypeId, name: Bytes): SymbolRef | null {
  return self.propertyOfType(ty, name);
}

function servicesResolveModuleName(self: Pinned<Services>, specifier: Bytes): FileId | null {
  return servicesServicesResolveModuleName(self, specifier);
}

function servicesResolvedSignature(self: Pinned<Services>, call: NodeRef): SigId | null {
  return servicesServicesResolvedSignature(self, call);
}

function servicesReturnTypeOfSignature(self: Pinned<Services>, signature: SigId): TypeId {
  return self.returnTypeOfSignature(signature);
}

function servicesShorthandAssignmentValueSymbol(self: Pinned<Services>, node: NodeRef): SymbolRef | null {
  return symbolAtLocationServicesShorthandAssignmentValueSymbol(self, node);
}

function servicesSignatureFromDeclaration(self: Pinned<Services>, node: NodeRef): SigId | null {
  return servicesServicesSignatureFromDeclaration(self, node);
}

function servicesSignatureInfo(self: Pinned<Services>, signature: SigId): SignatureInfo {
  return self.signatureInfo(signature);
}

function servicesSignaturesOfType(self: Pinned<Services>, ty: TypeId, kind: SignatureKind): Lasting<SigId[]> {
  return typesServicesSignaturesOfType(self, ty, kind);
}

function servicesStructure(self: Pinned<Services>, ty: TypeId): Structure {
  return typesServicesStructure(self, ty);
}

function servicesSymbolAtLocation(self: Pinned<Services>, node: NodeRef): SymbolRef | null {
  return symbolAtLocationServicesSymbolAtLocation(self, node);
}

function servicesSymbolInScope(self: Pinned<Services>, node: NodeRef, meaning: SymbolFlags, name: Bytes): SymbolRef | null {
  return symbolAtLocationServicesSymbolInScope(self, node, meaning, name);
}

function servicesSymbolInfo(self: Pinned<Services>, symbol: SymbolRef): SymbolInfo {
  return self.symbolInfo(symbol);
}

function servicesSymbolOfType(self: Pinned<Services>, ty: TypeId): SymbolRef | null {
  return symbolAtLocationServicesSymbolOfType(self, ty);
}

function servicesSymbolOp(self: Pinned<Services>, op: SymbolOp, symbol: SymbolRef): SymbolRef | null {
  return self.symbolOp(op, symbol);
}

function servicesSymbolTable(self: Pinned<Services>, table: SymbolTable, symbol: SymbolRef): Lasting<SymbolRef[]> {
  return self.symbolTable(table, symbol);
}

function servicesTupleInfo(self: Pinned<Services>, ty: TypeId): TupleInfo | null {
  return typesServicesTupleInfo(self, ty);
}

function servicesTypeArguments(self: Pinned<Services>, ty: TypeId): Lasting<TypeId[]> {
  "use inline";
  return typesServicesTypeArguments(self, ty);
}

function servicesTypeAtLocation(self: Pinned<Services>, node: NodeRef): TypeId {
  return typeAtLocationServicesTypeAtLocation(self, node);
}

function servicesTypeFlags(self: Pinned<Services>, ty: TypeId): TypeFlags {
  return typesServicesTypeFlags(self, ty);
}

function servicesTypeFromTypeNode(self: Pinned<Services>, node: NodeRef): TypeId {
  return servicesServicesTypeFromTypeNode(self, node);
}

function servicesTypeOfPropertyOfType(self: Pinned<Services>, ty: TypeId, name: Bytes): TypeId | null {
  return self.typeOfPropertyOfType(ty, name);
}

function servicesTypeOfSymbol(self: Pinned<Services>, symbol: SymbolRef): TypeId {
  return self.typeOfSymbol(symbol);
}

function servicesTypeOfSymbolAtLocation(self: Pinned<Services>, symbol: SymbolRef, node: NodeRef): TypeId {
  return self.typeOfSymbolAtLocation(symbol, node);
}

function servicesTypeOp(self: Pinned<Services>, op: TypeOp, ty: TypeId): TypeId | null {
  return typesServicesTypeOp(self, op, ty);
}

function servicesTypePredicateOfSignature(self: Pinned<Services>, signature: SigId): TypePredicateData | null {
  return self.typePredicateOfSignature(signature);
}

function servicesTypeTest(self: Pinned<Services>, test: TypeTest, ty: TypeId): boolean {
  return typesServicesTypeTest(self, test, ty);
}

function servicesTypeToString(self: Pinned<Services>, ty: TypeId, enclosing: NodeRef | null, flags: TypeFormatFlags): Buf {
  return typesServicesTypeToString(self, ty, enclosing, flags);
}

function servicesValueDeclaration(self: Pinned<Services>, symbol: SymbolRef): NodeRef | null {
  return self.valueDeclaration(symbol);
}

function servicesWasFlowAnalysisEverDisabled(self: Pinned<Services>): boolean {
  "use inline";
  return servicesServicesWasFlowAnalysisEverDisabled(self);
}

/** The type checker, right after it has checked the file. Passed to `File.new`. */
export class Checker implements Value {
  constructor(
    public queries: Queries,
    public options: Pinned<CompilerOptions>,
    readonly file: FileId,
  ) {}

  static new(queries: Queries): Checker {
    "use inline";
    const options = queries.compilerOptions();
    const file = queries.currentFile();
    return new Checker(queries, options, file);
  }
}

/** Returns the type checker if the file is part of a checked program. */
export function types(self: File): File | null {
  return self.types !== null ? self : null;
}

/**
 * True if a function or module body in the file is too large for control flow analysis (2563), as far as checking
 * the file and the rules' queries have run into it. So call it after the rules have run. From that point every
 * reference that would be narrowed has the error type, so type-aware rules' results for the file can be wrong or
 * incomplete.
 */
export function isTooLargeForFlowAnalysis(self: File): boolean {
  "use inline";
  return query<boolean>(self, it => it.wasFlowAnalysisEverDisabled());
}

/** The file's id in the program. */
export function idInProgram(self: File): FileId {
  "use inline";
  const types = self.types;
  return types !== null ? types.file : 0xffffffff;
}

/** `checker.getBooleanType()` */
export function typesGetBooleanType(self: File): Type {
  return Type.new(self, TYPE_ID_BOOLEAN);
}

/** `errorType` */
export function typesGetErrorType(self: File): Type {
  return Type.new(self, TYPE_ID_ERROR);
}

/** `checker.getNumberType()` */
export function typesGetNumberType(self: File): Type {
  return Type.new(self, TYPE_ID_NUMBER);
}

/** `checker.getStringType()` */
export function typesGetStringType(self: File): Type {
  return Type.new(self, TYPE_ID_STRING);
}

/** `checker.getVoidType()` */
export function typesGetVoidType(self: File): Type {
  return Type.new(self, TYPE_ID_VOID);
}

/** `program.getCompilerOptions()` */
export function typesCompilerOptions(self: File): Pinned<CompilerOptions> {
  "use inline";
  const types = self.types;
  return types !== null ? types.options : CompilerOptions.default();
}

/** `program.getCurrentDirectory()` */
export function typesGetCurrentDirectory(self: File): Bytes {
  "use inline";
  return query<Bytes>(self, q => q.currentDirectory());
}

/**
 * `ts.resolveModuleName(specifier, fileName, options, ts.sys).resolvedModule`, for a specifier that appears in an
 * import or export of the file.
 */
export function typesResolveModuleName(self: File, specifier: Bytes): SourceFile | null {
  "use inline";
  const id: FileId | null = query(self, q => q.resolveModuleName(specifier));
  if (id === null) return null;
  return SourceFile.new(self, id);
}

/**
 * `checker.getAmbientModules().find(it => it.name === '"name"')`: what `declare module "name"` declares. Pass
 * `name` without the quotes.
 */
export function typesGetAmbientModule(self: File, name: Bytes): TsSymbol | null {
  "use inline";
  const id: SymbolRef | null = query(self, q => q.ambientModule(name));
  if (id === null) return null;
  return TsSymbol.new(self, id);
}

/** `services.esTreeNodeToTSNodeMap.get(node)` */
export function typesTsNode(self: File, node: Ident): TsNode {
  return node.locate(self);
}

/** `checker.getTypeAtLocation(node)` */
export function typesGetTypeAtLocation(self: File, node: Ident): Type {
  return locateForType(node, self).getTypeAtLocation();
}

/**
 * `checker.getAccessedPropertyName(node)` for a property or element access: the written name, or the name given by
 * a key that's a literal, a constant or an enum member. tsgolint uses this where typescript-eslint evaluates the
 * key.
 */
export function typesGetAccessedPropertyName(self: File, node: Expr): Bytes | null {
  const node2 = node.locate(self).raw;
  return query<Bytes | null>(self, q => q.accessedPropertyName(node2));
}

/**
 * `checker.getSymbolsInScope(node, meaning).find(it => it.name === name)`, without building the list. It isn't
 * `checker.resolveName(..)`: an alias counts as an alias, not as its target.
 */
export function typesGetSymbolInScope(self: File, node: TsNode, meaning: SymbolFlags, name: Bytes): TsSymbol | null {
  const node2 = node.locate(self).raw;
  const symbol2: SymbolRef | null = query(self, q => q.symbolInScope(node2, meaning, name));
  if (symbol2 === null) return null;
  return TsSymbol.new(self, symbol2);
}

/**
 * Calls `then` with the `File` for `file`, a file of a checked program, with `File.modules`, `File.formatter`
 * and `File.inferredGlobals` set. `path` is `File.path`, the path the file is linted under. If it's `null`, the
 * program's name for the file is used, which is in the checker's format (`/C:/a.ts`) and spelled the way the program
 * found it.
 */
export function withFileAndModules(
  checker: FlowChecker,
  file: FileId,
  path: Bytes | null,
  language: Pinned<LanguageOptions>,
  readLibrary: ((a: Bytes, b: (a: Bytes) => void) => void) | null,
  modules: Modules | null,
  formatter: Formats | null,
  inferred: InferredGlobals | null,
  then: (a: File) => [Pinned<LintResult>, Pinned<Buf> | null],
): [Pinned<LintResult>, Pinned<Buf> | null] | null {
  const module = checker.p.files.module(file);
  const hir = checkerHir(checker, file);
  const bound = checkerBound(checker, file);
  if (module.isLib || hir.ranOutOfStack || bound.ranOutOfStack) return null;
  const path2 = path ?? module.path.pretty;
  const atoms: InternForAll = new AtomInternerAsIntern(checker.p.files.atoms);
  return withServices<[Pinned<LintResult>, Pinned<Buf> | null]>(checker, file, readLibrary, services => {
    const types = pinned(Checker.new(new ServicesAsQueries(services)));
    const file2 = new_InArenaInArena(path2, hir, bound, atoms, language, types);
    if (modules !== null) setModules(file2, modules);
    if (formatter !== null) setFormatter(file2, formatter, null);
    if (inferred !== null) setInferredGlobals(file2, inferred);
    holdScraps();
    try {
      return then(file2);
    } finally {
      releaseScraps();
    }
  });
}
