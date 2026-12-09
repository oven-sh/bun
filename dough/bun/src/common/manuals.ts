"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { Vec } from "../../rust/vec.ts";
import { i64, int, u64 } from "dough";
import {
  UnitBytes,
  addInternal,
  alternativesMemberNameEqPartialEq as alternativesMemberNameEq,
  answersMemberNameEqPartialEq as answersMemberNameEq,
  ascii,
  bindDeclEqPartialEq,
  codeImportKindEq,
  declarationEq,
  enumValueEq,
  exportedItemEq,
  f32Parse,
  followedKeyEq,
  fromBytes,
  fromCalc,
  fromU16,
  globalEq,
  importKindEq,
  incomingEq,
  intoCalc,
  listHolderEq,
  low,
  meaningEq,
  memberAccessValueEq,
  moduleRefEq,
  mulF32,
  namedEq,
  nodeEq,
  nodeShapeEq,
  objectMemberKindEq,
  onceLockStoreIndexDefault,
  onceLockWrittenStoresDefault,
  optionAstNodeNodeEq,
  optionAstNodeNodeHash,
  optionDeclFuncEq,
  optionDeclFuncHash,
  optionNameNameEq,
  optionNameNameHash,
  optionSemanticSymbolEq,
  optionSourceMapStoreGetResultDefault,
  partEq,
  partialCmp,
  passedEq,
  placeEq,
  pluginEq,
  ptrImportExportMapFactsEq,
  ptrInferredFromUseUsageEq,
  ptrInferredFromUseUsageHash,
  ptrResolvedConfigEq,
  ptrResolvedConfigHash,
  ptrTypesPropEq,
  queryEq,
  shapeEq,
  signatureKindEq,
  stepToPartEq,
  storePlaceEq,
  stringFromInit,
  stringFromPooled,
  tryFromAngle,
  tryMap,
  tryOp,
  tryOpTo,
  tryOp_UnitFn,
  trySign,
  typeOpEq,
  typeQuestionEq,
  u16FromU16,
  u16KEYATTRIBUTES,
  u16KEYCHILDREN,
  u16KEYCOMMENT,
  u16KEYDATA,
  u16KEYNAME,
  u16KEYTARGET,
  u16KEYTEXT,
  u16WIDE,
  u8Ascii,
  u8KEYATTRIBUTES,
  u8KEYCHILDREN,
  u8KEYCOMMENT,
  u8KEYDATA,
  u8KEYNAME,
  u8KEYTARGET,
  u8KEYTEXT,
  u8Low,
  u8WIDE,
  whenEq,
} from "../ahead.ts";
import type { ExportedItem } from "../aot/compile/program-reach.ts";
import type { CallScope } from "../aot/load/copied-factories.ts";
import type { Global } from "../aot/load/known-evaluations/values.ts";
import type { ListHolder, NodeShape } from "../aot/load/react-compiler/writer.ts";
import type { Declaration } from "../aot/lower/module/left-out.ts";
import type { SyntheticExportId } from "../aot/modules/bindings.ts";
import type { ModuleRef } from "../aot/modules/plan.ts";
import { fromBuf, fromSlice } from "../bun-core/util.ts";
import { type BuiltinId, builtinIdEq } from "../codegen/aot-builtin-ids.ts";
import { type ImportPhase, importPhaseEq } from "../codegen/aot-schema.ts";
import {
  dynamicBufferAllocSwap,
  dynamicBufferAllocSwap_Task,
  dynamicBufferAllocSwap_U32,
  dynamicBufferFillItemAsSliceLinearFifoBuffer2,
  dynamicBufferQueuedEntryAsSliceLinearFifoBuffer2,
  dynamicBufferQueuedRowsAsSliceLinearFifoBuffer2,
  dynamicBufferTaskAsSliceLinearFifoBuffer2,
  dynamicBufferU32AsSliceLinearFifoBuffer2,
  len,
} from "../collections/index.ts";
import {
  alternativesMemberNameAndOptionClassIdHash,
  arcVecVecU8AndVecVecU8Eq,
  arcVecVecU8AndVecVecU8Hash,
  architectureEq,
  astNodeAndBoolHash,
  astNodeAndNameAndBoolHash,
  astNodeAndU8Hash,
  astNodeAndU8sHash,
  atomAndBoolHash,
  atomAndCodeImportKindHash,
  atomAndFnIdHash,
  atomAndResolutionModeHash,
  atomAndStorePlaceHash,
  atomAndU32AndAtomAndOptionFileIdHash,
  atomAndU32AndFileIdHash,
  atomAndU32Hash,
  atomAndUsizeHash,
  atomAtomsEq,
  atomEq,
  behaviorEq,
  bindScopeIdAndAtomHash,
  boolAndAstNodeHash,
  boolAndU64Hash,
  boolAndU8sHash,
  boolEq,
  bools2Eq,
  boxU8sDefault,
  boxU8sEqPartialEq,
  boxU8sHash,
  builtinIdAndAtomHash,
  callIdAndVecRcU8sHash,
  checkQueryAndOptionFileIdHash,
  classIdAndAtomHash,
  convertNamedAndNameHash,
  cowU8sAndHostLoaderHash,
  declClassAndMemberAccessValueHash,
  declClassAndNameHash,
  discriminantModuleRequestKindEq,
  enclosingAndOptionExprIdAndTypesTypeIdAndU32Hash,
  exportedItemAndFileIdHash,
  exprAndSemanticScopeHash,
  exprAndUsizeHash,
  exprIdAndBoolHash,
  exprIdAndBools2AndUsizeHash,
  exprIdAndExprIdHash,
  exprIdAndOptionSemaNodeNodeHashHash2,
  exprIdAndU32Hash,
  exprIdAndU8sHash,
  fileIdAndAtomHash,
  fileIdAndBindDeclHash,
  fileIdAndBindScopeIdAndU32AndAtomHash,
  fileIdAndCallIdHash,
  fileIdAndClassIdHash,
  fileIdAndErrorsPassedHash,
  fileIdAndExportedItemHash,
  fileIdAndExprIdAndTypesTypeIdHash,
  fileIdAndExprIdHash,
  fileIdAndFileIdHash,
  fileIdAndFileIdsHash,
  fileIdAndFlowIdAndU32AndU64Hash,
  fileIdAndFlowIdHash,
  fileIdAndFnIdHash,
  fileIdAndLeftOutDeclarationHash,
  fileIdAndModuleRefHash,
  fileIdAndOptionFnIdHash,
  fileIdAndPatIdHash,
  fileIdAndPropIdHash,
  fileIdAndSemaNodeHash,
  fileIdAndSmallVecAtomAndPropFlagsAndTypesTypeIds4Hash,
  fileIdAndStmtIdAndU32AndTypesTypeIdHash,
  fileIdAndStmtIdHash,
  fileIdAndSymbolIdHash,
  fileIdAndSyntheticExportIdHash,
  fileIdAndTypeNodeIdAndMapperIdHash,
  fileIdAndTypeNodeIdHash,
  fileIdAndU32AndFileIdHash,
  fileIdAndU32AndU64AndFlowIdAndReducedLabelsHash,
  fileIdAndU32HashHash2,
  fileIdAndVarDeclIdAndBoolHash,
  fileIdAndVarDeclIdHash,
  fileIdsHash,
  flowIdAndReducedLabelsEqPartialEq2,
  flowIdAndReducedLabelsHash,
  fnIdAndAtomHash,
  fnIdAndBoolAndAtomHash,
  fnIdAndCallScopeHash,
  fnIdAndOptionAtomHash,
  fnIdAndU32Hash,
  fnIdAndVecBoolAndOptionRcU8sHash,
  i32Bitor,
  i32From,
  i32Gt,
  i32Lt,
  i32Shl,
  i64Eq,
  idEq,
  identifierIdAndBoolHash,
  identifierIdAndU32Hash,
  listHolderAndStmtIdHash,
  memberNameAndBoolHash,
  memberNameAndObjectMemberKindHash,
  moduleRefAndAtomHash,
  moduleRefAndAtomHash2,
  moduleRefAndDiscriminantModuleRequestKindHash,
  moduleRefAndImportPhaseHash,
  moduleRefAndModuleRefHash,
  nameAndImportExportRecordWhenHash,
  nameAndNameHash,
  optionAtomAtomEq,
  optionU8sEq,
  optionU8sHash,
  optionUsizeEq,
  parts2Eq,
  parts3Eq,
  parts4Eq,
  parts5Eq,
  parts6Eq,
  parts6Hash,
  partsHashOne,
  ptrImportExportMapFactsAndBoolAndOptionU8sHash,
  ptrImportExportMapFactsAndBoolEqPartialEq2,
  ptrImportExportMapFactsAndBoolHash,
  ptrInferredFromUseMembersByNameEq,
  ptrInferredFromUseUsageAndPtrInferredFromUseUsageAndBoolHash,
  ptrRefAccessRefTypes2Eq,
  ptrRefAccessRefTypes2Hash,
  ptrRefAccessTypes2Eq,
  ptrRefAccessTypes2Hash,
  ptrTypesEq,
  ptrTypesHash,
  ptrTypesPropAndMapperIdHash,
  reverseU32AndU32Le,
  reverseU32AndU32Lt,
  reverseUsizeAndUsizeLe,
  reverseUsizeAndUsizeLt,
  rulePluginAndStrHash,
  rulePluginAndU8sHash,
  semanticScopeAndNameHash,
  sigIdAndU32Hash,
  smallVecAtomAtomAndPropFlagsAndTypesTypeIds4Eq,
  smallVecTypesTypeIds2Eq,
  smallVecTypesTypeIds2Hash,
  smallVecU32s8Hash,
  smallVecU8sAndU8ss2Eq,
  smallVecU8sAndU8ss2Hash,
  strAndStrHash,
  strEqPartialEq,
  strHash,
  stringDefault1,
  symAndAtomHash,
  symAndBoolHash,
  symAndFileIdAndBindScopeIdAndErrorsDeclarationEmitMeaningHash,
  symAndFileIdAndBindScopeIdHash,
  symAndFileIdAndResolutionModeHash,
  symAndFileIdHash,
  symAndPropFlagsHash,
  symAndSymHash,
  symAndTypesEnumValueHash,
  symAndTypesTypeIdHash,
  symbolIdAndAtomHash,
  symbolIdAndBoolAndBoolHashHash2,
  symbolIdAndBoolHash,
  symbolIdAndBuiltinIdHash,
  symbolIdAndOptionAtomHash,
  symbolIdAndU32Hash,
  tableIdAndAtomHash,
  tyTypeAndTyTypeHash,
  typeOpAndTypesTypeIdHash,
  typedFilesPlaceAndU32Hash,
  typedFilesShapeAndU32Hash,
  typesTypeIdAndAtomAndOptionTypesTypeIdHash,
  typesTypeIdAndBoolHash,
  typesTypeIdAndMapperIdAndAtomHash,
  typesTypeIdAndMapperIdHash,
  typesTypeIdAndPtrInferredFromUseMembersByNameHash,
  typesTypeIdAndTypeQuestionHash,
  typesTypeIdAndTypesTypeIdAndBoolHash,
  typesTypeIdAndTypesTypeIdAndU16Hash,
  typesTypeIdAndTypesTypeIdHash,
  typesTypeIdAndU32Hash,
  typesTypeIdAndU8Hash,
  typesTypeIdAndVocabularySignatureKindHash,
  u16Default,
  u16Hash,
  u32AndAtomHash,
  u32AndBoolAndU8sHash,
  u32AndBoolHash,
  u32AndClassScopeAnalyzerMemberKeyHash,
  u32AndExprIdAndBoolHash,
  u32AndFnIdAndU32Hash,
  u32AndFnIdHash,
  u32AndFollowedKeyHash,
  u32AndFunctionPartHash,
  u32AndIncomingAndU32Hash,
  u32AndInstructionIdHash,
  u32AndNameHash,
  u32AndOptionSemanticSymbolHash,
  u32AndStepToPartHash,
  u32AndSymbolIdHash,
  u32AndU32Hash22,
  u32AndU8sHash,
  u32AndUsizeHash,
  u32AndWriterNodeShapeHash,
  u32Hash,
  u64AndU64Hash,
  u64Hash,
  u8AndU8sHash,
  u8sAndBoolAndCowU8sHash,
  u8sAndBoolHash,
  u8sAndImportOrderImportKindHash,
  u8sAndU8sHash,
  usizeAndBoxU8sHash,
  usizeAndFlowIdHash,
  usizeAndMapperIdHash,
  usizeAndNameHash,
  usizeAndU32Hash,
  usizeAndU64Hash,
  usizeAndU8sHash,
  usizeAndUsizeHash,
  usizeEqPartialEq,
  usizeHash,
  usizeLe,
  usizeLt,
  valuesGlobalAndRcU8sHash,
  vecBoolAndOptionRcU8sEq,
  vecRcU8sEq,
  vecSpanSpanAndCowStrEq,
  vecSpanSpanAndCowStrHash,
  vecU8AndHostLoaderHash,
  vecU8AndI64Hash,
  vecU8AndOptionUsizeHash,
  vecU8AndU32AndBoolHash,
  vecU8AndU32Hash,
  vecU8AndU8sHash,
  vecU8AndVecU8AndVecU8HashHash2,
  vecU8AndVecU8EqPartialEq2,
  vecU8AndVecU8Hash,
  vecU8EqPartialEq,
  vecU8Hash,
} from "./answers.ts";
import { ownEq, ownEq2, ownEqRcExecutionValue_2 } from "./traits.ts";
import type { Parser } from "../css/css-parser.ts";
import type { Angle } from "../css/values/angle.ts";
import type { Calc, RoundingStrategy } from "../css/values/calc.ts";
import type { Part } from "../format/js/settled/emit/function.ts";
import {
  type Architecture,
  architectureALL,
  architectureALLVALUE,
  architectureLookupName,
  operatingSystemALL,
  operatingSystemALLVALUE,
  operatingSystemLookupName,
} from "../install-types/resolver-hooks.ts";
import type { QueuedEntry } from "../install/isolated-install.ts";
import type { QueuedRows } from "../install/lockfile.ts";
import type { FillItem } from "../install/lockfile/tree.ts";
import type { Id } from "../install/package-manager-task.ts";
import type { Class, Func } from "../lint/ast/decl.ts";
import type { Expr } from "../lint/ast/expr.ts";
import type { Name } from "../lint/ast/name.ts";
import type { Node as WalkNode } from "../lint/ast/walk.ts";
import type { ResolvedConfig } from "../lint/linter/resolved.ts";
import type { Facts } from "../lint/plugins/import-export-map.ts";
import type { When } from "../lint/plugins/import-export-record.ts";
import type { ImportKind } from "../lint/plugins/rules/import-order.ts";
import type { Named } from "../lint/react-compiler/convert.ts";
import type { Plugin } from "../lint/rule.ts";
import type { Scope, SemanticSymbol } from "../lint/semantic/index.ts";
import type { Span } from "../lint/span.ts";
import type { Type as TypesTyType } from "../lint/types/ty.ts";
import type { MemberKey } from "../lint/utils/ts-scope/class-scope-analyzer.ts";
import type { MemberAccessValue } from "../lint/utils/ts-utils/member-access.ts";
import { type Cow, cowU8sEqPartialEq } from "../model/alloc/borrow.ts";
import type { Rc } from "../model/alloc/rcs/rc.ts";
import type { IdentifierId, InstructionId, Type as HirType } from "../react-compiler/hir/index.ts";
import type { Incoming } from "../react-compiler/inference/infer-mutation-aliasing-ranges.ts";
import type { RefAccessRefType, RefAccessType } from "../react-compiler/validation/validate-no-ref-access-in-render.ts";
import type { GetResult } from "../runtime/bake/dev-server/source-map-store.ts";
import type { SemaAtom } from "../sema/atom.ts";
import type { Decl, FlowId, ScopeId, SymbolId, TableId } from "../sema/bind/index.ts";
import type { MemberName as AotAnswersMemberName, ObjectMemberKind } from "../sema/check/aot/answers.ts";
import type { StorePlace } from "../sema/check/aot/class-shape.ts";
import type { StoreIndex, WrittenStores } from "../sema/check/aot/class-stores.ts";
import type { MembersByName, StepToPart, Usage } from "../sema/check/aot/inferred-from-use.ts";
import type { TypeQuestion } from "../sema/check/aot/kept-answers.ts";
import type { Enclosing } from "../sema/check/enclosing-declaration.ts";
import type { Passed } from "../sema/check/errors.ts";
import type { Meaning } from "../sema/check/errors-declaration-emit.ts";
import type { ReducedLabels } from "../sema/check/flow.ts";
import type { Query } from "../sema/check/index.ts";
import type { SignatureKind, TypeOp } from "../sema/check/services/vocabulary.ts";
import type { Place, Shape } from "../sema/driver/typed-files.ts";
import {
  type CallId,
  type ClassId,
  type ExprId,
  type FnId,
  type PatId,
  type PropId,
  type ResolutionMode,
  type StmtId,
  type TypeNodeId,
  type VarDeclId,
  resolutionModeEq,
} from "../sema/hir.ts";
import type { FollowedKey, MemberName as ImportSitesAlternativesMemberName } from "../sema/import-sites/alternatives.ts";
import type { Node as SemaNodeNode } from "../sema/node.ts";
import type { FileId, Sym } from "../sema/program.ts";
import type { HostLoader } from "../sema/program/code-graph.ts";
import type { CodeImportKind } from "../sema/resolve/code.ts";
import type { EnumValue, MapperId, Prop, PropFlags, SigId, TypeId } from "../sema/types.ts";
import type { SemverStringString } from "../semver/index.ts";
import { ElemCommonPrefix, ElemCommonSuffix, u16IDS, u16Id } from "../text-diff/index.ts";

