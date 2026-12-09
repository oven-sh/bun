"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { serialIn } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import type { File } from "../../lint/runner.ts";
import {
  type Checker,
  Queries,
  accessedPropertyName,
  aliasSymbol,
  aliasTypeArguments,
  ambientModule,
  apparentTypeOfContextualType,
  baseTypes,
  compilerOptions,
  constituents,
  contextFreeTypeOfFreshlyResolvedCall,
  contextualType,
  contextualTypeForArgumentAtIndex,
  currentDirectory,
  currentFile,
  declarations,
  declaredTypeOfSymbol,
  deprecationOfNode,
  deprecationOfSignature,
  deprecationOfSymbol,
  fileInfo,
  flagsOfConstituents,
  indexInfosOfType,
  intrinsicName,
  isRelated,
  isTypeOnly,
  isUnknownSymbol,
  literalValue,
  node,
  nodeChild,
  nodeChildren,
  nodeData,
  nodeFlags,
  nodeHirFlags,
  nodeKind,
  nodeModifierFlags,
  nodeParent,
  nodeSourceText,
  nodeSpan,
  nodeText,
  objectFlags,
  propertiesOfType,
  propertyOfType,
  resolveModuleName,
  resolvedSignature,
  returnTypeOfSignature,
  shorthandAssignmentValueSymbol,
  signatureFromDeclaration,
  signatureInfo,
  signaturesOfType,
  structure,
  symbolAtLocation,
  symbolInScope,
  symbolInfo,
  symbolOfType,
  symbolOp,
  symbolTable,
  tupleInfo,
  typeArguments,
  typeAtLocation,
  typeFlags,
  typeFromTypeNode,
  typeOfPropertyOfType,
  typeOfSymbol,
  typeOfSymbolAtLocation,
  typeOp,
  typePredicateOfSignature,
  typeTest,
  typeToString,
  valueDeclaration,
  wasFlowAnalysisEverDisabled,
} from "../../lint/types/index.ts";
import { LocalKey2 } from "../std/thread/local.ts";
import type {
  Child,
  CompilerOptions,
  FileInfo,
  IndexInfoData,
  LiteralValue,
  Location,
  NodeRef,
  Relation,
  SignatureInfo,
  SignatureKind,
  Structure,
  SymbolInfo,
  SymbolOp,
  SymbolTable,
  TupleInfo,
  TypeOp,
  TypePredicateData,
  TypeTest,
} from "../../sema/check/services/vocabulary.ts";
import type { Kind, NodeData } from "../../sema/node.ts";

let FILE_ASKED_HERE: PerThread<Pinned<LocalKey2<Pinned<Vec<usize>>>> | null> = null;
function ASKED(): Pinned<LocalKey2<Pinned<Vec<usize>>>> {
  return (FILE_ASKED_HERE ??= pinned(new LocalKey2<Pinned<Vec<usize>>>(__RUST_STD_INTERNAL_INIT().moved())));
}

class NoTypesAsQueries extends Queries {
  compilerOptions(): Pinned<CompilerOptions> {
    return compilerOptions();
  }

  currentDirectory(): Bytes {
    return currentDirectory();
  }

  currentFile(): u32 {
    return currentFile();
  }

  fileInfo(a: u32): Pinned<FileInfo> {
    return fileInfo(a);
  }

  resolveModuleName(a: Bytes): u32 | null {
    return resolveModuleName(a);
  }

  ambientModule(a: Bytes): u32 | null {
    return ambientModule(a);
  }

  wasFlowAnalysisEverDisabled(): boolean {
    return wasFlowAnalysisEverDisabled();
  }

  node(a: Location): u32 {
    return node(a);
  }

  nodeKind(a: NodeRef): Kind {
    return nodeKind(a);
  }

  nodeData(a: NodeRef): NodeData {
    return nodeData(a);
  }

