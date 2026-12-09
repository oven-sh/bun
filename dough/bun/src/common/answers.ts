"use on demand";
import { Buf, bytesOf32, bytesOf64, listed, orderOfBytes, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame } from "../../rust/bytes.ts";
import { Ref, orderOf } from "../../rust/core.ts";
import { orderOfOptions, orderOfTexts } from "../../rust/formatting.ts";
import { usizeOf, usizeOfInt } from "../../rust/integers.ts";
import { identityOf } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { Vec, isSameList, isSameSlice, orderOfAll, vecOf } from "../../rust/vec.ts";
import { Wide, bytesOf128 } from "../../rust/wide.ts";
import { bitOf, i64, int, u64, wrapI64, wrapU64 } from "dough";
import {
  IdHasher,
  _8InternalBitFlagsHash_FxHasher,
  codeImportFormHash_45,
  codeImportKindHash_24,
  declHash_126,
  declarationHash_10,
  entryPointKindCmp,
  enumValueHash_368,
  equalsCondition,
  equalsFlow,
  equalsHeld,
  equalsValue,
  exportedItemHash_2238,
  fileWriterWrite,
  followedKeyHash_709,
  globalHash_12,
  importKindHash_75,
  incomingHash_55,
  indexComponentHash,
  listHolderHash_55,
  meaningHash_50,
  memberAccessValueHash_13,
  memberNameHash_197,
  memberNameHash_364,
  modulePhaseEq,
  modulePhaseHash_177,
  moduleRefHash_40,
  namedHash_149,
  needsCmp,
  nodeHash as nodeNodeHash,
  nodeShapeHash_221,
  objectMemberKindHash_221,
  optionProvenanceKeyHash,
  optionSemanticSymbolHash,
  orderCmp_1359,
  partHash_49,
  passedHash_119,
  placeHash_24,
  pluginHash_123,
  propSourceHash_729,
  ptrImportExportMapFactsEq,
  ptrImportExportMapFactsHash,
  ptrInferredFromUseUsageHash,
  ptrTypesPropHash,
  queryHash_1348,
  reductionHash_173,
  refEq,
  refHash as astRefHash,
  shapeHash_79,
  signatureKindHash_353,
  stepToPartHash_1150,
  storePlaceHash_25,
  stringHashMapKeyHash,
  symbolIdCmp as bindSymbolIdCmp,
  thisOwnerCmp,
  typeKeyHash_1581,
  typeOpHash_464,
  typeQuestionHash_715,
  undescribedDefault as cachedStructureUndescribedDefault,
  whenHash_51,
} from "../ahead.ts";
import type { ExportedItem } from "../aot/compile/program-reach.ts";
import type { CallScope } from "../aot/load/copied-factories.ts";
import type { Global } from "../aot/load/known-evaluations/values.ts";
import type { ListHolder, NodeShape } from "../aot/load/react-compiler/writer.ts";
import type { EntryPointKind } from "../aot/load/sources.ts";
import type { Declaration } from "../aot/lower/module/left-out.ts";
import type { SyntheticExportId } from "../aot/modules/bindings.ts";
import type { FailureOrder } from "../aot/modules/failures.ts";
import type { ModuleRef } from "../aot/modules/plan.ts";
import type { AstRef } from "../ast/index.ts";
import { Loader } from "../ast/loader.ts";
import type { PendingDeferredLoad } from "../bundler/aot/plugins.ts";
import type { CrossChunkImportItem, ImportConditionsRef } from "../bundler/chunk.ts";
import type { OutputFile } from "../bundler/output-file.ts";
import { type BuiltinId, builtinIdHash_10 } from "../codegen/aot-builtin-ids.ts";
import { type ImportPhase, importPhaseHash_3179 } from "../codegen/aot-schema.ts";
import { copied64U32 } from "./members.ts";
import { ownCmp2, ownEq, ownHash2, throughhash2_void } from "./traits.ts";
import type { Part } from "../format/js/settled/emit/function.ts";
import type { Owner } from "../format/json/parser.ts";
import type { Architecture, Behavior } from "../install-types/resolver-hooks.ts";
import type { TaskCallbackContext } from "../install/index.ts";
import type { Id } from "../install/package-manager-task.ts";
import type { Patch } from "../install/pnpm.ts";
import type { ModulePhase, StringID } from "../js-printer/index.ts";
import type { Class as AstDeclClass } from "../lint/ast/decl.ts";
import type { Expr as AstExprExpr } from "../lint/ast/expr.ts";
import type { Name as AstNameName } from "../lint/ast/name.ts";
import type { Node as WalkNode } from "../lint/ast/walk.ts";
import type { Needs } from "../lint/driver/run.ts";
import type { Facts } from "../lint/plugins/import-export-map.ts";
import type { When } from "../lint/plugins/import-export-record.ts";
import type { ImportKind } from "../lint/plugins/rules/import-order.ts";
import type { Named } from "../lint/react-compiler/convert.ts";
import type { Plugin } from "../lint/rule.ts";
import type { Scope as LintSemanticScope, SemanticSymbol } from "../lint/semantic/index.ts";
import type { Span as LintSpanSpan } from "../lint/span.ts";
import type { Type as TypesTyType } from "../lint/types/ty.ts";
import type { MemberKey } from "../lint/utils/ts-scope/class-scope-analyzer.ts";
import type { MemberAccessValue } from "../lint/utils/ts-utils/member-access.ts";
import { type Cow, cowDeref2, cowU8sHash } from "../model/alloc/borrow.ts";
import { Rc } from "../model/alloc/rcs/rc.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../model/rustc-hash.ts";
import { DefaultHasher, type RandomState } from "../model/std/hash/random.ts";
import type { RefPtr } from "../ptr/index.ts";
import type { IdentifierId, InstructionId, Type as HirType } from "../react-compiler/hir/index.ts";
import type { PackedValue, ValueSet } from "../react-compiler/inference/infer-mutation-aliasing-effects.ts";
import type { Incoming } from "../react-compiler/inference/infer-mutation-aliasing-ranges.ts";
import type { RefAccessRefType, RefAccessType } from "../react-compiler/validation/validate-no-ref-access-in-render.ts";
import type { OutdatedPackage } from "../runtime/cli/update-interactive-command.ts";
import type { SemaAtom } from "../sema/atom.ts";
import type { Decl, FlowId, ScopeId as SemaBindScopeId, SymbolId, TableId } from "../sema/bind/index.ts";
import type { MemberName as AotAnswersMemberName, ObjectMemberKind, PositionTypes } from "../sema/check/aot/answers.ts";
import type { StorePlace } from "../sema/check/aot/class-shape.ts";
import type { ThisOwner } from "../sema/check/aot/class-stores.ts";
import type { MembersByName, StepToPart, Usage } from "../sema/check/aot/inferred-from-use.ts";
import type { TypeQuestion } from "../sema/check/aot/kept-answers.ts";
import type { CycleCommit } from "../sema/check/commit.ts";
import type { Enclosing } from "../sema/check/enclosing-declaration.ts";
import type { Passed } from "../sema/check/errors.ts";
import type { Meaning } from "../sema/check/errors-declaration-emit.ts";
import type { ReducedLabels } from "../sema/check/flow.ts";
import type { Query } from "../sema/check/index.ts";
import type { SignatureKind, TypeOp } from "../sema/check/services/vocabulary.ts";
import type { Reported } from "../sema/check/sink.ts";
import type { Reduction } from "../sema/check/unions.ts";
import type { ModuleTypes, Order, Place, Shape } from "../sema/driver/typed-files.ts";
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
  exprIdCmp as hirExprIdCmp,
  fnIdCmp as hirFnIdCmp,
  resolutionModeHash_2272,
} from "../sema/hir.ts";
import type { Condition, FollowedKey, Held, MemberName as ImportSitesAlternativesMemberName } from "../sema/import-sites/alternatives.ts";
import type {
  ExecutionObject,
  ExecutionValue,
  Flow as AlternativesExecutionFlow,
  State,
} from "../sema/import-sites/alternatives/execution.ts";
import type { Node as SemaNodeNode } from "../sema/node.ts";
import type { FileId, Sym } from "../sema/program.ts";
import { type HostLoader, hostLoaderCmp } from "../sema/program/code-graph.ts";
import type { CodeImportForm, CodeImportKind } from "../sema/resolve/code.ts";
import type {
  ContentHash,
  EnumValue,
  IndexComponent,
  MapperId,
  Prop as SemaTypesProp,
  PropFlags,
  PropSource,
  ProvenanceKey,
  SigId,
  SigParam,
  TypeId,
  TypeKey,
} from "../sema/types.ts";
import type { Placeholders } from "../sema/util/memory.ts";
import type { SemverStringString } from "../semver/index.ts";
import type { MySQLStatement } from "../sql-jsc/mysql/my-sqlstatement.ts";
import type { ColumnFlags } from "../sql/mysql/protocol/column-definition41.ts";
import type { Statement } from "../sql/postgres/pipeline.ts";
import type { FieldDescription } from "../sql/postgres/protocol/field-description.ts";
import type { FileWriter } from "../sys/index.ts";
import type { EitherWidth } from "../text-diff/tokens.ts";
import { OneShotHasher, Wyhash } from "../wyhash/index.ts";

export function alternativesHeldAndSmallVecAlternativesConditionAndBools2Ne(
  self: [Held, Pinned<Vec<[Condition, boolean]>>],
  other: [Held, Pinned<Vec<[Condition, boolean]>>],
): boolean {
  "use inline";
  const list = self[1];
  const otherList = other[1];
  return !(
    equalsHeld(self[0], other[0]) && isSameList(list.all(), otherList.all(), (x, y) => equalsCondition(x[0], y[0]) && x[1] === y[1])
  );
}

export function parts2Eq<U, V>(
  self: [U, V],
  other: [U, V],
  eqU: (self: U, other: U) => boolean,
  eqV: (self: V, other: V) => boolean,
): boolean {
  "use inline";
  return eqU(self[0], other[0]) && eqV(self[1], other[1]);
}

export function parts2Hash<U, V, W>(
  self: [U, V],
  other: Pinned<W>,
  hashU: (alternativesMemberName: U, state: Pinned<W>) => void,
  hashV: (self: V, other: Pinned<W>) => void,
): void {
  "use inline";
  hashU(self[0], other);
  hashV(self[1], other);
}

export function partsHashOne<U>(self: U, hash: (self: U, other: Pinned<FxHasher>) => void): u64 {
  "use inline";
  const state = fxBuildHasherBuildHasher();
  hash(self, state);
  return state.finish();
}

export function arcVecVecU8AndVecVecU8Eq(
  self: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>,
  other: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>,
): boolean {
  "use inline";
  return isSameList<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>(self.all(), other.all(), (x, y) => {
    const buffer = x[0];
    const buffer2 = y[0];
    const list = x[1];
    const list2 = y[1];
    return isSame(buffer.bytes(), buffer2.bytes()) && isSameList(list.all(), list2.all(), (x, y) => isSame(x.bytes(), y.bytes()));
  });
}

export function arcVecVecU8AndVecVecU8Hash(self: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self.all()) {
    const buffer = item[0];
    other.writeUsize(buffer.length);
    other.write(buffer.bytes());
    const list = item[1];
    other.writeUsize(list.length);
    for (const item of list.all()) {
      other.writeUsize(item.length);
      other.write(item.bytes());
    }
  }
}

export function arenaBoxDefault(): Lasting<u32[]> {
  return [];
}

export function parts3Eq<U, V, W>(
  self: [U, V, W],
  other: [U, V, W],
  eqU: (astNodeNode: U, other: U) => boolean,
  eqV: (nameName: V, other: V) => boolean,
  eqW: (self: W, other: W) => boolean,
): boolean {
  "use inline";
  return eqU(self[0], other[0]) && eqV(self[1], other[1]) && eqW(self[2], other[2]);
}

export function parts3Hash<U, V, W, X>(
  self: [U, V, W],
  other: Pinned<X>,
  hashU: (astNodeNode: U, state: Pinned<X>) => void,
  hashV: (nameName: V, state: Pinned<X>) => void,
  hashW: (self: W, other: Pinned<X>) => void,
): void {
  "use inline";
  hashU(self[0], other);
  hashV(self[1], other);
  hashW(self[2], other);
}

export function parts4Eq<U, V, W, X>(
  self: [U, V, W, X],
  other: [U, V, W, X],
  eqU: (self: U, other: U) => boolean,
  eqV: (self: V, other: V) => boolean,
  eqW: (self: W, other: W) => boolean,
  eqX: (self: X, other: X) => boolean,
): boolean {
  "use inline";
  return eqU(self[0], other[0]) && eqV(self[1], other[1]) && eqW(self[2], other[2]) && eqX(self[3], other[3]);
}

function parts4Hash<U, V, W, X>(
  self: [U, V, W, X],
  other: Pinned<FxHasher>,
  hashU: (self: U, other: Pinned<FxHasher>) => void,
  hashV: (self: V, other: Pinned<FxHasher>) => void,
  hashW: (self: W, other: Pinned<FxHasher>) => void,
  hashX: (self: X, other: Pinned<FxHasher>) => void,
): void {
  "use inline";
  hashU(self[0], other);
  hashV(self[1], other);
  hashW(self[2], other);
  hashX(self[3], other);
}

export function atomEq(self: SemaAtom, other: SemaAtom): boolean {
  return self === other;
}

export function atomAtomsEq(self: Lasting<SemaAtom[]>, other: Lasting<SemaAtom[]>): boolean {
  "use inline";
  return isSameList<u32>(self, other, (x, y) => x === y);
}

export function atomAtomsHash(self: Lasting<SemaAtom[]>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self) u32Hash(item, other);
}

export function atomicU32Default(): 0 {
  return 0;
}

export function atomicUsizeDefault(): 0 {
  return 0;
}

export function behaviorEq(self: Behavior, other: Behavior): boolean {
  return self === other;
}

function parts4Cmp<U, V, W, X>(
  self: [U, V, W, X],
  other: [U, V, W, X],
  cmpU: (self: U, other: U) => int,
  cmpV: (self: V, other: V) => int,
  cmpW: (self: W, other: W) => int,
  cmpX: (self: X, other: X) => int,
): int {
  "use inline";
  const order = cmpU(self[0], other[0]);
  if (order !== 0) return order;
  const order2 = cmpV(self[1], other[1]);
  if (order2 !== 0) return order2;
  const order3 = cmpW(self[2], other[2]);
  if (order3 !== 0) return order3;
  return cmpX(self[3], other[3]);
}