export class OfMaybeStoreIndex {
  static default2(): StoreIndex | null {
    "use inline";
    return onceLockStoreIndexDefault();
  }
}

export class OfMaybeWrittenStores {
  static default2(): WrittenStores | null {
    "use inline";
    return onceLockWrittenStoresDefault();
  }
}

export class OfU162 {
  static lookupName(key: Bytes): u16 | null {
    "use inline";
    return architectureLookupName(key);
  }

  static hashOne(self: u16): u64 {
    "use inline";
    return partsHashOne<u16>(self, u16Hash);
  }

  static eq(self: Architecture, other: Architecture): boolean {
    "use inline";
    return architectureEq(self, other);
  }

  static default2(): 0 {
    "use inline";
    return u16Default();
  }

  static IDS(): usize | null {
    "use inline";
    return u16IDS();
  }

  static id(self: u16): usize {
    "use inline";
    return u16Id(self);
  }

  static low(self: u16): u8 {
    "use inline";
    return low(self);
  }

  static ALL_VALUE(): 4094 {
    "use inline";
    return architectureALLVALUE();
  }

  static ALL(): 4094 {
    "use inline";
    return architectureALL();
  }

  static commonPrefix(a: Lasting<u16[]>, b: Lasting<u16[]>): usize {
    "use inline";
    return ElemCommonPrefix<u16>(a, b, architectureEq);
  }

  static commonSuffix(a: Lasting<u16[]>, b: Lasting<u16[]>): usize {
    "use inline";
    return ElemCommonSuffix<u16>(a, b, architectureEq);
  }

  static WIDE(): boolean {
    "use inline";
    return u16WIDE();
  }

  static bytes(units: Lasting<u16[]>): Bytes {
    "use inline";
    return UnitBytes(units);
  }

  static fromBytes(given: Bytes): Lasting<u16[]> {
    "use inline";
    return fromBytes(given);
  }

  static fromU16(self: u16): u16 {
    "use inline";
    return u16FromU16(self);
  }

  static ascii(b: u8): u16 {
    "use inline";
    return ascii(b);
  }

  static KEY_TEXT(): Lasting<u16[]> {
    "use inline";
    return u16KEYTEXT();
  }

  static KEY_COMMENT(): Lasting<u16[]> {
    "use inline";
    return u16KEYCOMMENT();
  }

  static KEY_TARGET(): Lasting<u16[]> {
    "use inline";
    return u16KEYTARGET();
  }

  static KEY_DATA(): Lasting<u16[]> {
    "use inline";
    return u16KEYDATA();
  }

  static KEY_NAME(): Lasting<u16[]> {
    "use inline";
    return u16KEYNAME();
  }

  static KEY_ATTRIBUTES(): Lasting<u16[]> {
    "use inline";
    return u16KEYATTRIBUTES();
  }

  static KEY_CHILDREN(): Lasting<u16[]> {
    "use inline";
    return u16KEYCHILDREN();
  }
}

export class OfU642 {
  static fromInit(allocated: Bytes, slice_: Bytes, hash: u64): SemverStringString {
    "use inline";
    return stringFromInit(allocated, slice_, hash);
  }

  static fromPooled(value2: SemverStringString, hash: u64): SemverStringString {
    "use inline";
    return stringFromPooled(value2, hash);
  }

  static default2(): SemverStringString {
    "use inline";
    return stringDefault1();
  }
}

export class OfMaybeSourceMapStoreGetResult {
  static default2(): GetResult | null {
    "use inline";
    return optionSourceMapStoreGetResultDefault();
  }
}

export class OfBytes2 {
  static hashOne(self: Bytes): u64 {
    "use inline";
    return partsHashOne<Bytes>(self, boxU8sHash);
  }

  static eq(self: Bytes, other: Bytes): boolean {
    "use inline";
    return boxU8sEqPartialEq(self, other);
  }

  static default2(): Bytes {
    "use inline";
    return boxU8sDefault();
  }

  static fromSlice(s: Bytes): Bytes {
    "use inline";
    return fromSlice(s);
  }

  static fromBuf(buf: Pinned<Buf>): Bytes {
    "use inline";
    return fromBuf(buf);
  }

  static borrow(nameKey: Bytes): Bytes {
    "use inline";
    return nameKey;
  }
}

export class OfAlternativesMemberNameAndMaybeU32 {
  static hashOne(self: [ImportSitesAlternativesMemberName, ClassId | null]): u64 {
    "use inline";
    return partsHashOne<[ImportSitesAlternativesMemberName, ClassId | null]>(self, alternativesMemberNameAndOptionClassIdHash);
  }

  static eq(
    self: [ImportSitesAlternativesMemberName, ClassId | null],
    other: [ImportSitesAlternativesMemberName, ClassId | null],
  ): boolean {
    "use inline";
    return parts2Eq<ImportSitesAlternativesMemberName, ClassId | null>(self, other, alternativesMemberNameEq, optionAtomAtomEq);
  }
}

export class OfAstNodeNodeAndBoolean {
  static hashOne(self: [WalkNode, boolean]): u64 {
    "use inline";
    return partsHashOne<[WalkNode, boolean]>(self, astNodeAndBoolHash);
  }

  static eq(self: [WalkNode, boolean], other: [WalkNode, boolean]): boolean {
    "use inline";
    return parts2Eq<WalkNode, boolean>(self, other, nodeEq, boolEq);
  }
}

export class OfAstNodeNodeAndU8 {
  static hashOne(self: [WalkNode, u8]): u64 {
    "use inline";
    return partsHashOne<[WalkNode, u8]>(self, astNodeAndU8Hash);
  }

  static eq(self: [WalkNode, u8], other: [WalkNode, u8]): boolean {
    "use inline";
    return parts2Eq<WalkNode, u8>(self, other, nodeEq, behaviorEq);
  }
}

export class OfAstNodeNodeAndBytes {
  static hashOne(self: [WalkNode, Bytes]): u64 {
    "use inline";
    return partsHashOne<[WalkNode, Bytes]>(self, astNodeAndU8sHash);
  }

  static eq(self: [WalkNode, Bytes], other: [WalkNode, Bytes]): boolean {
    "use inline";
    return parts2Eq<WalkNode, Bytes>(self, other, nodeEq, boxU8sEqPartialEq);
  }
}

export class OfU32AndCodeImportKind {
  static hashOne(self: [SemaAtom, CodeImportKind]): u64 {
    "use inline";
    return partsHashOne<[SemaAtom, CodeImportKind]>(self, atomAndCodeImportKindHash);
  }

  static eq(self: [SemaAtom, CodeImportKind], other: [SemaAtom, CodeImportKind]): boolean {
    "use inline";
    return parts2Eq<u32, CodeImportKind>(self, other, atomEq, codeImportKindEq);
  }
}

export class OfU32AndU322 {
  static hashOne(self: [SemaAtom, FnId]): u64 {
    "use inline";
    return partsHashOne<[SemaAtom, FnId]>(self, atomAndFnIdHash);
  }

  static eq(self: [SemaAtom, FnId], other: [SemaAtom, FnId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }

  static lt(self: [u32, u32], other: [u32, u32]): boolean {
    "use inline";
    return reverseU32AndU32Lt(self, other);
  }

  static le(self: [u32, u32], other: [u32, u32]): boolean {
    "use inline";
    return reverseU32AndU32Le(self, other);
  }
}

export class OfU32AndStorePlace {
  static hashOne(self: [SemaAtom, StorePlace]): u64 {
    "use inline";
    return partsHashOne<[SemaAtom, StorePlace]>(self, atomAndStorePlaceHash);
  }

  static eq(self: [SemaAtom, StorePlace], other: [SemaAtom, StorePlace]): boolean {
    "use inline";
    return parts2Eq<u32, StorePlace>(self, other, atomEq, storePlaceEq);
  }
}

export class OfU32AndU32AndU32 {
  static hashOne(self: [SemaAtom, u32, FileId]): u64 {
    "use inline";
    return partsHashOne<[SemaAtom, u32, FileId]>(self, atomAndU32AndFileIdHash);
  }

  static eq(self: [SemaAtom, u32, FileId], other: [SemaAtom, u32, FileId]): boolean {
    "use inline";
    return parts3Eq<u32, u32, u32>(self, other, atomEq, atomEq, atomEq);
  }
}

export class OfAtomAtomAndU32 {
  static hashOne(self: [SemaAtom, u32]): u64 {
    "use inline";
    return partsHashOne<[SemaAtom, u32]>(self, atomAndU32Hash);
  }