  nodeParent(a: NodeRef): u32 {
    return nodeParent(a);
  }

  nodeChild(a: NodeRef, b: Child): u32 {
    return nodeChild(a, b);
  }

  nodeChildren(a: NodeRef): Lasting<u32[]> {
    return nodeChildren(a);
  }

  nodeSpan(a: NodeRef): [u32, u32] {
    return nodeSpan(a);
  }

  nodeText(a: NodeRef): Bytes {
    return nodeText(a);
  }

  nodeSourceText(a: NodeRef): Bytes {
    return nodeSourceText(a);
  }

  nodeHirFlags(a: NodeRef): u32 {
    return nodeHirFlags(a);
  }

  isTypeOnly(a: NodeRef, b: boolean): boolean {
    return isTypeOnly(a, b);
  }

  nodeModifierFlags(a: NodeRef): u32 {
    return nodeModifierFlags(a);
  }

  nodeFlags(a: NodeRef): u32 {
    return nodeFlags(a);
  }

  deprecationOfNode(a: NodeRef): Bytes | null {
    return deprecationOfNode(a);
  }

  typeAtLocation(a: NodeRef): u32 {
    return typeAtLocation(a);
  }

  symbolAtLocation(a: NodeRef): u32 | null {
    return symbolAtLocation(a);
  }

  accessedPropertyName(a: NodeRef): Bytes | null {
    return accessedPropertyName(a);
  }

  typeFromTypeNode(a: NodeRef): u32 {
    return typeFromTypeNode(a);
  }

  contextualType(a: NodeRef): u32 | null {
    return contextualType(a);
  }

  apparentTypeOfContextualType(a: NodeRef): u32 | null {
    return apparentTypeOfContextualType(a);
  }

  contextualTypeForArgumentAtIndex(a: NodeRef, b: u32): u32 | null {
    return contextualTypeForArgumentAtIndex(a, b);
  }

  resolvedSignature(a: NodeRef): u32 | null {
    return resolvedSignature(a);
  }

  signatureFromDeclaration(a: NodeRef): u32 | null {
    return signatureFromDeclaration(a);
  }

  shorthandAssignmentValueSymbol(a: NodeRef): u32 | null {
    return shorthandAssignmentValueSymbol(a);
  }

  symbolInScope(a: NodeRef, b: u32, c: Bytes): u32 | null {
    return symbolInScope(a, b, c);
  }

  contextFreeTypeOfFreshlyResolvedCall(a: NodeRef): u32 {
    return contextFreeTypeOfFreshlyResolvedCall(a);
  }

  typeFlags(a: u32): u32 {
    return typeFlags(a);
  }

  flagsOfConstituents(a: u32): u32 {
    return flagsOfConstituents(a);
  }

  objectFlags(a: u32): u32 {
    return objectFlags(a);
  }

  constituents(a: u32): Lasting<u32[]> {
    return constituents(a);
  }

  typeArguments(a: u32): Lasting<u32[]> {
    return typeArguments(a);
  }

  symbolOfType(a: u32): u32 | null {
    return symbolOfType(a);
  }

  aliasSymbol(a: u32): u32 | null {
    return aliasSymbol(a);
  }

  aliasTypeArguments(a: u32): Lasting<u32[]> {
    return aliasTypeArguments(a);
  }

  literalValue(a: u32): LiteralValue | null {
    return literalValue(a);
  }

  intrinsicName(a: u32): string | null {
    return intrinsicName(a);
  }

  tupleInfo(a: u32): TupleInfo | null {
    return tupleInfo(a);
  }

  structure(a: u32): Structure {
    return structure(a);
  }

  typeOp(a: TypeOp, b: u32): u32 | null {
    return typeOp(a, b);
  }

  typeTest(a: TypeTest, b: u32): boolean {
    return typeTest(a, b);
  }

  isRelated(a: Relation, b: u32, c: u32): boolean {
    return isRelated(a, b, c);
  }