export function parts2Cmp<U, V>(
  self: [U, V],
  other: [U, V],
  cmpU: (self: U, other: U) => int,
  cmpV: (failureOrder: V, other: V) => int,
): int {
  "use inline";
  const order = cmpU(self[0], other[0]);
  if (order !== 0) return order;
  return cmpV(self[1], other[1]);
}

export function parts3Cmp<U, V, W>(
  self: [U, V, W],
  other: [U, V, W],
  cmpU: (self: U, other: U) => int,
  cmpV: (self: V, other: V) => int,
  cmpW: (self: W, other: W) => int,
): int {
  "use inline";
  const order = cmpU(self[0], other[0]);
  if (order !== 0) return order;
  const order2 = cmpV(self[1], other[1]);
  if (order2 !== 0) return order2;
  return cmpW(self[2], other[2]);
}

export function boolCmp(self: boolean, other: boolean): int {
  "use inline";
  return bitOf(self) - bitOf(other);
}

export function boolEq(self: boolean, other: boolean): boolean {
  return self === other;
}

export function boolHash<U extends { writeU8(i: u8): void }>(self: boolean, other: Pinned<U>): void {
  other.writeU8(bitOf(self));
}

export function boolHash2<U extends { write(bytes: Bytes): void }>(self: boolean, other: Pinned<U>): void {
  "use inline";
  other.write(listed([bitOf(self)]));
}

export function bools2Eq(self: [boolean, boolean], other: [boolean, boolean]): boolean {
  "use inline";
  return self[0] === other[0] && self[1] === other[1];
}

function bools2Hash(self: [boolean, boolean], other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(2);
  for (const item of [self[0], self[1]] as const) other.writeU8(bitOf(item));
}

function boxBoxU8ssHash(self: Lasting<Bytes[]>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self) {
    other.writeUsize(item.length);
    other.write(item);
  }
}

export function boxTypesTypeIdsHash(self: Lasting<TypeId[]>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self) u32Hash(item, other);
}

export function boxU64sDefault(): Lasting<u64[]> {
  return [];
}

export function boxU8sCmp(self: Bytes, other: Bytes): int {
  return orderOfBytes(self, other);
}

export function boxU8sDefault(): Bytes {
  return NOTHING;
}

export function boxU8sEqPartialEq(self: Bytes, other: Bytes): boolean {
  return isSame(self, other);
}

export function boxU8sHash(self: Bytes, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  other.write(self);
}

export function boxU8sHash_2(self: Bytes, other: Pinned<OneShotHasher>): void {
  "use inline";
  other.write(self);
}

export function charNe(self: u32, other: u32): boolean {
  return self !== other;
}

export function columnFlagsNe(self: ColumnFlags, other: ColumnFlags): boolean {
  return self !== other;
}

export function cssEntryPointMetaDefault(): boolean {
  return false;
}

export function discriminantHeldTypeDataHash(self: int, other: Pinned<ContentHash>): void {
  other.writeUsize(usizeOfInt(self));
}

export function discriminantHeldHeldTypeDataHash<U extends { write(bytes: Bytes): void }>(self: int, other: Pinned<U>): void {
  "use inline";
  other.write(bytesOf64(u64(usizeOfInt(self))));
}

export function discriminantModuleRequestKindEq(self: int, other: int): boolean {
  return self === other;
}

function discriminantModuleRequestKindHash(self: int, other: Pinned<FxHasher>): void {
  other.writeIsize(self);
}

export function elemFlagssEq(self: Lasting<Wide[]>, other: Lasting<Wide[]>): boolean {
  "use inline";
  return isSameList<Wide>(self, other, (x, y) => x.equals(y));
}

export function elemFlagssHash(self: Lasting<Wide[]>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self) _8InternalBitFlagsHash_FxHasher(item, other);
}

export function executionStateAndBoolNe(self: [Pinned<State>, boolean], other: [Pinned<State>, boolean]): boolean {
  "use inline";
  return !(self[0].eq(other[0]) && self[1] === other[1]);
}

export function executionStateAndExecutionFlowNe(
  self: [Pinned<State>, AlternativesExecutionFlow],
  other: [Pinned<State>, AlternativesExecutionFlow],
): boolean {
  "use inline";
  return !(self[0].eq(other[0]) && equalsFlow(self[1], other[1]));
}

export function executionStateAndExecutionValueNe(self: [Pinned<State>, ExecutionValue], other: [Pinned<State>, ExecutionValue]): boolean {
  "use inline";
  return !(self[0].eq(other[0]) && equalsValue(self[1], other[1]));
}

export function executionStateAndUnitNe(self: [Pinned<State>, true], other: [Pinned<State>, true]): boolean {
  return !self[0].eq(other[0]);
}

export function executionStateAndVecExecutionValueNe(
  self: [Pinned<State>, Pinned<Vec<ExecutionValue>>],
  other: [Pinned<State>, Pinned<Vec<ExecutionValue>>],
): boolean {
  "use inline";
  const list = self[1];
  const otherList = other[1];
  return !(self[0].eq(other[0]) && isSameList(list.all(), otherList.all(), (x, y) => equalsValue(x, y)));
}

export function executionStateAndVecVecU8AndExecutionValueNe(
  self: [Pinned<State>, Pinned<Vec<[Pinned<Buf>, ExecutionValue]>>],
  other: [Pinned<State>, Pinned<Vec<[Pinned<Buf>, ExecutionValue]>>],
): boolean {
  "use inline";
  const list = self[1];
  const otherList = other[1];
  return !(
    self[0].eq(other[0]) &&
    isSameList(list.all(), otherList.all(), (x, y) => {
      const buffer = x[0];
      const buffer2 = y[0];
      return isSame(buffer.bytes(), buffer2.bytes()) && equalsValue(x[1], y[1]);
    })
  );
}

export function parts6Eq(self: [FileId, FlowId, TypeId, TypeId, u32, u64], other: [FileId, FlowId, TypeId, TypeId, u32, u64]): boolean {
  "use inline";
  return (
    atomEq(self[0], other[0]) &&
    atomEq(self[1], other[1]) &&
    atomEq(self[2], other[2]) &&
    atomEq(self[3], other[3]) &&
    atomEq(self[4], other[4]) &&
    idEq(self[5], other[5])
  );
}

export function parts6Hash(self: [FileId, FlowId, TypeId, TypeId, u32, u64], other: Pinned<FxHasher>): void {
  "use inline";
  u32Hash(self[0], other);
  u32Hash(self[1], other);
  u32Hash(self[2], other);
  u32Hash(self[3], other);
  u32Hash(self[4], other);
  u64Hash(self[5], other);
}

export function parts5Eq(self: [FileId, StmtId, u32, u32, TypeId], other: [FileId, StmtId, u32, u32, TypeId]): boolean {
  "use inline";
  return (
    atomEq(self[0], other[0]) &&
    atomEq(self[1], other[1]) &&
    atomEq(self[2], other[2]) &&
    atomEq(self[3], other[3]) &&
    atomEq(self[4], other[4])
  );
}

function parts5Hash<U, V, W, X>(
  self: [U, V, W, X, X],
  other: Pinned<FxHasher>,
  hashU: (self: U, other: Pinned<FxHasher>) => void,
  hashV: (self: V, other: Pinned<FxHasher>) => void,
  hashW: (self: W, other: Pinned<FxHasher>) => void,
  hashX: (self: X, other: Pinned<FxHasher>) => void,
): void {
  "use inline";
  hashU(self[0], other);
  hashV(self[1], other);
  hashW(self[2], other);
  hashX(self[3], other);
  hashX(self[4], other);
}

export function fileIdsHash(self: Lasting<FileId[]>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self) u32Hash(item, other);
}

export function fileWriterWriteAll(self: Ref<FileWriter>, other: Bytes): true | null {
  "use inline";
  let rest = other;
  while (rest.length > 0) {
    const written = fileWriterWrite(self, rest);
    if (written === null) break;
    rest = rest.subarray(written);
  }
  return rest.length === 0 ? true : null;
}

export function fnIdLt(self: FnId, other: FnId): boolean {
  return hirFnIdCmp(self, other) < 0;
}

export function i16TryFromTryFrom(self: Wide): i16 | null {
  "use inline";
  return !self.isLess(new Wide(0xffffffffffff8000n, 0xffffffffffffffffn)) && !new Wide(0x7fffn, 0n).isLess(self)
    ? (int(self.low & 0xffffn) << 16) >> 16
    : null;
}

export function i16TryFromWide(self: Wide): i16 | null {
  "use inline";
  return !new Wide(0x7fffn, 0n).isBelow(self) ? (int(self.low & 0xffffn) << 16) >> 16 : null;
}

export function i32Bitor(self: i32, other: i32): i32 {
  return self | other;
}

export function i32Cmp(self: i32, other: i32): int {
  return orderOf(self, other);
}

export function i32Default(): 0 {
  return 0;
}

export function i32Eq(self: i32, other: i32): boolean {
  return self === other;
}

export function i32From(self: u8): i32 {
  return self;
}

export function i32Gt(self: i32, other: i32): boolean {
  return self > other;
}

export function i32Hash<U extends { writeU32(i: u32): void }>(self: i32, other: Pinned<U>): void {
  other.writeU32(self >>> 0);
}

export function i32Lt(self: i32, other: i32): boolean {
  return self < other;
}

export function i32Shl(self: i32, other: u32): i32 {
  return self << other;
}

export function i32TryFromTryFrom(self: Wide): i32 | null {
  "use inline";
  return !self.isLess(new Wide(0xffffffff80000000n, 0xffffffffffffffffn)) && !new Wide(0x7fffffffn, 0n).isLess(self)
    ? int(self.low & 0xffffffffn) | 0
    : null;
}

export function i32TryFromWide(self: Wide): i32 | null {
  "use inline";
  return !new Wide(0x7fffffffn, 0n).isBelow(self) ? int(self.low & 0xffffffffn) | 0 : null;
}

export function i64Eq(self: i64, other: i64): boolean {
  return self === other;
}

function i64Hash(self: i64, other: Pinned<FxHasher>): void {
  other.writeU64(wrapU64(self));
}

export function i64TryFromTryFrom(self: Wide): i64 | null {
  "use inline";
  return !self.isLess(new Wide(0x8000000000000000n, 0xffffffffffffffffn)) && !new Wide(0x7fffffffffffffffn, 0n).isLess(self)
    ? wrapI64(self.low)
    : null;
}

export function i64TryFromWide(self: Wide): i64 | null {
  "use inline";
  return !new Wide(0x7fffffffffffffffn, 0n).isBelow(self) ? wrapI64(self.low) : null;
}

export function idEq(self: Id, other: Id): boolean {
  return self === other;
}

export function indexComponentsHash(self: Lasting<IndexComponent[]>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self) indexComponentHash(item, other);
}

export function loaderAndBoolDefault(): [Loader, boolean] {
  return [Loader.File, false];
}

export function onceCellVecAtomAtomAndExprIdDefault(): Pinned<Vec<[SemaAtom, ExprId]>> | null {
  return null;
}

export function optionAstNodeNodeAndBoolDefault(): [WalkNode, boolean] | null {
  return null;
}

export function optionAtomAtomAndPositionTypesDefault(): [SemaAtom, PositionTypes] | null {
  return null;
}

export function optionAtomAtomEq(self: SemaAtom | null, other: SemaAtom | null): boolean {
  return self === other;
}

function optionAtomAtomHash(self: SemaAtom | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) u32Hash(self, other);
}

export function optionBoolAndU32AndU32AndU32Cmp(self: [boolean, u32, u32, u32] | null, other: [boolean, u32, u32, u32] | null): int {
  "use inline";
  return orderOfOptions(self, other, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    const x6 = x[2];
    const x7 = y[2];
    const x8 = x[3];
    const x9 = y[3];
    return bitOf(x2) - bitOf(x3) || orderOf(x4, x5) || orderOf(x6, x7) || orderOf(x8, x9);
  });
}

export function optionBoxMimallocArenaDefault(): true | null {
  return null;
}

export function optionBoxU8sDefault(): Bytes | null {
  return null;
}

function optionClassIdHash(self: ClassId | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) u32Hash(self, other);
}

function optionExprIdHash(self: ExprId | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) u32Hash(self, other);
}

function optionFileIdAndTypeNodeIdHash(self: [FileId, TypeNodeId] | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) {
    u32Hash(self[0], other);
    u32Hash(self[1], other);
  }
}

function optionFileIdHash(self: FileId | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) u32Hash(self, other);
}

function optionFnIdHash(self: FnId | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) u32Hash(self, other);
}

export function optionNonNullc_voidEq(self: unknown | null, other: unknown | null): boolean {
  "use inline";
  return self === null || other === null ? self === null && other === null : self === other;
}

export function optionNonNullc_voidHash(self: unknown | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) other.writeUsize(identityOf(self));
}

export function optionSymAndBoxTypesTypeIdsEq(self: [Sym, Lasting<TypeId[]>] | null, other: [Sym, Lasting<TypeId[]>] | null): boolean {
  "use inline";
  return self === null || other === null
    ? self === null && other === null
    : self[0].equals(other[0]) && isSameList(self[1], other[1], (x, y) => x === y);
}

export function optionSymAndBoxTypesTypeIdsHash(self: [Sym, Lasting<TypeId[]>] | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) {
    self[0].hash2(other);
    const all = self[1];
    other.writeUsize(all.length);
    for (const item of all) u32Hash(item, other);
  }
}

function optionTypesTypeIdHash(self: TypeId | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) u32Hash(self, other);
}