  static eq(self: [SemaAtom, u32], other: [SemaAtom, u32]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfU32AndUsizeAndUsize {
  static hashOne(self: [SemaAtom, usize, usize]): u64 {
    "use inline";
    return partsHashOne<[SemaAtom, usize, usize]>(self, atomAndUsizeHash);
  }

  static eq(self: [SemaAtom, usize, usize], other: [SemaAtom, usize, usize]): boolean {
    "use inline";
    return parts3Eq<u32, usize, usize>(self, other, atomEq, usizeEqPartialEq, usizeEqPartialEq);
  }
}

export class OfBindScopeIdAndAtomAtom {
  static hashOne(self: [ScopeId, SemaAtom]): u64 {
    "use inline";
    return partsHashOne<[ScopeId, SemaAtom]>(self, bindScopeIdAndAtomHash);
  }

  static eq(self: [ScopeId, SemaAtom], other: [ScopeId, SemaAtom]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfBooleanAndAstNodeNode {
  static hashOne(self: [boolean, WalkNode]): u64 {
    "use inline";
    return partsHashOne<[boolean, WalkNode]>(self, boolAndAstNodeHash);
  }

  static eq(self: [boolean, WalkNode], other: [boolean, WalkNode]): boolean {
    "use inline";
    return parts2Eq<boolean, WalkNode>(self, other, boolEq, nodeEq);
  }
}

export class OfBooleanAndU64 {
  static hashOne(self: [boolean, u64]): u64 {
    "use inline";
    return partsHashOne<[boolean, u64]>(self, boolAndU64Hash);
  }

  static eq(self: [boolean, u64], other: [boolean, u64]): boolean {
    "use inline";
    return parts2Eq<boolean, u64>(self, other, boolEq, idEq);
  }
}

export class OfCheckQueryAndMaybeU32 {
  static hashOne(self: [Query, FileId | null]): u64 {
    "use inline";
    return partsHashOne<[Query, FileId | null]>(self, checkQueryAndOptionFileIdHash);
  }

  static eq(self: [Query, FileId | null], other: [Query, FileId | null]): boolean {
    "use inline";
    return parts2Eq<Query, FileId | null>(self, other, queryEq, optionAtomAtomEq);
  }
}

export class OfClassIdAndAtomAtom {
  static hashOne(self: [ClassId, SemaAtom]): u64 {
    "use inline";
    return partsHashOne<[ClassId, SemaAtom]>(self, classIdAndAtomHash);
  }

  static eq(self: [ClassId, SemaAtom], other: [ClassId, SemaAtom]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfConvertNamedAndNameName {
  static hashOne(self: [Named, Name]): u64 {
    "use inline";
    return partsHashOne<[Named, Name]>(self, convertNamedAndNameHash);
  }

  static eq(self: [Named, Name], other: [Named, Name]): boolean {
    "use inline";
    return parts2Eq<Named, Name>(self, other, namedEq, ownEq2);
  }
}

export class OfDeclClassAndNameName {
  static hashOne(self: [Class, Name]): u64 {
    "use inline";
    return partsHashOne<[Class, Name]>(self, declClassAndNameHash);
  }

  static eq(self: [Class, Name], other: [Class, Name]): boolean {
    "use inline";
    return parts2Eq<Class, Name>(self, other, ownEq2, ownEq2);
  }
}

export class OfEnclosingAndMaybeU32AndU32AndU32 {
  static hashOne(self: [Enclosing, ExprId | null, TypeId, u32]): u64 {
    "use inline";
    return partsHashOne<[Enclosing, ExprId | null, TypeId, u32]>(self, enclosingAndOptionExprIdAndTypesTypeIdAndU32Hash);
  }

  static eq(self: [Enclosing, ExprId | null, TypeId, u32], other: [Enclosing, ExprId | null, TypeId, u32]): boolean {
    "use inline";
    return parts4Eq<Enclosing, ExprId | null, u32, u32>(self, other, ownEq, optionAtomAtomEq, atomEq, atomEq);
  }
}

export class OfExportedItemAndU32 {
  static hashOne(self: [ExportedItem, FileId]): u64 {
    "use inline";
    return partsHashOne<[ExportedItem, FileId]>(self, exportedItemAndFileIdHash);
  }

  static eq(self: [ExportedItem, FileId], other: [ExportedItem, FileId]): boolean {
    "use inline";
    return parts2Eq<ExportedItem, u32>(self, other, exportedItemEq, atomEq);
  }
}

export class OfExprExprAndSemanticScope {
  static hashOne(self: [Expr, Scope]): u64 {
    "use inline";
    return partsHashOne<[Expr, Scope]>(self, exprAndSemanticScopeHash);
  }

  static eq(self: [Expr, Scope], other: [Expr, Scope]): boolean {
    "use inline";
    return parts2Eq<Expr, Scope>(self, other, ownEq2, ownEq2);
  }
}

export class OfExprExprAndUsize {
  static hashOne(self: [Expr, usize]): u64 {
    "use inline";
    return partsHashOne<[Expr, usize]>(self, exprAndUsizeHash);
  }

  static eq(self: [Expr, usize], other: [Expr, usize]): boolean {
    "use inline";
    return parts2Eq<Expr, usize>(self, other, ownEq2, usizeEqPartialEq);
  }
}

export class OfU32AndBoolean {
  static hashOne(self: [ExprId, boolean]): u64 {
    "use inline";
    return partsHashOne<[ExprId, boolean]>(self, exprIdAndBoolHash);
  }

  static eq(self: [ExprId, boolean], other: [ExprId, boolean]): boolean {
    "use inline";
    return parts2Eq<u32, boolean>(self, other, atomEq, boolEq);
  }
}

export class OfU32AndBooleanAndBooleanAndUsizeAndUsize {
  static hashOne(self: [ExprId, [boolean, boolean], usize, usize]): u64 {
    "use inline";
    return partsHashOne<[ExprId, [boolean, boolean], usize, usize]>(self, exprIdAndBools2AndUsizeHash);
  }

  static eq(self: [ExprId, [boolean, boolean], usize, usize], other: [ExprId, [boolean, boolean], usize, usize]): boolean {
    "use inline";
    return parts4Eq<u32, [boolean, boolean], usize, usize>(self, other, atomEq, bools2Eq, usizeEqPartialEq, usizeEqPartialEq);
  }
}

export class OfExprIdAndU32 {
  static hashOne(self: [ExprId, u32]): u64 {
    "use inline";
    return partsHashOne<[ExprId, u32]>(self, exprIdAndU32Hash);
  }

  static eq(self: [ExprId, u32], other: [ExprId, u32]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfFileIdAndAtomAtom {
  static hashOne(self: [FileId, SemaAtom]): u64 {
    "use inline";
    return partsHashOne<[FileId, SemaAtom]>(self, fileIdAndAtomHash);
  }

  static eq(self: [FileId, SemaAtom], other: [FileId, SemaAtom]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfU32AndBindDecl {
  static hashOne(self: [FileId, Decl]): u64 {
    "use inline";
    return partsHashOne<[FileId, Decl]>(self, fileIdAndBindDeclHash);
  }

  static eq(self: [FileId, Decl], other: [FileId, Decl]): boolean {
    "use inline";
    return parts2Eq<u32, Decl>(self, other, atomEq, bindDeclEqPartialEq);
  }
}

export class OfU32AndU32AndU32AndU32 {
  static hashOne(self: [FileId, ScopeId, u32, SemaAtom]): u64 {
    "use inline";
    return partsHashOne<[FileId, ScopeId, u32, SemaAtom]>(self, fileIdAndBindScopeIdAndU32AndAtomHash);
  }

  static eq(self: [FileId, ScopeId, u32, SemaAtom], other: [FileId, ScopeId, u32, SemaAtom]): boolean {
    "use inline";
    return parts4Eq<u32, u32, u32, u32>(self, other, atomEq, atomEq, atomEq, atomEq);
  }
}

export class OfFileIdAndCallId {
  static hashOne(self: [FileId, CallId]): u64 {
    "use inline";
    return partsHashOne<[FileId, CallId]>(self, fileIdAndCallIdHash);
  }

  static eq(self: [FileId, CallId], other: [FileId, CallId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfFileIdAndClassId {
  static hashOne(self: [FileId, ClassId]): u64 {
    "use inline";
    return partsHashOne<[FileId, ClassId]>(self, fileIdAndClassIdHash);
  }

  static eq(self: [FileId, ClassId], other: [FileId, ClassId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfU32AndErrorsPassed {
  static hashOne(self: [FileId, Passed]): u64 {
    "use inline";
    return partsHashOne<[FileId, Passed]>(self, fileIdAndErrorsPassedHash);
  }

  static eq(self: [FileId, Passed], other: [FileId, Passed]): boolean {
    "use inline";
    return parts2Eq<u32, Passed>(self, other, atomEq, passedEq);
  }
}

export class OfFileIdAndExprIdAndTypesTypeId {
  static hashOne(self: [FileId, ExprId, TypeId]): u64 {
    "use inline";
    return partsHashOne<[FileId, ExprId, TypeId]>(self, fileIdAndExprIdAndTypesTypeIdHash);
  }

  static eq(self: [FileId, ExprId, TypeId], other: [FileId, ExprId, TypeId]): boolean {
    "use inline";
    return parts3Eq<u32, u32, u32>(self, other, atomEq, atomEq, atomEq);
  }
}

export class OfFileIdAndExprId {
  static hashOne(self: [FileId, ExprId]): u64 {
    "use inline";
    return partsHashOne<[FileId, ExprId]>(self, fileIdAndExprIdHash);
  }

  static eq(self: [FileId, ExprId], other: [FileId, ExprId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfFileIdAndFileId {
  static hashOne(self: [FileId, FileId]): u64 {
    "use inline";
    return partsHashOne<[FileId, FileId]>(self, fileIdAndFileIdHash);
  }

  static eq(self: [FileId, FileId], other: [FileId, FileId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfU32AndU32AndU32AndU32AndU32AndU64 {
  static hashOne(self: [FileId, FlowId, TypeId, TypeId, u32, u64]): u64 {
    "use inline";
    return partsHashOne<[FileId, FlowId, TypeId, TypeId, u32, u64]>(self, parts6Hash);
  }

  static eq(self: [FileId, FlowId, TypeId, TypeId, u32, u64], other: [FileId, FlowId, TypeId, TypeId, u32, u64]): boolean {
    "use inline";
    return parts6Eq(self, other);
  }
}

export class OfU32AndU32AndU32AndU64 {
  static hashOne(self: [FileId, FlowId, u32, u64]): u64 {
    "use inline";
    return partsHashOne<[FileId, FlowId, u32, u64]>(self, fileIdAndFlowIdAndU32AndU64Hash);
  }

  static eq(self: [FileId, FlowId, u32, u64], other: [FileId, FlowId, u32, u64]): boolean {
    "use inline";
    return parts4Eq<u32, u32, u32, u64>(self, other, atomEq, atomEq, atomEq, idEq);
  }
}

export class OfFileIdAndFlowId {
  static hashOne(self: [FileId, FlowId]): u64 {
    "use inline";
    return partsHashOne<[FileId, FlowId]>(self, fileIdAndFlowIdHash);
  }

  static eq(self: [FileId, FlowId], other: [FileId, FlowId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfFileIdAndFnId {
  static hashOne(self: [FileId, FnId]): u64 {
    "use inline";
    return partsHashOne<[FileId, FnId]>(self, fileIdAndFnIdHash);
  }

  static eq(self: [FileId, FnId], other: [FileId, FnId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfU32AndMaybeU32 {
  static hashOne(self: [FileId, FnId | null]): u64 {
    "use inline";
    return partsHashOne<[FileId, FnId | null]>(self, fileIdAndOptionFnIdHash);
  }

  static eq(self: [FileId, FnId | null], other: [FileId, FnId | null]): boolean {
    "use inline";
    return parts2Eq<u32, FnId | null>(self, other, atomEq, optionAtomAtomEq);
  }
}

export class OfFileIdAndPropId {
  static hashOne(self: [FileId, PropId]): u64 {
    "use inline";
    return partsHashOne<[FileId, PropId]>(self, fileIdAndPropIdHash);
  }

  static eq(self: [FileId, PropId], other: [FileId, PropId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfFileIdAndSemaNodeNode {
  static hashOne(self: [FileId, SemaNodeNode]): u64 {
    "use inline";
    return partsHashOne<[FileId, SemaNodeNode]>(self, fileIdAndSemaNodeHash);
  }

  static eq(self: [FileId, SemaNodeNode], other: [FileId, SemaNodeNode]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfU32AndVecU32AndU32AndU32 {
  static hashOne(self: [FileId, Pinned<Vec<[SemaAtom, PropFlags, TypeId]>>]): u64 {
    "use inline";
    return partsHashOne<[FileId, Pinned<Vec<[SemaAtom, PropFlags, TypeId]>>]>(self, fileIdAndSmallVecAtomAndPropFlagsAndTypesTypeIds4Hash);
  }

  static eq(
    self: [FileId, Pinned<Vec<[SemaAtom, PropFlags, TypeId]>>],
    other: [FileId, Pinned<Vec<[SemaAtom, PropFlags, TypeId]>>],
  ): boolean {
    "use inline";
    return parts2Eq<u32, Pinned<Vec<[SemaAtom, PropFlags, TypeId]>>>(self, other, atomEq, smallVecAtomAtomAndPropFlagsAndTypesTypeIds4Eq);
  }
}

export class OfU32AndU32AndU32AndU32AndU32 {
  static hashOne(self: [FileId, StmtId, u32, u32, TypeId]): u64 {
    "use inline";
    return partsHashOne<[FileId, StmtId, u32, u32, TypeId]>(self, fileIdAndStmtIdAndU32AndTypesTypeIdHash);
  }

  static eq(self: [FileId, StmtId, u32, u32, TypeId], other: [FileId, StmtId, u32, u32, TypeId]): boolean {
    "use inline";
    return parts5Eq(self, other);
  }
}

export class OfFileIdAndStmtId {
  static hashOne(self: [FileId, StmtId]): u64 {
    "use inline";
    return partsHashOne<[FileId, StmtId]>(self, fileIdAndStmtIdHash);
  }

  static eq(self: [FileId, StmtId], other: [FileId, StmtId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfFileIdAndSymbolId {
  static hashOne(self: [FileId, SymbolId]): u64 {
    "use inline";
    return partsHashOne<[FileId, SymbolId]>(self, fileIdAndSymbolIdHash);
  }

  static eq(self: [FileId, SymbolId], other: [FileId, SymbolId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfFileIdAndTypeNodeIdAndMapperId {
  static hashOne(self: [FileId, TypeNodeId, MapperId]): u64 {
    "use inline";
    return partsHashOne<[FileId, TypeNodeId, MapperId]>(self, fileIdAndTypeNodeIdAndMapperIdHash);
  }

  static eq(self: [FileId, TypeNodeId, MapperId], other: [FileId, TypeNodeId, MapperId]): boolean {
    "use inline";
    return parts3Eq<u32, u32, u32>(self, other, atomEq, atomEq, atomEq);
  }
}

export class OfFileIdAndTypeNodeId {
  static hashOne(self: [FileId, TypeNodeId]): u64 {
    "use inline";
    return partsHashOne<[FileId, TypeNodeId]>(self, fileIdAndTypeNodeIdHash);
  }

  static eq(self: [FileId, TypeNodeId], other: [FileId, TypeNodeId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfU32AndU32AndU64AndU32AndReducedLabels {
  static hashOne(self: [FileId, u32, u64, [FlowId, ReducedLabels]]): u64 {
    "use inline";
    return partsHashOne<[FileId, u32, u64, [FlowId, ReducedLabels]]>(self, fileIdAndU32AndU64AndFlowIdAndReducedLabelsHash);
  }

  static eq(self: [FileId, u32, u64, [FlowId, ReducedLabels]], other: [FileId, u32, u64, [FlowId, ReducedLabels]]): boolean {
    "use inline";
    return parts4Eq<u32, u32, u64, [FlowId, ReducedLabels]>(self, other, atomEq, atomEq, idEq, flowIdAndReducedLabelsEqPartialEq2);
  }
}

export class OfU32AndU32AndBoolean2 {
  static hashOne(self: [FileId, VarDeclId, boolean]): u64 {
    "use inline";
    return partsHashOne<[FileId, VarDeclId, boolean]>(self, fileIdAndVarDeclIdAndBoolHash);
  }

  static eq(self: [FileId, VarDeclId, boolean], other: [FileId, VarDeclId, boolean]): boolean {
    "use inline";
    return parts3Eq<u32, u32, boolean>(self, other, atomEq, atomEq, boolEq);
  }
}

export class OfU32s {
  static hashOne(self: Lasting<FileId[]>): u64 {
    "use inline";
    return partsHashOne<Lasting<FileId[]>>(self, fileIdsHash);
  }

  static eq(self: Lasting<SemaAtom[]>, other: Lasting<SemaAtom[]>): boolean {
    "use inline";
    return atomAtomsEq(self, other);
  }

  static len(self: Lasting<u32[]>): usize {
    "use inline";
    return len<Lasting<u32[]>>(self, dynamicBufferU32AsSliceLinearFifoBuffer2);
  }

  static allocSwap(dynamicBuffer: Ref<Lasting<u32[]>>, newSize: usize): Lasting<u32[]> {
    "use inline";
    return dynamicBufferAllocSwap_U32(dynamicBuffer, newSize);
  }
}

export class OfU32AndReducedLabels {
  static hashOne(self: [FlowId, ReducedLabels]): u64 {
    "use inline";
    return partsHashOne<[FlowId, ReducedLabels]>(self, flowIdAndReducedLabelsHash);
  }

  static eq(self: [FlowId, ReducedLabels], other: [FlowId, ReducedLabels]): boolean {
    "use inline";
    return parts2Eq<u32, ReducedLabels>(self, other, atomEq, ownEq);
  }
}

export class OfFnIdAndAtomAtom {
  static hashOne(self: [FnId, SemaAtom]): u64 {
    "use inline";
    return partsHashOne<[FnId, SemaAtom]>(self, fnIdAndAtomHash);
  }

  static eq(self: [FnId, SemaAtom], other: [FnId, SemaAtom]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfU32AndBooleanAndU32 {
  static hashOne(self: [FnId, boolean, SemaAtom]): u64 {
    "use inline";
    return partsHashOne<[FnId, boolean, SemaAtom]>(self, fnIdAndBoolAndAtomHash);
  }

  static eq(self: [FnId, boolean, SemaAtom], other: [FnId, boolean, SemaAtom]): boolean {
    "use inline";
    return parts3Eq<u32, boolean, u32>(self, other, atomEq, boolEq, atomEq);
  }
}

export class OfU32AndCallScope {
  static hashOne(self: [FnId, CallScope]): u64 {
    "use inline";
    return partsHashOne<[FnId, CallScope]>(self, fnIdAndCallScopeHash);
  }

  static eq(self: [FnId, CallScope], other: [FnId, CallScope]): boolean {
    "use inline";
    return parts2Eq<u32, CallScope>(self, other, atomEq, ownEq);
  }
}

export class OfFnIdAndMaybeAtomAtom {
  static hashOne(self: [FnId, SemaAtom | null]): u64 {
    "use inline";
    return partsHashOne<[FnId, SemaAtom | null]>(self, fnIdAndOptionAtomHash);
  }

  static eq(self: [FnId, SemaAtom | null], other: [FnId, SemaAtom | null]): boolean {
    "use inline";
    return parts2Eq<u32, SemaAtom | null>(self, other, atomEq, optionAtomAtomEq);
  }
}

export class OfFnIdAndU32 {
  static hashOne(self: [FnId, u32]): u64 {
    "use inline";
    return partsHashOne<[FnId, u32]>(self, fnIdAndU32Hash);
  }

  static eq(self: [FnId, u32], other: [FnId, u32]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfIdentifierIdAndU32 {
  static hashOne(self: [IdentifierId, u32]): u64 {
    "use inline";
    return partsHashOne<[IdentifierId, u32]>(self, identifierIdAndU32Hash);
  }

  static eq(self: [IdentifierId, u32], other: [IdentifierId, u32]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfListHolderAndU32 {
  static hashOne(self: [ListHolder, StmtId]): u64 {
    "use inline";
    return partsHashOne<[ListHolder, StmtId]>(self, listHolderAndStmtIdHash);
  }

  static eq(self: [ListHolder, StmtId], other: [ListHolder, StmtId]): boolean {
    "use inline";
    return parts2Eq<ListHolder, u32>(self, other, listHolderEq, atomEq);
  }
}

export class OfModuleRefAndU32 {
  static hashOne(self: [ModuleRef, SemaAtom]): u64 {
    "use inline";
    return partsHashOne<[ModuleRef, SemaAtom]>(self, moduleRefAndAtomHash);
  }

  static eq(self: [ModuleRef, SemaAtom], other: [ModuleRef, SemaAtom]): boolean {
    "use inline";
    return parts2Eq<ModuleRef, u32>(self, other, moduleRefEq, atomEq);
  }
}

export class OfModuleRefAndInt {
  static hashOne(self: [ModuleRef, int]): u64 {
    "use inline";
    return partsHashOne<[ModuleRef, int]>(self, moduleRefAndDiscriminantModuleRequestKindHash);
  }

  static eq(self: [ModuleRef, int], other: [ModuleRef, int]): boolean {
    "use inline";
    return parts2Eq<ModuleRef, int>(self, other, moduleRefEq, discriminantModuleRequestKindEq);
  }
}

export class OfModuleRefAndImportPhase {
  static hashOne(self: [ModuleRef, ImportPhase]): u64 {
    "use inline";
    return partsHashOne<[ModuleRef, ImportPhase]>(self, moduleRefAndImportPhaseHash);
  }

  static eq(self: [ModuleRef, ImportPhase], other: [ModuleRef, ImportPhase]): boolean {
    "use inline";
    return parts2Eq<ModuleRef, ImportPhase>(self, other, moduleRefEq, importPhaseEq);
  }
}

export class OfNameNameAndImportExportRecordWhen {
  static hashOne(self: [Name, When]): u64 {
    "use inline";
    return partsHashOne<[Name, When]>(self, nameAndImportExportRecordWhenHash);
  }

  static eq(self: [Name, When], other: [Name, When]): boolean {
    "use inline";
    return parts2Eq<Name, When>(self, other, ownEq2, whenEq);
  }
}

export class OfMaybeAstNodeNode {
  static hashOne(self: WalkNode | null): u64 {
    "use inline";
    return partsHashOne<WalkNode | null>(self, optionAstNodeNodeHash);
  }

  static eq(self: WalkNode | null, other: WalkNode | null): boolean {
    "use inline";
    return optionAstNodeNodeEq(self, other);
  }
}

export class OfMaybeDeclFunc {
  static hashOne(self: Func | null): u64 {
    "use inline";
    return partsHashOne<Func | null>(self, optionDeclFuncHash);
  }

  static eq(self: Func | null, other: Func | null): boolean {
    "use inline";
    return optionDeclFuncEq(self, other);
  }
}

export class OfMaybeNameName {
  static hashOne(self: Name | null): u64 {
    "use inline";
    return partsHashOne<Name | null>(self, optionNameNameHash);
  }

  static eq(self: Name | null, other: Name | null): boolean {
    "use inline";
    return optionNameNameEq(self, other);
  }
}

export class OfMaybeBytes {
  static hashOne(self: Bytes | null): u64 {
    "use inline";
    return partsHashOne<Bytes | null>(self, optionU8sHash);
  }

  static eq(self: Bytes | null, other: Bytes | null): boolean {
    "use inline";
    return optionU8sEq(self, other);
  }
}

export class OfMaybeImportExportMapFactsAndBoolean {
  static hashOne(self: [Pinned<Facts> | null, boolean]): u64 {
    "use inline";
    return partsHashOne<[Pinned<Facts> | null, boolean]>(self, ptrImportExportMapFactsAndBoolHash);
  }

  static eq(self: [Pinned<Facts> | null, boolean], other: [Pinned<Facts> | null, boolean]): boolean {
    "use inline";
    return parts2Eq<Pinned<Facts> | null, boolean>(self, other, ptrImportExportMapFactsEq, boolEq);
  }
}

export class OfMaybeInferredFromUseUsageAndMaybeInferredFro {
  static hashOne(self: [Pinned<Usage> | null, Pinned<Usage> | null, boolean]): u64 {
    "use inline";
    return partsHashOne<[Pinned<Usage> | null, Pinned<Usage> | null, boolean]>(
      self,
      ptrInferredFromUseUsageAndPtrInferredFromUseUsageAndBoolHash,
    );
  }

  static eq(
    self: [Pinned<Usage> | null, Pinned<Usage> | null, boolean],
    other: [Pinned<Usage> | null, Pinned<Usage> | null, boolean],
  ): boolean {
    "use inline";
    return parts3Eq<Pinned<Usage> | null, Pinned<Usage> | null, boolean>(
      self,
      other,
      ptrInferredFromUseUsageEq,
      ptrInferredFromUseUsageEq,
      boolEq,
    );
  }
}

export class OfMaybeInferredFromUseUsage {
  static hashOne(self: Pinned<Usage> | null): u64 {
    "use inline";
    return partsHashOne<Pinned<Usage> | null>(self, ptrInferredFromUseUsageHash);
  }

  static eq(self: Pinned<Usage> | null, other: Pinned<Usage> | null): boolean {
    "use inline";
    return ptrInferredFromUseUsageEq(self, other);
  }
}

export class OfMaybeRefRefAccessRefTypeAndMaybeRefRefAccess {
  static hashOne(self: [Gc<Ref<RefAccessRefType>> | null, Gc<Ref<RefAccessRefType>> | null]): u64 {
    "use inline";
    return partsHashOne<[Gc<Ref<RefAccessRefType>> | null, Gc<Ref<RefAccessRefType>> | null]>(self, ptrRefAccessRefTypes2Hash);
  }

  static eq(
    self: [Gc<Ref<RefAccessRefType>> | null, Gc<Ref<RefAccessRefType>> | null],
    other: [Gc<Ref<RefAccessRefType>> | null, Gc<Ref<RefAccessRefType>> | null],
  ): boolean {
    "use inline";
    return ptrRefAccessRefTypes2Eq(self, other);
  }
}

export class OfMaybeRefRefAccessTypeAndMaybeRefRefAccessTyp {
  static hashOne(self: [Gc<Ref<RefAccessType>> | null, Gc<Ref<RefAccessType>> | null]): u64 {
    "use inline";
    return partsHashOne<[Gc<Ref<RefAccessType>> | null, Gc<Ref<RefAccessType>> | null]>(self, ptrRefAccessTypes2Hash);
  }

  static eq(
    self: [Gc<Ref<RefAccessType>> | null, Gc<Ref<RefAccessType>> | null],
    other: [Gc<Ref<RefAccessType>> | null, Gc<Ref<RefAccessType>> | null],
  ): boolean {
    "use inline";
    return ptrRefAccessTypes2Eq(self, other);
  }
}

export class OfMaybeResolvedConfig {
  static hashOne(self: Pinned<ResolvedConfig> | null): u64 {
    "use inline";
    return partsHashOne<Pinned<ResolvedConfig> | null>(self, ptrResolvedConfigHash);
  }

  static eq(self: Pinned<ResolvedConfig> | null, other: Pinned<ResolvedConfig> | null): boolean {
    "use inline";
    return ptrResolvedConfigEq(self, other);
  }
}

export class OfMaybeTypes {
  static hashOne(self: Lasting<HirType[]> | null): u64 {
    "use inline";
    return partsHashOne<Lasting<HirType[]> | null>(self, ptrTypesHash);
  }

  static eq(self: Lasting<HirType[]> | null, other: Lasting<HirType[]> | null): boolean {
    "use inline";
    return ptrTypesEq(self, other);
  }
}

export class OfRulePluginAndString {
  static hashOne(self: [Plugin, string]): u64 {
    "use inline";
    return partsHashOne<[Plugin, string]>(self, rulePluginAndStrHash);
  }

  static eq(self: [Plugin, string], other: [Plugin, string]): boolean {
    "use inline";
    return parts2Eq<Plugin, string>(self, other, pluginEq, strEqPartialEq);
  }
}

export class OfRulePluginAndBytes {
  static hashOne(self: [Plugin, Bytes]): u64 {
    "use inline";
    return partsHashOne<[Plugin, Bytes]>(self, rulePluginAndU8sHash);
  }

  static eq(self: [Plugin, Bytes], other: [Plugin, Bytes]): boolean {
    "use inline";
    return parts2Eq<Plugin, Bytes>(self, other, pluginEq, boxU8sEqPartialEq);
  }
}

export class OfSemanticScopeAndNameName {
  static hashOne(self: [Scope, Name]): u64 {
    "use inline";
    return partsHashOne<[Scope, Name]>(self, semanticScopeAndNameHash);
  }

  static eq(self: [Scope, Name], other: [Scope, Name]): boolean {
    "use inline";
    return parts2Eq<Scope, Name>(self, other, ownEq2, ownEq2);
  }
}

export class OfVecU32 {
  static hashOne(self: Pinned<Vec<u32>>): u64 {
    "use inline";
    return partsHashOne<Pinned<Vec<u32>>>(self, smallVecU32s8Hash);
  }

  static eq(self: Pinned<Vec<TypeId>>, other: Pinned<Vec<TypeId>>): boolean {
    "use inline";
    return smallVecTypesTypeIds2Eq(self, other);
  }
}

export class OfVecBytesAndBytes {
  static hashOne(self: Pinned<Vec<[Bytes, Bytes]>>): u64 {
    "use inline";
    return partsHashOne<Pinned<Vec<[Bytes, Bytes]>>>(self, smallVecU8sAndU8ss2Hash);
  }

  static eq(self: Pinned<Vec<[Bytes, Bytes]>>, other: Pinned<Vec<[Bytes, Bytes]>>): boolean {
    "use inline";
    return smallVecU8sAndU8ss2Eq(self, other);
  }
}

export class OfBytes3 {
  static hashOne(self: Bytes): u64 {
    "use inline";
    return partsHashOne<Bytes>(self, boxU8sHash);
  }

  static eq(self: Bytes, other: Bytes): boolean {
    "use inline";
    return boxU8sEqPartialEq(self, other);
  }

  static borrow(storeStr2: Bytes): Bytes {
    "use inline";
    return storeStr2;
  }
}

export class OfStringAndString {
  static hashOne(self: [string, string]): u64 {
    "use inline";
    return partsHashOne<[string, string]>(self, strAndStrHash);
  }

  static eq(self: [string, string], other: [string, string]): boolean {
    "use inline";
    return parts2Eq<string, string>(self, other, strEqPartialEq, strEqPartialEq);
  }
}

export class OfString2 {
  static hashOne(self: string): u64 {
    "use inline";
    return partsHashOne<string>(self, strHash);
  }

  static eq(self: string, other: string): boolean {
    "use inline";
    return strEqPartialEq(self, other);
  }
}

export class OfSymAndU32 {
  static hashOne(self: [Sym, SemaAtom]): u64 {
    "use inline";
    return partsHashOne<[Sym, SemaAtom]>(self, symAndAtomHash);
  }

  static eq(self: [Sym, SemaAtom], other: [Sym, SemaAtom]): boolean {
    "use inline";
    return parts2Eq<Sym, u32>(self, other, ownEq, atomEq);
  }
}

export class OfSymAndBoolean {
  static hashOne(self: [Sym, boolean]): u64 {
    "use inline";
    return partsHashOne<[Sym, boolean]>(self, symAndBoolHash);
  }

  static eq(self: [Sym, boolean], other: [Sym, boolean]): boolean {
    "use inline";
    return parts2Eq<Sym, boolean>(self, other, ownEq, boolEq);
  }
}

export class OfSymAndU32AndU32AndErrorsDeclarationEmitMeani {
  static hashOne(self: [Sym, FileId, ScopeId, Meaning]): u64 {
    "use inline";
    return partsHashOne<[Sym, FileId, ScopeId, Meaning]>(self, symAndFileIdAndBindScopeIdAndErrorsDeclarationEmitMeaningHash);
  }

  static eq(self: [Sym, FileId, ScopeId, Meaning], other: [Sym, FileId, ScopeId, Meaning]): boolean {
    "use inline";
    return parts4Eq<Sym, u32, u32, Meaning>(self, other, ownEq, atomEq, atomEq, meaningEq);
  }
}

export class OfSymAndU32AndU32 {
  static hashOne(self: [Sym, FileId, ScopeId]): u64 {
    "use inline";
    return partsHashOne<[Sym, FileId, ScopeId]>(self, symAndFileIdAndBindScopeIdHash);
  }

  static eq(self: [Sym, FileId, ScopeId], other: [Sym, FileId, ScopeId]): boolean {
    "use inline";
    return parts3Eq<Sym, u32, u32>(self, other, ownEq, atomEq, atomEq);
  }
}

export class OfSymAndU32AndResolutionMode {
  static hashOne(self: [Sym, FileId, ResolutionMode]): u64 {
    "use inline";
    return partsHashOne<[Sym, FileId, ResolutionMode]>(self, symAndFileIdAndResolutionModeHash);
  }

  static eq(self: [Sym, FileId, ResolutionMode], other: [Sym, FileId, ResolutionMode]): boolean {
    "use inline";
    return parts3Eq<Sym, u32, ResolutionMode>(self, other, ownEq, atomEq, resolutionModeEq);
  }
}

export class OfSymAndFileId {
  static hashOne(self: [Sym, FileId]): u64 {
    "use inline";
    return partsHashOne<[Sym, FileId]>(self, symAndFileIdHash);
  }

  static eq(self: [Sym, FileId], other: [Sym, FileId]): boolean {
    "use inline";
    return parts2Eq<Sym, u32>(self, other, ownEq, atomEq);
  }
}

export class OfSymAndSym {
  static hashOne(self: [Sym, Sym]): u64 {
    "use inline";
    return partsHashOne<[Sym, Sym]>(self, symAndSymHash);
  }

  static eq(self: [Sym, Sym], other: [Sym, Sym]): boolean {
    "use inline";
    return parts2Eq<Sym, Sym>(self, other, ownEq, ownEq);
  }
}

export class OfSymAndTypesEnumValue {
  static hashOne(self: [Sym, EnumValue]): u64 {
    "use inline";
    return partsHashOne<[Sym, EnumValue]>(self, symAndTypesEnumValueHash);
  }

  static eq(self: [Sym, EnumValue], other: [Sym, EnumValue]): boolean {
    "use inline";
    return parts2Eq<Sym, EnumValue>(self, other, ownEq, enumValueEq);
  }
}

export class OfSymAndTypesTypeId {
  static hashOne(self: [Sym, TypeId]): u64 {
    "use inline";
    return partsHashOne<[Sym, TypeId]>(self, symAndTypesTypeIdHash);
  }

  static eq(self: [Sym, TypeId], other: [Sym, TypeId]): boolean {
    "use inline";
    return parts2Eq<Sym, u32>(self, other, ownEq, atomEq);
  }
}

export class OfSymbolIdAndAtomAtom {
  static hashOne(self: [SymbolId, SemaAtom]): u64 {
    "use inline";
    return partsHashOne<[SymbolId, SemaAtom]>(self, symbolIdAndAtomHash);
  }

  static eq(self: [SymbolId, SemaAtom], other: [SymbolId, SemaAtom]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfSymbolIdAndBoolean {
  static hashOne(self: [SymbolId, boolean]): u64 {
    "use inline";
    return partsHashOne<[SymbolId, boolean]>(self, symbolIdAndBoolHash);
  }

  static eq(self: [SymbolId, boolean], other: [SymbolId, boolean]): boolean {
    "use inline";
    return parts2Eq<u32, boolean>(self, other, atomEq, boolEq);
  }
}

export class OfU32AndBuiltinId {
  static hashOne(self: [SymbolId, BuiltinId]): u64 {
    "use inline";
    return partsHashOne<[SymbolId, BuiltinId]>(self, symbolIdAndBuiltinIdHash);
  }

  static eq(self: [SymbolId, BuiltinId], other: [SymbolId, BuiltinId]): boolean {
    "use inline";
    return parts2Eq<u32, BuiltinId>(self, other, atomEq, builtinIdEq);
  }
}

export class OfSymbolIdAndMaybeAtomAtom {
  static hashOne(self: [SymbolId, SemaAtom | null]): u64 {
    "use inline";
    return partsHashOne<[SymbolId, SemaAtom | null]>(self, symbolIdAndOptionAtomHash);
  }

  static eq(self: [SymbolId, SemaAtom | null], other: [SymbolId, SemaAtom | null]): boolean {
    "use inline";
    return parts2Eq<u32, SemaAtom | null>(self, other, atomEq, optionAtomAtomEq);
  }
}

export class OfSymbolIdAndU32 {
  static hashOne(self: [SymbolId, u32]): u64 {
    "use inline";
    return partsHashOne<[SymbolId, u32]>(self, symbolIdAndU32Hash);
  }

  static eq(self: [SymbolId, u32], other: [SymbolId, u32]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfTableIdAndAtomAtom {
  static hashOne(self: [TableId, SemaAtom]): u64 {
    "use inline";
    return partsHashOne<[TableId, SemaAtom]>(self, tableIdAndAtomHash);
  }

  static eq(self: [TableId, SemaAtom], other: [TableId, SemaAtom]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfTyTypeAndTyType {
  static hashOne(self: [TypesTyType, TypesTyType]): u64 {
    "use inline";
    return partsHashOne<[TypesTyType, TypesTyType]>(self, tyTypeAndTyTypeHash);
  }

  static eq(self: [TypesTyType, TypesTyType], other: [TypesTyType, TypesTyType]): boolean {
    "use inline";
    return parts2Eq<TypesTyType, TypesTyType>(self, other, ownEq2, ownEq2);
  }
}

export class OfTypeOpAndU32 {
  static hashOne(self: [TypeOp, TypeId]): u64 {
    "use inline";
    return partsHashOne<[TypeOp, TypeId]>(self, typeOpAndTypesTypeIdHash);
  }

  static eq(self: [TypeOp, TypeId], other: [TypeOp, TypeId]): boolean {
    "use inline";
    return parts2Eq<TypeOp, u32>(self, other, typeOpEq, atomEq);
  }
}

export class OfTypedFilesPlaceAndU32AndU32 {
  static hashOne(self: [Place, u32, u32]): u64 {
    "use inline";
    return partsHashOne<[Place, u32, u32]>(self, typedFilesPlaceAndU32Hash);
  }

  static eq(self: [Place, u32, u32], other: [Place, u32, u32]): boolean {
    "use inline";
    return parts3Eq<Place, u32, u32>(self, other, placeEq, atomEq, atomEq);
  }
}

export class OfTypedFilesShapeAndU32AndU32 {
  static hashOne(self: [Shape, u32, u32]): u64 {
    "use inline";
    return partsHashOne<[Shape, u32, u32]>(self, typedFilesShapeAndU32Hash);
  }

  static eq(self: [Shape, u32, u32], other: [Shape, u32, u32]): boolean {
    "use inline";
    return parts3Eq<Shape, u32, u32>(self, other, shapeEq, atomEq, atomEq);
  }
}

export class OfU32AndU32AndMaybeU32 {
  static hashOne(self: [TypeId, SemaAtom, TypeId | null]): u64 {
    "use inline";
    return partsHashOne<[TypeId, SemaAtom, TypeId | null]>(self, typesTypeIdAndAtomAndOptionTypesTypeIdHash);
  }

  static eq(self: [TypeId, SemaAtom, TypeId | null], other: [TypeId, SemaAtom, TypeId | null]): boolean {
    "use inline";
    return parts3Eq<u32, u32, TypeId | null>(self, other, atomEq, atomEq, optionAtomAtomEq);
  }
}

export class OfTypesTypeIdAndBoolean {
  static hashOne(self: [TypeId, boolean]): u64 {
    "use inline";
    return partsHashOne<[TypeId, boolean]>(self, typesTypeIdAndBoolHash);
  }

  static eq(self: [TypeId, boolean], other: [TypeId, boolean]): boolean {
    "use inline";
    return parts2Eq<u32, boolean>(self, other, atomEq, boolEq);
  }
}

export class OfTypesTypeIdAndMapperIdAndAtomAtom {
  static hashOne(self: [TypeId, MapperId, SemaAtom]): u64 {
    "use inline";
    return partsHashOne<[TypeId, MapperId, SemaAtom]>(self, typesTypeIdAndMapperIdAndAtomHash);
  }

  static eq(self: [TypeId, MapperId, SemaAtom], other: [TypeId, MapperId, SemaAtom]): boolean {
    "use inline";
    return parts3Eq<u32, u32, u32>(self, other, atomEq, atomEq, atomEq);
  }
}

export class OfTypesTypeIdAndMapperId {
  static hashOne(self: [TypeId, MapperId]): u64 {
    "use inline";
    return partsHashOne<[TypeId, MapperId]>(self, typesTypeIdAndMapperIdHash);
  }

  static eq(self: [TypeId, MapperId], other: [TypeId, MapperId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfU32AndMaybeRefInferredFromUseMembersByName {
  static hashOne(self: [TypeId, Gc<Ref<MembersByName>> | null]): u64 {
    "use inline";
    return partsHashOne<[TypeId, Gc<Ref<MembersByName>> | null]>(self, typesTypeIdAndPtrInferredFromUseMembersByNameHash);
  }

  static eq(self: [TypeId, Gc<Ref<MembersByName>> | null], other: [TypeId, Gc<Ref<MembersByName>> | null]): boolean {
    "use inline";
    return parts2Eq<u32, Gc<Ref<MembersByName>> | null>(self, other, atomEq, ptrInferredFromUseMembersByNameEq);
  }
}

export class OfU32AndTypeQuestion {
  static hashOne(self: [TypeId, TypeQuestion]): u64 {
    "use inline";
    return partsHashOne<[TypeId, TypeQuestion]>(self, typesTypeIdAndTypeQuestionHash);
  }

  static eq(self: [TypeId, TypeQuestion], other: [TypeId, TypeQuestion]): boolean {
    "use inline";
    return parts2Eq<u32, TypeQuestion>(self, other, atomEq, typeQuestionEq);
  }
}

export class OfU32AndU32AndBooleanAndBoolean {
  static hashOne(self: [TypeId, TypeId, boolean, boolean]): u64 {
    "use inline";
    return partsHashOne<[TypeId, TypeId, boolean, boolean]>(self, typesTypeIdAndTypesTypeIdAndBoolHash);
  }

  static eq(self: [TypeId, TypeId, boolean, boolean], other: [TypeId, TypeId, boolean, boolean]): boolean {
    "use inline";
    return parts4Eq<u32, u32, boolean, boolean>(self, other, atomEq, atomEq, boolEq, boolEq);
  }
}

export class OfTypesTypeIdAndTypesTypeId {
  static hashOne(self: [TypeId, TypeId]): u64 {
    "use inline";
    return partsHashOne<[TypeId, TypeId]>(self, typesTypeIdAndTypesTypeIdHash);
  }

  static eq(self: [TypeId, TypeId], other: [TypeId, TypeId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfTypesTypeIdAndU32 {
  static hashOne(self: [TypeId, u32]): u64 {
    "use inline";
    return partsHashOne<[TypeId, u32]>(self, typesTypeIdAndU32Hash);
  }

  static eq(self: [TypeId, u32], other: [TypeId, u32]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfU32AndU8 {
  static hashOne(self: [TypeId, u8]): u64 {
    "use inline";
    return partsHashOne<[TypeId, u8]>(self, typesTypeIdAndU8Hash);
  }

  static eq(self: [TypeId, u8], other: [TypeId, u8]): boolean {
    "use inline";
    return parts2Eq<u32, u8>(self, other, atomEq, behaviorEq);
  }
}

export class OfU32AndVocabularySignatureKind {
  static hashOne(self: [TypeId, SignatureKind]): u64 {
    "use inline";
    return partsHashOne<[TypeId, SignatureKind]>(self, typesTypeIdAndVocabularySignatureKindHash);
  }

  static eq(self: [TypeId, SignatureKind], other: [TypeId, SignatureKind]): boolean {
    "use inline";
    return parts2Eq<u32, SignatureKind>(self, other, atomEq, signatureKindEq);
  }
}

export class OfU32AndAtomAtom {
  static hashOne(self: [u32, SemaAtom]): u64 {
    "use inline";
    return partsHashOne<[u32, SemaAtom]>(self, u32AndAtomHash);
  }

  static eq(self: [u32, SemaAtom], other: [u32, SemaAtom]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfU32AndBooleanAndBytes {
  static hashOne(self: [u32, boolean, Bytes]): u64 {
    "use inline";
    return partsHashOne<[u32, boolean, Bytes]>(self, u32AndBoolAndU8sHash);
  }

  static eq(self: [u32, boolean, Bytes], other: [u32, boolean, Bytes]): boolean {
    "use inline";
    return parts3Eq<u32, boolean, Bytes>(self, other, atomEq, boolEq, boxU8sEqPartialEq);
  }
}

export class OfU32AndClassScopeAnalyzerMemberKey {
  static hashOne(self: [u32, MemberKey]): u64 {
    "use inline";
    return partsHashOne<[u32, MemberKey]>(self, u32AndClassScopeAnalyzerMemberKeyHash);
  }

  static eq(self: [u32, MemberKey], other: [u32, MemberKey]): boolean {
    "use inline";
    return parts2Eq<u32, MemberKey>(self, other, atomEq, ownEq);
  }
}

export class OfU32AndFnIdAndU32AndU32 {
  static hashOne(self: [u32, FnId, u32, u32]): u64 {
    "use inline";
    return partsHashOne<[u32, FnId, u32, u32]>(self, u32AndFnIdAndU32Hash);
  }

  static eq(self: [u32, FnId, u32, u32], other: [u32, FnId, u32, u32]): boolean {
    "use inline";
    return parts4Eq<u32, u32, u32, u32>(self, other, atomEq, atomEq, atomEq, atomEq);
  }
}

export class OfU32AndFollowedKey {
  static hashOne(self: [u32, FollowedKey]): u64 {
    "use inline";
    return partsHashOne<[u32, FollowedKey]>(self, u32AndFollowedKeyHash);
  }

  static eq(self: [u32, FollowedKey], other: [u32, FollowedKey]): boolean {
    "use inline";
    return parts2Eq<u32, FollowedKey>(self, other, atomEq, followedKeyEq);
  }
}

export class OfU32AndFunctionPart {
  static hashOne(self: [u32, Part]): u64 {
    "use inline";
    return partsHashOne<[u32, Part]>(self, u32AndFunctionPartHash);
  }

  static eq(self: [u32, Part], other: [u32, Part]): boolean {
    "use inline";
    return parts2Eq<u32, Part>(self, other, atomEq, partEq);
  }
}

export class OfU32AndInstructionId {
  static hashOne(self: [u32, InstructionId]): u64 {
    "use inline";
    return partsHashOne<[u32, InstructionId]>(self, u32AndInstructionIdHash);
  }

  static eq(self: [u32, InstructionId], other: [u32, InstructionId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfU32AndNameName {
  static hashOne(self: [u32, Name]): u64 {
    "use inline";
    return partsHashOne<[u32, Name]>(self, u32AndNameHash);
  }

  static eq(self: [u32, Name], other: [u32, Name]): boolean {
    "use inline";
    return parts2Eq<u32, Name>(self, other, atomEq, ownEq2);
  }
}

export class OfU32AndMaybeSemanticSymbol {
  static hashOne(self: [u32, SemanticSymbol | null]): u64 {
    "use inline";
    return partsHashOne<[u32, SemanticSymbol | null]>(self, u32AndOptionSemanticSymbolHash);
  }

  static eq(self: [u32, SemanticSymbol | null], other: [u32, SemanticSymbol | null]): boolean {
    "use inline";
    return parts2Eq<u32, SemanticSymbol | null>(self, other, atomEq, optionSemanticSymbolEq);
  }
}

export class OfU32AndStepToPart {
  static hashOne(self: [u32, StepToPart]): u64 {
    "use inline";
    return partsHashOne<[u32, StepToPart]>(self, u32AndStepToPartHash);
  }

  static eq(self: [u32, StepToPart], other: [u32, StepToPart]): boolean {
    "use inline";
    return parts2Eq<u32, StepToPart>(self, other, atomEq, stepToPartEq);
  }
}

export class OfU32AndU32AndBoolean3 {
  static hashOne(self: [u32, u32, boolean]): u64 {
    "use inline";
    return partsHashOne<[u32, u32, boolean]>(self, u32AndBoolHash);
  }

  static eq(self: [u32, u32, boolean], other: [u32, u32, boolean]): boolean {
    "use inline";
    return parts3Eq<u32, u32, boolean>(self, other, atomEq, atomEq, boolEq);
  }
}

export class OfU32AndU323 {
  static hashOne(self: [u32, u32]): u64 {
    "use inline";
    return partsHashOne<[u32, u32]>(self, u32AndU32Hash22);
  }

  static eq(self: [u32, u32], other: [u32, u32]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfU32AndBytes {
  static hashOne(self: [u32, Bytes]): u64 {
    "use inline";
    return partsHashOne<[u32, Bytes]>(self, u32AndU8sHash);
  }

  static eq(self: [u32, Bytes], other: [u32, Bytes]): boolean {
    "use inline";
    return parts2Eq<u32, Bytes>(self, other, atomEq, boxU8sEqPartialEq);
  }
}

export class OfU32AndUsize {
  static hashOne(self: [u32, usize]): u64 {
    "use inline";
    return partsHashOne<[u32, usize]>(self, u32AndUsizeHash);
  }

  static eq(self: [u32, usize], other: [u32, usize]): boolean {
    "use inline";
    return parts2Eq<u32, usize>(self, other, atomEq, usizeEqPartialEq);
  }
}

export class OfU32AndWriterNodeShape {
  static hashOne(self: [u32, NodeShape]): u64 {
    "use inline";
    return partsHashOne<[u32, NodeShape]>(self, u32AndWriterNodeShapeHash);
  }

  static eq(self: [u32, NodeShape], other: [u32, NodeShape]): boolean {
    "use inline";
    return parts2Eq<u32, NodeShape>(self, other, atomEq, nodeShapeEq);
  }
}

export class OfU32 {
  static hashOne(self: u32): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

export class OfU64AndU64 {
  static hashOne(self: [u64, u64]): u64 {
    "use inline";
    return partsHashOne<[u64, u64]>(self, u64AndU64Hash);
  }

  static eq(self: [u64, u64], other: [u64, u64]): boolean {
    "use inline";
    return parts2Eq<u64, u64>(self, other, idEq, idEq);
  }
}

export class OfU644 {
  static hashOne(self: u64): u64 {
    "use inline";
    return partsHashOne<u64>(self, u64Hash);
  }

  static eq(self: Id, other: Id): boolean {
    "use inline";
    return idEq(self, other);
  }
}

export class OfU8AndBytes {
  static hashOne(self: [u8, Bytes]): u64 {
    "use inline";
    return partsHashOne<[u8, Bytes]>(self, u8AndU8sHash);
  }

  static eq(self: [u8, Bytes], other: [u8, Bytes]): boolean {
    "use inline";
    return parts2Eq<u8, Bytes>(self, other, behaviorEq, boxU8sEqPartialEq);
  }
}

export class OfBytesAndBoolean {
  static hashOne(self: [Bytes, boolean]): u64 {
    "use inline";
    return partsHashOne<[Bytes, boolean]>(self, u8sAndBoolHash);
  }

  static eq(self: [Bytes, boolean], other: [Bytes, boolean]): boolean {
    "use inline";
    return parts2Eq<Bytes, boolean>(self, other, boxU8sEqPartialEq, boolEq);
  }
}

export class OfBytesAndImportOrderImportKind {
  static hashOne(self: [Bytes, ImportKind]): u64 {
    "use inline";
    return partsHashOne<[Bytes, ImportKind]>(self, u8sAndImportOrderImportKindHash);
  }

  static eq(self: [Bytes, ImportKind], other: [Bytes, ImportKind]): boolean {
    "use inline";
    return parts2Eq<Bytes, ImportKind>(self, other, boxU8sEqPartialEq, importKindEq);
  }
}

export class OfBytes4 {
  static hashOne(self: Bytes): u64 {
    "use inline";
    return partsHashOne<Bytes>(self, boxU8sHash);
  }

  static eq(self: Bytes, other: Bytes): boolean {
    "use inline";
    return boxU8sEqPartialEq(self, other);
  }
}

export class OfUsizeAndU322 {
  static hashOne(self: [usize, MapperId]): u64 {
    "use inline";
    return partsHashOne<[usize, MapperId]>(self, usizeAndMapperIdHash);
  }

  static eq(self: [usize, MapperId], other: [usize, MapperId]): boolean {
    "use inline";
    return parts2Eq<usize, u32>(self, other, usizeEqPartialEq, atomEq);
  }
}

export class OfUsizeAndNameName {
  static hashOne(self: [usize, Name]): u64 {
    "use inline";
    return partsHashOne<[usize, Name]>(self, usizeAndNameHash);
  }

  static eq(self: [usize, Name], other: [usize, Name]): boolean {
    "use inline";
    return parts2Eq<usize, Name>(self, other, usizeEqPartialEq, ownEq2);
  }
}

export class OfUsizeAndBytes2 {
  static hashOne(self: [usize, Bytes]): u64 {
    "use inline";
    return partsHashOne<[usize, Bytes]>(self, usizeAndU8sHash);
  }

  static eq(self: [usize, Bytes], other: [usize, Bytes]): boolean {
    "use inline";
    return parts2Eq<usize, Bytes>(self, other, usizeEqPartialEq, boxU8sEqPartialEq);
  }
}

export class OfUsize {
  static hashOne(self: usize): u64 {
    "use inline";
    return partsHashOne<usize>(self, usizeHash);
  }

  static eq(self: usize, other: usize): boolean {
    "use inline";
    return usizeEqPartialEq(self, other);
  }

  static lt(self: usize, other: usize): boolean {
    "use inline";
    return usizeLt(self, other);
  }

  static le(self: usize, other: usize): boolean {
    "use inline";
    return usizeLe(self, other);
  }
}

export class OfValuesGlobalAndRcU8s {
  static hashOne(self: [Global, Pinned<Rc<Bytes, Bytes>>]): u64 {
    "use inline";
    return partsHashOne<[Global, Pinned<Rc<Bytes, Bytes>>]>(self, valuesGlobalAndRcU8sHash);
  }

  static eq(self: [Global, Pinned<Rc<Bytes, Bytes>>], other: [Global, Pinned<Rc<Bytes, Bytes>>]): boolean {
    "use inline";
    return parts2Eq<Global, Pinned<Rc<Bytes, Bytes>>>(self, other, globalEq, ownEqRcExecutionValue_2);
  }
}

export class OfBufAndU8 {
  static hashOne(self: [Pinned<Buf>, HostLoader]): u64 {
    "use inline";
    return partsHashOne<[Pinned<Buf>, HostLoader]>(self, vecU8AndHostLoaderHash);
  }

  static eq(self: [Pinned<Buf>, HostLoader], other: [Pinned<Buf>, HostLoader]): boolean {
    "use inline";
    return parts2Eq<Pinned<Buf>, u8>(self, other, vecU8EqPartialEq, behaviorEq);
  }
}

export class OfBufAndU32 {
  static hashOne(self: [Pinned<Buf>, u32]): u64 {
    "use inline";
    return partsHashOne<[Pinned<Buf>, u32]>(self, vecU8AndU32Hash);
  }

  static eq(self: [Pinned<Buf>, u32], other: [Pinned<Buf>, u32]): boolean {
    "use inline";
    return parts2Eq<Pinned<Buf>, u32>(self, other, vecU8EqPartialEq, atomEq);
  }
}

export class OfBuf {
  static hashOne(self: Pinned<Buf>): u64 {
    "use inline";
    return partsHashOne<Pinned<Buf>>(self, vecU8Hash);
  }

  static eq(self: Pinned<Buf>, other: Pinned<Buf>): boolean {
    "use inline";
    return vecU8EqPartialEq(self, other);
  }
}

export class OfU32AndResolutionMode {
  static hashOne(self: [SemaAtom, ResolutionMode]): u64 {
    "use inline";
    return partsHashOne<[SemaAtom, ResolutionMode]>(self, atomAndResolutionModeHash);
  }

  static eq(self: [SemaAtom, ResolutionMode], other: [SemaAtom, ResolutionMode]): boolean {
    "use inline";
    return parts2Eq<u32, ResolutionMode>(self, other, atomEq, resolutionModeEq);
  }
}

export class OfUnknown {}

export class OfFillItems {
  static len(self: Lasting<FillItem[]>): usize {
    "use inline";
    return len<Lasting<FillItem[]>>(self, dynamicBufferFillItemAsSliceLinearFifoBuffer2);
  }

  static allocSwap(dynamicBuffer: Ref<Lasting<FillItem[]>>, newSize: usize): Lasting<FillItem[]> {
    "use inline";
    return dynamicBufferAllocSwap<FillItem>(dynamicBuffer, newSize);
  }
}

export class OfQueuedEntrys {
  static len(self: Lasting<QueuedEntry[]>): usize {
    "use inline";
    return len<Lasting<QueuedEntry[]>>(self, dynamicBufferQueuedEntryAsSliceLinearFifoBuffer2);
  }

  static allocSwap(dynamicBuffer: Ref<Lasting<QueuedEntry[]>>, newSize: usize): Lasting<QueuedEntry[]> {
    "use inline";
    return dynamicBufferAllocSwap<QueuedEntry>(dynamicBuffer, newSize);
  }
}

export class OfQueuedRowss {
  static len(self: Lasting<QueuedRows[]>): usize {
    "use inline";
    return len<Lasting<QueuedRows[]>>(self, dynamicBufferQueuedRowsAsSliceLinearFifoBuffer2);
  }

  static allocSwap(dynamicBuffer: Ref<Lasting<QueuedRows[]>>, newSize: usize): Lasting<QueuedRows[]> {
    "use inline";
    return dynamicBufferAllocSwap<QueuedRows>(dynamicBuffer, newSize);
  }
}

export class OfMaybeVoids {
  static len(self: Lasting<((() => void) | null)[]>): usize {
    "use inline";
    return len<Lasting<((() => void) | null)[]>>(self, dynamicBufferTaskAsSliceLinearFifoBuffer2);
  }

  static allocSwap(dynamicBuffer: Ref<Lasting<((() => void) | null)[]>>, newSize: usize): Lasting<((() => void) | null)[]> {
    "use inline";
    return dynamicBufferAllocSwap_Task(dynamicBuffer, newSize);
  }
}

export class OfAnswersMemberNameAndBoolean {
  static hashOne(self: [AotAnswersMemberName, boolean]): u64 {
    "use inline";
    return partsHashOne<[AotAnswersMemberName, boolean]>(self, memberNameAndBoolHash);
  }

  static eq(self: [AotAnswersMemberName, boolean], other: [AotAnswersMemberName, boolean]): boolean {
    "use inline";
    return parts2Eq<AotAnswersMemberName, boolean>(self, other, answersMemberNameEq, boolEq);
  }
}

export class OfAnswersMemberNameAndObjectMemberKind {
  static hashOne(self: [AotAnswersMemberName, ObjectMemberKind]): u64 {
    "use inline";
    return partsHashOne<[AotAnswersMemberName, ObjectMemberKind]>(self, memberNameAndObjectMemberKindHash);
  }

  static eq(self: [AotAnswersMemberName, ObjectMemberKind], other: [AotAnswersMemberName, ObjectMemberKind]): boolean {
    "use inline";
    return parts2Eq<AotAnswersMemberName, ObjectMemberKind>(self, other, answersMemberNameEq, objectMemberKindEq);
  }
}

export class OfVecBufAndVecBuf {
  static hashOne(self: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>): u64 {
    "use inline";
    return partsHashOne<Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>>(self, arcVecVecU8AndVecVecU8Hash);
  }

  static eq(
    self: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>,
    other: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>,
  ): boolean {
    "use inline";
    return arcVecVecU8AndVecVecU8Eq(self, other);
  }
}

export class OfAstNodeNodeAndNameNameAndBoolean {
  static hashOne(self: [WalkNode, Name, boolean]): u64 {
    "use inline";
    return partsHashOne<[WalkNode, Name, boolean]>(self, astNodeAndNameAndBoolHash);
  }

  static eq(self: [WalkNode, Name, boolean], other: [WalkNode, Name, boolean]): boolean {
    "use inline";
    return parts3Eq<WalkNode, Name, boolean>(self, other, nodeEq, ownEq2, boolEq);
  }
}

export class OfAtomAtomAndBoolean {
  static hashOne(self: [SemaAtom, boolean]): u64 {
    "use inline";
    return partsHashOne<[SemaAtom, boolean]>(self, atomAndBoolHash);
  }

  static eq(self: [SemaAtom, boolean], other: [SemaAtom, boolean]): boolean {
    "use inline";
    return parts2Eq<u32, boolean>(self, other, atomEq, boolEq);
  }
}

export class OfU32AndU32AndU32AndMaybeU32 {
  static hashOne(self: [SemaAtom, u32, SemaAtom, FileId | null]): u64 {
    "use inline";
    return partsHashOne<[SemaAtom, u32, SemaAtom, FileId | null]>(self, atomAndU32AndAtomAndOptionFileIdHash);
  }

  static eq(self: [SemaAtom, u32, SemaAtom, FileId | null], other: [SemaAtom, u32, SemaAtom, FileId | null]): boolean {
    "use inline";
    return parts4Eq<u32, u32, u32, FileId | null>(self, other, atomEq, atomEq, atomEq, optionAtomAtomEq);
  }
}

export class OfBooleanAndBytes {
  static hashOne(self: [boolean, Bytes]): u64 {
    "use inline";
    return partsHashOne<[boolean, Bytes]>(self, boolAndU8sHash);
  }

  static eq(self: [boolean, Bytes], other: [boolean, Bytes]): boolean {
    "use inline";
    return parts2Eq<boolean, Bytes>(self, other, boolEq, boxU8sEqPartialEq);
  }
}

export class OfBuiltinIdAndU32 {
  static hashOne(self: [BuiltinId, SemaAtom]): u64 {
    "use inline";
    return partsHashOne<[BuiltinId, SemaAtom]>(self, builtinIdAndAtomHash);
  }

  static eq(self: [BuiltinId, SemaAtom], other: [BuiltinId, SemaAtom]): boolean {
    "use inline";
    return parts2Eq<BuiltinId, u32>(self, other, builtinIdEq, atomEq);
  }
}

export class OfU32AndVecRcU8s {
  static hashOne(self: [CallId, Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>]): u64 {
    "use inline";
    return partsHashOne<[CallId, Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>]>(self, callIdAndVecRcU8sHash);
  }

  static eq(self: [CallId, Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>], other: [CallId, Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>]): boolean {
    "use inline";
    return parts2Eq<u32, Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>>(self, other, atomEq, vecRcU8sEq);
  }
}

export class OfCowU8sAndU8 {
  static hashOne(self: [Cow<Bytes, Pinned<Buf>>, HostLoader]): u64 {
    "use inline";
    return partsHashOne<[Cow<Bytes, Pinned<Buf>>, HostLoader]>(self, cowU8sAndHostLoaderHash);
  }

  static eq(self: [Cow<Bytes, Pinned<Buf>>, HostLoader], other: [Cow<Bytes, Pinned<Buf>>, HostLoader]): boolean {
    "use inline";
    return parts2Eq<Cow<Bytes, Pinned<Buf>>, u8>(self, other, cowU8sEqPartialEq, behaviorEq);
  }
}

export class OfDeclClassAndMemberAccessValue {
  static hashOne(self: [Class, MemberAccessValue]): u64 {
    "use inline";
    return partsHashOne<[Class, MemberAccessValue]>(self, declClassAndMemberAccessValueHash);
  }

  static eq(self: [Class, MemberAccessValue], other: [Class, MemberAccessValue]): boolean {
    "use inline";
    return parts2Eq<Class, MemberAccessValue>(self, other, ownEq2, memberAccessValueEq);
  }
}

export class OfExprIdAndExprId {
  static hashOne(self: [ExprId, ExprId]): u64 {
    "use inline";
    return partsHashOne<[ExprId, ExprId]>(self, exprIdAndExprIdHash);
  }

  static eq(self: [ExprId, ExprId], other: [ExprId, ExprId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfExprIdAndBytes {
  static hashOne(self: [ExprId, Bytes]): u64 {
    "use inline";
    return partsHashOne<[ExprId, Bytes]>(self, exprIdAndU8sHash);
  }

  static eq(self: [ExprId, Bytes], other: [ExprId, Bytes]): boolean {
    "use inline";
    return parts2Eq<u32, Bytes>(self, other, atomEq, boxU8sEqPartialEq);
  }
}

export class OfU32AndExportedItem {
  static hashOne(self: [FileId, ExportedItem]): u64 {
    "use inline";
    return partsHashOne<[FileId, ExportedItem]>(self, fileIdAndExportedItemHash);
  }

  static eq(self: [FileId, ExportedItem], other: [FileId, ExportedItem]): boolean {
    "use inline";
    return parts2Eq<u32, ExportedItem>(self, other, atomEq, exportedItemEq);
  }
}

export class OfU32AndU32s {
  static hashOne(self: [FileId, Lasting<FileId[]>]): u64 {
    "use inline";
    return partsHashOne<[FileId, Lasting<FileId[]>]>(self, fileIdAndFileIdsHash);
  }

  static eq(self: [FileId, Lasting<FileId[]>], other: [FileId, Lasting<FileId[]>]): boolean {
    "use inline";
    return parts2Eq<u32, Lasting<FileId[]>>(self, other, atomEq, atomAtomsEq);
  }
}

export class OfU32AndLeftOutDeclaration {
  static hashOne(self: [FileId, Declaration]): u64 {
    "use inline";
    return partsHashOne<[FileId, Declaration]>(self, fileIdAndLeftOutDeclarationHash);
  }

  static eq(self: [FileId, Declaration], other: [FileId, Declaration]): boolean {
    "use inline";
    return parts2Eq<u32, Declaration>(self, other, atomEq, declarationEq);
  }
}

export class OfU32AndModuleRef {
  static hashOne(self: [FileId, ModuleRef]): u64 {
    "use inline";
    return partsHashOne<[FileId, ModuleRef]>(self, fileIdAndModuleRefHash);
  }

  static eq(self: [FileId, ModuleRef], other: [FileId, ModuleRef]): boolean {
    "use inline";
    return parts2Eq<u32, ModuleRef>(self, other, atomEq, moduleRefEq);
  }
}

export class OfFileIdAndPatId {
  static hashOne(self: [FileId, PatId]): u64 {
    "use inline";
    return partsHashOne<[FileId, PatId]>(self, fileIdAndPatIdHash);
  }

  static eq(self: [FileId, PatId], other: [FileId, PatId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfFileIdAndSyntheticExportId {
  static hashOne(self: [FileId, SyntheticExportId]): u64 {
    "use inline";
    return partsHashOne<[FileId, SyntheticExportId]>(self, fileIdAndSyntheticExportIdHash);
  }

  static eq(self: [FileId, SyntheticExportId], other: [FileId, SyntheticExportId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfFileIdAndU32AndFileId {
  static hashOne(self: [FileId, u32, FileId]): u64 {
    "use inline";
    return partsHashOne<[FileId, u32, FileId]>(self, fileIdAndU32AndFileIdHash);
  }

  static eq(self: [FileId, u32, FileId], other: [FileId, u32, FileId]): boolean {
    "use inline";
    return parts3Eq<u32, u32, u32>(self, other, atomEq, atomEq, atomEq);
  }
}

export class OfFileIdAndVarDeclId {
  static hashOne(self: [FileId, VarDeclId]): u64 {
    "use inline";
    return partsHashOne<[FileId, VarDeclId]>(self, fileIdAndVarDeclIdHash);
  }

  static eq(self: [FileId, VarDeclId], other: [FileId, VarDeclId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfU32AndVecBooleanAndMaybeRcU8s {
  static hashOne(self: [FnId, Pinned<Vec<[boolean, Pinned<Rc<Bytes, Bytes>> | null]>>]): u64 {
    "use inline";
    return partsHashOne<[FnId, Pinned<Vec<[boolean, Pinned<Rc<Bytes, Bytes>> | null]>>]>(self, fnIdAndVecBoolAndOptionRcU8sHash);
  }

  static eq(
    self: [FnId, Pinned<Vec<[boolean, Pinned<Rc<Bytes, Bytes>> | null]>>],
    other: [FnId, Pinned<Vec<[boolean, Pinned<Rc<Bytes, Bytes>> | null]>>],
  ): boolean {
    "use inline";
    return parts2Eq<u32, Pinned<Vec<[boolean, Pinned<Rc<Bytes, Bytes>> | null]>>>(self, other, atomEq, vecBoolAndOptionRcU8sEq);
  }
}

export class OfIdentifierIdAndBoolean {
  static hashOne(self: [IdentifierId, boolean]): u64 {
    "use inline";
    return partsHashOne<[IdentifierId, boolean]>(self, identifierIdAndBoolHash);
  }

  static eq(self: [IdentifierId, boolean], other: [IdentifierId, boolean]): boolean {
    "use inline";
    return parts2Eq<u32, boolean>(self, other, atomEq, boolEq);
  }
}

export class OfModuleRefAndU32AndU32 {
  static hashOne(self: [ModuleRef, SemaAtom, SemaAtom]): u64 {
    "use inline";
    return partsHashOne<[ModuleRef, SemaAtom, SemaAtom]>(self, moduleRefAndAtomHash2);
  }

  static eq(self: [ModuleRef, SemaAtom, SemaAtom], other: [ModuleRef, SemaAtom, SemaAtom]): boolean {
    "use inline";
    return parts3Eq<ModuleRef, u32, u32>(self, other, moduleRefEq, atomEq, atomEq);
  }
}

export class OfModuleRefAndModuleRef {
  static hashOne(self: [ModuleRef, ModuleRef]): u64 {
    "use inline";
    return partsHashOne<[ModuleRef, ModuleRef]>(self, moduleRefAndModuleRefHash);
  }

  static eq(self: [ModuleRef, ModuleRef], other: [ModuleRef, ModuleRef]): boolean {
    "use inline";
    return parts2Eq<ModuleRef, ModuleRef>(self, other, moduleRefEq, moduleRefEq);
  }
}

export class OfNameNameAndNameName {
  static hashOne(self: [Name, Name]): u64 {
    "use inline";
    return partsHashOne<[Name, Name]>(self, nameAndNameHash);
  }

  static eq(self: [Name, Name], other: [Name, Name]): boolean {
    "use inline";
    return parts2Eq<Name, Name>(self, other, ownEq2, ownEq2);
  }
}

export class OfMaybeImportExportMapFactsAndBooleanAndMaybeB {
  static hashOne(self: [[Pinned<Facts> | null, boolean], Bytes | null]): u64 {
    "use inline";
    return partsHashOne<[[Pinned<Facts> | null, boolean], Bytes | null]>(self, ptrImportExportMapFactsAndBoolAndOptionU8sHash);
  }

  static eq(self: [[Pinned<Facts> | null, boolean], Bytes | null], other: [[Pinned<Facts> | null, boolean], Bytes | null]): boolean {
    "use inline";
    return parts2Eq<[Pinned<Facts> | null, boolean], Bytes | null>(self, other, ptrImportExportMapFactsAndBoolEqPartialEq2, optionU8sEq);
  }
}

export class OfMaybeTypesPropAndU32 {
  static hashOne(self: [Pinned<Prop> | null, MapperId]): u64 {
    "use inline";
    return partsHashOne<[Pinned<Prop> | null, MapperId]>(self, ptrTypesPropAndMapperIdHash);
  }

  static eq(self: [Pinned<Prop> | null, MapperId], other: [Pinned<Prop> | null, MapperId]): boolean {
    "use inline";
    return parts2Eq<Pinned<Prop> | null, u32>(self, other, ptrTypesPropEq, atomEq);
  }
}

export class OfSigIdAndU32 {
  static hashOne(self: [SigId, u32]): u64 {
    "use inline";
    return partsHashOne<[SigId, u32]>(self, sigIdAndU32Hash);
  }

  static eq(self: [SigId, u32], other: [SigId, u32]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfVecTypesTypeId {
  static hashOne(self: Pinned<Vec<TypeId>>): u64 {
    "use inline";
    return partsHashOne<Pinned<Vec<TypeId>>>(self, smallVecTypesTypeIds2Hash);
  }

  static eq(self: Pinned<Vec<TypeId>>, other: Pinned<Vec<TypeId>>): boolean {
    "use inline";
    return smallVecTypesTypeIds2Eq(self, other);
  }
}

export class OfString3 {
  static hashOne(self: string): u64 {
    "use inline";
    return partsHashOne<string>(self, strHash);
  }

  static eq(self: string, other: string): boolean {
    "use inline";
    return strEqPartialEq(self, other);
  }
}

export class OfSymAndPropFlags {
  static hashOne(self: [Sym, PropFlags]): u64 {
    "use inline";
    return partsHashOne<[Sym, PropFlags]>(self, symAndPropFlagsHash);
  }

  static eq(self: [Sym, PropFlags], other: [Sym, PropFlags]): boolean {
    "use inline";
    return parts2Eq<Sym, u32>(self, other, ownEq, atomEq);
  }
}

export class OfU32AndU32AndU16 {
  static hashOne(self: [TypeId, TypeId, u16]): u64 {
    "use inline";
    return partsHashOne<[TypeId, TypeId, u16]>(self, typesTypeIdAndTypesTypeIdAndU16Hash);
  }

  static eq(self: [TypeId, TypeId, u16], other: [TypeId, TypeId, u16]): boolean {
    "use inline";
    return parts3Eq<u32, u32, u16>(self, other, atomEq, atomEq, architectureEq);
  }
}

export class OfU32AndExprIdAndBoolean {
  static hashOne(self: [u32, ExprId, boolean]): u64 {
    "use inline";
    return partsHashOne<[u32, ExprId, boolean]>(self, u32AndExprIdAndBoolHash);
  }

  static eq(self: [u32, ExprId, boolean], other: [u32, ExprId, boolean]): boolean {
    "use inline";
    return parts3Eq<u32, u32, boolean>(self, other, atomEq, atomEq, boolEq);
  }
}

export class OfU32AndFnIdAndFnId {
  static hashOne(self: [u32, FnId, FnId]): u64 {
    "use inline";
    return partsHashOne<[u32, FnId, FnId]>(self, u32AndFnIdHash);
  }

  static eq(self: [u32, FnId, FnId], other: [u32, FnId, FnId]): boolean {
    "use inline";
    return parts3Eq<u32, u32, u32>(self, other, atomEq, atomEq, atomEq);
  }
}

export class OfU32AndIncomingAndU32 {
  static hashOne(self: [u32, Incoming, u32]): u64 {
    "use inline";
    return partsHashOne<[u32, Incoming, u32]>(self, u32AndIncomingAndU32Hash);
  }

  static eq(self: [u32, Incoming, u32], other: [u32, Incoming, u32]): boolean {
    "use inline";
    return parts3Eq<u32, Incoming, u32>(self, other, atomEq, incomingEq, atomEq);
  }
}

export class OfU32AndSymbolId {
  static hashOne(self: [u32, SymbolId]): u64 {
    "use inline";
    return partsHashOne<[u32, SymbolId]>(self, u32AndSymbolIdHash);
  }

  static eq(self: [u32, SymbolId], other: [u32, SymbolId]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfBytesAndBooleanAndCowU8s {
  static hashOne(self: [Bytes, boolean, Cow<Bytes, Pinned<Buf>>]): u64 {
    "use inline";
    return partsHashOne<[Bytes, boolean, Cow<Bytes, Pinned<Buf>>]>(self, u8sAndBoolAndCowU8sHash);
  }

  static eq(self: [Bytes, boolean, Cow<Bytes, Pinned<Buf>>], other: [Bytes, boolean, Cow<Bytes, Pinned<Buf>>]): boolean {
    "use inline";
    return parts3Eq<Bytes, boolean, Cow<Bytes, Pinned<Buf>>>(self, other, boxU8sEqPartialEq, boolEq, cowU8sEqPartialEq);
  }
}

export class OfBytesAndBytes {
  static hashOne(self: [Bytes, Bytes]): u64 {
    "use inline";
    return partsHashOne<[Bytes, Bytes]>(self, u8sAndU8sHash);
  }

  static eq(self: [Bytes, Bytes], other: [Bytes, Bytes]): boolean {
    "use inline";
    return parts2Eq<Bytes, Bytes>(self, other, boxU8sEqPartialEq, boxU8sEqPartialEq);
  }
}

export class OfUsizeAndBytes3 {
  static hashOne(self: [usize, Bytes]): u64 {
    "use inline";
    return partsHashOne<[usize, Bytes]>(self, usizeAndBoxU8sHash);
  }

  static eq(self: [usize, Bytes], other: [usize, Bytes]): boolean {
    "use inline";
    return parts2Eq<usize, Bytes>(self, other, usizeEqPartialEq, boxU8sEqPartialEq);
  }
}

export class OfUsizeAndFlowId {
  static hashOne(self: [usize, FlowId]): u64 {
    "use inline";
    return partsHashOne<[usize, FlowId]>(self, usizeAndFlowIdHash);
  }

  static eq(self: [usize, FlowId], other: [usize, FlowId]): boolean {
    "use inline";
    return parts2Eq<usize, u32>(self, other, usizeEqPartialEq, atomEq);
  }
}

export class OfUsizeAndU323 {
  static hashOne(self: [usize, u32]): u64 {
    "use inline";
    return partsHashOne<[usize, u32]>(self, usizeAndU32Hash);
  }

  static eq(self: [usize, u32], other: [usize, u32]): boolean {
    "use inline";
    return parts2Eq<usize, u32>(self, other, usizeEqPartialEq, atomEq);
  }
}

export class OfUsizeAndU64 {
  static hashOne(self: [usize, u64]): u64 {
    "use inline";
    return partsHashOne<[usize, u64]>(self, usizeAndU64Hash);
  }

  static eq(self: [usize, u64], other: [usize, u64]): boolean {
    "use inline";
    return parts2Eq<usize, u64>(self, other, usizeEqPartialEq, idEq);
  }
}

export class OfUsizeAndUsize {
  static hashOne(self: [usize, usize]): u64 {
    "use inline";
    return partsHashOne<[usize, usize]>(self, usizeAndUsizeHash);
  }

  static eq(self: [usize, usize], other: [usize, usize]): boolean {
    "use inline";
    return parts2Eq<usize, usize>(self, other, usizeEqPartialEq, usizeEqPartialEq);
  }

  static lt(self: [usize, usize], other: [usize, usize]): boolean {
    "use inline";
    return reverseUsizeAndUsizeLt(self, other);
  }

  static le(self: [usize, usize], other: [usize, usize]): boolean {
    "use inline";
    return reverseUsizeAndUsizeLe(self, other);
  }
}

export class OfVecSpanSpanAndCowStr {
  static hashOne(self: Pinned<Vec<[Span, Cow<string, string>]>>): u64 {
    "use inline";
    return partsHashOne<Pinned<Vec<[Span, Cow<string, string>]>>>(self, vecSpanSpanAndCowStrHash);
  }

  static eq(self: Pinned<Vec<[Span, Cow<string, string>]>>, other: Pinned<Vec<[Span, Cow<string, string>]>>): boolean {
    "use inline";
    return vecSpanSpanAndCowStrEq(self, other);
  }
}

export class OfBufAndI64 {
  static hashOne(self: [Pinned<Buf>, i64]): u64 {
    "use inline";
    return partsHashOne<[Pinned<Buf>, i64]>(self, vecU8AndI64Hash);
  }

  static eq(self: [Pinned<Buf>, i64], other: [Pinned<Buf>, i64]): boolean {
    "use inline";
    return parts2Eq<Pinned<Buf>, i64>(self, other, vecU8EqPartialEq, i64Eq);
  }
}

export class OfBufAndMaybeUsize {
  static hashOne(self: [Pinned<Buf>, usize | null]): u64 {
    "use inline";
    return partsHashOne<[Pinned<Buf>, usize | null]>(self, vecU8AndOptionUsizeHash);
  }

  static eq(self: [Pinned<Buf>, usize | null], other: [Pinned<Buf>, usize | null]): boolean {
    "use inline";
    return parts2Eq<Pinned<Buf>, usize | null>(self, other, vecU8EqPartialEq, optionUsizeEq);
  }
}

export class OfBufAndU32AndBooleanAndBoolean {
  static hashOne(self: [Pinned<Buf>, u32, boolean, boolean]): u64 {
    "use inline";
    return partsHashOne<[Pinned<Buf>, u32, boolean, boolean]>(self, vecU8AndU32AndBoolHash);
  }

  static eq(self: [Pinned<Buf>, u32, boolean, boolean], other: [Pinned<Buf>, u32, boolean, boolean]): boolean {
    "use inline";
    return parts4Eq<Pinned<Buf>, u32, boolean, boolean>(self, other, vecU8EqPartialEq, atomEq, boolEq, boolEq);
  }
}

export class OfBufAndBytes {
  static hashOne(self: [Pinned<Buf>, Bytes]): u64 {
    "use inline";
    return partsHashOne<[Pinned<Buf>, Bytes]>(self, vecU8AndU8sHash);
  }

  static eq(self: [Pinned<Buf>, Bytes], other: [Pinned<Buf>, Bytes]): boolean {
    "use inline";
    return parts2Eq<Pinned<Buf>, Bytes>(self, other, vecU8EqPartialEq, boxU8sEqPartialEq);
  }
}

export class OfBufAndBuf {
  static hashOne(self: [Pinned<Buf>, Pinned<Buf>]): u64 {
    "use inline";
    return partsHashOne<[Pinned<Buf>, Pinned<Buf>]>(self, vecU8AndVecU8Hash);
  }

  static eq(self: [Pinned<Buf>, Pinned<Buf>], other: [Pinned<Buf>, Pinned<Buf>]): boolean {
    "use inline";
    return parts2Eq<Pinned<Buf>, Pinned<Buf>>(self, other, vecU8EqPartialEq, vecU8EqPartialEq);
  }
}

export class OfU8 {
  static low(self: u8): u8 {
    "use inline";
    return u8Low(self);
  }

  static WIDE(): boolean {
    "use inline";
    return u8WIDE();
  }

  static bytes(self: Bytes): Bytes {
    "use inline";
    return self;
  }

  static fromBytes(self: Bytes): Bytes {
    "use inline";
    return self;
  }

  static fromU16(given: u16): u8 {
    "use inline";
    return fromU16(given);
  }

  static ascii(self: u8): u8 {
    "use inline";
    return u8Ascii(self);
  }

  static KEY_TEXT(): Bytes {
    "use inline";
    return u8KEYTEXT();
  }

  static KEY_COMMENT(): Bytes {
    "use inline";
    return u8KEYCOMMENT();
  }

  static KEY_TARGET(): Bytes {
    "use inline";
    return u8KEYTARGET();
  }

  static KEY_DATA(): Bytes {
    "use inline";
    return u8KEYDATA();
  }

  static KEY_NAME(): Bytes {
    "use inline";
    return u8KEYNAME();
  }

  static KEY_ATTRIBUTES(): Bytes {
    "use inline";
    return u8KEYATTRIBUTES();
  }

  static KEY_CHILDREN(): Bytes {
    "use inline";
    return u8KEYCHILDREN();
  }
}

export class OfU163 {
  static lookupName(key: Bytes): u16 | null {
    "use inline";
    return operatingSystemLookupName(key);
  }

  static ALL_VALUE(): 510 {
    "use inline";
    return operatingSystemALLVALUE();
  }

  static ALL(): 510 {
    "use inline";
    return operatingSystemALL();
  }
}

export class OfI32 {
  static from2_2(self: u8): i32 {
    "use inline";
    return i32From(self);
  }

  static bitor(self: i32, other: i32): i32 {
    "use inline";
    return i32Bitor(self, other);
  }

  static shl(self: i32, other: u32): i32 {
    "use inline";
    return i32Shl(self, other);
  }

  static lt(self: i32, other: i32): boolean {
    "use inline";
    return i32Lt(self, other);
  }

  static gt(self: i32, other: i32): boolean {
    "use inline";
    return i32Gt(self, other);
  }
}

export class OfF322 {
  static intoCalc(self: f32): Calc<f32> {
    "use inline";
    return intoCalc(self);
  }

  static addInternal(self: f32, rhs: f32): f32 {
    "use inline";
    return addInternal(self, rhs);
  }

  static fromCalc(c: Calc<f32>, input: Pinned<Parser>): f32 {
    "use inline";
    return fromCalc(c, input);
  }

  static trySign(self: f32): f32 | null {
    "use inline";
    return trySign(self);
  }

  static tryMap(self: f32, mapFn: (a: f32) => f32): f32 | null {
    "use inline";
    return tryMap(self, mapFn);
  }

  static mulF32(self: f32, rhs: f32): f32 {
    "use inline";
    return mulF32(self, rhs);
  }

  static tryFromAngle(angle: Angle): f32 | null {
    "use inline";
    return tryFromAngle(angle);
  }

  static parse(input: Pinned<Parser>): f32 {
    "use inline";
    return f32Parse(input);
  }

  static tryOpTo(self: f32, rhs: f32, ctx: true, opFn: (a: true, b: f32, c: f32) => Angle): Angle | null {
    "use inline";
    return tryOpTo(self, rhs, ctx, opFn);
  }

  static partialCmp(self: f32, rhs: f32): int | null {
    "use inline";
    return partialCmp(self, rhs);
  }

  static tryOp(self: f32, rhs: f32, ctx: RoundingStrategy, opFn: (a: RoundingStrategy, b: f32, c: f32) => f32): f32 | null {
    "use inline";
    return tryOp(self, rhs, ctx, opFn);
  }
}

export class OfF323 {
  static tryOp(self: f32, rhs: f32, ctx: true, opFn: (a: true, b: f32, c: f32) => f32): f32 | null {
    "use inline";
    return tryOp_UnitFn(self, rhs, ctx, opFn);
  }
}

export class OfExprIdAndMaybeSemaNodeNode {
  static hashOne(self: [ExprId, SemaNodeNode | null]): u64 {
    "use inline";
    return partsHashOne<[ExprId, SemaNodeNode | null]>(self, exprIdAndOptionSemaNodeNodeHashHash2);
  }

  static eq(self: [ExprId, SemaNodeNode | null], other: [ExprId, SemaNodeNode | null]): boolean {
    "use inline";
    return parts2Eq<u32, SemaNodeNode | null>(self, other, atomEq, optionAtomAtomEq);
  }
}

export class OfBufAndBufAndBuf {
  static hashOne(self: [[Pinned<Buf>, Pinned<Buf>], Pinned<Buf>]): u64 {
    "use inline";
    return partsHashOne<[[Pinned<Buf>, Pinned<Buf>], Pinned<Buf>]>(self, vecU8AndVecU8AndVecU8HashHash2);
  }

  static eq(self: [[Pinned<Buf>, Pinned<Buf>], Pinned<Buf>], other: [[Pinned<Buf>, Pinned<Buf>], Pinned<Buf>]): boolean {
    "use inline";
    return parts2Eq<[Pinned<Buf>, Pinned<Buf>], Pinned<Buf>>(self, other, vecU8AndVecU8EqPartialEq2, vecU8EqPartialEq);
  }
}

export class OfFileIdAndU32 {
  static hashOne(self: [FileId, u32]): u64 {
    "use inline";
    return partsHashOne<[FileId, u32]>(self, fileIdAndU32HashHash2);
  }

  static eq(self: [FileId, u32], other: [FileId, u32]): boolean {
    "use inline";
    return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
  }
}

export class OfU32AndBooleanAndBoolean {
  static hashOne(self: [SymbolId, boolean, boolean]): u64 {
    "use inline";
    return partsHashOne<[SymbolId, boolean, boolean]>(self, symbolIdAndBoolAndBoolHashHash2);
  }

  static eq(self: [SymbolId, boolean, boolean], other: [SymbolId, boolean, boolean]): boolean {
    "use inline";
    return parts3Eq<u32, boolean, boolean>(self, other, atomEq, boolEq, boolEq);
  }
}