  baseTypes(a: u32): Lasting<u32[]> {
    return baseTypes(a);
  }

  propertiesOfType(a: u32): Lasting<u32[]> {
    return propertiesOfType(a);
  }

  propertyOfType(a: u32, b: Bytes): u32 | null {
    return propertyOfType(a, b);
  }

  typeOfPropertyOfType(a: u32, b: Bytes): u32 | null {
    return typeOfPropertyOfType(a, b);
  }

  indexInfosOfType(a: u32): Lasting<IndexInfoData[]> {
    return indexInfosOfType(a);
  }

  signaturesOfType(a: u32, b: SignatureKind): Lasting<u32[]> {
    return signaturesOfType(a, b);
  }

  typeToString(a: u32, b: NodeRef | null, c: u32): Pinned<Buf> {
    return typeToString(a, b, c);
  }

  symbolInfo(a: u32): SymbolInfo {
    return symbolInfo(a);
  }

  declarations(a: u32): Lasting<NodeRef[]> {
    return declarations(a);
  }

  valueDeclaration(a: u32): NodeRef | null {
    return valueDeclaration(a);
  }

  typeOfSymbol(a: u32): u32 {
    return typeOfSymbol(a);
  }

  declaredTypeOfSymbol(a: u32): u32 {
    return declaredTypeOfSymbol(a);
  }

  typeOfSymbolAtLocation(a: u32, b: NodeRef): u32 {
    return typeOfSymbolAtLocation(a, b);
  }

  symbolOp(a: SymbolOp, b: u32): u32 | null {
    return symbolOp(a, b);
  }

  symbolTable(a: SymbolTable, b: u32): Lasting<u32[]> {
    return symbolTable(a, b);
  }

  isUnknownSymbol(a: u32): boolean {
    return isUnknownSymbol(a);
  }

  deprecationOfSymbol(a: u32): Bytes | null {
    return deprecationOfSymbol(a);
  }

  signatureInfo(a: u32): SignatureInfo {
    return signatureInfo(a);
  }

  returnTypeOfSignature(a: u32): u32 {
    return returnTypeOfSignature(a);
  }

  typePredicateOfSignature(a: u32): TypePredicateData | null {
    return typePredicateOfSignature(a);
  }

  deprecationOfSignature(a: u32): Bytes | null {
    return deprecationOfSignature(a);
  }
}

function __RUST_STD_INTERNAL_INIT(): Pinned<Vec<usize>> {
  return new Vec<usize>();
}

/** Borrows are not counted, and this one may fail. */
export function query<R>(it: File, ask: (a: Queries) => R): R {
  const number = serialIn(it.serial);
  const types = it.types;
  let checker: Pinned<Checker> | null;
  if (types !== null) {
    const localkey = ASKED();
    checker = !localkey.value.all().includes(number) ? types : null;
  } else {
    checker = null;
  }
  if (checker === null) return ask(new NoTypesAsQueries());
  const localkey = ASKED();
  localkey.value.push(number);
  const answer = ask(checker.queries);
  const localkey2 = ASKED();
  const all = localkey2.value;
  if (all.length > 0) all.pop();
  return answer;
}

/** Borrows are not counted, and this one may fail. */
export function query_VecU8Fn(it: File, ask: (a: Queries) => Pinned<Buf>): Buf {
  const number = serialIn(it.serial);
  const types = it.types;
  let checker: Pinned<Checker> | null;
  if (types !== null) {
    const localkey = ASKED();
    checker = !localkey.value.all().includes(number) ? types : null;
  } else {
    checker = null;
  }
  if (checker === null) return ask(new NoTypesAsQueries()).moved();
  const localkey = ASKED();
  localkey.value.push(number);
  const answer = ask(checker.queries);
  const localkey2 = ASKED();
  const all = localkey2.value;
  if (all.length > 0) all.pop();
  return answer.moved();
}