export function optionU32AndU32Cmp(self: [u32, u32] | null, other: [u32, u32] | null): int {
  "use inline";
  return orderOfOptions(self, other, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
}

export function optionU32Cmp(self: u32 | null, other: u32 | null): int {
  "use inline";
  return orderOfOptions(self, other, (x, y) => orderOf(x, y));
}

export function optionU32Default(): u32 | null {
  return null;
}

export function optionU64Default(): u64 | null {
  return null;
}

function optionU8Cmp(self: u8 | null, other: u8 | null): int {
  "use inline";
  return orderOfOptions(self, other, (x, y) => orderOf(x, y));
}

export function optionU8sAndHostLoaderAndU32Cmp(self: [Bytes, HostLoader, u32] | null, other: [Bytes, HostLoader, u32] | null): int {
  "use inline";
  return orderOfOptions(self, other, (x, y) => {
    const x2 = x[2];
    const x3 = y[2];
    return orderOfBytes(x[0], y[0]) || hostLoaderCmp(x[1], y[1]) || orderOf(x2, x3);
  });
}

export function optionU8sCmp(self: Bytes | null, other: Bytes | null): int {
  "use inline";
  return orderOfOptions(self, other, (x, y) => orderOfBytes(x, y));
}

export function optionU8sEq(self: Bytes | null, other: Bytes | null): boolean {
  "use inline";
  return self === null || other === null ? self === null && other === null : isSame(self, other);
}

export function optionU8sHash(self: Bytes | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) {
    other.writeUsize(self.length);
    other.write(self);
  }
}

export function optionUsizeCmp(self: usize | null, other: usize | null): int {
  "use inline";
  return orderOfOptions(self, other, (x, y) => orderOf(x, y));
}

export function optionUsizeEq(self: usize | null, other: usize | null): boolean {
  return self === other;
}

function optionUsizeHash(self: usize | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) other.writeUsize(self);
}

export function optionVecU8AstAllocDefault(): Pinned<Buf> | null {
  return null;
}

export function packedValues64Clone(self: Lasting<PackedValue[]>): Lasting<PackedValue[]> {
  return copied64U32(self);
}

export function ptrInferredFromUseMembersByNameEq(self: Gc<Ref<MembersByName>> | null, other: Gc<Ref<MembersByName>> | null): boolean {
  return self === other;
}

function ptrInferredFromUseMembersByNameHash(self: Gc<Ref<MembersByName>> | null, other: Pinned<FxHasher>): void {
  other.writeUsize(identityOf(self));
}

export function ptrRefAccessRefTypes2Eq(
  self: [Gc<Ref<RefAccessRefType>> | null, Gc<Ref<RefAccessRefType>> | null],
  other: [Gc<Ref<RefAccessRefType>> | null, Gc<Ref<RefAccessRefType>> | null],
): boolean {
  "use inline";
  return self[0] === other[0] && self[1] === other[1];
}

export function ptrRefAccessRefTypes2Hash(
  self: [Gc<Ref<RefAccessRefType>> | null, Gc<Ref<RefAccessRefType>> | null],
  other: Pinned<FxHasher>,
): void {
  "use inline";
  other.writeUsize(2);
  for (const item of [self[0], self[1]] as const) other.writeUsize(identityOf(item));
}

export function ptrRefAccessTypes2Eq(
  self: [Gc<Ref<RefAccessType>> | null, Gc<Ref<RefAccessType>> | null],
  other: [Gc<Ref<RefAccessType>> | null, Gc<Ref<RefAccessType>> | null],
): boolean {
  "use inline";
  return self[0] === other[0] && self[1] === other[1];
}

export function ptrRefAccessTypes2Hash(
  self: [Gc<Ref<RefAccessType>> | null, Gc<Ref<RefAccessType>> | null],
  other: Pinned<FxHasher>,
): void {
  "use inline";
  other.writeUsize(2);
  for (const item of [self[0], self[1]] as const) other.writeUsize(identityOf(item));
}

export function ptrTypesEq(self: Lasting<HirType[]> | null, other: Lasting<HirType[]> | null): boolean {
  return isSameSlice(self, other);
}

export function ptrTypesHash(self: Lasting<HirType[]> | null, other: Pinned<FxHasher>): void {
  other.writeUsize(self!.length);
}

export function rcPackedValues64s16Clone(
  self: Lasting<Pinned<Rc<Lasting<PackedValue[]>, Lasting<PackedValue[]>>>[]>,
): Lasting<Pinned<Rc<Lasting<PackedValue[]>, Lasting<PackedValue[]>>>[]> {
  "use inline";
  return self.map(x => Rc.another(x.it));
}

export function rcValueSets64s16Clone(
  self: Lasting<Pinned<Rc<Lasting<ValueSet[]>, Lasting<ValueSet[]>>>[]>,
): Lasting<Pinned<Rc<Lasting<ValueSet[]>, Lasting<ValueSet[]>>>[]> {
  "use inline";
  return self.map(x => Rc.another(x.it));
}

export function refCellVecU32AndBoxU8sDefault(): Pinned<Vec<[u32, Bytes]>> {
  return new Vec<[u32, Bytes]>();
}

export function architectureEq(self: Architecture, other: Architecture): boolean {
  return self === other;
}

export function reverseBoolAndUsizeCmp(self: [boolean, usize], other: [boolean, usize]): int {
  "use inline";
  const x = other[0];
  const x2 = self[0];
  const otherX = other[1];
  const x3 = self[1];
  return bitOf(x) - bitOf(x2) || orderOf(otherX, x3);
}

function reverseExprIdCmp(self: u32, other: u32): int {
  return hirExprIdCmp(other, self);
}

function reverseI32Cmp(self: i32, other: i32): int {
  return orderOf(other, self);
}

export function reverseRunNeedsAndU64Cmp(self: [Needs, u64], other: [Needs, u64]): int {
  "use inline";
  const x = other[1];
  const x2 = self[1];
  return needsCmp(other[0], self[0]) || orderOf(x, x2);
}

export function reverseU32AndU32Le(self: [u32, u32], other: [u32, u32]): boolean {
  "use inline";
  const x = other[0];
  const x2 = self[0];
  const otherX = other[1];
  const x3 = self[1];
  return (orderOf(x, x2) || orderOf(otherX, x3)) <= 0;
}

export function reverseU32AndU32Lt(self: [u32, u32], other: [u32, u32]): boolean {
  "use inline";
  const x = other[0];
  const x2 = self[0];
  const otherX = other[1];
  const x3 = self[1];
  return (orderOf(x, x2) || orderOf(otherX, x3)) < 0;
}

export function reverseU32Cmp(self: u32, other: u32): int {
  return orderOf(other, self);
}

function reverseU64Cmp(self: u64, other: u64): int {
  return orderOf(other, self);
}

export function reverseU64Le(self: u64, other: u64): boolean {
  return other <= self;
}

export function reverseU64Lt(self: u64, other: u64): boolean {
  return other < self;
}

export function reverseUsizeAndUsizeLe(self: [usize, usize], other: [usize, usize]): boolean {
  "use inline";
  const x = other[0];
  const x2 = self[0];
  const otherX = other[1];
  const x3 = self[1];
  return (orderOf(x, x2) || orderOf(otherX, x3)) <= 0;
}

export function reverseUsizeAndUsizeLt(self: [usize, usize], other: [usize, usize]): boolean {
  "use inline";
  const x = other[0];
  const x2 = self[0];
  const otherX = other[1];
  const x3 = self[1];
  return (orderOf(x, x2) || orderOf(otherX, x3)) < 0;
}

export function reverseUsizeCmp(self: usize, other: usize): int {
  return orderOf(other, self);
}

export function stringDefault1(): SemverStringString {
  return [0n];
}

export function sigIdsHash(self: Lasting<SigId[]>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self) u32Hash(item, other);
}

export function sigParamsEq(self: Lasting<SigParam[]>, other: Lasting<SigParam[]>): boolean {
  "use inline";
  return isSameList<SigParam>(self, other, (x, y) => x.equals(y));
}

export function sigParamsHash(self: Lasting<SigParam[]>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self) item.hash(other);
}

export function smallVecAtomAtomAndPropFlagsAndTypesTypeIds4Eq(
  self: Pinned<Vec<[SemaAtom, PropFlags, TypeId]>>,
  other: Pinned<Vec<[SemaAtom, PropFlags, TypeId]>>,
): boolean {
  "use inline";
  return isSameList<[u32, u32, u32]>(self.all(), other.all(), (x, y) => x[0] === y[0] && x[1] === y[1] && x[2] === y[2]);
}

function smallVecAtomAtomAndPropFlagsAndTypesTypeIds4Hash(self: Pinned<Vec<[SemaAtom, PropFlags, TypeId]>>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self.all()) {
    u32Hash(item[0], other);
    u32Hash(item[1], other);
    u32Hash(item[2], other);
  }
}

export function smallVecTypesTypeIds2Eq(self: Pinned<Vec<TypeId>>, other: Pinned<Vec<TypeId>>): boolean {
  "use inline";
  return isSameList<u32>(self.all(), other.all(), (x, y) => x === y);
}

export function smallVecTypesTypeIds2Hash(self: Pinned<Vec<TypeId>>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self.all()) u32Hash(item, other);
}

export function smallVecU32s8Hash(self: Pinned<Vec<u32>>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self.all()) other.writeU32(item);
}

export function smallVecU8sAndU8ss2Cmp(self: Pinned<Vec<[Bytes, Bytes]>>, other: Pinned<Vec<[Bytes, Bytes]>>): int {
  "use inline";
  return orderOfAll<[Bytes, Bytes]>(self.all(), other.all(), (x, y) => orderOfBytes(x[0], y[0]) || orderOfBytes(x[1], y[1]));
}

export function smallVecU8sAndU8ss2Eq(self: Pinned<Vec<[Bytes, Bytes]>>, other: Pinned<Vec<[Bytes, Bytes]>>): boolean {
  "use inline";
  return isSameList<[Bytes, Bytes]>(self.all(), other.all(), (x, y) => isSame(x[0], y[0]) && isSame(x[1], y[1]));
}

export function smallVecU8sAndU8ss2Hash(self: Pinned<Vec<[Bytes, Bytes]>>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self.all()) {
    const all = item[0];
    other.writeUsize(all.length);
    other.write(all);
    const all2 = item[1];
    other.writeUsize(all2.length);
    other.write(all2);
  }
}

export function strCmpOrd(self: string, other: string): int {
  return orderOfTexts(self, other);
}

export function strEqPartialEq(self: string, other: string): boolean {
  return self === other;
}

export function strHash(self: string, other: Pinned<FxHasher>): void {
  "use inline";
  other.write(bytesOf(self));
  other.writeU8(255);
}

export function stringDefault(): string {
  return "";
}

export function stringHashMapKeyHashOne(self: Bytes): u64 {
  "use inline";
  const state = OneShotHasher.default();
  stringHashMapKeyHash(self, state);
  return state.hash;
}

export function symbolIdLt(self: SymbolId, other: SymbolId): boolean {
  return bindSymbolIdCmp(self, other) < 0;
}

export function typesPropsEq(self: Lasting<Pinned<SemaTypesProp>[]>, other: Lasting<Pinned<SemaTypesProp>[]>): boolean {
  "use inline";
  return isSameList<Pinned<SemaTypesProp>>(self, other, (x, y) => x.equals(y));
}

export function typesPropsHash(self: Lasting<Pinned<SemaTypesProp>[]>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self) item.hash2(other);
}

export function u128Cmp(self: Wide, other: Wide): int {
  "use inline";
  return self.isBelow(other) ? -1 : bitOf(other.isBelow(self));
}

export function u128Hash<U extends { write(bytes: Bytes): void }>(self: Wide, other: Pinned<U>): void {
  other.write(bytesOf128(self));
}

export function u16Bitand(self: u16, other: u16): u16 {
  return self & other;
}

export function u16Bitor(self: u16, other: u16): u16 {
  return self | other;
}

export function u16Cmp(self: u16, other: u16): int {
  return orderOf(self, other);
}

export function u16Default(): 0 {
  return 0;
}

export function u16Hash(self: u16, other: Pinned<FxHasher>): void {
  other.writeU16(self);
}

export function u16Not(self: u16): u16 {
  return ~self & 0xffff;
}

export function u16TryFromTryFrom(self: Wide): u16 | null {
  "use inline";
  return !self.isLess(new Wide(0n, 0n)) && !new Wide(0xffffn, 0n).isLess(self) ? int(self.low) : null;
}

export function u16TryFromWide(self: Wide): u16 | null {
  "use inline";
  return !new Wide(0xffffn, 0n).isBelow(self) ? int(self.low) : null;
}

export function u16sEqPartialEq(self: Lasting<u16[]>, other: Lasting<u16[]>): boolean {
  "use inline";
  return isSameList<u16>(self, other, (x, y) => x === y);
}

export function u16sHash(self: Lasting<u16[]>, other: Pinned<OneShotHasher>): void {
  "use inline";
  for (const item of self) other.writeU16(item);
}

export function u32Bitor(self: u32, other: u32): u32 {
  return (self | other) >>> 0;
}

export function u32Cmp(self: u32, other: u32): int {
  return orderOf(self, other);
}

export function u32From(self: u8): u32 {
  return self;
}

export function u32Gt(self: u32, other: u32): boolean {
  return self > other;
}

export function u32Hash<U extends { writeU32(i: u32): void }>(self: u32, other: Pinned<U>): void {
  other.writeU32(self);
}

export function u32Hash2<U extends { write(bytes: Bytes): void }>(self: u32, other: Pinned<U>): void {
  other.write(bytesOf32(self));
}

export function u32HashOne(self: u32): u64 {
  "use inline";
  const state: Pinned<IdHasher> = IdHasher.default();
  state.writeU32(self);
  return state.value;
}

export function u32Lt(self: u32, other: u32): boolean {
  return self < other;
}

export function u32Shl(self: u32, other: u32): u32 {
  return (self << other) >>> 0;
}

export function u32TryFromTryFrom(self: Wide): u32 | null {
  "use inline";
  return !self.isLess(new Wide(0n, 0n)) && !new Wide(0xffffffffn, 0n).isLess(self) ? int(self.low) : null;
}

export function u32TryFromWide(self: Wide): u32 | null {
  "use inline";
  return !new Wide(0xffffffffn, 0n).isBelow(self) ? int(self.low) : null;
}

export function u64Cmp(self: u64, other: u64): int {
  return orderOf(self, other);
}

export function u64Default(): u64 {
  return 0n;
}

export function u64Gt(self: u64, other: u64): boolean {
  return self > other;
}

export function u64Hash<U extends { writeU64(i: u64): void }>(self: u64, other: Pinned<U>): void {
  other.writeU64(self);
}

export function u64Hash2<U extends { write(bytes: Bytes): void }>(self: u64, other: Pinned<U>): void {
  other.write(bytesOf64(self));
}

export function u64Lt(self: u64, other: u64): boolean {
  return self < other;
}

export function u64Ne(self: u64, other: u64): boolean {
  return self !== other;
}

export function u64TryFromTryFrom(self: Wide): u64 | null {
  "use inline";
  return !self.isLess(new Wide(0n, 0n)) && !new Wide(0xffffffffffffffffn, 0n).isLess(self) ? self.low : null;
}

export function u64TryFromWide(self: Wide): u64 | null {
  "use inline";
  return !new Wide(0xffffffffffffffffn, 0n).isBelow(self) ? self.low : null;
}

export function u8Bitand(self: u8, other: u8): u8 {
  return self & other;
}

export function u8Bitor(self: u8, other: u8): u8 {
  return self | other;
}

export function u8Cmp(self: u8, other: u8): int {
  return orderOf(self, other);
}

export function u8Default(): 0 {
  return 0;
}

export function u8Hash<U extends { writeU8(n: u8): void }>(self: u8, other: Pinned<U>): void {
  "use inline";
  other.writeU8(self);
}

export function u8Hash2<U extends { write(bytes: Bytes): void }>(self: u8, other: Pinned<U>): void {
  "use inline";
  other.write(listed([self]));
}

export function u8NePartialEq(self: u8, other: u8): boolean {
  return self !== other;
}

export function u8Not(self: u8): u8 {
  return ~self & 255;
}

export function u8TryFromTryFrom(self: Wide): u8 | null {
  "use inline";
  return !self.isLess(new Wide(0n, 0n)) && !new Wide(255n, 0n).isLess(self) ? int(self.low) : null;
}

export function u8TryFromWide(self: Wide): u8 | null {
  "use inline";
  return !new Wide(255n, 0n).isBelow(self) ? int(self.low) : null;
}

export function u8s1Default(): Bytes {
  return zeros(1);
}

export function u8s4Default(): Bytes {
  return zeros(4);
}

export function u8s4Hash(self: Bytes, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(4);
  other.write(self);
}

export function u8s8Default(): Bytes {
  return zeros(8);
}

export function u8sBuildHasherForBuildHasherDefaultHashOne(self: Bytes): u64 {
  "use inline";
  const state = OneShotHasher.default();
  state.write(self);
  return state.hash;
}

export function u8sBuildHasherForRandomStateHashOne(self: RandomState, other: Bytes): u64 {
  "use inline";
  const state: Pinned<DefaultHasher> = new DefaultHasher(Wyhash.init(self).moved());
  state.value.update(bytesOf64(u64(other.length)));
  state.value.update(other);
  return state.value.final();
}

export function undescribedDefault(): Pinned<Vec<[Lasting<u32[]>, Pinned<Vec<Pinned<FieldDescription>>>] | null>> {
  return cachedStructureUndescribedDefault<[Lasting<u32[]>, Pinned<Vec<Pinned<FieldDescription>>>]>();
}

export function usizeCmp(self: usize, other: usize): int {
  return orderOf(self, other);
}

export function usizeEqPartialEq(self: usize, other: usize): boolean {
  return self === other;
}

export function usizeHash<U extends { writeUsize(i: usize): void }>(self: usize, other: Pinned<U>): void {
  other.writeUsize(self);
}

export function usizeHash2<U extends { write(bytes: Bytes): void }>(self: usize, other: Pinned<U>): void {
  "use inline";
  other.write(bytesOf64(u64(self)));
}

export function usizeLe(self: usize, other: usize): boolean {
  return self <= other;
}

export function usizeLt(self: usize, other: usize): boolean {
  return self < other;
}

export function usizeTryFromTryFrom(self: Wide): usize | null {
  "use inline";
  return !self.isLess(new Wide(0n, 0n)) && !new Wide(0xffffffffffffffffn, 0n).isLess(self) ? usizeOf(self.low) : null;
}

export function usizeTryFromWide(self: Wide): usize | null {
  "use inline";
  return !new Wide(0xffffffffffffffffn, 0n).isBelow(self) ? usizeOf(self.low) : null;
}

export function vecAtomAtomAndSymDefault(): Pinned<Vec<[SemaAtom, Sym]>> {
  return new Vec<[u32, Sym]>();
}

export function vecAtomAtomDefault(): Pinned<Vec<SemaAtom>> {
  return new Vec<u32>();
}

export function vecBoolAndOptionRcU8sEq(
  self: Pinned<Vec<[boolean, Pinned<Rc<Bytes, Bytes>> | null]>>,
  other: Pinned<Vec<[boolean, Pinned<Rc<Bytes, Bytes>> | null]>>,
): boolean {
  "use inline";
  return isSameList<[boolean, Pinned<Rc<Bytes, Bytes>> | null]>(self.all(), other.all(), (x, y) => {
    const rc = x[1];
    const rc2 = y[1];
    return x[0] === y[0] && (rc === null || rc2 === null ? rc === null && rc2 === null : isSame(rc.it.value, rc2.it.value));
  });
}

function vecBoolAndOptionRcU8sHash(self: Pinned<Vec<[boolean, Pinned<Rc<Bytes, Bytes>> | null]>>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self.all()) {
    other.writeU8(bitOf(item[0]));
    const rc = item[1];
    other.writeIsize(bitOf(rc !== null));
    if (rc !== null) {
      other.writeUsize(rc.it.value.length);
      other.write(rc.it.value);
    }
  }
}

export function vecBoolDefault(): Pinned<Vec<boolean>> {
  return new Vec<boolean>();
}

export function vecBoxFnDefault(): Pinned<Vec<() => void>> {
  return new Vec<() => void>();
}

export function vecBoxU8sDefault(): Pinned<Vec<Bytes>> {
  return new Vec<Bytes>();
}

export function vecCrossChunkImportItemDefault(): Pinned<Vec<CrossChunkImportItem>> {
  return new Vec<CrossChunkImportItem>();
}

export function vecCycleCommitDefault(): Pinned<Records<CycleCommit>> {
  return new Records<CycleCommit>();
}

export function vecExprFlagsDefault(): Pinned<Buf> {
  return new Buf();
}

export function vecImportConditionsRefsDefault(): Pinned<Vec<Lasting<ImportConditionsRef[]>>> {
  return new Vec<Lasting<ImportConditionsRef[]>>();
}

export function vecMigratePnpmLockfilePatchDefault(): Pinned<Records<Patch>> {
  return new Records<Patch>();
}

export function vecOutdatedPackageDefault(): Pinned<Vec<Pinned<OutdatedPackage>>> {
  return new Vec<Pinned<OutdatedPackage>>();
}

export function vecOutputFileDefault(): Pinned<Vec<Pinned<OutputFile>>> {
  return new Vec<Pinned<OutputFile>>();
}

export function vecPendingDeferredLoadDefault(): Pinned<Vec<Pinned<PendingDeferredLoad>>> {
  return new Vec<Pinned<PendingDeferredLoad>>();
}

export function vecPlaceholderss11Default(): Lasting<Pinned<Vec<Placeholders>>[]> {
  "use inline";
  return [
    new Vec<Placeholders>(),
    new Vec<Placeholders>(),
    new Vec<Placeholders>(),
    new Vec<Placeholders>(),
    new Vec<Placeholders>(),
    new Vec<Placeholders>(),
    new Vec<Placeholders>(),
    new Vec<Placeholders>(),
    new Vec<Placeholders>(),
    new Vec<Placeholders>(),
    new Vec<Placeholders>(),
  ];
}

export function vecRcExecutionObjectClone(
  self: Pinned<Vec<Pinned<Rc<Pinned<ExecutionObject>, Pinned<ExecutionObject>>>>>,
): Pinned<Vec<Pinned<Rc<Pinned<ExecutionObject>, Pinned<ExecutionObject>>>>> {
  "use inline";
  return vecOf<Pinned<Rc<Pinned<ExecutionObject>, Pinned<ExecutionObject>>>>(self.all().map(x => Rc.another(x.it)));
}

export function vecRcExecutionObjectDefault(): Pinned<Vec<Pinned<Rc<Pinned<ExecutionObject>, Pinned<ExecutionObject>>>>> {
  return new Vec<Pinned<Rc<Pinned<ExecutionObject>, Pinned<ExecutionObject>>>>();
}

export function vecRcU8sEq(self: Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>, other: Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>): boolean {
  "use inline";
  return isSameList<Pinned<Rc<Bytes, Bytes>>>(self.all(), other.all(), (x, y) => isSame(x.it.value, y.it.value));
}

function vecRcU8sHash(self: Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self.all()) {
    other.writeUsize(item.it.value.length);
    other.write(item.it.value);
  }
}

export function vecRefPtrMySQLStatementAndU64Default(): Pinned<Vec<[Pinned<RefPtr<Pinned<MySQLStatement>>>, u64]>> {
  return new Vec<[Pinned<RefPtr<Pinned<MySQLStatement>>>, u64]>();
}

export function vecRefPtrPipelineStatementPostgresSqlStatementErrorJsCellPostgresSqlStatementColumnsAndU64Default(): Pinned<
  Vec<[Pinned<RefPtr<Pinned<Statement>>>, u64]>
> {
  return new Vec<[Pinned<RefPtr<Pinned<Statement>>>, u64]>();
}

export function vecReportedDefault(): Pinned<Records<Reported>> {
  return new Records<Reported>();
}

export function vecSpanSpanAndCowStrEq(
  self: Pinned<Vec<[LintSpanSpan, Cow<string, string>]>>,
  other: Pinned<Vec<[LintSpanSpan, Cow<string, string>]>>,
): boolean {
  "use inline";
  return isSameList<[LintSpanSpan, Cow<string, string>]>(
    self.all(),
    other.all(),
    (x, y) => x[0].equals(y[0]) && cowDeref2<string>(x[1]) === cowDeref2<string>(y[1]),
  );
}

export function vecSpanSpanAndCowStrHash(self: Pinned<Vec<[LintSpanSpan, Cow<string, string>]>>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  for (const item of self.all()) {
    item[0].hash2(other);
    other.write(bytesOf(cowDeref2(item[1])));
    other.writeU8(255);
  }
}

export function vecSpanSpanDefault(): Pinned<Vec<LintSpanSpan>> {
  "use inline";
  return new Vec<LintSpanSpan>();
}

export function vecSymDefault(): Pinned<Vec<Sym>> {
  return new Vec<Sym>();
}

export function vecTaskCallbackContextDefault(): Pinned<Vec<TaskCallbackContext>> {
  return new Vec<TaskCallbackContext>();
}

export function vecU32AndModuleTypesDefault(): Pinned<Vec<[u32, Pinned<ModuleTypes>]>> {
  return new Vec<[u32, Pinned<ModuleTypes>]>();
}

export function vecU32AndU32AndUsizeAndCyclesEnteredDefault(): Pinned<Vec<[u32, u32, usize, Pinned<Vec<Query>>]>> {
  return new Vec<[u32, u32, usize, Pinned<Vec<Query>>]>();
}

export function vecU8CmpOrd(self: Pinned<Buf>, other: Pinned<Buf>): int {
  "use inline";
  return orderOfBytes(self.bytes(), other.bytes());
}

export function vecU8EqPartialEq(self: Pinned<Buf>, other: Pinned<Buf>): boolean {
  "use inline";
  return isSame(self.bytes(), other.bytes());
}

export function vecU8Hash(self: Pinned<Buf>, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeUsize(self.length);
  other.write(self.bytes());
}

export function vecU8Hash_2(self: Pinned<Buf>, other: Pinned<OneShotHasher>): void {
  "use inline";
  other.write(self.bytes());
}

export function vecU8HashOne(self: RandomState, other: Pinned<Buf>): u64 {
  "use inline";
  const state: Pinned<DefaultHasher> = new DefaultHasher(Wyhash.init(self).moved());
  state.value.update(bytesOf64(u64(other.length)));
  state.value.update(other.bytes());
  return state.value.final();
}

export function vecU8WriteAll(self: Pinned<Buf>, other: Bytes): true | null {
  "use inline";
  self.add(other);
  return true;
}

export function vecU8WriteFmt(self: Pinned<Buf>, other: string): true | null {
  "use inline";
  self.addText(other);
  return true;
}

export function vecUsizeAndArcVecU8Default(): Pinned<Vec<[usize, Pinned<Buf>]>> {
  return new Vec<[usize, Pinned<Buf>]>();
}

export function vecUsizeDefault(): Pinned<Vec<usize>> {
  return new Vec<usize>();
}

export function vecVecU8AndVecU8Default(): Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>> {
  return new Vec<[Pinned<Buf>, Pinned<Buf>]>();
}

function vecVecU8Cmp(self: Pinned<Vec<Pinned<Buf>>>, other: Pinned<Vec<Pinned<Buf>>>): int {
  "use inline";
  return orderOfAll<Pinned<Buf>>(self.all(), other.all(), (x, y) => orderOfBytes(x.bytes(), y.bytes()));
}

export function vecVecU8Default(): Pinned<Vec<Pinned<Buf>>> {
  return new Vec<Pinned<Buf>>();
}

export function u32AndReverseU32CmpOrd2(self: [u32, u32], other: [u32, u32]): int {
  return parts2Cmp<u32, u32>(self, other, u32Cmp, reverseU32Cmp);
}

export function u32AndU32CmpOrd2(self: [u32, u32], other: [u32, u32]): int {
  return parts2Cmp<u32, u32>(self, other, u32Cmp, u32Cmp);
}

export function usizeAndUsizeCmpOrd2(self: [usize, usize], other: [usize, usize]): int {
  return parts2Cmp<usize, usize>(self, other, usizeCmp, usizeCmp);
}

export function u32AndU32AndU32CmpOrd2(self: [u32, u32, u32], other: [u32, u32, u32]): int {
  "use inline";
  return parts3Cmp<u32, u32, u32>(self, other, u32Cmp, u32Cmp, u32Cmp);
}

export function u64AndU8sCmpOrd2(self: [u64, Bytes], other: [u64, Bytes]): int {
  return parts2Cmp<u64, Bytes>(self, other, u64Cmp, boxU8sCmp);
}

export function u64AndEitherWidthCmpOrd2(self: [u64, EitherWidth], other: [u64, EitherWidth]): int {
  return parts2Cmp<u64, EitherWidth>(self, other, u64Cmp, ownCmp2);
}

export function typesTypeIdAndMapperIdHash(self: [TypeId, MapperId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fileIdAndTypeNodeIdAndMapperIdHash(self: [FileId, TypeNodeId, MapperId], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u32, u32, u32, FxHasher>(self, other, u32Hash, u32Hash, u32Hash);
}

export function fileIdAndExportedItemHash(self: [FileId, ExportedItem], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, ExportedItem, FxHasher>(self, other, u32Hash, exportedItemHash_2238);
}

export function moduleRefAndModuleRefHash(self: [ModuleRef, ModuleRef], other: Pinned<FxHasher>): void {
  return parts2Hash<ModuleRef, ModuleRef, FxHasher>(self, other, moduleRefHash_40, moduleRefHash_40);
}

export function symAndFileIdHash(self: [Sym, FileId], other: Pinned<FxHasher>): void {
  return parts2Hash<Sym, u32, FxHasher>(self, other, ownHash2, u32Hash);
}

export function boolAndOptionU32AndU32CmpOrd2(self: [boolean, u32 | null, u32], other: [boolean, u32 | null, u32]): int {
  "use inline";
  return parts3Cmp<boolean, u32 | null, u32>(self, other, boolCmp, optionU32Cmp, u32Cmp);
}

export function parserOwnerAndU32CmpOrd2(self: [Owner, u32], other: [Owner, u32]): int {
  return parts2Cmp<u32, u32>(self, other, u32Cmp, u32Cmp);
}

export function u32AndFileIdCmpOrd2(self: [u32, FileId], other: [u32, FileId]): int {
  return parts2Cmp<u32, u32>(self, other, u32Cmp, u32Cmp);
}

export function fileIdAndFnIdCmpOrd2(self: [FileId, FnId], other: [FileId, FnId]): int {
  return parts2Cmp<u32, u32>(self, other, u32Cmp, u32Cmp);
}

export function u32AndU32AndBindScopeIdAndU32CmpOrd2(
  self: [[u32, u32], SemaBindScopeId, u32],
  other: [[u32, u32], SemaBindScopeId, u32],
): int {
  "use inline";
  return parts3Cmp<[u32, u32], u32, u32>(self, other, u32AndU32CmpOrd2, u32Cmp, u32Cmp);
}

export function u8sAndStrAndBoolCmpOrd2(self: [Bytes, string, boolean], other: [Bytes, string, boolean]): int {
  "use inline";
  return parts3Cmp<Bytes, string, boolean>(self, other, boxU8sCmp, strCmpOrd, boolCmp);
}

export function u32AndU32AndVecU8CmpOrd2(self: [u32, u32, Pinned<Buf>], other: [u32, u32, Pinned<Buf>]): int {
  "use inline";
  return parts3Cmp<u32, u32, Pinned<Buf>>(self, other, u32Cmp, u32Cmp, vecU8CmpOrd);
}

export function utilComponentsListAtAndU8CmpOrd2(self: [Wide, u8], other: [Wide, u8]): int {
  return parts2Cmp<Wide, u8>(self, other, u128Cmp, u8Cmp);
}

export function optionU32AndU8sCmpOrd2(self: [u32 | null, Bytes], other: [u32 | null, Bytes]): int {
  return parts2Cmp<u32 | null, Bytes>(self, other, optionU32Cmp, boxU8sCmp);
}

export function optionU32AndOptionU32CmpOrd2(self: [u32 | null, u32 | null], other: [u32 | null, u32 | null]): int {
  "use inline";
  return parts2Cmp<u32 | null, u32 | null>(self, other, optionU32Cmp, optionU32Cmp);
}

export function u32AndReverseU32AndBoolCmpOrd2(self: [u32, u32, boolean], other: [u32, u32, boolean]): int {
  "use inline";
  return parts3Cmp<u32, u32, boolean>(self, other, u32Cmp, reverseU32Cmp, boolCmp);
}

export function reverseUsizeAndU32CmpOrd2(self: [usize, u32], other: [usize, u32]): int {
  return parts2Cmp<usize, u32>(self, other, reverseUsizeCmp, u32Cmp);
}

export function vecU8AndCodeImportKindAndCodeImportFormHash(
  self: [Pinned<Buf>, Pinned<Buf>, CodeImportKind, CodeImportForm],
  other: Pinned<FxHasher>,
): void {
  "use inline";
  return parts4Hash<Pinned<Buf>, Pinned<Buf>, CodeImportKind, CodeImportForm>(
    self,
    other,
    vecU8Hash,
    vecU8Hash,
    codeImportKindHash_24,
    codeImportFormHash_45,
  );
}

export function boolAndU32CmpOrd2(self: [boolean, u32], other: [boolean, u32]): int {
  return parts2Cmp<boolean, u32>(self, other, boolCmp, u32Cmp);
}

export function fileIdAndExprIdHash(self: [FileId, ExprId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function u32AndU8AndU8sAndU32CmpOrd2(self: [u32, u8, Bytes, u32], other: [u32, u8, Bytes, u32]): int {
  "use inline";
  return parts4Cmp<u32, u8, Bytes, u32>(self, other, u32Cmp, u8Cmp, boxU8sCmp, u32Cmp);
}

export function u32AndExprIdAndExprIdCmpOrd2(self: [u32, ExprId, ExprId], other: [u32, ExprId, ExprId]): int {
  "use inline";
  return parts3Cmp<u32, u32, u32>(self, other, u32Cmp, u32Cmp, u32Cmp);
}

export function optionUsizeAndU8sCmpOrd2(self: [usize | null, Bytes], other: [usize | null, Bytes]): int {
  return parts2Cmp<usize | null, Bytes>(self, other, optionUsizeCmp, boxU8sCmp);
}

export function fnIdAndU32CmpOrd2(self: [FnId, u32], other: [FnId, u32]): int {
  return parts2Cmp<u32, u32>(self, other, u32Cmp, u32Cmp);
}

export function symbolIdAndU32AndExprIdCmpOrd2(self: [SymbolId, u32, ExprId], other: [SymbolId, u32, ExprId]): int {
  "use inline";
  return parts3Cmp<u32, u32, u32>(self, other, u32Cmp, u32Cmp, u32Cmp);
}

export function fnIdAndSymbolIdCmpOrd2(self: [FnId, SymbolId], other: [FnId, SymbolId]): int {
  return parts2Cmp<u32, u32>(self, other, u32Cmp, u32Cmp);
}

export function reductionAndOptionSymAndTypesTypeIdsAndUsizeAndTypesTypeIdsAndTypesTypeIdsHash(
  self: [Reduction, [Sym, Lasting<TypeId[]>] | null, usize, Lasting<TypeId[]>, Lasting<TypeId[]>],
  other: Pinned<FxHasher>,
): void {
  "use inline";
  return parts5Hash<Reduction, [Sym, Lasting<TypeId[]>] | null, usize, Lasting<TypeId[]>>(
    self,
    other,
    reductionHash_173,
    optionSymAndBoxTypesTypeIdsHash,
    usizeHash,
    boxTypesTypeIdsHash,
  );
}

export function u32AndU32AndUsizeCmpOrd2(self: [u32, u32, usize], other: [u32, u32, usize]): int {
  "use inline";
  return parts3Cmp<u32, u32, usize>(self, other, u32Cmp, u32Cmp, usizeCmp);
}

export function u32AndBoolAndReverseU32CmpOrd2(self: [u32, boolean, u32], other: [u32, boolean, u32]): int {
  "use inline";
  return parts3Cmp<u32, boolean, u32>(self, other, u32Cmp, boolCmp, reverseU32Cmp);
}

export function i32AndU32CmpOrd2(self: [i32, u32], other: [i32, u32]): int {
  return parts2Cmp<i32, u32>(self, other, i32Cmp, u32Cmp);
}

export function fileIdAndU32AndOptionU8CmpOrd2(self: [FileId, u32, u8 | null], other: [FileId, u32, u8 | null]): int {
  "use inline";
  return parts3Cmp<u32, u32, u8 | null>(self, other, u32Cmp, u32Cmp, optionU8Cmp);
}

export function fileIdAndU32CmpOrd2(self: [FileId, u32], other: [FileId, u32]): int {
  return parts2Cmp<u32, u32>(self, other, u32Cmp, u32Cmp);
}

export function boolAndI32AndU8sCmpOrd2(self: [boolean, i32, Bytes], other: [boolean, i32, Bytes]): int {
  "use inline";
  return parts3Cmp<boolean, i32, Bytes>(self, other, boolCmp, i32Cmp, boxU8sCmp);
}

export function u8sAndUsizeAndU32CmpOrd2(self: [Bytes, usize, u32], other: [Bytes, usize, u32]): int {
  "use inline";
  return parts3Cmp<Bytes, usize, u32>(self, other, boxU8sCmp, usizeCmp, u32Cmp);
}

export function u32AndReverseExprIdCmpOrd2(self: [u32, u32], other: [u32, u32]): int {
  return parts2Cmp<u32, u32>(self, other, u32Cmp, reverseExprIdCmp);
}

export function entryPointKindAndFileIdCmpOrd2(self: [EntryPointKind, FileId], other: [EntryPointKind, FileId]): int {
  return parts2Cmp<EntryPointKind, u32>(self, other, entryPointKindCmp, u32Cmp);
}

export function u32AndOptionUsizeAndBoolAndBoolCmpOrd2(
  self: [[u32, usize | null], boolean, boolean],
  other: [[u32, usize | null], boolean, boolean],
): int {
  "use inline";
  return parts3Cmp<[u32, usize | null], boolean, boolean>(self, other, u32AndOptionUsizeCmpOrd2, boolCmp, boolCmp);
}

export function u32AndStrCmpOrd2(self: [u32, string], other: [u32, string]): int {
  return parts2Cmp<u32, string>(self, other, u32Cmp, strCmpOrd);
}

export function u8AndStrCmpOrd2(self: [u8, string], other: [u8, string]): int {
  return parts2Cmp<u8, string>(self, other, u8Cmp, strCmpOrd);
}

export function thisOwnerAndU32CmpOrd2(self: [ThisOwner, u32], other: [ThisOwner, u32]): int {
  return parts2Cmp<ThisOwner, u32>(self, other, thisOwnerCmp, u32Cmp);
}

export function thisOwnerAndU32AndExprIdCmpOrd2(self: [ThisOwner, u32, ExprId], other: [ThisOwner, u32, ExprId]): int {
  "use inline";
  return parts3Cmp<ThisOwner, u32, u32>(self, other, thisOwnerCmp, u32Cmp, u32Cmp);
}

export function u32AndVecVecU8CmpOrd2(self: [u32, Pinned<Vec<Pinned<Buf>>>], other: [u32, Pinned<Vec<Pinned<Buf>>>]): int {
  "use inline";
  return parts2Cmp<u32, Pinned<Vec<Pinned<Buf>>>>(self, other, u32Cmp, vecVecU8Cmp);
}

export function u8sAndFileIdCmpOrd2(self: [Bytes, FileId], other: [Bytes, FileId]): int {
  return parts2Cmp<Bytes, u32>(self, other, boxU8sCmp, u32Cmp);
}

export function fileIdAndFileIdCmpOrd2(self: [FileId, FileId], other: [FileId, FileId]): int {
  return parts2Cmp<u32, u32>(self, other, u32Cmp, u32Cmp);
}

export function i32AndI32CmpOrd2(self: [i32, i32], other: [i32, i32]): int {
  return parts2Cmp<i32, i32>(self, other, i32Cmp, i32Cmp);
}

export function reverseU64AndUsizeCmpOrd2(self: [u64, usize], other: [u64, usize]): int {
  return parts2Cmp<u64, usize>(self, other, reverseU64Cmp, usizeCmp);
}

export function fileIdAndBoolAndBoolAndFileIdCmpOrd2(
  self: [FileId, boolean, boolean, FileId],
  other: [FileId, boolean, boolean, FileId],
): int {
  "use inline";
  return parts4Cmp<u32, boolean, boolean, u32>(self, other, u32Cmp, boolCmp, boolCmp, u32Cmp);
}

export function u32AndI32CmpOrd2(self: [u32, i32], other: [u32, i32]): int {
  return parts2Cmp<u32, i32>(self, other, u32Cmp, i32Cmp);
}

export function u32AndU64AndU32AndU64CmpOrd2(self: [u32, u64, u32, u64], other: [u32, u64, u32, u64]): int {
  "use inline";
  return parts4Cmp<u32, u64, u32, u64>(self, other, u32Cmp, u64Cmp, u32Cmp, u64Cmp);
}

export function boolAndU32AndExprIdCmpOrd2(self: [boolean, u32, ExprId], other: [boolean, u32, ExprId]): int {
  "use inline";
  return parts3Cmp<boolean, u32, u32>(self, other, boolCmp, u32Cmp, u32Cmp);
}

export function u32AndExprIdCmpOrd2(self: [u32, ExprId], other: [u32, ExprId]): int {
  return parts2Cmp<u32, u32>(self, other, u32Cmp, u32Cmp);
}

export function u64AndU32Hash(self: [[u64, u64, u64], u32], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<[u64, u64, u64], u32, FxHasher>(self, other, u64AndU64Hash2, u32Hash);
}

export function i32AndUsizeAndUsizeCmpOrd2(self: [i32, usize, usize], other: [i32, usize, usize]): int {
  "use inline";
  return parts3Cmp<i32, usize, usize>(self, other, i32Cmp, usizeCmp, usizeCmp);
}

export function u8sAndU8sCmpOrd2(self: [Bytes, Bytes], other: [Bytes, Bytes]): int {
  return parts2Cmp<Bytes, Bytes>(self, other, boxU8sCmp, boxU8sCmp);
}

export function propSourceAndMapperIdAndPropFlagsHash(self: [PropSource, MapperId, PropFlags], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<PropSource, u32, u32, FxHasher>(self, other, propSourceHash_729, u32Hash, u32Hash);
}

export function boolAndU32AndU32AndU32CmpOrd2(self: [boolean, u32, u32, u32], other: [boolean, u32, u32, u32]): int {
  "use inline";
  return parts4Cmp<boolean, u32, u32, u32>(self, other, boolCmp, u32Cmp, u32Cmp, u32Cmp);
}

export function u32AndU32AndBoolCmpOrd2(self: [u32, u32, boolean], other: [u32, u32, boolean]): int {
  "use inline";
  return parts3Cmp<u32, u32, boolean>(self, other, u32Cmp, u32Cmp, boolCmp);
}

export function u32AndU32AndOptionU8sAndU8sCmpOrd2(self: [u32, u32, [Bytes | null, Bytes]], other: [u32, u32, [Bytes | null, Bytes]]): int {
  "use inline";
  return parts3Cmp<u32, u32, [Bytes | null, Bytes]>(self, other, u32Cmp, u32Cmp, optionU8sAndU8sCmpOrd2);
}

export function u8AndU32AndUsizeCmpOrd2(self: [u8, u32, usize], other: [u8, u32, usize]): int {
  "use inline";
  return parts3Cmp<u8, u32, usize>(self, other, u8Cmp, u32Cmp, usizeCmp);
}

export function boolAndBoolAndReverseI32AndReverseU32CmpOrd2(self: [boolean, boolean, i32, u32], other: [boolean, boolean, i32, u32]): int {
  "use inline";
  return parts4Cmp<boolean, boolean, i32, u32>(self, other, boolCmp, boolCmp, reverseI32Cmp, reverseU32Cmp);
}

export function u32AndFnIdCmpOrd2(self: [u32, FnId], other: [u32, FnId]): int {
  return parts2Cmp<u32, u32>(self, other, u32Cmp, u32Cmp);
}

export function fnIdAndU32AndExprIdCmpOrd2(self: [FnId, u32, ExprId], other: [FnId, u32, ExprId]): int {
  "use inline";
  return parts3Cmp<u32, u32, u32>(self, other, u32Cmp, u32Cmp, u32Cmp);
}

export function u32AndUsizeCmpOrd2(self: [u32, usize], other: [u32, usize]): int {
  return parts2Cmp<u32, usize>(self, other, u32Cmp, usizeCmp);
}

export function fileIdAndBoolAndFailureOrderCmpOrd2(
  self: [FileId, [boolean, FailureOrder]],
  other: [FileId, [boolean, FailureOrder]],
): int {
  return parts2Cmp<u32, [boolean, FailureOrder]>(self, other, u32Cmp, boolAndFailureOrderCmpOrd2);
}

export function boolAndU32AndReverseU32AndU32CmpOrd2(self: [boolean, u32, u32, u32], other: [boolean, u32, u32, u32]): int {
  "use inline";
  return parts4Cmp<boolean, u32, u32, u32>(self, other, boolCmp, u32Cmp, reverseU32Cmp, u32Cmp);
}

export function fileIdAndFailureOrderCmpOrd2(self: [FileId, FailureOrder], other: [FileId, FailureOrder]): int {
  return parts2Cmp<u32, FailureOrder>(self, other, u32Cmp, ownCmp2);
}

export function u32AndTypedFilesOrderAndUsizeCmpOrd2(self: [u32, Order, usize], other: [u32, Order, usize]): int {
  "use inline";
  return parts3Cmp<u32, Order, usize>(self, other, u32Cmp, orderCmp_1359, usizeCmp);
}

export function fileIdAndExprIdCmpOrd2(self: [FileId, ExprId], other: [FileId, ExprId]): int {
  return parts2Cmp<u32, u32>(self, other, u32Cmp, u32Cmp);
}

export function usizeAndBoolCmpOrd2(self: [usize, boolean], other: [usize, boolean]): int {
  return parts2Cmp<usize, boolean>(self, other, usizeCmp, boolCmp);
}

export function u32AndU32AndU32AndBoolCmpOrd2(self: [u32, u32, u32, boolean], other: [u32, u32, u32, boolean]): int {
  "use inline";
  return parts4Cmp<u32, u32, u32, boolean>(self, other, u32Cmp, u32Cmp, u32Cmp, boolCmp);
}

export function reverseU32AndUsizeCmpOrd2(self: [u32, usize], other: [u32, usize]): int {
  return parts2Cmp<u32, usize>(self, other, reverseU32Cmp, usizeCmp);
}

export function fileIdAndStmtIdCmpOrd2(self: [FileId, StmtId], other: [FileId, StmtId]): int {
  return parts2Cmp<u32, u32>(self, other, u32Cmp, u32Cmp);
}

export function u32AndOptionFileIdAndTypeNodeIdAndBoxU8ssHash(
  self: [u32, [FileId, TypeNodeId] | null, Lasting<Bytes[]>],
  other: Pinned<FxHasher>,
): void {
  "use inline";
  return parts3Hash<u32, [FileId, TypeNodeId] | null, Lasting<Bytes[]>, FxHasher>(
    self,
    other,
    u32Hash,
    optionFileIdAndTypeNodeIdHash,
    boxBoxU8ssHash,
  );
}

export function typeKeyAndOptionProvenanceKeyHash(self: [TypeKey, Pinned<ProvenanceKey> | null], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<TypeKey, Pinned<ProvenanceKey> | null, FxHasher>(self, other, typeKeyHash_1581, optionProvenanceKeyHash);
}

export function usizeAndReverseUsizeCmpOrd2(self: [usize, usize], other: [usize, usize]): int {
  return parts2Cmp<usize, usize>(self, other, usizeCmp, reverseUsizeCmp);
}

export function u64AndU32CmpOrd2(self: [u64, u32], other: [u64, u32]): int {
  return parts2Cmp<u64, u32>(self, other, u64Cmp, u32Cmp);
}

export function alternativesMemberNameAndOptionClassIdHash(
  self: [ImportSitesAlternativesMemberName, ClassId | null],
  other: Pinned<FxHasher>,
): void {
  "use inline";
  return parts2Hash<ImportSitesAlternativesMemberName, ClassId | null, FxHasher>(self, other, memberNameHash_364, optionClassIdHash);
}

export function astNodeAndBoolHash(self: [WalkNode, boolean], other: Pinned<FxHasher>): void {
  return parts2Hash<WalkNode, boolean, FxHasher>(self, other, nodeNodeHash, boolHash);
}

export function astNodeAndU8Hash(self: [WalkNode, u8], other: Pinned<FxHasher>): void {
  return parts2Hash<WalkNode, u8, FxHasher>(self, other, nodeNodeHash, u8Hash);
}

export function astNodeAndU8sHash(self: [WalkNode, Bytes], other: Pinned<FxHasher>): void {
  return parts2Hash<WalkNode, Bytes, FxHasher>(self, other, nodeNodeHash, boxU8sHash);
}

export function atomAndCodeImportKindHash(self: [SemaAtom, CodeImportKind], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, CodeImportKind, FxHasher>(self, other, u32Hash, codeImportKindHash_24);
}

export function atomAndFnIdHash(self: [SemaAtom, FnId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function atomAndStorePlaceHash(self: [SemaAtom, StorePlace], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, StorePlace, FxHasher>(self, other, u32Hash, storePlaceHash_25);
}

export function atomAndU32AndFileIdHash(self: [SemaAtom, u32, FileId], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u32, u32, u32, FxHasher>(self, other, u32Hash, u32Hash, u32Hash);
}

export function atomAndU32Hash(self: [SemaAtom, u32], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function atomAndUsizeHash(self: [SemaAtom, usize, usize], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u32, usize, usize, FxHasher>(self, other, u32Hash, usizeHash, usizeHash);
}

export function bindScopeIdAndAtomHash(self: [SemaBindScopeId, SemaAtom], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function boolAndAstNodeHash(self: [boolean, WalkNode], other: Pinned<FxHasher>): void {
  return parts2Hash<boolean, WalkNode, FxHasher>(self, other, boolHash, nodeNodeHash);
}

export function boolAndU64Hash(self: [boolean, u64], other: Pinned<FxHasher>): void {
  return parts2Hash<boolean, u64, FxHasher>(self, other, boolHash, u64Hash);
}

export function checkQueryAndOptionFileIdHash(self: [Query, FileId | null], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<Query, FileId | null, FxHasher>(self, other, queryHash_1348, optionFileIdHash);
}

export function classIdAndAtomHash(self: [ClassId, SemaAtom], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function convertNamedAndNameHash(self: [Named, AstNameName], other: Pinned<FxHasher>): void {
  return parts2Hash<Named, AstNameName, FxHasher>(self, other, namedHash_149, ownHash2);
}

export function declClassAndNameHash(self: [AstDeclClass, AstNameName], other: Pinned<FxHasher>): void {
  return parts2Hash<AstDeclClass, AstNameName, FxHasher>(self, other, ownHash2, ownHash2);
}

export function enclosingAndOptionExprIdAndTypesTypeIdAndU32Hash(
  self: [Enclosing, ExprId | null, TypeId, u32],
  other: Pinned<FxHasher>,
): void {
  "use inline";
  return parts4Hash<Enclosing, ExprId | null, u32, u32>(self, other, ownHash2, optionExprIdHash, u32Hash, u32Hash);
}

export function exportedItemAndFileIdHash(self: [ExportedItem, FileId], other: Pinned<FxHasher>): void {
  return parts2Hash<ExportedItem, u32, FxHasher>(self, other, exportedItemHash_2238, u32Hash);
}

export function exprAndSemanticScopeHash(self: [AstExprExpr, LintSemanticScope], other: Pinned<FxHasher>): void {
  return parts2Hash<AstExprExpr, LintSemanticScope, FxHasher>(self, other, ownHash2, ownHash2);
}

export function exprAndUsizeHash(self: [AstExprExpr, usize], other: Pinned<FxHasher>): void {
  return parts2Hash<AstExprExpr, usize, FxHasher>(self, other, ownHash2, usizeHash);
}

export function exprIdAndBoolHash(self: [ExprId, boolean], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, boolean, FxHasher>(self, other, u32Hash, boolHash);
}

export function exprIdAndBools2AndUsizeHash(self: [ExprId, [boolean, boolean], usize, usize], other: Pinned<FxHasher>): void {
  "use inline";
  return parts4Hash<u32, [boolean, boolean], usize, usize>(self, other, u32Hash, bools2Hash, usizeHash, usizeHash);
}

export function exprIdAndU32Hash(self: [ExprId, u32], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fileIdAndAtomHash(self: [FileId, SemaAtom], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fileIdAndBindDeclHash(self: [FileId, Decl], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, Decl, FxHasher>(self, other, u32Hash, declHash_126);
}

export function fileIdAndBindScopeIdAndU32AndAtomHash(self: [FileId, SemaBindScopeId, u32, SemaAtom], other: Pinned<FxHasher>): void {
  "use inline";
  return parts4Hash<u32, u32, u32, u32>(self, other, u32Hash, u32Hash, u32Hash, u32Hash);
}

export function fileIdAndCallIdHash(self: [FileId, CallId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fileIdAndClassIdHash(self: [FileId, ClassId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fileIdAndErrorsPassedHash(self: [FileId, Passed], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, Passed, FxHasher>(self, other, u32Hash, passedHash_119);
}

export function fileIdAndExprIdAndTypesTypeIdHash(self: [FileId, ExprId, TypeId], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u32, u32, u32, FxHasher>(self, other, u32Hash, u32Hash, u32Hash);
}

export function fileIdAndFileIdHash(self: [FileId, FileId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fileIdAndFlowIdAndU32AndU64Hash(self: [FileId, FlowId, u32, u64], other: Pinned<FxHasher>): void {
  "use inline";
  return parts4Hash<u32, u32, u32, u64>(self, other, u32Hash, u32Hash, u32Hash, u64Hash);
}

export function fileIdAndFlowIdHash(self: [FileId, FlowId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fileIdAndFnIdHash(self: [FileId, FnId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fileIdAndOptionFnIdHash(self: [FileId, FnId | null], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<u32, FnId | null, FxHasher>(self, other, u32Hash, optionFnIdHash);
}

export function fileIdAndPropIdHash(self: [FileId, PropId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fileIdAndSemaNodeHash(self: [FileId, SemaNodeNode], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fileIdAndSmallVecAtomAndPropFlagsAndTypesTypeIds4Hash(
  self: [FileId, Pinned<Vec<[SemaAtom, PropFlags, TypeId]>>],
  other: Pinned<FxHasher>,
): void {
  "use inline";
  return parts2Hash<u32, Pinned<Vec<[SemaAtom, PropFlags, TypeId]>>, FxHasher>(
    self,
    other,
    u32Hash,
    smallVecAtomAtomAndPropFlagsAndTypesTypeIds4Hash,
  );
}

export function fileIdAndStmtIdAndU32AndTypesTypeIdHash(self: [FileId, StmtId, u32, u32, TypeId], other: Pinned<FxHasher>): void {
  "use inline";
  return parts5Hash<u32, u32, u32, u32>(self, other, u32Hash, u32Hash, u32Hash, u32Hash);
}

export function fileIdAndStmtIdHash(self: [FileId, StmtId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fileIdAndSymbolIdHash(self: [FileId, SymbolId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fileIdAndTypeNodeIdHash(self: [FileId, TypeNodeId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fileIdAndU32AndU64AndFlowIdAndReducedLabelsHash(
  self: [FileId, u32, u64, [FlowId, ReducedLabels]],
  other: Pinned<FxHasher>,
): void {
  "use inline";
  return parts4Hash<u32, u32, u64, [FlowId, ReducedLabels]>(self, other, u32Hash, u32Hash, u64Hash, flowIdAndReducedLabelsHash);
}

export function flowIdAndReducedLabelsEqPartialEq2(self: [FlowId, ReducedLabels], other: [FlowId, ReducedLabels]): boolean {
  return parts2Eq<u32, ReducedLabels>(self, other, atomEq, ownEq);
}

export function fileIdAndVarDeclIdAndBoolHash(self: [FileId, VarDeclId, boolean], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u32, u32, boolean, FxHasher>(self, other, u32Hash, u32Hash, boolHash);
}

export function flowIdAndReducedLabelsHash(self: [FlowId, ReducedLabels], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, ReducedLabels, FxHasher>(self, other, u32Hash, ownHash2);
}

export function fnIdAndAtomHash(self: [FnId, SemaAtom], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fnIdAndBoolAndAtomHash(self: [FnId, boolean, SemaAtom], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u32, boolean, u32, FxHasher>(self, other, u32Hash, boolHash, u32Hash);
}

export function fnIdAndCallScopeHash(self: [FnId, CallScope], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, CallScope, FxHasher>(self, other, u32Hash, ownHash2);
}

export function fnIdAndOptionAtomHash(self: [FnId, SemaAtom | null], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<u32, SemaAtom | null, FxHasher>(self, other, u32Hash, optionAtomAtomHash);
}

export function fnIdAndU32Hash(self: [FnId, u32], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function identifierIdAndU32Hash(self: [IdentifierId, u32], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function listHolderAndStmtIdHash(self: [ListHolder, StmtId], other: Pinned<FxHasher>): void {
  return parts2Hash<ListHolder, u32, FxHasher>(self, other, listHolderHash_55, u32Hash);
}

export function moduleRefAndAtomHash(self: [ModuleRef, SemaAtom], other: Pinned<FxHasher>): void {
  return parts2Hash<ModuleRef, u32, FxHasher>(self, other, moduleRefHash_40, u32Hash);
}

export function moduleRefAndDiscriminantModuleRequestKindHash(self: [ModuleRef, int], other: Pinned<FxHasher>): void {
  return parts2Hash<ModuleRef, int, FxHasher>(self, other, moduleRefHash_40, discriminantModuleRequestKindHash);
}

export function moduleRefAndImportPhaseHash(self: [ModuleRef, ImportPhase], other: Pinned<FxHasher>): void {
  return parts2Hash<ModuleRef, ImportPhase, FxHasher>(self, other, moduleRefHash_40, importPhaseHash_3179);
}

export function nameAndImportExportRecordWhenHash(self: [AstNameName, When], other: Pinned<FxHasher>): void {
  return parts2Hash<AstNameName, When, FxHasher>(self, other, ownHash2, whenHash_51);
}

export function ptrImportExportMapFactsAndBoolHash(self: [Pinned<Facts> | null, boolean], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<Pinned<Facts> | null, boolean, FxHasher>(self, other, ptrImportExportMapFactsHash, boolHash);
}

export function ptrInferredFromUseUsageAndPtrInferredFromUseUsageAndBoolHash(
  self: [Pinned<Usage> | null, Pinned<Usage> | null, boolean],
  other: Pinned<FxHasher>,
): void {
  "use inline";
  return parts3Hash<Pinned<Usage> | null, Pinned<Usage> | null, boolean, FxHasher>(
    self,
    other,
    ptrInferredFromUseUsageHash,
    ptrInferredFromUseUsageHash,
    boolHash,
  );
}

export function rulePluginAndStrHash(self: [Plugin, string], other: Pinned<FxHasher>): void {
  return parts2Hash<Plugin, string, FxHasher>(self, other, pluginHash_123, strHash);
}

export function rulePluginAndU8sHash(self: [Plugin, Bytes], other: Pinned<FxHasher>): void {
  return parts2Hash<Plugin, Bytes, FxHasher>(self, other, pluginHash_123, boxU8sHash);
}

export function semanticScopeAndNameHash(self: [LintSemanticScope, AstNameName], other: Pinned<FxHasher>): void {
  return parts2Hash<LintSemanticScope, AstNameName, FxHasher>(self, other, ownHash2, ownHash2);
}

export function strAndStrHash(self: [string, string], other: Pinned<FxHasher>): void {
  return parts2Hash<string, string, FxHasher>(self, other, strHash, strHash);
}

export function symAndAtomHash(self: [Sym, SemaAtom], other: Pinned<FxHasher>): void {
  return parts2Hash<Sym, u32, FxHasher>(self, other, ownHash2, u32Hash);
}

export function symAndBoolHash(self: [Sym, boolean], other: Pinned<FxHasher>): void {
  return parts2Hash<Sym, boolean, FxHasher>(self, other, ownHash2, boolHash);
}

export function symAndFileIdAndBindScopeIdAndErrorsDeclarationEmitMeaningHash(
  self: [Sym, FileId, SemaBindScopeId, Meaning],
  other: Pinned<FxHasher>,
): void {
  "use inline";
  return parts4Hash<Sym, u32, u32, Meaning>(self, other, ownHash2, u32Hash, u32Hash, meaningHash_50);
}

export function symAndFileIdAndBindScopeIdHash(self: [Sym, FileId, SemaBindScopeId], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<Sym, u32, u32, FxHasher>(self, other, ownHash2, u32Hash, u32Hash);
}

export function symAndFileIdAndResolutionModeHash(self: [Sym, FileId, ResolutionMode], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<Sym, u32, ResolutionMode, FxHasher>(self, other, ownHash2, u32Hash, resolutionModeHash_2272);
}

export function symAndSymHash(self: [Sym, Sym], other: Pinned<FxHasher>): void {
  return parts2Hash<Sym, Sym, FxHasher>(self, other, ownHash2, ownHash2);
}

export function symAndTypesEnumValueHash(self: [Sym, EnumValue], other: Pinned<FxHasher>): void {
  return parts2Hash<Sym, EnumValue, FxHasher>(self, other, ownHash2, enumValueHash_368);
}

export function symAndTypesTypeIdHash(self: [Sym, TypeId], other: Pinned<FxHasher>): void {
  return parts2Hash<Sym, u32, FxHasher>(self, other, ownHash2, u32Hash);
}

export function symbolIdAndAtomHash(self: [SymbolId, SemaAtom], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function symbolIdAndBoolHash(self: [SymbolId, boolean], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, boolean, FxHasher>(self, other, u32Hash, boolHash);
}

export function symbolIdAndBuiltinIdHash(self: [SymbolId, BuiltinId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, BuiltinId, FxHasher>(self, other, u32Hash, builtinIdHash_10);
}

export function symbolIdAndOptionAtomHash(self: [SymbolId, SemaAtom | null], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<u32, SemaAtom | null, FxHasher>(self, other, u32Hash, optionAtomAtomHash);
}

export function symbolIdAndU32Hash(self: [SymbolId, u32], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function tableIdAndAtomHash(self: [TableId, SemaAtom], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function tyTypeAndTyTypeHash(self: [TypesTyType, TypesTyType], other: Pinned<FxHasher>): void {
  return parts2Hash<TypesTyType, TypesTyType, FxHasher>(self, other, ownHash2, ownHash2);
}

export function typeOpAndTypesTypeIdHash(self: [TypeOp, TypeId], other: Pinned<FxHasher>): void {
  return parts2Hash<TypeOp, u32, FxHasher>(self, other, typeOpHash_464, u32Hash);
}

export function typedFilesPlaceAndU32Hash(self: [Place, u32, u32], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<Place, u32, u32, FxHasher>(self, other, placeHash_24, u32Hash, u32Hash);
}

export function typedFilesShapeAndU32Hash(self: [Shape, u32, u32], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<Shape, u32, u32, FxHasher>(self, other, shapeHash_79, u32Hash, u32Hash);
}

export function typesTypeIdAndAtomAndOptionTypesTypeIdHash(self: [TypeId, SemaAtom, TypeId | null], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u32, u32, TypeId | null, FxHasher>(self, other, u32Hash, u32Hash, optionTypesTypeIdHash);
}

export function typesTypeIdAndBoolHash(self: [TypeId, boolean], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, boolean, FxHasher>(self, other, u32Hash, boolHash);
}

export function typesTypeIdAndMapperIdAndAtomHash(self: [TypeId, MapperId, SemaAtom], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u32, u32, u32, FxHasher>(self, other, u32Hash, u32Hash, u32Hash);
}

export function typesTypeIdAndPtrInferredFromUseMembersByNameHash(
  self: [TypeId, Gc<Ref<MembersByName>> | null],
  other: Pinned<FxHasher>,
): void {
  "use inline";
  return parts2Hash<u32, Gc<Ref<MembersByName>> | null, FxHasher>(self, other, u32Hash, ptrInferredFromUseMembersByNameHash);
}

export function typesTypeIdAndTypeQuestionHash(self: [TypeId, TypeQuestion], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, TypeQuestion, FxHasher>(self, other, u32Hash, typeQuestionHash_715);
}

export function typesTypeIdAndTypesTypeIdAndBoolHash(self: [TypeId, TypeId, boolean, boolean], other: Pinned<FxHasher>): void {
  "use inline";
  return parts4Hash<u32, u32, boolean, boolean>(self, other, u32Hash, u32Hash, boolHash, boolHash);
}

export function typesTypeIdAndTypesTypeIdHash(self: [TypeId, TypeId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function typesTypeIdAndU32Hash(self: [TypeId, u32], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function typesTypeIdAndU8Hash(self: [TypeId, u8], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u8, FxHasher>(self, other, u32Hash, u8Hash);
}

export function typesTypeIdAndVocabularySignatureKindHash(self: [TypeId, SignatureKind], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, SignatureKind, FxHasher>(self, other, u32Hash, signatureKindHash_353);
}

export function u32AndAtomHash(self: [u32, SemaAtom], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function u32AndBoolAndU8sHash(self: [u32, boolean, Bytes], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u32, boolean, Bytes, FxHasher>(self, other, u32Hash, boolHash, boxU8sHash);
}

export function u32AndClassScopeAnalyzerMemberKeyHash(self: [u32, MemberKey], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, MemberKey, FxHasher>(self, other, u32Hash, ownHash2);
}

export function u32AndFnIdAndU32Hash(self: [u32, FnId, u32, u32], other: Pinned<FxHasher>): void {
  "use inline";
  return parts4Hash<u32, u32, u32, u32>(self, other, u32Hash, u32Hash, u32Hash, u32Hash);
}

export function u32AndFollowedKeyHash(self: [u32, FollowedKey], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, FollowedKey, FxHasher>(self, other, u32Hash, followedKeyHash_709);
}

export function u32AndFunctionPartHash(self: [u32, Part], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, Part, FxHasher>(self, other, u32Hash, partHash_49);
}

export function u32AndInstructionIdHash(self: [u32, InstructionId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function u32AndNameHash(self: [u32, AstNameName], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, AstNameName, FxHasher>(self, other, u32Hash, ownHash2);
}

export function u32AndOptionSemanticSymbolHash(self: [u32, SemanticSymbol | null], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<u32, SemanticSymbol | null, FxHasher>(self, other, u32Hash, optionSemanticSymbolHash);
}

export function u32AndStepToPartHash(self: [u32, StepToPart], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, StepToPart, FxHasher>(self, other, u32Hash, stepToPartHash_1150);
}

export function u32AndBoolHash(self: [u32, u32, boolean], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u32, u32, boolean, FxHasher>(self, other, u32Hash, u32Hash, boolHash);
}

export function u32AndU32Hash22(self: [u32, u32], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function u32AndU8sHash(self: [u32, Bytes], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, Bytes, FxHasher>(self, other, u32Hash, boxU8sHash);
}

export function u32AndUsizeHash(self: [u32, usize], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, usize, FxHasher>(self, other, u32Hash, usizeHash);
}

export function u32AndWriterNodeShapeHash(self: [u32, NodeShape], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, NodeShape, FxHasher>(self, other, u32Hash, nodeShapeHash_221);
}

export function u64AndU64Hash(self: [u64, u64], other: Pinned<FxHasher>): void {
  return parts2Hash<u64, u64, FxHasher>(self, other, u64Hash, u64Hash);
}

export function u8AndU8sHash(self: [u8, Bytes], other: Pinned<FxHasher>): void {
  return parts2Hash<u8, Bytes, FxHasher>(self, other, u8Hash, boxU8sHash);
}

export function u8sAndBoolHash(self: [Bytes, boolean], other: Pinned<FxHasher>): void {
  return parts2Hash<Bytes, boolean, FxHasher>(self, other, boxU8sHash, boolHash);
}

export function u8sAndImportOrderImportKindHash(self: [Bytes, ImportKind], other: Pinned<FxHasher>): void {
  return parts2Hash<Bytes, ImportKind, FxHasher>(self, other, boxU8sHash, importKindHash_75);
}

export function usizeAndMapperIdHash(self: [usize, MapperId], other: Pinned<FxHasher>): void {
  return parts2Hash<usize, u32, FxHasher>(self, other, usizeHash, u32Hash);
}

export function usizeAndNameHash(self: [usize, AstNameName], other: Pinned<FxHasher>): void {
  return parts2Hash<usize, AstNameName, FxHasher>(self, other, usizeHash, ownHash2);
}

export function usizeAndU8sHash(self: [usize, Bytes], other: Pinned<FxHasher>): void {
  return parts2Hash<usize, Bytes, FxHasher>(self, other, usizeHash, boxU8sHash);
}

export function valuesGlobalAndRcU8sHash(self: [Global, Pinned<Rc<Bytes, Bytes>>], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<Global, Pinned<Rc<Bytes, Bytes>>, FxHasher>(self, other, globalHash_12, throughhash2_void);
}

export function vecU8AndHostLoaderHash(self: [Pinned<Buf>, HostLoader], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<Pinned<Buf>, u8, FxHasher>(self, other, vecU8Hash, u8Hash);
}

export function vecU8AndU32Hash(self: [Pinned<Buf>, u32], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<Pinned<Buf>, u32, FxHasher>(self, other, vecU8Hash, u32Hash);
}

export function astRefAndU32Hash(self: [AstRef, u32], other: Pinned<OneShotHasher>): void {
  return parts2Hash<u64, u32, OneShotHasher>(self, other, astRefHash, u32Hash);
}

export function newIdNodeAndU64Hash(self: [u32, u64], other: Pinned<OneShotHasher>): void {
  return parts2Hash<u32, u64, OneShotHasher>(self, other, u32Hash, u64Hash);
}

export function newIdNodeNodeAndU64EqPartialEq2(self: [u32, u64], other: [u32, u64]): boolean {
  return parts2Eq<u32, u64>(self, other, atomEq, idEq);
}

export function stringIDAndU8AndModulePhaseHash(self: [StringID, u8, ModulePhase], other: Pinned<OneShotHasher>): void {
  "use inline";
  return parts3Hash<u32, u8, ModulePhase, OneShotHasher>(self, other, u32Hash, u8Hash, modulePhaseHash_177);
}

export function stringIDAndU8AndModulePhaseEqPartialEq2(self: [StringID, u8, ModulePhase], other: [StringID, u8, ModulePhase]): boolean {
  "use inline";
  return parts3Eq<u32, u8, ModulePhase>(self, other, atomEq, behaviorEq, modulePhaseEq);
}

export function u32AndStoreStrHash(self: [u32, Bytes], other: Pinned<OneShotHasher>): void {
  return parts2Hash<u32, Bytes, OneShotHasher>(self, other, u32Hash, boxU8sHash_2);
}

export function u32AndStoreStrEqPartialEq2(self: [u32, Bytes], other: [u32, Bytes]): boolean {
  return parts2Eq<u32, Bytes>(self, other, atomEq, boxU8sEqPartialEq);
}

export function u32AndU32Hash(self: [u32, u32], other: Pinned<OneShotHasher>): void {
  return parts2Hash<u32, u32, OneShotHasher>(self, other, u32Hash, u32Hash);
}

export function u32AndU32EqPartialEq2(self: [u32, u32], other: [u32, u32]): boolean {
  return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
}

export function u32AndU64Hash(self: [u32, u64], other: Pinned<OneShotHasher>): void {
  return parts2Hash<u32, u64, OneShotHasher>(self, other, u32Hash, u64Hash);
}

export function u32AndU64EqPartialEq2(self: [u32, u64], other: [u32, u64]): boolean {
  return parts2Eq<u32, u64>(self, other, atomEq, idEq);
}

export function u32AndU8Hash(self: [u32, u8], other: Pinned<OneShotHasher>): void {
  return parts2Hash<u32, u8, OneShotHasher>(self, other, u32Hash, u8Hash);
}

export function u32AndU8EqPartialEq2(self: [u32, u8], other: [u32, u8]): boolean {
  return parts2Eq<u32, u8>(self, other, atomEq, behaviorEq);
}

export function u64AndBehaviorHash(self: [u64, u64, Behavior], other: Pinned<OneShotHasher>): void {
  "use inline";
  return parts3Hash<u64, u64, u8, OneShotHasher>(self, other, u64Hash, u64Hash, u8Hash);
}

export function u64AndU64AndBehaviorBehaviorEqPartialEq2(self: [u64, u64, Behavior], other: [u64, u64, Behavior]): boolean {
  "use inline";
  return parts3Eq<u64, u64, u8>(self, other, idEq, idEq, behaviorEq);
}

export function atomAndResolutionModeHash(self: [SemaAtom, ResolutionMode], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, ResolutionMode, FxHasher>(self, other, u32Hash, resolutionModeHash_2272);
}

export function memberNameAndBoolHash(self: [AotAnswersMemberName, boolean], other: Pinned<FxHasher>): void {
  return parts2Hash<AotAnswersMemberName, boolean, FxHasher>(self, other, memberNameHash_197, boolHash);
}

export function memberNameAndObjectMemberKindHash(self: [AotAnswersMemberName, ObjectMemberKind], other: Pinned<FxHasher>): void {
  return parts2Hash<AotAnswersMemberName, ObjectMemberKind, FxHasher>(self, other, memberNameHash_197, objectMemberKindHash_221);
}

export function astNodeAndNameAndBoolHash(self: [WalkNode, AstNameName, boolean], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<WalkNode, AstNameName, boolean, FxHasher>(self, other, nodeNodeHash, ownHash2, boolHash);
}

export function atomAndBoolHash(self: [SemaAtom, boolean], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, boolean, FxHasher>(self, other, u32Hash, boolHash);
}

export function atomAndU32AndAtomAndOptionFileIdHash(self: [SemaAtom, u32, SemaAtom, FileId | null], other: Pinned<FxHasher>): void {
  "use inline";
  return parts4Hash<u32, u32, u32, FileId | null>(self, other, u32Hash, u32Hash, u32Hash, optionFileIdHash);
}

export function boolAndU8sHash(self: [boolean, Bytes], other: Pinned<FxHasher>): void {
  return parts2Hash<boolean, Bytes, FxHasher>(self, other, boolHash, boxU8sHash);
}

export function builtinIdAndAtomHash(self: [BuiltinId, SemaAtom], other: Pinned<FxHasher>): void {
  return parts2Hash<BuiltinId, u32, FxHasher>(self, other, builtinIdHash_10, u32Hash);
}

export function callIdAndVecRcU8sHash(self: [CallId, Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<u32, Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>, FxHasher>(self, other, u32Hash, vecRcU8sHash);
}

export function cowU8sAndHostLoaderHash(self: [Cow<Bytes, Pinned<Buf>>, HostLoader], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<Cow<Bytes, Pinned<Buf>>, u8, FxHasher>(self, other, cowU8sHash, u8Hash);
}

export function declClassAndMemberAccessValueHash(self: [AstDeclClass, MemberAccessValue], other: Pinned<FxHasher>): void {
  return parts2Hash<AstDeclClass, MemberAccessValue, FxHasher>(self, other, ownHash2, memberAccessValueHash_13);
}

export function exprIdAndExprIdHash(self: [ExprId, ExprId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function exprIdAndU8sHash(self: [ExprId, Bytes], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, Bytes, FxHasher>(self, other, u32Hash, boxU8sHash);
}

export function fileIdAndFileIdsHash(self: [FileId, Lasting<FileId[]>], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<u32, Lasting<FileId[]>, FxHasher>(self, other, u32Hash, fileIdsHash);
}

export function fileIdAndLeftOutDeclarationHash(self: [FileId, Declaration], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, Declaration, FxHasher>(self, other, u32Hash, declarationHash_10);
}

export function fileIdAndModuleRefHash(self: [FileId, ModuleRef], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, ModuleRef, FxHasher>(self, other, u32Hash, moduleRefHash_40);
}

export function fileIdAndPatIdHash(self: [FileId, PatId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fileIdAndSyntheticExportIdHash(self: [FileId, SyntheticExportId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fileIdAndU32AndFileIdHash(self: [FileId, u32, FileId], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u32, u32, u32, FxHasher>(self, other, u32Hash, u32Hash, u32Hash);
}

export function fileIdAndVarDeclIdHash(self: [FileId, VarDeclId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function fnIdAndVecBoolAndOptionRcU8sHash(
  self: [FnId, Pinned<Vec<[boolean, Pinned<Rc<Bytes, Bytes>> | null]>>],
  other: Pinned<FxHasher>,
): void {
  "use inline";
  return parts2Hash<u32, Pinned<Vec<[boolean, Pinned<Rc<Bytes, Bytes>> | null]>>, FxHasher>(
    self,
    other,
    u32Hash,
    vecBoolAndOptionRcU8sHash,
  );
}

export function identifierIdAndBoolHash(self: [IdentifierId, boolean], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, boolean, FxHasher>(self, other, u32Hash, boolHash);
}

export function moduleRefAndAtomHash2(self: [ModuleRef, SemaAtom, SemaAtom], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<ModuleRef, u32, u32, FxHasher>(self, other, moduleRefHash_40, u32Hash, u32Hash);
}

export function nameAndNameHash(self: [AstNameName, AstNameName], other: Pinned<FxHasher>): void {
  return parts2Hash<AstNameName, AstNameName, FxHasher>(self, other, ownHash2, ownHash2);
}

export function ptrImportExportMapFactsAndBoolAndOptionU8sHash(
  self: [[Pinned<Facts> | null, boolean], Bytes | null],
  other: Pinned<FxHasher>,
): void {
  "use inline";
  return parts2Hash<[Pinned<Facts> | null, boolean], Bytes | null, FxHasher>(
    self,
    other,
    ptrImportExportMapFactsAndBoolHash,
    optionU8sHash,
  );
}

export function ptrImportExportMapFactsAndBoolEqPartialEq2(
  self: [Pinned<Facts> | null, boolean],
  other: [Pinned<Facts> | null, boolean],
): boolean {
  "use inline";
  return parts2Eq<Pinned<Facts> | null, boolean>(self, other, ptrImportExportMapFactsEq, boolEq);
}

export function ptrTypesPropAndMapperIdHash(self: [Pinned<SemaTypesProp> | null, MapperId], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<Pinned<SemaTypesProp> | null, u32, FxHasher>(self, other, ptrTypesPropHash, u32Hash);
}

export function sigIdAndU32Hash(self: [SigId, u32], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function symAndPropFlagsHash(self: [Sym, PropFlags], other: Pinned<FxHasher>): void {
  return parts2Hash<Sym, u32, FxHasher>(self, other, ownHash2, u32Hash);
}

export function typesTypeIdAndTypesTypeIdAndU16Hash(self: [TypeId, TypeId, u16], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u32, u32, u16, FxHasher>(self, other, u32Hash, u32Hash, u16Hash);
}

export function u32AndExprIdAndBoolHash(self: [u32, ExprId, boolean], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u32, u32, boolean, FxHasher>(self, other, u32Hash, u32Hash, boolHash);
}

export function u32AndFnIdHash(self: [u32, FnId, FnId], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u32, u32, u32, FxHasher>(self, other, u32Hash, u32Hash, u32Hash);
}

export function u32AndIncomingAndU32Hash(self: [u32, Incoming, u32], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u32, Incoming, u32, FxHasher>(self, other, u32Hash, incomingHash_55, u32Hash);
}

export function u32AndSymbolIdHash(self: [u32, SymbolId], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function u8sAndBoolAndCowU8sHash(self: [Bytes, boolean, Cow<Bytes, Pinned<Buf>>], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<Bytes, boolean, Cow<Bytes, Pinned<Buf>>, FxHasher>(self, other, boxU8sHash, boolHash, cowU8sHash);
}

export function u8sAndU8sHash(self: [Bytes, Bytes], other: Pinned<FxHasher>): void {
  return parts2Hash<Bytes, Bytes, FxHasher>(self, other, boxU8sHash, boxU8sHash);
}

export function usizeAndBoxU8sHash(self: [usize, Bytes], other: Pinned<FxHasher>): void {
  return parts2Hash<usize, Bytes, FxHasher>(self, other, usizeHash, boxU8sHash);
}

export function usizeAndFlowIdHash(self: [usize, FlowId], other: Pinned<FxHasher>): void {
  return parts2Hash<usize, u32, FxHasher>(self, other, usizeHash, u32Hash);
}

export function usizeAndU32Hash(self: [usize, u32], other: Pinned<FxHasher>): void {
  return parts2Hash<usize, u32, FxHasher>(self, other, usizeHash, u32Hash);
}

export function usizeAndU64Hash(self: [usize, u64], other: Pinned<FxHasher>): void {
  return parts2Hash<usize, u64, FxHasher>(self, other, usizeHash, u64Hash);
}

export function usizeAndUsizeHash(self: [usize, usize], other: Pinned<FxHasher>): void {
  return parts2Hash<usize, usize, FxHasher>(self, other, usizeHash, usizeHash);
}

export function vecU8AndI64Hash(self: [Pinned<Buf>, i64], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<Pinned<Buf>, i64, FxHasher>(self, other, vecU8Hash, i64Hash);
}

export function vecU8AndOptionUsizeHash(self: [Pinned<Buf>, usize | null], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<Pinned<Buf>, usize | null, FxHasher>(self, other, vecU8Hash, optionUsizeHash);
}

export function vecU8AndU32AndBoolHash(self: [Pinned<Buf>, u32, boolean, boolean], other: Pinned<FxHasher>): void {
  "use inline";
  return parts4Hash<Pinned<Buf>, u32, boolean, boolean>(self, other, vecU8Hash, u32Hash, boolHash, boolHash);
}

export function vecU8AndU8sHash(self: [Pinned<Buf>, Bytes], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<Pinned<Buf>, Bytes, FxHasher>(self, other, vecU8Hash, boxU8sHash);
}

export function vecU8AndVecU8EqPartialEq2(self: [Pinned<Buf>, Pinned<Buf>], other: [Pinned<Buf>, Pinned<Buf>]): boolean {
  "use inline";
  return parts2Eq<Pinned<Buf>, Pinned<Buf>>(self, other, vecU8EqPartialEq, vecU8EqPartialEq);
}

export function vecU8AndVecU8Hash(self: [Pinned<Buf>, Pinned<Buf>], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<Pinned<Buf>, Pinned<Buf>, FxHasher>(self, other, vecU8Hash, vecU8Hash);
}

export function astRefAndU32EqPartialEq2(self: [AstRef, u32], other: [AstRef, u32]): boolean {
  return parts2Eq<u64, u32>(self, other, refEq, atomEq);
}

function u32AndOptionUsizeCmpOrd2(self: [u32, usize | null], other: [u32, usize | null]): int {
  return parts2Cmp<u32, usize | null>(self, other, u32Cmp, optionUsizeCmp);
}

function u64AndU64Hash2(self: [u64, u64, u64], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u64, u64, u64, FxHasher>(self, other, u64Hash, u64Hash, u64Hash);
}

function optionU8sAndU8sCmpOrd2(self: [Bytes | null, Bytes], other: [Bytes | null, Bytes]): int {
  return parts2Cmp<Bytes | null, Bytes>(self, other, optionU8sCmp, boxU8sCmp);
}

function boolAndFailureOrderCmpOrd2(self: [boolean, FailureOrder], other: [boolean, FailureOrder]): int {
  return parts2Cmp<boolean, FailureOrder>(self, other, boolCmp, ownCmp2);
}

export function usizeAndU32CmpOrd2(self: [usize, u32], other: [usize, u32]): int {
  return parts2Cmp<usize, u32>(self, other, usizeCmp, u32Cmp);
}

export function fileIdAndFnIdEqPartialEq2(self: [FileId, FnId], other: [FileId, FnId]): boolean {
  return parts2Eq<u32, u32>(self, other, atomEq, atomEq);
}

export function vecU8AndVecU8AndVecU8HashHash2(self: [[Pinned<Buf>, Pinned<Buf>], Pinned<Buf>], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<[Pinned<Buf>, Pinned<Buf>], Pinned<Buf>, FxHasher>(self, other, vecU8AndVecU8Hash, vecU8Hash);
}

export function fileIdAndU32HashHash2(self: [FileId, u32], other: Pinned<FxHasher>): void {
  return parts2Hash<u32, u32, FxHasher>(self, other, u32Hash, u32Hash);
}

export function symbolIdAndBoolAndBoolHashHash2(self: [SymbolId, boolean, boolean], other: Pinned<FxHasher>): void {
  "use inline";
  return parts3Hash<u32, boolean, boolean, FxHasher>(self, other, u32Hash, boolHash, boolHash);
}

export function exprIdAndOptionSemaNodeNodeHashHash2(self: [ExprId, SemaNodeNode | null], other: Pinned<FxHasher>): void {
  "use inline";
  return parts2Hash<u32, SemaNodeNode | null, FxHasher>(self, other, u32Hash, optionSemaNodeNodeHash);
}

function optionSemaNodeNodeHash(self: SemaNodeNode | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) u32Hash(self, other);
}
